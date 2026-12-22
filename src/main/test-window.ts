// Test runs only (HEALTHLINE_TEST_BEHIND=1, set by tests/e2e/helpers.ts): HealthLine's windows are real and full size
// but open behind every other window without taking focus, and keep drawing while covered, so Ali can keep working
// during visual tests. The packaged app never sees the switch (packaged-env.ts removes every HEALTHLINE_* switch).
import { app, type BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'

export const testBehind = process.env.HEALTHLINE_TEST_BEHIND === '1'

/** Keeps a covered window drawing. Called before the app is ready (command-line switches apply only then). */
export function applyTestSwitches(): void {
  if (!testBehind) return
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
}

/**
 * Shows a window: normally, or in a test run behind every other window without activating it (invisible while it
 * is sent back). HEALTHLINE_SEND_TO_BACK names the script that lowers a window by its handle (Ali's
 * ~/.claude/bin/send-to-back.ps1); without it the window still opens without taking focus.
 */
export function showWindow(win: BrowserWindow): void {
  if (!testBehind) {
    win.show()
    return
  }
  win.setOpacity(0)
  win.showInactive()
  const reveal = (): void => {
    if (!win.isDestroyed()) win.setOpacity(1)
  }
  const script = process.env.HEALTHLINE_SEND_TO_BACK
  if (!script || process.platform !== 'win32') return reveal()
  const h = win.getNativeWindowHandle()
  const hwnd = h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0))
  execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-Hwnd', hwnd.toString()], { windowsHide: true }, reveal)
}
