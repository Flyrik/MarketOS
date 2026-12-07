import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { ToastContext } from '../../app/context.js'
import styles from './Toast.module.css'

const ICONS = { success: CircleCheck, error: CircleAlert, info: Info }
const DURATION_MS = 5000

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const counter = useRef(0)
  const regionRef = useRef(null)

  // La zone est un popover : elle passe dans la « top layer » du navigateur,
  // au-dessus des <dialog> modaux. Le dernier élément affiché étant au sommet,
  // on la ré-affiche à chaque notification et à chaque ouverture de modale.
  const hasToasts = toasts.length > 0
  useEffect(() => {
    const region = regionRef.current
    if (!region?.showPopover || !hasToasts) return undefined
    const raise = () => {
      if (region.matches(':popover-open')) region.hidePopover()
      region.showPopover()
    }
    raise()
    const observer = new MutationObserver((mutations) => {
      if (mutations.some((mutation) => mutation.target instanceof HTMLDialogElement && mutation.target.open)) raise()
    })
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] })
    return () => observer.disconnect()
  }, [hasToasts, toasts])

  const dismiss = useCallback((id) => {
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  const push = useCallback(
    (tone, title, description) => {
      counter.current += 1
      const id = counter.current
      setToasts((current) => [...current.slice(-3), { id, tone, title, description }])
      window.setTimeout(() => dismiss(id), DURATION_MS)
    },
    [dismiss],
  )

  const api = useMemo(
    () => ({
      success: (title, description) => push('success', title, description),
      error: (title, description) => push('error', title, description),
      info: (title, description) => push('info', title, description),
    }),
    [push],
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div ref={regionRef} popover="manual" className={styles.region} role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map((toast) => {
          const Icon = ICONS[toast.tone]
          return (
            <div key={toast.id} className={`${styles.toast} ${styles[toast.tone]}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
              <Icon className={styles.icon} aria-hidden />
              <div className={styles.content}>
                <p className={styles.title}>{toast.title}</p>
                {toast.description && <p className={styles.description}>{toast.description}</p>}
              </div>
              <button type="button" className={styles.close} onClick={() => dismiss(toast.id)} aria-label="Fermer la notification">
                <X aria-hidden />
              </button>
            </div>
          )
        })}
      </div>
    </ToastContext.Provider>
  )
}
