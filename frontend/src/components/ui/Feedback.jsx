import { CloudOff, RefreshCw } from 'lucide-react'
import { Button } from './Button.jsx'
import styles from './Feedback.module.css'

export function Skeleton({ width = '100%', height = 14, radius, className = '' }) {
  return <span className={`${styles.skeleton} ${className}`} style={{ width, height, borderRadius: radius }} aria-hidden />
}

export function SkeletonRows({ rows = 5, columns = 4 }) {
  return (
    <div className={styles.skeletonRows} role="status" aria-label="Chargement en cours">
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className={styles.skeletonRow} style={{ '--columns': columns }}>
          {Array.from({ length: columns }, (_, column) => (
            <Skeleton key={column} width={column === 0 ? '70%' : '50%'} />
          ))}
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ icon: Icon, title, description, action, compact = false }) {
  return (
    <div className={`${styles.empty} ${compact ? styles.compact : ''}`}>
      {Icon && (
        <span className={styles.emptyIcon}>
          <Icon aria-hidden />
        </span>
      )}
      <p className={styles.emptyTitle}>{title}</p>
      {description && <p className={styles.emptyDescription}>{description}</p>}
      {action && <div className={styles.emptyAction}>{action}</div>}
    </div>
  )
}

/** État d'erreur d'une requête, avec relance. */
export function ErrorState({ error, onRetry, compact = false }) {
  const unavailable = error?.isUnavailable
  return (
    <EmptyState
      compact={compact}
      icon={CloudOff}
      title={unavailable ? 'Service indisponible' : 'Impossible de charger les données'}
      description={error?.message}
      action={
        onRetry && (
          <Button size="sm" icon={RefreshCw} onClick={() => onRetry()}>
            Réessayer
          </Button>
        )
      }
    />
  )
}

export function Kbd({ children }) {
  return <kbd className={styles.kbd}>{children}</kbd>
}
