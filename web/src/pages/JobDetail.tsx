import { nfmt, serverText, tr } from "../i18n.ts";import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, money, timeAgo, useApi, stateLabel, type Job, type Verdict } from '../api.ts';
import { Age, Empty, Icon, Remote, Score, SourceTag, cleanLocation, useToast } from '../ui.tsx';
import { ApplicationPacket } from '../components/ApplicationPacket.tsx';

type Detail = {
  job: Job & {description: string;department: string | null;seniority: string | null;employment_type: string | null;quality: number;country: string | null;};
  state: string;
  note: string;
  verdict: Verdict | null;
  sources: Array<{provider: string;url: string;label: string | null;}>;
  kit: Array<{kind: string;content: string;created_at: string;}>;
  similar: Array<{id: number;title: string;company: string;location: string;remote: number;}>;
  ghost: {level: 'fresh' | 'aging' | 'stale' | 'reposted';ageDays: number;repost: boolean;};
  ghostNote: string;
};

type SalaryTruth = {
  word: string;
  mine: {min: number;max: number;currency: string;} | null;
  company: Array<{currency: string;n: number;min: number;median: number;max: number;}>;
  role: Array<{currency: string;n: number;p25: number;median: number;p75: number;}>;
  roleNote: string | null;
};

const kfmt = (n: number) => n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
const range = (r: {min: number;max: number;currency: string;}) =>
r.min === r.max ? `${kfmt(r.min)} ${r.currency}` : `${kfmt(r.min)}–${kfmt(r.max)} ${r.currency}`;

/** Turn a plain-text posting into readable blocks without a markdown dependency. */
function Prose({ text }: {text: string;}) {
  if (!text.trim()) {
    return <p className="dim small">{tr("This board did not publish the body. Open the original to read it.")}</p>;
  }
  const blocks = text.split(/\n{2,}/).slice(0, 60);
  return (
    <div className="prose">
      {blocks.map((block, i) => {
        const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
        if (!lines.length) return null;
        const isList = lines.length > 1 && lines.every((l) => /^([•\-*–]|\d+\.)\s/.test(l));
        if (isList) {
          return (
            <ul key={i}>
              {lines.map((l, j) =>
              <li key={j}>{l.replace(/^([•\-*–]|\d+\.)\s+/, '')}</li>
              )}
            </ul>);

        }
        const first = lines[0];
        const looksHeading = lines.length === 1 && first.length < 90 && (/[:ï¼š]$/.test(first) || first === first.toUpperCase());
        if (looksHeading) return <h3 key={i}>{first.replace(/[:ï¼š]$/, '')}</h3>;
        return <p key={i}>{lines.join('\n')}</p>;
      })}
    </div>);

}

const GATE_ICON = { pass: 'check', flag: 'alert', fail: 'x' } as const;

type Translation = {
  translated: boolean;
  reason?: 'off' | 'no_key' | 'same_language' | 'error' | 'unsupported';
  lang: string;
  title: string;
  description: string;
  provider?: string;
  message?: string;
};

