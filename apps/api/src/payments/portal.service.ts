import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { config } from '../config';
import { AuditService } from '../core/audit.service';
import { PrismaService } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { balanceOf, isOpen } from '../common/invoice-utils';
import { D, fmt, r2, toMinor } from '../common/money';
import { daysBetween, today } from '../common/dates';
import { GatewayService } from './gateway.service';
import { PaystackClient } from './paystack.client';

@Injectable()
export class PortalService {
  constructor(private prisma: PrismaService, private settings: SettingsService, private paystack: PaystackClient, private gateway: GatewayService, private audit: AuditService) {}

  private async load(token: string) {
    if (!token || token.length < 16 || token.length > 64) throw new NotFoundException('This payment link is not valid.');
    const link = await this.prisma.paymentLink.findUnique({
      where: { token },
      include: { invoice: { include: { client: { include: { contacts: { where: { isBilling: true }, take: 1 } } }, project: { select: { name: true } }, lines: { orderBy: { sort: 'asc' } } } } },
    });
    if (!link) throw new NotFoundException('This payment link is not valid.');
    return link;
  }

  private lastReceipt(invoiceId: string) {
    return this.prisma.payment.findFirst({ where: { invoiceId, status: 'SUCCESSFUL' }, orderBy: { paidAt: 'desc' } });
  }

  private receiptView(p: { id: string; receiptNumber: string | null; amount: unknown; currency: string; paidAt: Date | null; method: string; providerRef: string | null; metadata: unknown }, invoice: { number: string; total: unknown; amountPaid: unknown }) {
    const m = (p.metadata ?? {}) as Record<string, unknown>;
    return {
      id: p.id, receiptNumber: p.receiptNumber, amount: p.amount, currency: p.currency, paidAt: p.paidAt, method: p.method,
      last4: (m.last4 as string) ?? null, reference: p.providerRef ?? (m.reference as string) ?? null, invoiceNumber: invoice.number,
      remainingBalance: balanceOf(invoice as { total: string; amountPaid: string }),
    };
  }

