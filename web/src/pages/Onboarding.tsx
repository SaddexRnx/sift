import { countryName, LANGUAGES, nfmt, tr, type Lang } from '../i18n.ts';
/**
 * Onboarding: three steps, each one earns its place.
 *
 * The CV is what makes scoring and tailoring real; targets make the feed
 * sortable; gates stop it wasting your time. Every list here is a suggestion
 * you can type over, because the first CV always has a tool nobody listed.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type Profile, useApi } from '../api.ts';
import { Icon, useToast } from '../ui.tsx';
import { Picker } from '../components/Picker.tsx';
import { CvImport, type CvFactsSummary } from '../components/CvImport.tsx';

// CEFR and plain words both. A CV says "C1"; a level select that only offers
// "basic/fluent" silently rewrites it to the first option on save.
const LEVELS = ['basic', 'intermediate', 'advanced', 'fluent', 'native', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const REGION_LABELS: Record<string, string> = {
  eu: 'Europe', na: 'North America', latam: 'Latin America', mena: 'Middle East & North Africa',
  emea: 'Europe, Middle East & Africa', apac: 'Asia & Pacific'
};
const SENIORITY = [
{ value: 'junior', label: 'Junior' },
{ value: 'mid', label: 'Mid' },
{ value: 'senior', label: 'Senior' },
{ value: 'staff', label: 'Staff' },
{ value: 'lead', label: 'Lead' },
{ value: 'principal', label: 'Principal' },
{ value: 'exec', label: 'Executive' }];


type Catalog = {
  titles: string[];
  skills: Array<{group: string;items: string[];}>;
  countries: Array<{code: string;name: string;region: string;}>;
  languages: string[];
};

export default function Onboarding({ me, onDone, lang, onLang }: {me: any;onDone: () => Promise<void> | void;lang: string;onLang: (lang: string) => void;}) {
  const nav = useNavigate();
  const toast = useToast();
  const catalog = useApi<Catalog>('/api/catalog');
  const p: Profile = me.profile || {};

  const [step, setStep] = useState(0);
  const [uiLang, setUiLang] = useState<Lang>(p.ui_lang === 'fr' || lang === 'fr' ? 'fr' : 'en');
  const [translateJobs, setTranslateJobs] = useState(!!p.translate_jobs);

  // One group per region. Passing one option per country repeated the region
  // label above every row.
  const countryGroups = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const c of (catalog.data?.countries || []) as Array<{code: string;name: string;region: string;}>) {
      const key = c.region || 'other';
      by.set(key, [...(by.get(key) || []), countryName(c.code, c.name)]);
    }
    return [...by.entries()].map(([group, items]) => ({ group: tr(REGION_LABELS[group] || 'Other'), items }));
  }, [catalog.data]);

  const [cv, setCv] = useState(p.cv_text || '');
  const [facts, setFacts] = useState<CvFactsSummary | null>((me as any).cv || null);
  const [headline, setHeadline] = useState(p.headline || '');
  const [titles, setTitles] = useState<string[]>(p.titles || []);
  const [skills, setSkills] = useState<string[]>(p.skills || []);
  const [location, setLocation] = useState(p.location || '');
  const [countries, setCountries] = useState<string[]>(p.countries || []);
  const [remoteOk, setRemoteOk] = useState(p.remote_ok ?? true);
  const [remoteScope, setRemoteScope] = useState<'anywhere' | 'targets'>(p.remote_scope === 'anywhere' ? 'anywhere' : 'targets');
  const [needsSponsorship, setNeedsSponsorship] = useState(p.needs_sponsorship ?? false);
  const [years, setYears] = useState(p.years || 0);
  const [seniority, setSeniority] = useState(p.seniority || 'mid');
  const [languages, setLanguages] = useState<Array<{lang: string;level: string;}>>(
    p.languages?.length ? p.languages : [{ lang: 'English', level: 'fluent' }]
  );
  const [busy, setBusy] = useState(false);

  const countryNames = catalog.data?.countries || [];
  const nameOf = (code: string) => {
    const found = countryNames.find((c) => c.code === code);
    return found ? countryName(found.code, found.name) : code;
  };

  const save = async (skip = false) => {
    // Without a target the feed cannot rank anything, and the redirect gate
    // would send the user right back here. Say so instead of looping.
    if (!skip && !titles.length && !headline.trim() && !skills.length) {
      setStep(2);
      toast.push(tr('Pick at least one target title — that is what the ranking sorts on'));
      return;
    }
    setBusy(true);
    try {
      const res = await api<any>('/api/profile', {
        method: 'PUT',
        body: {
          headline, titles, skills, location, countries, remote_ok: remoteOk, remote_scope: remoteScope,
          needs_sponsorship: needsSponsorship, years, seniority, languages, cv_text: cv,
          ui_lang: uiLang, translate_jobs: translateJobs
        }
      });
      if (skip) localStorage.setItem('sift:skipOnboarding', '1');else
      localStorage.removeItem('sift:skipOnboarding');

      // The redirect gate reads `profileReady` from the session. Reloading it
      // *before* navigating is what stops a finished setup bouncing back to
      // step one — the navigate happens while the old state is still false.
      await onDone();
      toast.push(res.ranked ? tr('Profile saved — scored {n} postings', { n: nfmt(Number(res.ranked)) }) : tr('Profile saved'));
      nav('/feed', { replace: true });
    } catch (e: any) {
      toast.push(e.message || tr('Could not save'));
    } finally {
      setBusy(false);
    }
  };

  const steps = ['Language', 'CV', 'Targets', 'Gates'];
  const next = () => setStep((s) => Math.min(s + 1, 3));
  const back = () => step === 0 ? save(true) : setStep((s) => s - 1);

  return (
    <div className="content narrow">
      <div className="steps">
        {steps.map((s, i) =>
        <button
          key={s}
          type="button"
          className={`step ${i <= step ? 'on' : ''} ${i === step ? 'current' : ''}`}
          onClick={() => setStep(i)}
          aria-current={i === step}>
          
            <span className="step-num">{i + 1}</span>
            <span className="step-name">{tr(s)}</span>
          </button>
        )}
      </div>

      <h1 className="page-title">
        {step === 0 && tr("Language and translation")}
        {step === 1 && tr("Your CV")}
        {step === 2 && tr("What are you looking for?")}
        {step === 3 && tr("What should it filter out?")}
      </h1>
      <p className="page-sub mb-6">
        {step === 0 && tr("Choose the language you want to read Sift in, and decide whether a posting may be translated for you. Nothing is sent unless you turn translation on and open a posting.")}
        {step === 1 && tr("Upload it or paste it. This is the only source Sift may quote from — it will never claim something your CV does not say.")}
        {step === 2 && tr("These become the ranking signal. Three to six titles works better than one; the lists are suggestions, so type your own if yours is missing.")}
        {step === 3 && tr("Hard gates run before scoring. A posting that fails one never reaches you as a \"good\" match, no matter how well the words line up.")}
      </p>

      <div className="card card-pad">
        {step === 0 &&
        <>
            <div className="grid grid-2 gap-3">
              {LANGUAGES.map((l) =>
              <button
                key={l.code}
                type="button"
                className={`card card-pad${uiLang === l.code ? ' is-selected' : ''}`}
                aria-pressed={uiLang === l.code}
                onClick={() => { setUiLang(l.code); onLang(l.code); }}
                style={{ textAlign: 'left', borderColor: uiLang === l.code ? 'var(--accent)' : 'var(--line)' }}>
                <span className="strong">{l.native}</span>
                {tr(l.name) !== l.native && <span className="tiny faint" style={{ display: 'block', marginTop: 3 }}>{tr(l.name)}</span>}
              </button>
              )}
            </div>

            <label className="switch-row mt-5" style={{ alignItems: 'flex-start' }}>
              <input type="checkbox" checked={translateJobs} onChange={(e) => setTranslateJobs(e.target.checked)} />
              <div>
                <div className="strong small">{tr("Translate job postings with AI")}</div>
                <div className="tiny faint" style={{ marginTop: 3 }}>
                  {tr("Off by default. When on, opening a posting written in another language sends its text to your model. The result is cached, so you never pay to translate the same posting twice.")}
                </div>
                {!me.llm &&
                <div className="tiny faint" style={{ marginTop: 5 }}>
                  {tr("You have no model key yet. You can leave this on and add a key later in Settings; nothing will be sent until then.")}
                </div>
                }
              </div>
            </label>
          </>
        }

        {step === 1 &&
        <>
            <CvImport
            text={cv}
            onText={setCv}
            onFacts={(f) => {
              setFacts(f);
              if (f?.titles?.length && !titles.length) setTitles(f.titles.slice(0, 4));
              if (f?.years && !years) setYears(f.years);
              if (f?.seniority && seniority === 'mid') setSeniority(f.seniority);
            }} />
          
            {facts &&
          <div className="notice notice-ok mt-3">
                <Icon name="check" size={14} />
                <div>
                  <div className="strong small">
                    {tr('Read {skills} skills', { skills: nfmt(facts.skills) })}
                    {facts.years ? tr(', {years} of dated history', {
                      years: tr(facts.years === 1 ? '{n} year' : '{n} years', { n: nfmt(facts.years) })
                    }) : ''}
                  </div>
                  <div className="tiny faint">
                    {facts.titles?.length ? tr('Titles seen: {titles}. ', { titles: facts.titles.slice(0, 3).join(', ') }) : ''}
                    {tr("These facts are shown next to every score, with the CV line they came from.")}

              </div>
                </div>
              </div>
          }
          </>
        }

        {step === 2 &&
        <>
            <div className="field">
              <label className="label" htmlFor="titles">{tr("Target titles")}</label>
              <Picker
              id="titles"
              value={titles}
              onChange={setTitles}
              options={catalog.data?.titles || []}
              placeholder={tr("Search titles — Senior Backend Engineer, SRE, HSE Manager…")}
              max={8} />
            
              <div className="hint">{tr("Pick from the list or type your own and press Enter.")}</div>
            </div>

            <div className="field mt-4">
              <label className="label" htmlFor="skills">{tr("Skills worth matching")}</label>
              <Picker
              id="skills"
              value={skills}
              onChange={setSkills}
              options={catalog.data?.skills || []}
              placeholder={tr("Search skills — Kubernetes, HSE, Postgres, NEBOSH…")}
              max={40} />
            
              <div className="hint">
                {facts?.skills ?
              tr('{n} of these were found in your CV; those are the ones a score can point at.', { n: nfmt(facts.skills) }) : tr("Saving the CV first means these are confirmed against it rather than just declared.")
              }
              </div>
            </div>

            <div className="grid grid-2 gap-3 mt-4">
              <div className="field">
                <label className="label" htmlFor="headline">{tr("One-line headline")}</label>
                <input id="headline" className="input" value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder={tr("Backend engineer, distributed systems")} />
              </div>
              <div className="field">
                <label className="label" htmlFor="years">{tr("Years of experience")}</label>
                <input
                id="years"
                className="input mono"
                type="number"
                min={0}
                max={50}
                value={years}
                onChange={(e) => setYears(Number(e.target.value))} />
              
                <div className="hint">{facts?.years ? tr("Your CV's dates read as {n}.", { n: nfmt(facts.years) }) : tr("Derived from your CV when it has dated roles.")}</div>
              </div>
            </div>

            <div className="field mt-4">
              <span className="label">{tr("Seniority")}</span>
              <div className="seg-wrap">
                {SENIORITY.map((s) =>
              <button
                key={s.value}
                type="button"
                className={`seg-btn ${seniority === s.value ? 'active' : ''}`}
                onClick={() => setSeniority(s.value)}>
                
                    {tr(s.label)}
                  </button>
              )}
              </div>
            </div>
          </>
        }

        {step === 3 &&
        <>
            <div className="field">
              <label className="label" htmlFor="countries">{tr("Countries you will work in")}</label>
              <Picker
              id="countries"
              value={countries.map(nameOf)}
              onChange={(names) => setCountries(names.map((n) => countryNames.find((c) => countryName(c.code, c.name) === n)?.code || n))}
              options={countryGroups}
              placeholder={tr("Search countries — Germany, Netherlands, UAE…")}
              max={20} />
            
              <div className="hint">{tr("Type a country name if it is not listed. Two-letter codes are not what you should have to reason in.")}</div>
            </div>

            <div className="field mt-4">
              <label className="label" htmlFor="location">{tr("Where you are based")}</label>
              <input id="location" className="input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder={tr("Berlin, Germany")} />
            </div>

            <div className="field mt-4">
              <span className="label">{tr("Languages")}</span>
              {languages.map((l, i) =>
            <div className="lang-row" key={`${l.lang}-${i}`}>
                  <Picker
                value={l.lang ? [l.lang] : []}
                onChange={(v) =>
                setLanguages(languages.map((x, j) => j === i ? { ...x, lang: v[v.length - 1] || '' } : x))
                }
                options={catalog.data?.languages || []}
                placeholder={tr("Language")}
                max={1} />
              
                  <select
                className="input"
                value={l.level}
                onChange={(e) => setLanguages(languages.map((x, j) => j === i ? { ...x, level: e.target.value } : x))}
                aria-label={tr('Level for {language}', { language: l.lang || tr('language') })}>
                
                    {LEVELS.map((lv) =>
                <option key={lv} value={lv}>{tr(lv)}</option>
                )}
                  </select>
                  <button
                type="button"
                className="iconbtn"
                aria-label={tr("Remove language")}
                onClick={() => setLanguages(languages.filter((_, j) => j !== i))}>
                
                    <Icon name="x" size={13} />
                  </button>
                </div>
            )}
              <button type="button" className="btn btn-ghost btn-sm mt-2" onClick={() => setLanguages([...languages, { lang: '', level: 'intermediate' }])}>
                <Icon name="plus" size={13} /> {tr("Add language")} 
            </button>
            </div>

            <div className="toggles mt-4">
              <div>
                <div className="strong small mb-2">{tr("Remote roles")}</div>
                <div className="seg-wrap" role="group" aria-label={tr("Remote scope")}>
                  {[
                { id: 'off', label: 'No remote' },
                { id: 'targets', label: 'Only in my countries' },
                { id: 'anywhere', label: 'Anywhere' }].
                map((opt) => {
                  const current = !remoteOk ? 'off' : remoteScope === 'anywhere' ? 'anywhere' : 'targets';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`seg-btn ${current === opt.id ? 'active' : ''}`}
                      onClick={() => {
                        setRemoteOk(opt.id !== 'off');
                        setRemoteScope(opt.id === 'anywhere' ? 'anywhere' : 'targets');
                      }}>
                      
                        {tr(opt.label)}
                      </button>);

                })}
                </div>
                <div className="tiny faint mt-2">
                  {!remoteOk ? tr("Only postings in the countries above.") :

                remoteScope === 'anywhere' ? tr("Any remote posting counts, wherever it is based.") : tr("Remote postings count when the job is in one of the countries above.")

                }
                </div>
              </div>
              <label className="switch-row">
                <input type="checkbox" checked={needsSponsorship} onChange={(e) => setNeedsSponsorship(e.target.checked)} />
                <div>
                  <div className="strong small">{tr("I need visa sponsorship")}</div>
                  <div className="tiny faint">{tr("Postings that say they cannot sponsor drop to the bottom.")}</div>
                </div>
              </label>
            </div>
          </>
        }
      </div>

      <div className="row-actions-bar">
        <button type="button" className="btn btn-ghost" onClick={back}>
          {step === 0 ? tr("Skip for now") : tr("Back")}
        </button>
        <div className="flex gap-2">
          {step < 3 ?
          <button type="button" className="btn btn-primary" onClick={next} disabled={step === 1 && cv.trim().length < 40}> {tr("Continue")} 
            <Icon name="arrow-right" size={14} />
            </button> :

          <button type="button" className="btn btn-primary" onClick={() => save(false)} disabled={busy}>
              {busy ? tr("Saving…") : tr("Save and rank my matches")}
            </button>
          }
        </div>
      </div>
      {step === 1 && cv.trim().length < 40 &&
      <p className="tiny faint mt-2" style={{ textAlign: 'right' }}> {tr("Continue unlocks once the CV has something in it — or skip and add it later.")} 

      </p>
      }
    </div>);

}

function titleCase(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}