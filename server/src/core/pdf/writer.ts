/**
 * A small PDF writer, no dependencies.
 *
 * It is not a general PDF library. It knows the one thing this app needs:
 * flowing single-column text with rules, right-aligned dates and page breaks,
 * using the standard fonts so nothing has to be embedded. The output carries a
 * real text layer, which is what an applicant tracking system reads and what the
 * ATS check in `ats.ts` verifies by round-tripping through the reader in
 * `core/pdf.ts`.
 *
 * Coordinates are top-down (y grows downward from the top of the page), because
 * that is how text flows; the writer flips them once, at draw time.
 */
import { deflateSync } from 'node:zlib';
import { FONT_NAMES, encodeWinAnsi, pdfLiteral, hexText, measure, wrapText, type FontName } from './fonts.ts';

export type Margins = { top: number; right: number; bottom: number; left: number };

type TextOpts = {
  font?: FontName;
  size?: number;
  color?: string;
  /** Extra letter spacing in points; a heading in caps reads better with some. */
  tracking?: number;
};

const FONT_KEY = new Map<FontName, string>(FONT_NAMES.map((f, i) => [f, `F${i + 1}`]));

/** '#rrggbb' or '#rgb' → three 0..1 components. Falls back to black. */
export function rgb(hex: string): [number, number, number] {
  let h = String(hex || '#000000').replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) h = '000000';
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

const unit = (n: number) => (Math.round(n * 1000) / 1000).toString();

export class PdfDocument {
  readonly width: number;
  readonly height: number;
  readonly pages: string[] = [''];
  title: string;
  author: string;
  subject: string;
  private footerText: ((page: number, total: number) => string) | null = null;
  private footerOpts: TextOpts = { size: 8, color: '#8a8a8a', font: 'Helvetica' };

  constructor(opts: { size?: 'A4' | 'LETTER'; title?: string; author?: string; subject?: string } = {}) {
    const letter = opts.size === 'LETTER';
    this.width = letter ? 612 : 595.28;
    this.height = letter ? 792 : 841.89;
    this.title = opts.title || 'Document';
    this.author = opts.author || 'Sift';
    this.subject = opts.subject || '';
  }

  get pageCount(): number {
    return this.pages.length;
  }

  /** Raw content operators for the page currently being drawn. */
  push(op: string) {
    this.pages[this.pages.length - 1] += op;
  }

  newPage() {
    this.pages.push('');
  }

  setFooter(fn: (page: number, total: number) => string, opts: TextOpts = {}) {
    this.footerText = fn;
    this.footerOpts = { ...this.footerOpts, ...opts };
  }

  /** Draw one line of text with its baseline at `baseline` (measured from the bottom). */
  textAt(x: number, baseline: number, text: string, opts: TextOpts = {}) {
    const op = this.textOp(x, baseline, text, opts);
    if (op) this.push(op);
  }

  /** The operators for one text run, so a footer can target a page by index. */
  private textOp(x: number, baseline: number, text: string, opts: TextOpts = {}): string {
    const font = opts.font || 'Helvetica';
    const size = opts.size ?? 10;
    const [r, g, b] = rgb(opts.color || '#111111');
    const bytes = encodeWinAnsi(text);
    if (!bytes) return '';
    const parts = [
      'BT',
      `/${FONT_KEY.get(font) || 'F1'} ${unit(size)} Tf`,
      `${unit(r)} ${unit(g)} ${unit(b)} rg`,
    ];
    if (opts.tracking) parts.push(`${unit(opts.tracking)} Tc`);
    parts.push(`1 0 0 1 ${unit(x)} ${unit(baseline)} Tm`, `${pdfLiteral(bytes)} Tj`, 'ET');
    return parts.join(' ');
  }

  rule(x: number, top: number, width: number, opts: { color?: string; thickness?: number } = {}) {
    const [r, g, b] = rgb(opts.color || '#c9c9c9');
    const h = opts.thickness ?? 0.6;
    this.push(`q ${unit(r)} ${unit(g)} ${unit(b)} rg ${unit(x)} ${unit(this.height - top - h)} ${unit(width)} ${unit(h)} re f Q`);
  }

