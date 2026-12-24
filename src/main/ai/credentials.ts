// Where the API key lives. The key never leaves the main process and is never written to a file, a log or argv.
// Windows: Windows Credential Manager through the Win32 credential API (CredWriteW/CredReadW/CredDeleteW),
// called from a PowerShell child process with Add-Type P/Invoke, so no native Node module is needed.
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'

export interface CredentialStore {
  get(): Promise<string | null>
  set(secret: string): Promise<void>
  clear(): Promise<void>
}

export const DEFAULT_CREDENTIAL_TARGET = 'HealthLine/anthropic'

/** For tests and non-Windows runs. Lives only as long as the process. */
export class MemoryCredentialStore implements CredentialStore {
  private secret: string | null
  constructor(initial: string | null = null) {
    this.secret = initial
  }
  async get(): Promise<string | null> {
    return this.secret
  }
  async set(secret: string): Promise<void> {
    this.secret = secret
  }
  async clear(): Promise<void> {
    this.secret = null
  }
}

/**
 * Remembers, in this process's memory only, what another store answered, so status checks and AI calls do not start
 * PowerShell each time (audit A16). Saving or removing the key through it updates the remembered answer; a failed
 * read is not remembered (the next call asks again), and a failed save or removal forgets it. A key changed outside
 * HealthLine (in Windows Credential Manager itself) is seen after a restart. Never written anywhere or logged.
 */
export class CachedCredentialStore implements CredentialStore {
  private known = false
  private secret: string | null = null
  private pending: Promise<string | null> | null = null
  /** Bumped on every save or removal, so a read that started before one never overwrites its result. */
  private generation = 0

  constructor(private readonly inner: CredentialStore) {}

  async get(): Promise<string | null> {
    if (this.known) return this.secret
    if (!this.pending) {
      const gen = this.generation
      const read = this.inner.get().then((v) => {
        if (gen === this.generation) {
          this.secret = v
          this.known = true
        }
        return v
      })
      this.pending = read
      // Cleared on either outcome; a rejection is still delivered to the callers awaiting `read`.
      read.then(
        () => this.forgetPending(read),
        () => this.forgetPending(read)
      )
    }
    return this.pending
  }

  private forgetPending(p: Promise<string | null>): void {
    if (this.pending === p) this.pending = null
  }

  async set(secret: string): Promise<void> {
    this.invalidate()
    await this.inner.set(secret)
    this.invalidate()
    this.secret = secret
    this.known = true
  }

  async clear(): Promise<void> {
    this.invalidate()
    await this.inner.clear()
    this.invalidate()
    this.secret = null
    this.known = true
  }

  private invalidate(): void {
    this.generation++
    this.known = false
    this.secret = null
    this.pending = null
  }
}

// The C# shim. The secret travels only through stdin and stdout of the child process.
const CRED_CS = `
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class HlCred {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public int CredentialBlobSize; public IntPtr CredentialBlob; public int Persist;
    public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredWrite(ref CREDENTIAL c, int flags);
  [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredRead(string target, int type, int flags, out IntPtr c);
  [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CredDelete(string target, int type, int flags);
  [DllImport("advapi32.dll")]
  static extern void CredFree(IntPtr p);
  public static int Write(string target, string secret) {
    byte[] b = Encoding.Unicode.GetBytes(secret);
    CREDENTIAL c = new CREDENTIAL();
    c.Type = 1; c.TargetName = target; c.Persist = 2; c.UserName = "HealthLine";
    c.CredentialBlobSize = b.Length;
    c.CredentialBlob = Marshal.AllocHGlobal(b.Length);
    try {
      Marshal.Copy(b, 0, c.CredentialBlob, b.Length);
      return CredWrite(ref c, 0) ? 0 : Marshal.GetLastWin32Error();
    } finally { Marshal.FreeHGlobal(c.CredentialBlob); }
  }
  public static string Read(string target) {
    IntPtr p;
    if (!CredRead(target, 1, 0, out p)) {
      int e = Marshal.GetLastWin32Error();
      if (e == 1168) return null;
      throw new Exception("CredRead failed " + e);
    }
    try {
      CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
      if (c.CredentialBlobSize == 0) return "";
      byte[] b = new byte[c.CredentialBlobSize];
      Marshal.Copy(c.CredentialBlob, b, 0, c.CredentialBlobSize);
      return Encoding.Unicode.GetString(b);
    } finally { CredFree(p); }
  }
  public static int Delete(string target) {
    if (CredDelete(target, 1, 0)) return 0;
    int e = Marshal.GetLastWin32Error();
    return e == 1168 ? 0 : e;
  }
}
`

