// After a restore the database is closed and HealthLine restarts about 1.5 s later. Calls from the screen in that
// window would hit the closed database and show a raw error; they get one plain sentence instead.
// No electron import: unit tests run this in plain Node.

export const RESTARTING_MESSAGE = 'HealthLine is restarting. Wait a moment; it opens again by itself.'

let restarting = false

/** From here every screen call is refused until the app restarts. */
export function markRestarting(): void {
  restarting = true
}

export function isRestarting(): boolean {
  return restarting
}

export function resetRestartingForTests(): void {
  restarting = false
}

/** Wraps an IPC handler so it is refused while HealthLine restarts. */
export function guardWhileRestarting<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  return (...args: A): R => {
    if (restarting) throw new Error(RESTARTING_MESSAGE)
    return fn(...args)
  }
}
