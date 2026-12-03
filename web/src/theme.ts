/** The ten colorways, and the one place the document's palette is changed.
 *
 * The CSS in almanac.css owns the actual colours; this module only names the
 * choices, remembers them per browser, and flips two data attributes. Keeping
 * the store outside React means a route chunk never has to be reloaded to
 * repaint the shell.
 */
import { useSyncExternalStore } from 'react';

export type Mode = 'light' | 'dark';

export type Palette = {
  id: string;
  no: string;
  name: string;
  note: string;
  mood: string;
  swatches: readonly [string, string, string, string, string];
};

export const PALETTES: readonly Palette[] = [
  { id: 'hedgerow', no: '01', name: 'Hedgerow', mood: 'warm paper', note: 'Warm cream, forest ink, a clay pen. The original.', swatches: ['#f4eee1', '#24332b', '#a3472f', '#52705a', '#c99539'] },
  { id: 'tidewater', no: '02', name: 'Tidewater', mood: 'cool marine', note: 'Sea glass and wet slate; a green-blue hush.', swatches: ['#edf1ec', '#1f2f2c', '#2f6f6a', '#4f7a5c', '#c08b3e'] },
  { id: 'adobe', no: '03', name: 'Adobe', mood: 'desert clay', note: 'Sun-baked clay, earthen ink, a desert noon.', swatches: ['#f4e7d6', '#33251c', '#b0522f', '#6d7350', '#c98d3f'] },
  { id: 'orchard', no: '04', name: 'Orchard', mood: 'green orchard', note: 'Pale leaf, windfall apple, a late-summer ledger.', swatches: ['#eff0df', '#28311f', '#a4492c', '#5c7a3f', '#c9a13c'] },
  { id: 'honeycomb', no: '05', name: 'Honeycomb', mood: 'golden wax', note: 'Beeswax paper, dark comb, a warm gold rule.', swatches: ['#f2ecdd', '#1f1b13', '#8f681b', '#5f6a42', '#d2a53e'] },
  { id: 'rosewood', no: '06', name: 'Rosewood', mood: 'dusty rose', note: 'Old rose, umber ink, a quiet, dusty warmth.', swatches: ['#f6eae4', '#342421', '#983b3a', '#60705a', '#c68c4a'] },
  { id: 'buttermilk', no: '07', name: 'Buttermilk', mood: 'pale butter', note: 'Butter paper, coffee ink, a slow morning.', swatches: ['#f7f0d8', '#302a18', '#8a5a2b', '#6b7a45', '#cfa53c'] },
  { id: 'slate-straw', no: '08', name: 'Slate & Straw', mood: 'gray field', note: 'Cool stone, dry straw, a field-notebook gray.', swatches: ['#eceee8', '#232b2b', '#97701f', '#4f6a5e', '#c9a34a'] },
  { id: 'harbor', no: '09', name: 'Harbor', mood: 'harbor blue', note: 'Harbor fog, deep water, a weathered blue.', swatches: ['#edf0f1', '#1e2b35', '#32576b', '#56755f', '#b98a3f'] },
  { id: 'night-desk', no: '10', name: 'Night Desk', mood: 'after hours', note: 'A lamp on a dark desk; the original after hours.', swatches: ['#111a16', '#ece4d3', '#e08a5f', '#9dc0a3', '#d8b061'] },
] as const;

export const DEFAULT_PALETTE = 'harbor';
export const DEFAULT_MODE: Mode = 'light';

// Versioned once so every existing browser lands on the new default;
// choices made after this point are still remembered per device.
const KEY_PALETTE = 'sift:palette:v2';
const KEY_MODE = 'sift:mode';

type ThemeState = { palette: string; mode: Mode };

const known = (id: string) => PALETTES.some((p) => p.id === id);

function readStore(): ThemeState {
  let palette = DEFAULT_PALETTE;
  let mode: Mode = DEFAULT_MODE;
  try {
    const storedPalette = localStorage.getItem(KEY_PALETTE);
    if (storedPalette && known(storedPalette)) palette = storedPalette;
    const storedMode = localStorage.getItem(KEY_MODE);
    if (storedMode === 'light' || storedMode === 'dark') mode = storedMode;
  } catch {
    /* private mode, or storage disabled — defaults still work */
  }
  return { palette, mode };
}

let state = readStore();
const listeners = new Set<() => void>();

function paint(next: ThemeState, animate: boolean) {
  const set = () => {
    const root = document.documentElement;
    root.dataset.palette = next.palette;
    root.dataset.theme = next.mode;
    // Let the browser chrome follow the desk, not the old hard-coded black.
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const bg = getComputedStyle(root).getPropertyValue('--ink-0').trim();
      if (bg) meta.setAttribute('content', bg);
    }
  };
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (animate && !reduced && 'startViewTransition' in document) {
    // A palette change is a change of light, not a page change. Crossfade the
    // document once; older browsers simply swap.
    (document as any).startViewTransition(set);
  } else {
    set();
  }
}

export function initTheme() {
  paint(state, false);
}

export function getTheme() {
  return state;
}

export function subscribeTheme(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function commit(next: ThemeState) {
  state = next;
  try {
    localStorage.setItem(KEY_PALETTE, next.palette);
    localStorage.setItem(KEY_MODE, next.mode);
  } catch {
    /* the visual change still applies for this session */
  }
  paint(next, true);
  listeners.forEach((listener) => listener());
}

export function setPalette(id: string) {
  if (!known(id) || id === state.palette) return;
  commit({ ...state, palette: id });
}

export function setMode(mode: Mode) {
  if (mode === state.mode) return;
  commit({ ...state, mode });
}

export function toggleMode() {
  setMode(state.mode === 'dark' ? 'light' : 'dark');
}

export function useTheme() {
  return useSyncExternalStore(subscribeTheme, getTheme, getTheme);
}