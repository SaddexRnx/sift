/**
 * Command line: `node server/src/cli.ts scan|doctor|providers|datasets`.
 * Runs the same code as the server, without the UI — useful for cron and for
 * checking a fresh box before pointing a domain at it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const cmd = process.argv[2] || 'doctor';

if (cmd === 'scan') {
  const { runScan, scanProgress, ensureSeeded } = await import('./core/scanner.ts');
  const { getDb } = await import('./db.ts');
  getDb();
  ensureSeeded();
  const scope = process.argv[3] || 'all';
  console.log(`scanning: ${scope}`);
  const timer = setInterval(() => {
    const p = scanProgress();
    process.stdout.write(
      `\r  ${p.providersDone}/${p.providersTotal} · ${p.found} found · ${p.inserted} new · ${p.duplicates} dupes · ${p.errors} err   `
    );
  }, 500);
  const res = await runScan({ scope });
  clearInterval(timer);
  console.log(`\n  ${res.started ? 'done' : `not started: ${res.reason}`}`);
  const db = getDb();
  const n = (db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as any).n;
  console.log(`  index now holds ${n.toLocaleString()} postings`);
  process.exit(0);
}


if (cmd === 'opportunities') {
  const { ingestOpportunities } = await import('./core/opportunities.ts');
  const { getDb } = await import('./db.ts');
  getDb();
  const res = await ingestOpportunities();
  const db = getDb();
  const n = (db.prepare("SELECT COUNT(*) AS n FROM opportunities WHERE kind = 'scholarship'").get() as any).n;
  console.log(` ${res.found} found · ${res.inserted} new · ${res.updated} refreshed · table holds ${n}`);
  if (res.failed.length) console.log(` failed: ${res.failed.join(', ')}`);
  process.exit(0);
}

if (cmd === 'backfill') {
  const { backfillFacts } = await import('./core/repair.ts');
  // `backfill --dry` only counts.
  const res = await backfillFacts({ dryRun: process.argv.includes('--dry') });
  console.log(`visa: ${res.yes} yes, ${res.no} no; level raised to senior: ${res.senior}`);
  process.exit(0);
}

if (cmd === 'dedupe') {
  const { dedupeCorpus } = await import('./core/repair.ts');
  // `dedupe --dry` only counts.
  const res = await dedupeCorpus({ dryRun: process.argv.includes('--dry') });
  console.log(`merged ${res.merged} duplicates (${res.byRole} same role on two boards, ${res.byLink} by apply link)`);
  process.exit(0);
}

if (cmd === 'repair') {
  const { repairDerived } = await import('./core/repair.ts');
  const res = repairDerived();
  console.log(`  repaired ${res.changed} of ${res.scanned} postings`);
  process.exit(0);
}

if (cmd === 'verify') {
  const { verifyJobs } = await import('./core/liveness.ts');
  const limit = Math.max(1, Math.min(500, Number(process.argv[3]) || 25));
  const res = await verifyJobs({ limit, onlyActive: !process.argv.includes('--all') });
  console.log(`  checked ${res.checked}: ${res.live} live, ${res.gone} gone, ${res.unknown} unknown`);
  for (const r of res.results.filter((x) => x.status === 'gone').slice(0, 20)) {
    console.log(`  gone  ${r.company} — ${r.title}\n        ${r.note}`);
  }
  process.exit(0);
}

if (cmd === 'discover') {
  const { discoverBoards } = await import('./providers/discover.ts');
  const query = process.argv.slice(3).join(' ').trim();
  if (!query) {
    console.log('usage: node server/src/cli.ts discover <company, domain, or careers URL>');
    process.exit(1);
  }
  const res = await discoverBoards(query);
  console.log(`  ${res.found.length} boards for "${query}"`);
  for (const b of res.found) console.log(`  ${b.ats.padEnd(16)} ${b.token.padEnd(28)} ${String(b.jobs).padStart(4)} jobs  ${b.careersUrl}`);
  process.exit(0);
}

if (cmd === 'open-boards') {
  const { syncOpenBoards } = await import('./providers/directory.ts');
  // `open-boards --dry` only counts.
  const res = await syncOpenBoards({ dryRun: process.argv.includes('--dry') });
  console.log(`  ${res.listed} boards listed · ${res.added} new (${res.named} with a company name)`);
  console.log('  ' + JSON.stringify(res.byAts));
  process.exit(0);
}

if (cmd === 'directory') {
  const { syncBoardDirectory, DIRECTORY_CREDIT } = await import('./providers/directory.ts');
  const limit = Math.max(0, Number(process.argv[3]) || 0);
  console.log(`importing boards from ${DIRECTORY_CREDIT}${limit ? ` (first ${limit})` : ''}`);
  const res = await syncBoardDirectory({ limit });
  console.log(`  parsed ${res.rows.toLocaleString()} readable boards`);
  console.log(`  imported ${res.inserted.toLocaleString()} new boards · ${res.existing.toLocaleString()} already present`);
  if (res.skipped) console.log(`  left ${res.skipped.toLocaleString()} for a later batch`);
  process.exit(0);
}

if (cmd === 'providers') {
  const { ALL_PROVIDERS } = await import('./providers/index.ts');
  for (const g of ['ats', 'feed'] as const) {
    console.log(`\n${g.toUpperCase()}`);
    for (const p of ALL_PROVIDERS.filter((p) => p.group === g))
      console.log(`  ${p.id.padEnd(20)} ${p.label.padEnd(24)} ${p.needsToken ? 'needs token' : 'public feed'}`);
  }
  process.exit(0);
}

if (cmd === 'doctor') {
  const { ALL_PROVIDERS } = await import('./providers/index.ts');
  const { getDb } = await import('./db.ts');
  const { ensureSeeded } = await import('./core/scanner.ts');
  const db = getDb();
  ensureSeeded();
  const checks: Array<[string, boolean | null, string]> = [];
  checks.push(['node version', Number(process.versions.node.split('.')[0]) >= 22, process.versions.node]);
  checks.push(['data directory', true, resolve(process.env.DATA_DIR || './data')]);
  checks.push(['database', true, `${(db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as any).n} postings`]);
  checks.push(['company boards', (db.prepare('SELECT COUNT(*) AS n FROM companies').get() as any).n > 0, `${(db.prepare('SELECT COUNT(*) AS n FROM companies').get() as any).n} companies`]);
  checks.push(['providers', true, `${ALL_PROVIDERS.length} adapters (${ALL_PROVIDERS.filter((p) => p.group === 'ats').length} ATS, ${ALL_PROVIDERS.filter((p) => p.group === 'feed').length} feeds)`]);
  checks.push(['UI build', existsSync(resolve(process.cwd(), 'web/dist/index.html')), 'web/dist']);
  checks.push(['model key', (process.env.LLM_API_KEY || db.prepare("SELECT value FROM settings WHERE key='llm_api_key'").get()) ? true : null, 'optional']);

  console.log('\n  Sift doctor\n  ---------------------------------------');
  for (const [label, ok, detail] of checks) {
    const mark = ok === null ? 'skip' : ok ? 'ok  ' : 'FAIL';
    console.log(`  ${mark}  ${label.padEnd(18)} ${detail}`);
  }
  console.log('');

  // Live probe: a config check cannot tell you a board went dark. This is the
  // check that catches a careers page changing its API shape.
  if (!process.argv.includes('--no-probe')) {
    const { mapLimit } = await import('./core/fetch.ts');
    const companies = db.prepare('SELECT * FROM companies WHERE enabled = 1').all() as any[];
    type Target = { provider: any; company: any; missing?: boolean };
    const targets: Target[] = ALL_PROVIDERS.flatMap((p: any) => {
      if (!p.needsToken) return [{ provider: p, company: null }];
      const mine = companies.filter((c) => c.ats === p.id);
      return mine.length ? mine.map((company) => ({ provider: p, company })) : [{ provider: p, company: null, missing: true }];
    });

    console.log(`  Probing ${targets.length} targets…\n`);
    const rows: string[] = [];
    let okCount = 0;
    let skipped = 0;
    await mapLimit(targets, 3, async ({ provider, company, missing }: Target) => {
      if (missing) {
        skipped++;
        rows.push(`  skip  ${String(provider.id).padEnd(16)} no company boards configured`);
        return;
      }
      const label = company ? `${provider.id} · ${company.name}` : provider.id;
      const t0 = Date.now();
      try {
        const jobs = await provider.fetch({ company: company || undefined, limit: 5, detailCap: 2 });
        okCount++;
        rows.push(`  ok    ${label.padEnd(34)} ${String(jobs.length).padStart(3)} jobs  ${Date.now() - t0}ms`);
      } catch (e: any) {
        rows.push(`  FAIL  ${label.padEnd(34)} ${String(e?.message || e).slice(0, 70)}`);
      }
    });
    for (const r of rows.sort()) console.log(r);
    console.log(`\n  ${okCount} answered · ${rows.length - okCount - skipped} failed · ${skipped} skipped`);
  }

  console.log('');
  process.exit(0);
}

console.log('usage: node server/src/cli.ts [scan <scope>|directory [n]|repair|dedupe|verify [n]|discover <query>|doctor|providers]');
