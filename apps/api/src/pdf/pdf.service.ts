import { Injectable, NotFoundException } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { config } from '../config';
import { PrismaService } from '../core/prisma.service';
import { SettingsService } from '../core/settings.service';
import { balanceOf } from '../common/invoice-utils';
import { D, fmtPdf } from '../common/money';
import { fmtDate } from '../common/dates';

// The N emblem's outline.
export const EMBLEM_PATH = 'M0 0 H30 L72 61 V14 L100 0 V100 H70 L28 39 V100 H0 Z';
// Text colour.
const INK = '#171717';
// Grey text colour.
const MUTED = '#6B6B66';
// Line colour.
const LINE = '#E4E4DF';

// A PDF being drawn.
type Doc = PDFKit.PDFDocument;

// A line in the items table.
interface Row {
  // Description.
  description: string;
  // Extra detail.
  details?: string | null;
  // Quantity.
  quantity: unknown;
  // Unit price.
  unitPrice: unknown;
  // Amount.
  amount: unknown;
}

@Injectable()
export class PdfService {
  constructor(
    private prisma: PrismaService,
    private settings: SettingsService,
  ) {}

  // render: draw a PDF and return its bytes.
  render(build: (doc: Doc) => Promise<void> | void): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      // A4 page.
      const doc = new PDFDocument({
        size: 'A4',
        margin: 48,
        info: { Producer: 'NexCove Ledger', Creator: 'NexCove Ledger' },
      });
      // Collect the output.
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      // Draw, then finish.
      Promise.resolve(build(doc)).then(() => doc.end(), reject);
    });
  }

  /** The NexCove lockup: the N emblem drawn from its path, then NEXCOVE in tracked caps. */
  // logo: draw the logo.
  private logo(doc: Doc, x: number, y: number, size = 22) {
    // A supplied image wins.
    if (config.brandLogoPath && existsSync(config.brandLogoPath)) {
      doc.image(config.brandLogoPath, x, y, { height: size });
      return;
    }
    // Otherwise draw the emblem,
    doc
      .save()
      .translate(x, y)
      .scale(size / 100)
      .path(EMBLEM_PATH)
      .fill(INK)
      .restore();
    // and the name beside it.
    doc
      .font('Helvetica-Bold')
      .fontSize(size * 0.62)
      .fillColor(INK)
      .text('NEXCOVE', x + size + size * 0.45, y + size * 0.2, {
        characterSpacing: size * 0.13,
        lineBreak: false,
      });
  }

  // header: logo, title, number and company details.
  async header(doc: Doc, title: string, number: string) {
    // Company details.
    const org = await this.settings.get('org');
    this.logo(doc, 48, 48);
    // Title on the right.
    doc
      .font('Helvetica-Bold')
      .fontSize(18)
      .fillColor(INK)
      .text(title.toUpperCase(), 300, 46, { width: 247, align: 'right', characterSpacing: 1 });
    // Number under it.
    doc.font('Courier').fontSize(10).fillColor(MUTED).text(number, 300, 70, { width: 247, align: 'right' });
    // Address block on the left.
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor(MUTED)
      .text(
        [
          org.legalName,
          org.address,
          `${org.city}, ${org.country}`,
          `RC ${org.rcNumber} · TIN ${org.tin}`,
          `${org.email} · ${org.website}`,
        ].join('\n'),
        48,
        84,
        { width: 240 },
      );
    // Divider line.
    doc.moveTo(48, 150).lineTo(547, 150).lineWidth(0.6).strokeColor(LINE).stroke();
    return org;
  }

  // label: a small grey caption.
  label(doc: Doc, text: string, x: number, y: number, w = 160) {
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(MUTED)
      .text(text.toUpperCase(), x, y, { width: w, characterSpacing: 0.8 });
  }

  // kv: a column of label and value pairs.
  kv(doc: Doc, pairs: [string, string][], x: number, y: number) {
    let yy = y;
    for (const [k, v] of pairs) {
      this.label(doc, k, x, yy, 90);
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(INK)
        .text(v, x + 92, yy - 1, { width: 150 });
      yy += 15;
    }
  }

  // table: the items table; returns where it ended.
  table(doc: Doc, rows: Row[], currency: string, y: number): number {
    // Column positions.
    const cols = { desc: 48, qty: 330, price: 380, amount: 460 };
    // Header background.
    doc.rect(48, y, 499, 20).fill('#FAFAF8');
    this.label(doc, 'Description', cols.desc + 6, y + 7, 250);
    this.label(doc, 'Qty', cols.qty, y + 7, 40);
    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor(MUTED)
      .text('UNIT PRICE', cols.price, y + 7, { width: 72, align: 'right', characterSpacing: 0.8 });
    doc.text('AMOUNT', cols.amount, y + 7, { width: 87, align: 'right', characterSpacing: 0.8 });
    // First row.
    let yy = y + 26;
    // For each item:
    for (const r of rows) {
      // new page when near the bottom,
      if (yy > 700) {
        doc.addPage();
        yy = 60;
      }
      // description,
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor(INK)
        .text(r.description, cols.desc + 6, yy, { width: 270 });
      let h = doc.heightOfString(r.description, { width: 270 });
      // details under it,
      if (r.details) {
        doc
          .fontSize(8)
          .fillColor(MUTED)
          .text(r.details, cols.desc + 6, yy + h + 1, { width: 270 });
        h += doc.heightOfString(r.details, { width: 270 }) + 1;
      }
      // quantity, price and amount,
      doc.font('Helvetica').fontSize(9).fillColor(INK);
      doc.text(D(r.quantity as string).toString(), cols.qty, yy, { width: 40 });
      doc.text(fmtPdf(r.unitPrice as string, currency).replace(`${currency} `, ''), cols.price, yy, {
        width: 72,
        align: 'right',
      });
      doc.text(fmtPdf(r.amount as string, currency).replace(`${currency} `, ''), cols.amount, yy, {
        width: 87,
        align: 'right',
      });
      yy += Math.max(h, 12) + 8;
      // and a separator.
      doc
        .moveTo(48, yy - 4)
        .lineTo(547, yy - 4)
        .lineWidth(0.4)
        .strokeColor(LINE)
        .stroke();
    }
    return yy;
  }

  // totals: the totals block, with the strong rows bold.
  totals(doc: Doc, pairs: [string, string, boolean?][], y: number) {
    let yy = y + 6;
    for (const [k, v, strong] of pairs) {
      doc
        .font(strong ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(strong ? 11 : 9)
        .fillColor(strong ? INK : MUTED)
        .text(k, 330, yy, { width: 120 });
      doc.fillColor(INK).text(v, 440, yy, { width: 107, align: 'right' });
      yy += strong ? 20 : 15;
    }
    return yy;
  }

  // footer: small print at the bottom.
  footer(doc: Doc, text: string) {
    doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(text, 48, 770, { width: 499, align: 'center' });
  }

  // invoice: the invoice PDF.
  async invoice(id: string): Promise<Buffer> {
    // Load it with client, lines and live link.
    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        client: true,
        project: true,
        lines: { orderBy: { sort: 'asc' } },
        links: { where: { active: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    // Must exist.
    if (!inv) throw new NotFoundException('Invoice not found.');
    // Billing email.
    const billing = (await this.settings.get('org')).email;
    return this.render(async (doc) => {
      // Header.
      await this.header(doc, inv.status === 'DRAFT' ? 'Draft invoice' : 'Invoice', inv.number);
      // Who it is billed to.
      this.label(doc, 'Bill to', 48, 166);
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(INK)
        .text(inv.client.legalName || inv.client.name, 48, 178, { width: 240 });
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(MUTED)
        .text(
          [inv.client.address, inv.client.city, inv.client.tin ? `TIN ${inv.client.tin}` : null]
            .filter(Boolean)
            .join('\n'),
          48,
          192,
          { width: 240 },
        );
      // Dates and status.
      this.kv(
        doc,
        [
          ['Issue date', fmtDate(inv.issueDate)],
          ['Due date', fmtDate(inv.dueDate)],
          ['Currency', inv.currency],
          ['Project', inv.project?.name ?? '—'],
          ['Status', inv.status.replace('_', ' ')],
        ],
        310,
        166,
      );
      // Items.
      let y = this.table(doc, inv.lines, inv.currency, 260);
      // Totals: subtotal,
      const pairs: [string, string, boolean?][] = [['Subtotal', fmtPdf(inv.subtotal, inv.currency)]];
      // discount,
      if (!D(inv.discountAmount).isZero())
        pairs.push(['Discount', `-${fmtPdf(inv.discountAmount, inv.currency)}`]);
      // VAT and total,
      pairs.push(
        [`VAT ${D(inv.vatRate).toString()}%`, fmtPdf(inv.vatAmount, inv.currency)],
        ['Total', fmtPdf(inv.total, inv.currency), true],
      );
      // and what is paid and left.
      if (!D(inv.amountPaid).isZero())
        pairs.push(
          ['Paid', `-${fmtPdf(inv.amountPaid, inv.currency)}`],
          ['Balance due', fmtPdf(balanceOf(inv), inv.currency), true],
        );
      y = this.totals(doc, pairs, y);
      // How to pay: the link if there is one.
      this.label(doc, 'How to pay', 48, y + 10);
      const pay = [
        inv.links[0]
          ? `Pay online: ${config.payPortalUrl}/${inv.links[0].token}`
          : inv.currency === 'NGN'
            ? 'Pay online with the payment link NexCove sends you.'
            : `Email ${billing} to arrange payment.`,
      ];
      doc
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor(INK)
        .text(pay.join('\n'), 48, y + 22, { width: 499 });
      // Notes.
      if (inv.notes) {
        this.label(doc, 'Notes', 48, doc.y + 10);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(MUTED)
          .text(inv.notes, 48, doc.y + 4, { width: 499 });
      }
      // Small print.
      this.footer(
        doc,
        'Payments are processed by licensed providers. NexCove Technologies does not store card details.',
      );
    });
  }

  // quotation: the quotation PDF.
  async quotation(id: string): Promise<Buffer> {
    // Load it.
    const q = await this.prisma.quotation.findUnique({
      where: { id },
      include: { client: true, lines: { orderBy: { sort: 'asc' } } },
    });
    // Must exist.
    if (!q) throw new NotFoundException('Quotation not found.');
    return this.render(async (doc) => {
      // Header.
      await this.header(doc, 'Quotation', q.number);
      // Who it is for.
      this.label(doc, 'Prepared for', 48, 166);
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(INK)
        .text(q.client.legalName || q.client.name, 48, 178, { width: 240 });
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(q.title, 48, 194, { width: 240 });
      // Dates.
      this.kv(
        doc,
        [
          ['Issue date', fmtDate(q.issueDate)],
          ['Valid until', fmtDate(q.validUntil)],
          ['Currency', q.currency],
        ],
        310,
        166,
      );
      // Items.
      let y = this.table(doc, q.lines, q.currency, 240);
      // Totals.
      const pairs: [string, string, boolean?][] = [['Subtotal', fmtPdf(q.subtotal, q.currency)]];
      if (!D(q.discountAmount).isZero())
        pairs.push([
          `Discount ${D(q.discountPercent).toString()}%`,
          `-${fmtPdf(q.discountAmount, q.currency)}`,
        ]);
      pairs.push(
        [`VAT ${D(q.vatRate).toString()}%`, fmtPdf(q.vatAmount, q.currency)],
        ['Total', fmtPdf(q.total, q.currency), true],
      );
      y = this.totals(doc, pairs, y);
      // Payment stages, if any.
      const schedule = (q.paymentSchedule as { name: string; percent: number }[] | null) ?? [];
      if (schedule.length) {
        this.label(doc, 'Payment schedule', 48, y + 10);
        const net = D(q.subtotal).minus(q.discountAmount);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(INK)
          .text(
            schedule
              .map(
                (s, i) =>
                  `${i + 1}. ${s.name} — ${s.percent}% (${fmtPdf(net.times(s.percent).dividedBy(100), q.currency)} + VAT)`,
              )
              .join('\n'),
            48,
            y + 22,
            { width: 499 },
          );
      }
      // Notes.
      if (q.notes) {
        this.label(doc, 'Notes', 48, doc.y + 10);
        doc
          .font('Helvetica')
          .fontSize(8.5)
          .fillColor(MUTED)
          .text(q.notes, 48, doc.y + 4, { width: 499 });
      }
      // Small print.
      this.footer(doc, 'This quotation is valid until the date shown. Prices exclude VAT unless stated.');
    });
  }

  // receipt: the receipt PDF.
  async receipt(paymentId: string): Promise<Buffer> {
    // Load the payment.
    const p = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { invoice: true, client: true, hardwareOrder: true },
    });
    // Successful payments only.
    if (!p || p.status !== 'SUCCESSFUL') throw new NotFoundException('Receipt not found.');
    // Extra details saved with it.
    const meta = (p.metadata ?? {}) as Record<string, unknown>;
    return this.render(async (doc) => {
      // Header.
      await this.header(doc, 'Receipt', p.receiptNumber ?? '');
      // Who paid.
      this.label(doc, 'Received from', 48, 166);
      doc
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(INK)
        .text(p.client.legalName || p.client.name, 48, 178, { width: 240 });
      // The amount, large.
      doc
        .font('Helvetica-Bold')
        .fontSize(24)
        .fillColor(INK)
        .text(fmtPdf(p.amount, p.currency), 48, 214, { width: 499 });
      // Details of the payment.
      this.kv(
        doc,
        [
          [p.invoice ? 'Invoice' : 'Order', p.invoice?.number ?? p.hardwareOrder!.number],
          ['Paid on', fmtDate(p.paidAt)],
          ['Method', p.method.replace('_', ' ').toLowerCase() + (meta.last4 ? ` ending ${meta.last4}` : '')],
          ['Reference', p.providerRef ?? (meta.reference as string) ?? '—'],
          ...((p.invoice
            ? [
                ['Invoice total', fmtPdf(p.invoice.total, p.currency)],
                ['Balance remaining', fmtPdf(balanceOf(p.invoice), p.currency)],
              ]
            : [['Order total', fmtPdf(p.hardwareOrder!.total, p.currency)]]) as [string, string][]),
        ],
        48,
        260,
      );
      // Small print.
      this.footer(doc, 'Thank you. Keep this receipt for your records.');
    });
  }
}
