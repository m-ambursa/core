import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { config } from '../config';
import { PrismaService } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { fmtDate } from '../common/dates';
import { D, fmtPdf } from '../common/money';
import { PdfService } from '../pdf/pdf.service';
// The documents we can print.
import { Report } from './hw-reports.service';

// Everything needed to draw one page.
export type DocKind = 'quotation' | 'proforma' | 'invoice' | 'credit-note' | 'refund-note' | 'receipt';
// Heading.

// Reference number.
interface Sheet {
  // Who it is for.
  title: string;
  number: string;
  client: {
    name: string;
    legalName: string | null;
    address: string | null;
    city: string | null;
    tin: string | null;
  };
  // Label and value pairs.
  facts: [string, string][];
  // The line items.
  rows: {
    description: string;
    details?: string | null;
    quantity: unknown;
    unitPrice: unknown;
    amount: unknown;
  }[];
  // Total rows; the flag means bold.
  totals: [string, string, boolean?][];
  // Notes underneath.
  after: string[];
  // Footer text.
  footer: string;
}

// emailReady: is outgoing email set up?
export const emailReady = () => !!(config.smtp.host && config.smtp.user && config.smtp.password);

/** Hardware documents as PDFs, in the same style as the studio's, and sending them by email. */
@Injectable()
export class DocumentsService {
  constructor(
    private prisma: PrismaService,
    private settings: SettingsService,
    private pdf: PdfService,
  ) {}

  // print: draw a document from a Sheet.
  private print(s: Sheet) {
    // Start a PDF.
    return this.pdf.render(async (doc) => {
      // Logo and title.
      await this.pdf.header(doc, s.title, s.number);
      // "For" label.
      this.pdf.label(doc, 'For', 48, 166);
      // Client name.
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor('#171717')
        .text(s.client.legalName || s.client.name, 48, 178, { width: 240 });
      // Address and tax number.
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
      // Facts on the right.
      this.pdf.kv(doc, s.facts, 310, 166);
      // Table of lines.
      let y = this.pdf.table(doc, s.rows, 'NGN', 260);
      // Totals.
      y = this.pdf.totals(doc, s.totals, y);
      // Notes.
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#171717')
        .text(s.after.filter(Boolean).join('\n'), 48, y + 16, { width: 499 });
      // Footer.
      this.pdf.footer(doc, s.footer);
    });
  }

  // money: an amount as PDF text.
  private money = (v: unknown) => fmtPdf(v as string, 'NGN');

  // orderTotals: the totals block.
  private orderTotals(o: {
    subtotal: unknown;
    discountAmount: unknown;
    vatRate: unknown;
    vatAmount: unknown;
    total: unknown;
  }) {
    // Subtotal first.
    const t: [string, string, boolean?][] = [['Subtotal', this.money(o.subtotal)]];
    // Discount, if any.
    if (!D(o.discountAmount as string).isZero()) t.push(['Discount', `-${this.money(o.discountAmount)}`]);
    // Then VAT and total.
    t.push(
      [`VAT ${D(o.vatRate as string).toString()}%`, this.money(o.vatAmount)],
      ['Total', this.money(o.total), true],
    );
    // Return the rows.
    return t;
  }

  // rows: add delivery as a line.
  private rows(lines: Sheet['rows'], delivery: unknown) {
    // No delivery charge, no extra line.
    return D(delivery as string).isZero()
      ? lines
      : [...lines, { description: 'Delivery', quantity: 1, unitPrice: delivery, amount: delivery }];
  }

