// UI strings live in locales/*.json, English is the fallback. `{name}`
// placeholders are filled from params.
import en from './locales/en.json';
import es from './locales/es.json';

const catalogs: Record<string, Record<string, string>> = { en, es };
export const LOCALES = ['auto', ...Object.keys(catalogs)];
const browser = () => catalogs[navigator.language.slice(0, 2)] ?? en;
let catalog = browser();

/** The person's language (`users.locale`); `auto` follows the browser. The app re-renders after it. */
export function setLocale(locale: string) {
  catalog = locale === 'auto' ? browser() : catalogs[locale] ?? en;
}

/** `fallback`: the English text a DB catalog carries (pi_operations...) when no locale has the key. */
export function t(key: string, params: Record<string, string | number> = {}, fallback?: string): string {
  const text = catalog[key] ?? (en as Record<string, string>)[key] ?? fallback ?? key;
  return text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? `{${name}}`));
}

/** Stable backend error codes (`auth.invalid_credentials`...) to text. */
export function errorText(code: string): string {
  const key = `error.${code}`;
  const text = t(key);
  return text === key ? code : text;
}
