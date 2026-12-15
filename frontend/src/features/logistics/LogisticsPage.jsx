import { useMemo } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Gauge, PackageCheck, PackageOpen, RefreshCw, TriangleAlert, Truck, Warehouse } from 'lucide-react'
import { useAllProducts, useInventoryOverview, useOrders, usePermission, useUpdateOrderStatus } from '../../lib/queries.js'
import { formatCents, formatNumber, formatPercent, formatRelative } from '../../lib/format.js'
import { Badge } from '../../components/ui/Badge.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { PageHeader, StatTile } from '../../components/ui/Display.jsx'
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback.jsx'
import { useToast } from '../../app/context.js'
import { WarehouseUtilization } from '../inventory/StockWidgets.jsx'
import { LiveAlertsCard } from '../inventory/LiveAlertsCard.jsx'
import { StockForecastCard } from './StockForecastCard.jsx'
import { ORDER_STATUS_META } from '../orders/orderStatus.js'
import { FILL_ALERT, SHIPPING_STEPS } from './logistics.js'
import layout from '../layout.module.css'
import styles from './Logistics.module.css'

const REFRESH_MS = 10_000 // le stock change à chaque commande : l'écran se relit tout seul
const PER_COLUMN = 8

function FillRateCard({ inventory }) {
  const sites = [...(inventory.data?.sites ?? [])].sort((a, b) => b.utilization - a.utilization)
  const full = sites.filter((site) => site.utilization >= FILL_ALERT)
  return (
    <Card>
      <CardHeader
        title="Remplissage des entrepôts"
        description={`Stock disponible / capacité · alerte au-dessus de ${formatPercent(FILL_ALERT)}`}
        actions={
          <Link to="/stock" className={layout.inlineLink}>
            Gérer le stock <ArrowRight aria-hidden />
          </Link>
        }
      />
      <CardBody>
        {inventory.error ? (
          <ErrorState compact error={inventory.error} onRetry={inventory.refetch} />
        ) : inventory.isPending ? (
          <SkeletonRows rows={3} columns={1} />
        ) : sites.length === 0 ? (
          <EmptyState compact icon={Warehouse} title="Aucun entrepôt" />
        ) : (
          <div className={styles.sites}>
            {full.length > 0 && (
              <p className={`${layout.notice} ${layout.noticeWarning}`} role="status">
                <TriangleAlert aria-hidden />
                {full.length === 1
                  ? `${full[0].name} dépasse ${formatPercent(FILL_ALERT)} : prévoir un transfert vers un autre entrepôt.`
                  : `${full.length} entrepôts dépassent ${formatPercent(FILL_ALERT)} : prévoir des transferts.`}
              </p>
            )}
            {sites.map((site) => (
              <div key={site.id} className={styles.site}>
                <WarehouseUtilization site={site} />
                {site.utilization >= FILL_ALERT && (
                  <Badge tone="danger" icon={TriangleAlert}>
                    Plus de {formatPercent(FILL_ALERT)}
                  </Badge>
                )}
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

function ShipmentColumn({ step, orders, canUpdate, update, onAdvance }) {
  const meta = ORDER_STATUS_META[step.status]
  return (
    <section className={styles.column} aria-labelledby={`step-${step.status}`}>
      <header className={styles.columnHeader}>
        <h3 id={`step-${step.status}`} className={styles.columnTitle}>
          <meta.icon aria-hidden />
          {step.title}
        </h3>
        <Badge tone={orders.length ? meta.tone : 'neutral'}>
          <span className="num">{formatNumber(orders.length)}</span>
        </Badge>
      </header>
      {orders.length === 0 ? (
        <p className={styles.columnEmpty}>Aucune commande</p>
      ) : (
        <ul className={styles.orders}>
          {orders.slice(0, PER_COLUMN).map((order) => (
            <li key={order.id} className={styles.order}>
              <div>
                <p className={styles.orderId}>#{order.id}</p>
                <p className={styles.orderMeta}>
                  <span className="num">{formatCents(order.totalCents)}</span> · {formatRelative(order.createdAt)}
                </p>
              </div>
              {canUpdate && (
                <Button
                  size="sm"
                  onClick={() => onAdvance(order, step)}
                  loading={update.isPending && update.variables?.orderId === order.id}
                  disabled={update.isPending && update.variables?.orderId !== order.id}
                >
                  {step.action}
                </Button>
              )}
            </li>
          ))}
          {orders.length > PER_COLUMN && (
            <li className={styles.more}>
              <Link to={`/commandes?statut=${step.status}`} className={layout.inlineLink}>
                +{formatNumber(orders.length - PER_COLUMN)} autre{orders.length - PER_COLUMN > 1 ? 's' : ''} <ArrowRight aria-hidden />
              </Link>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}

function ShipmentsCard({ orders, byStatus }) {
  const canUpdate = usePermission('orders.updateStatus')
  const update = useUpdateOrderStatus()
  const toast = useToast()
  const delivered = byStatus.delivered?.length ?? 0

  const onAdvance = async (order, step) => {
    try {
      await update.mutateAsync({ orderId: order.id, status: step.next })
      toast.success('Commande mise à jour', `#${order.id} : ${ORDER_STATUS_META[step.next].label}`)
    } catch (error) {
      toast.error('Mise à jour impossible', error.message)
    }
  }

  return (
    <Card>
      <CardHeader
        title="Expéditions"
        description={`Commandes payées jusqu’à la livraison, les plus anciennes d’abord · ${formatNumber(delivered)} livrée${delivered > 1 ? 's' : ''}`}
        actions={
          <Link to="/commandes" className={layout.inlineLink}>
            Toutes les commandes <ArrowRight aria-hidden />
          </Link>
        }
      />
      <CardBody>
        {orders.error ? (
          <ErrorState compact error={orders.error} onRetry={orders.refetch} />
        ) : orders.isPending ? (
          <SkeletonRows rows={3} columns={3} />
        ) : (
          <div className={styles.pipeline}>
            {SHIPPING_STEPS.map((step) => (
              <ShipmentColumn
                key={step.status}
                step={step}
                orders={byStatus[step.status] ?? []}
                canUpdate={canUpdate}
                update={update}
                onAdvance={onAdvance}
              />
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  )
}

export function LogisticsPage() {
  const products = useAllProducts()
  const inventory = useInventoryOverview({ refetchInterval: REFRESH_MS })
  const orders = useOrders({ refetchInterval: REFRESH_MS })

  const byStatus = useMemo(() => {
    const groups = {}
    // Premier payé, premier expédié : la plus ancienne commande en haut de chaque colonne
    for (const order of [...(orders.data ?? [])].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id)) {
      ;(groups[order.status] ??= []).push(order)
    }
    return groups
  }, [orders.data])

  const sites = inventory.data?.sites ?? []
  const units = sites.reduce((sum, site) => sum + site.units, 0)
  const capacity = sites.reduce((sum, site) => sum + site.capacityUnits, 0)
  const full = sites.filter((site) => site.utilization >= FILL_ALERT)
  const toPrepare = byStatus.paid ?? []
  const inTransit = (byStatus.preparing?.length ?? 0) + (byStatus.shipped?.length ?? 0)
  const delivered = byStatus.delivered?.length ?? 0
  const stockError = Boolean(inventory.error)
  const ordersError = Boolean(orders.error)

  const tiles = [
    <StatTile
      key="fill"
      label="Remplissage global"
      icon={Gauge}
      loading={inventory.isPending}
      value={stockError ? '—' : formatPercent(capacity ? units / capacity : 0)}
      context={stockError ? 'Stock indisponible' : `${formatNumber(units)} unités sur ${formatNumber(capacity)}`}
      tone={stockError ? 'danger' : 'neutral'}
    />,
    <StatTile
      key="full"
      label={`Entrepôts au-dessus de ${formatPercent(FILL_ALERT)}`}
      icon={Warehouse}
      loading={inventory.isPending}
      value={stockError ? '—' : formatNumber(full.length)}
      context={stockError ? 'Stock indisponible' : full.length ? full.map((site) => site.name).join(', ') : `Sur ${formatNumber(sites.length)} entrepôts`}
      tone={stockError || full.length ? 'danger' : 'neutral'}
    />,
    <StatTile
      key="prepare"
      label="Commandes à préparer"
      icon={PackageOpen}
      loading={orders.isPending}
      value={ordersError ? '—' : formatNumber(toPrepare.length)}
      context={ordersError ? 'Service indisponible' : toPrepare.length ? `La plus ancienne : ${formatRelative(toPrepare[0].createdAt)}` : 'Tout est parti'}
      tone={ordersError ? 'danger' : toPrepare.length ? 'warning' : 'neutral'}
    />,
    <StatTile
      key="transit"
      label="En cours de livraison"
      icon={Truck}
      loading={orders.isPending}
      value={ordersError ? '—' : formatNumber(inTransit)}
      context={ordersError ? 'Service indisponible' : `${formatNumber(delivered)} déjà livrée${delivered > 1 ? 's' : ''}`}
      tone={ordersError ? 'danger' : 'neutral'}
    />,
  ]

  return (
    <>
      <PageHeader
        title="Logistique"
        description="Remplissage des entrepôts, alertes de stock en direct (Kafka → Spark Streaming), prévision des ruptures et expéditions. Actualisé toutes les 10 s."
        actions={
          <Button icon={RefreshCw} onClick={() => Promise.all([inventory.refetch(), orders.refetch()])} loading={orders.isFetching && !orders.isPending}>
            Actualiser
          </Button>
        }
      />

      <div className={layout.stack}>
        <Card aria-label="Indicateurs logistiques">
          <div className={layout.kpis} style={{ '--kpi-count': tiles.length }}>
            {tiles}
          </div>
        </Card>

        <div className={layout.split}>
          <LiveAlertsCard products={products} limit={8} />
          <FillRateCard inventory={inventory} />
        </div>

        <StockForecastCard products={products} />

        <ShipmentsCard orders={orders} byStatus={byStatus} />

        {!ordersError && !orders.isPending && !(orders.data ?? []).length && (
          <EmptyState icon={PackageCheck} title="Aucune commande" description="Les commandes payées apparaissent ici, prêtes à être préparées." />
        )}
      </div>
    </>
  )
}