  // howToPay: the payment instruction.
  private async howToPay(orderId?: string) {
    // Find a live link for the order.
    const link = orderId
      ? await this.prisma.paymentLink.findFirst({
          where: { hardwareOrderId: orderId, active: true, expiresAt: { gt: new Date() } },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    // Show the link, or say one will be sent.
    return [
      link
        ? `Pay online: ${config.payPortalUrl}/${link.token}`
        : 'Pay online with the payment link NexCove sends you.',
    ];
  }

  /** Returns the file and its name. `id` is the quotation, order, credit note, refund or payment. */
  // make: build one document.
  async make(
    kind: DocKind,
    id: string,
  ): Promise<{ buffer: Buffer; name: string; clientEmail: string | null }> {
    // A quotation.
    if (kind === 'quotation') {
      // Load it.
      const q = await this.prisma.hardwareQuote.findUnique({
        where: { id },
        include: { client: true, lines: { orderBy: { sort: 'asc' } } },
      });
      // Must exist.
      if (!q) throw new NotFoundException('Quotation not found.');
      // Draw it.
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
      // Return file, name and client email.
      return { buffer, name: `${q.number}.pdf`, clientEmail: q.client.email };
    }
    // Proforma or invoice, both from an order.
    if (kind === 'proforma' || kind === 'invoice') {
      // Load the order.
      const o = await this.prisma.hardwareOrder.findUnique({
        where: { id },
        include: { client: true, invoice: true, lines: { orderBy: { sort: 'asc' } } },
      });
      // Must exist.
      if (!o) throw new NotFoundException('Order not found.');
      // Invoice:
      if (kind === 'invoice') {
        // only after delivery.
        if (!o.invoice)
          throw new BadRequestException('The sales invoice is raised when the order is delivered.');
        // Use the studio's invoice PDF.
        return {
          buffer: await this.pdf.invoice(o.invoice.id),
          name: `${o.invoice.number}.pdf`,
          clientEmail: o.client.email,
        };
      }
      // Proforma must be issued first.
      if (!o.proformaNumber) throw new BadRequestException('Issue the proforma first.');
      // Draw it.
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
      // Return it.
      return { buffer, name: `${o.proformaNumber}.pdf`, clientEmail: o.client.email };
    }
    // A credit note.
    if (kind === 'credit-note') {
      // Load it.
      const n = await this.prisma.creditNote.findUnique({
        where: { id },
        include: { invoice: { include: { client: true } } },
      });
      // Must exist.
      if (!n) throw new NotFoundException('Credit note not found.');
      // Draw it.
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
      // Return it.
      return { buffer, name: `${n.number}.pdf`, clientEmail: n.invoice.client.email };
    }
    // A refund note.
    if (kind === 'refund-note') {
      // Load it.
      const r = await this.prisma.refund.findUnique({
        where: { id },
        // Only once paid.
        include: { order: { include: { client: true } } },
      });
      if (!r || r.status !== 'PAID')
        throw new NotFoundException('There is a refund note once the refund has been paid.');
      // Draw it.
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
      // Return it.
      return { buffer, name: `${r.number}.pdf`, clientEmail: r.order.client.email };
    }
    // Otherwise a receipt: load the payment.
    const p = await this.prisma.payment.findUnique({ where: { id }, include: { client: true } });
    // Hardware payments only.
    if (!p?.hardwareOrderId) throw new NotFoundException('Receipt not found.');
    // Use the standard receipt PDF.
    return {
      buffer: await this.pdf.receipt(p.id),
      name: `${p.receiptNumber}.pdf`,
      clientEmail: p.client.email,
    };
  }

  // email: send a document to the client.
  async email(kind: DocKind, id: string, to: string) {
    // Email must be set up.
    if (!emailReady())
      throw new BadRequestException(
        'Email is not set up yet. Add the SMTP settings to the API, or download the PDF.',
      );
    // Build the file.
    const { buffer, name } = await this.make(kind, id);
    // Company details.
    const org = await this.settings.get('org');
    // Connect to the mail server.
    const transport = createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: { user: config.smtp.user, pass: config.smtp.password },
    });
    // Send with the file attached.
    await transport.sendMail({
      from: `"${org.name}" <${config.smtp.from || config.smtp.user}>`,
      to,
      subject: `${name.replace('.pdf', '')} from ${org.name}`,
      text: `Please find ${name.replace('.pdf', '')} attached.\n\n${org.name}\n${org.email}`,
      attachments: [{ filename: name, content: buffer, contentType: 'application/pdf' }],
    });
    // Return the file name.
    return name;
  }

  /** A report as a PDF table. */
  // reportPdf: a report as a table.
  reportPdf(r: Report) {
    // Start a PDF.
    return this.pdf.render(async (doc) => {
      // Heading with the dates.
      await this.pdf.header(doc, 'Report', r.from ? `${r.from} to ${r.to}` : 'As of today');
      // Report title.
      doc.font('Helvetica-Bold').fontSize(12).fillColor('#171717').text(r.title, 48, 164, { width: 499 });
      // Equal column widths.
      const w = 499 / r.columns.length;
      // Numbers align right.
      const right = (i: number) => r.columns[i].kind !== 'text' && r.columns[i].kind !== 'date';
      // Format a value.
      const cell = (v: string | number | null, i: number) =>
        v === null ? '' : r.columns[i].kind === 'money' ? fmtPdf(v, 'NGN').replace('NGN ', '') : String(v);
      // Current height on the page.
      let y = 190;
      // line: draw one row.
      const line = (values: (string | number | null)[], bold = false, heading = false) => {
        // Font.
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        // Height of the tallest cell.
        const height = Math.max(
          ...values.map((v, i) =>
            doc.heightOfString((heading ? String(v) : cell(v, i)) || ' ', { width: w - 6 }),
          ),
        );
        // New page when full.
        if (y + height > 760) {
          doc.addPage();
          y = 60;
        }
        // Draw each cell.
        values.forEach((v, i) =>
          doc.fillColor('#171717').text(heading ? String(v) : cell(v, i), 48 + i * w, y, {
            width: w - 6,
            align: right(i) ? 'right' : 'left',
          }),
        );
        // Move down.
        y += height + 6;
        // Divider line.
        doc
          .moveTo(48, y - 3)
          .lineTo(547, y - 3)
          .lineWidth(0.4)
          .strokeColor('#E4E4DF')
          .stroke();
      };
      // Header row.
      line(
        r.columns.map((c) => c.label),
        true,
        true,
      );
      // Data rows.
      r.rows.forEach((row) => line(row));
      // Totals row.
      if (r.totals) line(r.totals, true);
      // Footnote.
      if (r.note)
        doc
          .font('Helvetica')
          .fontSize(8)
          .fillColor('#6B6B66')
          .text(r.note, 48, y + 6, { width: 499 });
    });
  }
}
