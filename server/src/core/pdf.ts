/**
 * PDF text extraction, no dependencies.
 *
 * This is not a renderer. A CV is a single-column page of text, so only four
 * things matter: find the page objects, decompress their content streams, read
 * the text operators, and resolve each font's own ToUnicode map. That last part
 * is the one that makes or breaks real files — every subset font in a PDF has
 * its own private byte→glyph table, and merging them makes text come out as
 * dingbats.
 *
 * A file with no text layer (a scan, an export to image) returns no text and
 * says so, because a guess would be worse than an honest "paste it instead".
 */
import { inflateSync, inflateRawSync } from 'node:zlib';

export type PdfResult = { text: string; pages: number; note?: string };

type Obj = { num: number; dict: string; start: number; end: number };
type CMap = { map: Map<string, string>; width: 1 | 2 };

const latin1 = (b: Buffer) => b.toString('latin1');

export function extractPdfText(buf: Buffer): PdfResult {
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('That file is not a PDF.');
  const raw = latin1(buf);
  if (/\/Encrypt\s/.test(raw.slice(0, 400_000))) {
    throw new Error('That PDF is password-protected. Remove the password, or paste the text.');
  }

  const objects = parseObjects(raw);
  const pages = [...objects.values()].filter((o) => /\/Type\s*\/Page[\s/>]/.test(o.dict));

  const chunks: string[] = [];
  for (const page of pages) {
    const content = pageContent(raw, page, objects);
    if (!content.trim()) continue;
    const fonts = pageFonts(raw, page, objects);
    chunks.push(contentToText(content, fonts));
  }

  let text = tidy(chunks.join('\n\n'));

  // Fallback for files whose page tree we could not walk: scan every stream and
  // use whichever ToUnicode maps exist. Worse than the real path, still useful.
  if (text.length < 40) {
    const blobs = everyStream(buf);
    const merged = mergeCMaps(blobs);
    const fallback = blobs
      .filter((b) => /\bBT\b/.test(b) && /(Tj|TJ)/.test(b))
      .map((b) => contentToText(b, merged ? new Map([['*', merged]]) : new Map()))
      .join('\n\n');
    const fallbackText = tidy(fallback);
    if (fallbackText.length > text.length) text = fallbackText;
  }

  const note =
    text.length < 40
      ? 'no text layer'
      : readableWords(text) < 12
        ? 'unreadable font encoding'
        : undefined;
  if (note) text = '';
  return { text, pages: pages.length || 1, note };
}

/**
 * Does this look like words?
 *
 * Some PDFs draw real text with subset fonts that carry no character codes this
 * reader can resolve, and the result is a page of `Z ¿ ¯ ç`. Handing that to the
 * CV parser produces confident nonsense, so it is treated as unreadable rather
 * than as text.
 */
