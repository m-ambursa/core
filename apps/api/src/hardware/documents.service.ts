import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { config } from '../config';
import { PrismaService } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { fmtDate } from '../common/dates';
import { D, fmtPdf } from '../common/money';
import { PdfService } from '../pdf/pdf.service';
import { Report } from './hw-reports.service';

export type DocKind = 'quotation' | 'proforma' | 'invoice' | 'credit-note' | 'refund-note' | 'receipt';

interface Sheet {
  title: string;
  number: string;
  client: {
    name: string;
    legalName: string | null;
    address: string | null;
    city: string | null;
    tin: string | null;
  };
  facts: [string, string][];
  rows: {
    description: string;
    details?: string | null;
    quantity: unknown;
    unitPrice: unknown;
    amount: unknown;
  }[];
  totals: [string, string, boolean?][];
  after: string[];
  footer: string;
}

export const emailReady = () => !!(config.smtp.host && config.smtp.user && config.smtp.password);

/** Hardware documents as PDFs, in the same style as the studio's, and sending them by email. */
@Injectable()
export class DocumentsService {
  constructor(
    private prisma: PrismaService,
    private settings: SettingsService,
    private pdf: PdfService,
  ) {}

  private print(s: Sheet) {
    return this.pdf.render(async (doc) => {
      await this.pdf.header(doc, s.title, s.number);
      this.pdf.label(doc, 'For', 48, 166);
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor('#171717')
        .text(s.client.legalName || s.client.name, 48, 178, { width: 240 });
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#6B6B66')
        .text(
          [s.client.address, s.client.city, s.client.tin ? `TIN ${s.client.tin}` : null]
            .filter(Boolean)
            .join('\n'),
          48,
          192,
          { width: 240 },
        );
      this.pdf.kv(doc, s.facts, 310, 166);
      let y = this.pdf.table(doc, s.rows, 'NGN', 260);
      y = this.pdf.totals(doc, s.totals, y);
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#171717')
        .text(s.after.filter(Boolean).join('\n'), 48, y + 16, { width: 499 });
      this.pdf.footer(doc, s.footer);
    });
  }

  private money = (v: unknown) => fmtPdf(v as string, 'NGN');

  private orderTotals(o: {
    subtotal: unknown;
    discountAmount: unknown;
    vatRate: unknown;
    vatAmount: unknown;
    total: unknown;
  }) {
    const t: [string, string, boolean?][] = [['Subtotal', this.money(o.subtotal)]];
    if (!D(o.discountAmount as string).isZero()) t.push(['Discount', `-${this.money(o.discountAmount)}`]);
    t.push(
      [`VAT ${D(o.vatRate as string).toString()}%`, this.money(o.vatAmount)],
      ['Total', this.money(o.total), true],
    );
    return t;
  }

  private rows(lines: Sheet['rows'], delivery: unknown) {
    return D(delivery as string).isZero()
      ? lines
      : [...lines, { description: 'Delivery', quantity: 1, unitPrice: delivery, amount: delivery }];
  }

