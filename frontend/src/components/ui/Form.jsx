import { cloneElement, forwardRef, isValidElement, useId } from 'react'
import { ChevronDown } from 'lucide-react'
import styles from './Form.module.css'

/**
 * Champ de formulaire : relie libellé, aide et message d'erreur au contrôle
 * via les attributs ARIA, sans que la page ait à gérer les identifiants.
 */
export function Field({ label, hint, error, required, children, className = '' }) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        required,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': [hintId, errorId].filter(Boolean).join(' ') || undefined,
      })
    : children

  return (
    <div className={`${styles.field} ${className}`}>
      <label className={styles.label} htmlFor={id}>
        {label}
        {required && <span className={styles.required} aria-hidden> *</span>}
      </label>
      {control}
      {error ? (
        <p className={styles.error} id={errorId}>
          {error}
        </p>
      ) : (
        hint && (
          <p className={styles.hint} id={hintId}>
            {hint}
          </p>
        )
      )}
    </div>
  )
}

export const Input = forwardRef(function Input({ icon: Icon, suffix, className = '', size = 'md', ...props }, ref) {
  if (!Icon && !suffix) {
    return <input ref={ref} className={`${styles.control} ${styles[size]} ${className}`} {...props} />
  }
  return (
    <div className={`${styles.affix} ${className}`}>
      {Icon && <Icon className={styles.affixIcon} aria-hidden />}
      <input ref={ref} className={`${styles.control} ${styles[size]} ${Icon ? styles.withIcon : ''} ${suffix ? styles.withSuffix : ''}`} {...props} />
      {suffix && <span className={styles.suffix}>{suffix}</span>}
    </div>
  )
})

export const Select = forwardRef(function Select({ className = '', size = 'md', children, ...props }, ref) {
  return (
    <div className={`${styles.selectWrap} ${className}`}>
      <select ref={ref} className={`${styles.control} ${styles.select} ${styles[size]}`} {...props}>
        {children}
      </select>
      <ChevronDown className={styles.chevron} aria-hidden />
    </div>
  )
})

export const Textarea = forwardRef(function Textarea({ className = '', ...props }, ref) {
  return <textarea ref={ref} className={`${styles.control} ${styles.textarea} ${className}`} {...props} />
})

export function FormGrid({ children, columns = 2 }) {
  return <div className={styles.grid} style={{ '--columns': columns }}>{children}</div>
}
