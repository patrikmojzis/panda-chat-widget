import assert from 'node:assert/strict';
import test from 'node:test';

import { getWidgetTranslations, resolveWidgetLocale, WIDGET_TRANSLATIONS } from '../dist/widget-locale.js';

test('auto locale resolves by language prefix and falls back to English', () => {
  assert.equal(resolveWidgetLocale('auto', ['de-DE', 'sk-SK']), 'sk');
  assert.equal(resolveWidgetLocale('auto', ['cs_CZ']), 'cs');
  assert.equal(resolveWidgetLocale('auto', ['fr-FR']), 'en');
  assert.equal(resolveWidgetLocale('en', ['sk-SK']), 'en');
});

test('every supported locale has the complete English translation key set', () => {
  const englishKeys = Object.keys(WIDGET_TRANSLATIONS.en).sort();
  for (const locale of ['en', 'sk', 'cs']) {
    assert.deepEqual(Object.keys(getWidgetTranslations(locale)).sort(), englishKeys);
    assert.equal(Object.values(getWidgetTranslations(locale)).every((value) => value.length > 0), true);
  }
});
