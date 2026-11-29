/**
 * Resume and letter rendering.
 *
 * Two outputs from one document: a PDF for the portal and an HTML page for the
 * preview pane. They share the theme, so what the preview shows is what prints.
 * The PDF is the artefact that matters — it is what the ATS parses — so the
 * layout stays single-column and every heading is real text.
 */
import { PdfDocument, FlowWriter } from './pdf/writer.ts';
import { themeById, type ResumeTheme } from './pdf/themes.ts';
import type { ResumeDoc, ResumeEntry } from './resume.ts';

export type RenderOpts = { theme?: string | ResumeTheme; footer?: string };

function themeOf(opts: RenderOpts): ResumeTheme {
  return typeof opts.theme === 'object' && opts.theme ? opts.theme : themeById(typeof opts.theme === 'string' ? opts.theme : null);
}

function headerLines(doc: ResumeDoc): string[] {
  return doc.contact.details.filter(Boolean);
}

function drawHeader(flow: FlowWriter, doc: ResumeDoc, theme: ResumeTheme): number {
  const { name, title } = doc.contact;
  const details = headerLines(doc);
  if (theme.band) {
    const bandHeight = 106;
    flow.doc.rect(0, 0, flow.doc.width, bandHeight, theme.band);
    let baseline = flow.doc.height - 42;
    flow.doc.textAt(flow.x, baseline, name || 'Curriculum Vitae', {
      font: theme.bold,
      size: theme.size.name,
      color: theme.bandInk,
      tracking: theme.nameTracking,
    });
    baseline -= theme.size.name * 0.5;
    if (title) {
      baseline -= 12;
      flow.doc.textAt(flow.x, baseline, title, { font: theme.body, size: theme.size.title, color: theme.bandMuted });
    }
    if (details.length) {
      baseline -= 13;
      flow.doc.textAt(flow.x, baseline, details.join('  \u00b7  '), { font: theme.body, size: theme.size.meta, color: theme.bandMuted });
    }
    return bandHeight + 14;
  }

  flow.line(name || 'Curriculum Vitae', { font: theme.bold, size: theme.size.name, color: theme.color.ink, tracking: theme.nameTracking, leading: 1.15 });
  if (title) flow.line(title, { font: theme.body, size: theme.size.title, color: theme.color.muted, leading: 1.5 });
  if (details.length) flow.paragraph(details.join('  \u00b7  '), { font: theme.body, size: theme.size.meta, color: theme.color.muted, leading: 1.5 });
  flow.rule({ color: theme.heading === 'accent' ? theme.color.accent : theme.color.rule, thickness: theme.heading === 'accent' ? 1.1 : 0.7, gapBefore: 4, gapAfter: 2 });
  return 0;
}

function sectionHeading(flow: FlowWriter, heading: string, theme: ResumeTheme) {
  const text = theme.capsHeadings ? heading.toUpperCase() : heading;
  flow.ensure(58);
  flow.gap(theme.gap.section);
  if (theme.heading === 'rule') {
    flow.line(text, { font: theme.head, size: theme.size.heading, color: theme.color.accent, tracking: theme.capsHeadings ? 0.9 : 0, leading: 1.2 });
    flow.rule({ color: theme.color.rule, thickness: 0.6, gapBefore: 1, gapAfter: 6 });
  } else if (theme.heading === 'accent') {
    flow.line(text, { font: theme.head, size: theme.size.heading, color: theme.color.accent, tracking: theme.capsHeadings ? 0.9 : 0, leading: 1.2 });
    flow.gap(4);
  } else {
    flow.line(text, { font: theme.head, size: theme.size.heading, color: theme.color.ink, tracking: 0.6, leading: 1.3 });
    flow.gap(2);
  }
}

function entryBlocks(flow: FlowWriter, entry: ResumeEntry, theme: ResumeTheme) {
  const title = entry.title || entry.org || 'Role';
  flow.ensure(46);
  flow.row(title, entry.dates, { font: theme.bold, size: theme.size.role, color: theme.color.ink, leading: 1.28 });
  const sub = [entry.org, entry.meta].filter(Boolean).filter((v) => v !== title).join('  \u00b7  ');
  if (sub) flow.line(sub, { font: theme.italic, size: theme.size.meta, color: theme.color.muted, leading: 1.45 });
  if (entry.bullets.length) {
    flow.gap(1.5);
    flow.bullets(entry.bullets, { font: theme.body, size: theme.size.body, color: theme.color.ink, indent: 24, leading: theme.leading });
  }
  flow.gap(theme.gap.entry);
}

