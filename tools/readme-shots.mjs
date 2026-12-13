// Builds the app, then saves the README screenshots into docs/img/ (tests/e2e/readme-shots.spec.ts).
// Opens visible app windows while it runs.
import { spawnSync } from 'node:child_process'

process.env.README_SHOTS = '1'
const run = (cmd) => spawnSync(cmd, { shell: true, stdio: 'inherit', env: process.env }).status ?? 1

let code = run('npx electron-vite build')
if (code === 0) code = run('npx playwright test tests/e2e/readme-shots.spec.ts')
process.exit(code)
