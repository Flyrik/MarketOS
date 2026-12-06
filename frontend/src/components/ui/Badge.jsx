import styles from './Badge.module.css'

/**
 * Pastille d'état. La couleur n'est jamais seule porteuse du sens :
 * le libellé est toujours affiché, l'icône ou le point le renforcent.
 * @param {'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info'} tone
 */
export function Badge({ tone = 'neutral', icon: Icon, dot = false, children, className = '' }) {
  return (
    <span className={`${styles.badge} ${styles[tone]} ${className}`}>
      {Icon ? <Icon className={styles.icon} aria-hidden /> : dot && <span className={styles.dot} aria-hidden />}
      {children}
    </span>
  )
}