export function renderResumePdf(doc: ResumeDoc, opts: RenderOpts = {}): Buffer {
  const theme = themeOf(opts);
  const pdf = new PdfDocument({
    size: theme.page,
    title: `${doc.contact.name || 'Resume'} \u2014 Curriculum Vitae`,
    author: doc.contact.name || 'Sift',
    subject: doc.summary?.text || 'Curriculum Vitae',
  });
  const flow = new FlowWriter(pdf, theme.margins);
  const offset = drawHeader(flow, doc, theme);
  flow.y = theme.band ? offset : flow.y;

  if (theme.band) flow.gap(2);

  if (doc.summary?.text) {
    sectionHeading(flow, doc.summary.tailored ? 'Profile' : 'Summary', theme);
    flow.paragraph(doc.summary.text, { font: theme.body, size: theme.size.body, color: theme.color.ink, leading: theme.leading });
  }

  for (const section of doc.sections) {
    if (!section.heading && !section.blocks.length) continue;
    if (section.heading) sectionHeading(flow, section.heading, theme);
    for (const block of section.blocks) {
      if (block.kind === 'entry') entryBlocks(flow, block.entry, theme);
      else if (block.kind === 'bullets') {
        flow.bullets(block.items, { font: theme.body, size: theme.size.body, color: theme.color.ink, indent: 24, leading: theme.leading });
      } else if (block.kind === 'paragraph') {
        flow.paragraph(block.text, { font: theme.body, size: theme.size.body, color: theme.color.ink, leading: theme.leading });
        flow.gap(3);
      } else {
        flow.line(block.text, { font: block.strong ? theme.bold : theme.body, size: block.strong ? theme.size.body : theme.size.body, color: theme.color.ink, leading: theme.leading });
      }
    }
  }

  const label = opts.footer || doc.contact.name || 'CV';
  pdf.setFooter((page, total) => (total > 1 ? `${label} \u00b7 ${page} / ${total}` : ''), {
    size: theme.size.meta,
    color: theme.color.muted,
    font: theme.body,
  });
  return pdf.toBuffer();
}

// ─── letter ─────────────────────────────────────────────────────────────────

export type LetterInput = {
  contact: ResumeDoc['contact'];
  company: string;
  role: string;
  body: string;
  date?: string;
  recipient?: string;
};

function letterBodyParagraphs(body: string): Array<{ kind: 'p'; text: string } | { kind: 'li'; text: string }> {
  const out: Array<{ kind: 'p'; text: string } | { kind: 'li'; text: string }> = [];
  for (const raw of String(body || '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (/^[-*\u2022]\s+/.test(line)) out.push({ kind: 'li', text: line.replace(/^[-*\u2022]\s+/, '') });
    else out.push({ kind: 'p', text: line });
  }
  return out;
}

export function renderLetterPdf(input: LetterInput, opts: RenderOpts = {}): Buffer {
  const theme = themeOf(opts);
  const contact = input.contact;
  const pdf = new PdfDocument({
    size: theme.page,
    title: `Cover letter \u2014 ${input.role} at ${input.company}`,
    author: contact.name || 'Sift',
    subject: `Application for ${input.role}`,
  });
  const margins = { ...theme.margins, top: theme.margins.top + 8, bottom: theme.margins.bottom + 6 };
  const flow = new FlowWriter(pdf, margins);

  flow.line(contact.name || 'Your name', { font: theme.bold, size: theme.size.name * 0.82, color: theme.color.ink, tracking: theme.nameTracking, leading: 1.2 });
  if (contact.title) flow.line(contact.title, { font: theme.body, size: theme.size.title, color: theme.color.muted, leading: 1.45 });
  if (contact.details.length) {
    flow.paragraph(contact.details.join('  \u00b7  '), { font: theme.body, size: theme.size.meta, color: theme.color.muted, leading: 1.4 });
  }
  flow.rule({ color: theme.color.rule, thickness: 0.6, gapBefore: 6, gapAfter: 2 });
  flow.gap(10);

  const date = input.date || new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  flow.line(date, { font: theme.body, size: theme.size.body, color: theme.color.muted, leading: 1.5 });
  flow.gap(6);
  flow.line(input.company || '', { font: theme.bold, size: theme.size.body, color: theme.color.ink, leading: 1.35 });
  if (input.recipient) flow.line(input.recipient, { font: theme.body, size: theme.size.body, color: theme.color.muted, leading: 1.35 });
  flow.gap(8);
  flow.line(`Re: ${input.role}`, { font: theme.bold, size: theme.size.body, color: theme.color.ink, leading: 1.4 });
  flow.gap(4);

  for (const part of letterBodyParagraphs(input.body)) {
    if (part.kind === 'li') {
      flow.bullets([part.text], { font: theme.body, size: theme.size.body, color: theme.color.ink, indent: 24, leading: theme.leading });
    } else {
      flow.paragraph(part.text, { font: theme.body, size: theme.size.body, color: theme.color.ink, leading: theme.leading });
      flow.gap(5);
    }
  }

  flow.gap(10);
  flow.line('Sincerely,', { font: theme.body, size: theme.size.body, color: theme.color.ink, leading: 1.5 });
  flow.gap(12);
  flow.line(contact.name || '', { font: theme.bold, size: theme.size.body, color: theme.color.ink, leading: 1.4 });
  pdf.setFooter((page, total) => (total > 1 ? `${contact.name || 'Cover letter'} \u00b7 ${page} / ${total}` : ''), {
    size: theme.size.meta,
    color: theme.color.muted,
    font: theme.body,
  });
  return pdf.toBuffer();
}

// ─── HTML preview ───────────────────────────────────────────────────────────

const escapeHtml = (text: string) =>
  String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string));

