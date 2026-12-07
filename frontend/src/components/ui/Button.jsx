import { forwardRef } from 'react'
import { Link } from 'react-router'
import { LoaderCircle } from 'lucide-react'
import styles from './Button.module.css'

/**
 * @param {'primary' | 'secondary' | 'ghost' | 'danger'} variant
 * @param {'sm' | 'md'} size
 * @param {import('react').ComponentType} icon icône affichée avant le libellé
 * @param {boolean} iconOnly bouton carré : `aria-label` obligatoire
 */
export const Button = forwardRef(function Button(
  { variant = 'secondary', size = 'md', icon: Icon, iconOnly = false, loading = false, disabled, className = '', children, type = 'button', ...props },
  ref,
) {
  const classes = [styles.button, styles[variant], styles[size], iconOnly && styles.iconOnly, className].filter(Boolean).join(' ')
  return (
    <button ref={ref} type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading ? <LoaderCircle className={`${styles.icon} ${styles.spin}`} aria-hidden /> : Icon && <Icon className={styles.icon} aria-hidden />}
      {!iconOnly && children}
    </button>
  )
})

/** Lien de navigation avec l'apparence d'un bouton (pas de <button> dans un <a>). */
export function ButtonLink({ to, variant = 'secondary', size = 'md', icon: Icon, className = '', children, ...props }) {
  const classes = [styles.button, styles[variant], styles[size], className].filter(Boolean).join(' ')
  return (
    <Link to={to} className={classes} {...props}>
      {Icon && <Icon className={styles.icon} aria-hidden />}
      {children}
    </Link>
  )
}
