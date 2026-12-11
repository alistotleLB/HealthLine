// The app's own dialog (never alert/confirm). A modal <dialog>: focus is trapped, Escape closes,
// and focus returns to the control that opened it.
import { useEffect, useRef, type ReactNode } from 'react'

export function Dialog({ title, children, onClose, closeLabel = 'Close' }: { title: string; children: ReactNode; onClose: () => void; closeLabel?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    const opener = document.activeElement as HTMLElement | null
    if (el && !el.open) el.showModal()
    return () => opener?.focus?.()
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <h2 id="dialog-title" className="dialog-title">
        {title}
      </h2>
      <div className="dialog-body">{children}</div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>
          {closeLabel}
        </button>
      </div>
    </dialog>
  )
}
