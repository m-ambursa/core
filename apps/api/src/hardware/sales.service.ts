import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { HardwareQuoteStatus, Prisma } from '@prisma/client';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { FxService } from '../core/fx.service';
import { PrismaService, Tx } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { AuthUser, canSeeCosts } from '../common/decorators';
import { addDays, parseDate, today } from '../common/dates';
import { computeTotals } from '../common/invoice-utils';
import { D, Dec, fmt, r2, sum } from '../common/money';
import { landedCost, marginOf } from './pricing';
import { SuppliersService } from './suppliers.service';
import { EnquiryDto, EnquiryUpdateDto, QuoteDto, QuoteLineDto } from './sales.dto';

type LineData = Omit<Prisma.HardwareQuoteLineCreateWithoutQuoteInput, never>;

interface PricedLine {
  unitPrice: Dec | number | string;
  landedCost: Dec | number | string | null;
  quantity: number;
  amount: Dec | number | string;
}

/** Estimated profit for a set of lines, after the discount. Null when any cost is unknown. */
export function estimate(lines: PricedLine[], discount: Dec | number | string) {
  if (lines.some((l) => l.landedCost === null)) return { cost: null, profit: null, margin: null };
  const revenue = r2(sum(lines.map((l) => l.amount)).minus(D(discount)));
  const cost = r2(sum(lines.map((l) => D(l.landedCost!).times(l.quantity))));
  return {
    cost: cost.toFixed(2),
    profit: r2(revenue.minus(cost)).toFixed(2),
    margin: marginOf(revenue, cost),
  };
}