function readableWords(text: string): number {
  const words = text.split(/\s+/).filter(Boolean);
  return words.filter((w) => /^[A-Za-z\u00c0-\u024f][A-Za-z\u00c0-\u024f'’-]{2,}$/.test(w)).length;
}

// ─── object graph ───────────────────────────────────────────────────────────

function parseObjects(raw: string): Map<number, Obj> {
  const out = new Map<number, Obj>();
  const re = /(\d+)\s+\d+\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const num = Number(m[1]);
    const start = m.index;
    const bodyStart = m.index + m[0].length;
    const endobj = raw.indexOf('endobj', bodyStart);
    const end = endobj < 0 ? raw.length : endobj;
    const streamAt = raw.indexOf('stream', bodyStart);
    const dictEnd = streamAt >= 0 && streamAt < end ? streamAt : end;
    out.set(num, { num, dict: raw.slice(bodyStart, dictEnd), start, end });
    re.lastIndex = end;
  }
  return out;
}

/** Stream bytes inside an object, decoded when the dictionary says so. */
function objectStream(buf: Buffer, raw: string, obj: Obj): string {
  const streamKw = raw.indexOf('stream', obj.start);
  if (streamKw < 0 || streamKw > obj.end) return '';
  let dataStart = streamKw + 6;
  if (raw[dataStart] === '\r') dataStart++;
  if (raw[dataStart] === '\n') dataStart++;
  const endstream = raw.indexOf('endstream', dataStart);
  if (endstream < 0) return '';
  const decoded = decodeStream(buf.subarray(dataStart, endstream), obj.dict);
  return decoded === null ? '' : latin1(decoded);
}

/**
 * Apply the stream's filter chain.
 *
 * A PDF stream is not "flate or nothing": ReportLab (and plenty of others)
 * write [/ASCII85Decode /FlateDecode], and a reader that only understands the
 * single-name Flate case reports an empty page for a file that is full of text.
 * Null means the stream is binary (an image, or a codec this reader does not
 * decode) and must be ignored rather than misread as text.
 */
function decodeStream(slice: Buffer, dict: string): Buffer | null {
  if (/\/Subtype\s*\/Image|\/DCTDecode|\/JPXDecode|\/JBIG2Decode|\/CCITTFaxDecode/.test(dict)) return null;
  let data = slice;
  for (const f of filterChain(dict)) {
    if (f === 'FlateDecode' || f === 'Fl') {
      const out = inflateBuf(data);
      if (!out) return null;
      data = out;
    } else if (f === 'ASCII85Decode' || f === 'A85') {
      data = ascii85(data);
    } else if (f === 'ASCIIHexDecode' || f === 'AHx') {
      data = asciiHex(data);
    } else if (f === 'RunLengthDecode' || f === 'RL') {
      data = runLength(data);
    } else if (f !== 'Crypt') {
      return null;
    }
  }
  return data;
}

function filterChain(dict: string): string[] {
  const m = dict.match(/\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/);
  if (!m) return [];
  return [...m[1].matchAll(/\/([A-Za-z0-9]+)/g)].map((x) => x[1]);
}

function inflateBuf(slice: Buffer): Buffer | null {
  for (const c of [slice, trimEol(slice)]) {
    try {
      return inflateSync(c);
    } catch {
      /* next */
    }
    try {
      return inflateRawSync(c);
    } catch {
      /* next */
    }
  }
  return null;
}

function ascii85(slice: Buffer): Buffer {
  const text = latin1(slice).replace(/\s+/g, '').replace(/^<~/, '').replace(/~>.*$/, '');
  const out: number[] = [];
  let group: number[] = [];
  for (const ch of text) {
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0);
      continue;
    }
    const code = ch.charCodeAt(0) - 33;
    if (code < 0 || code > 84) continue;
    group.push(code);
    if (group.length === 5) {
      let value = 0;
      for (const g of group) value = value * 85 + g;
      out.push((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
      group = [];
    }
  }
  if (group.length > 1) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let value = 0;
    for (const g of group) value = value * 85 + g;
    const bytes = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    for (let i = 0; i < n - 1; i++) out.push(bytes[i]);
  }
  return Buffer.from(out);
}

function asciiHex(slice: Buffer): Buffer {
  const text = latin1(slice).replace(/[^0-9A-Fa-f]/g, '');
  return Buffer.from(text.length % 2 ? text + '0' : text, 'hex');
}

function runLength(slice: Buffer): Buffer {
  const out: number[] = [];
  let i = 0;
  while (i < slice.length) {
    const n = slice[i++];
    if (n === 128) break;
    if (n < 128) {
      for (let k = 0; k <= n && i < slice.length; k++) out.push(slice[i++]);
    } else {
      const byte = slice[i++];
      for (let k = 0; k < 257 - n; k++) out.push(byte);
    }
  }
  return Buffer.from(out);
}

function inflate(slice: Buffer): string | null {
  const candidates = [slice, trimEol(slice)];
  for (const c of candidates) {
    try {
      return latin1(inflateSync(c));
    } catch {
      /* next */
    }
    try {
      return latin1(inflateRawSync(c));
    } catch {
      /* next */
    }
  }
  return null;
}