export default function JobDetail({ me, lang }: {me: any;lang: string;}) {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [translation, setTranslation] = useState<Translation | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [translating, setTranslating] = useState(false);
  const requestSeq = useRef(0);
  const transSeq = useRef(0);

  const load = async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError('');
    try {
      const res = await api<Detail>(`/api/jobs/${id}`);
      if (seq !== requestSeq.current) return;
      setData(res);
      setNote(res.note || '');
    } catch (e: any) {
      if (seq !== requestSeq.current) return;
      setError(e.message);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  };

  useEffect(() => {
    // A previous posting must not stay on screen while the next one loads.
    setData(null);
    setError('');
    setTranslation(null);
    setShowOriginal(false);
    load();
    window.scrollTo(0, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const requestTranslation = async () => {
    if (!data?.job) return;
    const seq = ++transSeq.current;
    setTranslating(true);
    try {
      const result = await api<Translation>('/api/jobs/' + id + '/translation?lang=' + encodeURIComponent(lang));
      if (seq === transSeq.current) setTranslation(result);
    } catch {
      if (seq === transSeq.current) {
        setTranslation({ translated: false, reason: 'error', lang, title: data.job.title, description: data.job.description || '' });
      }
    } finally {
      if (seq === transSeq.current) setTranslating(false);
    }
  };

  useEffect(() => {
    transSeq.current++;
    setTranslation(null);
    setShowOriginal(false);
    setTranslating(false);
    if (!data?.job || lang === 'en' || !me.profile?.translate_jobs) return;
    requestTranslation();
    // The posting id and the chosen language define the request. A state change
    // on the same posting must not spend another translation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.job?.id, lang, me.profile?.translate_jobs]);

  const shownTitle = translation?.translated && !showOriginal ? translation.title : data?.job?.title;
  const shownDescription = translation?.translated && !showOriginal ? translation.description : data?.job?.description;

  useEffect(() => {
    if (data?.job) document.title = shownTitle + ' · ' + data.job.company + ' · Sift';else
    if (!loading && error) document.title = tr('Posting unavailable') + ' · Sift';
  }, [data, error, loading, shownTitle]);

  const setState = async (state: string) => {
    if (!data) return;
    const previous = data.state || 'new';
    setBusy(state);
    try {
      await api(`/api/jobs/${id}/state`, { method: 'POST', body: { state, note } });
      setData({ ...data, state });
      toast.push(tr('Marked as {state}', { state: stateLabel(state).toLowerCase() }), {
        label: tr('Undo'),
        run: async () => {
          await api(`/api/jobs/${id}/state`, { method: 'POST', body: { state: previous, note } });
          load();
        }
      });
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(null);
    }
  };

  const verifyPosting = async () => {
    setBusy('verify');
    try {
      const res = await api<any>(`/api/jobs/${id}/verify`, { method: 'POST', body: {} });
      const check = res.check;
      toast.push(check.status === 'gone' ? tr('Closed — {note}', { note: check.note }) : check.status === 'live' ? tr('The posting still answers') : tr('Could not tell: {note}', { note: check.note }));
      load();
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(null);
    }
  };

  const saveNote = async () => {
    if (!data || data.note === note) return;
    await api(`/api/jobs/${id}/state`, { method: 'POST', body: { state: data.state, note } }).catch(() => {});
    toast.push(tr('Note saved'));
  };

  const deepScore = async () => {
    setBusy('score');
    try {
      const res = await api(`/api/jobs/${id}/score`, { method: 'POST', body: {} });
      if (res.deep) {
        setData((d) => d ? { ...d, verdict: { ...res.rules, deep: res.deep } } : d);
        toast.push(tr('Second opinion added'));
      } else {
        toast.push(res.hint || tr('No model configured'));
      }
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="content">
        <div className="skeleton mb-3" style={{ width: 120, height: 12 }} />
        <div className="skeleton mb-2" style={{ width: '60%', height: 26 }} />
        <div className="skeleton" style={{ width: '30%', height: 14 }} />
        <div className="card card-pad mt-6">
          <div className="skeleton mb-2" style={{ width: '100%', height: 12 }} />
          <div className="skeleton mb-2" style={{ width: '96%', height: 12 }} />
          <div className="skeleton" style={{ width: '80%', height: 12 }} />
        </div>
      </div>);

  }
  if (!data) {
    return (
      <div className="content narrow">
        <div className="eyebrow">{tr("Posting")}</div>
        <h1 className="page-title">{tr("The index has no record of this one.")}</h1>
        <p className="page-sub">{error || tr("The posting may have been removed, or the link may be mistyped.")}</p>
        <div className="flex gap-2 mt-4">
          <Link className="btn btn-primary" to="/feed">{tr("Back to the feed")}</Link>
          <Link className="btn" to="/today">{tr("Today")}</Link>
        </div>
      </div>);

  }

  const { job, verdict } = data;
  const applied = ['applied', 'interview', 'offer', 'rejected'].includes(data.state);
  const saved = data.state === 'saved';

  return (
    <div className="content">
      <button className="back" onClick={() => history.length > 1 ? history.back() : nav('/feed')}>
        <Icon name="chevronLeft" size={14} /> {tr("Back")} 
      </button>

      <div className="job-head">
        <div className="flex justify-between gap-4 wrap items-start">
          <div style={{ minWidth: 0 }}>
            <h1 className="job-title">{shownTitle}</h1>
            <div className="job-sub">
              <span className="strong" style={{ color: 'var(--text)' }}>{job.company}</span>
              {cleanLocation(job.location, job.country) && <><span className="faint">·</span><span><Icon name="pin" size={12} /> {cleanLocation(job.location, job.country)}</span></>}
              <Remote value={job.remote} />
              {money(job.salary_min, job.salary_max, job.currency) &&
              <span className="tag tag-line mono">{money(job.salary_min, job.salary_max, job.currency)}</span>
              }
              <Age iso={job.posted_at || job.first_seen_at} />
              {job.employment_type && <span className="tag tag-line">{job.employment_type.replace('_', ' ')}</span>}
              {job.liveness === 'gone' && <span className="tag tag-rose" title={tr("The posting page no longer shows this job")}>{tr("closed")}</span>}
              {job.liveness === 'live' && <span className="tag tag-sage" title={tr('Checked {when}', { when: timeAgo(job.liveness_checked_at || '') })}>{tr("verified")}</span>}
            </div>
          </div>
          <div className="flex gap-2">
            <button className={`btn ${saved ? '' : 'btn-primary'}`} onClick={() => setState(saved ? 'new' : 'saved')} disabled={!!busy}>
              <Icon name="bookmark" /> {saved ? tr("Saved") : tr("Save")}
            </button>
            <button className="btn" onClick={verifyPosting} disabled={!!busy} title={tr("Fetch the posting page and check whether it is still open")}>
              <Icon name="refresh" size={14} /> {busy === 'verify' ? tr("Checking…") : job.liveness === 'gone' ? tr("Re-check") : tr("Verify")}
            </button>
            <a className="btn" href={job.apply_url || job.canonical_url} target="_blank" rel="noreferrer noopener"> {tr("Open original")} 
              <Icon name="external" size={14} />
            </a>
          </div>
        </div>
      </div>

      <div className="split">
        <div>
          <div className="card card-pad">
            <div className="flex justify-between items-center mb-4">
              <h2 className="card-title" style={{ padding: 0, border: 0 }}>{tr("The posting")}</h2>
              <span className="tiny faint mono">{job.quality}{tr("/100 detail")}</span>
            </div>

            {translation?.translated &&
            <div className="flex items-center justify-between gap-3 wrap" style={{ marginBottom: 14, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
              <span className="tiny faint">
                <Icon name="sparkles" size={12} /> {tr("Translated by AI")}
                {translation.provider ? ' · ' + translation.provider : ''}
              </span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowOriginal((v) => !v)}>
                {showOriginal ? tr("Show translation") : tr("Show original")}
              </button>
            </div>
            }

            {lang !== 'en' && !me.profile?.translate_jobs &&
            <div className="notice mt-0 mb-3" role="status">
              <Icon name="info" size={14} />
              <div className="small">
                {tr("Automatic translation is off, so this posting stays in its original language.")}{' '}
                <Link to="/settings#language">{tr("Turn it on in Settings")}</Link>
              </div>
            </div>
            }
            {translation && !translation.translated && translation.reason === 'off' &&
            <div className="notice mt-0 mb-3" role="status">
              <Icon name="info" size={14} />
              <div className="small">
                {tr("Automatic translation is off, so this posting stays in its original language.")}{' '}
                <Link to="/settings#language">{tr("Turn it on in Settings")}</Link>
              </div>
            </div>
            }
            {translation && !translation.translated && translation.reason === 'no_key' &&
            <div className="notice mt-0 mb-3" role="status">
              <Icon name="info" size={14} />
              <div className="small">
                {tr("No model key is configured, so this posting stays in its original language.")}{' '}
                <Link to="/settings#ai">{tr("Add a key in Settings")}</Link>
              </div>
            </div>
            }

            {translation && !translation.translated && translation.reason === 'error' &&
            <div className="notice mt-0 mb-3" role="status">
              <Icon name="alert" size={14} />
              <div className="small">
                {tr("The translation did not arrive. Showing the original.")}{' '}
                <button type="button" className="linkish" onClick={requestTranslation} disabled={translating}>
                  {translating ? tr("Trying again…") : tr("Try again")}
                </button>
              </div>
            </div>
            }

            {translating &&
            <div className="tiny faint" style={{ marginBottom: 10 }} role="status">{tr("Translating the posting…")}</div>
            }

            <Prose text={shownDescription || ''} />
          </div>

          {data.similar?.length > 0 &&
          <div className="card mt-4">
              <div className="card-head"><h2 className="card-title">{tr("Also at")} {job.company}</h2></div>
              <div className="rows">
                {data.similar.map((s) =>
              <Link key={s.id} to={`/jobs/${s.id}`} className="row" style={{ gridTemplateColumns: 'minmax(0,1fr) auto' }}>
                    <div className="truncate small">{s.title}</div>
                    <span className="tiny faint">{s.remote ? tr("remote") : s.location}</span>
                  </Link>
              )}
              </div>
            </div>
          }

        </div>

        <aside className="grid sticky" style={{ gap: 14 }}>
          {data.ghost.level !== 'fresh' &&
          <div className="card card-pad">
              <div className="eyebrow">{tr("Age")}</div>
              <div className="small strong">
                {data.ghost.repost ? tr("Likely a repost") : tr('Open {n} days', { n: data.ghost.ageDays })}
              </div>
              <p className="tiny faint" style={{ lineHeight: 1.55 }}>{serverText(data.ghostNote)}</p>
            </div>
          }

          <SalaryTruth jobId={data.job.id} />

          <div className="card">
            <div className="card-head">
              <h2 className="card-title">{tr("Fit")}</h2>
              <span className="tiny faint">{tr("rules")}</span>
            </div>
            <div className="card-pad">
              {verdict ?
              <>
                  <div className="flex items-center gap-3 mb-3">
                    <Score value={verdict.score} size="lg" />
                    <div>
                      <div className="strong">{tr(verdict.band)} {tr("match")}</div>
                      <div className="tiny faint">{nfmt(verdict.score)}{tr("/100 against your profile")}</div>
                    </div>
                  </div>

                  {verdict.dimensions.map((d) =>
                <div className="vrow" key={d.id}>
                      <span className="dim">{tr(d.label)}</span>
                      <span className="flex items-center gap-2">
                        <span className="vbar">
                          <i style={{ width: `${Math.round(d.score / d.max * 100)}%` }} />
                        </span>
                        <span className="mono tiny" style={{ width: 34, textAlign: 'right' }}>{nfmt(d.score)}/{nfmt(d.max)}</span>
                      </span>
                    </div>
                )}

                  <div className="divider" />
                  {verdict.evidence?.length > 0 &&
                <div className="evidence mb-3">
                      <div className="eyebrow">{tr("From your CV")}</div>
                      {verdict.evidence.map((e, i) =>
                  <div className="evidence-row" key={i}>
                          <span className="evidence-label">{e.label}</span>
                          <span className="evidence-detail">{serverText(e.detail)}</span>
                        </div>
                  )}
                    </div>
                }
                  <div className="eyebrow">{tr("Gates")}</div>
                  {verdict.gates.map((g) =>
                <div className={`gate gate-${g.status}`} key={g.id}>
                      <Icon name={GATE_ICON[g.status]} className="gate-icon" size={14} />
                      <span>
                        <span className="strong small">{tr(g.label)}</span>
                        <span className="dim small"> · {serverText(g.detail)}</span>
                      </span>
                    </div>
                )}
                </> :

              <Empty
                icon="target"
                title={tr("No score yet")}
                body={tr('Add targets to your profile and this posting gets scored against them.')}
                action={<Link className="btn btn-sm" to="/profile">{tr("Open profile")}</Link>} />

              }
            </div>
          </div>

          {verdict?.deep &&
          <div className="card card-pad">
              <div className="eyebrow">{tr("Second opinion ·")} {verdict.deep.model}</div>
              <div className="small mb-2">{serverText(verdict.deep.verdict)}</div>
              <ul style={{ paddingLeft: 16 }} className="small dim">
                {verdict.deep.reasons.map((r, i) => <li key={i} style={{ margin: '4px 0' }}>{serverText(r)}</li>)}
              </ul>
              {verdict.deep.questions?.length > 0 &&
            <>
                  <div className="eyebrow mt-3">{tr("Ask them")}</div>
                  <ul style={{ paddingLeft: 16 }} className="small dim">
                    {verdict.deep.questions.map((r, i) => <li key={i} style={{ margin: '4px 0' }}>{serverText(r)}</li>)}
                  </ul>
                </>
            }
            </div>
          }

          <div className="card card-pad">
            <div className="eyebrow">{tr("Your decision")}</div>
            <div className="grid grid-2 gap-2">
              {['saved', 'applied', 'interview', 'offer', 'rejected'].map((s) =>
              <button
                key={s}
                className={`btn btn-sm ${data.state === s ? 'btn-primary' : ''}`}
                onClick={() => setState(s)}
                disabled={!!busy}>
                
                  {stateLabel(s)}
                </button>
              )}
            </div>
            {applied && <p className="hint mt-2">{tr('Marked as {state}', { state: stateLabel(data.state).toLowerCase() })}{tr("— keep the note current so follow-ups write themselves.")}</p>}
            <div className="divider" />
            <label className="label" htmlFor="note">{tr("Private note")}</label>
            <textarea
              id="note"
              className="textarea mt-1"
              style={{ minHeight: 70 }}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onBlur={saveNote}
              placeholder={tr("Referral asked, recruiter name, salary discussed…")} />
            
          </div>

          <div className="card card-pad">
            <div className="eyebrow">{tr("Tools")}</div>
            <div className="grid" style={{ gap: 8 }}>
              <button className="btn btn-sm btn-block" onClick={deepScore} disabled={!!busy || !me?.llm}>
                {busy === 'score' ? tr("Asking…") : tr("Second opinion")}
              </button>
              {!me?.llm && <p className="hint">{tr("Requires a model key in Settings. Everything above works without one.")}</p>}
            </div>
            <div className="divider" />
            <div className="eyebrow">{tr("Seen on")}</div>
            <div className="flex gap-2 wrap">
              {data.sources.map((s) =>
              <a key={s.provider + s.url} className="tag tag-line" href={s.url} target="_blank" rel="noopener noreferrer">
                  <SourceTag source={s.label || s.provider} />
                </a>
              )}
            </div>
          </div>
        </aside>
      </div>

      <ApplicationPacket jobId={data.job.id} applyUrl={job.apply_url || job.canonical_url} ai={!!me?.llm} />
    </div>);

}


/** What the role actually pays, from the index itself: this company's own
 * postings beside every posting of the same role in the same country. The
 * posting's claimed number is laid against both. */
function SalaryTruth({ jobId }: {jobId: number;}) {
  const s = useApi<SalaryTruth>(`/api/jobs/${jobId}/salary`);
  const data = s.data;
  if (!data) return null;
  const mine = data.mine;
  const role = data.role[0];
  const co = data.company[0];
  if (!role && !co && !mine) return null;
  const aboveRole = mine && role && mine.currency === role.currency ? Math.round((mine.min + mine.max) / 2 - role.median) : null;
  return (
    <div className="card card-pad">
      <div className="eyebrow">{tr("Salary truth")}</div>
      <div className="grid" style={{ gap: 8 }}>
        {mine &&
        <div className="flex justify-between small">
            <span className="dim">{tr("This posting asks")}</span>
            <span className="mono">{range(mine)}</span>
          </div>
        }
        {co &&
        <div className="flex justify-between small">
            <span className="dim truncate" title={tr("Every posting at this company that carries a number")}>
              {tr('At this company ({n})', { n: nfmt(co.n) })}
            </span>
            <span className="mono">{`${kfmt(co.min)}–${kfmt(co.max)} ${co.currency}`}</span>
          </div>
        }
        {role &&
        <div className="flex justify-between small">
            <span className="dim truncate" title={tr('Middle half of every {word} posting in {currency} that carries a number', { word: tr(data.word), currency: role.currency })}>
              {tr('{word} roles here ({n})', { word: tr(data.word), n: nfmt(role.n) })}
            </span>
            <span className="mono">
              {`${kfmt(role.p25)}–${kfmt(role.p75)} ${role.currency}`}
              <span className="faint"> {tr("· mid")} {kfmt(role.median)}</span>
            </span>
          </div>
        }
        {!role && data.roleNote && <div className="tiny faint">{serverText(data.roleNote)}</div>}
        {aboveRole != null &&
        <div className="tiny" style={{ color: aboveRole >= 0 ? 'var(--sage)' : 'var(--amber)' }}>
            {aboveRole >= 0 ?
          tr('Asks {amount} {currency} above the local mid — check that it is real', { amount: kfmt(Math.abs(aboveRole)), currency: mine.currency }) :
          tr('Asks {amount} {currency} below the local mid — possible room to negotiate', { amount: kfmt(Math.abs(aboveRole)), currency: mine.currency })}
          </div>
        }
        {!mine && !data.roleNote && <div className="tiny faint">{tr("This posting publishes no number. The market rows still say what to ask for.")}</div>}
      </div>
    </div>);

}
