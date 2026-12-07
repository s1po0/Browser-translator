import { translate } from './lib/translate.js';

const MENU_ID = 'kt-translate-selection';
const DEFAULTS = { targetLang: 'ckb', engine: 'google' };

/** Create the right-click menu (idempotent; MV3 menus are dropped on update). */
function ensureMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: 'Translate "%s" to Kurdish',
      contexts: ['selection']
    });
  });
}

chrome.runtime.onInstalled.addListener(ensureMenus);
chrome.runtime.onStartup.addListener(ensureMenus);

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  const text = (info.selectionText || '').trim();
  if (!text) return;

  const { targetLang, engine } = await chrome.storage.sync.get(DEFAULTS);
  await sendToTab(tab.id, { type: 'KT_SHOW_BUBBLE', status: 'loading', original: text });

  try {
    const result = await translate({ text, target: targetLang, engine });
    await sendToTab(tab.id, { type: 'KT_SHOW_BUBBLE', status: 'done', original: text, ...result });
  } catch (error) {
    await sendToTab(tab.id, {
      type: 'KT_SHOW_BUBBLE',
      status: 'error',
      original: text,
      message: error?.message || String(error)
    });
  }
});

// Keyboard shortcut: Alt+T translates the current selection.
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'translate-selection') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: 'KT_TRANSLATE_CURRENT_SELECTION' }).catch(() => {});
  }
});

/**
 * Anything in the extension (popup, content script) asks the background page to
 * do the network call, so a single module owns the provider logic.
 */
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'KT_TRANSLATE') return undefined;

  (async () => {
    try {
      const { targetLang, engine } = await chrome.storage.sync.get(DEFAULTS);
      const result = await translate({
        text: message.text,
        source: message.source || 'auto',
        target: message.target || targetLang,
        engine: message.engine || engine
      });
      sendResponse({ ok: true, ...result });
    } catch (error) {
      sendResponse({ ok: false, error: error?.message || String(error) });
    }
  })();

  return true; // keep the message channel open for the async response
});

async function sendToTab(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // The page may have no content script (chrome:// pages, PDF viewer, web store…).
  }
}
