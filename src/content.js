/**
 * Content script: the in-page part of the extension.
 *
 *  - shows a small globe button next to any text selection
 *  - renders the translation in an isolated Shadow DOM card (never clashes with
 *    the host page's CSS)
 *  - listens for results pushed by the background worker (right-click menu)
 */

(() => {
  if (window.__ktLoaded) return;
  window.__ktLoaded = true;

  const LANGS = [
    ['ckb', 'کوردی (سۆرانی)'],
    ['ku', 'Kurdî (Kurmancî)'],
    ['ar', 'العربية'],
    ['fa', 'فارسی'],
    ['tr', 'Türkçe'],
    ['en', 'English'],
    ['de', 'Deutsch'],
    ['fr', 'Français'],
    ['es', 'Español'],
    ['ru', 'Русский']
  ];

  let host = null;
  let root = null;
  let pill = null;
  let card = null;
  let lastSelection = '';

  /* ------------------------------------------------------------------ UI --- */

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: "Segoe UI", system-ui, -apple-system, "Noto Sans", sans-serif; }
    .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }

    .pill {
      position: absolute; pointer-events: auto; display: none;
      width: 30px; height: 30px; border-radius: 50%;
      border: none; cursor: pointer; padding: 0;
      background: #1f6feb; color: #fff; font-size: 15px; line-height: 30px;
      box-shadow: 0 4px 14px rgba(0,0,0,.35);
      transition: transform .12s ease, background .12s ease;
    }
    .pill:hover { transform: scale(1.08); background: #388bfd; }

    .card {
      position: absolute; pointer-events: auto; display: none;
      width: 360px; max-width: calc(100vw - 24px);
      max-height: 60vh; overflow: auto;
      background: #16181d; color: #e6edf3;
      border: 1px solid #30363d; border-radius: 12px;
      box-shadow: 0 18px 40px rgba(0,0,0,.5);
      font-size: 14px; line-height: 1.55;
    }
    .head {
      display: flex; align-items: center; gap: 8px;
      padding: 10px 12px; border-bottom: 1px solid #262c36;
      position: sticky; top: 0; background: #16181d;
    }
    .title { font-weight: 600; font-size: 12px; letter-spacing: .04em; text-transform: uppercase; color: #8b949e; }
    .badge {
      font-size: 11px; padding: 2px 8px; border-radius: 999px;
      background: #1f6feb22; color: #79c0ff; border: 1px solid #1f6feb55;
      white-space: nowrap;
    }
    .spacer { flex: 1; }
    .icon-btn {
      background: transparent; border: none; color: #8b949e; cursor: pointer;
      font-size: 14px; padding: 4px 6px; border-radius: 6px; line-height: 1;
    }
    .icon-btn:hover { background: #21262d; color: #e6edf3; }

    .body { padding: 12px; }
    .source {
      color: #8b949e; font-size: 12.5px; max-height: 4.6em; overflow: hidden;
      display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
      border-left: 2px solid #30363d; padding-left: 9px; margin-bottom: 10px;
      white-space: pre-wrap; word-break: break-word;
    }
    .result { white-space: pre-wrap; word-break: break-word; }
    .result.rtl { direction: rtl; text-align: right; }
    .error { color: #ff7b72; }
    .muted { color: #8b949e; }

    .foot { display: flex; align-items: center; gap: 8px; padding: 0 12px 12px; }
    select {
      flex: 1; background: #0d1117; color: #e6edf3; border: 1px solid #30363d;
      border-radius: 8px; padding: 6px 8px; font-size: 12.5px; cursor: pointer;
    }
    .action {
      background: #21262d; color: #e6edf3; border: 1px solid #30363d;
      border-radius: 8px; padding: 6px 12px; font-size: 12.5px; cursor: pointer;
    }
    .action:hover { background: #30363d; }

    .dots::after { content: ""; animation: kt-dots 1.2s steps(4, end) infinite; }
    @keyframes kt-dots { 0% { content: ""; } 25% { content: "."; } 50% { content: ".."; } 75% { content: "..."; } }
  `;

  function ensureRoot() {
    if (host && host.isConnected) return;
    host = document.createElement('div');
    host.id = 'kt-translator-host';
    // Neutralise any inherited styles coming from the page.
    host.style.cssText = 'all: initial; position: static;';
    root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CSS;

    const layer = document.createElement('div');
    layer.className = 'layer';

    pill = document.createElement('button');
    pill.className = 'pill';
    pill.type = 'button';
    pill.title = 'Translate selection (Alt+T)';
    pill.textContent = '🌐';
    pill.addEventListener('mousedown', (e) => e.preventDefault());
    pill.addEventListener('click', () => translateSelection(lastSelection));

    card = document.createElement('div');
    card.className = 'card';

    layer.append(pill, card);
    root.append(style, layer);

    const mount = () => document.documentElement.appendChild(host);
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
  }

  function place(el, rect, gap = 8) {
    el.style.display = 'block';
    const width = el === card ? Math.min(360, window.innerWidth - 24) : 30;
    let left = rect.right + gap;
    if (left + width > window.innerWidth - 8) left = Math.max(8, rect.left - width - gap);
    let top = rect.bottom + gap;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    // Flip above the selection when there is no room below.
    const height = el.offsetHeight || 0;
    if (top + height > window.innerHeight - 8) {
      el.style.top = `${Math.max(8, Math.round(rect.top - height - gap))}px`;
    }
  }

  function hidePill() {
    if (pill) pill.style.display = 'none';
  }

  function closeCard() {
    if (card) card.style.display = 'none';
  }

  function renderCard({ status, original, text, source, target, message, engine }, rect) {
    ensureRoot();
    const rtl = ['ckb', 'ku', 'ar', 'fa'].includes(target);

    card.replaceChildren();

    const head = document.createElement('div');
    head.className = 'head';
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = 'Kurdish Translator';
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = target ? LANGS.find(([c]) => c === target)?.[1] || target : '…';
    const spacer = document.createElement('span');
    spacer.className = 'spacer';
    const close = document.createElement('button');
    close.className = 'icon-btn';
    close.type = 'button';
    close.title = 'Close';
    close.textContent = '✕';
    close.addEventListener('click', closeCard);
    head.append(title, badge, spacer, close);

    const body = document.createElement('div');
    body.className = 'body';

    if (original) {
      const src = document.createElement('div');
      src.className = 'source';
      src.textContent = original;
      body.append(src);
    }

    const out = document.createElement('div');
    if (status === 'loading') {
      out.className = 'result muted dots';
      out.textContent = 'Translating';
    } else if (status === 'error') {
      out.className = 'result error';
      out.textContent = message || 'Translation failed.';
    } else {
      out.className = `result${rtl ? ' rtl' : ''}`;
      out.textContent = text || '';
    }
    body.append(out);

    const foot = document.createElement('div');
    foot.className = 'foot';

    const select = document.createElement('select');
    for (const [code, label] of LANGS) {
      const opt = document.createElement('option');
      opt.value = code;
      opt.textContent = label;
      if (code === (target || 'ckb')) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', () => {
      chrome.storage.sync.set({ targetLang: select.value });
      translateSelection(original, select.value);
    });

    const copy = document.createElement('button');
    copy.className = 'action';
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.addEventListener('click', async () => {
      if (status !== 'done' || !text) return;
      await copyText(text);
      copy.textContent = 'Copied ✓';
      setTimeout(() => (copy.textContent = 'Copy'), 1400);
    });

    const open = document.createElement('button');
    open.className = 'action';
    open.type = 'button';
    open.title = 'Open in Google Translate';
    open.textContent = '↗';
    open.addEventListener('click', () => {
      const url = `https://translate.google.com/?sl=auto&tl=${target || 'ckb'}&text=${encodeURIComponent(original || '')}&op=translate`;
      window.open(url, '_blank', 'noopener');
    });

    foot.append(select, copy, open);
    card.append(head, body, foot);

    if (rect) place(card, rect, 10);
    else {
      // No geometry (message came from the context menu): centre under the selection.
      card.style.display = 'block';
      card.style.left = `${Math.max(10, (window.innerWidth - 360) / 2)}px`;
      card.style.top = '90px';
    }
  }

  async function copyText(value) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
  }

  /* ------------------------------------------------------------- actions --- */

  /** Bounding box of a range, with fallbacks for engines that lack the API. */
  function rectOfRange(range) {
    try {
      const rect = range.getBoundingClientRect();
      if (rect && (rect.width || rect.height || rect.top || rect.left)) return rect;
    } catch {
      /* not implemented */
    }
    try {
      const rects = range.getClientRects();
      if (rects && rects.length) return rects[rects.length - 1];
    } catch {
      /* not implemented */
    }
    const host = range.startContainer?.parentElement || document.body;
    if (host && typeof host.getBoundingClientRect === 'function') {
      const rect = host.getBoundingClientRect();
      if (rect && (rect.width || rect.height || rect.top || rect.left)) return rect;
    }
    return { top: 120, left: 120, right: 120, bottom: 120, width: 0, height: 0 };
  }

  function currentSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = sel.toString().trim();
    if (!text) return null;
    return { text, rect: rectOfRange(sel.getRangeAt(0)) };
  }

  async function translateSelection(text, targetOverride) {
    const value = (text || '').trim();
    if (!value) return;
    hidePill();

    const rect = card && card.style.display === 'block' ? card.getBoundingClientRect() : null;
    renderCard({ status: 'loading', original: value, target: targetOverride || null }, rect);

    const result = await chrome.runtime.sendMessage({
      type: 'KT_TRANSLATE',
      text: value,
      target: targetOverride
    });

    if (result?.ok) {
      renderCard(
        {
          status: 'done',
          original: value,
          text: result.text,
          target: result.target,
          source: result.source,
          engine: result.engine
        },
        rect
      );
    } else {
      renderCard(
        { status: 'error', original: value, target: targetOverride, message: result?.error },
        rect
      );
    }
  }

  /* ------------------------------------------------------------ listeners --- */

  document.addEventListener('mouseup', (event) => {
    if (host && event.composedPath().includes(host)) return;
    setTimeout(() => {
      const found = currentSelection();
      if (!found) {
        hidePill();
        return;
      }
      lastSelection = found.text;
      ensureRoot();
      place(pill, found.rect, 6);
    }, 10);
  });

  document.addEventListener('mousedown', (event) => {
    if (host && event.composedPath().includes(host)) return;
    hidePill();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      hidePill();
      closeCard();
    }
  });

  window.addEventListener('scroll', hidePill, { passive: true });
  window.addEventListener('resize', () => {
    hidePill();
    closeCard();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'KT_SHOW_BUBBLE') {
      renderCard(message, null);
      lastSelection = message.original || '';
    }
    if (message?.type === 'KT_TRANSLATE_CURRENT_SELECTION') {
      const found = currentSelection();
      if (found) translateSelection(found.text);
      else closeCard();
    }
  });
})();
