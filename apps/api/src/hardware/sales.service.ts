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

// The shape of a quotation line to save.
type LineData = Omit<Prisma.HardwareQuoteLineCreateWithoutQuoteInput, never>;

// What is needed to estimate profit.
interface PricedLine {
  // Price each.
  unitPrice: Dec | number | string;
  // Cost each, if known.
  landedCost: Dec | number | string | null;
  // How many.
  quantity: number;
  // Line total.
  amount: Dec | number | string;
}

/** Estimated profit for a set of lines, after the discount. Null when any cost is unknown. */
// estimate: expected profit on some lines.
export function estimate(lines: PricedLine[], discount: Dec | number | string) {
  // One unknown cost makes the whole figure unknown.
  if (lines.some((l) => l.landedCost === null)) return { cost: null, profit: null, margin: null };
  // Sales after discount.
  const revenue = r2(sum(lines.map((l) => l.amount)).minus(D(discount)));
  // Total cost.
  const cost = r2(sum(lines.map((l) => D(l.landedCost!).times(l.quantity))));
  // Return cost, profit and margin.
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

  // At start-up, say what approving a low price does.
  onModuleInit() {
    // For price overrides:
    this.approvals.register('PRICE_OVERRIDE', {
      // approval stamps the quotation,
      onApprove: async (tx, req) => {
        await tx.hardwareQuote.update({ where: { id: req.refId }, data: { overrideApprovedAt: new Date() } });
      },
      // rejection changes nothing.
      onReject: async () => undefined,
    });
  }

  // ---------- enquiries ----------

  // enquiries: the enquiry list.
  enquiries(q: { status?: string; search?: string }) {
    // Filters.
    const where: Prisma.EnquiryWhereInput = {};
    // By status, if valid.
    if (q.status && ['NEW', 'CONTACTED', 'QUOTED', 'CLOSED'].includes(q.status))
      where.status = q.status as 'NEW';
    // Search text.
    const s = q.search?.trim();
    if (s)
      // Look in these five fields.
      where.OR = ['number', 'name', 'company', 'email', 'message'].map((f) => ({
        [f]: { contains: s, mode: 'insensitive' },
      }));
    // Newest 200, with client and quotations.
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

  // createEnquiry: record a new enquiry.
  async createEnquiry(dto: EnquiryDto & { items?: Prisma.InputJsonValue }, source: string, user?: AuthUser) {
    // All or nothing.
    return this.prisma.run(async (tx) => {
      // Next number.
      const number = await this.counters.next('ENQ', tx);
      // Save it, trimming the text.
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
      // Audit line.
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
      // Return it.
      return e;
    });
  }

  // updateEnquiry: change status or handler.
  async updateEnquiry(id: string, dto: EnquiryUpdateDto, user: AuthUser) {
    // Find it.
    const e = await this.prisma.enquiry.findUnique({ where: { id } });
    // It must exist.
    if (!e) throw new NotFoundException('Enquiry not found.');
    // Save the change.
    const updated = await this.prisma.enquiry.update({ where: { id }, data: dto });
    // Record it.
    await this.audit.log({
      userId: user.id,
      action: 'hw.enquiry.update',
      entity: 'Enquiry',
      entityId: id,
      summary: `${user.name} updated enquiry ${e.number}${dto.status ? ` to ${dto.status.toLowerCase()}` : ''}.`,
    });
    // Return it.
    return updated;
  }

  // ---------- quotation lines ----------

  /**
   * Turn a requested line into a stored one, with its cost saved as it is today. Roles that may not
   * see costs cannot set them: they get the suggested supplier's cost, out of sight.
   */
  // line: price and cost one quotation line.
  private async line(tx: Tx, l: QuoteLineDto, sort: number, user: AuthUser): Promise<LineData> {
    // The product, if chosen.
    const product = l.productId ? await tx.product.findUnique({ where: { id: l.productId } }) : null;
    // A chosen product must exist.
    if (l.productId && !product) throw new BadRequestException('One of the products no longer exists.');
    // And still be sold.
    if (product && (product.status === 'ARCHIVED' || product.availability === 'DISCONTINUED'))
      throw new BadRequestException(`${product.name} is no longer sold.`);
    // Use the typed description, else the product's name.
    const description =
      l.description?.trim() ||
      (product ? [product.name, product.model].filter(Boolean).join(' · ') : undefined);
    // A line needs one.
    if (!description) throw new BadRequestException('Every line needs a product or a description.');

    // Price each.
    let unitPrice = l.unitPrice;
    // None typed: use the product's price,
    if (unitPrice === undefined && product?.sellingPrice)
      unitPrice = D(product.sellingPrice)
        // converted to naira.
        .times(await this.fx.rate(product.currency, today(), tx))
        .toNumber();
    // A price is required.
    if (unitPrice === undefined) throw new BadRequestException(`Enter a selling price for ${description}.`);

    // Ignore cost fields from people who may not see costs.
    const costs = canSeeCosts(user.role) ? l : ({ quantity: l.quantity } as QuoteLineDto);
    // Supplier.
    let supplierId: string | null = null;
    // Supplier's quote.
    let supplierQuoteId: string | null = null;
    // Typed supplier price, if any.
    let supplierPrice: Dec | null = costs.supplierPrice !== undefined ? r2(costs.supplierPrice) : null;
    // Chosen supplier quote.
    let wanted = costs.supplierQuoteId;
    // Nothing given:
    if (!wanted && supplierPrice === null && product) {
      // compare suppliers,
      const comparison = await this.suppliers.compare(product.id, { quantity: String(l.quantity) });
      // and take the suggested one.
      wanted = comparison.options.find((o) => o.suggested)?.quote?.id;
    }
    // Using a supplier quote:
    if (wanted) {
      // load it.
      const q = await tx.supplierQuote.findUnique({
        where: { id: wanted },
        include: { supplierProduct: true },
      });
      // It must be for this product.
      if (!q || (product && q.supplierProduct.productId !== product.id))
        throw new BadRequestException(`That supplier price does not belong to ${description}.`);
      // Note the supplier,
      supplierId = q.supplierProduct.supplierId;
      supplierQuoteId = q.id;
      // and its price in naira.
      supplierPrice ??= r2(D(q.price).times(await this.fx.rate(q.currency, today(), tx)));
    }
    // Total cost, unknown without a supplier price.
    const cost =
      supplierPrice === null
        ? null
        : landedCost({
            supplierPrice,
            transport: costs.transport,
            handling: costs.handling,
            other: costs.otherCost,
          });
    // The line to save.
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

  // build: work out a whole quotation.
  private async build(tx: Tx, dto: QuoteDto, user: AuthUser) {
    // The customer.
    const client = await tx.client.findUnique({ where: { id: dto.clientId } });
    // Must exist.
    if (!client) throw new BadRequestException('Choose a valid client.');
    const lines: LineData[] = [];
    // Price each line in turn.
    for (const [i, l] of dto.lines.entries()) lines.push(await this.line(tx, l, i, user));
    // Every hardware sale carries VAT, so every deposit does too.
    // Current VAT rate.
    const { vatRate } = await this.settings.get('policy', tx);
    // Delivery charge.
    const delivery = r2(dto.deliveryCharge ?? 0);
    // Goods total.
    const goods = r2(sum(lines.map((l) => l.amount as Dec)));
    // Discount.
    const discount = r2(dto.discountAmount ?? 0);
    // Cannot exceed the goods.
    if (discount.greaterThan(goods))
      throw new BadRequestException('The discount cannot be larger than the goods total.');
    // Totals, with delivery taxed too.
    const totals = computeTotals(
      [
        ...lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice as Dec })),
        ...(delivery.isZero() ? [] : [{ quantity: 1, unitPrice: delivery }]),
      ],
      { discountAmount: discount, vatRate },
    );
    // Dated today.
    const issueDate = today();
    // Valid two weeks unless set.
    const validUntil = dto.validUntil ? parseDate(dto.validUntil) : addDays(issueDate, 14);
    // Not already expired.
    if (validUntil < issueDate)
      throw new BadRequestException('The quotation must be valid until today or later.');
    // Return lines and header.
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
  // requestOverride: handle a price that is too low.
  private async requestOverride(
    tx: Tx,
    quote: { id: string; number: string; total: Dec; discountAmount: Dec; lines: PricedLine[] },
    user: AuthUser,
  ) {
    // The lowest margin allowed.
    const { minMarginPercent } = await this.settings.get('hardware', tx);
    // Margin of the whole quotation.
    const e = estimate(quote.lines, quote.discountAmount);
    // The order margin, or any single line, below the floor needs approval.
    // Too low overall, or on any line?
    const low =
      (e.margin !== null && e.margin < minMarginPercent) ||
      quote.lines.some((l) => {
        const m = l.landedCost === null ? null : marginOf(l.unitPrice, l.landedCost);
        return m !== null && m < minMarginPercent;
      });
    // Fine: nothing to do.
    if (!low) return false;
    // The Founder approves it on the spot.
    if (user.role === 'FOUNDER') {
      await tx.hardwareQuote.update({ where: { id: quote.id }, data: { overrideApprovedAt: new Date() } });
      return false;
    }
    // Others ask the Founder.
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
    // Say that approval is needed.
    return true;
  }

  // ---------- quotations ----------

  /** Remove supplier and cost fields for roles that may not see them. */
  // present: prepare a quotation for this viewer.
  present<
    Q extends {
      lines: (PricedLine & Record<string, unknown>)[];
      discountAmount: Dec;
      validUntil: Date;
      status: HardwareQuoteStatus;
    },
  >(q: Q, user: AuthUser) {
    // Has a sent quotation run out?
    const expired = q.status === 'SENT' && q.validUntil < today();
    // Cost roles get everything.
    if (canSeeCosts(user.role)) return { ...q, expired, estimate: estimate(q.lines, q.discountAmount) };
    // Others get it...
    return {
      ...q,
      expired,
      // ...with every cost field removed from each line.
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

  // quotes: the quotation list.
  async quotes(q: { status?: string; search?: string; clientId?: string }) {
    // Filters.
    const where: Prisma.HardwareQuoteWhereInput = {};
    // By status.
    if (q.status && q.status in HardwareQuoteStatus) where.status = q.status as HardwareQuoteStatus;
    // By customer.
    if (q.clientId) where.clientId = q.clientId;
    const s = q.search?.trim();
    // Search number or customer.
    if (s)
      where.OR = [
        { number: { contains: s, mode: 'insensitive' } },
        { client: { name: { contains: s, mode: 'insensitive' } } },
      ];
    // Newest 200.
    const rows = await this.prisma.hardwareQuote.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        client: { select: { id: true, name: true } },
        order: { select: { id: true, number: true } },
      },
    });
    // Flag expired ones.
    return rows.map((r) => ({ ...r, expired: r.status === 'SENT' && r.validUntil < today() }));
  }

  // quote: one quotation in full.
  async quote(id: string, user: AuthUser) {
    // Load it.
    const q = await this.prisma.hardwareQuote.findUnique({
      where: { id },
      include: {
        client: true,
        enquiry: { select: { id: true, number: true } },
        order: { select: { id: true, number: true } },
        lines: { orderBy: { sort: 'asc' } },
      },
    });
    // It must exist.
    if (!q) throw new NotFoundException('Quotation not found.');
    // Latest price approval request.
    const approval = await this.prisma.approvalRequest.findFirst({
      where: { type: 'PRICE_OVERRIDE', refId: id },
      orderBy: { createdAt: 'desc' },
      select: { status: true, comment: true },
    });
    // History.
    const activity = await this.audit.list('HardwareQuote', id, 50);
    // Hide costs if needed.
    const shown = this.present(q as never, user) as Record<string, unknown>;
    // Return everything.
    return { ...shown, approval, activity };
  }

  // saveQuote: create or edit.
  async saveQuote(id: string | null, dto: QuoteDto, user: AuthUser) {
    // All or nothing.
    const saved = await this.prisma.run(async (tx) => {
      // The existing one, when editing.
      const existing = id ? await tx.hardwareQuote.findUnique({ where: { id } }) : null;
      // Must exist.
      if (id && !existing) throw new NotFoundException('Quotation not found.');
      // Accepted or converted ones are locked.
      if (existing && !['DRAFT', 'SENT', 'REJECTED'].includes(existing.status))
        throw new BadRequestException(
          `${existing.number} is ${existing.status.toLowerCase()} and cannot be edited.`,
        );
      // Work out the figures.
      const { lines, data } = await this.build(tx, dto, user);
      let quote;
      // Editing:
      if (existing) {
        // replace the lines,
        await tx.hardwareQuoteLine.deleteMany({ where: { quoteId: existing.id } });
        // An edit goes back to draft and needs any price approval again.
        // and update as a fresh draft.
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
        // Cancel any pending approval.
        await tx.approvalRequest.updateMany({
          where: { type: 'PRICE_OVERRIDE', refId: existing.id, status: 'PENDING' },
          data: { status: 'REJECTED', comment: 'The quotation changed.', decidedAt: new Date() },
        });
        // New:
      } else {
        // create it with a number.
        quote = await tx.hardwareQuote.create({
          data: {
            ...data,
            number: await this.counters.next('HQ', tx),
            createdById: user.id,
            lines: { create: lines },
          },
          include: { lines: true },
        });
        // Mark its enquiry as quoted.
        if (data.enquiryId)
          await tx.enquiry.update({
            where: { id: data.enquiryId },
            data: { status: 'QUOTED', clientId: data.clientId },
          });
      }
      // Ask for approval if too cheap.
      await this.requestOverride(tx, quote, user);
      // Audit line.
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
      // Return it.
      return quote;
    });
    // Send back the full view.
    return this.quote(saved.id, user);
  }

  // setQuoteStatus: sent, accepted or rejected.
  async setQuoteStatus(id: string, status: 'SENT' | 'ACCEPTED' | 'REJECTED', user: AuthUser) {
    // All or nothing.
    await this.prisma.run(async (tx) => {
      // Load it.
      const q = await tx.hardwareQuote.findUnique({ where: { id }, include: { lines: true } });
      // Must exist.
      if (!q) throw new NotFoundException('Quotation not found.');
      // Which current statuses allow this change.
      const allowed = { SENT: ['DRAFT', 'SENT'], ACCEPTED: ['SENT'], REJECTED: ['DRAFT', 'SENT'] }[status];
      // Refuse others.
      if (!allowed.includes(q.status))
        throw new BadRequestException(
          `${q.number} is ${q.status.toLowerCase()} and cannot be marked ${status.toLowerCase()}.`,
        );
      // Sending or accepting needs checks:
      if (status !== 'REJECTED') {
        // already approved?
        const approved = q.overrideApprovedAt !== null;
        // If not,
        if (!approved) {
          // check each line
          const { minMarginPercent } = await this.settings.get('hardware', tx);
          const low = q.lines.some((l) => {
            const m = l.landedCost === null ? null : marginOf(l.unitPrice, l.landedCost);
            return m !== null && m < minMarginPercent;
          });
          // and the whole against the minimum margin.
          const e = estimate(q.lines, q.discountAmount);
          // Too low: the Founder must approve.
          if (low || (e.margin !== null && e.margin < minMarginPercent))
            throw new BadRequestException(
              `${q.number} is priced below the minimum margin. The Founder has to approve it first.`,
            );
        }
        // It must not have expired.
        if (q.validUntil < today())
          throw new BadRequestException(
            `${q.number} has expired. Edit it to set a new date and current prices.`,
          );
      }
      // Save the status and its date.
      await tx.hardwareQuote.update({
        where: { id },
        data: {
          status,
          ...(status === 'SENT' ? { sentAt: new Date() } : {}),
          ...(status === 'ACCEPTED' ? { acceptedAt: new Date() } : {}),
        },
      });
      // Audit line.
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
    // Return it.
    return this.quote(id, user);
  }

  /** An accepted quotation becomes an order, with today's saved costs as the expected cost. */
  // convert: make an order from a quotation.
  async convert(id: string, user: AuthUser) {
    // All or nothing.
    return this.prisma.run(async (tx) => {
      // Load it.
      const q = await tx.hardwareQuote.findUnique({
        where: { id },
        include: { lines: { orderBy: { sort: 'asc' } }, order: true },
      });
      // Must exist.
      if (!q) throw new NotFoundException('Quotation not found.');
      // Only accepted, and only once.
      if (q.status !== 'ACCEPTED' || q.order)
        throw new BadRequestException(
          'Only an accepted quotation that has no order yet can become an order.',
        );
      // Create the order, copying the figures.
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
          // Copy each line, keeping its cost as expected cost.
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
      // Mark the quotation converted.
      await tx.hardwareQuote.update({ where: { id }, data: { status: 'CONVERTED' } });
      // Audit line.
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
      // Return the order.
      return order;
    });
  }
}
