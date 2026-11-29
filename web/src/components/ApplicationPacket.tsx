import { dfmt, getLocale, nfmt, serverText, tr } from "../i18n.ts";import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, stateLabel } from '../api.ts';
import { Icon, useToast } from '../ui.tsx';

type Document = {id: number;kind: 'tailored_cv' | 'cover_letter' | 'application_answers' | 'application_email';version: number;content: string;status: 'draft' | 'reviewed' | 'used';created_at: string;};

type Theme = {id: string;label: string;blurb: string;};
type AtsCheck = {id: string;label: string;status: 'pass' | 'fail';weight: number;detail: string;};
type AtsReport = {
  score: number;
  verdict: 'ready' | 'review' | 'fix';
  checks: AtsCheck[];
  pages: number;
  chars: number;
  keywords: {found: string[];missing: string[];};
};
type EmailDraft = {subject: string;greeting: string;body: string;attachments: string[];notes: string[];words: number;};
type InterviewKit = {
  questions: Array<{id: string;kind: string;question: string;why: string;evidence?: {line: number;quote: string;};}>;
  stories: Array<{title: string;line: number;quote: string;prompts: Record<'situation' | 'task' | 'action' | 'result', string>;}>;
  gaps: string[];
  askThem: string[];
  plan: Array<{day: number;title: string;detail: string;}>;
  logistics: string[];
};
type OutreachDraft = {
  contacts: Array<{kind: 'email' | 'linkedin' | 'name';value: string;context: string;}>;
  linkedinNote: string;
  email: {subject: string;body: string;};
  warnings: string[];
};
type Negotiation = {
  offer: {min: number | null;max: number | null;mid: number | null;currency: string | null;};
  market: Array<{currency: string;n: number;median: number;}>;
  ask: {amount: number | null;currency: string | null;reasoning: string;};
  walkAway: {amount: number | null;currency: string | null;why: string;};
  script: string[];
  clauses: Array<{item: string;why: string;ask: string;}>;
  questions: string[];
  notes: string[];
};
const VERDICT_LABEL: Record<AtsReport['verdict'], string> = { ready: 'Ready to send', review: 'Worth a look', fix: 'Fix before sending' };
type Activity = {id: number;type: string;occurred_at: string;payload: string;};
const KINDS = [
{ id: 'tailored_cv', label: 'Tailored CV', number: '01', blurb: 'The same career, reordered around this posting. Every claim traces back to a line in your CV.' },
{ id: 'cover_letter', label: 'Cover letter', number: '02', blurb: 'Four short paragraphs, written to be read by a person. Edit it here before exporting.' }] as
const;
const dateLocal = (value: string) => dfmt(new Date(value), { dateStyle: 'medium', timeStyle: 'short' });
const fmtMoney = (amount: number | null, currency: string | null) => amount == null ? '…' : `${currency || ''} ${nfmt(amount)}`.trim();
const parseContent = (doc: Document): any => {try {return JSON.parse(doc.content);} catch {return { text: doc.content };}};

