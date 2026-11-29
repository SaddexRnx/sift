import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { tr } from '../i18n.ts';
import { Icon } from '../ui.tsx';
import PublicFooter from '../components/PublicFooter.tsx';
import PublicHeader from '../components/PublicHeader.tsx';

function CodeBlock({ children, label }: { children: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className='install-code'>
      <div className='install-code-bar'>
        <span>{label}</span>
        <button type='button' onClick={copy} aria-label={tr('Copy command')}>
          <Icon name={copied ? 'check' : 'copy'} size={13} />{copied ? tr('Copied') : tr('Copy')}
        </button>
      </div>
      <pre><code>{children}</code></pre>
    </div>
  );
}

function InstallSection({ number, title, label, id, children }: { number: string; title: string; label: string; id: string; children: ReactNode }) {
  return (
    <section className='install-section' id={id}>
      <header className='install-section-head'>
        <span className='install-number'>{number}</span>
        <div>
          <p className='pub-kicker'>{label}</p>
          <h2>{title}</h2>
        </div>
      </header>
      <div className='install-section-body'>{children}</div>
    </section>
  );
}

const REPO = 'https://github.com/SaddexRnx/sift';
const REPO_PROFILE = 'https://github.com/SaddexRnx';

const CONFIG = [
  ['PORT', '4173', 'HTTP port.'],
  ['DATA_DIR', './data', 'Where sift.db lives. Back up this folder.'],
  ['REGISTRATION', 'open', 'open, invite, or closed. Close it after the first account if the box is public.'],
  ['ADMIN_EMAIL / ADMIN_PASSWORD', 'Required', 'Create the first admin on an empty database.'],
  ['SECURE_COOKIES', 'false', 'Set to true when the site is served over HTTPS.'],
  ['TRUST_PROXY', 'false', 'Trust X-Forwarded-For. Only behind a reverse proxy.'],
  ['API_KEY', 'Optional', 'Bearer token for read-only automation.'],
  ['SCAN_EVERY_HOURS', '6', 'Sweep cadence. 0 disables the scheduler.'],
  ['SCAN_PAGE_CAP', '2000', 'Maximum postings kept per provider per sweep.'],
  ['SCAN_CONCURRENCY', '6', 'Boards and feeds fetched at once.'],
  ['BOARDS_PER_SCAN', '1200', 'Company boards visited per sweep; the rest rotate.'],
];

const FAQ = [
  {
    q: 'Do I need a database server or SQL?',
    a: 'No. Sift uses node:sqlite, the SQLite build that ships inside Node. There is no Postgres or MySQL, no SQL server to install, no credentials and no connection string. The whole database is one file under DATA_DIR, created on first boot.',
  },
  {
    q: 'Do I need Docker or Python?',
    a: 'No. The quick start uses Node only. Docker is optional and useful when you want the app isolated in a container. Python is not used anywhere.',
  },
  {
    q: 'What does it run on?',
    a: 'Node 22.18 or newer, on macOS, Linux or Windows. A small VPS with about 1 GB of RAM and a few GB of disk is enough for a personal index. The SQLite file grows with the postings you keep.',
  },
  {
    q: 'How many people can use one instance?',
    a: 'As many accounts as you allow. The crawl is shared, so a second person does not crawl the same boards again. Each account keeps its own profile, scores, notes and pipeline. The public reading room needs no account at all.',
  },
  {
    q: 'Is there a hosted version?',
    a: 'No. Sift is self-hosted software. The reading room at /jobs is the public face of whichever instance you are reading. The private pipeline only exists when someone runs the server.',
  },
  {
    q: 'Do I need an AI key?',
    a: 'No. Gate rules, scoring, tailoring and the application workspace work locally without a model key. A key is optional, added in Settings → AI, and used only when you ask for a second opinion or a translated posting.',
  },
  {
    q: 'Can I import my own postings?',
    a: 'Yes. The app imports CSV, JSONL and NDJSON. The files stay on your machine like everything else; nothing is uploaded to a third party.',
  },
  {
    q: 'How do I update Sift?',
    a: 'Back up DATA_DIR, replace the source with the new version, run npm run setup again, then restart. Database migrations run on boot. Read the release notes before a major update.',
  },
];

