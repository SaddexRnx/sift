import { countryName, nfmt, tr } from "../i18n.ts";import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useApi, type Profile } from '../api.ts';
import { Chips, Icon, useToast } from '../ui.tsx';
import { Picker } from '../components/Picker.tsx';
import { CvImport } from '../components/CvImport.tsx';

// CEFR and plain words both. A CV says "C1"; a level select that only offers
// "basic/fluent" silently rewrites it to the first option on save.
const LEVELS = ['basic', 'intermediate', 'advanced', 'fluent', 'native', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export default function ProfilePage({ me, onSaved }: {me: any;onSaved: () => void;}) {
  const toast = useToast();
  const catalog = useApi<any>('/api/catalog');
  const p: Profile = me.profile || {};

  // One group per region. Passing one option per country repeated the region
  // label above every row.
  const countryGroups = useMemo(() => {
    const by = new Map<string, string[]>();
    const regions: Record<string, string> = { eu: 'Europe', na: 'North America', latam: 'Latin America', mena: 'Middle East & North Africa', emea: 'Europe, Middle East & Africa', apac: 'Asia & Pacific' };
    for (const c of (catalog.data?.countries || []) as Array<{code: string;name: string;region: string;}>) {
      const key = regions[String(c.region || '').toLowerCase()] || 'Other';
      by.set(key, [...(by.get(key) || []), countryName(c.code, c.name)]);
    }
    return [...by.entries()].map(([group, items]) => ({ group: tr(group), items }));
  }, [catalog.data]);

  const [form, setForm] = useState<Profile>({
    headline: p.headline || '', location: p.location || '', countries: p.countries || [], remote_ok: p.remote_ok ?? true,
    languages: p.languages?.length ? p.languages : [{ lang: 'English', level: 'fluent' }],
    needs_sponsorship: p.needs_sponsorship ?? false, years: p.years || 0, seniority: p.seniority || 'mid',
    titles: p.titles || [], skills: p.skills || [], exclude: p.exclude || [], min_salary: p.min_salary ?? null,
    currency: p.currency || 'EUR', cv_text: p.cv_text || ''
  });
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  const set = (k: keyof Profile, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {toast.push(tr('This browser cannot read a location. Type it instead.'));return;}
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        try {
          const result = await api<{place: {city: string;region: string;country: string;countryCode: string;label: string;};}>(
            `/api/geo/reverse?lat=${coords.latitude.toFixed(5)}&lon=${coords.longitude.toFixed(5)}`
          );
          const place = result.place;
          const label = [place.city || place.region, place.country].filter(Boolean).join(', ');
          if (label) set('location', label);
          toast.push(label ? tr('Based in {place} — save to keep it', { place: label }) : tr('Location found'));
        } catch (e: any) {
          toast.push(e.message || tr('Could not resolve that location. Type it instead.'));
        } finally {
          setLocating(false);
        }
      },
      () => {setLocating(false);toast.push(tr('Location permission declined. Type it instead.'));},
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 }
    );
  };

  const save = async () => {
    setBusy(true);
    try {
      const res = await api<any>('/api/profile', { method: 'PUT', body: form });
      toast.push(tr('Saved — {n} postings re-ranked', { n: nfmt(res.ranked || 0) }));
      onSaved();
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="content narrow">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Profile")}</h1>
          <p className="page-sub">{tr("Sift writes only from this. Nothing here leaves your server unless you add a model key, and even then it is one posting at a time.")}</p>
        </div>
        <button className="btn btn-primary" onClick={save} disabled={busy}>
          {busy ? tr("Saving…") : tr("Save and re-rank")} <Icon name="check" size={14} />
        </button>
      </div>

      <div className={'profile-context ' + (me.llm ? 'is-live' : '')}>
        <span className="context-mark"><Icon name={me.llm ? tr("sparkles") : tr("target")} size={16} /></span>
        <div>
          <strong>{me.llm ? tr('Documents are written by {model}', { model: me.llmProvider || tr('your model') }) : tr("Rules-only drafts are on")}</strong>
          <span>{me.llm ? tr("Every letter, email and second opinion reads the CV below. Re-ranked on save.") : tr("Connect any OpenAI-compatible key to draft letters and emails from this CV. Nothing is generated until you press.")}</span>
        </div>
        <Link className="btn btn-sm" to="/settings#ai">{me.llm ? tr("Model settings") : tr("Connect a model")} <Icon name="arrow-right" size={12} /></Link>
      </div>

      <div className="card card-pad mb-4">
        <div className="section-mark"><span className="mono">01</span><div><div className="eyebrow">{tr("Identity")}</div><h2 className="section-title">{tr("Who the CV says you are")}</h2></div></div>
        <div className="grid grid-2">
          <div className="field">
            <label className="label" htmlFor="headline">{tr("Headline")}</label>
            <input id="headline" className="input" value={form.headline} onChange={(e) => set('headline', e.target.value)} placeholder={tr("Backend engineer, distributed systems")} />
          </div>
          <div className="field">
            <label className="label" htmlFor="loc">{tr("Based in")}</label>
            <div className="location-input">
              <input id="loc" className="input" value={form.location} onChange={(e) => set('location', e.target.value)} placeholder={tr("Berlin, Germany")} />
              <button type="button" className="btn btn-sm" onClick={useCurrentLocation} disabled={locating} title={tr("Use my current location")}>
                <Icon name="pin" size={13} /> {locating ? tr("Finding…") : tr("Near me")}
              </button>
            </div>
            <span className="hint">{tr("Where you actually are. Target countries below are separate.")}</span>
          </div>
        </div>
      </div>

      <div className="card card-pad mb-4">
        <div className="section-mark"><span className="mono">02</span><div><div className="eyebrow">{tr("What you want")}</div><h2 className="section-title">{tr("The shape of the next role")}</h2></div></div>
        <div className="field">
          <label className="label" htmlFor="titles">{tr("Target titles")}</label>
          <Picker id="titles" value={form.titles} onChange={(v) => set('titles', v)} options={catalog.data?.titles || []} placeholder={tr("Search titles, or type your own")} max={8} />
          <span className="hint">{tr("Matched against posting titles. Add variants — the same role has five names.")}</span>
        </div>
        <div className="field">
          <label className="label" htmlFor="skills">{tr("Skills")}</label>
          <Picker id="skills" value={form.skills} onChange={(v) => set('skills', v)} options={catalog.data?.skills || []} placeholder={tr("Search skills, or type your own")} max={40} />
          <span className="hint">{tr("Each one found in a posting body adds to the fit score.")}</span>
        </div>
        <div className="grid grid-3">
          <div className="field">
            <label className="label" htmlFor="years">{tr("Years of experience")}</label>
            <input id="years" className="input mono" type="number" min={0} max={50} value={form.years} onChange={(e) => set('years', Number(e.target.value))} />
          </div>
          <div className="field">
            <label className="label" htmlFor="sen">{tr("Level")}</label>
            <select id="sen" className="select" value={form.seniority} onChange={(e) => set('seniority', e.target.value)}>
              {['intern', 'junior', 'mid', 'senior', 'lead', 'staff', 'exec'].map((s) => <option key={s} value={s}>{tr(s.charAt(0).toUpperCase() + s.slice(1))}</option>)}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="sal">{tr("Salary floor")}</label>
            <div className="flex gap-2">
              <input id="sal" className="input mono" type="number" value={form.min_salary ?? ''} onChange={(e) => set('min_salary', e.target.value ? Number(e.target.value) : null)} placeholder="70000" />
              <select className="select" style={{ width: 90 }} aria-label={tr("Salary currency")} value={form.currency} onChange={(e) => set('currency', e.target.value)}>
                {['EUR', 'USD', 'GBP', 'CHF', 'AED', 'SAR'].map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="card card-pad mb-4">
        <div className="section-mark"><span className="mono">03</span><div><div className="eyebrow">{tr("Hard gates")}</div><h2 className="section-title">{tr("Non-negotiables")}</h2></div></div>
        <p className="hint mb-3">{tr("A failed gate caps the score at 35, no matter how good the role looks.")}</p>
        <div className="field">
          <label className="label" htmlFor="countries">{tr("Countries you will work in")}</label>
          <Picker
            id="countries"
            value={form.countries.map((c) => countryName(c, catalog.data?.countries?.find((x: any) => x.code === c)?.name))}
            onChange={(names) =>
            set(
              'countries',
              names.map((n) => catalog.data?.countries?.find((x: any) => x.name === n || countryName(x.code, x.name) === n)?.code || n)
            )
            }
            options={countryGroups}
            placeholder={tr("Search countries — Germany, Netherlands, UAE…")}
            max={20} />
          
        </div>
        <div className="field">
          <label className="label">{tr("Remote roles")}</label>
          <div className="seg-wrap" role="group" aria-label={tr("Remote scope")}>
            {[
            { id: 'off', label: 'No remote' },
            { id: 'targets', label: 'Only in my countries' },
            { id: 'anywhere', label: 'Anywhere' }].
            map((opt) => {
              const current = !form.remote_ok ? 'off' : form.remote_scope === 'anywhere' ? 'anywhere' : 'targets';
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`seg-btn ${current === opt.id ? 'active' : ''}`}
                  aria-pressed={current === opt.id}
                  onClick={() => {
                    set('remote_ok', opt.id !== 'off');
                    set('remote_scope', opt.id === 'anywhere' ? 'anywhere' : 'targets');
                  }}>
                  
                  {tr(opt.label)}
                </button>);

            })}
          </div>
          <div className="hint">
            {!form.remote_ok ? tr("Only postings in the countries above reach your feed.") :

            form.remote_scope === 'anywhere' ? tr("Any remote posting counts, wherever it is based.") : tr("Remote postings count when the job itself is in one of your countries.")

            }
          </div>
        </div>
        <div className="flex gap-6 wrap mb-4">
          <label className="switch">
            <input type="checkbox" checked={form.needs_sponsorship} onChange={(e) => set('needs_sponsorship', e.target.checked)} />
            <i /> {tr("Needs visa sponsorship")} 
          </label>
        </div>

        <label className="label" id="languages-label">{tr("Languages")}</label>
        <div role="group" aria-labelledby="languages-label">
          {form.languages.map((l, i) =>
          <div className="flex gap-2 mt-2" key={i}>
              <input className="input" aria-label={tr('Language {n}', { n: i + 1 })} value={l.lang} placeholder={tr("German")}
            onChange={(e) => set('languages', form.languages.map((x, j) => j === i ? { ...x, lang: e.target.value } : x))} />
              <select className="select" aria-label={tr('Language {n} proficiency', { n: i + 1 })} style={{ width: 150 }} value={l.level}
            onChange={(e) => set('languages', form.languages.map((x, j) => j === i ? { ...x, level: e.target.value } : x))}>
                {LEVELS.map((lv) => <option key={lv} value={lv}>{tr(lv)}</option>)}
              </select>
              <button className="iconbtn" aria-label={tr('Remove language {name}', { name: l.lang || i + 1 })} onClick={() => set('languages', form.languages.filter((_, j) => j !== i))}>
              <Icon name="x" />
              </button>
            </div>
          )}
        </div>
        <button className="btn btn-sm mt-2" onClick={() => set('languages', [...form.languages, { lang: '', level: 'intermediate' }])}>
          <Icon name="plus" size={13} /> {tr("Add language")} 
        </button>

        <div className="divider" />
        <div className="field">
          <label className="label" htmlFor="exclude">{tr("Never show me")}</label>
          <Chips id="exclude" values={form.exclude} onChange={(v) => set('exclude', v)} placeholder={tr("crypto, adtech, unpaid")} />
          <span className="hint">{tr("Any posting containing one of these is auto-failed.")}</span>
        </div>
      </div>

      <div className="card card-pad">
        <div className="section-mark"><span className="mono">04</span><div><div className="eyebrow">{tr("CV text")}</div><h2 className="section-title">{tr("The source of truth")}</h2></div></div>
        <p className="hint mb-3">{tr("Plain text. This is the only source for tailored letters and second-opinion scoring.")}</p>
        <textarea className="textarea" aria-label={tr("CV text")} style={{ minHeight: 300, fontFamily: 'var(--mono)', fontSize: 12.5 }}
        value={form.cv_text} onChange={(e) => set('cv_text', e.target.value)}
        placeholder={tr("Name\nCity, Country\n\nEXPERIENCE\nRole — Company (2021–2025)\n• Achievement with a number\n\nSKILLS\n…")} />
        <div className="flex justify-between items-center mt-3">
          <span className="tiny faint">{nfmt(form.cv_text.length)} {tr("characters")}</span>
          <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? tr("Saving…") : tr("Save and re-rank")}</button>
        </div>
      </div>

      <AnswerMemory />
    </div>);

}


