/** Electron wraps main-process errors as "Error invoking remote method 'x': Error: message"; keep the message. */
export function errorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '') || 'Unknown error'
}
