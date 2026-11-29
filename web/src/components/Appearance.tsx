import { tr } from "../i18n.ts";import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Icon } from '../ui.tsx';
import { PALETTES, setMode, setPalette, useTheme } from '../theme.ts';

/** The full colourway catalogue. It lives on Settings so the desk can be
 * changed without hunting through a menu; the bar has a one-click shortcut
 * back to this card. */
export function Appearance() {
  const { palette, mode } = useTheme();
  const location = useLocation();
  const [announce, setAnnounce] = useState('');
  const active = PALETTES.find((p) => p.id === palette) || PALETTES[0];

  useEffect(() => {
    if (location.hash !== '#appearance') return;
    const frame = requestAnimationFrame(() => {
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document.getElementById('appearance')?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.hash]);

  const choose = (id: string, name: string) => {
    setPalette(id);
    setAnnounce(tr('{name}, {mode} mode', { name, mode: tr(mode === 'light' ? 'light' : 'dark') }));
  };

  const chooseMode = (next: 'light' | 'dark') => {
    setMode(next);
    setAnnounce(tr('{name}, {mode} mode', { name: active.name, mode: tr(next) }));
  };

  return (
    <section className="card appearance" id="appearance" aria-labelledby="appearance-title">
      <div className="appearance-head">
        <div>
          <div className="eyebrow">{tr("Appearance")}</div>
          <h2 className="appearance-title" id="appearance-title">{tr("Ten colorways, one desk.")}</h2>
          <p className="appearance-sub"> {tr("Hedgerow is the original: warm cream, forest ink, a clay pen. Every colorway has a daylight and an after-hours set.")} 

          </p>
        </div>
        <div className="mode-switch" role="group" aria-label={tr("Color mode")}>
          <button type="button" className={mode === 'light' ? tr("on") : ''} aria-pressed={mode === 'light'} onClick={() => chooseMode('light')}>
            <Icon name="sun" size={13} /> {tr("Light")} 
          </button>
          <button type="button" className={mode === 'dark' ? tr("on") : ''} aria-pressed={mode === 'dark'} onClick={() => chooseMode('dark')}>
            <Icon name="moon" size={13} /> {tr("Dark")} 
          </button>
        </div>
      </div>

      <div className="palette-grid" role="group" aria-label={tr("Colorway")}>
        {PALETTES.map((p) => {
          const selected = p.id === palette;
          return (
            <button
              key={p.id}
              type="button"
              className={`palette-card${selected ? ' sel' : ''}`}
              aria-pressed={selected}
              onClick={() => choose(p.id, p.name)}>
              
              <span className="palette-no">{p.no} · {tr(p.mood)}</span>
              <span className="palette-name">{p.name}</span>
              {p.id === 'hedgerow' && <span className="palette-default">{tr("Default")}</span>}
              <span className="palette-swatches" aria-hidden="true">
                {p.swatches.map((hex, i) => <i key={i} style={{ background: hex }} />)}
              </span>
              <span className="palette-note">{tr(p.note)}</span>
              {selected && <span className="palette-check" aria-hidden="true"><Icon name="check" size={9} /></span>}
            </button>);

        })}
      </div>

      <div className="appearance-foot">
        <span className="tiny faint">{tr("Every choice is remembered on this device. Nothing is sent to the server.")}</span>
      </div>
      <div className="sr-only" aria-live="polite">{announce}</div>
    </section>);

}