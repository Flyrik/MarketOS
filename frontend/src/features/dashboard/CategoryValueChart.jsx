import { formatCents, formatPercent, capitalize } from '../../lib/format.js'
import styles from './CategoryValueChart.module.css'

/**
 * Barres horizontales, série unique (une teinte), triées par valeur.
 * Chaque barre porte son libellé et sa valeur : pas de légende nécessaire.
 * Le survol affiche le détail ; le tableau sous-jacent reste lisible au lecteur d'écran.
 */
export function CategoryValueChart({ rows }) {
  const max = Math.max(...rows.map((row) => row.valueCents), 1)
  const total = rows.reduce((sum, row) => sum + row.valueCents, 0)

  return (
    <figure className={styles.figure}>
      <ul className={styles.rows} aria-hidden>
        {rows.map((row) => (
          <li key={row.category} className={styles.row}>
            <span className={styles.label}>{capitalize(row.category)}</span>
            <span className={styles.track}>
              <span className={styles.bar} style={{ width: `${(row.valueCents / max) * 100}%` }} />
              <span className={styles.tooltip} role="presentation">
                <strong>{capitalize(row.category)}</strong>
                <span>{formatCents(row.valueCents)} · {formatPercent(row.valueCents / total)} du total</span>
                <span>{row.units} unités · {row.references} références</span>
              </span>
            </span>
            <span className={`${styles.value} num`}>{formatCents(row.valueCents)}</span>
          </li>
        ))}
      </ul>
      <table className="visually-hidden">
        <caption>Valeur du stock par catégorie</caption>
        <thead>
          <tr>
            <th>Catégorie</th>
            <th>Valeur</th>
            <th>Unités</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.category}>
              <td>{row.category}</td>
              <td>{formatCents(row.valueCents)}</td>
              <td>{row.units}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
