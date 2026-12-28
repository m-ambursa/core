import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Currency, Prisma } from '@prisma/client';
import { AuditService } from '../core/audit.service';
import { CounterService } from '../core/counter.service';
import { PrismaService } from '../core/prisma.service';
import { AuthUser } from '../common/decorators';
import { balanceOf, isOpen, overdueDays } from '../common/invoice-utils';
import { D, r2, sum, ZERO } from '../common/money';
import { daysBetween } from '../common/dates';
import { ClientDto } from './clients.dto';

/** B2B clients need these before they can be created; B2C clients do not. */
export const COMPANY_REQUIRED: [keyof ClientDto, string][] = [
  ['legalName', 'registered name'],
  ['rcNumber', 'RC number'],
  ['tin', 'TIN'],
  ['address', 'address'],
  ['city', 'city'],
  ['email', 'accounts email'],
  ['phone', 'phone'],
];
// blank: is a value empty?
const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';

// missingCompanyDetails: which required fields are empty.
export function missingCompanyDetails(c: Partial<Record<keyof ClientDto, unknown>>): string[] {
  return COMPANY_REQUIRED.filter(([k]) => blank(c[k])).map(([, label]) => label);
}

// checkKind: enough details for this kind of client?
function checkKind(dto: ClientDto, existing?: Partial<Record<keyof ClientDto, unknown>> & { kind?: string }) {
  // Business or individual.
  const kind = dto.kind ?? existing?.kind ?? 'COMPANY';
  // Only fields that were sent.
  const sent = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
  // New values over old.
  const merged = { ...(existing ?? {}), ...sent } as Partial<Record<keyof ClientDto, unknown>>;
  // An individual needs
  if (kind === 'INDIVIDUAL') {
    // an email or a phone.
    if (
      blank(merged.email) &&
      blank(merged.phone) &&
      blank((dto.contact as { email?: string } | undefined)?.email)
    )
      throw new BadRequestException('Enter an email address or phone number for this customer.');
    return;
  }
  // Creating a business, or turning an individual into one: every company detail is required.
  // Editing an existing business: details may still be incomplete, but none may be erased.
  // Fields that are missing or being erased.
  const missing =
    !existing || existing.kind === 'INDIVIDUAL'
      ? missingCompanyDetails(merged)
      : COMPANY_REQUIRED.filter(([k]) => dto[k] !== undefined && blank(dto[k])).map(([, l]) => l);
  // Refuse with a list.
  if (missing.length)
    throw new BadRequestException(
      `Business clients need their ${missing.join(', ')}. Choose “Individual” for a personal customer.`,
    );
}

/** Client records, with their balances and payment behaviour. */
@Injectable()
export class ClientsService {
  constructor(
    private prisma: PrismaService,
    private counters: CounterService,
    private audit: AuditService,
  ) {}

