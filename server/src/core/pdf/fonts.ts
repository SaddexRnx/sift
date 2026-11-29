/**
 * Font metrics for the PDF writer.
 *
 * The writer uses the fourteen standard Adobe fonts, so no file has to be
 * embedded and a six-page document stays under 100 KB. That only works if the
 * layout can measure a string before drawing it, which is what the width tables
 * below are for: advance widths in 1/1000 em, one entry per printable WinAnsi
 * byte from 32 to 126.
 *
 * Above 126 a character takes the width of the letter it is built from — an
 * accented "é" is as wide as an "e" in every one of these faces — and anything
 * with no base letter falls back to the space width. A slightly narrow column
 * beats a line that runs off the page.
 */

export type FontName =
  | 'Helvetica'
  | 'Helvetica-Bold'
  | 'Helvetica-Oblique'
  | 'Times-Roman'
  | 'Times-Bold'
  | 'Times-Italic'
  | 'Courier';

export const FONT_NAMES: FontName[] = [
  'Helvetica',
  'Helvetica-Bold',
  'Helvetica-Oblique',
  'Times-Roman',
  'Times-Bold',
  'Times-Italic',
  'Courier',
];

// Printable ASCII widths, indexed from character code 32.
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 278, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 556, 389, 280, 389, 584,
];

const TIMES_ROMAN = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
  500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
  921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
  556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
  333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
  500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
];

const TIMES_BOLD = [
  250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278,
  500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500,
  930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667, 944, 722, 778,
  611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333, 278, 333, 581, 500,
  333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333, 556, 278, 833, 556, 500,
  556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520,
];

const TABLES: Record<FontName, number[]> = {
  Helvetica: HELVETICA,
  'Helvetica-Bold': HELVETICA_BOLD,
  'Helvetica-Oblique': HELVETICA,
  'Times-Roman': TIMES_ROMAN,
  'Times-Bold': TIMES_BOLD,
  'Times-Italic': TIMES_ROMAN,
  Courier: new Array(95).fill(600),
};

/** Base letter for width lookup, with accents and ligatures folded away. */
const FOLD: Record<string, string> = {
  'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'å': 'a', 'æ': 'a',
  'ç': 'c', 'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e', 'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i',
  'ñ': 'n', 'ò': 'o', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o', 'ø': 'o', 'œ': 'o',
  'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u', 'ý': 'y', 'ÿ': 'y', 'ß': 's',
  'À': 'A', 'Á': 'A', 'Â': 'A', 'Ã': 'A', 'Ä': 'A', 'Å': 'A', 'Æ': 'A',
  'Ç': 'C', 'È': 'E', 'É': 'E', 'Ê': 'E', 'Ë': 'E', 'Ì': 'I', 'Í': 'I', 'Î': 'I', 'Ï': 'I',
  'Ñ': 'N', 'Ò': 'O', 'Ó': 'O', 'Ô': 'O', 'Õ': 'O', 'Ö': 'O', 'Ø': 'O', 'Œ': 'O',
  'Ù': 'U', 'Ú': 'U', 'Û': 'U', 'Ü': 'U', 'Ý': 'Y',
  'š': 's', 'ž': 'z', 'Š': 'S', 'Ž': 'Z', 'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd',
  '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '.', '•': '*',
  '€': 'E', '™': 'T', '\u00a0': ' ',
};

export function charWidth(ch: string, font: FontName): number {
  const table = TABLES[font] || HELVETICA;
  const code = ch.charCodeAt(0);
  if (code >= 32 && code <= 126) return table[code - 32] ?? 500;
  const base = FOLD[ch] || '';
  if (base) return table[Math.min(94, Math.max(0, base.charCodeAt(0) - 32))] ?? 500;
  return 500;
}

/** Width of `text` at `size` points, in points. */
export function measure(text: string, font: FontName, size: number): number {
  let total = 0;
  for (const ch of text) total += charWidth(ch, font);
  return (total / 1000) * size;
}

/** Widest string, used to size a right-hand column. */
export function measureAll(values: string[], font: FontName, size: number): number {
  return values.reduce((max, value) => Math.max(max, measure(value, font, size)), 0);
}

/**
 * Wrap a paragraph to a width, breaking on spaces and keeping long words whole.
 * Returns [] for empty input so callers can skip the draw entirely.
 */
export function wrapText(text: string, font: FontName, size: number, maxWidth: number): string[] {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (measure(next, font, size) <= maxWidth || !line) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const WIN_ANSI_EXTRA: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87,
  'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91,
  '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98,
  '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};

const STRIP_DIACRITICS = (ch: string): string => {
  const folded = FOLD[ch];
  if (folded) return folded;
  const decomposed = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return decomposed.length === 1 ? decomposed : '';
};

/**
 * Turn Unicode into WinAnsi bytes, held in a latin1 string.
 *
 * Anything the encoding cannot carry becomes '?': a CV with one lost symbol is
 * better than a PDF whose text layer is mojibake, which fails an ATS for a
 * reason nobody can see.
 */
export function encodeWinAnsi(text: string): string {
  let out = '';
  for (const ch of String(text ?? '')) {
    const code = ch.codePointAt(0) ?? 32;
    if (code === 9) { out += ' '; continue; }
    if (code < 32) continue;
    if (code <= 126) { out += ch; continue; }
    const extra = WIN_ANSI_EXTRA[ch];
    if (extra !== undefined) { out += String.fromCharCode(extra); continue; }
    if (code >= 160 && code <= 255) { out += ch; continue; }
    const stripped = STRIP_DIACRITICS(ch);
    if (stripped && stripped.charCodeAt(0) >= 32 && stripped.charCodeAt(0) <= 126) out += stripped;
    else if (stripped && stripped.charCodeAt(0) >= 160 && stripped.charCodeAt(0) <= 255) out += stripped;
    else out += '?';
  }
  return out;
}

/** Escape a WinAnsi string for a PDF literal string. */
export function pdfLiteral(bytes: string): string {
  let out = '(';
  for (let i = 0; i < bytes.length; i++) {
    const code = bytes.charCodeAt(i) & 0xff;
    if (code === 0x28) out += '\\(';
    else if (code === 0x29) out += '\\)';
    else if (code === 0x5c) out += '\\\\';
    else if (code < 32 || code > 126) out += '\\' + code.toString(8).padStart(3, '0');
    else out += bytes[i];
  }
  return out + ')';
}

export function hexText(text: string): string {
  const bytes = encodeWinAnsi(text);
  let out = '<FEFF';
  for (let i = 0; i < bytes.length; i++) out += '00' + (bytes.charCodeAt(i) & 0xff).toString(16).toUpperCase().padStart(2, '0');
  return out + '>';
}

