import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { FxService } from '../core/fx.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser } from '../common/decorators';
import { daysBetween, parseDate, today } from '../common/dates';
import { D, fmt, r2 } from '../common/money';
import { SupplierDto, SupplierProductDto, SupplierQuoteDto } from './hardware.dto';
import { marginOf, price } from './pricing';

const latestQuote = {
  orderBy: [{ quotedOn: 'desc' }, { createdAt: 'desc' }],
  take: 1,
} satisfies Prisma.SupplierProduct$quotesArgs;

@Injectable()
export class SuppliersService {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
    private fx: FxService,
    private settings: SettingsService,
  ) {}

  // ---------- suppliers ----------

  async list(q: { search?: string; status?: string; categoryId?: string }) {
    const where: Prisma.SupplierWhereInput = {};
    if (q.status !== 'all') where.active = q.status !== 'inactive';
    if (q.categoryId) where.categories = { some: { categoryId: q.categoryId } };
    const s = q.search?.trim();
    if (s)
      where.OR = [
        { name: { contains: s, mode: 'insensitive' } },
        { code: { contains: s, mode: 'insensitive' } },
        { contactPerson: { contains: s, mode: 'insensitive' } },
        { location: { contains: s, mode: 'insensitive' } },
      ];
    const rows = await this.prisma.supplier.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        categories: { include: { category: { select: { id: true, name: true } } } },
        products: {
          where: { active: true },
          select: { id: true, quotes: { ...latestQuote, select: { quotedOn: true } } },
        },
      },
    });
    return rows.map(({ categories, products, ...r }) => ({
      ...r,
      categories: categories.map((c) => c.category),
      productCount: products.length,
      lastQuotedOn:
        products
          .map((p) => p.quotes[0]?.quotedOn)
          .filter(Boolean)
          .sort()
          .pop() ?? null,
    }));
  }

  async get(id: string) {
    const s = await this.prisma.supplier.findUnique({
      where: { id },
      include: {
        categories: { include: { category: { select: { id: true, name: true, parentId: true } } } },
        products: {
          orderBy: { product: { name: 'asc' } },
          include: {
            product: { select: { id: true, sku: true, name: true, brand: true, model: true, status: true } },
            quotes: latestQuote,
            _count: { select: { quotes: true } },
          },
        },
      },
    });
    if (!s) throw new NotFoundException('Supplier not found.');
    const { categories, products, ...rest } = s;
    return {
      ...rest,
      categories: categories.map((c) => c.category),
      products: products.map(({ quotes, _count, ...p }) => ({
        ...p,
        latestQuote: quotes[0] ?? null,
        quoteCount: _count.quotes,
      })),
    };
  }

  private async setCategories(t: Tx, supplierId: string, ids: string[]) {
    const found = await t.productCategory.findMany({ where: { id: { in: ids } }, select: { id: true } });
    if (found.length !== new Set(ids).size)
      throw new BadRequestException('One of the chosen categories does not exist.');
    await t.supplierCategory.deleteMany({ where: { supplierId } });
    if (ids.length)
      await t.supplierCategory.createMany({
        data: [...new Set(ids)].map((categoryId) => ({ supplierId, categoryId })),
      });
  }

  private clean(dto: SupplierDto) {
    const t = (v?: string) => (v === undefined ? undefined : v.trim() || null);
    return {
      name: dto.name?.trim(),
      contactPerson: t(dto.contactPerson),
      phone: t(dto.phone),
      email: t(dto.email)?.toLowerCase() ?? (dto.email === undefined ? undefined : null),
      location: t(dto.location),
      website: t(dto.website),
      paymentTerms: t(dto.paymentTerms),
      deliveryArrangements: t(dto.deliveryArrangements),
      reliabilityNotes: t(dto.reliabilityNotes),
      remarks: t(dto.remarks),
      active: dto.active,
    };
  }

  async create(dto: SupplierDto, user: AuthUser, tx?: Tx) {
    if (!dto.name?.trim()) throw new BadRequestException('Enter the supplier’s business name.');
    return this.prisma.run(async (t) => {
      const code = await this.counters.next('SUP', t);
      const s = await t.supplier.create({ data: { ...this.clean(dto), name: dto.name!.trim(), code } });
      if (dto.categoryIds) await this.setCategories(t, s.id, dto.categoryIds);
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.supplier.create',
          entity: 'Supplier',
          entityId: s.id,
          summary: `${user.name} added supplier ${code} ${s.name}.`,
        },
        t,
      );
      return s;
    }, tx);
  }

  async update(id: string, dto: SupplierDto, user: AuthUser) {
    return this.prisma.run(async (t) => {
      const s = await t.supplier.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('Supplier not found.');
      const updated = await t.supplier.update({ where: { id }, data: this.clean(dto) });
      if (dto.categoryIds) await this.setCategories(t, id, dto.categoryIds);
      const what =
        dto.active === false && s.active
          ? 'deactivated'
          : dto.active === true && !s.active
            ? 'reactivated'
            : 'updated';
      await this.audit.log(
        {
          userId: user.id,
          action: `hw.supplier.${what === 'updated' ? 'update' : what === 'deactivated' ? 'deactivate' : 'activate'}`,
          entity: 'Supplier',
          entityId: id,
          summary: `${user.name} ${what} supplier ${s.code} ${updated.name}.`,
        },
        t,
      );
      return updated;
    });
  }

  // ---------- supplier ↔ product ----------

  async link(dto: SupplierProductDto, user: AuthUser) {
    if (!dto.supplierId || !dto.productId) throw new BadRequestException('Choose a supplier and a product.');
    return this.prisma.run(async (t) => {
      const [s, p] = await Promise.all([
        t.supplier.findUnique({ where: { id: dto.supplierId } }),
        t.product.findUnique({ where: { id: dto.productId } }),
      ]);
      if (!s) throw new BadRequestException('The supplier does not exist.');
      if (!p) throw new BadRequestException('The product does not exist.');
      const existing = await t.supplierProduct.findUnique({
        where: { supplierId_productId: { supplierId: s.id, productId: p.id } },
      });
      if (existing?.active) throw new BadRequestException(`${s.name} is already a supplier of ${p.name}.`);
      const data = {
        supplierModel: dto.supplierModel?.trim() || null,
        supplierSku: dto.supplierSku?.trim() || null,
        minOrderQty: dto.minOrderQty ?? null,
        leadTimeDays: dto.leadTimeDays ?? null,
        availability: dto.availability ?? 'UNCONFIRMED',
        notes: dto.notes?.trim() || null,
        availabilityCheckedAt: dto.availability && dto.availability !== 'UNCONFIRMED' ? new Date() : null,
        active: true,
      };
      const link = existing
        ? await t.supplierProduct.update({ where: { id: existing.id }, data })
        : await t.supplierProduct.create({ data: { ...data, supplierId: s.id, productId: p.id } });
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.supplier.link',
          entity: 'Product',
          entityId: p.id,
          summary: `${user.name} linked ${s.name} as a supplier of ${p.sku} ${p.name}.`,
        },
        t,
      );
      return link;
    });
  }

  async updateLink(id: string, dto: SupplierProductDto, user: AuthUser) {
    const l = await this.prisma.supplierProduct.findUnique({
      where: { id },
      include: { supplier: true, product: true },
    });
    if (!l) throw new NotFoundException('Supplier link not found.');
    const updated = await this.prisma.supplierProduct.update({
      where: { id },
      data: {
        supplierModel: dto.supplierModel === undefined ? undefined : dto.supplierModel.trim() || null,
        supplierSku: dto.supplierSku === undefined ? undefined : dto.supplierSku.trim() || null,
        minOrderQty: dto.minOrderQty,
        leadTimeDays: dto.leadTimeDays,
        active: dto.active,
        notes: dto.notes === undefined ? undefined : dto.notes.trim() || null,
        ...(dto.availability ? { availability: dto.availability, availabilityCheckedAt: new Date() } : {}),
      },
    });
    await this.audit.log({
      userId: user.id,
      action: 'hw.supplier.link.update',
      entity: 'Product',
      entityId: l.productId,
      summary: `${user.name} updated ${l.supplier.name}’s details for ${l.product.sku}${dto.availability ? ` (availability: ${dto.availability.toLowerCase()})` : ''}${dto.active === false ? ' and removed the link' : ''}.`,
    });
    return updated;
  }

  /** Append-only. A new price is always a new row; earlier quotes are never changed. */
  async addQuote(linkId: string, dto: SupplierQuoteDto, user: AuthUser) {
    return this.prisma.run(async (t) => {
      const l = await t.supplierProduct.findUnique({
        where: { id: linkId },
        include: { supplier: true, product: true },
      });
      if (!l) throw new NotFoundException('Supplier link not found.');
      if (!l.active)
        throw new BadRequestException(
          `${l.supplier.name} is no longer linked to ${l.product.name}. Link them again first.`,
        );
      const quotedOn = parseDate(dto.quotedOn);
      if (quotedOn > today()) throw new BadRequestException('The quotation date cannot be in the future.');
      const validUntil = dto.validUntil ? parseDate(dto.validUntil) : null;
      if (validUntil && validUntil < quotedOn)
        throw new BadRequestException('“Valid until” must be on or after the quotation date.');
      const currency = dto.currency ?? 'NGN';
      await this.fx.rate(currency, today(), t); // fail early when there is no rate to compare with
      const q = await t.supplierQuote.create({
        data: {
          supplierProductId: l.id,
          price: r2(dto.price),
          currency,
          quotedOn,
          validUntil,
          reference: dto.reference?.trim() || null,
          availabilityConfirmed: dto.availabilityConfirmed ?? false,
          minOrderQty: dto.minOrderQty ?? null,
          leadTimeDays: dto.leadTimeDays ?? null,
          notes: dto.notes?.trim() || null,
          enteredById: user.id,
        },
      });
      await t.supplierProduct.update({
        where: { id: l.id },
        data: {
          ...(dto.availabilityConfirmed
            ? { availability: 'CONFIRMED', availabilityCheckedAt: new Date() }
            : {}),
          ...(dto.leadTimeDays !== undefined ? { leadTimeDays: dto.leadTimeDays } : {}),
          ...(dto.minOrderQty !== undefined ? { minOrderQty: dto.minOrderQty } : {}),
        },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.supplier.quote',
          entity: 'Product',
          entityId: l.productId,
          summary: `${user.name} recorded ${l.supplier.name}’s price for ${l.product.sku}: ${fmt(q.price, currency)} (quoted ${dto.quotedOn.slice(0, 10)}${q.reference ? `, ref ${q.reference}` : ''}).`,
        },
        t,
      );
      return q;
    });
  }

  async quotes(linkId: string) {
    const l = await this.prisma.supplierProduct.findUnique({
      where: { id: linkId },
      include: {
        supplier: { select: { id: true, name: true, code: true } },
        product: { select: { id: true, sku: true, name: true } },
      },
    });
    if (!l) throw new NotFoundException('Supplier link not found.');
    const quotes = await this.prisma.supplierQuote.findMany({
      where: { supplierProductId: linkId },
      orderBy: [{ quotedOn: 'desc' }, { createdAt: 'desc' }],
    });
    const ids = [...new Set(quotes.map((q) => q.enteredById).filter(Boolean))] as string[];
    const users = ids.length
      ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
      : [];
    const names = new Map(users.map((u) => [u.id, u.name]));
    return {
      link: l,
      quotes: quotes.map((q) => ({
        ...q,
        enteredBy: q.enteredById ? (names.get(q.enteredById) ?? null) : null,
      })),
    };
  }

  // ---------- comparison ----------

  /**
   * Side-by-side supplier options for one product. Each option uses that supplier's latest quote,
   * converted to naira at today's rate, plus the extra costs given (transport, handling, other).
   * The suggestion is the lowest landed cost among available suppliers with a current quote;
   * ties go to the shorter lead time.
   */
  async compare(
    productId: string,
    extra: { transport?: string; handling?: string; other?: string; quantity?: string },
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        sku: true,
        name: true,
        brand: true,
        model: true,
        sellingPrice: true,
        currency: true,
        availability: true,
        status: true,
      },
    });
    if (!product) throw new NotFoundException('Product not found.');
    const policy = await this.settings.get('hardware');
    const now = today();
    const num = (v?: string) => {
      const n = Number(v);
      if (v && (!Number.isFinite(n) || n < 0))
        throw new BadRequestException('Extra costs must be zero or more.');
      return v ? n : 0;
    };
    const transport = num(extra.transport),
      handling = num(extra.handling),
      other = num(extra.other);
    const quantity = Math.max(1, Math.floor(Number(extra.quantity) || 1));
    const links = await this.prisma.supplierProduct.findMany({
      where: { productId, active: true },
      include: {
        supplier: true,
        quotes: { orderBy: [{ quotedOn: 'desc' }, { createdAt: 'desc' }], take: 6 },
      },
    });
    const sellingNgn = product.sellingPrice
      ? r2(D(product.sellingPrice).times(await this.fx.rate(product.currency, now)))
      : null;

    const options = [];
    for (const l of links) {
      const q = l.quotes[0] ?? null;
      const rate = q ? await this.fx.rate(q.currency, now) : null;
      const priceNgn = q && rate ? r2(D(q.price).times(rate)) : null;
      const age = q ? daysBetween(q.quotedOn, now) : null;
      const expired = !!(q?.validUntil && q.validUntil < now);
      const stale = age !== null && age > policy.staleQuoteDays;
      const moqProblem = !!(l.minOrderQty && quantity < l.minOrderQty);
      const breakdown = priceNgn
        ? price({
            supplierPrice: priceNgn,
            transport,
            handling,
            other,
            sellingPrice: sellingNgn ?? undefined,
            markupType: 'FIXED',
            markupValue: 0,
          })
        : null;
      const issues: string[] = [];
      if (!l.supplier.active) issues.push('Supplier inactive');
      if (l.availability === 'UNAVAILABLE') issues.push('Unavailable');
      if (!q) issues.push('No price yet');
      if (expired) issues.push('Quote expired');
      else if (stale) issues.push(`Quote ${age} days old`);
      if (moqProblem) issues.push(`Minimum order ${l.minOrderQty}`);
      options.push({
        linkId: l.id,
        supplier: {
          id: l.supplier.id,
          code: l.supplier.code,
          name: l.supplier.name,
          active: l.supplier.active,
          location: l.supplier.location,
          reliabilityNotes: l.supplier.reliabilityNotes,
        },
        supplierModel: l.supplierModel,
        availability: l.availability,
        availabilityCheckedAt: l.availabilityCheckedAt,
        minOrderQty: l.minOrderQty,
        leadTimeDays: q?.leadTimeDays ?? l.leadTimeDays,
        quote: q
          ? {
              id: q.id,
              price: q.price,
              currency: q.currency,
              quotedOn: q.quotedOn,
              validUntil: q.validUntil,
              reference: q.reference,
              availabilityConfirmed: q.availabilityConfirmed,
            }
          : null,
        priceNgn: priceNgn?.toFixed(2) ?? null,
        landedCostNgn: breakdown?.landedCost ?? null,
        totalForQuantity: breakdown ? r2(D(breakdown.landedCost).times(quantity)).toFixed(2) : null,
        marginAtCurrentPrice: breakdown && sellingNgn ? marginOf(sellingNgn, breakdown.landedCost) : null,
        ageDays: age,
        stale,
        expired,
        issues,
        eligible: !!q && !expired && l.availability !== 'UNAVAILABLE' && l.supplier.active && !moqProblem,
        history: l.quotes.map((h) => ({
          id: h.id,
          price: h.price,
          currency: h.currency,
          quotedOn: h.quotedOn,
          reference: h.reference,
        })),
        suggested: false,
      });
    }
    const ranked = options
      .filter((o) => o.eligible)
      .sort(
        (a, b) =>
          D(a.landedCostNgn!).comparedTo(D(b.landedCostNgn!)) ||
          (a.leadTimeDays ?? 999) - (b.leadTimeDays ?? 999),
      );
    if (ranked[0]) ranked[0].suggested = true;
    options.sort(
      (a, b) =>
        Number(b.suggested) - Number(a.suggested) ||
        (a.landedCostNgn && b.landedCostNgn
          ? D(a.landedCostNgn).comparedTo(D(b.landedCostNgn))
          : a.landedCostNgn
            ? -1
            : 1),
    );
    const best = ranked[0];
    return {
      product,
      quantity,
      extraCosts: { transport, handling, other },
      sellingPriceNgn: sellingNgn?.toFixed(2) ?? null,
      minMarginPercent: policy.minMarginPercent,
      staleQuoteDays: policy.staleQuoteDays,
      options,
      suggestion: best
        ? {
            linkId: best.linkId,
            supplier: best.supplier.name,
            landedCostNgn: best.landedCostNgn,
            reason: `Lowest landed cost among ${ranked.length} supplier${ranked.length === 1 ? '' : 's'} with a current price${ranked.length > 1 && best.leadTimeDays !== null ? `; lead time ${best.leadTimeDays} day${best.leadTimeDays === 1 ? '' : 's'}` : ''}.`,
            priceAtMinMargin: r2(D(best.landedCostNgn!).dividedBy(1 - policy.minMarginPercent / 100)).toFixed(
              2,
            ),
          }
        : null,
    };
  }
}