  async view(token: string) {
    const link = await this.load(token);
    const inv = link.invoice;
    const org = await this.settings.get('org');
    const bank = await this.settings.get('bank');
    const billingEmail = org.email;
    const base = { billingEmail, invoiceNumber: inv.number, clientName: inv.client.name, website: org.website };
    if (inv.status === 'VOID') return { state: 'void', ...base };
    if (inv.status === 'PAID') {
      const p = await this.lastReceipt(inv.id);
      return { state: 'paid', ...base, receipt: p ? this.receiptView(p, inv) : null };
    }
    if (!link.active) return { state: 'inactive', ...base };
    if (link.expiresAt < new Date()) return { state: 'expired', ...base };
    if (!isOpen(inv)) return { state: 'inactive', ...base };
    const review = await this.prisma.transaction.findFirst({ where: { matchStatus: 'UNMATCHED', raw: { path: ['invoiceHint'], equals: inv.id } } });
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
      lines: inv.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, amount: l.amount })),
      subtotal: inv.subtotal, discountAmount: inv.discountAmount, vatRate: inv.vatRate, vatAmount: inv.vatAmount, total: inv.total, amountPaid: inv.amountPaid,
      balance, amountDue,
      allowPartial: link.allowPartial,
      minPartAmount: inv.minPartAmount,
      methods: link.methods,
      cardAvailable: this.paystack.configured() && inv.currency === 'NGN' && link.methods.includes('CARD'),
      prefillEmail: inv.client.contacts[0]?.email ?? inv.client.email ?? null,
      virtualAccount: inv.client.dvaAccountNumber ? { accountNumber: inv.client.dvaAccountNumber, bankName: inv.client.dvaBankName, accountName: inv.client.dvaAccountName } : null,
      bankTransfer: { ...acct, narration: inv.number },
      expiresAt: link.expiresAt,
    };
  }

  private async payable(token: string) {
    const link = await this.load(token);
    const inv = link.invoice;
    if (inv.status === 'VOID' || !isOpen(inv)) throw new BadRequestException('This invoice is not open for payment.');
    if (!link.active || link.expiresAt < new Date()) throw new BadRequestException(`This payment link has expired. Email ${(await this.settings.get('org')).email} for a new one.`);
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
    if (!link.allowPartial) throw new BadRequestException(`This link is for ${fmt(due, inv.currency)}. Part payments are not enabled.`);
    if (amt.greaterThan(balance)) throw new BadRequestException(`The amount is more than the balance of ${fmt(balance, inv.currency)}.`);
    if (inv.minPartAmount && amt.lessThan(inv.minPartAmount) && !amt.equals(balance)) throw new BadRequestException(`The minimum part payment is ${fmt(inv.minPartAmount, inv.currency)}.`);
    if (amt.lessThanOrEqualTo(0)) throw new BadRequestException('Enter an amount above zero.');
    return amt;
  }

  async card(token: string, body: { amount?: number; email?: string }) {
    const link = await this.payable(token);
    const inv = link.invoice;
    if (inv.currency !== 'NGN' || !link.methods.includes('CARD')) throw new BadRequestException('Card payment is not available for this invoice. Use bank transfer.');
    const amount = this.resolveAmount(link, body.amount);
    const email = inv.client.contacts[0]?.email || inv.client.email || body.email;
    if (!email) throw new BadRequestException('Enter the email address the receipt should go to.');
    const reference = `NCL-${inv.number.replace(/\D/g, '')}-${randomBytes(4).toString('hex')}`;
    const init = await this.paystack.initializeCard({
      email, amountMinor: toMinor(amount), currency: 'NGN', reference, callbackUrl: `${config.payPortalUrl}/${token}/complete`,
      metadata: { invoiceId: inv.id, invoiceNumber: inv.number, paymentLinkId: link.id },
    });
    await this.prisma.payment.create({
      data: { invoiceId: inv.id, clientId: inv.clientId, amount, currency: 'NGN', method: 'CARD', provider: 'paystack', providerRef: reference, status: 'PENDING', metadata: { paymentLinkId: link.id, email } },
    });
    return { authorizationUrl: init.authorization_url, reference };
  }

  async virtualAccount(token: string) {
    const link = await this.payable(token);
    const inv = link.invoice;
    if (inv.currency !== 'NGN' || !link.methods.includes('VIRTUAL_ACCOUNT')) throw new BadRequestException('Virtual account payment is not available for this invoice.');
    let client = inv.client;
    if (!client.dvaAccountNumber) {
      let code = client.paystackCustomerCode;
      if (!code) {
        const email = client.contacts[0]?.email || client.email;
        if (!email) throw new BadRequestException(`We need a billing email for ${client.name} first. Email ${(await this.settings.get('org')).email}.`);
        const c = await this.paystack.createCustomer({ email, first_name: client.name.slice(0, 50), last_name: 'Accounts', phone: client.phone ?? undefined });
        code = c.customer_code;
      }
      const dva = await this.paystack.createDedicatedAccount(code);
      client = await this.prisma.client.update({
        where: { id: client.id },
        data: { paystackCustomerCode: code, dvaAccountNumber: dva.account_number, dvaBankName: dva.bank.name, dvaAccountName: dva.account_name },
        include: { contacts: { where: { isBilling: true }, take: 1 } },
      });
      await this.audit.log({ action: 'client.dva', entity: 'Client', entityId: client.id, summary: `Dedicated virtual account ${dva.account_number} (${dva.bank.name}) created for ${client.name}.` });
    }
    return { accountNumber: client.dvaAccountNumber, bankName: client.dvaBankName, accountName: client.dvaAccountName, amount: this.resolveAmount(link), currency: 'NGN' };
  }

  async verify(token: string, reference: string) {
    const link = await this.load(token);
    const intent = await this.prisma.payment.findUnique({ where: { providerRef: reference } });
    if (!intent || intent.invoiceId !== link.invoiceId) throw new NotFoundException('We could not find that payment reference for this invoice.');
    if (intent.status === 'SUCCESSFUL') return this.result(link.invoiceId, intent.id);
    if (intent.status === 'FAILED') return { status: 'failed', reason: ((intent.metadata as Record<string, unknown>)?.gatewayResponse as string) ?? 'The payment was declined.' };
    if (!this.paystack.configured()) return { status: 'pending' };
    const charge = await this.paystack.verify(reference);
    if (charge.status === 'success') {
      const r = await this.gateway.bookPaystackCharge(charge);
      if (r.status === 'review') return { status: 'review' };
      const p = await this.prisma.payment.findUnique({ where: { providerRef: reference } });
      return this.result(link.invoiceId, p?.id);
    }
    if (['failed', 'abandoned', 'reversed'].includes(charge.status)) {
      const r = await this.gateway.bookPaystackCharge(charge);
      return { status: 'failed', reason: r.status === 'failed' ? r.reason : 'The payment was not completed.' };
    }
    return { status: 'pending' };
  }

  private async result(invoiceId: string, paymentId?: string) {
    const p = paymentId ? await this.prisma.payment.findUnique({ where: { id: paymentId } }) : null;
    const inv = await this.prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });
    if (!p || p.status !== 'SUCCESSFUL') {
      const review = await this.prisma.transaction.findFirst({ where: { matchStatus: 'UNMATCHED', raw: { path: ['invoiceHint'], equals: invoiceId } } });
      return { status: review ? 'review' : 'pending' };
    }
    return { status: 'success', receipt: this.receiptView(p, inv) };
  }

  async transferNotice(token: string, body: { payerName?: string; amount?: number; reference?: string }) {
    const link = await this.load(token);
    const inv = link.invoice;
    const parts = [body.payerName ? `from ${body.payerName}` : null, body.amount ? `for ${fmt(body.amount, inv.currency)}` : null, body.reference ? `reference ${body.reference}` : null].filter(Boolean).join(', ');
    await this.audit.log({ action: 'portal.transfer-notice', entity: 'Invoice', entityId: inv.id, summary: `Client reported a bank transfer for ${inv.number}${parts ? ` (${parts})` : ''}. It will be booked when the bank line is reconciled.`, data: body });
    return { ok: true, message: 'Thank you. Our finance team will confirm the transfer once it reaches our account.' };
  }

  async receiptFor(token: string, paymentId: string) {
    const link = await this.load(token);
    const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!p || p.invoiceId !== link.invoiceId || p.status !== 'SUCCESSFUL') throw new NotFoundException('Receipt not found.');
    return p;
  }
}
