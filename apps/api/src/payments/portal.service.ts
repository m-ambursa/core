import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { config } from '../config';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { balanceOf, isOpen } from '../common/invoice-utils';
import { D, fmt, r2 } from '../common/money';
import { daysBetween, startOfDay, today } from '../common/dates';
import { OrderMoneyService } from '../hardware/order-money.service';
import { GatewayService } from './gateway.service';
import { BachsClient, collectionFromSession } from './bachs.client';

@Injectable()
export class PortalService {
  constructor(
    private prisma: PrismaService,
    private settings: SettingsService,
    private bachs: BachsClient,
    private gateway: GatewayService,
    private audit: AuditService,
    private orderMoney: OrderMoneyService,
  ) {}

  /**
   * The link with what it is for. A link to a hardware order that has no invoice yet is shown
   * through the same shape as an invoice: the order number, its lines and what is still owed.
   */
  private async load(token: string) {
    if (!token || token.length < 16 || token.length > 64)
      throw new NotFoundException('This payment link is not valid.');
    const clientInclude = { include: { contacts: { where: { isBilling: true }, take: 1 } } } as const;
    const link = await this.prisma.paymentLink.findUnique({
      where: { token },
      include: {
        invoice: {
          include: {
            client: clientInclude,
            project: { select: { name: true } },
            lines: { orderBy: { sort: 'asc' } },
          },
        },
        hardwareOrder: { include: { client: clientInclude, lines: { orderBy: { sort: 'asc' } } } },
      },
    });
    if (!link) throw new NotFoundException('This payment link is not valid.');
    const { invoice, hardwareOrder: o, ...rest } = link;
    if (invoice) return { ...rest, orderId: null, invoice };
    if (!o) throw new NotFoundException('This payment link is not valid.');
    const held = await this.orderMoney.held(o.id);
    const status: InvoiceStatus =
      o.stage === 'CANCELLED'
        ? 'VOID'
        : held.greaterThanOrEqualTo(o.total)
          ? 'PAID'
          : held.greaterThan(0)
            ? 'PARTIALLY_PAID'
            : 'ISSUED';
    const delivery = D(o.deliveryCharge).isZero()
      ? []
      : [{ description: 'Delivery', quantity: 1, unitPrice: o.deliveryCharge, amount: o.deliveryCharge }];
    return {
      ...rest,
      orderId: o.id,
      invoice: {
        id: o.id,
        number: o.number,
        clientId: o.clientId,
        client: o.client,
        project: null as { name: string } | null,
        currency: 'NGN' as const,
        status,
        issueDate: startOfDay(o.createdAt),
        dueDate: o.expectedDate ?? startOfDay(link.expiresAt),
        lines: [...o.lines, ...delivery],
        subtotal: o.subtotal,
        discountAmount: o.discountAmount,
        vatRate: o.vatRate,
        vatAmount: o.vatAmount,
        total: o.total,
        amountPaid: held,
        creditedAmount: D(0),
        minPartAmount: null,
      },
    };
  }

  /** How payments for this link are filed. */
  private target(link: { orderId: string | null; invoiceId: string | null }) {
    return link.orderId ? { hardwareOrderId: link.orderId } : { invoiceId: link.invoiceId! };
  }

  private owns(
    link: { orderId: string | null; invoiceId: string | null },
    p: { invoiceId: string | null; hardwareOrderId: string | null },
  ) {
    return link.orderId ? p.hardwareOrderId === link.orderId : p.invoiceId === link.invoiceId;
  }

  private lastReceipt(link: { orderId: string | null; invoiceId: string | null }) {
    return this.prisma.payment.findFirst({
      where: { ...this.target(link), status: 'SUCCESSFUL' },
      orderBy: { paidAt: 'desc' },
    });
  }

  private receiptView(
    p: {
      id: string;
      receiptNumber: string | null;
      amount: unknown;
      currency: string;
      paidAt: Date | null;
      method: string;
      providerRef: string | null;
      metadata: unknown;
    },
    invoice: { number: string; total: unknown; amountPaid: unknown },
  ) {
    const m = (p.metadata ?? {}) as Record<string, unknown>;
    return {
      id: p.id,
      receiptNumber: p.receiptNumber,
      amount: p.amount,
      currency: p.currency,
      paidAt: p.paidAt,
      method: p.method,
      last4: (m.last4 as string) ?? null,
      reference: p.providerRef ?? (m.reference as string) ?? null,
      invoiceNumber: invoice.number,
      remainingBalance: balanceOf(invoice as { total: string; amountPaid: string }),
    };
  }

