import styles from './Display.module.css'

/** En-tête de page : fil d'Ariane, titre, description et actions principales. */
export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <header className={styles.pageHeader}>
      <div className={styles.pageHeading}>
        {eyebrow && <p className={styles.eyebrow}>{eyebrow}</p>}
        <h1 className={styles.pageTitle}>{title}</h1>
        {description && <p className={styles.pageDescription}>{description}</p>}
      </div>
      {actions && <div className={styles.pageActions}>{actions}</div>}
    </header>
  )
}

/**
 * Indicateur clé. Pas de graphique : un chiffre, un libellé, un contexte.
 * @param {'neutral' | 'warning' | 'danger'} tone accent du contexte uniquement
 */
export function StatTile({ label, value, context, icon: Icon, tone = 'neutral', loading = false }) {
  return (
    <div className={styles.stat}>
      <div className={styles.statTop}>
        <span className={styles.statLabel}>{label}</span>
        {Icon && <Icon className={styles.statIcon} aria-hidden />}
      </div>
      {loading ? <span className={styles.statSkeleton} aria-hidden /> : <span className={`${styles.statValue} num`}>{value}</span>}
      {loading ? <span className={styles.statContext}>&nbsp;</span> : context && <span className={`${styles.statContext} ${styles[tone]}`}>{context}</span>}
    </div>
  )
}

/**
 * Jauge horizontale (taux d'occupation, part). Le pourcentage est affiché
 * à côté par l'appelant : la couleur n'est jamais la seule information.
 * @param {'brand' | 'warning' | 'danger'} tone
 */
export function Meter({ value, tone = 'brand', label }) {
  const clamped = Math.max(0, Math.min(1, value))
  return (
    <div
      className={styles.meter}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped * 100)}
      aria-label={label}
    >
      <span className={`${styles.meterFill} ${styles[`fill-${tone}`]}`} style={{ width: `${clamped * 100}%` }} />
    </div>
  )
}

/** Sélecteur segmenté pour un filtre à valeurs exclusives. */
export function Segmented({ options, value, onChange, label }) {
  return (
    <div className={styles.segmented} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          className={`${styles.segment} ${value === option.value ? styles.segmentActive : ''}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count != null && <span className={`${styles.segmentCount} num`}>{option.count}</span>}
        </button>
      ))}
    </div>
  )
}

/** Liste de propriétés clé/valeur (fiches détail). */
export function DescriptionList({ items }) {
  return (
    <dl className={styles.dl}>
      {items.map(({ term, value }) => (
        <div key={term} className={styles.dlRow}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Toolbar({ children }) {
  return <div className={styles.toolbar}>{children}</div>
}