export function ApplicationPacket({ jobId, applyUrl, ai = false }: {jobId: number;applyUrl: string;ai?: boolean;}) {
  const toast = useToast();
  const [documents, setDocuments] = useState<Document[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [memory, setMemory] = useState<Array<{key: string;answer: string;}>>([]);
  const [busy, setBusy] = useState('');
  const letterRef = useRef<HTMLTextAreaElement>(null);
  const emailRef = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState('');
  const [interview, setInterview] = useState('');
  const [reminder, setReminder] = useState('');
  const [replyDate, setReplyDate] = useState('');
  const [outcome, setOutcome] = useState('');
  const [appliedOpen, setAppliedOpen] = useState(false);
  const [appliedDate, setAppliedDate] = useState(new Date().toISOString().slice(0, 16));
  const [selected, setSelected] = useState<number[]>([]);
  const [selectedVersions, setSelectedVersions] = useState<Record<string, number>>({});
  const [answerKey, setAnswerKey] = useState('');
  const [answer, setAnswer] = useState('');
  const [letterEdit, setLetterEdit] = useState<{id: number;text: string;} | null>(null);
  const [themes, setThemes] = useState<Theme[]>([]);
  const [theme, setTheme] = useState('paper');
  const [ats, setAts] = useState<AtsReport | null>(null);
  const [atsBusy, setAtsBusy] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [email, setEmail] = useState<EmailDraft | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [kit, setKit] = useState<InterviewKit | null>(null);
  const [outreach, setOutreach] = useState<OutreachDraft | null>(null);
  const [negotiation, setNegotiation] = useState<Negotiation | null>(null);

  const load = useCallback(async () => {
    const [docs, timeline, answers] = await Promise.all([
    api<{documents: Document[];}>(`/api/jobs/${jobId}/application-documents`),
    api<{activity: Activity[];}>(`/api/jobs/${jobId}/application-activity`),
    api<{memory: Array<{key: string;answer: string;}>;}>(`/api/jobs/${jobId}/application-answers`)]
    );
    setDocuments(docs.documents);
    setActivity(timeline.activity);
    setMemory(answers.memory);
  }, [jobId]);

  useEffect(() => {load().catch((e) => toast.push(e.message));}, [load]);
  useEffect(() => {
    api<{themes: Theme[];default: string;}>('/api/documents/themes').
    then((result) => {setThemes(result.themes);setTheme(result.default || 'paper');}).
    catch(() => undefined);
  }, []);

  useEffect(() => {
    if (email) return;
    const saved = [...documents].
    filter((doc) => doc.kind === 'application_email').
    sort((a, b) => b.version - a.version)[0];
    if (saved) setEmail(parseContent(saved));
  }, [documents, email]);

  useEffect(() => {
    for (const el of [letterRef.current, emailRef.current]) {
      if (!el) continue;
      el.style.height = 'auto';
      el.style.height = Math.min(1800, Math.max(420, el.scrollHeight + 4)) + 'px';
    }
  }, [letterEdit, email, documents]);

  const themeQuery = useCallback(
    (doc?: Document) => {
      const params = new URLSearchParams({ theme });
      if (doc) params.set('version', String(doc.version));
      return params.toString();
    },
    [theme]
  );
  const pdfHref = (kind: 'tailored_cv' | 'cover_letter', doc?: Document) =>
  `/api/jobs/${jobId}/documents/${kind}/pdf?${themeQuery(doc)}&download=1`;
  const previewHref = (doc?: Document) => `/api/jobs/${jobId}/documents/tailored_cv/preview?${themeQuery(doc)}`;
  const checkAts = async (doc?: Document) => {
    setAtsBusy(true);
    try {
      const result = await api<{report: AtsReport;}>(`/api/jobs/${jobId}/documents/tailored_cv/ats?${themeQuery(doc)}`);
      setAts(result.report);
    } catch (e: any) {toast.push(e.message);} finally
    {setAtsBusy(false);}
  };
  const copy = (value: string, label: string) =>
  navigator.clipboard.writeText(value).then(() => toast.push(tr('{label} copied', { label }))).catch(() => toast.push(tr('Copy failed — select the text instead')));
  const loadEmail = async (force = false) => {
    if (email && !force || emailBusy) return;
    setEmailBusy(true);
    try {
      const result = await api<{email: EmailDraft;ai?: boolean;warning?: string;}>(`/api/jobs/${jobId}/email`);
      setEmail(result.email);
      if (result.warning) toast.push(result.warning);
    } catch (e: any) {toast.push(e.message);} finally
    {setEmailBusy(false);}
  };
  const saveEmail = async () => {
    if (!email) return;
    setBusy('email');
    try {
      await api(`/api/jobs/${jobId}/application-documents/application_email`, {
        method: 'PUT',
        body: { content: JSON.stringify({ ...email, createdAt: new Date().toISOString() }) }
      });
      toast.push(tr('Email saved as a packet document'));
      await load();
    } catch (e: any) {toast.push(e.message);} finally
    {setBusy('');}
  };

  const versionsByKind = useMemo(() => Object.fromEntries(KINDS.map(({ id }) => [id, [...documents].filter((d) => d.kind === id).sort((a, b) => b.version - a.version)])), [documents]);
  const newest = useMemo(() => Object.fromEntries(KINDS.map(({ id }) => {const versions = versionsByKind[id] || [];return [id, versions.find((d) => d.version === selectedVersions[id]) || versions[0]];})), [versionsByKind, selectedVersions]);
  const answerVersions = [...documents].filter((d) => d.kind === 'application_answers').sort((a, b) => b.version - a.version);
  const emailDocs = documents.filter((d) => d.kind === 'application_email').sort((a, b) => b.version - a.version);
  const savedAnswerDoc = answerVersions.find((d) => d.version === selectedVersions.application_answers) || answerVersions[0];
  const savedAnswers = savedAnswerDoc ? (parseContent(savedAnswerDoc).answers || []) as Array<{question: string;answer: string;}> : [];
  const addActivity = async (type: string, payload: unknown, occurredAt = new Date().toISOString()) => {
    await api(`/api/jobs/${jobId}/application-activity`, { method: 'POST', body: { type, occurredAt, payload } });
    await load();
  };
  const generate = async (kind: string) => {
    setBusy(`draft-${kind}`);
    try {
      const result = await api<{document: Document;warning?: string | null;}>(`/api/jobs/${jobId}/application-documents/${kind}/draft`, { method: 'POST', body: {} });
      toast.push(tr('{kind} saved as version {version}', { kind: kind === 'tailored_cv' ? tr('CV') : kind === 'application_email' ? tr('Email') : tr('Letter'), version: result.document.version }));
      if (result.warning) toast.push(result.warning);
      if (kind === 'cover_letter') setLetterEdit({ id: result.document.id, text: parseContent(result.document).text || '' });
      if (kind === 'application_email') setEmail(parseContent(result.document));
      await load();
    } catch (e: any) {toast.push(e.message);} finally
    {setBusy('');}
  };

  /** One action: CV snapshot, letter and email written from the same CV facts. */
  const preparePacket = async () => {
    setBusy('packet');
    try {
      // Three model drafts can run in parallel on the server; a slow provider
      // should never punish the click with a timeout, so this one waits.
      const result = await api<{documents: Document[];ai: boolean;warnings: string[];provider: string | null;}>(
        `/api/jobs/${jobId}/application-packet`,
        { method: 'POST', body: {}, timeoutMs: 120_000 }
      );
      const letter = result.documents.find((doc) => doc.kind === 'cover_letter');
      const emailDoc = result.documents.find((doc) => doc.kind === 'application_email');
      if (letter) setLetterEdit({ id: letter.id, text: parseContent(letter).text || '' });
      if (emailDoc) setEmail(parseContent(emailDoc));
      await load();
      if (result.ai) toast.push(result.provider ? tr('Packet prepared with {provider} — review before sending', { provider: result.provider }) : tr('Packet prepared — review before sending'));else
      if (result.warnings?.length) toast.push(tr('Packet prepared, but the model failed. Local drafts were used where needed — review before sending.'));else
      toast.push(tr('Packet prepared from your CV with rules only. Connect a model in Settings for written drafts.'));
      result.warnings?.slice(0, 1).forEach((warning) => toast.push(warning));
    } catch (e: any) {toast.push(e.message);} finally
    {setBusy('');}
  };
  const review = async (doc: Document) => {
    setBusy(`review-${doc.id}`);
    try {
      await api(`/api/jobs/${jobId}/application-documents/${doc.kind}/${doc.version}/review`, { method: 'POST', body: {} });
      toast.push(tr('{kind} v{version} reviewed', { kind: doc.kind === 'tailored_cv' ? tr('CV') : tr('Letter'), version: doc.version }));
      await load();
    } catch (e: any) {toast.push(e.message);} finally
    {setBusy('');}
  };
  const markApplied = async () => {
    const appliedAt = new Date(appliedDate);
    if (!Number.isFinite(appliedAt.getTime())) {toast.push(tr('Choose a valid submission date'));return;}
    if (appliedAt.getTime() > Date.now()) {toast.push(tr('Submission date cannot be in the future'));return;}
    setBusy('applied');
    try {
      await api(`/api/jobs/${jobId}/application-activity`, { method: 'POST', body: { type: 'applied', occurredAt: new Date(appliedDate).toISOString(), payload: { documentVersionIds: selected } } });
      setAppliedOpen(false);
      toast.push(tr('Application recorded'));
      await load();
    } catch (e: any) {toast.push(e.message);} finally
    {setBusy('');}
  };
  const saveMemory = async () => {
    const key = answerKey.trim();
    const text = answer.trim();
    if (!key || !text) return;
    setBusy('answer');
    try {
      const next = [...memory.filter((m) => m.key !== key), { key, answer: text }];
      await api(`/api/answers/${encodeURIComponent(key)}`, { method: 'PUT', body: { answer: text } });
      await api(`/api/jobs/${jobId}/application-answers`, { method: 'PUT', body: { answers: next.map((item) => ({ question: item.key, answer: item.answer })) } });
      setSelectedVersions((versions) => ({ ...versions, application_answers: 0 }));
      setMemory(next);
      setAnswerKey('');setAnswer('');
      toast.push(tr('Answer saved to memory and this packet'));
      await load();
    } catch (e: any) {toast.push(e.message);} finally
    {setBusy('');}
  };

  return (
    <section className="application-workspace" aria-labelledby="packet-heading">
      <header className="packet-hero">
        <div className="packet-hero-copy">
          <div className="eyebrow">{tr("Application desk")}</div>
          <h2 id="packet-heading" className="packet-heading">{tr("One packet. The same facts everywhere.")}</h2>
          <p className="packet-lede"> {tr("A CV shaped to this posting, a cover letter you can actually read and edit, and the email that carries both. Written from your saved CV — never invented. Change the CV in Profile, then prepare the packet again so all three match.")} 

          </p>
          <div className="packet-status-strip" role="group" aria-label={tr("Packet status")}>
            {KINDS.map(({ id, label }) => {
              const doc = newest[id] as Document | undefined;
              return <span key={id} className={'packet-status ' + (doc ? 'is-ready' : '')}>
                <span className="status-dot" /> {tr(label)}{getLocale() === 'fr' ? ' : ' : ': '}{doc ? 'v' + doc.version + ' ' + tr(doc.status) : tr("not drafted")}
              </span>;
            })}
            <span className={'packet-status ' + (email ? 'is-ready' : '')}>
              <span className="status-dot" /> {tr("Email:")} {email ? tr('{n} words', { n: nfmt(email.words) }) : tr("not drafted")}
            </span>
          </div>
        </div>
        <div className="packet-hero-actions">
          <button className="btn btn-primary btn-lg" onClick={preparePacket} disabled={!!busy}>
            <Icon name={ai ? tr("sparkles") : tr("paperclip")} size={15} /> {busy === 'packet' ? tr("Writing the packet…") : ai ? tr("Prepare packet with AI") : tr("Prepare packet")}
          </button>
          <a className="btn btn-lg" href={applyUrl} target="_blank" rel="noreferrer noopener"> {tr("Employer page")} 
            <Icon name="external" size={14} />
          </a>
          <span className="tiny faint">{ai ? tr("Uses the model connections in Settings, in order.") : tr("No model connected, so all three are drafted locally from your CV. Add a key in Settings for written drafts.")}</span>
        </div>
      </header>

      <div className="packet-grid">
        {KINDS.map(({ id: kind, label, blurb, number }) => {
          const doc = newest[kind] as Document | undefined;
          const parsed = doc ? parseContent(doc) : null;
          const text = kind === 'tailored_cv' ? parsed?.summary || '' : parsed?.text || '';
          const versions = versionsByKind[kind] || [];
          return (
            <article className="document-panel" key={kind}>
              <div className="document-head">
                <span className="document-number mono">{number}</span>
                <div className="document-title">
                  <h3>{tr(label)}</h3>
                  <p>{tr(blurb)}</p>
                </div>
                <span className={'tag ' + (doc ? 'tag-forest' : 'tag-line')}>{doc ? 'v' + doc.version + ' · ' + tr(doc.status) : tr("empty")}</span>
              </div>

              <div className="document-toolbar">
                {versions.length > 1 &&
                <label className="compact-select">
                    <span>{tr("Version")}</span>
                    <select className="select" aria-label={tr('{document} version', { document: tr(label) })} value={doc?.version || ''} onChange={(e) => setSelectedVersions((v) => ({ ...v, [kind]: Number(e.target.value) }))}>
                      {versions.map((version) => <option key={version.id} value={version.version}>{tr("v")}{version.version} · {tr(version.status)}</option>)}
                    </select>
                  </label>
                }
                <button className="btn" onClick={() => generate(kind)} disabled={!!busy}>
                  <Icon name="sparkles" size={13} /> {busy === 'draft-' + kind ? tr("Writing…") : doc ? tr("Draft a new version") : tr("Draft with AI")}
                </button>
                {kind === 'cover_letter' && doc &&
                <a className="btn" href={pdfHref('cover_letter', doc)}>{tr("PDF")} <Icon name="download" size={13} /></a>
                }
              </div>

              {!doc &&
              <div className="document-blank">
                  <p>{tr("No")} {label.toLowerCase()} {tr("yet.")}</p>
                  <span>{tr("Prepare the packet, or draft this piece on its own.")}</span>
                </div>
              }

              {doc && kind === 'tailored_cv' &&
              <div className="document-body">
                  <div className="cv-summary">
                    <span className="mini-label">{tr("Tailored profile")}</span>
                    <p className="packet-summary">{text || tr("No summary in this version.")}</p>
                    <div className="cv-meta tiny faint">
                      {nfmt(parsed.evidence?.length || 0)} {tr("source excerpts ·")} {nfmt(parsed.requirementsNotEvidenced?.length || 0)} {tr("requirements not evidenced")} 
                  </div>
                  </div>
                  <div className="pdf-bar">
                    <label className="compact-select">
                      <span>{tr("Theme")}</span>
                      <select className="select" value={theme} onChange={(e) => setTheme(e.target.value)} aria-label={tr("CV theme")}>
                        {themes.map((item) => <option key={item.id} value={item.id}>{tr(item.label)}</option>)}
                      </select>
                    </label>
                    <a className="btn btn-primary" href={pdfHref('tailored_cv', doc)}>{tr("Download PDF")} <Icon name="download" size={13} /></a>
                    <button className="btn" onClick={() => setPreviewOpen((open) => !open)} aria-expanded={previewOpen}>{previewOpen ? tr("Hide preview") : tr("Preview")}</button>
                    <button className="btn" onClick={() => checkAts(doc)} disabled={atsBusy}>{atsBusy ? tr("Checking…") : tr("ATS check")}</button>
                  </div>
                  <p className="tiny faint pdf-blurb">{tr(themes.find((item) => item.id === theme)?.blurb || '')}</p>
                  {previewOpen && <iframe className="cv-preview-frame" src={previewHref(doc)} title={tr("CV preview")} />}
                  {ats &&
                <div className={'ats-panel ats-' + ats.verdict}>
                      <div className="ats-head">
                        <span className="ats-score mono">{nfmt(ats.score)}</span>
                        <div><strong>{tr(VERDICT_LABEL[ats.verdict])}</strong><div className="tiny faint">{tr('{n} pages · {chars} characters of selectable text', { n: nfmt(ats.pages), chars: nfmt(ats.chars) })}</div></div>
                      </div>
                      <ul className="ats-checks">
                        {ats.checks.map((check) => <li key={check.id} className={check.status === 'pass' ? tr("ok") : tr("fix")}>
                          <span aria-hidden>{check.status === 'pass' ? '✓' : '!'}</span>
                          <div><strong>{tr(check.label)}</strong><small>{serverText(check.detail)}</small></div>
                        </li>)}
                      </ul>
                      {ats.keywords.missing.length > 0 && <p className="tiny faint">{tr("Posting terms not in the PDF:")} {ats.keywords.missing.join(' · ')}</p>}
                    </div>
                }
                  <details className="evidence-drawer">
                    <summary>{tr("Inspect the evidence behind this CV")} <span className="mono">{parsed.evidence?.length || 0}</span></summary>
                    {(parsed.evidence || []).map((item: {line: number;quote: string;}) => <blockquote key={item.line + '-' + item.quote}><span>{tr("Line")} {item.line}</span>{item.quote}</blockquote>)}
                    {(parsed.requirementsNotEvidenced || []).length > 0 && <p className="tiny faint">{tr("Not evidenced:")} {parsed.requirementsNotEvidenced.join(' · ')}</p>}
                  </details>
                </div>
              }

              {doc && kind === 'cover_letter' &&
              <div className="document-body">
                  <textarea
                  className="textarea letter-editor"
                  ref={letterRef}
                  aria-label={tr("Cover letter draft")}
                  rows={16}
                  value={letterEdit?.id === doc.id ? letterEdit.text : text}
                  onChange={(e) => setLetterEdit({ id: doc.id, text: e.target.value })}
                  readOnly={doc.status !== 'draft'}
                  placeholder={tr("The letter appears here…")} />
                
                  <div className="document-footer">
                    {doc.status === 'draft' && letterEdit?.id === doc.id && letterEdit.text !== text &&
                  <button className="btn btn-primary" onClick={async () => {
                    setBusy('letter');
                    try {
                      await api('/api/jobs/' + jobId + '/application-documents/cover_letter', {
                        method: 'PUT',
                        body: { content: JSON.stringify({ text: letterEdit.text, createdAt: new Date().toISOString(), source: 'user_edited' }) }
                      });
                      setLetterEdit(null);
                      await load();
                      toast.push(tr('Edited letter saved as a new version'));
                    } catch (e: any) {toast.push(e.message);} finally
                    {setBusy('');}
                  }} disabled={!!busy}>{busy === 'letter' ? tr("Saving…") : tr("Save new version")}</button>
                  }
                    <button className="btn" onClick={() => copy(letterEdit?.id === doc.id ? letterEdit.text : text, 'Letter')}>{tr("Copy letter")}</button>
                    {doc.status === 'draft' ?
                  <button className="btn" onClick={() => review(doc)} disabled={!!busy}>{busy === 'review-' + doc.id ? tr("Saving…") : tr("Mark reviewed")}</button> :
                  <span className="tag tag-forest">{tr("Reviewed snapshot")}</span>}
                    {doc.status !== 'draft' && <label className="checkline"><input type="checkbox" checked={selected.includes(doc.id)} onChange={(e) => setSelected((s) => e.target.checked ? [...s, doc.id] : s.filter((id) => id !== doc.id))} /> {tr("Attach when recording")}</label>}
                  </div>
                  <div className="tiny faint">{tr("History:")} {[...documents].filter((item) => item.kind === kind).sort((a, b) => b.version - a.version).map((item) => 'v' + item.version + ' ' + tr(item.status) + ' · ' + dateLocal(item.created_at)).join('  /  ')}</div>
                </div>
              }
            </article>);

        })}
      </div>

      <section className="email-sheet" aria-labelledby="email-heading">
        <div className="email-sheet-head">
          <div>
            <div className="eyebrow">{tr("The message that travels with it")}</div>
            <h3 id="email-heading">{tr("Application email")}</h3>
            <p>{tr("Editable, copy-ready, and never sent by Sift. Attach the two PDFs from the panels above.")}</p>
          </div>
          <div className="email-actions">
            {email && <button className="btn" onClick={saveEmail} disabled={!!busy}>{busy === 'email' ? tr("Saving…") : tr("Save to packet")}</button>}
            <button className="btn" onClick={() => generate('application_email')} disabled={!!busy}>{busy === 'draft-application_email' ? tr("Writing…") : email ? tr("Rewrite with AI") : tr("Draft email")}</button>
            {!email && <button className="btn btn-primary" onClick={() => loadEmail(true)} disabled={emailBusy}>{emailBusy ? tr("Writing…") : tr("Use local draft")}</button>}
          </div>
        </div>

        {email ?
        <div className="email-editor-grid">
            <label className="field">
              <span className="label">{tr("Subject")}</span>
              <input className="input" value={email.subject} onChange={(e) => setEmail({ ...email, subject: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">{tr("Greeting")}</span>
              <input className="input" value={email.greeting} onChange={(e) => setEmail({ ...email, greeting: e.target.value })} />
            </label>
            <label className="field email-body-field">
              <span className="label">{tr("Body")} <em className="saved-key">{email.words} {tr("words")}</em></span>
              <textarea className="textarea email-editor" ref={emailRef} rows={10} value={email.body} onChange={(e) => setEmail({ ...email, body: e.target.value })} />
            </label>
            <div className="email-foot">
              <div className="attachment-list">
                {email.attachments.map((item) => <span key={item} className="tag tag-line"><Icon name="paperclip" size={11} /> {tr(item)}</span>)}
              </div>
              <button className="btn" onClick={() => copy(email.subject + '\n\n' + email.greeting + '\n\n' + email.body, 'Email')}>{tr("Copy whole email")}</button>
            </div>
            {email.notes.length > 0 && <ul className="email-notes tiny">{email.notes.map((item) => <li key={item}>{serverText(item)}</li>)}</ul>}
            {emailDocs.length > 0 && <div className="tiny faint">{tr("Saved email versions:")} {emailDocs.map((doc) => 'v' + doc.version + ' · ' + dateLocal(doc.created_at)).join('  /  ')}</div>}
          </div> :

        <div className="email-empty">
            <p>{tr("No email yet.")}</p>
            <span>{tr("Prepare the packet to write one from the same CV and posting.")}</span>
          </div>
        }
      </section>

      <section className="answers-sheet">
        <div className="sheet-head">
          <div><div className="eyebrow">{tr("Reusable answers")}</div><h3>{tr("Answers worth keeping")}</h3></div>
          <span className="tiny faint">{tr("Saved to your account, reused across applications")}</span>
        </div>
        {memory.length > 0 && <div className="answer-memory-list">{memory.slice(0, 8).map((item) =>
          <button type="button" className="answer-memory" key={item.key} onClick={() => {setAnswerKey(item.key);setAnswer(item.answer);}}>
            <strong>{item.key}</strong><span>{item.answer}</span>
          </button>
          )}</div>}
        {savedAnswerDoc &&
        <div className="flex items-center gap-2 wrap mt-2">
            <span className="tiny faint">{tr("Packet answers · v")}{savedAnswerDoc.version} · {savedAnswerDoc.status}</span>
            {answerVersions.length > 1 && <select className="select" aria-label={tr("Answer packet version")} value={savedAnswerDoc.version} onChange={(e) => setSelectedVersions((v) => ({ ...v, application_answers: Number(e.target.value) }))}>{answerVersions.map((version) => <option key={version.id} value={version.version}>{tr("v")}{version.version} · {tr(version.status)}</option>)}</select>}
            {savedAnswerDoc.status === 'draft' ? <button className="btn btn-sm" onClick={async () => {
            setBusy('answer-review');
            try {
              await api('/api/jobs/' + jobId + '/application-documents/application_answers/' + savedAnswerDoc.version + '/review', { method: 'POST', body: {} });
              await load();
              toast.push(tr('Answer packet reviewed'));
            } catch (e: any) {toast.push(e.message);} finally
            {setBusy('');}
          }} disabled={!!busy}>{busy === 'answer-review' ? tr("Saving…") : tr("Mark reviewed")}</button> : <span className="tag tag-forest">{tr("Reviewed")}</span>}
          </div>
        }
        {savedAnswers.length > 0 && <div className="answer-memory-list">{savedAnswers.map((item, index) =>
          <button type="button" className="answer-memory" key={item.question + '-' + index} onClick={() => {setAnswerKey(item.question);setAnswer(item.answer);}}>
            <strong>{tr("Packet ·")} {item.question}</strong><span>{item.answer}</span>
          </button>
          )}</div>}
        <div className="answer-form">
          <input className="input" aria-label={tr("Question or prompt")} value={answerKey} onChange={(e) => setAnswerKey(e.target.value)} maxLength={80} placeholder={tr("Question / prompt")} />
          <textarea className="textarea" aria-label={tr("Your answer")} rows={4} value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={4000} placeholder={tr("Your answer — keep it in your own words")} />
          <button className="btn btn-primary" onClick={saveMemory} disabled={!!busy || !answerKey.trim() || !answer.trim()}>{busy === 'answer' ? tr("Saving…") : tr("Save answer")}</button>
        </div>
      </section>

      <div className="packet-tools">
        <details className="tool-panel" onToggle={(event) => {
          if (event.currentTarget.open && !kit) {
            api<{kit: InterviewKit;}>('/api/jobs/' + jobId + '/interview').then((result) => setKit(result.kit)).catch((e) => toast.push(e.message));
          }
        }}>
          <summary><span>{tr("Interview kit")}</span><span className="tiny faint">{tr("Questions the posting implies · stories from your own lines")}</span></summary>
          {!kit ? <p className="tiny faint">{tr("Loading…")}</p> : <div className="tool-body">
            {kit.gaps.length > 0 && <p className="tiny"><strong>{tr("Not evidenced in the CV:")}</strong> {serverText(kit.gaps.join(' · '))}{tr(". Prepare one honest sentence for each.")}</p>}
            <h4>{tr("Likely questions")}</h4>
            <ol className="interview-questions">{kit.questions.map((q) => <li key={q.id}>
              <span className={'tag tag-line q-' + q.kind}>{q.kind}</span>
              <div><p>{serverText(q.question)}</p><div className="tiny faint">{serverText(q.why)}</div>
                {q.evidence && <blockquote className="tiny">{tr("Line")} {q.evidence.line}: {q.evidence.quote}</blockquote>}
              </div>
            </li>)}</ol>
            <h4>{tr("Stories to rehearse")}</h4>
            {kit.stories.length === 0 && <p className="tiny faint">{tr("No quantified CV lines to build stories from yet.")}</p>}
            {kit.stories.map((story) => <details key={story.line} className="story">
              <summary>{story.title}</summary>
              <blockquote>{tr("Line")} {story.line}: {story.quote}</blockquote>
              <dl>
                <dt>{tr("Situation")}</dt><dd>{story.prompts.situation}</dd>
                <dt>{tr("Task")}</dt><dd>{story.prompts.task}</dd>
                <dt>{tr("Action")}</dt><dd>{story.prompts.action}</dd>
                <dt>{tr("Result")}</dt><dd>{story.prompts.result}</dd>
              </dl>
            </details>)}
            <h4>{tr("Ask them")}</h4>
            <ul className="tiny">{kit.askThem.map((item) => <li key={item}>{serverText(item)}</li>)}</ul>
            <h4>{tr("Three-day plan")}</h4>
            <ol className="tiny">{kit.plan.map((item) => <li key={item.day}><strong>{tr("Day")} {item.day}. {serverText(item.title)}.</strong> {serverText(item.detail)}</li>)}</ol>
            <h4>{tr("Logistics")}</h4>
            <ul className="tiny">{kit.logistics.map((item) => <li key={item}>{serverText(item)}</li>)}</ul>
          </div>}
        </details>

        <details className="tool-panel" onToggle={(event) => {
          if (event.currentTarget.open && !outreach) {
            api<{outreach: OutreachDraft;}>('/api/jobs/' + jobId + '/outreach').then((result) => setOutreach(result.outreach)).catch((e) => toast.push(e.message));
          }
        }}>
          <summary><span>{tr("Outreach")}</span><span className="tiny faint">{tr("Only contacts the posting actually names")}</span></summary>
          {!outreach ? <p className="tiny faint">{tr("Loading…")}</p> : <div className="tool-body">
            {outreach.contacts.length === 0 ? <p className="tiny faint">{tr("The posting names no contact. Use the application form, or find the recruiter yourself — nothing here invents an address.")}</p> : <ul className="contact-list">{outreach.contacts.map((contact) => <li key={contact.kind + contact.value}><span className="tag tag-line">{contact.kind}</span><strong>{contact.value}</strong><span className="tiny faint">{contact.context}</span></li>)}</ul>}
            <h4>{tr("LinkedIn note")} <span className="tiny faint">{outreach.linkedinNote.length}{tr("/300 characters")}</span></h4>
            <p className="outreach-note">{serverText(outreach.linkedinNote)}</p>
            <button className="btn" onClick={() => copy(outreach.linkedinNote, 'LinkedIn note')}>{tr("Copy note")}</button>
            <h4>{tr("Email")}</h4>
            <div className="tiny faint">{outreach.email.subject}</div>
            <pre className="email-body">{outreach.email.body}</pre>
            <button className="btn" onClick={() => copy(outreach.email.body, 'Email')}>{tr("Copy email")}</button>
            {outreach.warnings.length > 0 && <ul className="email-notes tiny">{outreach.warnings.map((item) => <li key={item}>{serverText(item)}</li>)}</ul>}
          </div>}
        </details>

        <details className="tool-panel" onToggle={(event) => {
          if (event.currentTarget.open && !negotiation) {
            api<{negotiation: Negotiation;}>('/api/jobs/' + jobId + '/negotiation').then((result) => setNegotiation(result.negotiation)).catch((e) => toast.push(e.message));
          }
        }}>
          <summary><span>{tr("Offer & negotiation")}</span><span className="tiny faint">{tr("Arithmetic from the posting, the index, and your floor")}</span></summary>
          {!negotiation ? <p className="tiny faint">{tr("Loading…")}</p> : <div className="tool-body">
            <div className="offer-grid">
              <div><span className="tiny faint">{tr("Posted range")}</span><strong>{fmtMoney(negotiation.offer.min, negotiation.offer.currency)} – {fmtMoney(negotiation.offer.max, negotiation.offer.currency)}</strong></div>
              <div><span className="tiny faint">{tr("Ask")}</span><strong>{fmtMoney(negotiation.ask.amount, negotiation.ask.currency)}</strong></div>
              <div><span className="tiny faint">{tr("Walk away below")}</span><strong>{fmtMoney(negotiation.walkAway.amount, negotiation.walkAway.currency)}</strong></div>
            </div>
            <p className="tiny">{serverText(negotiation.ask.reasoning)}</p>
            <p className="tiny faint">{serverText(negotiation.walkAway.why)}</p>
            <h4>{tr("Say it like this")}</h4>
            <ol className="tiny">{negotiation.script.map((line) => <li key={line}>{serverText(line)}</li>)}</ol>
            <h4>{tr("Clause checklist")}</h4>
            <table className="clause-table"><thead><tr><th>{tr("Item")}</th><th>{tr("Ask")}</th><th>{tr("Why")}</th></tr></thead><tbody>
              {negotiation.clauses.map((clause) => <tr key={clause.item}><td>{serverText(clause.item)}</td><td>{serverText(clause.ask)}</td><td className="tiny faint">{serverText(clause.why)}</td></tr>)}
            </tbody></table>
            <h4>{tr("Questions for them")}</h4>
            <ul className="tiny">{negotiation.questions.map((item) => <li key={item}>{serverText(item)}</li>)}</ul>
            <ul className="email-notes tiny">{negotiation.notes.map((item) => <li key={item}>{serverText(item)}</li>)}</ul>
          </div>}
        </details>
      </div>

      <section className="timeline-sheet" aria-labelledby="timeline-heading">
        <div className="sheet-head">
          <div><div className="eyebrow">{tr("Private to your account")}</div><h3 id="timeline-heading">{tr("Application timeline")}</h3></div>
          <button className="btn btn-primary" onClick={() => setAppliedOpen(true)}><Icon name="check" size={13} /> {tr("I applied")}</button>
        </div>

        {appliedOpen &&
        <div className="apply-confirm">
            <div><strong>{tr("Record an application you submitted")}</strong><p className="tiny faint">{tr("This only records your confirmation. It does not submit the form.")}</p></div>
            <label className="field"><span className="label">{tr("Submitted at")}</span><input className="input" type="datetime-local" value={appliedDate} onChange={(e) => setAppliedDate(e.target.value)} /></label>
            <div className="apply-confirm-actions">
              <button className="btn btn-primary" onClick={markApplied} disabled={!!busy}>{busy === 'applied' ? tr("Recording…") : tr("Confirm applied")}</button>
              <button className="btn" onClick={() => setAppliedOpen(false)}>{tr("Cancel")}</button>
            </div>
          </div>
        }

        <div className="timeline-form">
          <div className="timeline-cell">
            <label className="field"><span className="label">{tr("Recruiter reply")}</span><input className="input" type="datetime-local" value={replyDate} onChange={(e) => setReplyDate(e.target.value)} /></label>
            <button className="btn timeline-btn" onClick={() => addActivity('reply', {}, replyDate ? new Date(replyDate).toISOString() : new Date().toISOString()).then(() => {setReplyDate('');toast.push(tr('Reply recorded'));}).catch((e) => toast.push(e.message))}>{tr("Log reply")}</button>
          </div>
          <div className="timeline-cell">
            <label className="field"><span className="label">{tr("Interview date")}</span><input className="input" type="datetime-local" value={interview} onChange={(e) => setInterview(e.target.value)} /></label>
            <button className="btn timeline-btn" disabled={!interview} onClick={() => addActivity('interview', {}, new Date(interview).toISOString()).then(() => {setInterview('');toast.push(tr('Interview recorded'));}).catch((e) => toast.push(e.message))}>{tr("Add interview")}</button>
          </div>
          <div className="timeline-cell">
            <label className="field"><span className="label">{tr("Follow-up reminder")}</span><input className="input" type="datetime-local" value={reminder} onChange={(e) => setReminder(e.target.value)} /></label>
            <button className="btn timeline-btn" disabled={!reminder} onClick={() => addActivity('reminder', { label: 'Follow up' }, new Date(reminder).toISOString()).then(() => {setReminder('');toast.push(tr('Reminder added'));}).catch((e) => toast.push(e.message))}>{tr("Add reminder")}</button>
          </div>
        </div>

        <div className="timeline-note">
          <input className="input" aria-label={tr("Private timeline note")} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder={tr("Private timeline note")} />
          <button className="btn" disabled={!note.trim()} onClick={() => addActivity('note', { note }).then(() => {setNote('');toast.push(tr('Note added'));}).catch((e) => toast.push(e.message))}>{tr("Add note")}</button>
        </div>
        <div className="timeline-note">
          <select className="select" aria-label={tr("Application outcome")} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            <option value="">{tr("Record outcome…")}</option><option value="offer">{tr("Offer")}</option><option value="rejected">{tr("Rejected")}</option><option value="withdrawn">{tr("Withdrawn")}</option>
          </select>
          <button className="btn" disabled={!outcome} onClick={() => addActivity('outcome', { outcome }).then(() => {setOutcome('');toast.push(tr('Outcome recorded'));}).catch((e) => toast.push(e.message))}>{tr("Save outcome")}</button>
        </div>

        {activity.filter((item) => item.type !== 'reminder_done').length ?
        <ol className="timeline-list">
            {activity.filter((item) => item.type !== 'reminder_done').map((item) => {
            let payload: any = {};
            try {payload = JSON.parse(item.payload);} catch {}
            const done = activity.some((entry) => entry.type === 'reminder_done' && Number(JSON.parse(entry.payload || '{}').reminderId) === item.id);
            const label = item.type === 'note' ? payload.note : item.type === 'outcome' ? tr('Outcome: {value}', { value: stateLabel(payload.outcome) }) : item.type === 'reminder' ? payload.label || tr('Follow up reminder') : item.type === 'interview' ? tr('Interview') : item.type === 'reply' ? tr('Recruiter reply') : item.type === 'applied' ? tr('Application submitted') : item.type === 'state' ? (payload.from && payload.to ? tr('Status changed: {from} → {to}', { from: stateLabel(payload.from), to: stateLabel(payload.to) }) : tr('Status changed')) : item.type.replace(/_/g, ' ');
            return <li key={item.id}><time>{dateLocal(item.occurred_at)}</time><span>{label}</span>{item.type === 'reminder' && <button className="btn timeline-btn" disabled={done} onClick={() => api('/api/jobs/' + jobId + '/application-reminders/' + item.id + '/done', { method: 'POST', body: {} }).then(load).catch((e) => toast.push(e.message))}>{done ? tr("Done") : tr("Mark done")}</button>}</li>;
          })}
          </ol> :
        <p className="tiny faint">{tr("No activity recorded yet.")}</p>}
      </section>
    </section>);

}