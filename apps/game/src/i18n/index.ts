import en, { type Dict, type Key } from './locales/en';

export type { Key };

export interface LangInfo {
  code: string;
  /** The language's own name, as players will look for it. */
  name: string;
  rtl?: boolean;
}

/** Kazakh plus the ten most widely used languages. */
export const LANGS: LangInfo[] = [
  { code: 'kk', name: 'Қазақша' },
  { code: 'ru', name: 'Русский' },
  { code: 'en', name: 'English' },
  { code: 'zh', name: '中文' },
  { code: 'es', name: 'Español' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'ar', name: 'العربية', rtl: true },
  { code: 'pt', name: 'Português' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'ja', name: '日本語' },
];

// Each language is a separate small chunk, loaded only when chosen.
const LOADERS: Record<string, () => Promise<{ default: Dict }>> = {
  kk: () => import('./locales/kk'),
  ru: () => import('./locales/ru'),
  zh: () => import('./locales/zh'),
  es: () => import('./locales/es'),
  hi: () => import('./locales/hi'),
  ar: () => import('./locales/ar'),
  pt: () => import('./locales/pt'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
  ja: () => import('./locales/ja'),
};

const STORE_KEY = 'vw:lang';
let dict: Dict = {};
let current = 'en';

export function lang(): string {
  return current;
}

/** Translated text; `{name}` placeholders are filled from `vars`. Missing keys fall back to English. */
export function t(key: Key, vars?: Record<string, string | number>): string {
  let s = dict[key] ?? en[key] ?? key;
  s = plain(s);
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/**
 * Decorative emoji are left out of the interface: they look different on
 * every phone and fight with the game's own icons. The coin stays (it marks
 * prices), and so do plain symbols such as ★ and ✓.
 */
const DECOR = /(?!\u{1FA99})\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}\uFE0F?)*\uFE0F?/gu;
export function plain(text: string): string {
  return text.replace(DECOR, '').replace(/[ \t]{2,}/g, ' ').replace(/^\s+|\s+$/g, '').replace(/\s+([!?.,:;])/g, '$1');
}

/** Saved choice, else the first of the device's languages we support, else English. */
export function detectLang(): string {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved && LANGS.some((l) => l.code === saved)) return saved;
  } catch {
    /* private mode */
  }
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const p of prefs) {
    const base = (p ?? '').toLowerCase().split('-')[0];
    if (base && LANGS.some((l) => l.code === base)) return base;
  }
  return 'en';
}

export async function setLang(code: string, remember = false): Promise<void> {
  const info = LANGS.find((l) => l.code === code) ?? LANGS.find((l) => l.code === 'en')!;
  dict = info.code === 'en' ? {} : (await LOADERS[info.code]!().catch(() => ({ default: {} }))).default;
  current = info.code;
  document.documentElement.lang = info.code;
  document.documentElement.dir = info.rtl ? 'rtl' : 'ltr';
  if (remember) {
    try {
      localStorage.setItem(STORE_KEY, info.code);
    } catch {
      /* private mode */
    }
  }
  translateDom();
}

/** Fills static markup: data-i18n (text), data-i18n-ph (placeholder), data-i18n-aria (aria-label). */
export function translateDom(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n as Key)));
  root.querySelectorAll<HTMLInputElement>('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh as Key)));
  root.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.i18nAria as Key)));
  document.title = t('title');
}