function trimEol(b: Buffer): Buffer {
  let end = b.length;
  while (end > 0 && (b[end - 1] === 0x0a || b[end - 1] === 0x0d)) end--;
  return b.subarray(0, end);
}

function ref(dict: string, key: string): number | null {
  const m = dict.match(new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`));
  return m ? Number(m[1]) : null;
}

/** `<< ... >>` that follows `key`, with nested dictionaries kept intact. */
function subDict(dict: string, key: string): string {
  const at = dict.search(new RegExp(`/${key}\\b`));
  if (at < 0) return '';
  const open = dict.indexOf('<<', at);
  if (open < 0) return '';
  return sliceDict(dict, open);
}

function sliceDict(s: string, open: number): string {
  let depth = 0;
  for (let i = open; i < s.length - 1; i++) {
    if (s[i] === '<' && s[i + 1] === '<') {
      depth++;
      i++;
      continue;
    }
    if (s[i] === '>' && s[i + 1] === '>') {
      depth--;
      i++;
      if (depth === 0) return s.slice(open, i + 1);
    }
  }
  return s.slice(open);
}

function pageContent(raw: string, page: Obj, objects: Map<number, Obj>, buf?: Buffer): string {
  const direct = ref(page.dict, 'Contents');
  const nums: number[] = [];
  if (direct != null) nums.push(direct);
  const arr = page.dict.match(/\/Contents\s*\[([^\]]*)\]/);
  if (arr) {
    for (const m of arr[1].matchAll(/(\d+)\s+\d+\s+R/g)) nums.push(Number(m[1]));
  }
  if (!nums.length) return '';
  const buffer = buf ?? Buffer.from(raw, 'latin1');
  return nums
    .map((n) => {
      const o = objects.get(n);
      return o ? objectStream(buffer, raw, o) : '';
    })
    .join('\n');
}

/** Font resource name → its ToUnicode map (or 1-byte identity). */
function pageFonts(raw: string, page: Obj, objects: Map<number, Obj>, buf?: Buffer): Map<string, CMap> {
  const buffer = buf ?? Buffer.from(raw, 'latin1');
  let resources = subDict(page.dict, 'Resources');
  if (!resources) {
    const rref = ref(page.dict, 'Resources');
    const ro = rref != null ? objects.get(rref) : null;
    resources = ro ? ro.dict : '';
  }
  if (!resources) return new Map();

  let fontDict = subDict(resources, 'Font');
  if (!fontDict) {
    const fref = ref(resources, 'Font');
    const fo = fref != null ? objects.get(fref) : null;
    fontDict = fo ? fo.dict : '';
  }
  if (!fontDict) return new Map();

  const out = new Map<string, CMap>();
  for (const m of fontDict.matchAll(/\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R/g)) {
    const name = m[1];
    const fontObj = objects.get(Number(m[2]));
    if (!fontObj) continue;

    const toUni = ref(fontObj.dict, 'ToUnicode');
    if (toUni != null) {
      const tuObj = objects.get(toUni);
      const cmapText = tuObj ? objectStream(buffer, raw, tuObj) : '';
      const cmap = parseCMap(cmapText);
      if (cmap) {
        out.set(name, cmap);
        continue;
      }
    }
    const twoByte = /\/Subtype\s*\/Type0|Identity-H/.test(fontObj.dict);
    out.set(name, { map: new Map(), width: twoByte ? 2 : 1 });
  }
  return out;
}

function everyStream(buf: Buffer): string[] {
  const raw = latin1(buf);
  const out: string[] = [];
  const re = /stream\r?\n?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const dictStart = raw.lastIndexOf('<<', m.index);
    const dict = dictStart >= 0 ? raw.slice(dictStart, m.index) : '';
    const slice = buf.subarray(start, end);
    const decoded = decodeStream(slice, dict);
    if (decoded && decoded.length) out.push(latin1(decoded));
    re.lastIndex = end + 9;
  }
  return out;
}

// ─── ToUnicode CMaps ────────────────────────────────────────────────────────

function parseCMap(text: string): CMap | null {
  if (!text || !/beginbfchar|beginbfrange/.test(text)) return null;
  const map = new Map<string, string>();
  let width: 1 | 2 = 1;

  for (const block of text.split('beginbfchar').slice(1)) {
    const body = block.split('endbfchar')[0];
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      if (m[1].length > 2) width = 2;
      map.set(m[1].toUpperCase(), utf16be(m[2]));
    }
  }

  for (const block of text.split('beginbfrange').slice(1)) {
    const body = block.split('endbfrange')[0];
    for (const m of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const lo = parseInt(m[1], 16);
      const hi = parseInt(m[2], 16);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo || hi - lo > 1024) continue;
      if (m[1].length > 2) width = 2;
      const stride = m[1].length;
      const base = utf16be(m[3]).codePointAt(0) ?? 0;
      for (let code = lo; code <= hi; code++) {
        map.set(code.toString(16).toUpperCase().padStart(stride, '0'), String.fromCodePoint(base + (code - lo)));
      }
    }
  }
  return map.size ? { map, width } : null;
}

function mergeCMaps(blobs: string[]): CMap | null {
  const map = new Map<string, string>();
  let width: 1 | 2 = 2;
  for (const blob of blobs) {
    const c = parseCMap(blob);
    if (!c) continue;
    if (c.width === 2) width = 2;
    for (const [k, v] of c.map) if (!map.has(k)) map.set(k, v);
  }
  return map.size ? { map, width } : null;
}

function utf16be(hex: string): string {
  let out = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  if (!out && hex.length === 2) out = String.fromCharCode(parseInt(hex, 16));
  return out;
}

// ─── content streams → text ─────────────────────────────────────────────────

function contentToText(content: string, fonts: Map<string, CMap>): string {
  let out = '';
  let i = 0;
  let cmap: CMap | null = null;
  let lastY: number | null = null;
  const operands: Array<string | number> = [];

  while (i < content.length) {
    const ch = content[i];

    if (ch === '(') {
      const [value, next] = readLiteral(content, i);
      operands.push(value);
      i = next;
      continue;
    }

    if (ch === '<' && content[i + 1] !== '<') {
      const [value, next] = readHexString(content, i);
      operands.push(value);
      i = next;
      continue;
    }

    if (ch === '<' && content[i + 1] === '<') {
      i = skipDict(content, i);
      continue;
    }

    if (/[A-Za-z'"*]/.test(ch)) {
      let end = i;
      while (end < content.length && /[A-Za-z'"*]/.test(content[end])) end++;
      const op = content.slice(i, end);
      i = end;

      if (op === 'Tf') {
        const name = operands.find((o) => typeof o === 'string') as string | undefined;
        if (name) cmap = fonts.get(name) || null;
      } else if (op === 'Tj' || op === "'" || op === '"') {
        if (op !== 'Tj' && !out.endsWith('\n')) out += '\n';
        const s = operands.find((o) => typeof o === 'string');
        if (typeof s === 'string') out += decode(s, cmap);
      } else if (op === 'TJ') {
        out += decodeArray(operands, cmap);
      } else if (op === 'Td' || op === 'TD' || op === 'Tm') {
        // Only a vertical move starts a new line. PDF writers position every
        // word with its own `Tm`, so treating each one as a line break turns a
        // sentence into one word per line.
        const nums = operands.filter((o) => typeof o === 'number') as number[];
        const y = nums.length ? nums[nums.length - 1] : lastY;
        const moved = lastY === null || (y !== null && Math.abs(y - lastY) > 0.8);
        if (y !== null) lastY = y;
        if (moved) {
          if (out && !out.endsWith('\n')) out += '\n';
        } else if (out && !out.endsWith(' ') && !out.endsWith('\n')) {
          out += ' ';
        }
      } else if (op === 'T*' || op === 'TL') {
        if (out && !out.endsWith('\n')) out += '\n';
      }
      operands.length = 0;
      continue;
    }

    if (/\d/.test(ch) || ch === '.' || ch === '-') {
      let end = i;
      while (end < content.length && /[-+.\d]/.test(content[end])) end++;
      operands.push(Number(content.slice(i, end)));
      i = end;
      continue;
    }

    i++;
  }

  return out;
}

function decodeArray(items: Array<string | number>, cmap: CMap | null): string {
  let out = '';
  for (const item of items) {
    if (typeof item === 'string') out += decode(item, cmap);
    else if (item < -180) out += ' ';
  }
  return out;
}

/**
 * Map a typed string through the font's table. When the table does not cover
 * the bytes, fall back to latin1 — a subset font that only maps punctuation
 * would otherwise throw away the actual words.
 */
function decode(bytes: string, cmap: CMap | null): string {
  if (!cmap) return latin1Text(bytes);
  let out = '';
  let misses = 0;
  const step = cmap.width;
  for (let i = 0; i + step <= bytes.length; i += step) {
    const key = [...bytes.slice(i, i + step)]
      .map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
      .join('');
    const hit = cmap.map.get(key);
    if (hit === undefined) misses++;
    else out += hit;
  }
  const codes = Math.floor(bytes.length / step);
  if (codes > 0 && misses / codes > 0.4) return latin1Text(bytes);
  return out;
}

function latin1Text(bytes: string): string {
  // WinAnsi is a superset of latin1 in the 0x80–0x9F range: an em dash arrives as
  // 0x97, which latin1 calls a control character. Map it before stripping, or a
  // CV loses every dash and curly quote it ever used.
  const WINANSI: Record<number, string> = {
    0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
    0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘',
    0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜',
    0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
  };
  let out = '';
  for (const ch of bytes) {
    const code = ch.charCodeAt(0);
    if (code >= 0x80 && code <= 0x9f && WINANSI[code]) out += WINANSI[code];
    else if (code < 0x09 || (code > 0x0d && code < 0x20 && code !== 0x1b)) out += '';
    else out += ch;
  }
  return out;
}

function readLiteral(s: string, start: number): [string, number] {
  let i = start + 1;
  let depth = 1;
  let out = '';
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      const n = s[i + 1];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === 'b' || n === 'f') out += '';
      else if (n >= '0' && n <= '7') {
        // An octal escape is the backslash plus up to three digits. Advancing by
        // the digits alone used to eat the character after them, which turned
        // "( \226 )" into a lost space after every dash and bullet.
        const oct = s.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)![0];
        out += String.fromCharCode(parseInt(oct, 8));
        i += 1 + oct.length;
        continue;
      } else out += n ?? '';
      i += 2;
      continue;
    }
    if (c === '(') depth++;
    if (c === ')') {
      depth--;
      if (depth === 0) return [out, i + 1];
    }
    out += c;
    i++;
  }
  return [out, i];
}

function readHexString(s: string, start: number): [string, number] {
  const end = s.indexOf('>', start);
  if (end < 0) return ['', s.length];
  const hex = s.slice(start + 1, end).replace(/[^0-9A-Fa-f]/g, '');
  let out = '';
  for (let i = 0; i < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2).padEnd(2, '0'), 16));
  }
  return [out, end + 1];
}

function skipDict(s: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < s.length - 1) {
    if (s[i] === '<' && s[i + 1] === '<') {
      depth++;
      i += 2;
      continue;
    }
    if (s[i] === '>' && s[i + 1] === '>') {
      depth--;
      i += 2;
      if (depth === 0) return i;
      continue;
    }
    i++;
  }
  return s.length;
}

// ─── cleanup ────────────────────────────────────────────────────────────────

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim();
}