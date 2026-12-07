# Kurdish Translator 🌐

درێژکراوەیەکی وێبگەڕ (Chrome / Edge / Brave — Manifest V3) کە هەر دەقێک لە هەر پەڕەیەک
بۆ **کوردیی سۆرانی**، **کوردیی کرمانجی**، یان ١٠ زمانەکەی تر وەردەگێڕێت — بەبێ هیچ API key.

A Manifest V3 browser extension that translates any selected text on any page into
**Kurdish (Sorani / Kurmanji)** — no API key, no account, no build step.

---

## چۆن بەکار دەهێنرێت · How to use

| ڕێگا | چۆن |
| --- | --- |
| **گلۆب** 🌐 | دەق هەڵبژێرە → دوگمەی گلۆب لە تەنیشتی دەردەکەوێت → کلیک بکە |
| **کلیکی ڕاست** | دەق هەڵبژێرە → کلیکی ڕاست → `Translate "…" to Kurdish` |
| **کورتەبەر** | دەق هەڵبژێرە → `Alt+T` |
| **Popup** | کلیک لە ئایکۆنی درێژکراوە → دەق بنووسە → `Ctrl+Enter` |

دەتوانیت زمانەکە لە خوارەوەی کارتەکە یان لە popup هەڵبژێریت؛ هەڵبژاردنەکە
هەڵدەگیرێت (`chrome.storage.sync`).

---

## دامەزراندن · Install (unpacked)

1. ئەم فۆڵدەرە دابگرە (یان `git clone`).
2. بڕۆ بۆ `chrome://extensions` (یان `edge://extensions`).
3. **Developer mode** لە سەرەوە ڕاستەوە چالاک بکە.
4. **Load unpacked** → فۆڵدەری `Browser-translator` هەڵبژێرە.
5. تەواو. ئایکۆنی 🌐 لە لیستی درێژکراوەکان دەردەکەوێت.

بۆ نوێکردنەوە دوای گۆڕانکاری: لە `chrome://extensions` کلیک لە `↻` بکە.

---

## پێکهاتە · Project layout

```
manifest.json            # MV3 manifest
src/
  background.js          # service worker: context menu, keyboard shortcut, network
  content.js             # in-page pill + Shadow DOM translation card
  popup.html/.css/.js    # toolbar popup UI
  lib/translate.js       # providers + language list (shared module)
icons/                   # 16/32/48/128 px icons
tests/translate.test.mjs # node:test unit tests (fetch is stubbed)
scripts/check.mjs        # manifest + syntax pre-flight check
```

---

## وەرگێڕەرەکان · Translation engines

هەردوو سەرچاوە بێ **API key** کار دەکەن. سەرەتا Google هەوڵ دەدرێت، ئەگەر شکستی
هێنا، بە شێوەی خۆکار گۆڕدرێت بۆ MyMemory:

| Engine | Endpoint | Notes |
| --- | --- | --- |
| `google` | `translate.googleapis.com/translate_a/single` | هەمان ئەندپۆینتی گۆگڵ ترانسڵەیت؛ پاڵپشتی `ckb` دەکات |
| `mymemory` | `api.mymemory.translated.net/get` | فری-تیێری سنووردار؛ `ckb` نییە، بۆیە `ku` بەکاردەهێنێت |

> ⚠️ ئەمە ئەندپۆینتی نافەرمییە. بۆ بەرهەمهێنانی گەورە (بەکارهێنەری زۆر، SLA،
> مۆڵەتی یاسایی) پێشنیار دەکەین بۆ Google Cloud Translation یان DeepL بگۆڕدرێت —
> تەنها فەنکشنی `translate()` لە `src/lib/translate.js` بگۆڕە و
> `host_permissions` لە manifest زیاد بکە.

### زیادکردنی زمانێک
`src/lib/translate.js` → `LANGUAGES`، و `LANGS` لە `src/content.js` (بۆ لیستی کارتەکە).
ئەگەر زمانەکە RTL بێت، کۆدی لە `RTL` (popup) و `rtl` (content) زیاد بکە.

---

## گەشەپێدان · Development

```bash
npm install   # only needed for the DOM tests (jsdom)
npm test      # 10 tests: providers + content-script UI (network is stubbed)
npm run check # validates manifest, referenced files, JS syntax
```

تاقیکردنەوەکانی DOM بەبێ jsdom خۆکار دەبەزنەوە (skip) — بۆیە `npm test` بەبێ
`npm install`یش کار دەکات.

هیچ build step ــێک نییە؛ فایلەکان ڕاستەوخۆ بار دەکرێن.

---

## مۆڵەت · License

MIT
