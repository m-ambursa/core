import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, Prisma, ProductAvailability, Role } from '@prisma/client';
import type { Readable } from 'node:stream';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { FxService } from '../core/fx.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser, canSeeCosts, HW_PRICE } from '../common/decorators';
import { Cell, parseCsv, toCsv } from '../common/csv';
import { today } from '../common/dates';
import { D, Dec, fmt, r2 } from '../common/money';
import { openFile, saveFile } from '../common/storage';
import { AVAILABILITY, CategoryDto, ImportDto, ProductDto } from './hardware.dto';
import { marginOf } from './pricing';

export const IMAGE_TYPES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);
const MAX_IMAGES = 8;

export const AVAILABILITY_LABEL: Record<ProductAvailability, string> = {
  AVAILABLE_FOR_QUOTATION: 'Available for quotation',
  SUPPLIER_CONFIRMATION_REQUIRED: 'Supplier confirmation required',
  TEMPORARILY_UNAVAILABLE: 'Temporarily unavailable',
  DISCONTINUED: 'Discontinued',
};

export function slugify(s: string) {
  return (
    s
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'item'
  );
}

type Spec = { key: string; value: string };
const cleanSpecs = (specs?: Spec[] | null): Spec[] =>
  (specs ?? []).map((s) => ({ key: s.key.trim(), value: s.value.trim() })).filter((s) => s.key);

