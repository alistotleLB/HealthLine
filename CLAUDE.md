# HealthLine: map and rules

Read `PROJECT.md` first (state, decisions, design direction). Requirements: `BUILD.md`.

## Map
- `src/shared/` types and the `window.healthline` API contract (types.ts, api.ts). Change it only on purpose; both sides depend on it.
- `src/core/` pure calculations (trend, eGFR, ranges, ruler geometry, number/date parsing, test matching, sample kinds (blood/urine/semen/stool, `sample.ts`), plausibility, unit conversion with cited rules in `conversion-rules.ts` and `docs/CONVERSIONS.md`). No I/O. Every function has unit tests in `tests/unit/`.
- `src/main/` Electron main: `db/` is the only code that touches SQLite (`node:sqlite`); `extract/` reads text PDFs (pdf.js); `services/` import, review, history and view models; `ai/` model interface, prompts, key in Credential Manager; `ipc.ts` registers handlers.
- `src/preload/` exposes the API. `src/renderer/` React UI; it never imports Electron or Node.
- `build/` installer art and icon (made by `tools/installer-art.mjs`); `npm run dist` makes the installer and portable exe in `dist/`.
- `tools/samples/` synthetic report generator. `samples/` its output.
- `tests/unit` (vitest), `tests/e2e` (Playwright against the built app in `out/`), `tests/support/` the invented demo profile (test data only: never import it from `src/`).

## Rules that break things when missed
- Only confirmed results feed charts, calculations and AI. Reported text is never altered; corrections are stored beside it.
- The language model never does arithmetic or supplies conversion factors.
- No better-sqlite3 or other native modules: no C++ tools on this PC.
- While working, run only the checks a change affects: `npx vitest run <test file or part of its name>` (seconds), and after `npm run build` `npx playwright test <file>` or `-g "<name>"`. Don't use `vitest related` for shared files such as `src/core/sample.ts`: it pulls in the slow import and OCR tests (almost 6 minutes). The full `npm test` runs once at the end of the round.
- Synthetic data only. Tests set HEALTHLINE_DATA_DIR to a folder under `.test-data/`.
- No system dialogs (`alert`, `confirm`, `dialog.showMessageBox`); the app's own dialogs only.
- Version lives only in package.json.
- A new conversion rule needs a looked-up published source in the rule and in docs/CONVERSIONS.md.
- AI tests use the stand-in model (HEALTHLINE_AI_STANDIN=1); never call the real API in tests.
- Test windows open behind other windows without focus (HEALTHLINE_TEST_BEHIND, `src/main/test-window.ts`); any new window or `show()`/`focus()` call goes through `showWindow`. See docs/DEVELOPING.md.
- A urine, semen or stool row must never be decided as a blood test (`core/sample.ts` + `core/match.ts`); keep `tests/unit/sample.test.ts` passing.
