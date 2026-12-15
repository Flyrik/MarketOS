import { TriangleAlert } from 'lucide-react'
import { useStockAlerts } from '../../lib/queries.js'
import { formatRelative } from '../../lib/format.js'
import { Badge } from '../../components/ui/Badge.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback.jsx'
import { Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'

const ALERT_LEVELS = {
  rupture: { label: 'Rupture', tone: 'danger' },
  critique: { label: 'Critique', tone: 'warning' },
}

/** Volet 4 : alertes levées par Spark Streaming (Debezium → Kafka → Spark → Postgres → API inventory). */
export function LiveAlertsCard({ products, limit = 6 }) {
  const alerts = useStockAlerts()
  const nameOf = (productId) => products.data?.find((product) => product.productId === productId)?.name ?? `Produit #${productId}`
  return (
    <Card>
      <CardHeader title="Alertes de stock en direct" description="Détectées par Spark Streaming dans le flux Kafka · actualisé toutes les 2 s" />
      <CardBody flush>
        {alerts.error ? (
          <ErrorState compact error={alerts.error} onRetry={alerts.refetch} />
        ) : alerts.isPending ? (
          <SkeletonRows rows={3} columns={5} />
        ) : alerts.data.length === 0 ? (
          <EmptyState compact icon={TriangleAlert} title="Aucune alerte" description="Une alerte apparaît quelques secondes après qu’un stock passe sous le seuil." />
        ) : (
          <Table caption="Alertes de stock en direct">
            <thead>
              <tr>
                <th scope="col">Niveau</th>
                <th scope="col">Produit</th>
                <th scope="col">Entrepôt</th>
                <th scope="col" className={table.cellNum}>
                  Stock
                </th>
                <th scope="col">Quand</th>
              </tr>
            </thead>
            <tbody>
              {alerts.data.slice(0, limit).map((alert) => (
                <tr key={alert.eventId}>
                  <td>
                    <Badge tone={ALERT_LEVELS[alert.level].tone} dot>
                      {ALERT_LEVELS[alert.level].label}
                    </Badge>
                  </td>
                  <td className={table.cellPrimary}>{nameOf(alert.productId)}</td>
                  <td>{alert.warehouseName ?? `#${alert.warehouseId}`}</td>
                  <td className={table.cellNum}>
                    {alert.quantityBefore ?? '?'} → {alert.quantityAfter}
                  </td>
                  <td className={table.cellSecondary}>{formatRelative(alert.eventTime)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardBody>
    </Card>
  )
}
