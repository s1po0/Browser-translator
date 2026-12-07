import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = await readFile(join(root, 'src/content.js'), 'utf8');

let JSDOM;
try {
  ({ JSDOM } = await import('jsdom'));
} catch {
  JSDOM = null;
}

const maybe = JSDOM ? test : test.skip;

/** Boot a fake page with a stubbed chrome extension API. */
function boot() {
  const dom = new JSDOM('<!doctype html><body><p id="t">Hello world</p></body>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  const listeners = {};
  const sent = [];

  window.chrome = {
    runtime: {
      onMessage: {
        addListener(fn) {
          listeners.message = fn;
        }
      },
      sendMessage: async (msg) => {
        sent.push(msg);
        return { ok: true, text: 'سڵاو جیهان', source: 'en', target: msg.target || 'ckb', engine: 'google' };
      }
    },
    storage: { sync: { set() {} } }
  };

  window.eval(source);

  return { window, document: window.document, listeners, sent };
}

async function selectText(window, document, text) {
  const p = document.getElementById('t');
  const range = document.createRange();
  range.selectNodeContents(p);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 30));
  return text;
}

maybe('exposes a globe pill next to a selection', async () => {
  const { window, document } = boot();
  await selectText(window, document, 'Hello world');

  const host = document.getElementById('kt-translator-host');
  assert.ok(host, 'host element injected');
  assert.ok(host.shadowRoot, 'uses shadow DOM');

  const pill = host.shadowRoot.querySelector('.pill');
  assert.ok(pill, 'pill rendered');
  assert.equal(pill.style.display, 'block');
});

maybe('clicking the pill requests a translation and renders the card', async () => {
  const { window, document, sent } = boot();
  await selectText(window, document, 'Hello world');

  const root = document.getElementById('kt-translator-host').shadowRoot;
  root.querySelector('.pill').click();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'KT_TRANSLATE');
  assert.match(sent[0].text, /Hello world/);

  const card = root.querySelector('.card');
  assert.equal(card.style.display, 'block');
  assert.match(card.textContent, /سڵاو جیهان/);
  assert.ok(card.querySelector('.result').className.includes('rtl'), 'Sorani renders RTL');
  assert.equal(root.querySelector('.pill').style.display, 'none', 'pill hides after click');
});

maybe('background messages open the card directly', async () => {
  const { window, document, listeners } = boot();
  listeners.message({ type: 'KT_SHOW_BUBBLE', status: 'done', original: 'Good morning', text: 'بەیانی باش', target: 'ckb' });

  const card = document.getElementById('kt-translator-host').shadowRoot.querySelector('.card');
  assert.equal(card.style.display, 'block');
  assert.match(card.textContent, /بەیانی باش/);
  assert.match(card.textContent, /Good morning/);
});

maybe('errors are shown instead of a blank card', async () => {
  const { window, document, listeners } = boot();
  listeners.message({ type: 'KT_SHOW_BUBBLE', status: 'error', original: 'hi', message: 'Service responded 503.' });

  const card = document.getElementById('kt-translator-host').shadowRoot.querySelector('.card');
  assert.match(card.textContent, /Service responded 503/);
  assert.ok(card.querySelector('.result').className.includes('error'));
});

maybe('Escape closes the card', async () => {
  const { window, document, listeners } = boot();
  listeners.message({ type: 'KT_SHOW_BUBBLE', status: 'done', original: 'hi', text: 'سڵاو', target: 'ckb' });
  const rootEl = document.getElementById('kt-translator-host').shadowRoot;

  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(rootEl.querySelector('.card').style.display, 'none');
});
