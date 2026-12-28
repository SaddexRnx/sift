import { BrandMark } from '../components/BrandMark';
import { LANGUAGES, nfmt, tr } from '../i18n.ts';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api.ts';
import { Icon } from '../ui.tsx';

export default function AuthPage({ onDone, registration, lang, onLang }: {onDone: () => void;registration?: string;lang: string;onLang: (lang: string) => void;}) {
  const [params, setParams] = useSearchParams();
  const [mode, setMode] = useState<'login' | 'register'>(params.get('mode') === 'register' ? 'register' : 'login');
  const [boot, setBoot] = useState<{needsSetup: boolean;jobs: number;sources: number;} | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/api/bootstrap').then(setBoot).catch(() => {});
  }, []);

  useEffect(() => {
    if (boot?.needsSetup) setMode('register');
  }, [boot?.needsSetup]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/api/auth/${mode}`, { method: 'POST', body: { email, password, name, invite, ...(mode === 'register' ? { ui_lang: lang } : {}) } });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr('Something went wrong'));
    } finally {
      setBusy(false);
    }
  };

  const closed = registration === 'closed' && !boot?.needsSetup;
  const pickMode = (next: 'login' | 'register') => {
    setMode(next);
    setError('');
    setParams(next === 'register' ? { mode: 'register' } : {}, { replace: true });
  };

  return (
    <main className="auth" id="main">
      <div className="auth-art">
        <div className="flex items-center gap-2" style={{ position: 'relative' }}>
          <svg className="brand-mark" viewBox="5 18 90 64" aria-hidden="true"><circle cx="35" cy="50" r="28" fill="currentColor"/><circle cx="65" cy="50" r="28" fill="currentColor"/><path d="M50 26.4A28 28 0 0 1 50 73.6A28 28 0 0 1 50 26.4Z" fill="var(--brass)" /></svg>
          <div>
            <div className="brand-name">{tr("Sift")}</div>
            <div className="brand-sub">{tr("self-hosted job index")}</div>
          </div>
        </div>

        <div style={{ position: 'relative' }}>
          <p className="auth-quote"> {tr("Ten people on one box.")} 
            <b>{tr("One crawl")}</b>{tr(", one deduplicated index, ten private pipelines.")} 
          </p>
          <p className="dim small mt-4" style={{ maxWidth: 34 + 'ch' }}> {tr("No accounts on someone else's server. Your CV never leaves the machine you point the domain at.")} 

          </p>
        </div>

        <div className="auth-facts">
          <div className="auth-fact">
            <b>{nfmt(boot?.jobs || 0)}</b>
            <span>{tr("postings indexed")}</span>
          </div>
          <div className="auth-fact">
            <b>{boot?.sources || 0}</b>
            <span>{tr("sources in the index")}</span>
          </div>
          <div className="auth-fact">
            <b>0</b>
            <span>{tr("applications sent for you")}</span>
          </div>
        </div>
      </div>

      <div className="auth-form-wrap">
        <form className="auth-form" onSubmit={submit}>
          <Link className="auth-back" to="/">← {tr('Back to overview')}</Link>
          <div className="flex items-center justify-between mb-4">
            <span className="tiny faint">{tr("Language")}</span>
            <select
              className="input"
              style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
              value={lang}
              onChange={(e) => onLang(e.target.value)}
              aria-label={tr("Language")}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
            </select>
          </div>
          <div className="eyebrow">{mode === 'register' ? boot?.needsSetup ? tr("First run") : tr("Create account") : tr("Welcome back")}</div>
          <h1>{mode === 'register' ? boot?.needsSetup ? tr("Set up your instance") : tr("Join this instance") : tr("Sign in")}</h1>
          <p className="dim small mt-1 mb-6">
            {mode === 'register' && boot?.needsSetup ? tr("This account becomes the admin — it owns invites, scans and model keys.") : tr("Your pipeline is private. The job index is shared.")

            }
          </p>

          {mode === 'register' &&
          <div className="field">
              <label className="label" htmlFor="name">{tr("Name")}</label>
              <input id="name" name="name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Ada Lovelace")} autoComplete="name" />
            </div>
          }

          <div className="field">
            <label className="label" htmlFor="email">{tr("Email")}</label>
            <input id="email" name="email" className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder={tr("you@example.com")} autoComplete="email" spellCheck={false} />
          </div>

          <div className="field">
            <label className="label" htmlFor="password">{tr("Password")}</label>
            <input id="password" name="password" className="input" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={tr("At least 8 characters")} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </div>

          {mode === 'register' && registration === 'invite' && !boot?.needsSetup &&
          <div className="field">
              <label className="label" htmlFor="invite">{tr("Invite code")}</label>
              <input id="invite" name="invite" className="input mono" value={invite} onChange={(e) => setInvite(e.target.value.toUpperCase())} placeholder={tr("ABCD1234")} autoComplete="off" spellCheck={false} />
              <span className="hint">{tr("This instance is invite-only. Ask an admin for a code.")}</span>
            </div>
          }

          {error &&
          <div className="tag tag-rose mb-3" role="alert" style={{ display: 'flex', padding: '9px 10px' }}>
              <Icon name="alert" size={14} /> {error}
            </div>
          }

          <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
            {busy ? tr("One moment…") : mode === 'register' ? tr("Create account") : tr("Sign in")}
            {!busy && <Icon name="arrowRight" size={15} />}
          </button>

          {!closed &&
          <p className="auth-switch">
              {mode === 'register' ? tr("Already have an account?") : tr("No account yet?")}{' '}
              <button type="button" onClick={() => pickMode(mode === 'login' ? 'register' : 'login')}>
                {mode === 'register' ? tr("Sign in") : tr("Create one")}
              </button>
            </p>
          }
          {closed && <p className="auth-switch">{tr("Sign-ups are closed on this instance.")}</p>}
        </form>
      </div>
    </main>);

}