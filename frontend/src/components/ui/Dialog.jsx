import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Button } from './Button.jsx'
import styles from './Dialog.module.css'

/**
 * Fenêtre modale basée sur l'élément natif <dialog> : piège du focus,
 * fermeture par Échap et couche « top layer » fournis par le navigateur.
 * @param {'center' | 'right'} placement « right » = panneau latéral
 */
export function Dialog({ open, onClose, title, description, children, footer, placement = 'center', size = 'md', labelledBy }) {
  const ref = useRef(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  const handleCancel = (event) => {
    event.preventDefault()
    onClose()
  }

  const handleBackdrop = (event) => {
    if (event.target === ref.current) onClose()
  }

  return (
    <dialog
      ref={ref}
      className={`${styles.dialog} ${styles[placement]} ${styles[size]}`}
      onCancel={handleCancel}
      onMouseDown={handleBackdrop}
      aria-labelledby={labelledBy}
    >
      {open && (
        <div className={styles.panel}>
          {title && (
            <header className={styles.header}>
              <div>
                <h2 className={styles.title}>{title}</h2>
                {description && <p className={styles.description}>{description}</p>}
              </div>
              <Button variant="ghost" size="sm" iconOnly icon={X} aria-label="Fermer" onClick={onClose} />
            </header>
          )}
          <div className={styles.body}>{children}</div>
          {footer && <footer className={styles.footer}>{footer}</footer>}
        </div>
      )}
    </dialog>
  )
}

export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = 'Confirmer', tone = 'primary', loading = false }) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={loading}>
            Annuler
          </Button>
          <Button variant={tone} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className={styles.confirmText}>{description}</p>
    </Dialog>
  )
}
