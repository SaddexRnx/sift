import { count, nfmt, tr } from "../i18n.ts"; /**
 * CV import: a file, or the text itself.
 *
 * The file path exists because nobody keeps their CV as plain text, and the
 * paste path exists because some PDFs are scans. When a file cannot be read the
 * component says exactly which kind of unreadable it is, since "upload failed"
 * leaves the user with nowhere to go.
 */
import { useRef, useState } from 'react';
import { api } from '../api.ts';
import { Icon, useToast } from '../ui.tsx';

export type CvFactsSummary = {
  skills: number;
  years: number | null;
  seniority: string | null;
  titles: string[];
  languages: Array<{lang: string;level: string;}>;
  metrics: number;
};

export function CvImport({
  text,
  onText,
  onFacts




}: {text: string;onText: (text: string) => void;onFacts?: (facts: CvFactsSummary | null) => void;}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<{name: string;kind: string;pages?: number | null;facts?: CvFactsSummary;} | null>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = async (picked: File) => {
    if (picked.size > 8 * 1024 * 1024) {
      setError('That file is over 8 MB.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const data = await readBase64(picked);
      const res = await api<any>('/api/cv/parse', {
        method: 'POST',
        body: { name: picked.name, data }
      });
      onText(res.text);
      setFile({ name: res.name, kind: res.kind, pages: res.pages, facts: res.facts });
      onFacts?.(res.facts || null);
      toast.push(
        res.facts?.skills ?
        tr('Read {skills} skills{years} from {name}', { skills: nfmt(res.facts.skills), years: res.facts.years ? tr(', {n} years', { n: nfmt(res.facts.years) }) : '', name: picked.name }) :
        tr('Read {name}', { name: picked.name })
      );
    } catch (e: any) {
      setError(e?.message || tr('Could not read that file'));
      setFile(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cvimport">
      <div
        className={`dropzone ${dragging ? 'dragging' : ''} ${busy ? 'busy' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const picked = e.dataTransfer.files?.[0];
          if (picked) void upload(picked);
        }}
        onClick={() => fileRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click();
        }}
        aria-label={tr("Upload a CV file")}>
        
        <input
          ref={fileRef}
          type="file"
          accept=".pdf,.docx,.txt,.md,.rtf,application/pdf,text/plain"
          hidden
          onChange={(e) => {
            const picked = e.target.files?.[0];
            if (picked) void upload(picked);
            e.target.value = '';
          }} />
        
        <div className="dropzone-icon">
          <Icon name={busy ? tr("loader") : file ? tr("check") : tr("upload")} size={18} className={busy ? tr("spin") : ''} />
        </div>
        <div className="dropzone-copy">
          <div className="strong small">
            {busy ? tr("Reading…") : file ? file.name : tr("Upload your CV")}
          </div>
          <div className="tiny faint">
            {file ?
            [
            file.kind.toUpperCase(),
            file.pages ? count(file.pages, '{n} page', '{n} pages') : null,
            file.facts?.skills ? tr('{n} skills found', { n: nfmt(file.facts.skills) }) : null,
            file.facts?.years ? count(file.facts.years, '{n} year', '{n} years') : null].

            filter(Boolean).
            join(' · ') : tr("PDF, DOCX or TXT — or drop it here. It is parsed on your server and never uploaded anywhere else.")
            }
          </div>
        </div>
        <span className="btn btn-sm">{file ? tr("Replace") : tr("Choose file")}</span>
      </div>

      {error &&
      <div className="notice notice-warn mt-2">
          <Icon name="alert" size={14} />
          <div>
            <div className="strong small">{tr("Could not read that file")}</div>
            <div className="tiny">{error}</div>
          </div>
        </div>
      }

      {file?.facts &&
      <div className="cv-facts mt-2">
          <Fact label={tr("Skills found")} value={String(file.facts.skills)} />
          <Fact label={tr("Experience")} value={file.facts.years ? tr('{n} yrs', { n: nfmt(file.facts.years) }) : tr("no dates")} />
          <Fact label={tr("Seniority")} value={file.facts.seniority ? tr(file.facts.seniority) : '…'} />
          <Fact label={tr("Quantified lines")} value={nfmt(file.facts.metrics)} />
        </div>
      }

      <div className="field mt-3">
        <label className="label" htmlFor="cv-text"> {tr("CV text")} 
          {text.length > 40 && <span className="faint">· {nfmt(text.length)} {tr("characters")}</span>}
        </label>
        <textarea
          id="cv-text"
          className="input mono"
          rows={10}
          value={text}
          onChange={(e) => onText(e.target.value)}
          placeholder={tr("Paste it here if you would rather not upload. Plain text is enough — this is the only source Sift may quote from.")} />
        
        <div className="hint"> {tr("Every score and every sentence in a letter traces back to a line here. Nothing is inferred beyond what this text says.")} 

        </div>
      </div>
    </div>);

}

function Fact({ label, value }: {label: string;value: string;}) {
  return (
    <div className="cv-fact">
      <span className="cv-fact-label">{label}</span>
      <span className="cv-fact-value mono">{value}</span>
    </div>);

}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(tr('Could not read that file from disk')));
    reader.readAsDataURL(file);
  });
}