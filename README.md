# AI UltraCam — کامێرای زیرەک بە AI 📸✨

بەرنامەیەکی کامێرای وێبی پیشەییە، بە پڕۆسێسی وێنەی AI — ئیلهامگیراو لە شێوازی کامێرای **vivo X300 Ultra**.

## تایبەتمەندییەکان

### 📷 دۆخەکانی کامێرا (وەک vivo)
- **وێنە** — وێنەی ئاسایی + سافکردنی AI
- **پۆرترەیت** — بوکهی وەک کامێرای پڕۆ (blur ی پاشبنەما)
- **شەو (NIGHT)** — یەکخستنی ٨ چوارچێوە بۆ کەمکردنەوەی دەنگ و بەهێزکردنی ڕووناکی وەک دۆخی شەوی vivo
- **HDR** — سێ وێنە بە ڕووناکی جیاواز یەکدەخرێن (EV خۆکار ئەگەر ئامێر پشتگیری بکات)
- **پرۆ (PRO)** — EV، ISO، تێمپەرەچواری ڕەنگ (WB)، فۆکەس، فڵاش — هەر ئەوەی ئامێرەکەت پشتگیری بکات

### ✨ پڕۆسێسی AI (لە Worker دەیکات، UI فریز نابێت)
1. هاوسەنگی ڕەنگی خۆکار (Gray-World White Balance)
2. لابردنی دەنگ بە ئاگایی لێواردان (Edge-aware bilateral denoise)
3. تۆنەکردن: ئۆتۆ ئێکسپۆز + یەکخستنی هایستۆگرام + بەهێزکردنی سێبەر + S-curve
4. Vibrance — بەهێزکردنی ڕەنگ بێ زیان بە پێستی مرۆڤ
5. Clarity — جێگیری ناوخۆیی (local contrast)
6. تیندان بە Unsharp Mask
7. نەرمکردنی پێست لە دۆخی پۆرترەیت

### 🎛️ کۆنترۆڵەکان
- زووم بە پەنجە (pinch) و دوگمەی 1×/2×/3× — زوومی ڕەسەنی ئامێر ئەگەر هەبێت، ئەگینا دیجیتاڵی
- تاپ بکە بۆ فۆکەس
- تۆڕی چوارگۆشە، کاتژمێری خۆکار (3/10 چرکە)، فڵاش (تۆرچ)
- ڕەهەندەکان: تەواو / 4:3 / 16:9 / 1:1
- توندی پڕۆسێسی AI (30% بۆ 150%)

### 📶 بڵاوکردنەوەی بێ وایەر (WiFi)
لە گەلەری دوگمەی **«بڵاوکردنەوە (بێ وایەر)»** دابگرە — وێنەکە دەڕواتە سێرڤەر و کۆدێکی **QR** دەردەچێت. هەر ئامێرێک لە هەمان وایفا یان بە ئینتەرنێت کۆدەکە بسکانێت، وێنەکە دەبینێت و دادەگریت — بەبێ وایەر، بەبێ ئەپ.

### 🖼️ گەلەری
وێنەکان لە **IndexedDB** پاشەکەوت دەکرێن (لە دوای داخستنی وێبگەڕ دەمێننەوە)، داگرتن، سڕینەوە، بڵاوکردنەوە.

## کارپێکردن

```bash
node server.js        # دەیباتە http://0.0.0.0:3000
```

لە مۆبایل یان کۆمپیوتەر بیکەرەوە (پێویستە HTTPS بێت بۆ کامێرا — پرێڤیوی Arena خۆی HTTPS ە). دەتوانیت لە کڕۆم بیکەیتە «دامەزراندنی ئەپ» (PWA).

## تەکنیکی

- **سێرڤەر:** Node.js خاوێن (بێ dependency) — فایلە وێبییەکان + `/api/upload` بۆ بڵاوکردنەوە
- **پڕۆسێسی وێنە:** Web Worker — هەموو تەکنیکەکان بە تەواوی دەستنووسین (بێ کتێبخانە)
- **QR:** قوفلی `qrcode` لە `public/vendor/qrcode.js`
- **کامێرا:** getUserMedia + ImageCapture capabilities (zoom، torch، EV، ISO، WB، فۆکەس)

### ئەگەر کامێرا نەکرایەوە
- لە تابەکی نوێ بیکەرەوە (دوگمەکە لە پەیامی هەڵەدا هەیە)
- مۆڵەتی کامێرا بدە لە ڕێکخستنی وێبگەڕ
- هەرچۆنێک بێت دەتوانیت وێنەیەک هەڵبژێری و بە AI سافی بکەیتەوە

---

# AI UltraCam (English summary)

Web-based smart camera app inspired by the vivo X300 Ultra camera UI. Modes: Photo, Portrait (bokeh), Night (8-frame stacking + AI denoise), HDR (multi-exposure fusion), Pro (EV/ISO/WB/focus/torch via ImageCapture). AI pipeline in a Web Worker: auto white balance, edge-aware denoise, auto tone mapping, vibrance, clarity, unsharp sharpening, skin smoothing. Gallery persisted in IndexedDB; wireless sharing via QR code link (`/api/upload` → `/p/<id>`). Zero-dependency Node server (`node server.js`, port 3000). PWA-installable.