/** The questions every application makes you retype. Store them once, copy
 * them everywhere. Pure local text, sent to your server only. */
const ANSWER_PRESETS = [
'Expected salary',
'Notice period',
'Earliest start',
'Right to work',
'Why this company',
'Remote setup',
'Portfolio',
'Phone'];


type Answer = {key: string;answer: string;updated_at: string;};

function AnswerMemory() {
  const toast = useToast();
  const answers = useApi<{answers: Answer[];}>('/api/answers');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [newKey, setNewKey] = useState('');
  const list = answers.data?.answers || [];
  const known = new Set(list.map((a) => a.key));
  const presets = ANSWER_PRESETS.filter((k) => !known.has(k));

  const put = async (key: string, value: string) => {
    try {
      await api(`/api/answers/${encodeURIComponent(key)}`, { method: 'PUT', body: { answer: value } });
      answers.reload();
      toast.push(tr('{question} saved', { question: tr(key) }));
    } catch (e: any) {
      toast.push(e.message || tr('Could not save'));
    }
  };

  const copyAll = () => {
    const text = list.map((a) => `${a.key}: ${a.answer}`).join('\n');
    navigator.clipboard.writeText(text).then(() => toast.push(tr('All answers copied')));
  };

  return (
    <div className="card card-pad">
      <div className="flex justify-between items-center mb-3">
        <div className="eyebrow" style={{ marginBottom: 0 }}>{tr("Answer memory")}</div>
        {list.length > 1 &&
        <button className="btn btn-sm" onClick={copyAll}>{tr("Copy all")}</button>
        }
      </div>
      <p className="hint mb-3">{tr("Salary expectation, notice period, why this company — the questions every form makes you retype. Store them once, copy them into any application.")}</p>
      <div className="grid" style={{ gap: 10 }}>
        {list.map((a) =>
        <div className="lang-row" key={a.key} style={{ gridTemplateColumns: 'minmax(0,1fr) auto 34px' }}>
            <input
            className="input"
            value={draft[a.key] ?? a.answer}
            onChange={(e) => setDraft({ ...draft, [a.key]: e.target.value })}
            placeholder={a.key}
            aria-label={a.key} />
          
            <button className="btn btn-sm" onClick={() => put(a.key, draft[a.key] ?? a.answer)}>{tr("Save")}</button>
            <button
            className="iconbtn"
            title={tr('Copy {question}', { question: tr(a.key) })}
            aria-label={tr('Copy {question}', { question: tr(a.key) })}
            onClick={() => navigator.clipboard.writeText(draft[a.key] ?? a.answer).then(() => toast.push(tr('Copied')))}>
            
              <Icon name="copy" size={14} />
            </button>
          </div>
        )}
      </div>
      {presets.length > 0 &&
      <div className="flex wrap gap-2 mt-3">
          {presets.map((k) =>
        <button
          key={k}
          className="tag tag-line"
          onClick={() => {
            setNewKey(k);
            setTimeout(() => document.getElementById('new-answer-key')?.focus(), 30);
          }}>
          
              + {tr(k)}
            </button>
        )}
        </div>
      }
      <div className="flex gap-2 mt-3">
        <input
          id="new-answer-key"
          aria-label={tr("New saved question")}
          className="input"
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
          placeholder={tr("Add a question — e.g. Expected salary")} />
        
        <button
          className="btn"
          disabled={!newKey.trim()}
          onClick={async () => {
            const key = newKey.trim();
            if (!key || known.has(key)) return;
            await put(key, '');
            setNewKey('');
          }}> {tr("Add")} 


        </button>
      </div>
    </div>);

}