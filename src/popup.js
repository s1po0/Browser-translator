import { LANGUAGES, languageName } from './lib/translate.js';

const $ = (id) => document.getElementById(id);
const els = {
  source: $('source'),
  target: $('target'),
  swap: $('swap'),
  input: $('input'),
  translate: $('translate'),
  clear: $('clear'),
  output: $('output'),
  outputLang: $('output-lang'),
  result: $('result'),
  meta: $('meta'),
  copy: $('copy'),
  error: $('error'),
  status: $('status')
};

const RTL = ['ckb', 'ku', 'ar', 'fa'];
const DEFAULTS = { targetLang: 'ckb' };
let lastResult = '';

/* ---------------------------------------------------------------- setup --- */

for (const { code, name } of LANGUAGES) {
  els.source.append(new Option(name, code));
  els.target.append(new Option(name, code));
}

const saved = await chrome.storage.sync.get(DEFAULTS);
els.target.value = saved.targetLang || 'ckb';

// Pre-fill with the current page selection, if any.
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (tab?.id) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => String(window.getSelection() || '').trim()
    });
    if (injection?.result) {
      els.input.value = injection.result.slice(0, 5000);
      translate();
    }
  } catch {
    // Restricted page (chrome://, web store, PDF…). Nothing to pre-fill.
  }
}

els.input.focus();

/* -------------------------------------------------------------- actions --- */

els.target.addEventListener('change', () => chrome.storage.sync.set({ targetLang: els.target.value }));

els.swap.addEventListener('click', () => {
  const detected = els.output.dataset.detected;
  const from = els.source.value === 'auto' ? detected : els.source.value;
  if (!from || from === 'auto') return;
  const to = els.target.value;
  els.source.value = to;
  els.target.value = from;
  chrome.storage.sync.set({ targetLang: els.target.value });
});

els.translate.addEventListener('click', translate);

els.clear.addEventListener('click', () => {
  els.input.value = '';
  els.output.hidden = true;
  els.error.hidden = true;
  els.input.focus();
});

els.input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    translate();
  }
});

els.copy.addEventListener('click', async () => {
  if (!lastResult) return;
  await navigator.clipboard.writeText(lastResult);
  els.copy.textContent = 'Copied ✓';
  setTimeout(() => (els.copy.textContent = 'Copy'), 1400);
});

/* ------------------------------------------------------------- translate -- */

async function translate() {
  const text = els.input.value.trim();
  if (!text) {
    els.input.focus();
    return;
  }

  const source = els.source.value;
  const target = els.target.value;

  els.error.hidden = true;
  els.output.hidden = false;
  els.result.className = 'result';
  els.result.textContent = 'Translating…';
  els.meta.textContent = '';
  els.outputLang.textContent = languageName(target);
  els.translate.disabled = true;
  els.status.textContent = source === target ? 'same language' : 'working…';

  const response = await chrome.runtime.sendMessage({
    type: 'KT_TRANSLATE',
    text,
    source,
    target
  });

  els.translate.disabled = false;

  if (!response?.ok) {
    els.result.textContent = '';
    els.output.hidden = true;
    els.error.textContent = response?.error || 'Translation failed.';
    els.error.hidden = false;
    els.status.textContent = 'error';
    return;
  }

  lastResult = response.text;
  els.result.className = `result${RTL.includes(response.target) ? ' rtl' : ''}`;
  els.result.textContent = response.text;
  els.output.dataset.detected = response.source;
  els.meta.textContent = `${languageName(response.source)} → ${languageName(response.target)} · ${response.engine}`;
  els.status.textContent = 'done';
}
