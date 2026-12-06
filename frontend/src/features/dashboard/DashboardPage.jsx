import { useMemo } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Boxes, Euro, Package, RefreshCw, ShoppingCart, TriangleAlert, Warehouse } from 'lucide-react'
import { useAllProducts, useInventoryOverview, useOrders, usePermission, useServiceHealth } from '../../lib/queries.js'
import { useSession } from '../../lib/auth/session.js'
import { formatCents, formatNumber, formatPercent, formatRelative } from '../../lib/format.js'
import { getStockLevel, isAlert } from '../../lib/stock.js'
import { Button } from '../../components/ui/Button.jsx'
import { Badge } from '../../components/ui/Badge.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { PageHeader, StatTile } from '../../components/ui/Display.jsx'
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback.jsx'
import { Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'
import { CategoryValueChart } from './CategoryValueChart.jsx'
import { StockLevelBadge, WarehouseUtilization } from '../inventory/StockWidgets.jsx'
import { OrderStatusBadge } from '../orders/OrderStatusBadge.jsx'
import layout from '../layout.module.css'
import styles from './DashboardPage.module.css'

const today = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())

function useStockMetrics(inventory, products) {
  return useMemo(() => {
    const lines = inventory.data?.lines ?? []
    const sites = inventory.data?.sites ?? []
    const units = lines.reduce((sum, line) => sum + line.availableQuantity, 0)
    const capacity = sites.reduce((sum, site) => sum + site.capacityUnits, 0)
    const alerts = lines
      .filter((line) => isAlert(line.availableQuantity))
      .sort((a, b) => getStockLevel(a.availableQuantity).rank - getStockLevel(b.availableQuantity).rank || a.availableQuantity - b.availableQuantity)

    const byCategory = new Map()
    for (const line of lines) {
      if (!line.product) continue
      const entry = byCategory.get(line.product.category) ?? { category: line.product.category, valueCents: 0, units: 0, products: new Set() }
      entry.valueCents += line.valueCents
      entry.units += line.availableQuantity
      entry.products.add(line.productId)
      byCategory.set(line.product.category, entry)
    }
    const categories = [...byCategory.values()].map(({ products: ids, ...rest }) => ({ ...rest, references: ids.size })).sort((a, b) => b.valueCents - a.valueCents)

    return {
      units,
      utilization: capacity ? units / capacity : 0,
      valueCents: lines.reduce((sum, line) => sum + (line.valueCents ?? 0), 0),
      alerts,
      categories,
      sites,
      catalogMissing: Boolean(products.error),
    }
  }, [inventory.data, products.error])
}

