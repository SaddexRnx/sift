/**
 * Boot. Reads .env, opens the database, seeds the board list, starts the
 * scheduler, serves the API and the built UI on one port.
 */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

// Tiny .env reader — one less dependency on a machine we do not control.
const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    if (process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// A rejected promise nobody awaited must not take the index down with it. The
// request layer catches everything inside a handler; this catches the rest.
process.on('unhandledRejection', (reason) => {
  console.error('unhandled rejection:', reason);
});

const { router, bootstrapAdmin, ensureSeeded } = await import('./app.ts');
const { resolveUser } = await import('./auth.ts');
const { startScheduler, scanPhaseAt } = await import('./core/scanner.ts');
const { getDb, setting } = await import('./db.ts');
const { snapshot, refreshSnapshot } = await import('./core/snapshot.ts');

const PORT = Number(process.env.PORT || 4173);
const STATIC_DIR = resolve(process.cwd(), 'web/dist');

getDb();
ensureSeeded();
// The facets on every page come from one stored row; loading it here keeps the
// first request from paying for it.
snapshot();

const created = bootstrapAdmin();
if (created) {
  console.log(`\n  Admin account created\n  email:    ${created.email}\n  password: ${created.password}\n`);
}

router.setUserResolver((ctx) => resolveUser(ctx));
startScheduler();

// One thread serves every page, so a pause in the loop is a pause in the app.
// Half a second is normal; a couple of seconds is a page that gave up. Log it
// with the heap size, so "it froze for ten seconds" has a timestamp and a cause
// instead of a shrug. Set SIFT_LAG_MS=0 to silence it.
const lagLimit = Number(process.env.SIFT_LAG_MS ?? 1500);
if (lagLimit > 0) {
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    const drift = now - last - 500;
    if (drift >= lagLimit) {
      const heap = Math.round(process.memoryUsage().heapUsed / 1048576);
      const phase = scanPhaseAt(last);
      console.log(`[lag] event loop blocked ${drift}ms (heap ${heap}MB, ${phase})`);
    }
    last = now;
  }, 500).unref();
}

// Behind a reverse proxy on the same machine, set HOST=127.0.0.1.
const { port } = await router.listen(PORT, process.env.HOST || undefined);
// A sweep that died mid-run leaves the stored counts behind (an interrupted
// import is not a scan end). Refresh them a little after boot — not during it,
// and not while the first page is loading — so Today does not keep showing the
// index as it was before that sweep.
setTimeout(() => {
  try {
    refreshSnapshot();
  } catch (err) {
    console.error('snapshot refresh failed:', err);
  }
}, 20_000).unref();
const db = getDb();
const jobs = (db.prepare('SELECT COUNT(*) AS n FROM jobs').get() as any).n;
const users = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n;
const companies = (db.prepare('SELECT COUNT(*) AS n FROM companies').get() as any).n;

console.log(`
  Sift ${setting('seeded') ? '' : '(first run)'}
  ─────────────────────────────────────────────
  http://localhost:${port}          ${existsSync(STATIC_DIR) ? '' : ' (UI not built: npm run web:build)'}
  ${users} user${users === 1 ? '' : 's'} · ${jobs.toLocaleString()} postings · ${companies} company boards
  last scan: ${setting('last_scan_at') || 'queued in 30s'}
  data: ${resolve(process.env.DATA_DIR || './data')}/sift.db
`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    console.log('\n  closing.');
    try {
      getDb().close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
}
