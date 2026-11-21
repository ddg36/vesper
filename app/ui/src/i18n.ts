// UI strings live in locales/*.json, English is the fallback. `{name}`
// placeholders are filled from params.
import en from './locales/en.json';
import es from './locales/es.json';

const catalogs: Record<string, Record<string, string>> = { en, es };
export const LOCALES = ['auto', ...Object.keys(catalogs)];
const pick = (locale: string) => (catalogs[locale] ? locale : 'en');
let lang = pick(navigator.language.slice(0, 2));
let catalog = catalogs[lang];

/** The person's language (`users.locale`); `auto` follows the browser. The app re-renders after it. */
export function setLocale(locale: string) {
  lang = pick(locale === 'auto' ? navigator.language.slice(0, 2) : locale);
  catalog = catalogs[lang];
}

/** The language the app speaks now ('en', 'es'…), e.g. for dictation. */
export const currentLang = () => lang;

/** Translate a key with optional named parameters and a fallback string.
 *  Legacy callers may pass fallback text directly as the second argument. */
export function t(key: string, params: Record<string, string | number> | string = {}, fallback?: string): string {
  const values = typeof params === 'string' ? {} : params;
  const fallbackText = typeof params === 'string' ? params : fallback;
  const text = catalog[key] ?? (en as Record<string, string>)[key] ?? fallbackText ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
}

/** Stable backend error codes (`auth.invalid_credentials`...) to text; a
 *  `code: detail` keeps the detail (a tool's own words, e.g. git's).
 *  What a rejected promise carries is not always a string — a thrown Error, or
 *  nothing at all — and a view that crashes while reporting a failure takes
 *  its own controls down with it, which is how a small network error used to
 *  empty a whole panel. */
export function errorText(code: unknown): string {
  const text = typeof code === 'string' ? code : (code as { message?: string } | null)?.message ?? String(code ?? '');
  const [base, ...detail] = text.split(': ');
  const key = `error.${base}`;
  const said = t(key);
  return said === key ? text : detail.length ? `${said} (${detail.join(': ')})` : said;
}
