// The app's own dialog (never alert/confirm). A modal <dialog>: focus is trapped, Escape closes,
// and focus returns to the control that opened it. `actions` replaces the single Close button
// (put autoFocus on the safe choice); `size` widens it for lists and the page viewer.
import { useEffect, useId, useRef, type ReactNode } from 'react'

export function Dialog({
  title,
  children,
  onClose,
  closeLabel = 'Close',
  actions,
  size = 'normal',
  alert = false
}: {
  title: string
  children: ReactNode
  onClose: () => void
  closeLabel?: string
  actions?: ReactNode
  size?: 'normal' | 'wide' | 'page'
  alert?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = 'dlg' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  useEffect(() => {
    const el = ref.current
    const opener = document.activeElement as HTMLElement | null
    if (el && !el.open) el.showModal()
    return () => opener?.focus?.()
  }, [])
  return (
    <dialog
      ref={ref}
      className={size === 'normal' ? 'dialog' : `dialog dialog-${size}`}
      role={alert ? 'alertdialog' : undefined}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      <div className="dialog-body">{children}</div>
      <div className="dialog-actions">
        {actions ?? (
          <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
            {closeLabel}
          </button>
        )}
      </div>
    </dialog>
  )
}