  /** A filled rectangle, used for the theme's colour band. */
  rect(x: number, top: number, width: number, height: number, color: string) {
    const [r, g, b] = rgb(color);
    this.push(`q ${unit(r)} ${unit(g)} ${unit(b)} rg ${unit(x)} ${unit(this.height - top - height)} ${unit(width)} ${unit(height)} re f Q`);
  }

  /** Width of a string at a size, in points. */
  measure(text: string, font: FontName, size: number): number {
    return measure(text, font, size);
  }

  wrap(text: string, font: FontName, size: number, maxWidth: number): string[] {
    return wrapText(text, font, size, maxWidth);
  }

  toBuffer(): Buffer {
    const total = this.pages.length;
    if (this.footerText) {
      const size = this.footerOpts.size ?? 8;
      const font = this.footerOpts.font || 'Helvetica';
      for (let i = 0; i < total; i++) {
        const label = this.footerText(i + 1, total);
        if (!label) continue;
        const x = (this.width - this.measure(label, font, size)) / 2;
        this.pages[i] += this.textOp(x, 24, label, this.footerOpts);
      }
    }

    const fontBase = [
      'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Times-Roman',
      'Times-Bold', 'Times-Italic', 'Courier',
    ];

    const fontFirst = 4;
    const pageFirst = fontFirst + fontBase.length; // 11
    const objects: string[] = [];
    const setObj = (num: number, body: string) => {
      objects[num - 1] = body;
    };

    const kids = this.pages.map((_, i) => `${pageFirst + i * 2} 0 R`).join(' ');
    setObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    setObj(2, `<< /Type /Pages /Kids [${kids}] /Count ${total} >>`);
    const stamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
    setObj(
      3,
      `<< /Title ${hexText(this.title)} /Author ${hexText(this.author)} /Subject ${hexText(this.subject)} /Producer (Sift) /Creator (Sift) /CreationDate (D:${stamp}Z) >>`
    );

    fontBase.forEach((base, i) => {
      setObj(fontFirst + i, `<< /Type /Font /Subtype /Type1 /BaseFont /${base} /Encoding /WinAnsiEncoding >>`);
    });

    const fontDict = FONT_NAMES.map((f) => `/${FONT_KEY.get(f)} ${fontFirst + FONT_NAMES.indexOf(f)} 0 R`).join(' ');

    this.pages.forEach((ops, i) => {
      const pageNum = pageFirst + i * 2;
      const contentNum = pageNum + 1;
      const compressed = deflateSync(Buffer.from(ops, 'latin1'));
      setObj(contentNum, `<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n${compressed.toString('latin1')}\nendstream`);
      setObj(
        pageNum,
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${unit(this.width)} ${unit(this.height)}] /Resources << /Font << ${fontDict} >> >> /Contents ${contentNum} 0 R >>`
      );
    });

    let out = '%PDF-1.7\n%\u00e2\u00e3\u00cf\u00d3\n';
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(Buffer.byteLength(out, 'latin1'));
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xrefAt = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
    out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}

export type LineOpts = TextOpts & {
  indent?: number;
  /** 'left' | 'right' | 'center' inside the writing column. */
  align?: 'left' | 'right' | 'center';
  /** Multiplier on the font size for the distance to the next line. */
  leading?: number;
  /** Start a new page instead of pushing the line down. */
  keepTogether?: boolean;
};

/**
 * The flow layer: it owns the cursor, decides when a page ends, and draws.
 * Every method advances the cursor, so a renderer can be written top to bottom.
 */
export class FlowWriter {
  readonly doc: PdfDocument;
  readonly margin: Margins;
  y: number;

  constructor(doc: PdfDocument, margin: Margins) {
    this.doc = doc;
    this.margin = margin;
    this.y = margin.top;
  }

  get contentWidth(): number {
    return this.doc.width - this.margin.left - this.margin.right;
  }

  get bottom(): number {
    return this.doc.height - this.margin.bottom;
  }

  get x(): number {
    return this.margin.left;
  }

  gap(points: number) {
    this.y += points;
  }

  /** Start a new page when `needed` points do not fit below the cursor. */
  ensure(needed: number) {
    if (this.y + needed > this.bottom) this.pageBreak();
  }

  pageBreak() {
    this.doc.newPage();
    this.y = this.margin.top;
  }

  /** Draw one line and advance. Returns the advance in points. */
  line(text: string, opts: LineOpts = {}): number {
    const font = opts.font || 'Helvetica';
    const size = opts.size ?? 10;
    const leading = (opts.leading ?? 1.35) * size;
    this.ensure(leading);
    let x = this.x + (opts.indent || 0);
    const textWidth = this.doc.measure(text, font, size);
    if (opts.align === 'right') x = this.x + this.contentWidth - textWidth;
    else if (opts.align === 'center') x = this.x + (this.contentWidth - textWidth) / 2;
    this.doc.textAt(x, this.doc.height - this.y - size * 0.8, text, opts);
    this.y += leading;
    return leading;
  }

  /** A wrapped paragraph. Returns the number of lines drawn. */
  paragraph(text: string, opts: LineOpts = {}): number {
    const font = opts.font || 'Helvetica';
    const size = opts.size ?? 10;
    const indent = opts.indent || 0;
    const maxWidth = this.contentWidth - indent;
    const lines = this.doc.wrap(text, font, size, maxWidth);
    for (const value of lines) this.line(value, { ...opts, indent });
    return lines.length;
  }

  bullets(items: string[], opts: LineOpts & { bullet?: string } = {}): number {
    const font = opts.font || 'Helvetica';
    const size = opts.size ?? 10;
    const indent = opts.indent ?? 12;
    const bullet = opts.bullet || '\u2022';
    let drawn = 0;
    for (const item of items) {
      const lines = this.doc.wrap(item, font, size, this.contentWidth - indent);
      lines.forEach((value, i) => {
        if (i === 0) {
          this.line(`${bullet} ${value}`, { ...opts, indent: Math.max(0, indent - 12) });
        } else {
          this.line(value, { ...opts, indent });
        }
        drawn++;
      });
    }
    return drawn;
  }

  /** Left text and right-aligned text on one baseline (a role and its dates). */
  row(left: string, right: string, opts: LineOpts = {}) {
    const font = opts.font || 'Helvetica';
    const size = opts.size ?? 10;
    const leading = (opts.leading ?? 1.35) * size;
    this.ensure(leading);
    const rightWidth = right ? this.doc.measure('  ' + right, opts.font || 'Helvetica', size) : 0;
    const maxLeft = this.contentWidth - rightWidth;
    const leftLines = this.doc.wrap(left, font, size, Math.max(40, maxLeft));
    const head = leftLines[0] || '';
    this.doc.textAt(this.x, this.doc.height - this.y - size * 0.8, head, opts);
    if (right) {
      const spaceWidth = this.doc.measure(' ', opts.font || 'Helvetica', size);
      const width = this.doc.measure(right, opts.font || 'Helvetica', size);
      this.doc.textAt(
        this.x + this.contentWidth - width - spaceWidth,
        this.doc.height - this.y - size * 0.8,
        ` ${right}`,
        opts
      );
    }
    this.y += leading;
    for (const extra of leftLines.slice(1)) this.line(extra, opts);
  }

  rule(opts: { color?: string; thickness?: number; gapBefore?: number; gapAfter?: number } = {}) {
    this.y += opts.gapBefore ?? 4;
    this.ensure(2);
    this.doc.rule(this.x, this.y, this.contentWidth, opts);
    this.y += (opts.thickness ?? 0.6) + (opts.gapAfter ?? 4);
  }
}