  async view(token: string) {
    const link = await this.load(token);
    const inv = link.invoice;
    const org = await this.settings.get('org');
    const bank = await this.settings.get('bank');
    const billingEmail = org.email;
    const base = {
      billingEmail,
      invoiceNumber: inv.number,
      /** Set for a hardware deposit, so the page says “order” rather than “invoice”. */
      orderId: link.orderId ?? undefined,
      clientName: inv.client.name,
      website: org.website,
    };
    if (inv.status === 'VOID') return { state: 'void', ...base };
    if (inv.status === 'PAID') {
      const p = await this.lastReceipt(link);
      return { state: 'paid', ...base, receipt: p ? this.receiptView(p, inv) : null };
    }
    if (!link.active) return { state: 'inactive', ...base };
    if (link.expiresAt < new Date()) return { state: 'expired', ...base };
    if (!isOpen(inv)) return { state: 'inactive', ...base };
    const review = await this.prisma.transaction.findFirst({
      where: { matchStatus: 'UNMATCHED', raw: { path: ['invoiceHint'], equals: inv.id } },
    });
    const balance = balanceOf(inv);
    const amountDue = link.amount && D(link.amount).lessThan(balance) ? D(link.amount) : balance;
    const acct = inv.currency === 'NGN' ? bank.NGN : inv.currency === 'GBP' ? bank.GBP : bank.USD;
    return {
      state: review ? 'review' : 'payable',
      ...base,
      projectName: inv.project?.name ?? null,
      currency: inv.currency,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      daysLeft: daysBetween(today(), inv.dueDate),
      lines: inv.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        amount: l.amount,
      })),
      subtotal: inv.subtotal,
      discountAmount: inv.discountAmount,
      vatRate: inv.vatRate,
      vatAmount: inv.vatAmount,
      total: inv.total,
      amountPaid: inv.amountPaid,
      balance,
      amountDue,
      allowPartial: link.allowPartial,
      minPartAmount: inv.minPartAmount,
      methods: link.methods,
      cardAvailable: this.bachs.configured() && inv.currency === 'NGN' && link.methods.includes('CARD'),
      virtualAccountAvailable:
        inv.currency === 'NGN' &&
        link.methods.includes('VIRTUAL_ACCOUNT') &&
        (await this.collectionAccountReady()),
      prefillEmail: inv.client.contacts[0]?.email ?? inv.client.email ?? null,
      virtualAccount: null,
      bankTransfer: { ...acct, narration: inv.number },
      expiresAt: link.expiresAt,
    };
  }

  /** Whether Bachs has issued the business's NGN collection account (cached by the client). */
  private async collectionAccountReady(): Promise<boolean> {
    if (!this.bachs.configured()) return false;
    try {
      return !!(await this.bachs.virtualAccount());
    } catch {
      return false;
    }
  }

  private async payable(token: string) {
    const link = await this.load(token);
    const inv = link.invoice;
    if (inv.status === 'VOID' || !isOpen(inv))
      throw new BadRequestException('This invoice is not open for payment.');
    if (!link.active || link.expiresAt < new Date())
      throw new BadRequestException(
        `This payment link has expired. Email ${(await this.settings.get('org')).email} for a new one.`,
      );
    return link;
  }

  private resolveAmount(link: Awaited<ReturnType<PortalService['payable']>>, requested?: number) {
    const inv = link.invoice;
    const balance = balanceOf(inv);
    const fixed = link.amount ? D(link.amount) : null;
    const due = fixed && fixed.lessThan(balance) ? fixed : balance;
    if (requested === undefined || requested === null) return due;
    const amt = r2(requested);
    if (amt.equals(due)) return due;
    if (!link.allowPartial)
      throw new BadRequestException(
        `This link is for ${fmt(due, inv.currency)}. Part payments are not enabled.`,
      );
    if (amt.greaterThan(balance))
      throw new BadRequestException(`The amount is more than the balance of ${fmt(balance, inv.currency)}.`);
    if (inv.minPartAmount && amt.lessThan(inv.minPartAmount) && !amt.equals(balance))
      throw new BadRequestException(`The minimum part payment is ${fmt(inv.minPartAmount, inv.currency)}.`);
    if (amt.lessThanOrEqualTo(0)) throw new BadRequestException('Enter an amount above zero.');
    return amt;
  }

  async card(token: string, body: { amount?: number; email?: string }) {
    const link = await this.payable(token);
    const inv = link.invoice;
    if (inv.currency !== 'NGN' || !link.methods.includes('CARD'))
      throw new BadRequestException('Online payment is not available for this invoice. Use bank transfer.');
    const amount = this.resolveAmount(link, body.amount);
    const email = inv.client.contacts[0]?.email || inv.client.email || body.email;
    if (!email) throw new BadRequestException('Enter the email address the receipt should go to.');
    const reference = `NCL-${inv.number.replace(/\D/g, '')}-${randomBytes(4).toString('hex')}`;
    const checkout = await this.bachs.createCheckout({
      amount: r2(amount).toFixed(2),
      currency: 'NGN',
      reference,
      email,
      name: inv.client.name,
      // Bachs appends ?checkout_id=… to the success URL; the reference travels in the path's query too.
      successUrl: `${config.payPortalUrl}/${token}/complete`,
      cancelUrl: `${config.payPortalUrl}/${token}`,
      metadata: {
        ...(link.orderId ? { hardwareOrderId: link.orderId } : { invoiceId: inv.id }),
        invoiceNumber: inv.number,
        paymentLinkId: link.id,
      },
    });
    await this.prisma.payment.create({
      data: {
        ...this.target(link),
        clientId: inv.clientId,
        amount,
        currency: 'NGN',
        method: 'CARD',
        provider: 'bachs',
        providerRef: reference,
        status: 'PENDING',
        metadata: {
          paymentLinkId: link.id,
          email,
          checkoutId: checkout.checkout_id,
          expiresAt: checkout.expires_at,
        },
      },
    });
    return {
      authorizationUrl: checkout.checkout_url,
      checkoutUrl: checkout.checkout_url,
      reference,
      checkoutId: checkout.checkout_id,
    };
  }

  /**
   * Bachs issues one permanent NGN account per business, not one per client. The client pays into it with
   * the invoice number in the narration, and the deposit is matched to the invoice when it arrives.
   */
  async virtualAccount(token: string) {
    const link = await this.payable(token);
    const inv = link.invoice;
    if (inv.currency !== 'NGN' || !link.methods.includes('VIRTUAL_ACCOUNT'))
      throw new BadRequestException('Virtual account payment is not available for this invoice.');
    const va = await this.bachs.virtualAccount();
    if (!va)
      throw new BadRequestException(
        `Transfer to our account is not available right now. Use bank transfer, or email ${(await this.settings.get('org')).email}.`,
      );
    return {
      accountNumber: va.account_number,
      bankName: va.bank_name,
      accountName: va.account_name,
      narration: inv.number,
      amount: this.resolveAmount(link),
      currency: 'NGN',
    };
  }

  async verify(token: string, q: { reference?: string; checkoutId?: string }) {
    const link = await this.load(token);
    const intent = q.reference
      ? await this.prisma.payment.findUnique({ where: { providerRef: q.reference } })
      : await this.prisma.payment.findFirst({
          where: {
            ...this.target(link),
            provider: 'bachs',
            metadata: { path: ['checkoutId'], equals: q.checkoutId },
          },
        });
    if (!intent || !this.owns(link, intent))
      throw new NotFoundException('We could not find that payment reference for this invoice.');
    if (intent.status === 'SUCCESSFUL') return this.result(link, intent.id);
    if (intent.status === 'FAILED')
      return {
        status: 'failed',
        reason:
          ((intent.metadata as Record<string, unknown>)?.gatewayResponse as string) ??
          'The payment was declined.',
      };
    const checkoutId = (intent.metadata as Record<string, unknown> | null)?.checkoutId as string | undefined;
    if (!this.bachs.configured() || !checkoutId) return { status: 'pending' };
    const c = collectionFromSession(await this.bachs.getCheckout(checkoutId));
    if (c.reference !== intent.providerRef) return { status: 'pending' };
    if (c.outcome === 'succeeded') {
      const r = await this.gateway.bookCollection(c);
      if (r.status === 'review') return { status: 'review' };
      return this.result(link, intent.id);
    }
    if (c.outcome === 'failed') {
      const r = await this.gateway.bookCollection(c, { final: true });
      return {
        status: 'failed',
        reason: r.status === 'failed' ? r.reason : 'The payment was not completed.',
      };
    }
    return { status: 'pending', reference: intent.providerRef };
  }

  private async result(link: { token: string }, paymentId: string) {
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    // Read the link again so the balance reflects this payment.
    const { invoice: inv } = await this.load(link.token);
    if (!p || p.status !== 'SUCCESSFUL') {
      const review = await this.prisma.transaction.findFirst({
        where: { matchStatus: 'UNMATCHED', raw: { path: ['invoiceHint'], equals: inv.id } },
      });
      return { status: review ? 'review' : 'pending' };
    }
    return { status: 'success', receipt: this.receiptView(p, inv) };
  }

  async transferNotice(token: string, body: { payerName?: string; amount?: number; reference?: string }) {
    const link = await this.load(token);
    const inv = link.invoice;
    const parts = [
      body.payerName ? `from ${body.payerName}` : null,
      body.amount ? `for ${fmt(body.amount, inv.currency)}` : null,
      body.reference ? `reference ${body.reference}` : null,
    ]
      .filter(Boolean)
      .join(', ');
    await this.audit.log({
      action: 'portal.transfer-notice',
      entity: link.orderId ? 'HardwareOrder' : 'Invoice',
      entityId: inv.id,
      summary: `Client reported a bank transfer for ${inv.number}${parts ? ` (${parts})` : ''}. It will be booked when the bank line is reconciled.`,
      data: body,
    });
    return {
      ok: true,
      message: 'Thank you. Our finance team will confirm the transfer once it reaches our account.',
    };
  }

  async receiptFor(token: string, paymentId: string) {
    const link = await this.load(token);
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p || !this.owns(link, p) || p.status !== 'SUCCESSFUL')
      throw new NotFoundException('Receipt not found.');
    return p;
  }
}
