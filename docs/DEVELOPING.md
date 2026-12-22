# Developing HealthLine

HealthLine is an Electron + TypeScript + React app with a SQLite database (Electron's built-in `node:sqlite`, so there are no native modules to compile).

## Setup

Windows, a current Node.js LTS and Git.

```powershell
git clone https://github.com/alistotleLB/HealthLine.git
cd HealthLine
npm.cmd install
```

npm may block install scripts until you approve them (`npm install-scripts approve <package>`).

## Commands

| Command | What it does |
| --- | --- |
| `npm.cmd start` | Builds, then opens the app. |
| `npm run dev` | Development mode with hot reload. |
| `npm test` | Type check, unit tests (Vitest), then end-to-end tests (Playwright) against the built app in `out/`. |
| `npx playwright test -g "<name>"` | Run one end-to-end test while working (after `npm run build`). |
| `npm run dist` | Builds the installer and portable exe into `dist/`. |
| `npm run readme-shots` | Retakes the README screenshots in `docs/img/` from the demo profile (test data in `tests/support/demo.ts`). |
| `npm run samples` | Regenerates the synthetic sample reports in `samples/`. |
| `npm run icons` | Redraws the icon and installer art from `build/icon.svg`. |

Test windows (Ali's rule, 2026-12-16): end-to-end tests open real, full-size windows **behind** every other window
without taking focus, so you can keep working. `tests/e2e/helpers.ts` sets `HEALTHLINE_TEST_BEHIND=1` (and
`HEALTHLINE_SEND_TO_BACK` to `~/.claude/bin/send-to-back.ps1` when it exists); `src/main/test-window.ts` then shows
each window with `showInactive()` while see-through, lowers it with the script, and keeps it drawing while covered
(`disable-features=CalculateNativeWinOcclusion`, `disable-renderer-backgrounding`, `backgroundThrottling: false`).
The packaged app ignores the switch. A step that needs the foreground (keyboard shortcuts with Ctrl/Alt, drag,
right-click, hover) is announced first.

## Layout

- `src/shared/` types and the `window.healthline` API contract shared by both sides.
- `src/core/` pure calculations (trend, eGFR, ranges, units, test matching, plausibility). No I/O; every function has unit tests in `tests/unit/`.
- `src/main/` Electron main process: `db/` (the only code that touches SQLite), `extract/` (PDF text, OCR of scans and photos), `services/` (import, review, history), `ai/` (model interface, prompts; the API key lives in Windows Credential Manager), `updater.ts`.
- `src/preload/` exposes the API. `src/renderer/` the React UI; it never imports Electron or Node.
- `build/` icon and installer art. `tools/` the sample report generator and helper scripts.
- `docs/ARCHITECTURE.md` how each part works and why. `docs/CONVERSIONS.md` the unit conversion rules and their published sources. `docs/CALCULATIONS.md` the calculated values.

## Rules worth knowing

- Only confirmed results feed charts, calculations and AI. Printed text is never altered; corrections are stored beside it.
- The language model never does arithmetic or supplies conversion factors. A new conversion rule needs a published source, in the rule and in `docs/CONVERSIONS.md`.
- Synthetic data only. Tests set `HEALTHLINE_DATA_DIR` to a folder under `.test-data/`.
- AI tests use the offline stand-in model (`HEALTHLINE_AI_STANDIN=1`); tests never call a real API.
- No system message boxes: the app uses its own dialogs (native file pickers are the exception).
- The version lives only in `package.json`. `CHANGELOG.md` ships inside the app and is the source of What's new.

## Releases

1. Raise the version in `package.json` and add a `CHANGELOG.md` entry (at most 5 user-facing items).
2. `npm test` must pass.
3. `npm run dist`. Check that `dist/latest.yml` says the new version and that its sha512 matches `HealthLine-Setup.exe`.
4. Publish with `gh release create v<version> --notes-file docs/RELEASE-NOTES-<version>.md dist/HealthLine-Setup.exe dist/HealthLine-Setup.exe.blockmap dist/HealthLine-Portable.exe dist/latest.yml`.

Installed copies find the new version through `latest.yml` on the latest GitHub release (electron-updater). The download files have no version in their names, so the README's download links always point to the newest one.
