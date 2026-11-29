/**
 * Copy hygiene. An em dash in generated prose reads as machine writing, so
 * every sentence the server produces (letters, emails, notes, kit questions)
 * goes through this before it is stored or shown. A bare placeholder dash
 * becomes an ellipsis; a sentence dash becomes a comma.
 */
export function softenDashes(value: string): string {
  if (!value) return value;
  if (value.trim() === '—') return '…';
  return value
    .replace(/\s*—\s*/g, ', ')
    .replace(/,\s*,+/g, ',')
    .replace(/^,\s*/, '')
    .replace(/\s+,/g, ',')
    .replace(/,\s*([.!?;:])/g, '$1');
}