/** Enquiries and hardware quotations. */
@Injectable()
export class SalesService implements OnModuleInit {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
    private fx: FxService,
    private settings: SettingsService,
    private approvals: ApprovalsService,
    private suppliers: SuppliersService,
  ) {}

  onModuleInit() {
    this.approvals.register('PRICE_OVERRIDE', {
      onApprove: async (tx, req) => {
        await tx.hardwareQuote.update({ where: { id: req.refId }, data: { overrideApprovedAt: new Date() } });
      },
      onReject: async () => undefined,
    });
  }

  // ---------- enquiries ----------

  enquiries(q: { status?: string; search?: string }) {
    const where: Prisma.EnquiryWhereInput = {};
    if (q.status && ['NEW', 'CONTACTED', 'QUOTED', 'CLOSED'].includes(q.status))
      where.status = q.status as 'NEW';
    const s = q.search?.trim();
    if (s)
      where.OR = ['number', 'name', 'company', 'email', 'message'].map((f) => ({
        [f]: { contains: s, mode: 'insensitive' },
      }));
    return this.prisma.enquiry.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        client: { select: { id: true, name: true } },
        quotes: { select: { id: true, number: true } },
      },
    });
  }

  async createEnquiry(dto: EnquiryDto & { items?: Prisma.InputJsonValue }, source: string, user?: AuthUser) {
    return this.prisma.run(async (tx) => {
      const number = await this.counters.next('ENQ', tx);
      const e = await tx.enquiry.create({
        data: {
          number,
          clientId: dto.clientId || null,
          name: dto.name.trim(),
          company: dto.company?.trim() || null,
          email: dto.email?.trim().toLowerCase() || null,
          phone: dto.phone?.trim() || null,
          message: dto.message.trim(),
          items: dto.items,
          source,
        },
      });
      await this.audit.log(
        {
          userId: user?.id,
          action: 'hw.enquiry.create',
          entity: 'Enquiry',
          entityId: e.id,
          summary: `${user?.name ?? 'The website'} added enquiry ${number} from ${e.name}.`,
        },
        tx,
      );
      return e;
    });
  }

  async updateEnquiry(id: string, dto: EnquiryUpdateDto, user: AuthUser) {
    const e = await this.prisma.enquiry.findUnique({ where: { id } });
    if (!e) throw new NotFoundException('Enquiry not found.');
    const updated = await this.prisma.enquiry.update({ where: { id }, data: dto });
    await this.audit.log({
      userId: user.id,
      action: 'hw.enquiry.update',
      entity: 'Enquiry',
      entityId: id,
      summary: `${user.name} updated enquiry ${e.number}${dto.status ? ` to ${dto.status.toLowerCase()}` : ''}.`,
    });
    return updated;
  }

  // ---------- quotation lines ----------

  /**
   * Turn a requested line into a stored one, with its cost saved as it is today. Roles that may not
   * see costs cannot set them: they get the suggested supplier's cost, out of sight.
   */
  private async line(tx: Tx, l: QuoteLineDto, sort: number, user: AuthUser): Promise<LineData> {
    const product = l.productId ? await tx.product.findUnique({ where: { id: l.productId } }) : null;
    if (l.productId && !product) throw new BadRequestException('One of the products no longer exists.');
    if (product && (product.status === 'ARCHIVED' || product.availability === 'DISCONTINUED'))
      throw new BadRequestException(`${product.name} is no longer sold.`);
    const description =
      l.description?.trim() ||
      (product ? [product.name, product.model].filter(Boolean).join(' · ') : undefined);
    if (!description) throw new BadRequestException('Every line needs a product or a description.');

    let unitPrice = l.unitPrice;
    if (unitPrice === undefined && product?.sellingPrice)
      unitPrice = D(product.sellingPrice)
        .times(await this.fx.rate(product.currency, today(), tx))
        .toNumber();
    if (unitPrice === undefined) throw new BadRequestException(`Enter a selling price for ${description}.`);

    const costs = canSeeCosts(user.role) ? l : ({ quantity: l.quantity } as QuoteLineDto);
    let supplierId: string | null = null;
    let supplierQuoteId: string | null = null;
    let supplierPrice: Dec | null = costs.supplierPrice !== undefined ? r2(costs.supplierPrice) : null;
    let wanted = costs.supplierQuoteId;
    if (!wanted && supplierPrice === null && product) {
      const comparison = await this.suppliers.compare(product.id, { quantity: String(l.quantity) });
      wanted = comparison.options.find((o) => o.suggested)?.quote?.id;
    }
    if (wanted) {
      const q = await tx.supplierQuote.findUnique({
        where: { id: wanted },
        include: { supplierProduct: true },
      });
      if (!q || (product && q.supplierProduct.productId !== product.id))
        throw new BadRequestException(`That supplier price does not belong to ${description}.`);
      supplierId = q.supplierProduct.supplierId;
      supplierQuoteId = q.id;
      supplierPrice ??= r2(D(q.price).times(await this.fx.rate(q.currency, today(), tx)));
    }
    const cost =
      supplierPrice === null
        ? null
        : landedCost({
            supplierPrice,
            transport: costs.transport,
            handling: costs.handling,
            other: costs.otherCost,
          });
    return {
      productId: product?.id ?? null,
      description,
      quantity: l.quantity,
      unitPrice: r2(unitPrice),
      amount: r2(D(unitPrice).times(l.quantity)),
      supplierId,
      supplierQuoteId,
      supplierPrice,
      transport: cost?.transport ?? 0,
      handling: cost?.handling ?? 0,
      otherCost: cost?.other ?? 0,
      landedCost: cost?.landed ?? null,
      sort,
    };
  }

  private async build(tx: Tx, dto: QuoteDto, user: AuthUser) {
    const client = await tx.client.findUnique({ where: { id: dto.clientId } });
    if (!client) throw new BadRequestException('Choose a valid client.');
    const lines: LineData[] = [];
    for (const [i, l] of dto.lines.entries()) lines.push(await this.line(tx, l, i, user));
    // Every hardware sale carries VAT, so every deposit does too.
    const { vatRate } = await this.settings.get('policy', tx);
    const delivery = r2(dto.deliveryCharge ?? 0);
    const goods = r2(sum(lines.map((l) => l.amount as Dec)));
    const discount = r2(dto.discountAmount ?? 0);
    if (discount.greaterThan(goods))
      throw new BadRequestException('The discount cannot be larger than the goods total.');
    const totals = computeTotals(
      [
        ...lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice as Dec })),
        ...(delivery.isZero() ? [] : [{ quantity: 1, unitPrice: delivery }]),
      ],
      { discountAmount: discount, vatRate },
    );
    const issueDate = today();
    const validUntil = dto.validUntil ? parseDate(dto.validUntil) : addDays(issueDate, 14);
    if (validUntil < issueDate)
      throw new BadRequestException('The quotation must be valid until today or later.');
    return {
      lines,
      data: {
        clientId: client.id,
        enquiryId: dto.enquiryId || null,
        issueDate,
        validUntil,
        discountAmount: discount,
        deliveryCharge: delivery,
        vatRate: D(vatRate),
        subtotal: totals.subtotal,
        vatAmount: totals.vatAmount,
        total: totals.total,
        notes: dto.notes?.trim() || null,
      },
    };
  }

  /** Ask the Founder to allow a price below the minimum margin. */
  private async requestOverride(
    tx: Tx,
    quote: { id: string; number: string; total: Dec; discountAmount: Dec; lines: PricedLine[] },
    user: AuthUser,
  ) {
    const { minMarginPercent } = await this.settings.get('hardware', tx);
    const e = estimate(quote.lines, quote.discountAmount);
    // The order margin, or any single line, below the floor needs approval.
    const low =
      (e.margin !== null && e.margin < minMarginPercent) ||
      quote.lines.some((l) => {
        const m = l.landedCost === null ? null : marginOf(l.unitPrice, l.landedCost);
        return m !== null && m < minMarginPercent;
      });
    if (!low) return false;
    if (user.role === 'FOUNDER') {
      await tx.hardwareQuote.update({ where: { id: quote.id }, data: { overrideApprovedAt: new Date() } });
      return false;
    }
    await this.approvals.create(
      {
        type: 'PRICE_OVERRIDE',
        refId: quote.id,
        title: `Price below minimum margin on ${quote.number}`,
        amount: D(quote.total),
        currency: 'NGN',
        requestedById: user.id,
      },
      tx,
    );
    return true;
  }

  // ---------- quotations ----------

  /** Remove supplier and cost fields for roles that may not see them. */
  present<
    Q extends {
      lines: (PricedLine & Record<string, unknown>)[];
      discountAmount: Dec;
      validUntil: Date;
      status: HardwareQuoteStatus;
    },
  >(q: Q, user: AuthUser) {
    const expired = q.status === 'SENT' && q.validUntil < today();
    if (canSeeCosts(user.role)) return { ...q, expired, estimate: estimate(q.lines, q.discountAmount) };
    return {
      ...q,
      expired,
      lines: q.lines.map((l) => {
        const {
          supplierId: _a,
          supplierQuoteId: _b,
          supplierPrice: _c,
          transport: _d,
          handling: _e,
          otherCost: _f,
          landedCost: _g,
          expectedCost: _h,
          procurements: _i,
          ...rest
        } = l;
        return rest;
      }),
    };
  }

  async quotes(q: { status?: string; search?: string; clientId?: string }) {
    const where: Prisma.HardwareQuoteWhereInput = {};
    if (q.status && q.status in HardwareQuoteStatus) where.status = q.status as HardwareQuoteStatus;
    if (q.clientId) where.clientId = q.clientId;
    const s = q.search?.trim();
    if (s)
      where.OR = [
        { number: { contains: s, mode: 'insensitive' } },
        { client: { name: { contains: s, mode: 'insensitive' } } },
      ];
    const rows = await this.prisma.hardwareQuote.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        client: { select: { id: true, name: true } },
        order: { select: { id: true, number: true } },
      },
    });
    return rows.map((r) => ({ ...r, expired: r.status === 'SENT' && r.validUntil < today() }));
  }

  async quote(id: string, user: AuthUser) {
    const q = await this.prisma.hardwareQuote.findUnique({
      where: { id },
      include: {
        client: true,
        enquiry: { select: { id: true, number: true } },
        order: { select: { id: true, number: true } },
        lines: { orderBy: { sort: 'asc' } },
      },
    });
    if (!q) throw new NotFoundException('Quotation not found.');
    const approval = await this.prisma.approvalRequest.findFirst({
      where: { type: 'PRICE_OVERRIDE', refId: id },
      orderBy: { createdAt: 'desc' },
      select: { status: true, comment: true },
    });
    const activity = await this.audit.list('HardwareQuote', id, 50);
    const shown = this.present(q as never, user) as Record<string, unknown>;
    return { ...shown, approval, activity };
  }

  async saveQuote(id: string | null, dto: QuoteDto, user: AuthUser) {
    const saved = await this.prisma.run(async (tx) => {
      const existing = id ? await tx.hardwareQuote.findUnique({ where: { id } }) : null;
      if (id && !existing) throw new NotFoundException('Quotation not found.');
      if (existing && !['DRAFT', 'SENT', 'REJECTED'].includes(existing.status))
        throw new BadRequestException(
          `${existing.number} is ${existing.status.toLowerCase()} and cannot be edited.`,
        );
      const { lines, data } = await this.build(tx, dto, user);
      let quote;
      if (existing) {
        await tx.hardwareQuoteLine.deleteMany({ where: { quoteId: existing.id } });
        // An edit goes back to draft and needs any price approval again.
        quote = await tx.hardwareQuote.update({
          where: { id: existing.id },
          data: {
            ...data,
            status: 'DRAFT',
            sentAt: null,
            overrideApprovedAt: null,
            lines: { create: lines },
          },
          include: { lines: true },
        });
        await tx.approvalRequest.updateMany({
          where: { type: 'PRICE_OVERRIDE', refId: existing.id, status: 'PENDING' },
          data: { status: 'REJECTED', comment: 'The quotation changed.', decidedAt: new Date() },
        });
      } else {
        quote = await tx.hardwareQuote.create({
          data: {
            ...data,
            number: await this.counters.next('HQ', tx),
            createdById: user.id,
            lines: { create: lines },
          },
          include: { lines: true },
        });
        if (data.enquiryId)
          await tx.enquiry.update({
            where: { id: data.enquiryId },
            data: { status: 'QUOTED', clientId: data.clientId },
          });
      }
      await this.requestOverride(tx, quote, user);
      await this.audit.log(
        {
          userId: user.id,
          action: existing ? 'hw.quote.update' : 'hw.quote.create',
          entity: 'HardwareQuote',
          entityId: quote.id,
          summary: `${user.name} ${existing ? 'edited' : 'created'} quotation ${quote.number} (${fmt(quote.total)}).`,
        },
        tx,
      );
      return quote;
    });
    return this.quote(saved.id, user);
  }

  async setQuoteStatus(id: string, status: 'SENT' | 'ACCEPTED' | 'REJECTED', user: AuthUser) {
    await this.prisma.run(async (tx) => {
      const q = await tx.hardwareQuote.findUnique({ where: { id }, include: { lines: true } });
      if (!q) throw new NotFoundException('Quotation not found.');
      const allowed = { SENT: ['DRAFT', 'SENT'], ACCEPTED: ['SENT'], REJECTED: ['DRAFT', 'SENT'] }[status];
      if (!allowed.includes(q.status))
        throw new BadRequestException(
          `${q.number} is ${q.status.toLowerCase()} and cannot be marked ${status.toLowerCase()}.`,
        );
      if (status !== 'REJECTED') {
        const approved = q.overrideApprovedAt !== null;
        if (!approved) {
          const { minMarginPercent } = await this.settings.get('hardware', tx);
          const low = q.lines.some((l) => {
            const m = l.landedCost === null ? null : marginOf(l.unitPrice, l.landedCost);
            return m !== null && m < minMarginPercent;
          });
          const e = estimate(q.lines, q.discountAmount);
          if (low || (e.margin !== null && e.margin < minMarginPercent))
            throw new BadRequestException(
              `${q.number} is priced below the minimum margin. The Founder has to approve it first.`,
            );
        }
        if (q.validUntil < today())
          throw new BadRequestException(
            `${q.number} has expired. Edit it to set a new date and current prices.`,
          );
      }
      await tx.hardwareQuote.update({
        where: { id },
        data: {
          status,
          ...(status === 'SENT' ? { sentAt: new Date() } : {}),
          ...(status === 'ACCEPTED' ? { acceptedAt: new Date() } : {}),
        },
      });
      await this.audit.log(
        {
          userId: user.id,
          action: `hw.quote.${status.toLowerCase()}`,
          entity: 'HardwareQuote',
          entityId: id,
          summary: `${user.name} marked ${q.number} ${status.toLowerCase()}.`,
        },
        tx,
      );
    });
    return this.quote(id, user);
  }

  /** An accepted quotation becomes an order, with today's saved costs as the expected cost. */
  async convert(id: string, user: AuthUser) {
    return this.prisma.run(async (tx) => {
      const q = await tx.hardwareQuote.findUnique({
        where: { id },
        include: { lines: { orderBy: { sort: 'asc' } }, order: true },
      });
      if (!q) throw new NotFoundException('Quotation not found.');
      if (q.status !== 'ACCEPTED' || q.order)
        throw new BadRequestException(
          'Only an accepted quotation that has no order yet can become an order.',
        );
      const order = await tx.hardwareOrder.create({
        data: {
          number: await this.counters.next('HO', tx),
          clientId: q.clientId,
          quoteId: q.id,
          discountAmount: q.discountAmount,
          deliveryCharge: q.deliveryCharge,
          vatRate: q.vatRate,
          subtotal: q.subtotal,
          vatAmount: q.vatAmount,
          total: q.total,
          notes: q.notes,
          createdById: user.id,
          assigneeId: user.id,
          lines: {
            create: q.lines.map((l) => ({
              productId: l.productId,
              description: l.description,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              amount: l.amount,
              supplierId: l.supplierId,
              expectedCost: l.landedCost,
              sort: l.sort,
            })),
          },
        },
      });
      await tx.hardwareQuote.update({ where: { id }, data: { status: 'CONVERTED' } });
      await this.audit.log(
        {
          userId: user.id,
          action: 'hw.order.create',
          entity: 'HardwareOrder',
          entityId: order.id,
          summary: `${user.name} turned ${q.number} into order ${order.number}.`,
        },
        tx,
      );
      return order;
    });
  }
}
