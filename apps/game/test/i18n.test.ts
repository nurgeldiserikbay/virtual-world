import { describe, expect, it } from 'vitest';
import en from '../src/i18n/locales/en';
import type { Dict } from '../src/i18n/locales/en';
import newyear from '@vw/module-newyear';

const LOCALES = ['kk', 'ru', 'zh', 'es', 'hi', 'ar', 'pt', 'fr', 'de', 'ja'];
const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

describe('translations', () => {
  for (const code of LOCALES) {
    it(`${code} has every key with the same placeholders`, async () => {
      const dict = ((await import(`../src/i18n/locales/${code}.ts`)) as { default: Dict }).default;
      const keys = Object.keys(en) as (keyof typeof en)[];
      expect(Object.keys(dict).filter((k) => !(k in en))).toEqual([]);
      expect(keys.filter((k) => !dict[k])).toEqual([]);
      for (const k of keys) expect([k, placeholders(dict[k]!)]).toEqual([k, placeholders(en[k])]);
    });
  }

  it('every shop item has a name in every language', () => {
    for (const def of newyear.catalog) {
      for (const code of ['en', ...LOCALES]) expect([def.id, code, !!def.names?.[code]]).toEqual([def.id, code, true]);
    }
  });
});
