// Settings > Backup (Stage 7 part 1): back up now, restore from a backup, automatic backups. Paths are chosen in
// native dialogs by the main process; this screen only shows them. Restore is confirmed in the app's own dialog.
import { useCallback, useEffect, useState } from 'react'
import { FolderOpen, LoaderCircle } from 'lucide-react'
import { missingFilesSentence, restoreMissingSentence } from '../../../shared/backup-words'
import type { BackupFrequency, BackupSchedule, BackupSummary, RestorePickResult } from '../../../shared/types'
import { getApi } from '../api'
import { Dialog } from '../components/Dialog'
import { errorText } from '../lib/errors'
import { fmtDate } from '../lib/format'

const pad = (n: number): string => String(n).padStart(2, '0')
/** "13 Dec 2026, 14:05" in local time. */
function when(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return `${fmtDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
}

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

const FREQUENCIES: { value: BackupFrequency; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'Every week' }
]

function autoLine(s: BackupSchedule): string {
  if (s.last && !s.last.ok) return `Last automatic backup: ${s.last.message ?? "couldn't save"}${s.lastSavedAt ? ` (last saved ${when(s.lastSavedAt)})` : ''}.`
  if (s.lastSavedAt) return `Last automatic backup: ${when(s.lastSavedAt)}.${s.last?.ok && s.last.message ? ' ' + s.last.message : ''}`
  if (s.running && s.frequency !== 'off') return 'Saving an automatic backup…'
  return 'No automatic backups yet.'
}

type Restore = Extract<RestorePickResult, { kind: 'ready' }>

export function BackupSettings() {
  const [schedule, setSchedule] = useState<BackupSchedule | null>(null)
  const [busy, setBusy] = useState<null | 'saving' | 'checking' | 'restoring'>(null)
  const [saved, setSaved] = useState<{ fileName: string; path: string; summary: BackupSummary; missingFiles: string[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [autoError, setAutoError] = useState<string | null>(null)
  const [restore, setRestore] = useState<Restore | null>(null)
  const [restarting, setRestarting] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setSchedule(await (await getApi()).backup.schedule())
    } catch (e) {
      setAutoError(errorText(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // An automatic backup is saved in the background; while one runs, show its result when it is done.
  const poll = schedule?.running === true
  useEffect(() => {
    if (!poll) return
    const t = window.setInterval(() => void refresh(), 2000)
    return () => window.clearInterval(t)
  }, [poll, refresh])

  const backUpNow = async (): Promise<void> => {
    setBusy('saving')
    setError(null)
    setSaved(null)
    try {
      const r = await (await getApi()).backup.saveNow()
      if (r.kind === 'saved') setSaved(r)
    } catch (e) {
      setError(`The backup wasn't saved. ${errorText(e)}`)
    } finally {
      setBusy(null)
    }
  }

  const pickRestore = async (): Promise<void> => {
    setBusy('checking')
    setError(null)
    setSaved(null)
    try {
      const r = await (await getApi()).backup.pickRestore()
      if (r.kind === 'ready') setRestore(r)
    } catch (e) {
      setError(`That backup can't be restored. ${errorText(e)}`)
    } finally {
      setBusy(null)
    }
  }

  const cancelRestore = (): void => {
    if (restore) void getApi().then((api) => api.backup.cancelRestore(restore.token))
    setRestore(null)
  }

  const doRestore = async (): Promise<void> => {
    if (!restore) return
    setBusy('restoring')
    setError(null)
    try {
      const r = await (await getApi()).backup.restore(restore.token)
      setRestarting(
        r.restored
          ? 'The backup is restored. HealthLine is restarting…'
          : `The restore couldn't finish, so your data was left as it was. ${r.message ?? ''} HealthLine is restarting…`
      )
    } catch (e) {
      setRestore(null)
      setError(`The backup wasn't restored. ${errorText(e)}`)
      setBusy(null)
    }
  }

  const setFrequency = async (f: BackupFrequency): Promise<void> => {
    setAutoError(null)
    try {
      setSchedule(await (await getApi()).backup.setFrequency(f))
    } catch (e) {
      setAutoError(errorText(e))
    }
  }

  const pickFolder = async (): Promise<void> => {
    setAutoError(null)
    try {
      setSchedule(await (await getApi()).backup.pickFolder())
    } catch (e) {
      setAutoError(errorText(e))
    }
  }

  const folder = schedule ? schedule.folder ?? schedule.defaultFolder : null

  return (
    <section className="settings-section" aria-labelledby="backup-title">
      <h2 id="backup-title" className="section-title">
        Backup
      </h2>
      <p className="caption">
        A backup is one file with your results, corrections, original reports, documents, timeline and settings. Keep it on another drive. Your AI key is not
        included; paste it again after restoring on a new computer.
      </p>
      <div className="backup-actions">
        <button type="button" className="btn btn-ink" onClick={() => void backUpNow()} disabled={busy !== null}>
          Back up now
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => void pickRestore()} disabled={busy !== null}>
          Restore from a backup…
        </button>
      </div>
      {busy && busy !== 'restoring' && (
        <p className="backup-busy" role="status">
          <LoaderCircle aria-hidden="true" size={16} className="spin" />
          {busy === 'saving' ? 'Saving the backup and checking it…' : 'Checking the backup…'}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <div className="backup-result" role="status">
          <p className="saved-line">Backup saved and checked.</p>
          {saved.missingFiles.length > 0 && <p className="field-error">{missingFilesSentence(saved.missingFiles)}</p>}
          <p className="backup-path" title={saved.path}>
            {saved.fileName} · {size(saved.summary.sizeBytes)} · {plural(saved.summary.results, 'result', 'results')},{' '}
            {plural(saved.summary.files, 'stored file', 'stored files')}
          </p>
          <div>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => void getApi().then((api) => api.backup.showSaved())}>
              <FolderOpen aria-hidden="true" size={16} />
              Show in folder
            </button>
          </div>
        </div>
      )}

      <fieldset className="field-set backup-auto">
        <legend className="field-label">Automatic backups</legend>
        <div className="backup-frequency">
          {FREQUENCIES.map((f) => (
            <label key={f.value} className="radio">
              <input
                type="radio"
                name="backup-frequency"
                value={f.value}
                checked={schedule?.frequency === f.value}
                disabled={!schedule}
                onChange={() => void setFrequency(f.value)}
              />
              {f.label}
            </label>
          ))}
        </div>
        {schedule && (
          <>
            <div className="backup-folder">
              <span className="backup-path" title={folder ?? undefined}>
                Folder: {folder}
                {schedule.folder === null && ' (the usual place)'}
              </span>
              <span className="backup-folder-actions">
                <button type="button" className="btn btn-secondary btn-small" onClick={() => void pickFolder()}>
                  Change folder…
                </button>
                {schedule.lastSavedAt && (
                  <button type="button" className="btn btn-secondary btn-small" onClick={() => void getApi().then((api) => api.backup.showFolder())}>
                    <FolderOpen aria-hidden="true" size={16} />
                    Open folder
                  </button>
                )}
              </span>
            </div>
            <p className={schedule.last && !schedule.last.ok ? 'backup-auto-status field-error' : 'backup-auto-status'} role="status">
              {autoLine(schedule)}
            </p>
            <p className="caption">HealthLine keeps the newest 5 automatic backups it saved in this folder, and always the last complete one. It checks when it opens and every hour while it is open.</p>
          </>
        )}
        {autoError && (
          <p className="field-error" role="alert">
            {autoError}
          </p>
        )}
      </fieldset>

      {restore && (
        <Dialog
          title="Restore this backup?"
          size="wide"
          alert
          onClose={() => (busy ? undefined : cancelRestore())}
          actions={
            restarting ? (
              <span />
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={cancelRestore} disabled={busy === 'restoring'} autoFocus>
                  Cancel
                </button>
                <button type="button" className="btn btn-danger" onClick={() => void doRestore()} disabled={busy === 'restoring'}>
                  {busy === 'restoring' && <LoaderCircle aria-hidden="true" size={16} className="spin" />}
                  {busy === 'restoring' ? 'Restoring…' : 'Replace and restore'}
                </button>
              </>
            )
          }
        >
          {restarting ? (
            <p role="status">{restarting}</p>
          ) : (
            <div className="backup-restore">
              <p className="backup-path" title={restore.fileName}>
                {restore.fileName}
              </p>
              <dl className="backup-facts">
                <dt>Made on</dt>
                <dd>{when(restore.summary.createdAt)}</dd>
                <dt>HealthLine version</dt>
                <dd>{restore.summary.appVersion}</dd>
                <dt>Profiles</dt>
                <dd>
                  {restore.summary.profiles.length === 0
                    ? 'None'
                    : restore.summary.profiles.map((p, i) => (
                        <span key={i} className="backup-profile">
                          {p.name}: {plural(p.results, 'result', 'results')}, {plural(p.documents, 'document', 'documents')}
                        </span>
                      ))}
                </dd>
                <dt>In all</dt>
                <dd>
                  {plural(restore.summary.results, 'result', 'results')}, {plural(restore.summary.documents, 'document', 'documents')},{' '}
                  {plural(restore.summary.files, 'stored file', 'stored files')} ({size(restore.summary.sizeBytes)})
                </dd>
              </dl>
              {restore.summary.missingFiles.length > 0 && <p className="field-error">{restoreMissingSentence(restore.summary.missingFiles)}</p>}
              <p className="field-error">This replaces everything now in HealthLine on this computer.</p>
              <p className="caption backup-path">
                A copy of your current data is saved first, in {restore.safetyFolder}. HealthLine restarts when the restore is done. Your AI key is not
                included; paste it again in Settings if this is a new computer.
              </p>
            </div>
          )}
        </Dialog>
      )}
    </section>
  )
}
