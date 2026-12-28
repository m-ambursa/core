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
  // load: find a payment link and what it pays for.
  private async load(token: string) {
    // Reject tokens of the wrong length before searching.
    if (!token || token.length < 16 || token.length > 64)
      throw new NotFoundException('This payment link is not valid.');
    // Include the client's billing contact.
    const clientInclude = { include: { contacts: { where: { isBilling: true }, take: 1 } } } as const;
    // Look up the link.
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
    // No such link.
    if (!link) throw new NotFoundException('This payment link is not valid.');
    // Separate the invoice and order from the rest.
    const { invoice, hardwareOrder: o, ...rest } = link;
    // An invoice link is ready as it is.
    if (invoice) return { ...rest, orderId: null, invoice };
    // A link must have one or the other.
    if (!o) throw new NotFoundException('This payment link is not valid.');
    // Money already held for the order.
    const held = await this.orderMoney.held(o.id);
    // Work out the order's payment status.
    const status: InvoiceStatus =
      o.stage === 'CANCELLED'
        ? 'VOID'
        : held.greaterThanOrEqualTo(o.total)
          ? 'PAID'
          : held.greaterThan(0)
            ? 'PARTIALLY_PAID'
            : 'ISSUED';
    // Show delivery as its own line, if charged.
    const delivery = D(o.deliveryCharge).isZero()
      ? []
      : [{ description: 'Delivery', quantity: 1, unitPrice: o.deliveryCharge, amount: o.deliveryCharge }];
    // Present the order in the shape of an invoice.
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
  // target: which record a payment belongs to.
  private target(link: { orderId: string | null; invoiceId: string | null }) {
    // The order, or the invoice.
    return link.orderId ? { hardwareOrderId: link.orderId } : { invoiceId: link.invoiceId! };
  }

  // owns: does a payment belong to this link?
  private owns(
    link: { orderId: string | null; invoiceId: string | null },
    p: { invoiceId: string | null; hardwareOrderId: string | null },
  ) {
    // Compare the order or invoice ids.
    return link.orderId ? p.hardwareOrderId === link.orderId : p.invoiceId === link.invoiceId;
  }

  // lastReceipt: the latest successful payment.
  private lastReceipt(link: { orderId: string | null; invoiceId: string | null }) {
    // Newest first.
    return this.prisma.payment.findFirst({
      where: { ...this.target(link), status: 'SUCCESSFUL' },
      orderBy: { paidAt: 'desc' },
    });
  }

  // receiptView: the receipt details the payer may see.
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
    // Extra stored details.
    const m = (p.metadata ?? {}) as Record<string, unknown>;
    // Only safe fields are returned.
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

  // view: what the payment page shows.
  async view(token: string) {
    // Find the link.
    const link = await this.load(token);
    const inv = link.invoice;
    // Company details.
    const org = await this.settings.get('org');
    const billingEmail = org.email;
    // Fields every answer includes.
    const base = {
      billingEmail,
      invoiceNumber: inv.number,
      /** Set for a hardware deposit, so the page says “order” rather than “invoice”. */
      orderId: link.orderId ?? undefined,
      clientName: inv.client.name,
      website: org.website,
    };
    // Cancelled invoice.
    if (inv.status === 'VOID') return { state: 'void', ...base };
    // Already paid: show the receipt.
    if (inv.status === 'PAID') {
      const p = await this.lastReceipt(link);
      return { state: 'paid', ...base, receipt: p ? this.receiptView(p, inv) : null };
    }
    // Switched off.
    if (!link.active) return { state: 'inactive', ...base };
    // Past its end date.
    if (link.expiresAt < new Date()) return { state: 'expired', ...base };
    // Not open for payment.
    if (!isOpen(inv)) return { state: 'inactive', ...base };
    // A payment waiting for review?
    const review = await this.prisma.transaction.findFirst({
      where: { matchStatus: 'UNMATCHED', raw: { path: ['invoiceHint'], equals: inv.id } },
    });
    // What is still owed.
    const balance = balanceOf(inv);
    // A link may ask for less than the balance.
    const amountDue = link.amount && D(link.amount).lessThan(balance) ? D(link.amount) : balance;
    // Everything the page needs.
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
      // Only these two methods are offered.
      methods: link.methods.filter((m) => m === 'CARD' || m === 'VIRTUAL_ACCOUNT'),
      cardAvailable: this.bachs.configured() && inv.currency === 'NGN' && link.methods.includes('CARD'),
      virtualAccountAvailable:
        inv.currency === 'NGN' &&
        link.methods.includes('VIRTUAL_ACCOUNT') &&
        (await this.collectionAccountReady()),
      prefillEmail: inv.client.contacts[0]?.email ?? inv.client.email ?? null,
      virtualAccount: null,
      expiresAt: link.expiresAt,
    };
  }

  /** Whether Bachs has issued the business's NGN collection account (cached by the client). */
  // collectionAccountReady: can bank transfer be offered?
  private async collectionAccountReady(): Promise<boolean> {
    // Not without Bachs.
    if (!this.bachs.configured()) return false;
    try {
      // True if the account exists.
      return !!(await this.bachs.virtualAccount());
    } catch {
      // Treat errors as "not available".
      return false;
    }
  }

  // payable: like load, but only if it can be paid now.
  private async payable(token: string) {
    const link = await this.load(token);
    const inv = link.invoice;
    // The invoice must be open.
    if (inv.status === 'VOID' || !isOpen(inv))
      throw new BadRequestException('This invoice is not open for payment.');
    // The link must be active and in date.
    if (!link.active || link.expiresAt < new Date())
      throw new BadRequestException(
        `This payment link has expired. Email ${(await this.settings.get('org')).email} for a new one.`,
      );
    // Good to use.
    return link;
  }

  // resolveAmount: decide how much to charge.
  private resolveAmount(link: Awaited<ReturnType<PortalService['payable']>>, requested?: number) {
    const inv = link.invoice;
    // Balance owed.
    const balance = balanceOf(inv);
    // Fixed amount on the link, if any.
    const fixed = link.amount ? D(link.amount) : null;
    // The usual amount due.
    const due = fixed && fixed.lessThan(balance) ? fixed : balance;
    // The payer chose nothing: charge that.
    if (requested === undefined || requested === null) return due;
    // Round what they typed.
    const amt = r2(requested);
    // Same as due.
    if (amt.equals(due)) return due;
    // Part payment must be allowed.
    if (!link.allowPartial)
      throw new BadRequestException(
        `This link is for ${fmt(due, inv.currency)}. Part payments are not enabled.`,
      );
    // Never more than the balance.
    if (amt.greaterThan(balance))
      throw new BadRequestException(`The amount is more than the balance of ${fmt(balance, inv.currency)}.`);
    // Respect the minimum, unless clearing the balance.
    if (inv.minPartAmount && amt.lessThan(inv.minPartAmount) && !amt.equals(balance))
      throw new BadRequestException(`The minimum part payment is ${fmt(inv.minPartAmount, inv.currency)}.`);
    // Must be above zero.
    if (amt.lessThanOrEqualTo(0)) throw new BadRequestException('Enter an amount above zero.');
    // Accept it.
    return amt;
  }

  // card: start an online payment.
  async card(token: string, body: { amount?: number; email?: string }) {
    // Check the link.
    const link = await this.payable(token);
    const inv = link.invoice;
    // Naira only, and card must be allowed.
    if (inv.currency !== 'NGN' || !link.methods.includes('CARD'))
      throw new BadRequestException('Online payment is not available for this invoice.');
    // The amount.
    const amount = this.resolveAmount(link, body.amount);
    // Where to send the receipt.
    const email = inv.client.contacts[0]?.email || inv.client.email || body.email;
    // An email is required.
    if (!email) throw new BadRequestException('Enter the email address the receipt should go to.');
    // A unique reference: invoice digits plus random characters.
    const reference = `NCL-${inv.number.replace(/\D/g, '')}-${randomBytes(4).toString('hex')}`;
    // Open the Bachs page.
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
    // Save the expected payment as pending.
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
    // Send the browser to Bachs.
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
  // virtualAccount: show our account for a bank transfer.
  async virtualAccount(token: string) {
    // Check the link.
    const link = await this.payable(token);
    const inv = link.invoice;
    // Naira only, and transfers must be allowed.
    if (inv.currency !== 'NGN' || !link.methods.includes('VIRTUAL_ACCOUNT'))
      throw new BadRequestException('Virtual account payment is not available for this invoice.');
    // Get the account.
    const va = await this.bachs.virtualAccount();
    // None available.
    if (!va)
      throw new BadRequestException(
        `Transfer to our account is not available right now. Pay online, or email ${(await this.settings.get('org')).email}.`,
      );
    // Account details, with the number to quote as the note.
    return {
      accountNumber: va.account_number,
      bankName: va.bank_name,
      accountName: va.account_name,
      narration: inv.number,
      amount: this.resolveAmount(link),
      currency: 'NGN',
    };
  }

  // verify: after returning from Bachs, check the result.
  async verify(token: string, q: { reference?: string; checkoutId?: string }) {
    // Find the link.
    const link = await this.load(token);
    // Find the expected payment by reference or checkout id.
    const intent = q.reference
      ? await this.prisma.payment.findUnique({ where: { providerRef: q.reference } })
      : await this.prisma.payment.findFirst({
          where: {
            ...this.target(link),
            provider: 'bachs',
            metadata: { path: ['checkoutId'], equals: q.checkoutId },
          },
        });
    // It must belong to this link.
    if (!intent || !this.owns(link, intent))
      throw new NotFoundException('We could not find that payment reference for this invoice.');
    // Already confirmed.
    if (intent.status === 'SUCCESSFUL') return this.result(link, intent.id);
    // Already failed.
    if (intent.status === 'FAILED')
      return {
        status: 'failed',
        reason:
          ((intent.metadata as Record<string, unknown>)?.gatewayResponse as string) ??
          'The payment was declined.',
      };
    // The checkout to ask Bachs about.
    const checkoutId = (intent.metadata as Record<string, unknown> | null)?.checkoutId as string | undefined;
    // Cannot check yet.
    if (!this.bachs.configured() || !checkoutId) return { status: 'pending' };
    // Ask Bachs directly; do not trust the browser.
    const c = collectionFromSession(await this.bachs.getCheckout(checkoutId));
    // The reply must be for this payment.
    if (c.reference !== intent.providerRef) return { status: 'pending' };
    // Paid: book it.
    if (c.outcome === 'succeeded') {
      const r = await this.gateway.bookCollection(c);
      if (r.status === 'review') return { status: 'review' };
      return this.result(link, intent.id);
    }
    // Failed: record it.
    if (c.outcome === 'failed') {
      const r = await this.gateway.bookCollection(c, { final: true });
      return {
        status: 'failed',
        reason: r.status === 'failed' ? r.reason : 'The payment was not completed.',
      };
    }
    // Still waiting.
    return { status: 'pending', reference: intent.providerRef };
  }

  // result: the answer after a payment.
  private async result(link: { token: string }, paymentId: string) {
    // Load the payment.
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    // Read the link again so the balance reflects this payment.
    // Reload for the new balance.
    const { invoice: inv } = await this.load(link.token);
    // Not successful yet:
    if (!p || p.status !== 'SUCCESSFUL') {
      // is it waiting for review?
      const review = await this.prisma.transaction.findFirst({
        where: { matchStatus: 'UNMATCHED', raw: { path: ['invoiceHint'], equals: inv.id } },
      });
      return { status: review ? 'review' : 'pending' };
    }
    // Success, with the receipt.
    return { status: 'success', receipt: this.receiptView(p, inv) };
  }

  // receiptFor: allow a payer to download a receipt.
  async receiptFor(token: string, paymentId: string) {
    // Find the link.
    const link = await this.load(token);
    // Find the payment.
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    // It must belong to the link and be successful.
    if (!p || !this.owns(link, p) || p.status !== 'SUCCESSFUL')
      throw new NotFoundException('Receipt not found.');
    // Return it.
    return p;
  }
}