function psScript(op: 'get' | 'set' | 'clear', target: string): string {
  // The target is ours (a constant or a test name), never user input; still quote it safely for PowerShell.
  const t = `'${target.replace(/'/g, "''")}'`
  const head = `$ErrorActionPreference = 'Stop'\nAdd-Type -TypeDefinition @'\n${CRED_CS}\n'@\n`
  if (op === 'set')
    return `${head}$s = [Console]::In.ReadToEnd()\n$r = [HlCred]::Write(${t}, $s)\n$s = $null\nif ($r -ne 0) { [Console]::Error.Write('write ' + $r); exit 3 }\nexit 0\n`
  if (op === 'clear') return `${head}$r = [HlCred]::Delete(${t})\nif ($r -ne 0) { [Console]::Error.Write('delete ' + $r); exit 3 }\nexit 0\n`
  return `${head}$v = [HlCred]::Read(${t})\nif ($null -eq $v) { exit 2 }\n[Console]::Out.Write($v)\nexit 0\n`
}

interface PsResult {
  code: number | null
  stdout: string
  stderr: string
}

/** Starts the helper process; tests replace it with a fake one. */
export type StartHelper = (command: string, args: string[]) => ChildProcessWithoutNullStreams
const startHelper: StartHelper = (command, args) => spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })

function runPowerShell(start: StartHelper, script: string, stdin: string | null, timeoutMs: number): Promise<PsResult> {
  return new Promise((resolve, reject) => {
    // -EncodedCommand keeps the script out of quoting trouble; the secret is never in argv.
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    const child = start('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded])
    let undelivered = false
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('Windows Credential Manager did not answer in time.'))
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d: string) => (stdout += d))
    child.stderr.on('data', (d: string) => (stderr += d))
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(new Error(`Could not start PowerShell: ${err.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      // The helper stopped before it had read what was sent: never a success, whatever its exit code says.
      if (undelivered && code === 0) reject(new Error('Windows Credential Manager closed too early.'))
      else resolve({ code, stdout, stderr })
    })
    // Without this, a helper that stops early (blocked by Windows, say) would crash HealthLine with an unhandled
    // write error (audit V6). 'close' follows and reports the failure.
    child.stdin.on('error', () => {
      undelivered = stdin !== null
    })
    child.stdin.end(stdin ?? '', 'utf8')
  })
}

/** Keeps one secret in Windows Credential Manager under a generic credential target. */
export class WindowsCredentialStore implements CredentialStore {
  constructor(
    private readonly target: string = DEFAULT_CREDENTIAL_TARGET,
    private readonly timeoutMs = 30_000,
    private readonly start: StartHelper = startHelper
  ) {}

  async get(): Promise<string | null> {
    const r = await runPowerShell(this.start, psScript('get', this.target), null, this.timeoutMs)
    if (r.code === 2) return null
    if (r.code !== 0) throw new Error('Could not read the key from Windows Credential Manager.')
    return r.stdout
  }

  async set(secret: string): Promise<void> {
    const r = await runPowerShell(this.start, psScript('set', this.target), secret, this.timeoutMs)
    if (r.code !== 0) throw new Error('Could not save the key in Windows Credential Manager.')
  }

  async clear(): Promise<void> {
    const r = await runPowerShell(this.start, psScript('clear', this.target), null, this.timeoutMs)
    if (r.code !== 0) throw new Error('Could not remove the key from Windows Credential Manager.')
  }
}
