// Settings: AI provider, model and the API key; then Backup (BackupSettings.tsx); then Updates (the same status as About). The key is pasted once into a password field, saved to
// Windows Credential Manager by the main process, and never shown again (only "A key is saved").
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, KeyRound } from 'lucide-react'
import type { AiProvider, AiSettings, AiStatus } from '../../../shared/types'
import { getApi } from '../api'
import { errorText } from '../lib/errors'
import { BackupSettings } from './BackupSettings'
import { UpdateStatus } from '../components/Release'
import { useUpdateState } from '../lib/updates'

export const DEFAULT_MODEL = 'claude-opus-5-6'

const PROVIDERS: { value: AiProvider; label: string; help: string }[] = [
  { value: 'anthropic', label: 'Anthropic Claude', help: 'Sends only your confirmed results, age and sex to Anthropic; Ask my records also sends your timeline (medicines, measurements, symptoms, illnesses, doctor\u2019s notes and document titles). Never your name. Needs an API key.' },
  { value: 'local', label: 'A model on this computer', help: 'Nothing leaves this computer. Needs a local model to be set up.' },
  { value: 'none', label: 'None (AI off)', help: 'No summaries are written. Everything else works as usual.' }
]

function statusLine(s: AiStatus | null): string {
  if (!s) return 'Checking…'
  if (s.state === 'ready') return `Ready: ${s.provider === 'anthropic' ? 'Anthropic' : 'local model'}, ${s.model}.`
  if (s.state === 'off') return `Off. ${s.message}`
  return `Not available right now. ${s.message}`
}

export function SettingsScreen({ onBack }: { onBack: () => void }) {
  const [settings, setSettings] = useState<AiSettings | null>(null)
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [provider, setProvider] = useState<AiProvider>('anthropic')
  const [model, setModel] = useState(DEFAULT_MODEL)
  const [key, setKey] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)

  const refresh = useCallback(async () => {
    try {
      const api = await getApi()
      const [s, st] = await Promise.all([api.ai.settings(), api.ai.status()])
      setSettings(s)
      setProvider(s.provider)
      setModel(s.model || DEFAULT_MODEL)
      setStatus(st)
      setLoadError(null)
    } catch (e) {
      setLoadError(errorText(e))
    }
  }, [])

  useEffect(() => {
    void refresh()
    heading.current?.focus()
  }, [refresh])

  const act = async (fn: () => Promise<AiSettings>, done: string): Promise<void> => {
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      setSettings(await fn())
      const api = await getApi()
      setStatus(await api.ai.status())
      setSaved(done)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const changed = settings !== null && (provider !== settings.provider || model.trim() !== settings.model)

  return (
    <div className="page-narrow">
      <div className="panel placeholder settings">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          <ArrowLeft aria-hidden="true" size={18} />
          Latest results
        </button>
        <h1 className="page-title" tabIndex={-1} ref={heading}>
          Settings
        </h1>

        {loadError && (
          <p className="field-error" role="alert">
            Couldn't load the AI settings. {loadError}
          </p>
        )}

        <section className="settings-section" aria-labelledby="ai-settings-title">
          <h2 id="ai-settings-title" className="section-title">
            AI summaries
          </h2>
          <p className="settings-status" role="status">
            {statusLine(status)}
          </p>

          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault()
              void act(async () => (await getApi()).ai.setSettings({ provider, model: model.trim() || DEFAULT_MODEL }), 'Settings saved.')
            }}
          >
            <fieldset className="field-set">
              <legend className="field-label">Provider</legend>
              {PROVIDERS.map((p) => (
                <label key={p.value} className="radio radio-block">
                  <input type="radio" name="provider" value={p.value} checked={provider === p.value} onChange={() => setProvider(p.value)} />
                  <span className="stack">
                    <span>{p.label}</span>
                    <span className="caption">{p.help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="field-label">
              Model
              <input className="input" value={model} onChange={(e) => setModel(e.target.value)} disabled={provider === 'none'} spellCheck={false} autoComplete="off" />
              <span className="caption">Default: {DEFAULT_MODEL}</span>
            </label>
            <div>
              <button type="submit" className="btn btn-ink" disabled={busy || !changed}>
                Save settings
              </button>
            </div>
          </form>

          {provider === 'anthropic' && (
            <form
              className="form key-form"
              onSubmit={(e) => {
                e.preventDefault()
                const k = key.trim()
                if (!k) return setError('Paste the key first.')
                setKey('')
                void act(async () => (await getApi()).ai.setKey(k), 'Key saved. It is stored in Windows Credential Manager and is not shown again.')
              }}
            >
              <label className="field-label">
                Anthropic API key
                <span className="key-row">
                  <input
                    className="input"
                    type="password"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder={settings?.hasKey ? 'Paste a new key to replace the saved one' : 'Paste your key, e.g. sk-ant-api…'}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button type="submit" className="btn btn-ink" disabled={busy || !key.trim()}>
                    <KeyRound aria-hidden="true" size={18} />
                    Save key
                  </button>
                </span>
              </label>
              <p className="caption">
                {settings?.hasKey ? 'A key is saved.' : 'No key saved yet.'} The key is kept in Windows Credential Manager, never in HealthLine's files, and is never shown again.
              </p>
              {settings?.hasKey && (
                <div>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void act(async () => (await getApi()).ai.clearKey(), 'Key removed.')}>
                    Remove key
                  </button>
                </div>
              )}
            </form>
          )}

          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
          {saved && (
            <p className="saved-line" role="status">
              {saved}
            </p>
          )}
        </section>

        <BackupSettings />
        <UpdatesSettings />
      </div>
    </div>
  )
}

function UpdatesSettings() {
  const state = useUpdateState()
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void getApi()
      .then((api) => api.app.info())
      .then((i) => alive && setVersion(i.version))
    return () => {
      alive = false
    }
  }, [])
  return (
    <section className="settings-section" aria-labelledby="updates-title">
      <h2 id="updates-title" className="section-title">
        Updates
      </h2>
      <p>HealthLine {version ?? '\u2026'}</p>
      <UpdateStatus state={state} />
    </section>
  )
}
