import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { getLang, setLang, t } from './i18n.js'

// ---- Bottom sheet (native modal <dialog>) ---------------------------------

function canTransitionDisplay() {
  if (!window.CSS?.supports?.('transition-behavior', 'allow-discrete')) return false
  const probe = document.createElement('div')
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;'
  document.body.appendChild(probe)
  getComputedStyle(probe).display
  probe.style.display = 'none'
  const ok = getComputedStyle(probe).display === 'block'
  probe.remove()
  return ok
}

let exitSupported
async function closeAnimated(dialog) {
  exitSupported ??= window.CSS?.supports?.('overlay', 'auto') && canTransitionDisplay()
  if (!exitSupported) {
    dialog.setAttribute('data-closing', '')
    const running = dialog.getAnimations({ subtree: true })
    if (running.length) {
      await Promise.race([
        Promise.allSettled(running.map((a) => a.finished)),
        new Promise((resolve) => setTimeout(resolve, 600)),
      ])
    }
    dialog.removeAttribute('data-closing')
  }
  if (dialog.open) dialog.close()
}

export function Sheet({ open, onClose, title, children }) {
  const ref = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) closeAnimated(dialog)
  }, [open])

  useEffect(() => {
    const dialog = ref.current
    const onCancel = (event) => {
      event.preventDefault()
      onClose()
    }
    const onClick = (event) => {
      // A tap on the dimmed backdrop (outside the sheet) closes it. Only
      // the dialog itself is the target there; a button pressed with the
      // keyboard reports no position and must not count as outside.
      if (event.target !== dialog) return
      const box = dialog.getBoundingClientRect()
      const outside = event.clientY < box.top || event.clientY > box.bottom ||
        event.clientX < box.left || event.clientX > box.right
      if (outside) onClose()
    }
    dialog.addEventListener('cancel', onCancel)
    dialog.addEventListener('click', onClick)
    return () => {
      dialog.removeEventListener('cancel', onCancel)
      dialog.removeEventListener('click', onClick)
    }
  }, [onClose])

  return (
    <dialog ref={ref} className="sheet" aria-labelledby={titleId}>
      <div className="sheet-grip" aria-hidden="true" />
      <h1 id={titleId} className="sheet-title">{title}</h1>
      {open && children}
    </dialog>
  )
}

// ---- Toasts --------------------------------------------------------------

const ToastContext = createContext(() => {})

export function ToastProvider({ children }) {
  const [toast, setToast] = useState(null)
  const timer = useRef(0)
  const show = useCallback((text, tone = 'plain') => {
    clearTimeout(timer.current)
    setToast({ text, tone, key: Date.now() })
    timer.current = setTimeout(() => setToast(null), 3200)
  }, [])
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast-region" role="status" aria-live="polite">
        {toast && <div key={toast.key} className={`toast toast-${toast.tone}`}>{toast.text}</div>}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)

// ---- Segmented switch ----------------------------------------------------

export function Segmented({ value, options, onChange, label }) {
  const index = Math.max(0, options.findIndex((o) => o.value === value))
  return (
    <div className="segmented" role="tablist" aria-label={label}
      style={{ '--count': options.length, '--index': index }}>
      <span className="segmented-thumb" aria-hidden="true" />
      {options.map((option) => (
        <button key={option.value} type="button" role="tab"
          aria-selected={option.value === value}
          onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Spinner() {
  return <div className="spinner" role="status"><span className="sr-only">{t('loading')}</span></div>
}

// БГ / EN: the phone remembers the choice
export function LangSwitch({ compact = false }) {
  const current = getLang()
  return (
    <div className={`lang-switch${compact ? ' compact' : ''}`} role="group" aria-label={t('language')}>
      {[['bg', 'БГ'], ['en', 'EN']].map(([code, label]) => (
        <button key={code} type="button" lang={code} aria-pressed={current === code}
          onClick={() => setLang(code)}>
          {label}
        </button>
      ))}
    </div>
  )
}
