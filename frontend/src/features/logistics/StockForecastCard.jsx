import { CalendarClock, Info } from 'lucide-react'
import { useStockForecast } from '../../lib/queries.js'
import { formatDecimal, formatNumber, formatShortDay } from '../../lib/format.js'
import { Badge } from '../../components/ui/Badge.jsx'
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx'
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback.jsx'
import { Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'
import layout from '../layout.module.css'
import styles from './Logistics.module.css'
import { FORECAST_LEVELS } from './logistics.js'

const REFRESH_MS = 60_000 // les ventes d'une minute ne changent presque rien à une prévision en jours

function whenText(item) {
  if (item.daysLeft === 0) return 'Maintenant'
  if (item.daysLeft === null) return '—'
  return `dans ${formatDecimal(item.daysLeft)} j · ${formatShortDay(item.stockoutDate)}`
}

function historyText(days) {
  return days < 1 ? 'moins d’un jour' : `${formatDecimal(days)} jour${days >= 2 ? 's' : ''}`
}

/** Bonus prédiction : jours avant rupture au rythme des ventes récentes (GET /v1/forecast/stockouts). */
export function StockForecastCard({ products, limit = 8 }) {
  const forecast = useStockForecast({ refetchInterval: REFRESH_MS })
  const nameOf = (productId) => products.data?.find((product) => product.productId === productId)?.name ?? `Produit #${productId}`
  const data = forecast.data
  const atRisk = data?.items.filter((item) => ['out_of_stock', 'critical', 'warning'].includes(item.level)) ?? []

  return (
    <Card>
      <CardHeader
        title="Prévision des ruptures"
        description={
          data
            ? `Au rythme des ventes des ${data.windowDays} derniers jours (ou des ${data.recentWindowDays} derniers s’il est plus rapide) · stock de tous les entrepôts`
            : 'Au rythme des ventes récentes · stock de tous les entrepôts'
        }
      />
      <CardBody flush>
        {forecast.error ? (
          <ErrorState compact error={forecast.error} onRetry={forecast.refetch} />
        ) : forecast.isPending ? (
          <SkeletonRows rows={4} columns={6} />
        ) : data.items.length === 0 ? (
          <EmptyState compact icon={CalendarClock} title="Aucun produit en stock" />
        ) : (
          <>
            {data.historyDays < data.recentWindowDays && (
              <p className={`${layout.notice} ${styles.forecastNotice}`} role="status">
                <Info aria-hidden />
                Seulement {historyText(data.historyDays)} de ventes : prévision indicative, elle s’affine chaque jour.
              </p>
            )}
            <Table caption="Prévision des ruptures de stock">
              <thead>
                <tr>
                  <th scope="col">Niveau</th>
                  <th scope="col">Produit</th>
                  <th scope="col" className={table.cellNum}>
                    Stock
                  </th>
                  <th scope="col" className={table.cellNum}>
                    Ventes / jour
                  </th>
                  <th scope="col">Rupture prévue</th>
                  <th scope="col" className={table.cellNum}>
                    À commander ({data.coverDays} j)
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.slice(0, limit).map((item) => (
                  <tr key={item.productId}>
                    <td>
                      <Badge tone={FORECAST_LEVELS[item.level].tone} dot>
                        {FORECAST_LEVELS[item.level].label}
                      </Badge>
                    </td>
                    <td className={table.cellPrimary}>{nameOf(item.productId)}</td>
                    <td className={table.cellNum}>{formatNumber(item.available)}</td>
                    <td className={table.cellNum}>{formatDecimal(item.dailyRate)}</td>
                    <td className={item.level === 'ok' || item.level === 'no_sales' ? table.cellSecondary : undefined}>{whenText(item)}</td>
                    <td className={table.cellNum}>{item.suggestedReorder ? formatNumber(item.suggestedReorder) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
      </CardBody>
      {data && data.items.length > 0 && (
        <CardFooter>
          <span className={layout.muted}>
            {atRisk.length
              ? `${formatNumber(atRisk.length)} produit${atRisk.length > 1 ? 's' : ''} en rupture ou à moins de 14 jours`
              : 'Aucune rupture prévue dans les 14 jours'}
            {data.items.length > limit && ` · ${formatNumber(limit)} premiers sur ${formatNumber(data.items.length)}`}
          </span>
        </CardFooter>
      )}
    </Card>
  )
}
