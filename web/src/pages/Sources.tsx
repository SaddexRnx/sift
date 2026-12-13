import { count, dfmt, nfmt, tr } from "../i18n.ts";import { useEffect, useState } from 'react';
import { api, timeAgo, useApi, useDebounced } from '../api.ts';
import { Empty, Icon, useToast } from '../ui.tsx';

type Health = {
  provider: string;label: string;group_name: string;last_ok_at: string | null;last_error: string | null;
  consecutive_failures: number;total_found: number;total_inserted: number;last_found: number;last_new: number;avg_ms: number;
};

const BOARD_PAGE = 50;

export default function Sources({ isAdmin }: {isAdmin: boolean;}) {
  const toast = useToast();
  const [boardQ, setBoardQ] = useState('');
  const [boardPage, setBoardPage] = useState(0);
  const dq = useDebounced(boardQ, 300);
  const { data, loading, reload } = useApi<any>(
    `/api/sources?q=${encodeURIComponent(dq)}&limit=${BOARD_PAGE}&offset=${boardPage * BOARD_PAGE}`,
    [dq, boardPage]
  );
  const [url, setUrl] = useState('');
  const [bulk, setBulk] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [scan, setScan] = useState<any>(null);
  const [dataset, setDataset] = useState('');
  const [datasetLimit, setDatasetLimit] = useState(5000);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<any[] | null>(null);

  const health: Health[] = data?.health || [];
  const catalog: Array<{id: string;note?: string;disabled?: boolean;env?: string[];blockedOn?: string[];}> = data?.catalog || [];
  const blocked = new Map(catalog.filter((c) => (c.blockedOn || []).length).map((c) => [c.id, c]));
  const companies: any[] = data?.companies || [];

  // Poll fast only while a sweep is running; idle polling every 1.5s was
  // competing with the page's own data request for no benefit.
  const scanRunning = !!scan?.running;
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const res = await api('/api/scan');
        if (alive) setScan(res.scan);
      } catch {/* ignore */}
      if (alive) timer = setTimeout(poll, scanRunning ? 1500 : 12000);
    };
    poll();
    return () => {alive = false;clearTimeout(timer);};
  }, [scanRunning]);

  useEffect(() => { setBoardPage(0); }, [dq]);

  const runScan = async (scope: string) => {
    setBusy('scan');
    try {
      const res = await api<any>('/api/scan', { method: 'POST', body: { scope } });
      toast.push(res.started ? tr('Sweep started') : res.reason || tr('Could not start'));
      setTimeout(reload, 2000);
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(null);
    }
  };

  const addCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('add');
    try {
      const res = await api<any>('/api/sources/companies', { method: 'POST', body: bulk ? { urls: url } : { url } });
      const added = res.added?.length || 1;
      const skipped = res.skipped?.length || 0;
      toast.push(
        added === 1 ?
        tr('Added {name} ({ats})', { name: res.company.name, ats: res.company.ats }) :
        skipped ? tr('Added {n} boards, {skipped} skipped', { n: nfmt(added), skipped: nfmt(skipped) }) : count(added, 'Added {n} board', 'Added {n} boards')
      );
      setUrl('');
      reload();
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(null);
    }
  };

  const importDataset = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('import');
    try {
      const res = await api<any>('/api/import', { method: 'POST', body: { source: dataset, limit: datasetLimit } });
      toast.push(tr('{new} new, {merged} merged from {format}', { new: nfmt(res.imported), merged: nfmt(res.merged), format: res.format }));
      setDataset('');
      reload();
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(null);
    }
  };

  const discover = async (add: boolean) => {
    const value = query.trim();
    if (!value) return;
    setBusy('discover');
    try {
      const res = await api<any>('/api/sources/discover', { method: 'POST', body: { query: value, add } });
      setFound(res.found || []);
      if (add) {
        toast.push(res.added?.length ? count(res.added.length, 'Added {n} board', 'Added {n} boards') : tr('Those boards are already tracked'));
        reload();
      } else if (!res.found?.length) {
        toast.push(tr('No board answered for that name — paste the careers URL instead'));
      }
    } catch (e: any) {
      toast.push(e.message);
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (c: any) => {
    try {
      await api(`/api/sources/companies/${c.id}`, { method: 'PUT', body: { enabled: c.enabled ? 0 : 1 } });
      reload();
    } catch (e: any) {
      toast.push(e.message);
    }
  };
  const remove = async (c: any) => {
    try {
      await api(`/api/sources/companies/${c.id}`, { method: 'DELETE' });
      toast.push(tr('Removed {name}', { name: c.name }));
      reload();
    } catch (e: any) {
      toast.push(e.message);
    }
  };

  const grouped: Record<string, Health[]> = {};
  for (const h of health) (grouped[h.group_name || 'other'] ||= []).push(h);

  return (
    <div className="content">
      <div className="page-head">
        <div>
          <h1 className="page-title">{tr("Sources")}</h1>
          <p className="page-sub">{tr("Where the postings come from, and whether each one still answers. A board that silently returns zero is the most expensive bug in this category.")}</p>
        </div>
        <div className="flex gap-2">
          <button className="btn" onClick={() => runScan('feeds')} disabled={busy === 'scan' || scan?.running}>
            <Icon name="refresh" size={14} /> {tr("Feeds only")} 
          </button>
          <button className="btn btn-primary" onClick={() => runScan('all')} disabled={busy === 'scan' || scan?.running}>
            <Icon name="play" size={14} /> {scan?.running ? tr("Sweeping…") : tr("Sweep everything")}
          </button>
        </div>
      </div>

      {scan?.running &&
      <div className="card card-pad mb-4" style={{ borderColor: 'var(--brass-line)' }}>
          <div className="flex justify-between items-center mb-2">
            <span className="small strong">{scan.current || tr("starting")}</span>
            <span className="mono small">{scan.providersDone}/{scan.providersTotal}</span>
          </div>
          <div className="vbar" style={{ width: '100%' }}>
            <i style={{ width: `${Math.round(scan.providersDone / Math.max(1, scan.providersTotal) * 100)}%`, background: 'var(--brass)' }} />
          </div>
          <div className="flex gap-4 mt-2 tiny mono faint">
            <span>{scan.found} {tr("found")}</span>
            <span style={{ color: 'var(--sage)' }}>{scan.inserted} {tr("new")}</span>
            <span>{scan.duplicates} {tr("merged")}</span>
            <span>{scan.errors} {tr("errors")}</span>
          </div>
        </div>
      }

      <div className="grid split-main">
        <div className="grid" style={{ gap: 14 }}>
          <div className="card">
            <div className="card-head">
              <span className="card-title">{tr("Board health")}</span>
              <span className="tiny faint">{health.length} {tr("adapters")}</span>
            </div>
            {loading ?
            <div className="pad-4"><div className="skeleton" style={{ height: 140 }} /></div> :

            <div className="scroll-x" role="region" aria-label={tr("Board health table")} tabIndex={0}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>{tr("Adapter")}</th>
                      <th className="num" title={tr("Postings returned by this adapter on the last sweep")}>{tr("Last found")}</th>
                      <th className="num" title={tr("Of those, new to the index")}>{tr("New")}</th>
                      <th className="num">{tr("Latency")}</th>
                      <th>{tr("Last ok")}</th>
                      <th>{tr("State")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {['ats', 'feed'].flatMap((g) => grouped[g] || []).map((h) => {
                    const failing = (h.consecutive_failures || 0) > 0;
                    return (
                      <tr key={h.provider}>
                          <td>
                            <div className="strong small">{h.label || h.provider}</div>
                            <div className="tiny faint mono">{h.provider}</div>
                            {(catalog.find((c) => c.id === h.provider)?.note || '').length > 0 &&
                          <div className="tiny faint" style={{ maxWidth: 320 }}>{catalog.find((c) => c.id === h.provider)!.note}</div>
                          }
                          </td>
                          <td className="num" title={tr('{n} seen across all sweeps', { n: nfmt(h.total_found || 0) })}>
                            {h.last_found || 0}
                          </td>
                          <td className="num">{h.last_new || 0}</td>
                          <td className="num">{h.avg_ms ? h.avg_ms >= 1000 ? (h.avg_ms / 1000).toFixed(1) + 's' : Math.round(h.avg_ms) + 'ms' : '…'}</td>
                          <td className="tiny faint nowrap">{h.last_ok_at ? timeAgo(h.last_ok_at) : tr("never")}</td>
                          <td>
                            {catalog.find((c) => c.id === h.provider)?.disabled ?
                          <span className="tag tag-line" title={catalog.find((c) => c.id === h.provider)?.note || ''}>{tr("retired")}</span> :
                          blocked.has(h.provider) ?
                          <span className="tag tag-line" title={tr('Set {keys} in .env and restart', { keys: (blocked.get(h.provider)!.blockedOn || []).join(', ') })}> {tr("needs key")} 

                          </span> :
                          failing ?
                          <span className="tag tag-amber" title={h.last_error || ''}>{h.consecutive_failures}{tr("× failing")}</span> :
                          h.last_ok_at ?
                          <span className="tag tag-sage tag-dot">{tr("healthy")}</span> :

                          <span className="tag tag-line">{tr("idle")}</span>
                          }
                          </td>
                        </tr>);

                  })}
                  </tbody>
                </table>
              </div>
            }
          </div>

          <div className="card">
            <div className="card-head">
              <span className="card-title">{tr("Company boards")}</span>
              <span className="tiny faint">{nfmt(data?.companyTotal ?? companies.length)} {tr("tracked")}</span>
            </div>
            <div className="flex gap-2 items-center" style={{ padding: '10px 14px' }}>
              <input
                className="input"
                value={boardQ}
                onChange={(e) => setBoardQ(e.target.value)}
                placeholder={tr("Search company, ATS or token")}
                aria-label={tr("Search company boards")} />
            </div>
            <div className="scroll-x" role="region" aria-label={tr("Company boards table")} tabIndex={0}>
              <table className="table">
                <thead>
                  <tr><th>{tr("Company")}</th><th>{tr("ATS")}</th><th>{tr("Token")}</th><th className="num">{tr("Postings")}</th><th>{tr("Last scan")}</th><th></th></tr>
                </thead>
                <tbody>
                  {companies.map((c) =>
                  <tr key={c.id} style={c.enabled ? undefined : { opacity: 0.45 }}>
                      <td className="strong small">{c.name}</td>
                      <td><span className="tag tag-line">{c.ats}</span></td>
                      <td className="mono tiny faint">{c.token}</td>
                      <td className="tiny faint">{nfmt(c.approx || 0)} {tr("postings")}</td>
                      <td className="tiny faint">{c.last_scan_at ? dfmt(new Date(c.last_scan_at), { year: 'numeric', month: 'short', day: 'numeric' }) : '…'}</td>
                      <td>
                        {c.can_edit &&
                        <div className="flex gap-1">
                          <button className="iconbtn" title={c.enabled ? tr("Disable") : tr("Enable")} onClick={() => toggle(c)}>
                            <Icon name={c.enabled ? 'check' : 'x'} size={14} />
                          </button>
                          <button className="iconbtn danger" title={tr("Remove")} onClick={() => remove(c)}>
                            <Icon name="trash" size={14} />
                          </button>
                        </div>}
                      </td>
                    </tr>
                  )}
                  {!companies.length &&
                  <tr><td colSpan={6} className="tiny faint" style={{ padding: 18 }}>{tr("No company boards yet.")}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            {((data?.companyTotal ?? 0) > BOARD_PAGE) &&
            <div className="flex justify-between items-center" style={{ padding: '10px 14px' }}>
              <span className="tiny faint mono">
                {boardPage * BOARD_PAGE + 1}–{Math.min((boardPage + 1) * BOARD_PAGE, data?.companyTotal ?? 0)} / {nfmt(data?.companyTotal ?? 0)}
              </span>
              <div className="flex gap-2">
                <button className="btn" disabled={boardPage === 0} onClick={() => setBoardPage((p) => Math.max(0, p - 1))}>{tr("Previous")}</button>
                <button className="btn" disabled={(boardPage + 1) * BOARD_PAGE >= (data?.companyTotal ?? 0)} onClick={() => setBoardPage((p) => p + 1)}>{tr("Next")}</button>
              </div>
            </div>
            }
          </div>
        </div>

        <div className="grid" style={{ gap: 14 }}>
          <div className="card card-pad">
            <div className="eyebrow">{tr("Add a company")}</div>
            <p className="hint mb-3">{tr("Paste any careers URL. Sift recognises Greenhouse, Ashby, Lever, Workable, SmartRecruiters, Recruitee, Teamtailor, BambooHR, Breezy, Personio and Workday from the page itself.")}</p>
            <form onSubmit={addCompany}>
              {bulk ?
              <textarea
                className="input mono"
                aria-label={tr("Careers URLs, one per line")}
                rows={5}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={tr("https://boards.greenhouse.io/acme\nhttps://jobs.ashbyhq.com/other\nhttps://acme.recruitee.com")}
                required /> :


              <input className="input" aria-label={tr("Careers page URL")} value={url} onChange={(e) => setUrl(e.target.value)} placeholder={tr("https://company.com/careers")} required />
              }
              <button type="submit" className="btn btn-primary btn-block mt-2" disabled={busy === 'add'}>
                {busy === 'add' ? tr("Detecting…") : bulk ? tr("Detect and add all") : tr("Detect and add")}
              </button>
              <button type="button" className="btn btn-ghost btn-block btn-sm mt-2" onClick={() => {setBulk(!bulk);setUrl('');}}>
                {bulk ? tr("Add one instead") : tr("Paste a list instead")}
              </button>
            </form>

            <div className="discover-block">
              <div className="eyebrow">{tr("Or search by name")}</div>
              <p className="hint">{tr("If the careers page is rendered in the browser, there is nothing to detect. Sift asks the boards themselves — Greenhouse, Ashby, Lever, Workable, SmartRecruiters, Recruitee — which company token they know.")}</p>
              <div className="flex gap-2">
                <input
                  className="input"
                  value={query}
                  onChange={(e) => {setQuery(e.target.value);setFound(null);}}
                  onKeyDown={(e) => {if (e.key === 'Enter') {e.preventDefault();discover(false);}}}
                  placeholder={tr("company name, domain, or careers URL")}
                  aria-label={tr("Company to search for")} />
                
                <button type="button" className="btn" onClick={() => discover(false)} disabled={busy === 'discover' || !query.trim()}>
                  {busy === 'discover' ? tr("Looking…") : tr("Find boards")}
                </button>
              </div>
              {found && found.length > 0 &&
              <div className="discover-results">
                  {found.map((board) =>
                <a key={`${board.ats}-${board.token}`} href={board.careersUrl} target="_blank" rel="noopener noreferrer" className="discover-row">
                      <span className="tag tag-line">{board.ats}</span>
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span className="strong small" style={{ display: 'block' }}>{board.name}</span>
                        <span className="tiny faint">{board.token} · {nfmt(board.jobs)} {tr("open postings")}</span>
                      </span>
                      <Icon name="external" size={13} />
                    </a>
                )}
                  {isAdmin && <button type="button" className="btn btn-sm btn-primary mt-2" onClick={() => discover(true)} disabled={busy === 'discover'}>
                    {busy === 'discover' ? tr("Adding…") : count(found.length, 'Add all {n} board', 'Add all {n} boards')})
                  </button>}
                </div>
              }
              {found && found.length === 0 && <p className="tiny faint mt-2">{tr("No board answered for “")}{query}{tr("”. Paste the careers URL above and Sift will read the page instead.")}</p>}
            </div>
          </div>

          <div className="card card-pad">
            <div className="eyebrow">{tr("Import a dataset")}</div>
            <p className="hint mb-3"> {tr("JSONL, JSON or CSV — the merged public dumps. Rows go through the same dedupe, so an overlap enriches an existing posting instead of duplicating it.")} 

            </p>
            <form onSubmit={importDataset}>
              <input className="input" aria-label={tr("Dataset URL or path")} value={dataset} onChange={(e) => setDataset(e.target.value)} placeholder={tr("https://…/jobs.jsonl  or  ./export.csv")} required />
              <div className="flex gap-2 mt-2">
                <input
                  className="input mono"
                  type="number"
                  min={100}
                  max={100000}
                  value={datasetLimit}
                  onChange={(e) => setDatasetLimit(Number(e.target.value))}
                  aria-label={tr("Rows to import")} />
                
                <button type="submit" className="btn btn-primary" disabled={busy === 'import'} style={{ flex: '0 0 auto' }}>
                  {busy === 'import' ? tr("Importing…") : tr("Import")}
                </button>
              </div>
              <span className="hint">{tr("Capped at 48 MB per import. Field names are auto-detected.")}</span>
            </form>
          </div>

          <div className="card card-pad">
            <div className="eyebrow">{tr("Recent sweeps")}</div>
            <div className="grid" style={{ gap: 8 }}>
              {(data?.runs || []).slice(0, 6).map((r: any) =>
              <div key={r.id} className="flex justify-between small">
                  <span className="dim">
                    {dfmt(new Date(r.started_at), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    <span className="faint"> · {r.provider}</span>
                  </span>
                  <span className="mono tiny">
                    <span style={{ color: 'var(--sage)' }}>+{r.inserted}</span>
                    <span className="faint"> / {r.found}</span>
                  </span>
                </div>
              )}
              {!data?.runs?.length && <span className="tiny faint">{tr("Nothing yet. First sweep runs automatically.")}</span>}
            </div>
          </div>

          {!isAdmin && <p className="hint">{tr("Adding boards and running sweeps shares the index with everyone on this instance.")}</p>}
        </div>
      </div>
    </div>);

}