  private async howToPay(orderId?: string) {
    const link = orderId
      ? await this.prisma.paymentLink.findFirst({
          where: { hardwareOrderId: orderId, active: true, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    return [
      link
        ? `Pay online: ${config.payPortalUrl}/${link.token}`
        : 'Pay online with the payment link NexCove sends you.',
    ];
  }

  /** Returns the file and its name. `id` is the quotation, order, credit note, refund or payment. */
  async make(
    kind: DocKind,
    id: string,
  ): Promise<{ buffer: Buffer; name: string; clientEmail: string | null }> {
    if (kind === 'quotation') {
      const q = await this.prisma.hardwareQuote.findUnique({
        where: { id },
        include: { client: true, lines: { orderBy: { sort: 'asc' } } },
      });
      if (!q) throw new NotFoundException('Quotation not found.');
      const buffer = await this.print({
        title: 'Quotation',
        number: q.number,
        client: q.client,
        facts: [
          ['Issue date', fmtDate(q.issueDate)],
          ['Valid until', fmtDate(q.validUntil)],
          ['Currency', 'NGN'],
        ],
        rows: this.rows(q.lines, q.deliveryCharge),
        totals: this.orderTotals(q),
        after: [
          q.notes ?? '',
          'Items are sourced on order. Availability is confirmed when the order is placed.',
        ],
        footer: 'This quotation is valid until the date shown.',
      });
      return { buffer, name: `${q.number}.pdf`, clientEmail: q.client.email };
    }
    if (kind === 'proforma' || kind === 'invoice') {
      const o = await this.prisma.hardwareOrder.findUnique({
        where: { id },
        include: { client: true, invoice: true, lines: { orderBy: { sort: 'asc' } } },
      });
      if (!o) throw new NotFoundException('Order not found.');
      if (kind === 'invoice') {
        if (!o.invoice)
          throw new BadRequestException('The sales invoice is raised when the order is delivered.');
        return {
          buffer: await this.pdf.invoice(o.invoice.id),
          name: `${o.invoice.number}.pdf`,
          clientEmail: o.client.email,
        };
      }
      if (!o.proformaNumber) throw new BadRequestException('Issue the proforma first.');
      const buffer = await this.print({
        title: 'Proforma invoice',
        number: o.proformaNumber,
        client: o.client,
        facts: [
          ['Date', fmtDate(o.proformaIssuedAt)],
          ['Order', o.number],
          ['Currency', 'NGN'],
        ],
        rows: this.rows(o.lines, o.deliveryCharge),
        totals: this.orderTotals(o),
        after: await this.howToPay(o.id),
        footer: 'This is a request for payment, not a tax invoice. A sales invoice follows on delivery.',
      });
      return { buffer, name: `${o.proformaNumber}.pdf`, clientEmail: o.client.email };
    }
    if (kind === 'credit-note') {
      const n = await this.prisma.creditNote.findUnique({
        where: { id },
        include: { invoice: { include: { client: true } } },
      });
      if (!n) throw new NotFoundException('Credit note not found.');
      const buffer = await this.print({
        title: 'Credit note',
        number: n.number,
        client: n.invoice.client,
        facts: [
          ['Date', fmtDate(n.createdAt)],
          ['Invoice', n.invoice.number],
        ],
        rows: [{ description: n.reason, quantity: 1, unitPrice: n.netAmount, amount: n.netAmount }],
        totals: [
          ['Subtotal', this.money(n.netAmount)],
          ['VAT', this.money(n.vatAmount)],
          ['Total credit', this.money(n.total), true],
        ],
        after: [],
        footer: 'This credit reduces the invoice named above.',
      });
      return { buffer, name: `${n.number}.pdf`, clientEmail: n.invoice.client.email };
    }
    if (kind === 'refund-note') {
      const r = await this.prisma.refund.findUnique({
        where: { id },
        include: { order: { include: { client: true } } },
      });
      if (!r || r.status !== 'PAID')
        throw new NotFoundException('There is a refund note once the refund has been paid.');
      const buffer = await this.print({
        title: 'Refund note',
        number: r.number,
        client: r.order.client,
        facts: [
          ['Paid on', fmtDate(r.paidAt)],
          ['Order', r.order.number],
          ['Reference', r.reference ?? '—'],
        ],
        rows: [{ description: r.reason, quantity: 1, unitPrice: r.amount, amount: r.amount }],
        totals: [['Refunded', this.money(r.amount), true]],
        after: [],
        footer: 'Keep this note for your records.',
      });
      return { buffer, name: `${r.number}.pdf`, clientEmail: r.order.client.email };
    }
    const p = await this.prisma.payment.findUnique({ where: { id }, include: { client: true } });
    if (!p?.hardwareOrderId) throw new NotFoundException('Receipt not found.');
    return {
      buffer: await this.pdf.receipt(p.id),
      name: `${p.receiptNumber}.pdf`,
      clientEmail: p.client.email,
    };
  }

  async email(kind: DocKind, id: string, to: string) {
    if (!emailReady())
      throw new BadRequestException(
        'Email is not set up yet. Add the SMTP settings to the API, or download the PDF.',
      );
    const { buffer, name } = await this.make(kind, id);
    const org = await this.settings.get('org');
    const transport = createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.password },
    });
    await transport.sendMail({
      from: `"${org.name}" <${config.smtp.from || config.smtp.user}>`,
      to,
      subject: `${name.replace('.pdf', '')} from ${org.name}`,
      text: `Please find ${name.replace('.pdf', '')} attached.\n\n${org.name}\n${org.email}`,
      attachments: [{ filename: name, content: buffer, contentType: 'application/pdf' }],
    });
    return name;
  }

  /** A report as a PDF table. */
  reportPdf(r: Report) {
    return this.pdf.render(async (doc) => {
      await this.pdf.header(doc, 'Report', r.from ? `${r.from} to ${r.to}` : 'As of today');
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#171717').text(r.title, 48, 164, { width: 499 });
      const w = 499 / r.columns.length;
      const right = (i: number) => r.columns[i].kind !== 'text' && r.columns[i].kind !== 'date';
      const cell = (v: string | number | null, i: number) =>
        v === null ? '' : r.columns[i].kind === 'money' ? fmtPdf(v, 'NGN').replace('NGN ', '') : String(v);
      let y = 190;
      const line = (values: (string | number | null)[], bold = false, heading = false) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        const height = Math.max(
          ...values.map((v, i) =>
            doc.heightOfString((heading ? String(v) : cell(v, i)) || ' ', { width: w - 6 }),
          ),
        );
        if (y + height > 760) {
          doc.addPage();
          y = 60;
        }
        values.forEach((v, i) =>
          doc.fillColor('#171717').text(heading ? String(v) : cell(v, i), 48 + i * w, y, {
            width: w - 6,
            align: right(i) ? 'right' : 'left',
          }),
        );
        y += height + 6;
        doc
          .moveTo(48, y - 3)
          .lineTo(547, y - 3)
          .lineWidth(0.4)
          .strokeColor('#E4E4DF')
          .stroke();
      };
      line(
        r.columns.map((c) => c.label),
        true,
        true,
      );
      r.rows.forEach((row) => line(row));
      if (r.totals) line(r.totals, true);
      if (r.note)
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#6B6B66')
          .text(r.note, 48, y + 6, { width: 499 });
    });
  }
}
