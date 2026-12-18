import { describe, expect, it } from 'vitest';
import { localeForTag, translate } from './i18n';

describe('languages', () => {
  it('picks the language from a browser tag, and English for anything else', () => {
    expect(localeForTag('pt-BR')).toBe('pt');
    expect(localeForTag('es-MX')).toBe('es');
    expect(localeForTag('ES')).toBe('es');
    expect(localeForTag('fr-FR')).toBe('en');
    expect(localeForTag(null)).toBe('en');
  });

  it('fills placeholders in every language', () => {
    for (const locale of ['en', 'pt', 'es'] as const) {
      const text = translate(locale, 'pred.by', { name: 'Ana', method: 'x' });
      expect(text).toContain('Ana');
      expect(text).not.toMatch(/\{\w+\}/);
    }
  });

  it('tells a visitor in their own language that the career is in English', () => {
    expect(translate('en', 'landing.english')).toBe('');
    expect(translate('pt', 'landing.english')).toMatch(/inglês/);
    expect(translate('es', 'landing.english')).toMatch(/inglés/);
  });
});
