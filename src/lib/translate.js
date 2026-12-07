/**
 * Translation core shared by the background service worker and the popup.
 *
 * Two engines, no API key required:
 *   - "google"    : the public translate endpoint used by translate.google.com
 *   - "mymemory"  : https://mymemory.translated.net (free tier, source language required)
 *
 * The google engine is tried first; if it fails, we transparently fall back to
 * MyMemory so the extension keeps working even if one endpoint is unreachable.
 */

export const LANGUAGES = [
  { code: 'ckb', name: 'Kurdish (Sorani)' },
  { code: 'ku', name: 'Kurdish (Kurmanji)' },
  { code: 'ar', name: 'Arabic' },
  { code: 'fa', name: 'Persian' },
  { code: 'tr', name: 'Turkish' },
  { code: 'en', name: 'English' },
  { code: 'de', name: 'German' },
  { code: 'fr', name: 'French' },
  { code: 'es', name: 'Spanish' },
  { code: 'ru', name: 'Russian' }
];

const TIMEOUT_MS = 12000;

/** ISO codes MyMemory understands (it has no Sorani entry). */
const MYMEMORY_CODES = { ckb: 'ku' };

function withTimeout(signalTimeout = TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), signalTimeout);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/**
 * Translate text.
 * @param {{text: string, source?: string, target?: string, engine?: 'google'|'mymemory'}} opts
 * @returns {Promise<{text: string, source: string, target: string, engine: string}>}
 */
export async function translate({ text, source = 'auto', target = 'ckb', engine = 'google' }) {
  const value = (text || '').trim();
  if (!value) throw new Error('Nothing to translate.');
  if (value.length > 5000) throw new Error('Text is too long (max 5000 characters).');

  if (engine === 'mymemory') {
    return myMemory({ text: value, source, target });
  }

  try {
    return await google({ text: value, source, target });
  } catch (primaryError) {
    try {
      return await myMemory({ text: value, source, target });
    } catch {
      throw primaryError;
    }
  }
}

async function google({ text, source, target }) {
  const params = new URLSearchParams({
    client: 'gtx',
    sl: source || 'auto',
    tl: target,
    dt: 't',
    q: text
  });
  const t = withTimeout();
  let res;
  try {
    res = await fetch(`https://translate.googleapis.com/translate_a/single?${params}`, {
      signal: t.signal
    });
  } finally {
    t.done();
  }
  if (!res.ok) throw new Error(`Translation service responded ${res.status}.`);

  const data = await res.json();
  const segments = Array.isArray(data?.[0]) ? data[0] : [];
  const translated = segments.map((seg) => seg?.[0] || '').join('').trim();
  if (!translated) throw new Error('The translation came back empty.');

  return {
    text: translated,
    source: source === 'auto' ? data?.[2] || 'auto' : source,
    target,
    engine: 'google'
  };
}

async function myMemory({ text, source, target }) {
  const from = MYMEMORY_CODES[source] || (source === 'auto' ? 'en' : source);
  const to = MYMEMORY_CODES[target] || target;
  const params = new URLSearchParams({ q: text, langpair: `${from}|${to}` });

  const t = withTimeout();
  let res;
  try {
    res = await fetch(`https://api.mymemory.translated.net/get?${params}`, { signal: t.signal });
  } finally {
    t.done();
  }
  if (!res.ok) throw new Error(`Translation service responded ${res.status}.`);

  const data = await res.json();
  const translated = data?.responseData?.translatedText?.trim();
  if (!translated) throw new Error(data?.responseDetails || 'The translation came back empty.');

  return { text: translated, source: from, target: to, engine: 'mymemory' };
}

/** Human readable language label, e.g. "en" -> "English". */
export function languageName(code) {
  if (!code || code === 'auto') return 'Detected';
  const match = LANGUAGES.find((l) => l.code === code);
  return match ? match.name : code.toUpperCase();
}