  // list: clients with their totals.
  async list(search?: string) {
    // Search name, code or city.
    const where: Prisma.ClientWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { code: { contains: search, mode: 'insensitive' } },
            { city: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    // Load with contacts and invoices.
    const clients = await this.prisma.client.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        contacts: { orderBy: [{ isBilling: 'desc' }, { createdAt: 'asc' }] },
        _count: { select: { projects: true } },
        invoices: {
          where: { status: { notIn: ['DRAFT', 'VOID'] } },
          select: {
            total: true,
            amountPaid: true,
            creditedAmount: true,
            fxRate: true,
            status: true,
            dueDate: true,
            currency: true,
          },
        },
      },
    });
    // Work out each client's figures.
    return clients.map((c) => {
      // Billed.
      const billed = sum(c.invoices.map((i) => i.total));
      const billedNgn = sum(c.invoices.map((i) => r2(D(i.total).times(i.fxRate))));
      // Unpaid invoices.
      const open = c.invoices.filter(isOpen);
      // Owed.
      const outstanding = sum(open.map(balanceOf));
      const outstandingNgn = sum(open.map((i) => r2(balanceOf(i).times(i.fxRate))));
      // Days late.
      const od = open.map((i) => overdueDays(i)).filter((d) => d > 0);
      const { invoices, contacts, _count, ...rest } = c;
      // Return the row.
      return {
        ...rest,
        missingCompanyDetails:
          rest.kind === 'COMPANY'
            ? missingCompanyDetails(rest as unknown as Record<keyof ClientDto, unknown>)
            : [],
        primaryContact: contacts[0] ?? null,
        projectCount: _count.projects,
        invoiceCount: invoices.length,
        lifetimeBilled: billed,
        lifetimeBilledNgn: billedNgn,
        outstanding,
        outstandingNgn,
        overdueCount: od.length,
        maxDaysOverdue: od.length ? Math.max(...od) : 0,
      };
    });
  }

  // get: one client in full.
  async get(id: string) {
    // Load it.
    const c = await this.prisma.client.findUnique({
      where: { id },
      include: {
        contacts: { orderBy: [{ isBilling: 'desc' }, { createdAt: 'asc' }] },
        projects: {
          orderBy: { createdAt: 'desc' },
          include: {
            invoices: {
              where: { status: { notIn: ['DRAFT', 'VOID'] } },
              select: {
                subtotal: true,
                discountAmount: true,
                total: true,
                amountPaid: true,
                creditedAmount: true,
              },
            },
          },
        },
        invoices: {
          orderBy: { issueDate: 'desc' },
          include: { project: { select: { name: true, code: true } } },
        },
        payments: {
          where: { status: 'SUCCESSFUL' },
          orderBy: { paidAt: 'desc' },
          include: { invoice: { select: { number: true, dueDate: true, issueDate: true } } },
        },
      },
    });
    // Must exist.
    if (!c) throw new NotFoundException('Client not found.');
    // Real invoices.
    const issued = c.invoices.filter((i) => i.status !== 'DRAFT' && i.status !== 'VOID');
    // Unpaid.
    const open = issued.filter(isOpen);
    // Late.
    const overdue = open.filter((i) => overdueDays(i) > 0);
    // Paid.
    const paidInvoices = issued.filter((i) => i.status === 'PAID');
    // Days to pay = last payment date − issue date for fully paid invoices.
    // Last payment date per invoice.
    const lastPay = new Map<string, Date>();
    for (const p of c.payments) {
      if (!p.paidAt) continue;
      if (!p.invoiceId) continue;
      const prev = lastPay.get(p.invoiceId);
      if (!prev || prev < p.paidAt) lastPay.set(p.invoiceId, p.paidAt);
    }
    // Days each took to pay.
    const dtp = paidInvoices
      .map((i) => (lastPay.get(i.id) ? daysBetween(i.issueDate, lastPay.get(i.id)!) : null))
      .filter((x): x is number => x !== null);
    // How many were paid on time.
    const onTime = paidInvoices.filter(
      (i) => lastPay.get(i.id) && lastPay.get(i.id)! <= new Date(i.dueDate.getTime() + 86_400_000),
    ).length;
    // Next one due.
    const nextDue = open
      .filter((i) => overdueDays(i) === 0)
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
    // Return everything with a summary.
    return {
      ...c,
      missingCompanyDetails:
        c.kind === 'COMPANY' ? missingCompanyDetails(c as unknown as Record<keyof ClientDto, unknown>) : [],
      projects: c.projects.map(({ invoices, ...p }) => ({
        ...p,
        netInvoiced: sum(invoices.map((i) => D(i.subtotal).minus(i.discountAmount))),
        outstanding: sum(invoices.map(balanceOf)),
      })),
      invoices: c.invoices.map((i) => ({ ...i, balance: balanceOf(i), overdueDays: overdueDays(i) })),
      summary: {
        currency: c.currency,
        billed: sum(issued.map((i) => i.total)),
        billedNgn: sum(issued.map((i) => r2(D(i.total).times(i.fxRate)))),
        received: sum(issued.map((i) => i.amountPaid)),
        outstanding: sum(open.map(balanceOf)),
        outstandingNgn: sum(open.map((i) => r2(balanceOf(i).times(i.fxRate)))),
        overdue: overdue.length ? sum(overdue.map(balanceOf)) : ZERO,
        overdueCount: overdue.length,
        nextDue: nextDue
          ? { number: nextDue.number, dueDate: nextDue.dueDate, balance: balanceOf(nextDue) }
          : null,
        averageDaysToPay: dtp.length ? Math.round(dtp.reduce((a, b) => a + b, 0) / dtp.length) : null,
        paidOnTime: paidInvoices.length ? { count: onTime, of: paidInvoices.length } : null,
      },
    };
  }

  // create: add a client.
  async create(dto: ClientDto, user: AuthUser) {
    // Check the details.
    checkKind(dto);
    // All or nothing.
    return this.prisma.run(async (tx) => {
      // Next code.
      const code = await this.counters.next('CL', tx);
      // Split off the contact.
      const { contact, ...data } = dto;
      // Save.
      const client = await tx.client.create({
        data: {
          ...data,
          name: dto.name!,
          code,
          currency: (dto.currency ?? 'NGN') as Currency,
          contacts: contact?.name ? { create: [{ ...contact, isBilling: true }] } : undefined,
        },
        include: { contacts: true },
      });
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'client.create',
          entity: 'Client',
          entityId: client.id,
          summary: `${user.name} added client ${client.name} (${code}).`,
        },
        tx,
      );
      return client;
    });
  }

  // update: edit a client.
  async update(id: string, dto: ClientDto, user: AuthUser) {
    // Find it.
    const existing = await this.prisma.client.findUnique({ where: { id }, include: { contacts: true } });
    // Must exist.
    if (!existing) throw new NotFoundException('Client not found.');
    // Currency is fixed
    if (dto.currency && dto.currency !== existing.currency) {
      const n = await this.prisma.invoice.count({ where: { clientId: id, status: { not: 'DRAFT' } } });
      // once invoices are issued.
      if (n > 0)
        throw new BadRequestException('The billing currency cannot change once invoices have been issued.');
    }
    // Check the details.
    checkKind(dto, existing as unknown as Partial<Record<keyof ClientDto, unknown>> & { kind: string });
    // All or nothing.
    return this.prisma.run(async (tx) => {
      const { contact, ...data } = dto;
      // Save.
      const client = await tx.client.update({ where: { id }, data });
      // Update or add the billing contact.
      if (contact?.name) {
        const billing = existing.contacts.find((c) => c.isBilling);
        if (billing) await tx.contact.update({ where: { id: billing.id }, data: contact });
        else await tx.contact.create({ data: { ...contact, clientId: id, isBilling: true } });
      }
      // Audit line.
      await this.audit.log(
        {
          userId: user.id,
          action: 'client.update',
          entity: 'Client',
          entityId: id,
          summary: `${user.name} updated client ${client.name}.`,
        },
        tx,
      );
      return client;
    });
  }
}
