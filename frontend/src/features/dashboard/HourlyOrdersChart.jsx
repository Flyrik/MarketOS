import { formatNumber } from '../../lib/format.js'
import styles from './HourlyOrdersChart.module.css'

/**
 * Commandes du jour heure par heure : 24 barres verticales (0 h → 23 h, heure de Paris).
 * Le survol affiche le détail ; le tableau caché reste lisible au lecteur d'écran.
 */
export function HourlyOrdersChart({ rows }) {
  const max = Math.max(...rows.map((row) => row.orders), 1)

  return (
    <figure className={styles.figure}>
      <div className={styles.bars} aria-hidden>
        {rows.map((row) => (
          <div key={row.hour} className={styles.column}>
            <span className={styles.track}>
              <span className={styles.bar} style={{ height: `${(row.orders / max) * 100}%` }} />
              <span className={styles.tooltip} role="presentation">
                <strong>{row.hour} h – {row.hour + 1} h</strong>
                <span>{formatNumber(row.orders)} commande{row.orders > 1 ? 's' : ''}</span>
              </span>
            </span>
            <span className={styles.label}>{row.hour % 3 === 0 ? `${row.hour}h` : ''}</span>
          </div>
        ))}
      </div>
      <table className="visually-hidden">
        <caption>Commandes du jour par heure</caption>
        <thead>
          <tr>
            <th>Heure</th>
            <th>Commandes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.hour}>
              <td>{row.hour} h</td>
              <td>{row.orders}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