function htmlSections(doc: ResumeDoc): string {
  const out: string[] = [];
  for (const section of doc.sections) {
    if (section.heading) out.push(`<h2>${escapeHtml(section.heading)}</h2>`);
    for (const block of section.blocks) {
      if (block.kind === 'entry') {
        out.push(`<div class="entry"><div class="entry-head"><strong>${escapeHtml(block.entry.title || block.entry.org || 'Role')}</strong><span>${escapeHtml(block.entry.dates)}</span></div>`);
        const sub = [block.entry.org, block.entry.meta].filter(Boolean).filter((v) => v !== block.entry.title).join(' \u00b7 ');
        if (sub) out.push(`<div class="entry-sub">${escapeHtml(sub)}</div>`);
        if (block.entry.bullets.length) out.push(`<ul>${block.entry.bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`);
        out.push('</div>');
      } else if (block.kind === 'bullets') {
        out.push(`<ul>${block.items.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`);
      } else if (block.kind === 'paragraph') {
        out.push(`<p>${escapeHtml(block.text)}</p>`);
      } else {
        out.push(`<p${block.strong ? ' class="strong"' : ''}>${escapeHtml(block.text)}</p>`);
      }
    }
  }
  return out.join('\n');
}

export function renderResumeHtml(doc: ResumeDoc, opts: RenderOpts = {}): string {
  const theme = themeOf(opts);
  const details = doc.contact.details.filter(Boolean).join('  \u00b7  ');
  const summary = doc.summary?.text
    ? `<h2>${doc.summary.tailored ? 'Profile' : 'Summary'}</h2><p>${escapeHtml(doc.summary.text)}</p>`
    : '';
  const serif = theme.body.startsWith('Times');
  const family = serif
    ? "'Newsreader', 'Iowan Old Style', Palatino, Georgia, serif"
    : "'Inter var', Inter, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const border = theme.heading === 'accent' ? theme.color.accent : theme.color.rule;
  const mm = (pt: number) => (pt / 2.8346).toFixed(2);
  const bandCss = theme.band
    ? `background:${theme.band};color:${theme.bandInk};margin:-${mm(theme.margins.top)}mm -${mm(theme.margins.right)}mm 7mm;padding:${mm(theme.margins.top)}mm ${mm(theme.margins.right)}mm 8mm;`
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(doc.contact.name || 'Resume')}</title>
  <style>
  :root{--ink:${theme.color.ink};--muted:${theme.color.muted};--accent:${theme.color.accent};--rule:${border};--paper:#ffffff;--desk:#e8e8e8}
  *{box-sizing:border-box}
  body{margin:0;background:var(--desk);color:var(--ink);font-family:${family};overflow-x:hidden}
  .sheet{width:${theme.page === 'LETTER' ? '216mm' : '210mm'};min-height:297mm;margin:18px auto;background:var(--paper);padding:${mm(theme.margins.top)}mm ${mm(theme.margins.right)}mm ${mm(theme.margins.bottom)}mm;${theme.band ? '' : 'border:1px solid rgba(31,27,20,.14);'}box-shadow:0 12px 34px rgba(31,27,20,.16);font-size:${theme.size.body}pt;line-height:${theme.leading}}
  .band{${bandCss}}
  h1{font-size:${theme.size.name}pt;margin:0;letter-spacing:${theme.nameTracking}pt;font-weight:600;line-height:1.1}
  .role{color:${theme.band ? theme.bandMuted : 'var(--muted)'};font-size:${theme.size.title}pt;margin-top:3px;letter-spacing:.2pt}
  .detail{color:${theme.band ? theme.bandMuted : 'var(--muted)'};font-size:${theme.size.meta}pt;margin-top:5px;font-family:ui-monospace,'SF Mono',Menlo,monospace;letter-spacing:.1pt}
  .header-rule{border-bottom:1px solid ${theme.heading === 'accent' ? 'var(--accent)' : 'var(--rule)'};margin:7px 0 0}
  h2{font-size:${theme.size.heading}pt;letter-spacing:1.5pt;text-transform:uppercase;color:var(--accent);margin:${theme.gap.section}pt 0 5px;padding-bottom:3px;border-bottom:1px solid var(--rule);font-weight:600}
  p{margin:0 0 4px}ul{margin:3px 0 0;padding-left:15px}li{margin:0 0 2.5px;padding-left:2px}
  li::marker{color:var(--accent);font-size:.9em}
  .entry{margin-bottom:${theme.gap.entry + 3}px;break-inside:avoid}
  .entry-head{display:flex;justify-content:space-between;align-items:baseline;gap:14px}
  .entry-head strong{font-size:${theme.size.role}pt;font-weight:600;letter-spacing:.1pt}
  .entry-head span{color:var(--muted);font-size:${theme.size.meta}pt;white-space:nowrap;font-family:ui-monospace,'SF Mono',Menlo,monospace}
  .entry-sub{color:var(--muted);font-style:italic;font-size:${theme.size.meta + .6}pt;margin:1px 0 2px}
  .strong{font-weight:600}
  .bar{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:12px;padding:9px;background:#111111;color:#ffffff;font:12px/1.4 'Inter var',Inter,sans-serif;letter-spacing:.02em}
  .bar .theme{color:#ffffff;opacity:.72}
  .bar button{font:inherit;padding:5px 13px;border:1px solid rgba(255,255,255,.35);border-radius:7px;background:transparent;color:#ffffff;cursor:pointer}
  .bar button:hover{background:rgba(244,239,226,.1)}
  @media screen and (max-width:520px){.bar{gap:6px;padding:7px}.bar .theme{display:none}.bar button{padding:4px 10px;font-size:11px}}
  @media print{body{background:#fff}.bar{display:none}.sheet{margin:0;box-shadow:none;border:0;width:auto;min-height:0;zoom:1!important;padding:${mm(theme.margins.top)}mm ${mm(theme.margins.right)}mm ${mm(theme.margins.bottom)}mm}.band{margin:-${mm(theme.margins.top)}mm -${mm(theme.margins.right)}mm 7mm}}
  @page{size:${theme.page};margin:0}
  </style><script src="/preview.js" defer></script></head><body>
  <div class="bar"><span class="theme">${escapeHtml(theme.label)}</span><span>preview</span><button id="print" type="button">Print / Save PDF</button></div>
  <div class="sheet">
  ${theme.band ? '<div class="band">' : ''}
  <h1>${escapeHtml(doc.contact.name)}</h1>
  ${doc.contact.title ? `<div class="role">${escapeHtml(doc.contact.title)}</div>` : ''}
  ${details ? `<div class="detail">${escapeHtml(details)}</div>` : ''}
  ${theme.band ? '</div>' : '<div class="header-rule"></div>'}
  ${summary}
  ${htmlSections(doc)}
  </div></body></html>`;
}