export default function Install({ lang, onLang }: { lang: string; onLang: (lang: string) => void }) {
  useEffect(() => {
    document.title = tr('Install Sift') + ' · Sift';
  }, [lang]);

  return (
    <div className='landing public-page install-page'>
      <a className='skip-link' href='#main'>{tr('Skip to content')}</a>
      <PublicHeader lang={lang} onLang={onLang} current='install' />

      <main className='install-main' id='main' tabIndex={-1}>
        <section className='install-hero'>
          <div className='install-hero-copy'>
            <p className='pub-kicker'><span className='pub-kicker-rule' aria-hidden='true' />{tr('The manual')}</p>
            <h1>{tr('Install the engine.')}<br /><em>{tr('Keep the reading room free.')}</em></h1>
            <p className='install-deck'>
              {tr('This page is the technical half: the server, the database, the sweeps, the keys. If you only want to read offers and write to companies, use the public index. It needs none of this.')}
            </p>
            <div className='pub-actions'>
              <Link className='land-btn land-btn-primary' to='/jobs'>{tr('Browse open roles')}<Icon name='arrow-right' size={15} /></Link>
              <a className='land-btn land-btn-quiet' href={REPO} target='_blank' rel='noreferrer noopener'>{tr('View the source on GitHub')}<Icon name='external' size={14} /></a>
            </div>
            <p className='install-note'>
              <a href={REPO} target='_blank' rel='noreferrer noopener'>{REPO.replace('https://', '')}</a>
              {' · '}
              <a href={REPO_PROFILE} target='_blank' rel='noreferrer noopener'>{tr('by SaddexRnx')}</a>
            </p>
          </div>
          <aside className='install-spec' aria-label={tr('Requirements at a glance')}>
            <div className='install-spec-head'><span>{tr('The short version')}</span><span>{tr('No surprises')}</span></div>
            <div><span>{tr('Runtime')}</span><b>Node 22.18+</b></div>
            <div><span>{tr('Database')}</span><b>{tr('SQLite, built in')}</b></div>
            <div><span>{tr('Runtime dependencies')}</span><b>{tr('Zero')}</b></div>
            <div><span>{tr('Separate DB server')}</span><b>{tr('None')}</b></div>
            <div><span>{tr('Docker')}</span><b>{tr('Optional')}</b></div>
            <div><span>{tr('First account')}</span><b>{tr('Made in the app')}</b></div>
            <p>{tr('One process. One DATA_DIR. One file to back up.')}</p>
          </aside>
        </section>

        <nav className='install-toc' aria-label={tr('On this page')}>
          <a href='#requirements'>01 · {tr('Requirements')}</a>
          <a href='#quickstart'>02 · {tr('Quick start')}</a>
          <a href='#docker'>03 · {tr('Docker')}</a>
          <a href='#configuration'>04 · {tr('Configuration')}</a>
          <a href='#operations'>05 · {tr('Care and feeding')}</a>
          <a href='#install-faq'>06 · {tr('Questions')}</a>
        </nav>

        <InstallSection number='01' title={tr('What the box needs.')} label={tr('Requirements')} id='requirements'>
          <div className='install-two-col'>
            <div>
              <p className='install-lead'>
                {tr('Sift is deliberately small. It is a Node process and a SQLite file; there is no database server, no message queue, no Python, no build toolchain after setup.')}
              </p>
              <h3>{tr('Install Node')}</h3>
              <p>{tr('Install Node 22.18 or newer from nodejs.org, or use your package manager. Then check the version:')}</p>
              <CodeBlock label='terminal'>{'node --version\n# v22.18.0 or newer'}</CodeBlock>
              <p className='install-note'>{tr('Node 22.18 is the first release with the stable node:sqlite module Sift uses. Older Node will fail at boot, by design.')}</p>
            </div>
            <div className='install-mini-table'>
              <div><span>{tr('Operating system')}</span><b>{tr('Linux, macOS, Windows')}</b></div>
              <div><span>{tr('Memory')}</span><b>{tr('About 1 GB is plenty')}</b></div>
              <div><span>{tr('Disk')}</span><b>{tr('A few GB for the index')}</b></div>
              <div><span>{tr('Network')}</span><b>{tr('Outbound HTTPS for sweeps')}</b></div>
              <div><span>{tr('Browser')}</span><b>{tr('Any modern browser')}</b></div>
              <div><span>{tr('Root access')}</span><b>{tr('Not required, unless you choose it')}</b></div>
            </div>
          </div>
        </InstallSection>

        <InstallSection number='02' title={tr('From zero to the first sweep.')} label={tr('Quick start')} id='quickstart'>
          <p className='install-lead'>
            {tr('Run these from the folder where you want Sift to live. The whole codebase lives on GitHub; clone it, or star it to follow updates. Issues and pull requests are welcome. The setup step installs the build tools and compiles the web app; after that, the server itself has no runtime npm dependencies.')}
          </p>
          <CodeBlock label='terminal'>{`git clone ${REPO}.git sift
cd sift
npm run setup
npm start`}</CodeBlock>
          <ol className='install-steps'>
            <li>
              <span>1</span>
              <div>
                <h3>{tr('Open the door')}</h3>
                <p>{tr('Visit http://localhost:4173. The first launch asks you to create the first account. That account is the admin.')}</p>
              </div>
            </li>
            <li>
              <span>2</span>
              <div>
                <h3>{tr('Paste a CV, or skip it')}</h3>
                <p>{tr('A profile makes scoring useful, but the public reading room does not need one. You can also skip onboarding and use the raw index.')}</p>
              </div>
            </li>
            <li>
              <span>3</span>
              <div>
                <h3>{tr('Press Sweep everything')}</h3>
                <p>{tr('The first sweep reads the configured ATS boards and public feeds. It takes a few minutes and can yield thousands of postings. When it finishes, the same counts appear on the landing page.')}</p>
              </div>
            </li>
            <li>
              <span>4</span>
              <div>
                <h3>{tr('Let the scheduler keep it fresh')}</h3>
                <p>{tr('After boot the server checks whether a sweep is due. If it is, the first one starts about 30 seconds later. After that it repeats every six hours by default. Change SCAN_EVERY_HOURS, or set it to 0 to stop automatic sweeps.')}</p>
              </div>
            </li>
          </ol>
          <div className='install-callout'>
            <Icon name='info' size={17} />
            <p>{tr('If you only wanted to read offers, you can stop here: no clone, no terminal, no account. The public index is the same data with the private desk left out.')}</p>
          </div>
        </InstallSection>

        <InstallSection number='03' title={tr('Docker, if you want it.')} label={tr('Docker')} id='docker'>
          <div className='install-two-col'>
            <div>
              <p className='install-lead'>{tr('The container builds the frontend in a first stage and runs the same Node app. SQLite lives in a named volume at /data, so rebuilding the container does not lose the index.')}</p>
              <CodeBlock label='terminal'>{'docker compose up -d\n# then open http://localhost:4173'}</CodeBlock>
              <p>{tr('The compose file exposes two settings worth reading before the first start: REGISTRATION and ADMIN_EMAIL. Set a strong admin password if the box is reachable from the internet.')}</p>
            </div>
            <div className='install-mini-table'>
              <div><span>{tr('Image')}</span><b>node:24-alpine</b></div>
              <div><span>{tr('Data volume')}</span><b>/data</b></div>
              <div><span>{tr('Build')}</span><b>{tr('Multi-stage')}</b></div>
              <div><span>{tr('Compose file')}</span><b>docker-compose.yml</b></div>
              <div><span>{tr('Stop')}</span><b>docker compose down</b></div>
              <div><span>{tr('Backup')}</span><b>{tr('Copy the volume, or DATA_DIR')}</b></div>
            </div>
          </div>
        </InstallSection>

        <InstallSection number='04' title={tr('The settings that matter.')} label={tr('Configuration')} id='configuration'>
          <p className='install-lead'>{tr('Everything is optional and lives in .env; copy .env.example to start. Source keys belong to the machine. Model keys are added in Settings → AI and stored in the database, so a restart does not lose them.')}</p>
          <div className='install-table-wrap'>
            <table className='install-table'>
              <thead><tr><th>{tr('Variable')}</th><th>{tr('Default')}</th><th>{tr('What it does')}</th></tr></thead>
              <tbody>
                {CONFIG.map(([name, value, meaning]) => (
                  <tr key={name}><td><code>{name}</code></td><td>{value}</td><td>{tr(meaning)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className='install-two-col install-two-col-tight'>
            <div>
              <h3>{tr('Sources that need a key')}</h3>
              <p>{tr('The default adapters work without a key. Three optional sources switch on when you add credentials: France Travail, Adzuna and Jooble. Their environment variables are listed in .env.example.')}</p>
              <p className='install-note'>{tr('Board coverage is seeded from the StoreSignal ATS job boards directory, used under CC BY 4.0. Sift still fetches each posting from the company’s own board; the directory only supplies board names.')}</p>
            </div>
            <div>
              <h3>{tr('Behind HTTPS')}</h3>
              <p>{tr('Terminate TLS at a reverse proxy, set SECURE_COOKIES=true, and set TRUST_PROXY=true only if that proxy writes X-Forwarded-For. Do not expose the app over plain HTTP on a public network.')}</p>
            </div>
          </div>
        </InstallSection>

        <InstallSection number='05' title={tr('Keep it alive.')} label={tr('Care and feeding')} id='operations'>
          <div className='install-two-col'>
            <div>
              <h3>{tr('Back up the folder')}</h3>
              <p>{tr('Stop the process, then copy the whole DATA_DIR. That one folder holds the SQLite database and any uploaded files. There is no separate database dump and no external service to coordinate.')}</p>
              <h3>{tr('Updating')}</h3>
              <p>{tr('Back up first, replace the source, run npm run setup, then restart. Migrations run at boot and are designed to move an existing database forward.')}</p>
              <h3>{tr('If a sweep looks wrong')}</h3>
              <p>{tr('Open Sources. Each adapter has a health row with last success, yield, latency and failure class. A missing optional key shows as needs key, never as a failed sweep.')}</p>
            </div>
            <div className='install-checklist'>
              <h3>{tr('A sane first day')}</h3>
              <ul>
                <li><Icon name='check' size={14} />{tr('Set DATA_DIR outside the source folder.')}</li>
                <li><Icon name='check' size={14} />{tr('Create the first account, then close REGISTRATION.')}</li>
                <li><Icon name='check' size={14} />{tr('Put HTTPS in front before sharing the address.')}</li>
                <li><Icon name='check' size={14} />{tr('Run one sweep and check Sources for failures.')}</li>
                <li><Icon name='check' size={14} />{tr('Copy DATA_DIR somewhere safe once the index is warm.')}</li>
              </ul>
              <p className='install-note'>{tr('The public reading room inherits whatever the instance has indexed. Hide it or put it behind your own network if you do not want the addresses public.')}</p>
            </div>
          </div>
        </InstallSection>

        <InstallSection number='06' title={tr('The things people ask.')} label={tr('Questions')} id='install-faq'>
          <div className='install-faq'>
            {FAQ.map((item) => (
              <details key={item.q}>
                <summary>{tr(item.q)}<Icon name='plus' size={15} /></summary>
                <p>{tr(item.a)}</p>
              </details>
            ))}
          </div>
        </InstallSection>

        <section className='install-end'>
          <div>
            <p className='pub-kicker'>{tr('Two doors')}</p>
            <h2>{tr('Read first. Install only if you need the desk.')}</h2>
            <p>{tr('The public index needs no account. The private engine needs a terminal and a little patience. Both are honest about what they are.')}</p>
          </div>
          <div className='pub-actions'>
            <Link className='land-btn land-btn-primary' to='/jobs'>{tr('Browse open roles')}<Icon name='arrow-right' size={15} /></Link>
            <Link className='pub-text-link' to='/auth'>{tr('Sign in to an instance')}</Link>
          </div>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
