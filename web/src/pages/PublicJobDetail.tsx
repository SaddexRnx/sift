import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { money, timeAgo, useApi } from '../api.ts';
import { count, countryName, tr } from '../i18n.ts';
import { cleanLocation, Icon } from '../ui.tsx';
import type { PublicRole } from './PublicJobs.tsx';

type Contact = { kind: 'email' | 'linkedin' | 'name'; value: string };
type Source = { provider: string; url: string; label: string | null };
type DetailResponse = {
  job: PublicRole & { description: string; source_count: number };
  contacts: Contact[];
  sources: Source[];
  similar: { id: number; title: string; company: string; location: string | null; remote: number; posted_at: string | null; first_seen_at: string }[];
};

function safeUrl(url?: string | null) {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

function sourceLabel(source: string) {
  return source.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function levelLabel(level: string | null) {
  if (!level) return '';
  const labels: Record<string, string> = {
    intern: 'Intern', junior: 'Junior', mid: 'Mid-level', senior: 'Senior',
    lead: 'Lead', principal: 'Principal', director: 'Director', executive: 'Executive',
  };
  return tr(labels[level] || level);
}

function mailtoHref(email: string, job: DetailResponse['job']) {
  const subject = encodeURIComponent(tr('Question about {title}', { title: job.title }));
  const body = [
    tr('Hello,'),
    '',
    tr('I saw the {title} role at {company} in the Sift index and wanted to ask about it.', { title: job.title, company: job.company }),
    '',
    tr('Thank you,'),
  ].join(String.fromCharCode(10));
  return 'mailto:' + email + '?subject=' + subject + '&body=' + encodeURIComponent(body);
}

function Prose({ text }: { text: string }) {
  if (!text.trim()) {
    return <p className='pub-muted'>{tr('This board did not publish the body. Open the original to read it.')}</p>;
  }
  const blocks = text.split(/\n{2,}/).slice(0, 80);
  return (
    <div className='pub-prose'>
      {blocks.map((block, index) => {
        const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
        if (!lines.length) return null;
        const isList = lines.length > 1 && lines.every((line) => /^([•\-*–]|\d+\.)\s/.test(line));
        if (isList) {
          return <ul key={index}>{lines.map((line, i) => <li key={i}>{line.replace(/^([•\-*–]|\d+\.)\s+/, '')}</li>)}</ul>;
        }
        const first = lines[0];
        const looksHeading = lines.length === 1 && first.length < 90 && (/[:：]$/.test(first) || first === first.toUpperCase());
        if (looksHeading) return <h3 key={index}>{first.replace(/[:：]$/, '')}</h3>;
        return <p key={index}>{lines.join(String.fromCharCode(10))}</p>;
      })}
    </div>
  );
}

export default function PublicJobDetail({ id, lang }: { id: number; lang: string }) {
  const result = useApi<DetailResponse>(Number.isSafeInteger(id) && id > 0 ? '/api/public/jobs/' + id : null);
  const data = result.data;

  useEffect(() => {
    document.title = data ? data.job.title + ' · ' + data.job.company + ' · Sift' : tr('Open roles') + ' · Sift';
  }, [data, lang]);

  if (result.loading && !data) {
    return (
      <main className='pub-main pub-detail-main' id='main' tabIndex={-1}>
        <div className='pub-detail-loading' aria-busy='true'>
          <span /><span /><span /><span />
        </div>
      </main>
    );
  }

  if (result.error || !data) {
    return (
      <main className='pub-main pub-detail-main' id='main' tabIndex={-1}>
        <Link className='pub-back' to='/jobs'><Icon name='arrow-left' size={15} />{tr('All open roles')}</Link>
        <div className='pub-empty pub-empty-detail'>
          <Icon name='file' size={22} />
          <h1>{tr('This posting is not in the reading room.')}</h1>
          <p>{tr('It may have been removed, or the address may be mistyped. The rest of the index is still open.')}</p>
          <div className='pub-actions'>
            <Link className='land-btn land-btn-primary' to='/jobs'>{tr('Back to open roles')}</Link>
            <button type='button' className='pub-text-link' onClick={() => result.reload()}>{tr('Try again')}</button>
          </div>
        </div>
      </main>
    );
  }

  const job = data.job;
  const apply = safeUrl(job.apply_url) || safeUrl(job.canonical_url);
  const place = cleanLocation(job.location, job.country) || tr('Location not given');
  const pay = money(job.salary_min, job.salary_max, job.currency);
  const emails = data.contacts.filter((contact) => contact.kind === 'email');
  const linkedin = data.contacts.filter((contact) => contact.kind === 'linkedin');
  const published = job.posted_at || job.first_seen_at;

  return (
    <main className='pub-main pub-detail-main' id='main' tabIndex={-1}>
      <Link className='pub-back' to='/jobs'><Icon name='arrow-left' size={15} />{tr('All open roles')}</Link>

      {job.liveness === 'gone' && (
        <div className='pub-closed' role='status'><Icon name='clock' size={15} />{tr('This posting is marked closed in the index. The original may still be live.')}</div>
      )}

      <article className='pub-detail'>
        <header className='pub-detail-head'>
          <div className='pub-detail-company'>
            <span>{job.company}</span>
            <span className='pub-role-dot' aria-hidden='true'>·</span>
            <span>{sourceLabel(job.source)}</span>
          </div>
          <h1>{job.title}</h1>
          <div className='pub-detail-meta'>
            <span><Icon name='pin' size={15} />{place}</span>
            <span><Icon name='building' size={15} />{job.remote ? tr('Remote') : tr('On-site')}</span>
            {job.seniority && <span><Icon name='layers' size={15} />{levelLabel(job.seniority)}</span>}
            {pay && <span><Icon name='wallet' size={15} />{pay}</span>}
            <span><Icon name='clock' size={15} />{tr('Added {when}', { when: timeAgo(published) })}</span>
          </div>
          <div className='pub-detail-actions'>
            {apply && <a className='land-btn land-btn-primary' href={apply} target='_blank' rel='noreferrer noopener'>{tr('Open the original posting')}<Icon name='external' size={15} /></a>}
            {emails[0] && <a className='land-btn land-btn-quiet' href={mailtoHref(emails[0].value, job)}>{tr('Email the company')}<Icon name='mail' size={15} /></a>}
          </div>
        </header>

        <div className='pub-detail-grid'>
          <section className='pub-detail-body' aria-labelledby='posting-heading'>
            <div className='pub-section-line'>
              <h2 id='posting-heading'>{tr('The posting')}</h2>
              <span>{tr('Kept as published')}</span>
            </div>
            <Prose text={job.description} />
            {data.sources.length > 0 && (
              <div className='pub-sources'>
                <h2>{tr('Seen on')}</h2>
                <p>{count(data.sources.length, 'This role appears on {n} source.', 'This role appears on {n} sources.')}</p>
                <div className='pub-source-links'>
                  {data.sources.map((source) => {
                    const href = safeUrl(source.url);
                    if (!href) return null;
                    return <a key={source.url} href={href} target='_blank' rel='noreferrer noopener'>{source.label || sourceLabel(source.provider)}<Icon name='external' size={13} /></a>;
                  })}
                </div>
              </div>
            )}
          </section>

          <aside className='pub-detail-aside'>
            <section className='pub-side-card'>
              <p className='pub-kicker'>{tr('The next step')}</p>
              <h2>{tr('Go to the source.')}</h2>
              <p>{tr('The original posting has the application form, the team and the fine print. Sift only keeps the record of it.')}</p>
              {apply ? <a className='pub-side-link' href={apply} target='_blank' rel='noreferrer noopener'>{tr('Open original posting')}<Icon name='arrow-right' size={15} /></a> : <p className='pub-muted'>{tr('The source did not provide a link.')}</p>}
            </section>

            <section className='pub-side-card pub-contact-card'>
              <p className='pub-kicker'>{tr('Write to the company')}</p>
              <h2>{emails.length || linkedin.length ? tr('Say hello directly.') : tr('No public address.')}</h2>
              {emails.length > 0 ? (
                <>
                  <p>{tr('This address was published in the posting. The button opens a message in your own mail app; Sift does not send or store it.')}</p>
                  <div className='pub-contact-list'>
                    {emails.map((contact) => (
                      <a key={contact.value} href={mailtoHref(contact.value, job)} aria-label={tr('Email {email} about this role', { email: contact.value })}>
                        <Icon name='mail' size={15} /><span>{contact.value}</span>
                      </a>
                    ))}
                  </div>
                </>
              ) : linkedin.length > 0 ? (
                <>
                  <p>{tr('The posting names a public profile rather than an email. Open it and start a conversation there.')}</p>
                  <div className='pub-contact-list'>
                    {linkedin.map((contact) => {
                      const href = contact.value.startsWith('http') ? contact.value : 'https://' + contact.value;
                      return <a key={contact.value} href={href} target='_blank' rel='noreferrer noopener'><Icon name='external' size={15} /><span>{tr('Open the published profile')}</span></a>;
                    })}
                  </div>
                </>
              ) : (
                <p>{tr('This posting does not publish an email address. Use the original posting to apply or to find the company’s contact page.')}</p>
              )}
            </section>

            <section className='pub-side-card'>
              <p className='pub-kicker'>{tr('At a glance')}</p>
              <dl className='pub-facts'>
                <div><dt>{tr('Company')}</dt><dd>{job.company}</dd></div>
                <div><dt>{tr('Market')}</dt><dd>{job.country ? countryName(job.country, job.country) : place}</dd></div>
                <div><dt>{tr('Level')}</dt><dd>{levelLabel(job.seniority) || tr('Not stated')}</dd></div>
                <div><dt>{tr('Pay')}</dt><dd>{pay || tr('Not published')}</dd></div>
                <div><dt>{tr('Type')}</dt><dd>{job.employment_type || tr('Not stated')}</dd></div>
                <div><dt>{tr('Source')}</dt><dd>{sourceLabel(job.source)}</dd></div>
                <div><dt>{tr('Added')}</dt><dd>{timeAgo(published)}</dd></div>
              </dl>
            </section>
          </aside>
        </div>
      </article>

      {data.similar.length > 0 && (
        <section className='pub-similar' aria-labelledby='similar-heading'>
          <div className='pub-section-line'>
            <h2 id='similar-heading'>{tr('More from {company}', { company: job.company })}</h2>
            <Link to='/jobs'>{tr('All open roles')}<Icon name='arrow-right' size={14} /></Link>
          </div>
          <div className='pub-similar-list'>
            {data.similar.map((role) => (
              <Link key={role.id} to={'/jobs/' + role.id} className='pub-similar-role'>
                <span>{role.company}</span>
                <strong>{role.title}</strong>
                <em>{cleanLocation(role.location, job.country) || tr('Location not given')} · {role.remote ? tr('Remote') : tr('On-site')} · {timeAgo(role.posted_at || role.first_seen_at)}</em>
              </Link>
            ))}
          </div>
        </section>
      )}

      <p className='pub-detail-foot'>{tr('Sift is a public index first. An account adds a private reading pipeline; it is never required to read a role or contact a company.')}</p>
    </main>
  );
}
