import { LANGUAGES, dfmt, nfmt, tr, type Lang } from '../i18n.ts';
import { useEffect, useState } from 'react';
import { api, useApi } from '../api.ts';
import { Empty, Icon, useToast } from '../ui.tsx';
import { Appearance } from '../components/Appearance.tsx';

type Connection = {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  hasKey: boolean;
  enabled: boolean;
};

const PRESETS = [
{ label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o-mini' },
{ label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
{ label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile' },
{ label: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', model: 'llama3.1:8b' }];


const blank = (preset = PRESETS[0]): Connection => ({
  id: `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  label: preset.label,
  baseUrl: preset.baseUrl,
  model: preset.model,
  apiKey: '',
  hasKey: false,
  enabled: true
});

export default function SettingsPage({ isAdmin, llm, onSaved, lang, onLang, profile }: {isAdmin: boolean;llm: boolean;onSaved?: () => void;lang: string;onLang: (lang: string) => void;profile?: any;}) {
  const toast = useToast();
  const settings = useApi<any>(isAdmin ? '/api/settings' : null);
  const users = useApi<any>(isAdmin ? '/api/admin/users' : null);
  const claim = useApi<any>(isAdmin ? null : '/api/admin/claimable');
  const ai = useApi<any>('/api/ai/providers');
  const [providers, setProviders] = useState<Connection[]>([]);
  const [scan, setScan] = useState({ everyHours: 6, pageCap: 2000 });
  const [busy, setBusy] = useState<string | null>(null);
  const [invite, setInvite] = useState('');
  const [aiNote, setAiNote] = useState('');
  const [uiLang, setUiLang] = useState<Lang>(lang === 'fr' ? 'fr' : 'en');
  const [translateJobs, setTranslateJobs] = useState(!!profile?.translate_jobs);

  useEffect(() => {
    setUiLang(lang === 'fr' ? 'fr' : 'en');
  }, [lang]);

  useEffect(() => {
    setTranslateJobs(!!profile?.translate_jobs);
  }, [profile?.translate_jobs]);

  const saveLanguage = async () => {
    setBusy('language');
    try {
      await api('/api/profile', { method: 'PUT', body: { ui_lang: uiLang, translate_jobs: translateJobs } });
      onLang(uiLang);
      onSaved?.();
      toast.push(tr('Language preference saved'));
    } catch (error: any) {
      toast.push(error.message || tr('Could not save language preference'));
    } finally {
      setBusy(null);
    }
  };

  useEffect(() => {
    if (settings.data) setScan({ everyHours: settings.data.scan.everyHours, pageCap: settings.data.scan.pageCap });
  }, [settings.data]);

  useEffect(() => {
    if (!ai.data?.providers) return;
    setProviders(ai.data.providers.map((p: any) => ({ ...p, apiKey: '' })));
  }, [ai.data]);

  useEffect(() => {
    if (window.location.hash !== '#ai') return;
    const id = window.setTimeout(() => document.getElementById('ai')?.scrollIntoView({ block: 'start' }), 60);
    return () => window.clearTimeout(id);
  }, []);

  const update = (id: string, patch: Partial<Connection>) =>
  setProviders((list) => list.map((provider) => provider.id === id ? { ...provider, ...patch } : provider));

  const move = (index: number, direction: -1 | 1) => {
    setProviders((list) => {
      const next = [...list];
      const target = index + direction;
      if (target < 0 || target >= next.length) return list;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const saveAi = async (test: boolean) => {
    setBusy('ai');
    setAiNote('');
    try {
      const payload = providers.map(({ hasKey: _hasKey, ...provider }) => ({
        ...provider,
        apiKey: provider.apiKey.trim() || undefined
      }));
      const saved = await api<any>('/api/ai/providers', { method: 'PUT', body: { providers: payload } });
      setProviders(saved.providers.map((p: any) => ({ ...p, apiKey: '' })));
      ai.reload();
      onSaved?.();
      toast.push(saved.enabled ? tr('Model connections saved') : tr('Saved — add a key to switch AI on'));
      if (test && saved.enabled) {
        setBusy('ai-test');
        try {
          const result = await api<any>('/api/ai/test', { method: 'POST', body: {} });
          setAiNote(tr('{model} answered: “{reply}”', { model: result.provider || result.model, reply: result.reply }));
          toast.push(tr('Working — {model} answered', { model: result.provider || result.model }));
        } catch (error: any) {
          setAiNote(error.message || tr('No provider answered'));
          toast.push(error.message || tr('Saved, but no provider answered'));
        }
      }
    } catch (error: any) {
      toast.push(error.message || tr('Could not save model connections'));
    } finally {
      setBusy(null);
    }
  };

  const testAi = async () => {
    setBusy('ai-test');
    setAiNote('');
    try {
      const result = await api<any>('/api/ai/test', { method: 'POST', body: {} });
      const attempted = Array.isArray(result.results) ?
      result.results.map((r: any) => `${r.label}: ${r.ok ? tr('ready') : r.error || tr('failed')}`).join(' · ') :
      '';
      setAiNote(attempted || tr('{model} answered: “{reply}”', { model: result.provider || result.model, reply: result.reply }));
      toast.push(tr('Working — {model} answered', { model: result.provider || result.model }));
    } catch (error: any) {
      setAiNote(error.message || tr('No provider answered'));
      toast.push(error.message || tr('No provider answered'));
    } finally {
      setBusy(null);
    }
  };

  const saveScan = async () => {
    setBusy('scan');
    try {
      await api('/api/settings', { method: 'PUT', body: { scan } });
      toast.push(tr('Sweep cadence saved'));
    } catch (error: any) {
      toast.push(error.message);
    } finally {
      setBusy(null);
    }
  };

  const sweepNow = async () => {
    setBusy('sweep');
    try {
      const result = await api<any>('/api/scan', { method: 'POST', body: { scope: 'all' } });
      toast.push(result.started ? tr('Sweep started — new postings land in the Feed as they arrive') : result.reason || tr('Nothing to do'));
    } catch (error: any) {
      toast.push(error.message);
    } finally {
      setBusy(null);
    }
  };

  const makeInvite = async () => {
    try {
      const res = await api<any>('/api/admin/invites', { method: 'POST', body: {} });
      setInvite(res.code);
      users.reload();
    } catch (error: any) {
      toast.push(error.message);
    }
  };

  const removeUser = async (u: any) => {
    if (!confirm(tr('Remove {email}? Their pipeline goes with them.', { email: u.email }))) return;
    try {
      await api(`/api/admin/users/${u.id}`, { method: 'DELETE' });
      toast.push(tr('User removed'));
      users.reload();
    } catch (error: any) {
      toast.push(error.message);
    }
  };

  const claimable = !!claim.data?.claimable;
  const claimAdmin = async () => {
    setBusy('claim');
    try {
      await api('/api/admin/claim', { method: 'POST' });
      toast.push(tr('You are the admin now — reloading'));
      setTimeout(() => window.location.reload(), 600);
    } catch (error: any) {
      toast.push(error.message || tr('Could not claim this instance'));
    } finally {
      setBusy(null);
    }
  };

  const enabledCount = providers.filter((provider) => provider.hasKey || provider.apiKey.trim()).length;

  return (
    <div className="content settings-page">
      <div className="page-head">
        <div>
          <div className="eyebrow">{tr("Preferences")}</div>
          <h1 className="page-title">{tr("Settings")}</h1>
          <p className="page-sub">{tr("Your model keys, the sweep cadence, and the shape of the index. Defaults work; change only what you need.")}</p>
        </div>
        <div className="settings-status">
          <span className={`tag ${llm || enabledCount ? 'tag-sage tag-dot' : 'tag-line'}`}>{llm || enabledCount ? tr("AI connected") : tr("rules only")}</span>
        </div>
      </div>

      <section className="card card-pad mb-4" id="language">
        <div className="settings-section-head">
          <div>
            <div className="eyebrow">{tr("Language")}</div>
            <h2 className="settings-section-title">{tr("Read Sift in your language.")}</h2>
            <p className="settings-section-copy">{tr("The interface, dates and numbers follow this choice. Job postings are translated separately, only when you open one and only if you switch it on below.")}</p>
          </div>
          <span className="tag tag-line mono">{uiLang === 'fr' ? 'Français' : 'English'}</span>
        </div>

        <div className="grid grid-2 gap-3">
          <label className="field">
            <span className="label">{tr("Interface language")}</span>
            <select className="input" value={uiLang} onChange={(e) => setUiLang(e.target.value === 'fr' ? 'fr' : 'en')}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
            </select>
          </label>
          <label className="switch-row" style={{ alignItems: 'flex-start', marginTop: 22 }}>
            <input type="checkbox" checked={translateJobs} onChange={(e) => setTranslateJobs(e.target.checked)} />
            <div>
              <div className="strong small">{tr("Translate job postings with AI")}</div>
              <div className="tiny faint" style={{ marginTop: 3 }}>{tr("Off by default. Only the posting you open is translated, and the result is cached so reopening it costs nothing.")}</div>
            </div>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 mt-4" style={{ flexWrap: 'wrap' }}>
          <p className="tiny faint" style={{ margin: 0, maxWidth: '58ch' }}>
            {llm ? tr("Your model keys are used in the order set below. Translation only runs for a posting you open, never as a sweep of the whole index, and the result is cached.") : tr("No model key is configured. You can switch this on now; it will stay quiet until you add a key in AI connections.")}
          </p>
          <button type="button" className="btn btn-primary" onClick={saveLanguage} disabled={busy === 'language'}>
            {busy === 'language' ? tr("Saving…") : tr("Save language")}
          </button>
        </div>
      </section>

      <section className="card card-pad mb-4" id="ai">
        <div className="settings-section-head">
          <div>
            <div className="eyebrow">{tr("AI connections")}</div>
            <h2 className="settings-section-title">{tr("Bring your own keys, keep a spare.")}</h2>
            <p className="settings-section-copy"> {tr("Any OpenAI-compatible endpoint works. Sift tries them top to bottom. When one runs out of credit, hits a rate limit, or is revoked, the next one answers instead — and Settings tells you which one did. Every draft reads the latest CV in Profile; nothing is rewritten until you press a draft button.")} 

            </p>
          </div>
          <span className="tag tag-line mono">{providers.length ? tr('{ready}/{total} ready', { ready: enabledCount, total: providers.length }) : tr("no key yet")}</span>
        </div>

        <div className="provider-stack">
          {providers.map((provider, index) =>
          <article className="provider-row" key={provider.id}>
              <div className="provider-order">
                <span className="mono">{String(index + 1).padStart(2, '0')}</span>
                <div className="provider-move">
                  <button type="button" className="iconbtn" onClick={() => move(index, -1)} disabled={index === 0} aria-label={tr('Move {name} up', { name: provider.label || tr('connection') })} title={tr("Move up")}><Icon name="chevron-up" size={12} /></button>
                  <button type="button" className="iconbtn" onClick={() => move(index, 1)} disabled={index === providers.length - 1} aria-label={tr('Move {name} down', { name: provider.label || tr('connection') })} title={tr("Move down")}><Icon name="chevron-down" size={12} /></button>
                </div>
              </div>
              <div className="provider-fields">
                <div className="provider-line">
                  <label className="field">
                    <span className="label">{tr("Name")}</span>
                    <input className="input" value={provider.label} onChange={(e) => update(provider.id, { label: e.target.value })} placeholder={tr("My OpenRouter key")} />
                  </label>
                  <label className="field">
                    <span className="label">{tr("Base URL")}</span>
                    <input className="input mono" value={provider.baseUrl} onChange={(e) => update(provider.id, { baseUrl: e.target.value })} placeholder={tr("https://openrouter.ai/api/v1")} />
                  </label>
                </div>
                <div className="provider-line">
                  <label className="field">
                    <span className="label">{tr("Model")}</span>
                    <input className="input mono" value={provider.model} onChange={(e) => update(provider.id, { model: e.target.value })} placeholder={tr("openai/gpt-4o-mini")} />
                  </label>
                  <label className="field">
                    <span className="label">{tr("API key")} {provider.hasKey && !provider.apiKey && <em className="saved-key">{tr("saved")}</em>}</span>
                    <input
                    className="input mono"
                    type="password"
                    value={provider.apiKey}
                    onChange={(e) => update(provider.id, { apiKey: e.target.value })}
                    placeholder={provider.hasKey ? tr("••••••••  leave blank to keep") : tr("sk-…")}
                    autoComplete="off" />
                  
                  </label>
                </div>
              </div>
              <div className="provider-actions">
                <span className={`provider-dot ${provider.hasKey || provider.apiKey.trim() ? 'is-ready' : ''}`} title={provider.hasKey || provider.apiKey.trim() ? tr("Key saved") : tr("No key yet")} />
                <button type="button" className="iconbtn danger" onClick={() => setProviders((list) => list.filter((item) => item.id !== provider.id))} aria-label={`Remove ${provider.label || 'connection'}`} title={tr("Remove connection")}><Icon name="trash" size={14} /></button>
              </div>
            </article>
          )}
          {!providers.length &&
          <div className="provider-empty">
              <strong>{tr("No model connected.")}</strong>
              <span>{tr("Rules still score and filter every posting. Add a key to draft from your CV.")}</span>
            </div>
          }
        </div>

        <div className="provider-add">
          <div className="provider-presets">
            {PRESETS.map((preset) =>
            <button key={preset.label} className="btn btn-sm" onClick={() => setProviders((list) => [...list, blank(preset)])} disabled={providers.length >= 6}>
                <Icon name="plus" size={12} /> {preset.label}
              </button>
            )}
          </div>
          <div className="provider-save">
            <button className="btn" onClick={testAi} disabled={busy === 'ai-test' || !providers.some((p) => p.hasKey || p.apiKey.trim())}>
              {busy === 'ai-test' ? tr("Calling…") : tr("Test saved keys")}
            </button>
            <button className="btn btn-primary" onClick={() => saveAi(true)} disabled={busy === 'ai' || busy === 'ai-test'}>
              {busy === 'ai' ? tr("Saving…") : tr("Save and test")}
            </button>
          </div>
        </div>
        <p className="tiny faint provider-note"> {tr("Keys stay in your SQLite file and never return to the browser. The test uses one tiny message; drafts only run when you press a button.")} 

          {aiNote && <span className="provider-result">{aiNote}</span>}
        </p>
      </section>

      <Appearance />

      {isAdmin &&
      <>
          <section className="card card-pad mb-4">
            <div className="settings-section-head">
              <div>
                <div className="eyebrow">{tr("Sweeps")}</div>
                <h2 className="settings-section-title">{tr("How often the index looks for new postings.")}</h2>
                <p className="settings-section-copy">{tr("The Feed refreshes itself separately; this is the crawl that brings new jobs in. Zero turns the scheduler off.")}</p>
              </div>
              <button className="btn" onClick={sweepNow} disabled={busy === 'sweep'}>
                <Icon name="refresh" size={13} /> {busy === 'sweep' ? tr("Starting…") : tr("Sweep now")}
              </button>
            </div>
            <div className="grid grid-2">
              <label className="field">
                <span className="label">{tr("Every N hours")}</span>
                <input className="input mono" type="number" min={0} max={168} value={scan.everyHours} onChange={(e) => setScan({ ...scan, everyHours: Number(e.target.value) })} />
                <span className="hint">{tr("0 turns the scheduler off. Manual sweeps always work.")}</span>
              </label>
              <label className="field">
                <span className="label">{tr("Postings per board, per sweep")}</span>
                <input className="input mono" type="number" min={50} max={5000} value={scan.pageCap} onChange={(e) => setScan({ ...scan, pageCap: Number(e.target.value) })} />
                <span className="hint">{tr("Lower this on a small VPS.")}</span>
              </label>
            </div>
            <div className="provider-save">
              <div className="cadence-presets">
                {[0, 6, 12, 24].map((hours) =>
              <button key={hours} className={`btn btn-sm ${scan.everyHours === hours ? 'is-on' : ''}`} onClick={() => setScan({ ...scan, everyHours: hours })}>{hours === 0 ? tr("Off") : `${hours}h`}</button>
              )}
              </div>
              <button className="btn btn-primary" onClick={saveScan} disabled={busy === 'scan'}>{busy === 'scan' ? tr("Saving…") : tr("Save cadence")}</button>
            </div>
          </section>

          <section className="card mb-4">
            <div className="card-head">
              <span className="card-title">{tr("People")}</span>
              <div className="flex gap-2 items-center">
                {invite && <code className="tag tag-ember mono">{invite}</code>}
                <button className="btn btn-sm" onClick={makeInvite}><Icon name="plus" size={13} /> {tr("Invite code")}</button>
              </div>
            </div>
            <div className="scroll-x" role="region" aria-label={tr("People table")} tabIndex={0}>
              <table className="table">
                <thead><tr><th>{tr("Email")}</th><th>{tr("Role")}</th><th className="num">{tr("Applied")}</th><th>{tr("Joined")}</th><th></th></tr></thead>
                <tbody>
                  {(users.data?.users || []).map((u: any) =>
                <tr key={u.id}>
                      <td className="small">{u.email}</td>
                      <td><span className={`tag ${u.role === 'admin' ? 'tag-ember' : 'tag-line'}`}>{u.role}</span></td>
                      <td className="num">{u.applied || 0}</td>
                      <td className="tiny faint">{dfmt(new Date(u.created_at), { year: 'numeric', month: 'short', day: 'numeric' })}</td>
                      <td>
                        <button type="button" className="iconbtn danger" onClick={() => removeUser(u)} aria-label={tr('Remove {email}', { email: u.email })} title={tr("Remove")}>
                          <Icon name="trash" size={14} />
                        </button>
                      </td>
                    </tr>
                )}
                </tbody>
              </table>
            </div>
            <div className="card-pad" style={{ borderTop: '1px solid var(--line)' }}>
              <div className="tiny faint"> {tr("Unused invites:")} 
              {nfmt((users.data?.invites || []).filter((i: any) => !i.used_by).length)} {tr("· open registration is controlled by the")}{' '}
                <code className="mono">{tr("REGISTRATION")}</code> {tr("environment variable.")} 
            </div>
            </div>
          </section>

          <section className="card card-pad mb-4">
            <div className="eyebrow">{tr("This instance")}</div>
            <div className="grid" style={{ gap: 6 }}>
              <div className="flex justify-between small"><span className="dim">{tr("Version")}</span><span className="mono">0.1.0</span></div>
              <div className="flex justify-between small"><span className="dim">{tr("Storage")}</span><span className="mono">{tr("SQLite · data/sift.db")}</span></div>
              <div className="flex justify-between small"><span className="dim">{tr("Server")}</span><span className="mono">{tr("node")} {'>='} 22.18</span></div>
            </div>
            <div className="divider" />
            <div className="tiny faint"> {tr("Backup is one file: copy")} 
            <code className="mono">{tr("data/sift.db")}</code>{tr(". Restore is copying it back.")} 
          </div>
          </section>
        </>
      }

      {!isAdmin &&
      <section className="card card-pad mb-4">
          {claimable ?
        <>
              <div className="eyebrow">{tr("This instance has no admin yet")}</div>
              <div className="small dim mb-3" style={{ maxWidth: 560 }}> {tr("The seed account in")} 
            <code className="mono">{tr(".env")}</code> {tr("was never signed into, so nobody is running this instance. Take it and you get Sources, the sweep schedule and instance-wide keys.")} 
          </div>
              <button className="btn btn-primary" onClick={claimAdmin} disabled={busy === 'claim'}>
                {busy === 'claim' ? tr("Claiming…") : tr("Become the admin")}
              </button>
            </> :

        <Empty icon="shield" title={tr("Admin settings are locked")} body={tr('Sources, the sweep cadence, and invites belong to the instance admin. Your model keys, profile and pipeline are still yours.')} />
        }
        </section>
      }
    </div>);

}