import { getLocale, tr } from '../i18n.ts';

export type CvSnapshot = {
  schemaVersion: 1;
  sourceCvText: string;
  sourceCvHash: string;
  sourceUpdatedAt: string | null;
  job: { id: number; title: string; company: string; location: string };
  summary: string;
  evidence: Array<{ line: number; quote: string }>;
  requirementsNotEvidenced: string[];
  createdAt: string;
};

const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]!));

export function buildCvPrintHtml(snapshot: CvSnapshot): string {
  const lines = snapshot.sourceCvText.replace(/\r\n?/g, '\n').split('\n');
  const evidence = new Map(snapshot.evidence.map((item) => [item.line, item.quote]));
  const cv = lines.map((line, index) => {
    const lineNo = index + 1;
    const quote = evidence.get(lineNo);
    return `<p class="cv-line${quote ? ' evidence' : ''}">${escapeHtml(line) || '&nbsp;'}${quote ? '<sup>•</sup>' : ''}</p>`;
  }).join('');
  const gaps = snapshot.requirementsNotEvidenced.length
    ? `<section class="notes"><h2>${tr('Not evidenced in this CV')}</h2><p>${snapshot.requirementsNotEvidenced.map(escapeHtml).join(' · ')}</p></section>`
    : '';
  return `<!doctype html><html lang="${getLocale()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(snapshot.job.title)} CV · ${escapeHtml(snapshot.job.company)}</title><style>
    *{box-sizing:border-box}body{margin:0;color:#222;background:#fff;font:11pt/1.45 Arial,Helvetica,sans-serif}.page{max-width:800px;margin:0 auto;padding:48px 56px}.eyebrow{font-size:9pt;color:#786341;text-transform:uppercase;letter-spacing:.08em}.job{font-size:9pt;color:#666;margin-top:4px}.summary{border-left:2px solid #ad8a4b;padding:8px 12px;margin:22px 0;color:#333}.cv{white-space:normal}.cv-line{white-space:pre-wrap;margin:0 0 5px;min-height:1em}.evidence{background:#f5f1e8}.evidence sup{color:#98763e;font-size:9pt;margin-left:3px}.notes{margin-top:26px;border-top:1px solid #ddd;padding-top:10px;color:#555;font-size:9pt}.notes h2{font-size:9pt;margin:0 0 6px}.actions{position:sticky;top:0;background:#222;color:white;padding:12px 18px;text-align:right}.actions button{background:#b3935c;border:0;border-radius:4px;padding:9px 14px;color:#111;font-weight:700;cursor:pointer}@media print{.actions{display:none}.page{padding:0;max-width:none}.evidence{background:transparent;border-bottom:1px dotted #bbb}@page{margin:16mm}}
  </style></head><body><div class="actions"><button onclick="window.print()">${tr('Print / Save as PDF')}</button></div><main class="page"><div class="eyebrow">${tr('Sift · Tailored CV · Evidence highlighted')}</div><div class="job">${escapeHtml(snapshot.job.title)} · ${escapeHtml(snapshot.job.company)} · ${escapeHtml(snapshot.job.location)}</div><section class="summary"><strong>${tr('Profile summary for this role')}</strong><br>${escapeHtml(snapshot.summary)}</section><section class="cv">${cv}</section>${gaps}</main></body></html>`;
}

export function openCvPrint(snapshot: CvSnapshot) {
  const popup = window.open('', '_blank');
  if (!popup) throw new Error(tr('Allow the print window to open, then try again.'));
  popup.document.open();
  popup.document.write(buildCvPrintHtml(snapshot));
  popup.document.close();
  return popup;
}
