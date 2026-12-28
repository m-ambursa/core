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

// Allowed image types and their file extensions.
export const IMAGE_TYPES = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);
// Most images per product.
const MAX_IMAGES = 8;

// Wording for each stock state.
export const AVAILABILITY_LABEL: Record<ProductAvailability, string> = {
  AVAILABLE_FOR_QUOTATION: 'Available for quotation',
  SUPPLIER_CONFIRMATION_REQUIRED: 'Supplier confirmation required',
  TEMPORARILY_UNAVAILABLE: 'Temporarily unavailable',
  DISCONTINUED: 'Discontinued',
};

// slugify: turn a name into a web-address-friendly word.
export function slugify(s: string) {
  return (
    s
      // Separate accents from letters,
      .normalize('NFKD')
      // drop the accents,
      .replace(/[\u0300-\u036f]/g, '')
      // use lower case,
      .toLowerCase()
      // write "&" as "and",
      .replace(/&/g, ' and ')
      // turn other symbols into dashes,
      .replace(/[^a-z0-9]+/g, '-')
      // trim dashes,
      .replace(/^-+|-+$/g, '')
      // and limit the length.
      .slice(0, 80) || 'item'
  );
}

// One specification row.
type Spec = { key: string; value: string };
// cleanSpecs: trim rows and drop unnamed ones.
const cleanSpecs = (specs?: Spec[] | null): Spec[] =>
  (specs ?? []).map((s) => ({ key: s.key.trim(), value: s.value.trim() })).filter((s) => s.key);

/** Product fields everyone with catalogue access may see. Costs and notes are never selected for other roles. */
// Fields anyone with catalogue access gets.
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
// Extra fields for cost roles.
const COST_FIELDS = {
  ...PUBLIC_FIELDS,
  lastProcurementPrice: true,
  lastProcuredAt: true,
  internalNotes: true,
} satisfies Prisma.ProductSelect;

// Pick the field set for a role.
const fieldsFor = (role: Role) => (canSeeCosts(role) ? COST_FIELDS : PUBLIC_FIELDS);

