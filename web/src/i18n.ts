/**
 * The interface has two voices: English and French. Every visible sentence is
 * written by a person, not passed through a word-for-word translator — the
 * dictionary below is the whole language, not a fallback layer over English.
 *
 * Static JSX is wrapped in tr() at build time; changing language re-renders the
 * tree and calls tr() again. Job postings are translated separately, only when
 * the reader asks for it and a model key exists.
 */
import { fr } from './locales/fr.ts';

export type Lang = 'en' | 'fr';

export const LANGUAGES: Array<{ code: Lang; name: string; native: string }> = [
  { code: 'en', name: 'English', native: 'English' },
  { code: 'fr', name: 'French', native: 'Français' },
];

const STORAGE_KEY = 'sift:lang';
const SUPPORTED = new Set<string>(LANGUAGES.map((l) => l.code));

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && SUPPORTED.has(value);
}

function stored(): Lang {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (isLang(value)) return value;
  } catch {
    /* private mode and embedded browsers can refuse storage */
  }
  return 'en';
}

let current: Lang = stored();

export function getLocale(): Lang {
  return current;
}

export function setLocale(lang: Lang): void {
  current = isLang(lang) ? lang : 'en';
  try {
    localStorage.setItem(STORAGE_KEY, current);
  } catch {
    /* the page still changes language for this visit */
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = current;
    document.documentElement.dir = 'ltr';
  }
}

/** Prose dashes read like machine copy. Keep the placeholder dash, but let
 * sentences breathe with a comma instead. */
function softenDashes(value: string): string {
  if (value.trim() === '—') return '…';
  return value
    .replace(/\s*—\s*/g, ', ')
    .replace(/^,\s*/, '')
    .replace(/,\s*([.!?;:])/g, '$1');
}

/** Translate one source sentence. Unknown strings stay in English on purpose:
 * a half-invented sentence is worse than a familiar English one. */
export function tr(source: string, vars?: Record<string, string | number>): string {
  const raw = current === 'fr' ? fr[source] ?? source : source;
  const text = softenDashes(raw);
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole));
}

/** Numbers and dates follow the interface language, not the browser's. */
const LANGUAGE_FR: Record<string, string> = {
  german: 'allemand', english: 'anglais', french: 'français', spanish: 'espagnol',
  italian: 'italien', dutch: 'néerlandais', portuguese: 'portugais', polish: 'polonais',
  arabic: 'arabe', turkish: 'turc', russian: 'russe', chinese: 'chinois', japanese: 'japonais'
};

const LEVEL_FR: Record<string, string> = {
  intern: 'stagiaire', junior: 'junior', mid: 'confirmé', senior: 'senior',
  staff: 'staff', lead: 'lead', principal: 'principal', exec: 'direction'
};

const frLang = (name: string) => LANGUAGE_FR[name.trim().toLowerCase()] || name;
const frLevel = (name: string) => LEVEL_FR[name.trim().toLowerCase()] || tr(name);
const frDuration = (value: string) => value.
  replace(/^(\d+) days?$/, '$1 jours').
  replace(/^(\d+) months?$/, '$1 mois');

/** Server-generated verdict and ghost copy is written in English so it can be
 * tested in one place. These patterns carry the same meaning into French
 * without pretending to be a general translator. */
