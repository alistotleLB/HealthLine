// Imported first by index.ts, before any module that reads a HEALTHLINE_* switch at load time (see test-switches.ts).
import { app } from 'electron'
import { scrubTestSwitches } from './test-switches'

scrubTestSwitches(process.env, app.isPackaged)
