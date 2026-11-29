/**
 * Resume themes.
 *
 * A theme is a set of typographic decisions, not a template: the same parsed CV
 * flows through all of them. Exported documents are strictly black on white —
 * no accent colour, no tinted bands, no paper texture — because a CV may be
 * printed, photocopied or parsed. All four stay in one text column with real headings,
 * because that is what survives an ATS parser and, more to the point, what a
 * person can read in eight seconds.
 */
import type { FontName } from './fonts.ts';
import type { Margins } from './writer.ts';

export type ResumeTheme = {
  id: string;
  label: string;
  blurb: string;
  page: 'A4' | 'LETTER';
  margins: Margins;
  body: FontName;
  bold: FontName;
  italic: FontName;
  head: FontName;
  size: { name: number; title: number; heading: number; role: number; body: number; meta: number };
  color: { ink: string; muted: string; accent: string; rule: string };
  /** Header band colour, or null for a plain header. */
  band: string | null;
  /** Text colour used inside the band. */
  bandInk: string;
  bandMuted: string;
  heading: 'rule' | 'accent' | 'plain';
  capsHeadings: boolean;
  nameTracking: number;
  leading: number;
  gap: { section: number; entry: number };
};

export const THEMES: ResumeTheme[] = [
  {
    id: 'paper',
    label: 'Paper',
    blurb: 'Newsreader serif, black ink, a fine rule. The house style. Strictly black and white.',
    page: 'A4',
    margins: { top: 52, right: 54, bottom: 50, left: 54 },
    body: 'Times-Roman',
    bold: 'Times-Bold',
    italic: 'Times-Italic',
    head: 'Times-Bold',
    size: { name: 25, title: 11.5, heading: 9.6, role: 11, body: 10.2, meta: 8.7 },
    color: { ink: '#111111', muted: '#4a4a4a', accent: '#111111', rule: '#b8b8b8' },
    band: null,
    bandInk: '#ffffff',
    bandMuted: '#eeeeee',
    heading: 'rule',
    capsHeadings: true,
    nameTracking: 0.4,
    leading: 1.34,
    gap: { section: 13, entry: 8 },
  },
  {
    id: 'graphite',
    label: 'Graphite',
    blurb: 'A black header band, white type, Helvetica body. Distinctive, still parses cleanly.',
    page: 'A4',
    margins: { top: 46, right: 52, bottom: 46, left: 52 },
    body: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    head: 'Helvetica-Bold',
    size: { name: 23, title: 10.6, heading: 9, role: 10.2, body: 9.7, meta: 8.3 },
    color: { ink: '#111111', muted: '#4a4a4a', accent: '#111111', rule: '#b8b8b8' },
    band: '#111111',
    bandInk: '#ffffff',
    bandMuted: '#eeeeee',
    heading: 'rule',
    capsHeadings: true,
    nameTracking: 0.5,
    leading: 1.33,
    gap: { section: 12, entry: 7 },
  },
  {
    id: 'classic',
    label: 'Classic',
    blurb: 'Times, black on white. The safest thing to hand a conservative employer.',
    page: 'A4',
    margins: { top: 56, right: 58, bottom: 52, left: 58 },
    body: 'Times-Roman',
    bold: 'Times-Bold',
    italic: 'Times-Italic',
    head: 'Times-Bold',
    size: { name: 22, title: 11, heading: 10, role: 10.6, body: 10.2, meta: 8.8 },
    color: { ink: '#000000', muted: '#444444', accent: '#000000', rule: '#b0b0b0' },
    band: null,
    bandInk: '#ffffff',
    bandMuted: '#dddddd',
    heading: 'rule',
    capsHeadings: true,
    nameTracking: 0.8,
    leading: 1.36,
    gap: { section: 14, entry: 8 },
  },
  {
    id: 'compact',
    label: 'Compact',
    blurb: 'Smaller type and tighter leading, for a long career that still has to fit two pages.',
    page: 'A4',
    margins: { top: 38, right: 42, bottom: 36, left: 42 },
    body: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    head: 'Helvetica-Bold',
    size: { name: 19, title: 9.8, heading: 8.6, role: 9.5, body: 9.1, meta: 7.8 },
    color: { ink: '#111111', muted: '#4a4a4a', accent: '#111111', rule: '#9c9c9c' },
    band: null,
    bandInk: '#ffffff',
    bandMuted: '#dddddd',
    heading: 'rule',
    capsHeadings: true,
    nameTracking: 0,
    leading: 1.26,
    gap: { section: 9, entry: 5 },
  },
];

export const DEFAULT_THEME = 'paper';

export function themeById(id?: string | null): ResumeTheme {
  const found = THEMES.find((t) => t.id === String(id || '').toLowerCase());
  return found || THEMES.find((t) => t.id === DEFAULT_THEME) || THEMES[0];
}

export function themeList() {
  return THEMES.map(({ id, label, blurb }) => ({ id, label, blurb }));
}
