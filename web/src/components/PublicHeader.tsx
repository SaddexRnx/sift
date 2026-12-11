import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LANGUAGES, tr } from '../i18n.ts';
import { Icon } from '../ui.tsx';
import { toggleMode, useTheme } from '../theme.ts';

function Mark() {
  return (
    <span className='land-mark' aria-hidden='true'>
      <i /><i /><i /><i /><i />
    </span>
  );
}

export default function PublicHeader({
  lang,
  onLang,
  current,
}: {
  lang: string;
  onLang: (lang: string) => void;
  current: 'jobs' | 'openings' | 'swipe' | 'likes' | 'install' | 'updates';
}) {
  const [open, setOpen] = useState(false);
  const burger = useRef<HTMLButtonElement>(null);
  const theme = useTheme();

  useEffect(() => {
    if (!open) return;
    const header = document.querySelector<HTMLElement>('.land-header');
    const focusable = header
      ? Array.from(header.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), select, [tabindex]:not([tabindex="-1"])')).filter((el) => el.offsetParent !== null)
      : [];
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        requestAnimationFrame(() => burger.current?.focus());
        return;
      }
      if (event.key !== 'Tab' || !focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey && (active === first || !header?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.documentElement.classList.add('land-menu-open');
    window.addEventListener('keydown', onKey);
    return () => {
      document.documentElement.classList.remove('land-menu-open');
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Off the landing page the marketing anchors (Method, Features, FAQ) point
  // back to sections the reader has left. Here the top bar gets them home and
  // keeps the two working doors in front of them.
  const links: Array<{ href: string; label: string; current?: boolean }> = [
    { href: '/', label: 'Home' },
    { href: '/jobs', label: 'Open roles', current: current === 'jobs' },
    { href: '/swipe', label: 'The deck', current: current === 'swipe' || current === 'likes' },
  { href: '/openings', label: 'Openings', current: current === 'openings' },
    { href: '/updates', label: 'Updates', current: current === 'updates' },
    { href: '/install', label: 'Install', current: current === 'install' },
  ];

  const primary = current === 'jobs'
    ? { to: '/install', label: 'Install' }
    : { to: '/jobs', label: 'Browse roles' };

  return (
    <>
      {open && <button type='button' tabIndex={-1} className='land-scrim' aria-label={tr('Close menu')} onClick={() => { setOpen(false); requestAnimationFrame(() => burger.current?.focus()); }} />}
      <header className='land-header public-header'>
        <Link className='land-brand' to='/' aria-label={tr('Sift home')}>
          <Mark />
          <span className='land-wordmark'>Sift</span>
          <span className='land-brand-note'>{tr('the public index')}</span>
        </Link>
        <button
          ref={burger}
          type='button'
          className='land-burger'
          aria-expanded={open}
          aria-controls='public-nav'
          onClick={() => setOpen((value) => !value)}
        >
          <Icon name={open ? 'x' : 'menu'} size={16} />
          <span className='sr-only'>{open ? tr('Close menu') : tr('Open menu')}</span>
        </button>
        <nav className={`land-nav${open ? ' is-open' : ''}`} id='public-nav' aria-label={tr('Main navigation')}>
          <div className='land-nav-links'>
            {links.map((link) => (
              <Link
                key={link.href}
                to={link.href}
                className={link.current ? 'is-current' : ''}
                onClick={() => setOpen(false)}
                aria-current={link.current ? 'page' : undefined}
              >
                {tr(link.label)}
              </Link>
            ))}
          </div>
          <div className='land-nav-tools'>
            <label className='land-lang'>
              <span className='sr-only'>{tr('Language')}</span>
              <select value={lang} onChange={(event) => onLang(event.target.value)} aria-label={tr('Language')}>
                {LANGUAGES.map((language) => <option key={language.code} value={language.code}>{language.native}</option>)}
              </select>
            </label>
            <button
              type='button'
              className='land-icon-btn'
              onClick={toggleMode}
              aria-label={theme.mode === 'dark' ? tr('Switch to light mode') : tr('Switch to dark mode')}
              title={theme.mode === 'dark' ? tr('Switch to light mode') : tr('Switch to dark mode')}
            >
              <Icon name={theme.mode === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
            <Link className='land-signin' to='/auth'>{tr('Sign in')}</Link>
            {primary && <Link className='land-btn land-btn-primary land-btn-sm' to={primary.to}>{tr(primary.label)}</Link>}
          </div>
        </nav>
      </header>
    </>
  );
}