// A category as stored.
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
// withVat: the VAT and VAT-inclusive price.
function withVat(selling: Prisma.Decimal | null, vatRate: number) {
  // No price, no VAT.
  if (selling === null) return { vatAmount: null, priceIncVat: null };
  // VAT amount.
  const vat = r2(D(selling).times(vatRate).dividedBy(100));
  // Both as text.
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

  // allCategories: every category, in display order.
  private async allCategories(tx?: Tx): Promise<CatRow[]> {
    return (tx ?? this.prisma).productCategory.findMany({ orderBy: [{ sort: 'asc' }, { name: 'asc' }] });
  }

  // descendants: a category and everything under it.
  private descendants(all: CatRow[], id: string): string[] {
    // Start with itself.
    const out = [id];
    // Keep adding children as they are found.
    for (let i = 0; i < out.length; i++) for (const c of all) if (c.parentId === out[i]) out.push(c.id);
    return out;
  }

  // pathOf: the full name, such as "Networking › Routers".
  private pathOf(all: CatRow[], id: string | null): string {
    const names: string[] = [];
    let cur = all.find((c) => c.id === id);
    // Walk up to the top.
    while (cur) {
      names.unshift(cur.name);
      cur = all.find((c) => c.id === cur!.parentId);
    }
    return names.join(' › ');
  }

  // categoryTree: categories nested, with product counts.
  async categoryTree() {
    // Load categories and counts together.
    const [all, counts] = await Promise.all([
      this.allCategories(),
      this.prisma.product.groupBy({
        by: ['categoryId'],
        where: { status: 'ACTIVE' },
        _count: { _all: true },
      }),
    ]);
    // Count per category.
    const direct = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    // build: the children of one parent.
    const build = (parentId: string | null): unknown[] =>
      all
        .filter((c) => c.parentId === parentId)
        .map((c) => {
          // The category and all below it.
          const ids = this.descendants(all, c.id);
          return {
            ...c,
            // Total products across them.
            productCount: ids.reduce((s, id) => s + (direct.get(id) ?? 0), 0),
            children: build(c.id),
          };
        });
    // Start from the top level.
    return build(null);
  }

  // uniqueCategorySlug: avoid duplicate web names.
  private async uniqueCategorySlug(tx: Tx, base: string, exceptId?: string) {
    let slug = base;
    // Try -2, -3 and so on.
    for (let i = 2; ; i++) {
      const hit = await tx.productCategory.findUnique({ where: { slug } });
      if (!hit || hit.id === exceptId) return slug;
      slug = `${base}-${i}`;
    }
  }

  // createCategory: add a category.
  async createCategory(dto: CategoryDto, user: AuthUser, tx?: Tx) {
    // Trimmed name.
    const catName = dto.name?.trim();
    // A name is required.
    if (!catName) throw new BadRequestException('Enter a category name.');
    // All or nothing.
    return this.prisma.run(async (t) => {
      const all = await this.allCategories(t);
      // The parent, if given.
      const parent = dto.parentId ? all.find((c) => c.id === dto.parentId) : null;
      // It must exist.
      if (dto.parentId && !parent) throw new BadRequestException('The parent category does not exist.');
      // No two siblings with the same name.
      if (
        all.some((c) => c.parentId === (parent?.id ?? null) && c.name.toLowerCase() === catName.toLowerCase())
      ) {
        throw new BadRequestException(
          `“${catName}” already exists ${parent ? `under ${parent.name}` : 'at the top level'}.`,
        );
      }
      // Web name.
      const slug = await this.uniqueCategorySlug(t, slugify(parent ? `${parent.slug} ${catName}` : catName));
      // Save it.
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
      // Audit line.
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
      // Return it.
      return cat;
    }, tx);
  }

  // updateCategory: change or move a category.
  async updateCategory(id: string, dto: CategoryDto, user: AuthUser) {
    return this.prisma.run(async (t) => {
      const all = await this.allCategories(t);
      // Find it.
      const cat = all.find((c) => c.id === id);
      if (!cat) throw new NotFoundException('Category not found.');
      // The new parent.
      const parentId = dto.parentId === undefined ? cat.parentId : dto.parentId || null;
      // Not inside itself.
      if (parentId && this.descendants(all, id).includes(parentId))
        throw new BadRequestException('A category cannot be moved inside itself.');
      // The parent must exist.
      if (parentId && !all.some((c) => c.id === parentId))
        throw new BadRequestException('The parent category does not exist.');
      // The new name.
      const name = dto.name?.trim() ?? cat.name;
      // No clash with a sibling.
      if (
        all.some((c) => c.id !== id && c.parentId === parentId && c.name.toLowerCase() === name.toLowerCase())
      )
        throw new BadRequestException(`“${name}” already exists there.`);
      // Save.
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
      // Audit line.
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

  // deleteCategory: remove an empty category.
  async deleteCategory(id: string, user: AuthUser) {
    return this.prisma.run(async (t) => {
      // Load it with counts.
      const cat = await t.productCategory.findUnique({
        where: { id },
        include: { _count: { select: { children: true, products: true } } },
      });
      if (!cat) throw new NotFoundException('Category not found.');
      // No subcategories.
      if (cat._count.children)
        throw new BadRequestException(`${cat.name} has subcategories. Move or delete them first.`);
      // No products.
      if (cat._count.products)
        throw new BadRequestException(
          `${cat.name} has ${cat._count.products} product(s), including archived ones. Move them to another category first.`,
        );
      // Unlink suppliers, then delete.
      await t.supplierCategory.deleteMany({ where: { categoryId: id } });
      await t.productCategory.delete({ where: { id } });
      // Audit line.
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

  // list: a page of products.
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
    // Categories, for paths.
    const all = await this.allCategories();
    // Filters.
    const where: Prisma.ProductWhereInput = {};
    // Active unless asked otherwise.
    where.status = q.status === 'ARCHIVED' ? 'ARCHIVED' : q.status === 'ALL' ? undefined : 'ACTIVE';
    // A category includes its children.
    if (q.categoryId) where.categoryId = { in: this.descendants(all, q.categoryId) };
    // Stock state.
    if (q.availability && (AVAILABILITY as readonly string[]).includes(q.availability))
      where.availability = q.availability as ProductAvailability;
    // Public only.
    if (q.visibility === 'public') where.publicVisible = true;
    // Internal only.
    if (q.visibility === 'internal') where.publicVisible = false;
    // Search name, code, brand or model.
    const s = q.search?.trim();
    if (s)
      where.OR = [
        { name: { contains: s, mode: 'insensitive' } },
        { sku: { contains: s, mode: 'insensitive' } },
        { brand: { contains: s, mode: 'insensitive' } },
        { model: { contains: s, mode: 'insensitive' } },
      ];
    // Page size, up to 200.
    const pageSize = Math.min(200, Math.max(1, Number(q.pageSize) || 50));
    // Page number.
    const page = Math.max(1, Number(q.page) || 1);
    // May this person see costs?
    const costs = canSeeCosts(user.role);
    // Count and fetch together.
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
    // VAT rate.
    const vatRate = (await this.settings.get('policy')).vatRate;
    return {
      total,
      page,
      pageSize,
      vatRate,
      // Shape each row.
      rows: rows.map((r) => {
        const { images, ...rest } = r as typeof r & { _count?: { suppliers: number } };
        const out: Record<string, unknown> = {
          ...rest,
          ...withVat(r.sellingPrice, vatRate),
          categoryPath: this.pathOf(all, r.categoryId),
          imageId: images[0]?.id ?? null,
        };
        // Supplier count for cost roles.
        if (costs) {
          out.supplierCount = (r as { _count?: { suppliers: number } })._count?.suppliers ?? 0;
          delete out._count;
        }
        return out;
      }),
    };
  }

  // get: one product in full.
  async get(id: string, user: AuthUser) {
    const costs = canSeeCosts(user.role);
    // Load it with images and price history.
    const p = await this.prisma.product.findUnique({
      where: { id },
      select: {
        ...fieldsFor(user.role),
        images: { orderBy: { sort: 'asc' }, select: { id: true, alt: true, sort: true, contentType: true } },
        priceHistory: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    // Must exist.
    if (!p) throw new NotFoundException('Product not found.');
    const all = await this.allCategories();
    // Who changed prices.
    const userIds = [...new Set(p.priceHistory.map((h) => h.changedById).filter(Boolean))] as string[];
    const users = userIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })
      : [];
    // Their names.
    const names = new Map(users.map((u) => [u.id, u.name]));
    const vatRate = (await this.settings.get('policy')).vatRate;
    // The answer.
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
    // Cost roles also get:
    if (costs) {
      // the best supplier price,
      const best = await this.bestLandedNgn(id);
      const policy = await this.settings.get('hardware');
      // that figure,
      out.bestSupplierPriceNgn = best?.toFixed(2) ?? null;
      // the margin at it,
      out.marginAtBestPrice =
        best && p.sellingPrice
          ? marginOf(D(p.sellingPrice).times(await this.fx.rate(p.currency, today())), best)
          : null;
      // and the minimum margin.
      out.minMarginPercent = policy.minMarginPercent;
    }
    return out;
  }

  /** Lowest current supplier price in NGN across active, not-unavailable supplier links (latest quote each). */
  // bestLandedNgn: cheapest current supplier price in naira.
  async bestLandedNgn(productId: string, tx?: Tx): Promise<Dec | null> {
    const db = tx ?? this.prisma;
    // Usable supplier links.
    const links = await db.supplierProduct.findMany({
      where: { productId, active: true, availability: { not: 'UNAVAILABLE' }, supplier: { active: true } },
      select: { quotes: { orderBy: [{ quotedOn: 'desc' }, { createdAt: 'desc' }], take: 1 } },
    });
    // Best so far.
    let best: Dec | null = null;
    const now = today();
    // Check each latest quote.
    for (const l of links) {
      const q = l.quotes[0];
      // Skip missing or expired.
      if (!q || (q.validUntil && q.validUntil < now)) continue;
      // Convert to naira.
      const ngn = r2(D(q.price).times(await this.fx.rate(q.currency, now, tx)));
      // Keep the lowest.
      if (!best || ngn.lessThan(best)) best = ngn;
    }
    return best;
  }

  // uniqueProductSlug: avoid duplicate web names.
  private async uniqueProductSlug(tx: Tx, base: string, exceptId?: string) {
    let slug = base;
    for (let i = 2; ; i++) {
      const hit = await tx.product.findUnique({ where: { slug } });
      if (!hit || hit.id === exceptId) return slug;
      slug = `${base}-${i}`;
    }
  }

  // normaliseSku: tidy and check a stock code.
  private normaliseSku(sku?: string | null) {
    // Upper case, spaces to dashes.
    const s = sku?.trim().toUpperCase().replace(/\s+/g, '-');
    // Allowed characters only.
    if (s && !/^[A-Z0-9][A-Z0-9._\-/]{1,39}$/.test(s))
      throw new BadRequestException('SKUs use letters, numbers, dots, dashes or slashes (2–40 characters).');
    // Empty becomes null.
    return s || null;
  }

  /** Checks a new selling price against the minimum margin; below it, a reason is required. */
  // checkPrice: guard against selling too cheaply.
  private async checkPrice(
    t: Tx,
    productId: string | null,
    price: Dec | null,
    currency: Currency,
    reason: string | undefined,
  ) {
    // Nothing to compare.
    if (!price || !productId) return null;
    // Cheapest cost.
    const best = await this.bestLandedNgn(productId, t);
    if (!best) return null;
    const policy = await this.settings.get('hardware', t);
    // Price in naira.
    const priceNgn = r2(price.times(await this.fx.rate(currency, today(), t)));
    // Margin.
    const margin = marginOf(priceNgn, best);
    // Below the floor needs a reason.
    if (margin !== null && margin < policy.minMarginPercent && !reason?.trim()) {
      throw new BadRequestException(
        `At ${fmt(price, currency)} the margin over the best supplier price (${fmt(best)}) is ${margin}%, below the ${policy.minMarginPercent}% minimum. Give a reason to save this price.`,
      );
    }
    return margin;
  }

  // create: add a product.
  async create(dto: ProductDto, user: AuthUser, tx?: Tx) {
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('Enter the product name.');
    if (!dto.categoryId) throw new BadRequestException('Choose a category.');
    // Only price roles may set a price.
    if (dto.sellingPrice !== undefined && dto.sellingPrice !== null && !HW_PRICE.includes(user.role))
      throw new ForbiddenException('Only the Founder or Finance Admin can set selling prices.');
    // All or nothing.
    return this.prisma.run(async (t) => {
      // The category must exist.
      const cat = await t.productCategory.findUnique({ where: { id: dto.categoryId } });
      if (!cat) throw new BadRequestException('The category does not exist.');
      // Stock code, if typed.
      let sku = this.normaliseSku(dto.sku);
      // Must be unused.
      if (sku && (await t.product.findUnique({ where: { sku } })))
        throw new BadRequestException(`SKU ${sku} is already used.`);
      // Otherwise make one.
      sku ??= await this.counters.next('HW', t);
      // Web name.
      const slug = await this.uniqueProductSlug(
        t,
        slugify([dto.brand, name, dto.model].filter(Boolean).join(' ')),
      );
      // The price.
      const price = dto.sellingPrice === undefined || dto.sellingPrice === null ? null : r2(dto.sellingPrice);
      // Save it.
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
      // Start the price history.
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
      // Audit line.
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

  // update: change a product.
  async update(id: string, dto: ProductDto, user: AuthUser) {
    return this.prisma.run(async (t) => {
      // Find it.
      const p = await t.product.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Product not found.');
      // Is the price changing?
      const priceChanging =
        dto.sellingPrice !== undefined &&
        !(dto.sellingPrice === null
          ? p.sellingPrice === null
          : p.sellingPrice !== null && D(p.sellingPrice).equals(r2(dto.sellingPrice)));
      // Or the currency?
      const currencyChanging = dto.currency !== undefined && dto.currency !== p.currency;
      // DTO instances carry every declared field (undefined when not sent), so look at values, not keys.
      // Which fields were sent.
      const sentKeys = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined);
      // Is it only a price change?
      const onlyPrice = sentKeys.every((k) => ['sellingPrice', 'priceReason', 'currency'].includes(k));
      // Price rights.
      if ((priceChanging || currencyChanging) && !HW_PRICE.includes(user.role))
        throw new ForbiddenException('Only the Founder or Finance Admin can change selling prices.');
      // Detail rights.
      if (!onlyPrice && !['FOUNDER', 'PROCUREMENT'].includes(user.role))
        throw new ForbiddenException('Your role can change prices but not product details.');
      // Notes rights.
      if (dto.internalNotes !== undefined && !canSeeCosts(user.role))
        throw new ForbiddenException('Your role cannot edit internal notes.');
      // Category.
      let categoryId = p.categoryId;
      // If moving, the new one must exist.
      if (dto.categoryId && dto.categoryId !== p.categoryId) {
        if (!(await t.productCategory.findUnique({ where: { id: dto.categoryId } })))
          throw new BadRequestException('The category does not exist.');
        categoryId = dto.categoryId;
      }
      // Stock code.
      let sku = p.sku;
      // If changed, it must be unused.
      if (dto.sku !== undefined && dto.sku.trim() && this.normaliseSku(dto.sku) !== p.sku) {
        sku = this.normaliseSku(dto.sku)!;
        if (await t.product.findUnique({ where: { sku } }))
          throw new BadRequestException(`SKU ${sku} is already used.`);
      }
      // Currency.
      const currency = dto.currency ?? p.currency;
      // The resulting price.
      const newPrice =
        dto.sellingPrice === undefined
          ? p.sellingPrice
            ? D(p.sellingPrice)
            : null
          : dto.sellingPrice === null
            ? null
            : r2(dto.sellingPrice);
      // Check the margin.
      if (priceChanging || currencyChanging)
        await this.checkPrice(t, id, newPrice, currency, dto.priceReason);
      // New name, brand and model.
      const name = dto.name?.trim() ?? p.name;
      const brand = dto.brand === undefined ? p.brand : dto.brand.trim() || null;
      const model = dto.model === undefined ? p.model : dto.model.trim() || null;
      // Rebuild the web name if they changed.
      const slug =
        name !== p.name || brand !== p.brand || model !== p.model
          ? await this.uniqueProductSlug(t, slugify([brand, name, model].filter(Boolean).join(' ')), id)
          : p.slug;
      // Save.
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
      // Record a price change in history and audit.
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
      // Audit other changes separately.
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

  // setStatus: archive or restore.
  async setStatus(id: string, status: 'ACTIVE' | 'ARCHIVED', user: AuthUser) {
    const p = await this.prisma.product.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Product not found.');
    if (p.status === status) return p;
    // Archiving also hides it from the public.
    const updated = await this.prisma.product.update({
      where: { id },
      data: { status, ...(status === 'ARCHIVED' ? { publicVisible: false } : {}) },
    });
    // Audit line.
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

  // addImage: attach a picture.
  async addImage(
    id: string,
    file: { buffer: Buffer; mimetype: string; originalname?: string },
    user: AuthUser,
  ) {
    // The product and its image count.
    const p = await this.prisma.product.findUnique({
      where: { id },
      include: { _count: { select: { images: true } } },
    });
    if (!p) throw new NotFoundException('Product not found.');
    // Limit reached.
    if (p._count.images >= MAX_IMAGES)
      throw new BadRequestException(`A product can have up to ${MAX_IMAGES} images. Remove one first.`);
    // Store the file.
    const path = await saveFile('products', file, IMAGE_TYPES, 'a JPG, PNG or WebP image');
    // Record it.
    const img = await this.prisma.productImage.create({
      data: { productId: id, path, contentType: file.mimetype, alt: p.name, sort: p._count.images },
    });
    // Audit line.
    await this.audit.log({
      userId: user.id,
      action: 'hw.product.image',
      entity: 'Product',
      entityId: id,
      summary: `${user.name} added an image to ${p.sku}.`,
    });
    return { id: img.id, alt: img.alt, sort: img.sort, contentType: img.contentType };
  }

  // removeImage: detach a picture.
  async removeImage(id: string, imageId: string, user: AuthUser) {
    // It must belong to the product.
    const img = await this.prisma.productImage.findFirst({ where: { id: imageId, productId: id } });
    if (!img) throw new NotFoundException('Image not found.');
    // Delete the record.
    await this.prisma.productImage.delete({ where: { id: imageId } });
    // Audit line.
    await this.audit.log({
      userId: user.id,
      action: 'hw.product.image.remove',
      entity: 'Product',
      entityId: id,
      summary: `${user.name} removed an image from a product.`,
    });
    return { ok: true };
  }

  // openImage: read a picture.
  async openImage(id: string, imageId: string): Promise<{ stream: Readable; contentType: string }> {
    const img = await this.prisma.productImage.findFirst({ where: { id: imageId, productId: id } });
    if (!img) throw new NotFoundException('Image not found.');
    return openFile('products', img.path, IMAGE_TYPES);
  }

  // ---------- import / export ----------

  // Columns of the import file.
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

  // parseAvailability: read a stock state from text.
  private parseAvailability(v: string): ProductAvailability | null {
    const s = v.trim();
    if (!s) return null;
    const up = s
      .toUpperCase()
      .replace(/[^A-Z]+/g, '_')
      .replace(/^_|_$/g, '');
    // Accept the code...
    if ((AVAILABILITY as readonly string[]).includes(up)) return up as ProductAvailability;
    // ...or the wording.
    const hit = (Object.entries(AVAILABILITY_LABEL) as [ProductAvailability, string][]).find(
      ([, l]) => l.toLowerCase() === s.toLowerCase(),
    );
    if (hit) return hit[0];
    // Otherwise explain.
    throw new Error(`availability “${s}” is not one of: ${Object.values(AVAILABILITY_LABEL).join(', ')}`);
  }

  // parseBool: read yes or no.
  private parseBool(v: string): boolean | null {
    const s = v.trim().toLowerCase();
    if (!s) return null;
    if (['yes', 'y', 'true', '1', 'public'].includes(s)) return true;
    if (['no', 'n', 'false', '0', 'internal', 'private'].includes(s)) return false;
    throw new Error(`public_visible “${v}” should be yes or no`);
  }

  // parseSpecs: read "Key: Value" pairs.
  private parseSpecs(v: string): Spec[] | null {
    const s = v.trim();
    if (!s) return null;
    return (
      s
        // Split on semicolons or lines.
        .split(/;|\n/)
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          // Split each at the colon.
          const i = part.indexOf(':');
          if (i < 1) throw new Error(`spec “${part}” should look like “Key: Value”`);
          return { key: part.slice(0, i).trim(), value: part.slice(i + 1).trim() };
        })
    );
  }

  /**
   * Bulk import. Rows are matched on SKU: a known SKU updates that product, a new or blank SKU creates one.
   * Without commit it is a dry run that reports what would happen and changes nothing.
   */
  // import: bring in products from a file.
  async import(dto: ImportDto, user: AuthUser) {
    // Read the rows.
    const rows = parseCsv(dto.csv);
    if (rows.length < 2) throw new BadRequestException('The file has no rows under the header.');
    // Tidy the header names.
    const header = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
    // Name and category are required.
    for (const req of ['name', 'category'])
      if (!header.includes(req))
        throw new BadRequestException(
          `The header needs a “${req}” column. Expected columns: ${CatalogueService.COLUMNS.join(', ')}.`,
        );
    // col: one cell by column name.
    const col = (r: string[], k: string) => {
      const i = header.indexOf(k);
      return i < 0 ? '' : (r[i] ?? '').trim();
    };
    // Row limit.
    if (rows.length > 5001) throw new BadRequestException('Import up to 5,000 products at a time.');
    // May they set prices?
    const canPrice = HW_PRICE.includes(user.role);
    // May categories be created?
    const createCats = dto.createCategories !== false;

    // run: the import itself.
    const run = async (t: Tx) => {
      // Current categories.
      const cats = await this.allCategories(t);
      // findCat: look one up by name and parent.
      const findCat = (name: string, parentId: string | null) =>
        cats.find((c) => c.parentId === parentId && c.name.toLowerCase() === name.toLowerCase());
      // Categories added.
      const newCats: string[] = [];
      // Codes seen in this file.
      const seenSku = new Set<string>();
      // What happens to each row.
      const results: {
        line: number;
        sku: string | null;
        name: string;
        action: 'create' | 'update' | 'unchanged' | 'error';
        message?: string;
      }[] = [];
      // Warnings.
      const warnings = new Set<string>();

      // ensureCat: find or create a category.
      const ensureCat = async (name: string, parentId: string | null): Promise<CatRow | null> => {
        const hit = findCat(name, parentId);
        if (hit) return hit;
        if (!createCats) return null;
        const parent = cats.find((c) => c.id === parentId);
        newCats.push(parent ? `${parent.name} › ${name}` : name);
        // Preview only: use a stand-in.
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
        // Really create it.
        const created = await this.createCategory({ name, parentId }, user, t);
        cats.push(created);
        return created;
      };

      // Each data row.
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const line = i + 1;
        const name = col(r, 'name');
        let sku: string | null = null;
        try {
          // Its code.
          sku = this.normaliseSku(col(r, 'sku'));
          // Needs a name.
          if (!name) throw new Error('name is empty');
          // No repeated codes.
          if (sku && seenSku.has(sku)) throw new Error(`SKU ${sku} appears more than once in the file`);
          if (sku) seenSku.add(sku);
          const catName = col(r, 'category');
          if (!catName) throw new Error('category is empty');
          // Category.
          let cat = await ensureCat(catName, null);
          if (!cat) throw new Error(`category “${catName}” does not exist`);
          const subName = col(r, 'subcategory');
          // Subcategory.
          if (subName) {
            cat = await ensureCat(subName, cat.id);
            if (!cat) throw new Error(`subcategory “${subName}” does not exist under ${catName}`);
          }
          // Read the other columns.
          const availability = this.parseAvailability(col(r, 'availability'));
          const publicVisible = this.parseBool(col(r, 'public_visible'));
          const specs = this.parseSpecs(col(r, 'specs'));
          // Price without symbols.
          const priceRaw = col(r, 'selling_price').replace(/[₦,\s]/g, '');
          let sellingPrice: number | undefined;
          // If given,
          if (priceRaw) {
            // it must be a number,
            if (!/^\d+(\.\d{1,2})?$/.test(priceRaw))
              throw new Error(`selling_price “${col(r, 'selling_price')}” is not a valid amount`);
            // and is used only by price roles.
            if (canPrice) sellingPrice = Number(priceRaw);
            else
              warnings.add(
                'Selling prices in the file were ignored: only the Founder or Finance Admin can set prices.',
              );
          }
          // Currency.
          const currencyRaw = col(r, 'currency').toUpperCase();
          if (currencyRaw && !['NGN', 'USD', 'GBP', 'EUR'].includes(currencyRaw))
            throw new Error(`currency “${currencyRaw}” should be NGN, USD, GBP or EUR`);
          // The product details.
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
          // Does the code exist already?
          const existing = sku ? await t.product.findUnique({ where: { sku } }) : null;
          // New: create it.
          if (!existing) {
            if (dto.commit) await this.create({ ...data, sku: sku ?? undefined }, user, t);
            results.push({ line, sku, name, action: 'create' });
          } else {
            // Existing: did anything change?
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
            // No change.
            if (same) {
              results.push({ line, sku, name, action: 'unchanged' });
              continue;
            }
            // Save details, then price.
            if (dto.commit) {
              const { sellingPrice: sp, priceReason, currency, ...details } = data;
              await this.updateInTx(t, existing.id, details, user);
              if (sp !== undefined && sp !== null)
                await this.updatePriceInTx(t, existing.id, sp, currency, priceReason, user);
            }
            results.push({ line, sku, name, action: 'update' });
          }
          // A bad row is reported, not fatal.
        } catch (e) {
          results.push({ line, sku, name, action: 'error', message: (e as Error).message });
        }
      }
      // Count outcomes.
      const count = (a: string) => results.filter((x) => x.action === a).length;
      const summary = {
        rows: results.length,
        create: count('create'),
        update: count('update'),
        unchanged: count('unchanged'),
        errors: count('error'),
        newCategories: [...new Set(newCats)],
      };
      // Any error cancels the whole import.
      if (dto.commit && summary.errors)
        throw new BadRequestException({
          message: `Nothing was imported: ${summary.errors} row(s) have errors. Fix them and try again.`,
          summary,
          results: results.filter((x) => x.action === 'error').slice(0, 200),
        });
      // Audit the import.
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
      // Return the report.
      return { committed: !!dto.commit, summary, warnings: [...warnings], results: results.slice(0, 1000) };
    };
    // Large imports need longer than the default interactive-transaction timeout. A dry run also runs
    // inside a transaction so the same validation applies, and it never writes.
    // Run it with a longer time limit.
    return this.prisma.$transaction(run, { timeout: 120_000, maxWait: 10_000 });
  }

  // updateInTx: save imported details.
  private async updateInTx(
    t: Tx,
    id: string,
    dto: Omit<ProductDto, 'sellingPrice' | 'priceReason' | 'currency'>,
    user: AuthUser,
  ) {
    // Current product.
    const p = await t.product.findUniqueOrThrow({ where: { id } });
    const name = dto.name ?? p.name;
    const brand = dto.brand ?? null;
    const model = dto.model ?? null;
    // Web name.
    const slug =
      name !== p.name || brand !== p.brand || model !== p.model
        ? await this.uniqueProductSlug(t, slugify([brand, name, model].filter(Boolean).join(' ')), id)
        : p.slug;
    // Save.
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
    // Audit line.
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

  // updatePriceInTx: save an imported price.
  private async updatePriceInTx(
    t: Tx,
    id: string,
    price: number,
    currency: Currency | undefined,
    reason: string | undefined,
    user: AuthUser,
  ) {
    // Current product.
    const p = await t.product.findUniqueOrThrow({ where: { id } });
    const newPrice = r2(price);
    const cur = currency ?? p.currency;
    // Unchanged: nothing to do.
    if (p.sellingPrice && D(p.sellingPrice).equals(newPrice) && cur === p.currency) return;
    // Check the margin.
    await this.checkPrice(t, id, newPrice, cur, reason);
    // Save it.
    await t.product.update({ where: { id }, data: { sellingPrice: newPrice, currency: cur } });
    // Add to price history.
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

  // export: all matching products as a file.
  async export(
    q: { search?: string; categoryId?: string; status?: string; availability?: string; visibility?: string },
    user: AuthUser,
  ) {
    const all = await this.allCategories();
    const costs = canSeeCosts(user.role);
    // Rows.
    const rows: Cell[][] = [];
    // Page through them.
    for (let page = 1; ; page++) {
      const chunk = await this.list({ ...q, page: String(page), pageSize: '200' }, user);
      for (const p of chunk.rows as Record<string, any>[]) {
        // Category and parent.
        const cat = all.find((c) => c.id === p.categoryId);
        const parent = cat?.parentId ? all.find((c) => c.id === cat.parentId) : null;
        const specs = (p.specs as Spec[] | null) ?? [];
        // One row.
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
        // Cost columns for cost roles.
        if (costs) row.push(p.internalNotes ?? '', p.lastProcurementPrice ?? '', p.supplierCount ?? 0);
        row.push(p.status);
        rows.push(row);
      }
      // Stop after the last page.
      if (page * chunk.pageSize >= chunk.total) break;
    }
    // Column names.
    const cols = [
      ...CatalogueService.COLUMNS.slice(0, 12),
      ...(costs ? ['internal_notes', 'last_procurement_price', 'active_suppliers'] : []),
      'status',
    ];
    // Build the file.
    return toCsv(cols, rows);
  }

  // importTemplate: a sample file to fill in.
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