function ServicesCard() {
  const services = useServiceHealth()
  return (
    <Card>
      <CardHeader
        title="Services"
        description="Sondés via la gateway toutes les 30 s"
        actions={
          <Link to="/services" className={layout.inlineLink}>
            État détaillé <ArrowRight aria-hidden />
          </Link>
        }
      />
      <CardBody flush>
        <ul className={styles.services}>
          {services.map((service) => (
            <li key={service.id} className={styles.service}>
              <div>
                <p className={styles.serviceName}>{service.name}</p>
                <p className={styles.serviceMeta}>
                  {service.protocol} · {service.detail}
                </p>
              </div>
              {service.unchecked ? (
                <Badge>Non vérifiable</Badge>
              ) : service.isPending ? (
                <Badge>Vérification…</Badge>
              ) : service.up ? (
                <Badge tone="success" dot>
                  Opérationnel · <span className="num">{service.latencyMs} ms</span>
                </Badge>
              ) : (
                <Badge tone="danger" dot>
                  Injoignable
                </Badge>
              )}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  )
}

function RecentOrdersCard({ orders, mine }) {
  const recent = [...(orders.data ?? [])].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 6)
  return (
    <Card>
      <CardHeader
        title={mine ? 'Mes dernières commandes' : 'Dernières commandes'}
        description="Les plus récentes en premier"
        actions={
          <Link to="/commandes" className={layout.inlineLink}>
            Toutes les commandes <ArrowRight aria-hidden />
          </Link>
        }
      />
      <CardBody flush>
        {orders.error ? (
          <ErrorState compact error={orders.error} onRetry={orders.refetch} />
        ) : orders.isPending ? (
          <SkeletonRows rows={3} columns={4} />
        ) : recent.length === 0 ? (
          <EmptyState compact icon={ShoppingCart} title="Aucune commande" />
        ) : (
          <Table caption="Dernières commandes">
            <thead>
              <tr>
                <th scope="col">Commande</th>
                <th scope="col" className={table.cellNum}>
                  Montant
                </th>
                <th scope="col">Statut</th>
                <th scope="col">Créée</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((order) => (
                <tr key={order.id}>
                  <td className={table.cellPrimary}>#{order.id}</td>
                  <td className={table.cellNum}>{formatCents(order.totalCents)}</td>
                  <td>
                    <OrderStatusBadge status={order.status} />
                  </td>
                  <td className={table.cellSecondary}>{formatRelative(order.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </CardBody>
    </Card>
  )
}

export function DashboardPage() {
  const { claims } = useSession()
  const products = useAllProducts()
  const inventory = useInventoryOverview()
  const orders = useOrders()
  const canStock = inventory.allowed
  const canOrders = usePermission('orders.read')
  const canStatus = usePermission('platform.status')
  const stock = useStockMetrics(inventory, products)
  const isCustomer = claims?.roles?.includes('customer')

  const activeCount = (products.data ?? []).filter((product) => product.status === 'active').length
  const archivedCount = (products.data ?? []).length - activeCount
  const pendingOrders = (orders.data ?? []).filter((order) => order.status === 'pending').length
  const loading = products.isPending || inventory.isPending
  const refresh = () => Promise.all([products.refetch(), canStock && inventory.refetch(), canOrders && orders.refetch()])

  const tiles = [
    <StatTile
      key="products"
      label={isCustomer ? 'Produits disponibles' : 'Produits actifs'}
      icon={Package}
      loading={products.isPending}
      value={products.error ? '—' : formatNumber(activeCount)}
      context={products.error ? 'Catalogue indisponible' : isCustomer ? 'Au catalogue aujourd’hui' : `${formatNumber(archivedCount)} archivé${archivedCount > 1 ? 's' : ''}`}
      tone={products.error ? 'danger' : 'neutral'}
    />,
  ]
  if (canStock) {
    tiles.push(
      <StatTile
        key="value"
        label="Valeur du stock"
        icon={Euro}
        loading={loading}
        value={inventory.error || products.error ? '—' : formatCents(stock.valueCents)}
        context={inventory.error || products.error ? 'Données incomplètes' : 'Au prix catalogue actuel'}
        tone={inventory.error || products.error ? 'danger' : 'neutral'}
      />,
      <StatTile
        key="units"
        label="Unités disponibles"
        icon={Boxes}
        loading={inventory.isPending}
        value={inventory.error ? '—' : formatNumber(stock.units)}
        context={inventory.error ? 'Stock indisponible' : `${formatPercent(stock.utilization)} de la capacité réseau`}
        tone={inventory.error ? 'danger' : 'neutral'}
      />,
      <StatTile
        key="alerts"
        label="Alertes de stock"
        icon={TriangleAlert}
        loading={inventory.isPending}
        value={inventory.error ? '—' : formatNumber(stock.alerts.length)}
        context={inventory.error ? 'Stock indisponible' : stock.alerts.length ? 'Lignes sous le seuil de réassort' : 'Aucune ligne sous le seuil'}
        tone={inventory.error ? 'danger' : stock.alerts.length ? 'warning' : 'neutral'}
      />,
    )
  }
  if (canOrders) {
    tiles.push(
      <StatTile
        key="orders"
        label={isCustomer ? 'Mes commandes' : 'Commandes'}
        icon={ShoppingCart}
        loading={orders.isPending}
        value={orders.error ? '—' : formatNumber(orders.data?.length ?? 0)}
        context={orders.error ? 'Service indisponible' : `${formatNumber(pendingOrders)} en attente de paiement`}
        tone={orders.error ? 'danger' : 'neutral'}
      />,
    )
  }

  return (
    <>
      <PageHeader
        eyebrow={today.charAt(0).toUpperCase() + today.slice(1)}
        title="Vue d’ensemble"
        description={
          canStock
            ? 'Disponibilité, valeur du stock, commandes et santé de la plateforme, consolidées depuis les services.'
            : 'Votre activité sur MarketOS.'
        }
        actions={
          <Button icon={RefreshCw} onClick={refresh} loading={products.isFetching || inventory.isPending}>
            Actualiser
          </Button>
        }
      />

      <div className={layout.stack}>
        <Card aria-label="Indicateurs clés">
          <div className={layout.kpis} style={{ '--kpi-count': tiles.length }}>
            {tiles}
          </div>
        </Card>

        {canStock && (
          <div className={layout.split}>
            <Card>
              <CardHeader title="Valeur du stock par catégorie" description="Quantité disponible × prix catalogue" />
              <CardBody>
                {inventory.error ? (
                  <ErrorState compact error={inventory.error} onRetry={inventory.refetch} />
                ) : loading ? (
                  <SkeletonRows rows={4} columns={2} />
                ) : stock.categories.length ? (
                  <CategoryValueChart rows={stock.categories} />
                ) : (
                  <EmptyState compact icon={Boxes} title="Aucun stock valorisable" description="Ajoutez des lignes de stock pour des produits du catalogue." />
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Occupation des entrepôts"
                description={`${stock.sites.length} site${stock.sites.length > 1 ? 's' : ''}`}
                actions={
                  <Link to="/stock" className={layout.inlineLink}>
                    Détail <ArrowRight aria-hidden />
                  </Link>
                }
              />
              <CardBody>
                {inventory.error ? (
                  <ErrorState compact error={inventory.error} onRetry={inventory.refetch} />
                ) : inventory.isPending ? (
                  <SkeletonRows rows={2} columns={1} />
                ) : stock.sites.length ? (
                  <div className={styles.sites}>
                    {stock.sites.map((site) => (
                      <WarehouseUtilization key={site.id} site={site} />
                    ))}
                  </div>
                ) : (
                  <EmptyState compact icon={Warehouse} title="Aucun entrepôt" />
                )}
              </CardBody>
            </Card>
          </div>
        )}

        <div className={canStock && (canOrders || canStatus) ? layout.split : layout.stack}>
          {canStock && (
            <Card>
              <CardHeader
                title="Lignes à réapprovisionner"
                description="Classées par urgence"
                actions={
                  <Link to="/stock?niveau=alertes" className={layout.inlineLink}>
                    Toutes les alertes <ArrowRight aria-hidden />
                  </Link>
                }
              />
              <CardBody flush>
                {inventory.error ? (
                  <ErrorState compact error={inventory.error} onRetry={inventory.refetch} />
                ) : inventory.isPending ? (
                  <SkeletonRows rows={3} columns={4} />
                ) : stock.alerts.length === 0 ? (
                  <EmptyState compact icon={Boxes} title="Stock sain" description="Toutes les lignes sont au-dessus du seuil de réassort." />
                ) : (
                  <Table caption="Lignes de stock sous le seuil">
                    <thead>
                      <tr>
                        <th scope="col">Produit</th>
                        <th scope="col">Entrepôt</th>
                        <th scope="col" className={table.cellNum}>
                          Disponible
                        </th>
                        <th scope="col">Niveau</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stock.alerts.slice(0, 6).map((line) => (
                        <tr key={`${line.productId}-${line.warehouseId}`}>
                          <td>
                            <Link to={`/catalogue?produit=${line.productId}`} className={table.cellPrimary}>
                              {line.productName}
                            </Link>
                          </td>
                          <td className={table.cellSecondary}>{line.warehouseName}</td>
                          <td className={table.cellNum}>{formatNumber(line.availableQuantity)}</td>
                          <td>
                            <StockLevelBadge quantity={line.availableQuantity} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </CardBody>
            </Card>
          )}

          {canStatus ? <ServicesCard /> : canOrders && <RecentOrdersCard orders={orders} mine={isCustomer} />}
        </div>

        {canStatus && canOrders && <RecentOrdersCard orders={orders} mine={isCustomer} />}
      </div>
    </>
  )
}