export function serverText(text: string): string {
  if (!text) return text;
  if (current !== 'fr') return softenDashes(text);
  const exact = fr[text];
  if (exact) return softenDashes(exact);
  const table: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
    [/^A sweep just ran\. Try again in (\d+)s\.$/, (m) => `Un balayage vient de se terminer. Réessayez dans ${m[1]} s.`],
    [/^(.+) required, not on your profile$/, (m) => `${frLang(m[1])} requis, absent de votre profil`],
    [/^(.+): posting asks (.+), you list (.+)$/, (m) => `${frLang(m[1])} : l’offre demande ${m[2] === 'fluent' ? 'courant' : 'professionnel'}, vous indiquez ${frLevel(m[3])}`],
    [/^Remote but restricted: (.+)$/, (m) => `Télétravail mais restreint : ${m[1]}`],
    [/^Remote in (.+) — outside the countries you chose \((.+)\)$/, (m) => `Télétravail en ${m[1]} — hors des pays choisis (${m[2]})`],
    [/^Remote, country not stated — switch Remote to "Anywhere" to see these$/, () => 'Télétravail, pays non précisé — passez le télétravail à « Partout » pour les voir'],
    [/^Remote in (.+)$/, (m) => `Télétravail en ${m[1]}`],
    [/^Remote, country not stated$/, () => 'Télétravail, pays non précisé'],
    [/^Cannot confirm (.+) is in (.+)$/, (m) => `Impossible de confirmer que ${m[1] === 'this location' ? 'ce lieu' : m[1]} se trouve en ${m[2]}`],
    [/^Country unclear \((.+)\)$/, (m) => `Pays incertain (${m[1] === 'no location' ? 'lieu non précisé' : m[1]})`],
    [/^Open to (.+)$/, (m) => `Ouvert à ${m[1]}`],
    [/^(.+) is outside your list \((.+)\)$/, (m) => `${m[1]} est hors de votre liste (${m[2]})`],
    [/^(.+) is below your level$/, (m) => `${frLevel(m[1])} est en dessous de votre niveau`],
    [/^(.+) is a stretch$/, (m) => `${frLevel(m[1])} est ambitieux`],
    [/^(.+) is far above (.+)$/, (m) => `${frLevel(m[1])} est bien au-dessus de ${frLevel(m[2])}`],
    [/^Asks (\d+)\+ years; your CV has no dated history$/, (m) => `Demande ${m[1]}+ ans ; votre CV n’a pas d’historique daté`],
    [/^Asks (\d+)\+,.+ shows (\d+)$/, (m) => `Demande ${m[1]}+, votre CV en montre ${m[2]}`],
    [/^Contains "(.+)"$/, (m) => `Contient « ${m[1]} »`],
    [/^your CV, line (\d+): "(.+)"$/, (m) => `votre CV, ligne ${m[1]} : « ${m[2]} »`],
    [/^(\d+) of your skills appear in the posting, but none are confirmed by your CV text$/, (m) => `${m[1]} de vos compétences figurent dans l’offre, mais aucune n’est confirmée par votre CV`],
    [/^(\d+)\/(\d+) in the posting(?:, (\d+) confirmed by your CV)?$/, (m) => `${m[1]}/${m[2]} dans l’offre${m[3] ? `, ${m[3]} confirmées par votre CV` : ''}`],
    [/^(\d+) matching title terms$/, (m) => `${m[1]} termes de titre en commun`],
    [/^No title overlap with your targets$/, () => 'Aucun terme de titre en commun avec vos cibles'],
    [/^Add skills to profile$/, () => 'Ajoutez des compétences à votre profil'],
    [/^(\d+)k meets your floor$/, (m) => `${m[1]}k atteint votre plancher`],
    [/^Range straddles your floor$/, () => 'La fourchette encadre votre plancher'],
    [/^Below your floor$/, () => 'Sous votre plancher'],
    [/^Published, but you set no floor to compare it to$/, () => 'Publié, mais vous n’avez fixé aucun plancher'],
    [/^No date$/, () => 'Sans date'],
    [/^(\d+)d old$/, (m) => `il y a ${m[1]} j`],
    [/^Posting says no sponsorship$/, () => 'L’offre indique aucun parrainage'],
    [/^Mentions sponsorship\/relocation$/, () => 'Mentionne un parrainage ou une relocation'],
    [/^No mention of sponsorship$/, () => 'Aucune mention de parrainage'],
    [/^No explicit years$/, () => 'Aucun nombre d’années explicite'],
    [/^Not stated$/, () => 'Non précisé'],
    [/^No excluded terms$/, () => 'Aucun terme exclu'],
    [/^No contact name in the posting, so the greeting is addressed to the team\. Replace it if you find the recruiter\.$/, () => 'Aucun nom de contact dans l’offre : la formule s’adresse à l’équipe. Remplacez-la si vous trouvez le recruteur.'],
    [/^The posting asks for (.+) — none of it is evidenced in the CV\. Do not add it to the email without a line to back it\.$/, (m) => `L’offre demande ${m[1]} — rien de tout cela n’est attesté dans le CV. Ne l’ajoutez pas à l’e-mail sans une ligne pour le prouver.`],
    [/^Not evidenced anywhere in your CV: (.+)\. Either add a line to the CV that proves it, or leave it out of the letter — do not claim it\.$/, (m) => `Non attesté dans votre CV : ${m[1]}. Ajoutez une ligne qui le prouve, ou laissez-le hors de la lettre — ne le revendiquez pas.`],
    [/^Your CV already uses this job's title vocabulary \((.+)\) — lead with it\.$/, (m) => `Votre CV reprend déjà le vocabulaire du titre (${m[1]}) — mettez-le en avant.`],
    [/^Your CV titles do not repeat "(.+)"\. Use the posting's words in your summary, not new ones\.$/, (m) => `Vos intitulés ne reprennent pas « ${m[1]} ». Utilisez les mots de l’offre dans votre résumé, pas de nouveaux mots.`],
    [/^Dated history reads as (\d+) years of experience; the scorer uses that figure, not a guess\.$/, (m) => `L’historique daté indique ${m[1]} ans d’expérience ; le scoreur utilise ce chiffre, pas une estimation.`],
    [/^(\d+) characters read back from the PDF; every word is selectable\.$/, (m) => `${m[1]} caractères relus depuis le PDF ; chaque mot est sélectionnable.`],
    [/^"(.+)" appears at the top\.$/, (m) => `« ${m[1]} » apparaît en haut.`],
    [/^(\d+) date ranges? found, so a parser can place each role in time\.$/, (m) => `${m[1]} plage${m[1] === '1' ? '' : 's'} de dates trouvée${m[1] === '1' ? '' : 's'}, un analyseur peut situer chaque poste dans le temps.`],
    [/^(\d+) bullet lines, each one a single claim\.$/, (m) => `${m[1]} lignes à puces, chacune une seule affirmation.`],
    [/^(\d+) pages?\.$/, (m) => `${m[1]} page${m[1] === '1' ? '' : 's'}.`],
    [/^(\d+) pages\. Cut the oldest roles or switch to the Compact theme\.$/, (m) => `${m[1]} pages. Retirez les postes les plus anciens ou passez au thème Compact.`],
    [/^(\d+) KB, standard fonts, no images — nothing here needs to be downloaded to be read\.$/, (m) => `${m[1]} Ko, polices standard, aucune image — rien à télécharger pour être lu.`],
    [/^(\d+) of (\d+) named skills appear in the document(?:; missing (.+))?\.$/, (m) => `${m[1]} des ${m[2]} compétences nommées figurent dans le document${m[3] ? ` ; manquantes : ${m[3]}` : ''}.`],
    [/^Posted elsewhere about (.+) before it reached this board\. The body is usually copied verbatim from an older listing — the seat may be long filled\.$/, (m) => `Publiée ailleurs il y a environ ${frDuration(m[1])} avant d’arriver sur cette entreprise. Le texte est généralement copié tel quel d’une annonce plus ancienne — le poste est peut-être pourvu depuis longtemps.`],
    [/^Open for (.+)\. Listings past two months often stay up while the hire is paused or already made\. Weigh it, don't skip it\.$/, (m) => `Ouverte depuis ${frDuration(m[1])}. Les annonces de plus de deux mois restent souvent en ligne pendant qu’un recrutement est suspendu ou déjà conclu. À peser, pas à écarter.`],
    [/^Open for (.+)\. Getting on in the tooth — apply soon or move on\.$/, (m) => `Ouverte depuis ${frDuration(m[1])}. Elle commence à dater — postulez vite ou passez à autre chose.`]
  ];
  for (const [re, fn] of table) {
    const m = text.match(re);
    if (m) return softenDashes(fn(m));
  }
  const parts = text.split(' · ');
  if (parts.length > 1) {
    let changed = false;
    const mapped = parts.map((part) => {
      if (fr[part]) { changed = true; return fr[part]; }
      for (const [re, fn] of table) {
        const m = part.match(re);
        if (m) { changed = true; return fn(m); }
      }
      return part;
    });
    if (changed) return softenDashes(mapped.join(' · '));
  }
  return softenDashes(text);
}
export function nfmt(value: number, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(current === 'fr' ? 'fr-FR' : 'en-GB', options).format(value);
}

/** Pick the singular or plural source sentence, then let tr() translate it. */
/** A market is always a real country name, never a bare two-letter code.
 * Falls back to the code only when the locale data does not know it. */
export function countryName(code: string, fallback?: string): string {
  if (!code) return fallback || code;
  try {
    const names = new Intl.DisplayNames([current === 'fr' ? 'fr' : 'en'], { type: 'region' });
    return names.of(code.toUpperCase()) || fallback || code;
  } catch {
    return fallback || code;
  }
}
export function count(n: number, one: string, many: string): string {
  const rule = new Intl.PluralRules(current === 'fr' ? 'fr-FR' : 'en-GB').select(n);
  return tr(rule === 'one' ? one : many, { n: nfmt(n) });
}

export function dfmt(value: string | number | Date, options?: Intl.DateTimeFormatOptions): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(current === 'fr' ? 'fr-FR' : 'en-GB', options).format(date);
}

export function relative(value: string | number | Date, unit: Intl.RelativeTimeFormatUnit): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return tr('undated');
  return new Intl.RelativeTimeFormat(current === 'fr' ? 'fr-FR' : 'en-GB', { numeric: 'auto', style: 'short' }).format(
    Math.round((date.getTime() - Date.now()) / 1000 / (unit === 'day' ? 86400 : unit === 'hour' ? 3600 : 60)),
    unit
  );
}

// Set the document language on first paint, before React mounts.
if (typeof document !== 'undefined') {
  document.documentElement.lang = current;
  document.documentElement.dir = 'ltr';
}
