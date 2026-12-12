# UI Localization

`messages.json` lists UI message keys. `en.json` is the complete fallback; Simplified
Chinese uses the source messages. Other catalogs are initial machine translations
and may be incomplete or contain terminology that needs a native speaker's review.
`coverage.json` records exact per-locale coverage; do not describe these drafts as
fully localized or proofread. Unsupported or missing entries fall back to English.

Locale resolution follows Obsidian's `getLanguage()` API, with a legacy language
preference fallback for older app versions. Language changes take effect when the
plugin/app reloads. Notes, custom layer names, stored identifiers, resource paths,
export filenames, and mathematical formulas remain unchanged.

All catalogs are bundled in the plugin. Runtime localization is offline and never
sends note contents anywhere. `scripts/translate-ui.cjs` is a development-only,
explicitly run bootstrap tool that sends public UI labels to a translation service;
it is not included in the plugin entry point, build, or release workflow.
`node scripts/translate-ui.cjs --bundle-only` refreshes the catalog imports and
coverage report without network translation.

When adding a message, provide its English translation and preserve `{0}`, `{1}`
interpolation tokens. `tests/pages.test.cjs` checks coverage and token integrity.