/** Product fields everyone with catalogue access may see. Costs and notes are never selected for other roles. */
const PUBLIC_FIELDS = {
  id: true,
  sku: true,
  slug: true,
  name: true,
  brand: true,
  model: true,
  categoryId: true,
  description: true,
  specs: true,
  status: true,
  availability: true,
  publicVisible: true,
  showPublicPrice: true,
  currency: true,
  sellingPrice: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProductSelect;
const COST_FIELDS = {
  ...PUBLIC_FIELDS,
  lastProcurementPrice: true,
  lastProcuredAt: true,
  internalNotes: true,
} satisfies Prisma.ProductSelect;

const fieldsFor = (role: Role) => (canSeeCosts(role) ? COST_FIELDS : PUBLIC_FIELDS);

interface CatRow {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  description: string | null;
  sort: number;
  publicVisible: boolean;
}

/** Selling prices are kept before VAT, as on invoices. Everyone who sees a price also sees its VAT. */
function withVat(selling: Prisma.Decimal | null, vatRate: number) {
  if (selling === null) return { vatAmount: null, priceIncVat: null };
  const vat = r2(D(selling).times(vatRate).dividedBy(100));
  return { vatAmount: vat.toFixed(2), priceIncVat: r2(D(selling).plus(vat)).toFixed(2) };
}

@Injectable()
export class CatalogueService {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
    private settings: SettingsService,
    private fx: FxService,
  ) {}

  // ---------- categories ----------

  private async allCategories(tx?: Tx): Promise<CatRow[]> {
    return (tx ?? this.prisma).productCategory.findMany({ orderBy: [{ sort: 'asc' }, { name: 'asc' }] });
  }

  private descendants(all: CatRow[], id: string): string[] {
    const out = [id];
    for (let i = 0; i < out.length; i++) for (const c of all) if (c.parentId === out[i]) out.push(c.id);
    return out;
  }

  private pathOf(all: CatRow[], id: string | null): string {
    const names: string[] = [];
    let cur = all.find((c) => c.id === id);
    while (cur) {
      names.unshift(cur.name);
      cur = all.find((c) => c.id === cur!.parentId);
    }
    return names.join(' › ');
  }

  async categoryTree() {
    const [all, counts] = await Promise.all([
      this.allCategories(),
      this.prisma.product.groupBy({
        by: ['categoryId'],
        where: { status: 'ACTIVE' },
        _count: { _all: true },
      }),
    ]);
    const direct = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    const build = (parentId: string | null): unknown[] =>
      all
        .filter((c) => c.parentId === parentId)
        .map((c) => {
          const ids = this.descendants(all, c.id);
          return {
            ...c,
            productCount: ids.reduce((s, id) => s + (direct.get(id) ?? 0), 0),
            children: build(c.id),
          };
        });
    return build(null);
  }

  private async uniqueCategorySlug(tx: Tx, base: string, exceptId?: string) {
    let slug = base;
    for (let i = 2; ; i++) {
      const hit = await tx.productCategory.findUnique({ where: { slug } });
      if (!hit || hit.id === exceptId) return slug;
      slug = `${base}-${i}`;
    }
  }

  async createCategory(dto: CategoryDto, user: AuthUser, tx?: Tx) {
    const catName = dto.name?.trim();
    if (!catName) throw new BadRequestException('Enter a category name.');
    return this.prisma.run(async (t) => {
      const all = await this.allCategories(t);
      const parent = dto.parentId ? all.find((c) => c.id === dto.parentId) : null;
      if (dto.parentId && !parent) throw new BadRequestException('The parent category does not exist.');
      if (
        all.some((c) => c.parentId === (parent?.id ?? null) && c.name.toLowerCase() === catName.toLowerCase())
      ) {
        throw new BadRequestException(
          `“${catName}” already exists ${parent ? `under ${parent.name}` : 'at the top level'}.`,
        );
      }
      const slug = await this.uniqueCategorySlug(t, slugify(parent ? `${parent.slug} ${catName}` : catName));
      const cat = await t.productCategory.create({
        data: {
          name: catName,
          parentId: parent?.id ?? null,
          slug,
          description: dto.description?.trim() || null,
          sort: dto.sort ?? 0,
          publicVisible: dto.publicVisible ?? true,
        },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.category.create',
          entity: 'ProductCategory',
          entityId: cat.id,
          summary: `${user.name} added category ${this.pathOf([...all, cat], cat.id)}.`,
        },
        t,
      );
      return cat;
    }, tx);
  }

  async updateCategory(id: string, dto: CategoryDto, user: AuthUser) {
    return this.prisma.run(async (t) => {
      const all = await this.allCategories(t);
      const cat = all.find((c) => c.id === id);
      if (!cat) throw new NotFoundException('Category not found.');
      const parentId = dto.parentId === undefined ? cat.parentId : dto.parentId || null;
      if (parentId && this.descendants(all, id).includes(parentId))
        throw new BadRequestException('A category cannot be moved inside itself.');
      if (parentId && !all.some((c) => c.id === parentId))
        throw new BadRequestException('The parent category does not exist.');
      const name = dto.name?.trim() ?? cat.name;
      if (
        all.some((c) => c.id !== id && c.parentId === parentId && c.name.toLowerCase() === name.toLowerCase())
      )
        throw new BadRequestException(`“${name}” already exists there.`);
      const updated = await t.productCategory.update({
        where: { id },
        data: {
          name,
          parentId,
          description: dto.description === undefined ? undefined : dto.description.trim() || null,
          sort: dto.sort,
          publicVisible: dto.publicVisible,
        },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.category.update',
          entity: 'ProductCategory',
          entityId: id,
          summary: `${user.name} updated category ${name}.`,
        },
        t,
      );
      return updated;
    });
  }

  async deleteCategory(id: string, user: AuthUser) {
    return this.prisma.run(async (t) => {
      const cat = await t.productCategory.findUnique({
        where: { id },
        include: { _count: { select: { children: true, products: true } } },
      });
      if (!cat) throw new NotFoundException('Category not found.');
      if (cat._count.children)
        throw new BadRequestException(`${cat.name} has subcategories. Move or delete them first.`);
      if (cat._count.products)
        throw new BadRequestException(
          `${cat.name} has ${cat._count.products} product(s), including archived ones. Move them to another category first.`,
        );
      await t.supplierCategory.deleteMany({ where: { categoryId: id } });
      await t.productCategory.delete({ where: { id } });
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.category.delete',
          entity: 'ProductCategory',
          entityId: id,
          summary: `${user.name} deleted the empty category ${cat.name}.`,
        },
        t,
      );
      return { ok: true };
    });
  }

  // ---------- products ----------

  async list(
    q: {
      search?: string;
      categoryId?: string;
      status?: string;
      availability?: string;
      visibility?: string;
      page?: string;
      pageSize?: string;
    },
    user: AuthUser,
  ) {
    const all = await this.allCategories();
    const where: Prisma.ProductWhereInput = {};
    where.status = q.status === 'ARCHIVED' ? 'ARCHIVED' : q.status === 'ALL' ? undefined : 'ACTIVE';
    if (q.categoryId) where.categoryId = { in: this.descendants(all, q.categoryId) };
    if (q.availability && (AVAILABILITY as readonly string[]).includes(q.availability))
      where.availability = q.availability as ProductAvailability;
    if (q.visibility === 'public') where.publicVisible = true;
    if (q.visibility === 'internal') where.publicVisible = false;
    const s = q.search?.trim();
    if (s)
      where.OR = [
        { name: { contains: s, mode: 'insensitive' } },
        { sku: { contains: s, mode: 'insensitive' } },
        { brand: { contains: s, mode: 'insensitive' } },
        { model: { contains: s, mode: 'insensitive' } },
      ];
    const pageSize = Math.min(200, Math.max(1, Number(q.pageSize) || 50));
    const page = Math.max(1, Number(q.page) || 1);
    const costs = canSeeCosts(user.role);
    const [total, rows] = await Promise.all([
      this.prisma.product.count({ where }),
      this.prisma.product.findMany({
        where,
        orderBy: [{ name: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          ...fieldsFor(user.role),
          images: { select: { id: true }, orderBy: { sort: 'asc' }, take: 1 },
          ...(costs ? { _count: { select: { suppliers: { where: { active: true } } } } } : {}),
        },
      }),
    ]);
    const vatRate = (await this.settings.get('policy')).vatRate;
    return {
      total,
      page,
      pageSize,
      vatRate,
      rows: rows.map((r) => {
        const { images, ...rest } = r as typeof r & { _count?: { suppliers: number } };
        const out: Record<string, unknown> = {
          ...rest,
          ...withVat(r.sellingPrice, vatRate),
          categoryPath: this.pathOf(all, r.categoryId),
          imageId: images[0]?.id ?? null,
        };
        if (costs) {
          out.supplierCount = (r as { _count?: { suppliers: number } })._count?.suppliers ?? 0;
          delete out._count;
        }
        return out;
      }),
    };
  }

  async get(id: string, user: AuthUser) {
    const costs = canSeeCosts(user.role);
    const p = await this.prisma.product.findUnique({
      where: { id },
      select: {
        ...fieldsFor(user.role),
        images: { orderBy: { sort: 'asc' }, select: { id: true, alt: true, sort: true, contentType: true } },
        priceHistory: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    if (!p) throw new NotFoundException('Product not found.');
    const all = await this.allCategories();
    const userIds = [...new Set(p.priceHistory.map((h) => h.changedById).filter(Boolean))] as string[];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    const vatRate = (await this.settings.get('policy')).vatRate;
    const out: Record<string, unknown> = {
      ...p,
      ...withVat(p.sellingPrice, vatRate),
      vatRate,
      categoryPath: this.pathOf(all, p.categoryId),
      priceHistory: p.priceHistory.map((h) => ({
        ...h,
        changedBy: h.changedById ? (names.get(h.changedById) ?? null) : null,
      })),
    };
    if (costs) {
      const best = await this.bestLandedNgn(id);
      const policy = await this.settings.get('hardware');
      out.bestSupplierPriceNgn = best?.toFixed(2) ?? null;
      out.marginAtBestPrice =
        best && p.sellingPrice
          ? marginOf(D(p.sellingPrice).times(await this.fx.rate(p.currency, today())), best)
          : null;
      out.minMarginPercent = policy.minMarginPercent;
    }
    return out;
  }

  /** Lowest current supplier price in NGN across active, not-unavailable supplier links (latest quote each). */
  async bestLandedNgn(productId: string, tx?: Tx): Promise<Dec | null> {
    const db = tx ?? this.prisma;
    const links = await db.supplierProduct.findMany({
      where: { productId, active: true, availability: { not: 'UNAVAILABLE' }, supplier: { active: true } },
      select: { quotes: { orderBy: [{ quotedOn: 'desc' }, { createdAt: 'desc' }], take: 1 } },
    });
    let best: Dec | null = null;
    const now = today();
    for (const l of links) {
      const q = l.quotes[0];
      if (!q || (q.validUntil && q.validUntil < now)) continue;
      const ngn = r2(D(q.price).times(await this.fx.rate(q.currency, now, tx)));
      if (!best || ngn.lessThan(best)) best = ngn;
    }
    return best;
  }

  private async uniqueProductSlug(tx: Tx, base: string, exceptId?: string) {
    let slug = base;
    for (let i = 2; ; i++) {
      const hit = await tx.product.findUnique({ where: { slug } });
      if (!hit || hit.id === exceptId) return slug;
      slug = `${base}-${i}`;
    }
  }

  private normaliseSku(sku?: string | null) {
    const s = sku?.trim().toUpperCase().replace(/\s+/g, '-');
    if (s && !/^[A-Z0-9][A-Z0-9._\-/]{1,39}$/.test(s))
      throw new BadRequestException('SKUs use letters, numbers, dots, dashes or slashes (2–40 characters).');
    return s || null;
  }

  /** Checks a new selling price against the minimum margin; below it, a reason is required. */
  private async checkPrice(
    t: Tx,
    productId: string | null,
    price: Dec | null,
    currency: Currency,
    reason: string | undefined,
  ) {
    if (!price || !productId) return null;
    const best = await this.bestLandedNgn(productId, t);
    if (!best) return null;
    const policy = await this.settings.get('hardware', t);
    const priceNgn = r2(price.times(await this.fx.rate(currency, today(), t)));
    const margin = marginOf(priceNgn, best);
    if (margin !== null && margin < policy.minMarginPercent && !reason?.trim()) {
      throw new BadRequestException(
        `At ${fmt(price, currency)} the margin over the best supplier price (${fmt(best)}) is ${margin}%, below the ${policy.minMarginPercent}% minimum. Give a reason to save this price.`,
      );
    }
    return margin;
  }

  async create(dto: ProductDto, user: AuthUser, tx?: Tx) {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Enter the product name.');
    if (!dto.categoryId) throw new BadRequestException('Choose a category.');
    if (dto.sellingPrice !== undefined && dto.sellingPrice !== null && !HW_PRICE.includes(user.role))
      throw new ForbiddenException('Only the Founder or Finance Admin can set selling prices.');
    return this.prisma.run(async (t) => {
      const cat = await t.productCategory.findUnique({ where: { id: dto.categoryId } });
      if (!cat) throw new BadRequestException('The category does not exist.');
      let sku = this.normaliseSku(dto.sku);
      if (sku && (await t.product.findUnique({ where: { sku } })))
        throw new BadRequestException(`SKU ${sku} is already used.`);
      sku ??= await this.counters.next('HW', t);
      const slug = await this.uniqueProductSlug(
        t,
        slugify([dto.brand, name, dto.model].filter(Boolean).join(' ')),
      );
      const price = dto.sellingPrice === undefined || dto.sellingPrice === null ? null : r2(dto.sellingPrice);
      const p = await t.product.create({
        data: {
          sku,
          slug,
          name,
          brand: dto.brand?.trim() || null,
          model: dto.model?.trim() || null,
          categoryId: cat.id,
          description: dto.description?.trim() || null,
          specs: cleanSpecs(dto.specs) as Prisma.InputJsonValue,
          availability: dto.availability ?? 'SUPPLIER_CONFIRMATION_REQUIRED',
          publicVisible: dto.publicVisible ?? false,
          showPublicPrice: dto.showPublicPrice ?? false,
          currency: dto.currency ?? 'NGN',
          sellingPrice: price,
          internalNotes: dto.internalNotes?.trim() || null,
          createdById: user.id,
        },
      });
      if (price)
        await t.productPriceHistory.create({
          data: {
            productId: p.id,
            oldPrice: null,
            newPrice: price,
            currency: p.currency,
            reason: dto.priceReason?.trim() || 'Initial price',
            changedById: user.id,
          },
        });
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.product.create',
          entity: 'Product',
          entityId: p.id,
          summary: `${user.name} added ${p.sku} ${p.name}${price ? ` at ${fmt(price, p.currency)}` : ''}.`,
        },
        t,
      );
      return p;
    }, tx);
  }

  async update(id: string, dto: ProductDto, user: AuthUser) {
    return this.prisma.run(async (t) => {
      const p = await t.product.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Product not found.');
      const priceChanging =
        dto.sellingPrice !== undefined &&
        !(dto.sellingPrice === null
          ? p.sellingPrice === null
          : p.sellingPrice !== null && D(p.sellingPrice).equals(r2(dto.sellingPrice)));
      const currencyChanging = dto.currency !== undefined && dto.currency !== p.currency;
      // DTO instances carry every declared field (undefined when not sent), so look at values, not keys.
      const sentKeys = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined);
      const onlyPrice = sentKeys.every((k) => ['sellingPrice', 'priceReason', 'currency'].includes(k));
      if ((priceChanging || currencyChanging) && !HW_PRICE.includes(user.role))
        throw new ForbiddenException('Only the Founder or Finance Admin can change selling prices.');
      if (!onlyPrice && !['FOUNDER', 'PROCUREMENT'].includes(user.role))
        throw new ForbiddenException('Your role can change prices but not product details.');
      if (dto.internalNotes !== undefined && !canSeeCosts(user.role))
        throw new ForbiddenException('Your role cannot edit internal notes.');
      let categoryId = p.categoryId;
      if (dto.categoryId && dto.categoryId !== p.categoryId) {
        if (!(await t.productCategory.findUnique({ where: { id: dto.categoryId } })))
          throw new BadRequestException('The category does not exist.');
        categoryId = dto.categoryId;
      }
      let sku = p.sku;
      if (dto.sku !== undefined && dto.sku.trim() && this.normaliseSku(dto.sku) !== p.sku) {
        sku = this.normaliseSku(dto.sku)!;
        if (await t.product.findUnique({ where: { sku } }))
          throw new BadRequestException(`SKU ${sku} is already used.`);
      }
      const currency = dto.currency ?? p.currency;
      const newPrice =
        dto.sellingPrice === undefined
          ? p.sellingPrice
            ? D(p.sellingPrice)
            : null
          : dto.sellingPrice === null
            ? null
            : r2(dto.sellingPrice);
      if (priceChanging || currencyChanging)
        await this.checkPrice(t, id, newPrice, currency, dto.priceReason);
      const name = dto.name?.trim() ?? p.name;
      const brand = dto.brand === undefined ? p.brand : dto.brand.trim() || null;
      const model = dto.model === undefined ? p.model : dto.model.trim() || null;
      const slug =
        name !== p.name || brand !== p.brand || model !== p.model
          ? await this.uniqueProductSlug(t, slugify([brand, name, model].filter(Boolean).join(' ')), id)
          : p.slug;
      const updated = await t.product.update({
        where: { id },
        data: {
          sku,
          slug,
          name,
          brand,
          model,
          categoryId,
          description: dto.description === undefined ? undefined : dto.description.trim() || null,
          specs: dto.specs === undefined ? undefined : (cleanSpecs(dto.specs) as Prisma.InputJsonValue),
          availability: dto.availability,
          publicVisible: dto.publicVisible,
          showPublicPrice: dto.showPublicPrice,
          currency,
          sellingPrice: newPrice,
          internalNotes: dto.internalNotes === undefined ? undefined : dto.internalNotes.trim() || null,
        },
      });
      if (priceChanging || currencyChanging) {
        await t.productPriceHistory.create({
          data: {
            productId: id,
            oldPrice: p.sellingPrice,
            newPrice,
            currency,
            reason: dto.priceReason?.trim() || null,
            changedById: user.id,
          },
        });
        await this.audit.log(
          {
            userId: user.id,
            action: 'hw.product.price',
            entity: 'Product',
            entityId: id,
            summary: `${user.name} changed the price of ${p.sku} from ${p.sellingPrice ? fmt(p.sellingPrice, p.currency) : 'none'} to ${newPrice ? fmt(newPrice, currency) : 'none'}${dto.priceReason ? ` (${dto.priceReason.trim()})` : ''}.`,
          },
          t,
        );
      }
      const detailKeys = sentKeys.filter((k) => !['sellingPrice', 'priceReason', 'currency'].includes(k));
      if (detailKeys.length)
        await this.audit.log(
          {
            userId: user.id,
            action: 'hw.product.update',
            entity: 'Product',
            entityId: id,
            summary: `${user.name} updated ${updated.sku} (${detailKeys.join(', ')}).`,
          },
          t,
        );
      return updated;
    });
  }

  async setStatus(id: string, status: 'ACTIVE' | 'ARCHIVED', user: AuthUser) {
    const p = await this.prisma.product.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Product not found.');
    if (p.status === status) return p;
    const updated = await this.prisma.product.update({
      where: { id },
      data: { status, ...(status === 'ARCHIVED' ? { publicVisible: false } : {}) },
    });
    await this.audit.log({
      userId: user.id,
      action: status === 'ARCHIVED' ? 'hw.product.archive' : 'hw.product.restore',
      entity: 'Product',
      entityId: id,
      summary: `${user.name} ${status === 'ARCHIVED' ? 'archived' : 'restored'} ${p.sku} ${p.name}.`,
    });
    return updated;
  }

  // ---------- images ----------

  async addImage(
    id: string,
    file: { buffer: Buffer; mimetype: string; originalname?: string },
    user: AuthUser,
  ) {
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: { _count: { select: { images: true } } },
    });
    if (!p) throw new NotFoundException('Product not found.');
    if (p._count.images >= MAX_IMAGES)
      throw new BadRequestException(`A product can have up to ${MAX_IMAGES} images. Remove one first.`);
    const path = await saveFile('products', file, IMAGE_TYPES, 'a JPG, PNG or WebP image');
    const img = await this.prisma.productImage.create({
      data: { productId: id, path, contentType: file.mimetype, alt: p.name, sort: p._count.images },
    });
    await this.audit.log({
      userId: user.id,
      action: 'hw.product.image',
      entity: 'Product',
      entityId: id,
      summary: `${user.name} added an image to ${p.sku}.`,
    });
    return { id: img.id, alt: img.alt, sort: img.sort, contentType: img.contentType };
  }

  async removeImage(id: string, imageId: string, user: AuthUser) {
    const img = await this.prisma.productImage.findFirst({ where: { id: imageId, productId: id } });
    if (!img) throw new NotFoundException('Image not found.');
    await this.prisma.productImage.delete({ where: { id: imageId } });
    await this.audit.log({
      userId: user.id,
      action: 'hw.product.image.remove',
      entity: 'Product',
      entityId: id,
      summary: `${user.name} removed an image from a product.`,
    });
    return { ok: true };
  }

  async openImage(id: string, imageId: string): Promise<{ stream: Readable; contentType: string }> {
    const img = await this.prisma.productImage.findFirst({ where: { id: imageId, productId: id } });
    if (!img) throw new NotFoundException('Image not found.');
    return openFile('products', img.path, IMAGE_TYPES);
  }

  // ---------- import / export ----------

  static readonly COLUMNS = [
    'sku',
    'name',
    'category',
    'subcategory',
    'brand',
    'model',
    'description',
    'specs',
    'availability',
    'public_visible',
    'selling_price',
    'currency',
    'internal_notes',
  ];

  private parseAvailability(v: string): ProductAvailability | null {
    const s = v.trim();
    if (!s) return null;
    const up = s
      .toUpperCase()
      .replace(/[^A-Z]+/g, '_')
      .replace(/^_|_$/g, '');
    if ((AVAILABILITY as readonly string[]).includes(up)) return up as ProductAvailability;
    const hit = (Object.entries(AVAILABILITY_LABEL) as [ProductAvailability, string][]).find(
      ([, l]) => l.toLowerCase() === s.toLowerCase(),
    );
    if (hit) return hit[0];
    throw new Error(`availability “${s}” is not one of: ${Object.values(AVAILABILITY_LABEL).join(', ')}`);
  }

  private parseBool(v: string): boolean | null {
    const s = v.trim().toLowerCase();
    if (!s) return null;
    if (['yes', 'y', 'true', '1', 'public'].includes(s)) return true;
    if (['no', 'n', 'false', '0', 'internal', 'private'].includes(s)) return false;
    throw new Error(`public_visible “${v}” should be yes or no`);
  }

  private parseSpecs(v: string): Spec[] | null {
    const s = v.trim();
    if (!s) return null;
    return s
      .split(/;|\n/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const i = part.indexOf(':');
        if (i < 1) throw new Error(`spec “${part}” should look like “Key: Value”`);
        return { key: part.slice(0, i).trim(), value: part.slice(i + 1).trim() };
      });
  }

  /**
   * Bulk import. Rows are matched on SKU: a known SKU updates that product, a new or blank SKU creates one.
   * Without commit it is a dry run that reports what would happen and changes nothing.
   */
  async import(dto: ImportDto, user: AuthUser) {
    const rows = parseCsv(dto.csv);
    if (rows.length < 2) throw new BadRequestException('The file has no rows under the header.');
    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
    for (const req of ['name', 'category'])
      if (!header.includes(req))
        throw new BadRequestException(
          `The header needs a “${req}” column. Expected columns: ${CatalogueService.COLUMNS.join(', ')}.`,
        );
    const col = (r: string[], k: string) => {
      const i = header.indexOf(k);
      return i < 0 ? '' : (r[i] ?? '').trim();
    };
    if (rows.length > 5001) throw new BadRequestException('Import up to 5,000 products at a time.');
    const canPrice = HW_PRICE.includes(user.role);
    const createCats = dto.createCategories !== false;

    const run = async (t: Tx) => {
      const cats = await this.allCategories(t);
      const findCat = (name: string, parentId: string | null) =>
        cats.find((c) => c.parentId === parentId && c.name.toLowerCase() === name.toLowerCase());
      const newCats: string[] = [];
      const seenSku = new Set<string>();
      const results: {
        line: number;
        sku: string | null;
        name: string;
        action: 'create' | 'update' | 'unchanged' | 'error';
        message?: string;
      }[] = [];
      const warnings = new Set<string>();

      const ensureCat = async (name: string, parentId: string | null): Promise<CatRow | null> => {
        const hit = findCat(name, parentId);
        if (hit) return hit;
        if (!createCats) return null;
        const parent = cats.find((c) => c.id === parentId);
        newCats.push(parent ? `${parent.name} › ${name}` : name);
        if (!dto.commit) {
          const fake: CatRow = {
            id: `new:${parentId ?? ''}:${name.toLowerCase()}`,
            parentId,
            name,
            slug: '',
            description: null,
            sort: cats.length,
            publicVisible: true,
          };
          cats.push(fake);
          return fake;
        }
        const created = await this.createCategory({ name, parentId }, user, t);
        cats.push(created);
        return created;
      };

      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const line = i + 1;
        const name = col(r, 'name');
        let sku: string | null = null;
        try {
          sku = this.normaliseSku(col(r, 'sku'));
          if (!name) throw new Error('name is empty');
          if (sku && seenSku.has(sku)) throw new Error(`SKU ${sku} appears more than once in the file`);
          if (sku) seenSku.add(sku);
          const catName = col(r, 'category');
          if (!catName) throw new Error('category is empty');
          let cat = await ensureCat(catName, null);
          if (!cat) throw new Error(`category “${catName}” does not exist`);
          const subName = col(r, 'subcategory');
          if (subName) {
            cat = await ensureCat(subName, cat.id);
            if (!cat) throw new Error(`subcategory “${subName}” does not exist under ${catName}`);
          }
          const availability = this.parseAvailability(col(r, 'availability'));
          const publicVisible = this.parseBool(col(r, 'public_visible'));
          const specs = this.parseSpecs(col(r, 'specs'));
          const priceRaw = col(r, 'selling_price').replace(/[₦,\s]/g, '');
          let sellingPrice: number | undefined;
          if (priceRaw) {
            if (!/^\d+(\.\d{1,2})?$/.test(priceRaw))
              throw new Error(`selling_price “${col(r, 'selling_price')}” is not a valid amount`);
            if (canPrice) sellingPrice = Number(priceRaw);
            else
              warnings.add(
                'Selling prices in the file were ignored: only the Founder or Finance Admin can set prices.',
              );
          }
          const currencyRaw = col(r, 'currency').toUpperCase();
          if (currencyRaw && !['NGN', 'USD', 'GBP', 'EUR'].includes(currencyRaw))
            throw new Error(`currency “${currencyRaw}” should be NGN, USD, GBP or EUR`);
          const data: ProductDto = {
            name,
            categoryId: cat.id,
            brand: col(r, 'brand') || undefined,
            model: col(r, 'model') || undefined,
            description: col(r, 'description') || undefined,
            specs: specs ?? undefined,
            availability: availability ?? undefined,
            publicVisible: publicVisible ?? undefined,
            internalNotes: col(r, 'internal_notes') || undefined,
            ...(sellingPrice !== undefined
              ? {
                  sellingPrice,
                  priceReason: 'Bulk import',
                  currency: (currencyRaw || undefined) as ProductDto['currency'],
                }
              : {}),
          };
          const existing = sku ? await t.product.findUnique({ where: { sku } }) : null;
          if (!existing) {
            if (dto.commit) await this.create({ ...data, sku: sku ?? undefined }, user, t);
            results.push({ line, sku, name, action: 'create' });
          } else {
            const same =
              existing.name === name &&
              existing.categoryId === cat.id &&
              (existing.brand ?? undefined) === data.brand &&
              (existing.model ?? undefined) === data.model &&
              (data.description === undefined || existing.description === data.description) &&
              (data.availability === undefined || existing.availability === data.availability) &&
              (data.publicVisible === undefined || existing.publicVisible === data.publicVisible) &&
              (data.specs === undefined ||
                JSON.stringify(existing.specs ?? []) === JSON.stringify(cleanSpecs(data.specs))) &&
              (data.internalNotes === undefined || existing.internalNotes === data.internalNotes) &&
              (sellingPrice === undefined ||
                (existing.sellingPrice !== null && D(existing.sellingPrice).equals(r2(sellingPrice))));
            if (same) {
              results.push({ line, sku, name, action: 'unchanged' });
              continue;
            }
            if (dto.commit) {
              const { sellingPrice: sp, priceReason, currency, ...details } = data;
              await this.updateInTx(t, existing.id, details, user);
              if (sp !== undefined && sp !== null)
                await this.updatePriceInTx(t, existing.id, sp, currency, priceReason, user);
            }
            results.push({ line, sku, name, action: 'update' });
          }
        } catch (e) {
          results.push({ line, sku, name, action: 'error', message: (e as Error).message });
        }
      }
      const count = (a: string) => results.filter((x) => x.action === a).length;
      const summary = {
        rows: results.length,
        create: count('create'),
        update: count('update'),
        unchanged: count('unchanged'),
        errors: count('error'),
        newCategories: [...new Set(newCats)],
      };
      if (dto.commit && summary.errors)
        throw new BadRequestException({
          message: `Nothing was imported: ${summary.errors} row(s) have errors. Fix them and try again.`,
          summary,
          results: results.filter((x) => x.action === 'error').slice(0, 200),
        });
      if (dto.commit)
        await this.audit.log(
          {
            userId: user.id,
            action: 'hw.product.import',
            entity: 'Product',
            summary: `${user.name} imported products: ${summary.create} created, ${summary.update} updated, ${summary.newCategories.length} new categories.`,
          },
          t,
        );
      return { committed: !!dto.commit, summary, warnings: [...warnings], results: results.slice(0, 1000) };
    };
    // Large imports need longer than the default interactive-transaction timeout. A dry run also runs
    // inside a transaction so the same validation applies, and it never writes.
    return this.prisma.$transaction(run, { timeout: 120_000, maxWait: 10_000 });
  }

  private async updateInTx(
    t: Tx,
    id: string,
    dto: Omit<ProductDto, 'sellingPrice' | 'priceReason' | 'currency'>,
    user: AuthUser,
  ) {
    const p = await t.product.findUniqueOrThrow({ where: { id } });
    const name = dto.name ?? p.name;
    const brand = dto.brand ?? null;
    const model = dto.model ?? null;
    const slug =
      name !== p.name || brand !== p.brand || model !== p.model
        ? await this.uniqueProductSlug(t, slugify([brand, name, model].filter(Boolean).join(' ')), id)
        : p.slug;
    await t.product.update({
      where: { id },
      data: {
        name,
        brand,
        model,
        slug,
        categoryId: dto.categoryId,
        description: dto.description,
        availability: dto.availability,
        publicVisible: dto.publicVisible,
        specs: dto.specs === undefined ? undefined : (cleanSpecs(dto.specs) as Prisma.InputJsonValue),
        internalNotes: dto.internalNotes,
      },
    });
    await this.audit.log(
      {
        userId: user.id,
        action: 'hw.product.update',
        entity: 'Product',
        entityId: id,
        summary: `${user.name} updated ${p.sku} by import.`,
      },
      t,
    );
  }

  private async updatePriceInTx(
    t: Tx,
    id: string,
    price: number,
    currency: Currency | undefined,
    reason: string | undefined,
    user: AuthUser,
  ) {
    const p = await t.product.findUniqueOrThrow({ where: { id } });
    const newPrice = r2(price);
    const cur = currency ?? p.currency;
    if (p.sellingPrice && D(p.sellingPrice).equals(newPrice) && cur === p.currency) return;
    await this.checkPrice(t, id, newPrice, cur, reason);
    await t.product.update({ where: { id }, data: { sellingPrice: newPrice, currency: cur } });
    await t.productPriceHistory.create({
      data: {
        productId: id,
        oldPrice: p.sellingPrice,
        newPrice,
        currency: cur,
        reason: reason ?? null,
        changedById: user.id,
      },
    });
  }

  async export(
    q: { search?: string; categoryId?: string; status?: string; availability?: string; visibility?: string },
    user: AuthUser,
  ) {
    const all = await this.allCategories();
    const costs = canSeeCosts(user.role);
    const rows: Cell[][] = [];
    for (let page = 1; ; page++) {
      const chunk = await this.list({ ...q, page: String(page), pageSize: '200' }, user);
      for (const p of chunk.rows as Record<string, any>[]) {
        const cat = all.find((c) => c.id === p.categoryId);
        const parent = cat?.parentId ? all.find((c) => c.id === cat.parentId) : null;
        const specs = (p.specs as Spec[] | null) ?? [];
        const row: Cell[] = [
          p.sku,
          p.name,
          parent ? this.pathOf(all, parent.id) : cat?.name,
          parent ? cat?.name : '',
          p.brand,
          p.model,
          p.description,
          specs.map((s) => `${s.key}: ${s.value}`).join('; '),
          AVAILABILITY_LABEL[p.availability as ProductAvailability],
          p.publicVisible ? 'yes' : 'no',
          p.sellingPrice ?? '',
          p.currency,
        ];
        if (costs) row.push(p.internalNotes ?? '', p.lastProcurementPrice ?? '', p.supplierCount ?? 0);
        row.push(p.status);
        rows.push(row);
      }
      if (page * chunk.pageSize >= chunk.total) break;
    }
    const cols = [
      ...CatalogueService.COLUMNS.slice(0, 12),
      ...(costs ? ['internal_notes', 'last_procurement_price', 'active_suppliers'] : []),
      'status',
    ];
    return toCsv(cols, rows);
  }

  importTemplate() {
    return toCsv(CatalogueService.COLUMNS, [
      [
        '',
        'Wireless router, dual-band',
        'Networking',
        'Routers',
        'Example brand',
        'EX-1200',
        'Dual-band Wi-Fi router for small offices.',
        'Wi-Fi standard: Wi-Fi 6; Ports: 4 × gigabit LAN',
        'Supplier confirmation required',
        'no',
        '',
        'NGN',
        '',
      ],
    ]);
  }
}
