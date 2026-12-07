import assert from 'node:assert/strict';
import test from 'node:test';

import { translate, languageName, LANGUAGES } from '../src/lib/translate.js';

/** Replace global fetch with a stub that records the requested URL. */
function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  return calls;
}

const json = (body) => ({ ok: true, status: 200, json: async () => body });

test('google engine parses multi-segment responses', async () => {
  const calls = stubFetch(() =>
    json([[['سڵاو ', 'Hello '], ['جیهان', 'world']], null, 'en'])
  );

  const result = await translate({ text: 'Hello world', target: 'ckb' });

  assert.equal(result.text, 'سڵاو جیهان');
  assert.equal(result.source, 'en');
  assert.equal(result.target, 'ckb');
  assert.equal(result.engine, 'google');
  assert.match(calls[0].url, /translate\.googleapis\.com/);
  assert.match(calls[0].url, /tl=ckb/);
  assert.match(calls[0].url, /sl=auto/);
});

test('falls back to mymemory when google fails', async () => {
  let n = 0;
  stubFetch((url) => {
    n += 1;
    if (url.includes('googleapis')) return { ok: false, status: 503, json: async () => ({}) };
    return json({ responseData: { translatedText: 'سڵاو جیهان' } });
  });

  const result = await translate({ text: 'Hello world', target: 'ckb' });

  assert.equal(n, 2);
  assert.equal(result.engine, 'mymemory');
  assert.equal(result.text, 'سڵاو جیهان');
  // Sorani has no MyMemory code, so it must use the Kurmanji "ku" code.
  assert.match(result.target, /^ku$/);
});

test('throws when every engine fails', async () => {
  stubFetch(() => ({ ok: false, status: 500, json: async () => ({}) }));
  await assert.rejects(() => translate({ text: 'hi', target: 'ckb' }), /responded 500/);
});

test('rejects empty and oversized input', async () => {
  await assert.rejects(() => translate({ text: '   ' }), /Nothing to translate/);
  await assert.rejects(() => translate({ text: 'a'.repeat(5001) }), /too long/);
});

test('language metadata is consistent', () => {
  assert.equal(languageName('ckb'), 'Kurdish (Sorani)');
  assert.equal(languageName('auto'), 'Detected');
  assert.equal(new Set(LANGUAGES.map((l) => l.code)).size, LANGUAGES.length);
});
