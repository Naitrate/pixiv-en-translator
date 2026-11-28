# Pixiv / FANBOX / pixivcoban UI Translator (JA → EN)

A Tampermonkey / Violentmonkey userscript that translates **Pixiv**, **FANBOX**, **pixivcoban**, **Account Portal**, and **Pixiv Encyclopedia (`dic.pixiv.net`)** back to English client-side — while keeping your Pixiv account language set to **Japanese** (e.g., to keep **pixivcoban** available as a payment method).

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) in your browser.
2. **[Click here to install the userscript](https://raw.githubusercontent.com/Naitrate/pixiv-en-translator/main/pixiv-ui-en-translator.user.js)**
3. Click **Install** when your userscript manager prompts you.

Updates are delivered automatically from this repository whenever `@version` is bumped.

## Features

* **Main Pixiv (`www.pixiv.net`) & FANBOX (`*.fanbox.cc`):**
  * Translates UI elements only (menus, sidebars, settings, search filters, profile/workspace labels, plan/billing UI, dates, and counters) using a React-safe in-place text replacement dictionary.
  * Leaves artwork titles, creator names, comments, and FANBOX posts untouched.
* **Official English Tag Translations & Descriptions:**
  * Queries Pixiv's own read-only `?lang=en` endpoints on artwork, novel, and tag pages to display official English tag subtitles (e.g., `#クラーラ(スターレイル) Clara (Star Rail)`) via React-safe CSS `::after` pseudo-elements — without changing your account language.
  * Displays English tag summaries in tag page headers.
* **Pixiv Encyclopedia (`dic.pixiv.net`):**
  * Automatically redirects to the official English article on `en-dic.pixiv.net` whenever one exists (skipping redirect if you intentionally clicked back from `en-dic.pixiv.net`).
  * For Japanese-only entries with no English equivalent, translates the UI and machine-translates the page with local caching (toggleable).
* **pixivcoban (`coban.pixiv.net`) & Settings / Payment Pages:**
  * Uses curated terminology for core payment/balance buttons (`coban` stays `coban`) and automatically machine-translates remaining Japanese notices/descriptions via `translate.googleapis.com` with `localStorage` caching.

## Menu Controls

Click your Tampermonkey / Violentmonkey extension icon on any supported page to access:

* **Toggle UI Translation (JA ↔ EN)** — Instantly switch between English and the original Japanese text.
* **Toggle Auto-Redirect dic.pixiv.net → English** *(on `dic.pixiv.net`)*
* **Toggle Machine Translation on JP-only dic.pixiv.net** *(on `dic.pixiv.net`)*
* **Clear Translation Caches** — Clears cached tag and machine translations stored in `localStorage`.

## Permissions

* `@connect translate.googleapis.com`: Used only for machine-translating `coban.pixiv.net`, pure-UI settings/account pages, JP-only `dic.pixiv.net` pages, and fallback tag excerpts.

## Contributing

Found an untranslated Pixiv or FANBOX UI button or menu label? Open an [Issue](https://github.com/Naitrate/pixiv-en-translator/issues) with the Japanese text (or a screenshot) or submit a pull request adding it to `EXACT_DICT`.

## License

[MIT](LICENSE)
