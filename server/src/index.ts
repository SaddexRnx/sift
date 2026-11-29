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
const { startScheduler } = await import('./core/scanner.ts');
const { getDb, setting } = await import('./db.ts');

const PORT = Number(process.env.PORT || 4173);
const STATIC_DIR = resolve(process.cwd(), 'web/dist');

getDb();
ensureSeeded();

const created = bootstrapAdmin();
if (created) {
  console.log(`\n  Admin account created\n  email:    ${created.email}\n  password: ${created.password}\n`);
}

router.setUserResolver((ctx) => resolveUser(ctx));
startScheduler();

const { port } = await router.listen(PORT);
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
