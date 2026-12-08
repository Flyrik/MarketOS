import { CircleAlert, CircleCheck, CircleX, TriangleAlert } from 'lucide-react'
import { Badge } from '../../components/ui/Badge.jsx'
import { Meter } from '../../components/ui/Display.jsx'
import { formatNumber, formatPercent } from '../../lib/format.js'
import { getStockLevel, getUtilizationTone } from '../../lib/stock.js'
import styles from './StockWidgets.module.css'

const LEVEL_ICONS = { out: CircleX, critical: CircleAlert, low: TriangleAlert, ok: CircleCheck }

export function StockLevelBadge({ quantity }) {
  const level = getStockLevel(quantity)
  return (
    <Badge tone={level.tone} icon={LEVEL_ICONS[level.id]}>
      {level.label}
    </Badge>
  )
}

/** Occupation d'un entrepôt : nom, unités / capacité, jauge et pourcentage. */
export function WarehouseUtilization({ site }) {
  const tone = getUtilizationTone(site.utilization)
  return (
    <div className={styles.site}>
      <div className={styles.siteTop}>
        <span className={styles.siteName}>{site.name}</span>
        <span className={`${styles.sitePercent} num`}>{formatPercent(site.utilization)}</span>
      </div>
      <Meter value={site.utilization} tone={tone} label={`Occupation de ${site.name}`} />
      <span className={`${styles.siteMeta} num`}>
        {formatNumber(site.units)} / {formatNumber(site.capacityUnits)} unités · {site.references} référence{site.references > 1 ? 's' : ''}
      </span>
    </div>
  )
}
