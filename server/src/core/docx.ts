/**
 * .docx → text, and the tiny ZIP reader it needs.
 *
 * A .docx is a ZIP containing `word/document.xml`. Reading it means: find the
 * central directory, inflate one entry with zlib, strip the XML, keep the
 * paragraph breaks. That is less code than a dependency, and it cannot break
 * when someone's package manager disagrees with ours.
 */
import { inflateRawSync } from 'node:zlib';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export function extractDocxText(buf: Buffer): string {
  const xml = readZipEntry(buf, 'word/document.xml');
  if (!xml) throw new Error('That .docx has no readable document part. Try saving it as PDF or pasting the text.');
  return xmlToText(xml);
}

/** Read one entry out of a ZIP archive by name. */
export function readZipEntry(buf: Buffer, wanted: string): string | null {
  const eocd = findEocd(buf);
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);

  for (let i = 0; i < count; i++) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== CENTRAL) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    offset += 46 + nameLen + extraLen + commentLen;

    if (name !== wanted) continue;
    if (buf.readUInt32LE(localOffset) !== LOCAL) return null;

    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) return data.toString('utf8');
    if (method === 8) {
      try {
        return inflateRawSync(data).toString('utf8');
      } catch {
        return null;
      }
    }
    return null;
  }
  return null;
}

function findEocd(buf: Buffer): number {
  const from = Math.max(0, buf.length - 66_000);
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === EOCD) return i;
  }
  return -1;
}

/** WordprocessingML → plain text, with structure kept. */
function xmlToText(xml: string): string {
  let s = xml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:tc>/g, '  ')
    .replace(/<w:numPr[\s\S]*?<\/w:numPr>/g, '')
    .replace(/<[^>]+>/g, '');

  s = s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));

  return s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/** Anything that is plain text already. */
export function extractPlainText(buf: Buffer): string {
  const text = buf.toString('utf8');
  // A binary file that happens to decode is not a CV.
  const bad = (text.match(/[\u0000-\u0008\u000e-\u001f]/g) || []).length;
  if (text.length > 200 && bad / text.length > 0.02) throw new Error('That file is not plain text.');
  return text.replace(/\r\n?/g, '\n').trim();
}
