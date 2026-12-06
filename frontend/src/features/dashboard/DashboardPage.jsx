import { useMemo } from 'react'
import { Link } from 'react-router'
import { ArrowRight, Boxes, Euro, Package, RefreshCw, TriangleAlert, Warehouse } from 'lucide-react'
import { useAllProducts, useInventoryOverview, useServiceHealth } from '../../lib/queries.js'
import { formatCents, formatNumber, formatPercent } from '../../lib/format.js'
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
import layout from '../layout.module.css'
import styles from './DashboardPage.module.css'

const today = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())

function useDashboardMetrics() {
  const products = useAllProducts()
  const inventory = useInventoryOverview()

  const metrics = useMemo(() => {
    const catalog = products.data ?? []
    const lines = inventory.data?.lines ?? []
    const sites = inventory.data?.sites ?? []
    const active = catalog.filter((product) => product.status === 'active')
    const units = lines.reduce((sum, line) => sum + line.availableQuantity, 0)
    const capacity = sites.reduce((sum, site) => sum + site.capacityUnits, 0)
    const valueCents = lines.reduce((sum, line) => sum + (line.valueCents ?? 0), 0)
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
    const categories = [...byCategory.values()]
      .map(({ products: ids, ...rest }) => ({ ...rest, references: ids.size }))
      .sort((a, b) => b.valueCents - a.valueCents)

    return {
      activeCount: active.length,
      archivedCount: catalog.length - active.length,
      units,
      utilization: capacity ? units / capacity : 0,
      sitesCount: sites.length,
      valueCents,
      alerts,
      categories,
      sites,
    }
  }, [products.data, inventory.data])

  return { metrics, products, inventory }
}

export function DashboardPage() {
  const { metrics, products, inventory } = useDashboardMetrics()
  const services = useServiceHealth()
  const loading = products.isPending || inventory.isPending
  const refresh = () => Promise.all([products.refetch(), inventory.refetch()])

  return (
    <>
      <PageHeader
        eyebrow={today.charAt(0).toUpperCase() + today.slice(1)}
        title="Vue d’ensemble"
        description="Disponibilité, valeur du stock et santé de la plateforme, consolidées depuis les services Catalogue et Stock."
        actions={
          <Button icon={RefreshCw} onClick={refresh} loading={products.isFetching || inventory.isPending}>
            Actualiser
          </Button>
        }
      />

      <div className={layout.stack}>
        <Card aria-label="Indicateurs clés">
          <div className={layout.kpis}>
          <StatTile
            label="Produits actifs"
            icon={Package}
            loading={products.isPending}
            value={products.error ? '—' : formatNumber(metrics.activeCount)}
            context={products.error ? 'Catalogue indisponible' : `${formatNumber(metrics.archivedCount)} archivé${metrics.archivedCount > 1 ? 's' : ''}`}
            tone={products.error ? 'danger' : 'neutral'}
          />
          <StatTile
            label="Valeur du stock"
            icon={Euro}
            loading={loading}
            value={inventory.error || products.error ? '—' : formatCents(metrics.valueCents)}
            context={inventory.error || products.error ? 'Données incomplètes' : 'Au prix catalogue actuel'}
            tone={inventory.error || products.error ? 'danger' : 'neutral'}
          />
          <StatTile
            label="Unités disponibles"
            icon={Boxes}
            loading={inventory.isPending}
            value={inventory.error ? '—' : formatNumber(metrics.units)}
            context={inventory.error ? 'Stock indisponible' : `${formatPercent(metrics.utilization)} de la capacité réseau`}
            tone={inventory.error ? 'danger' : 'neutral'}
          />
          <StatTile
            label="Alertes de stock"
            icon={TriangleAlert}
            loading={inventory.isPending}
            value={inventory.error ? '—' : formatNumber(metrics.alerts.length)}
            context={inventory.error ? 'Stock indisponible' : metrics.alerts.length ? 'Lignes sous le seuil de réassort' : 'Aucune ligne sous le seuil'}
            tone={inventory.error ? 'danger' : metrics.alerts.length ? 'warning' : 'neutral'}
          />
          </div>
        </Card>

        <div className={layout.split}>
          <Card>
            <CardHeader title="Valeur du stock par catégorie" description="Quantité disponible × prix catalogue" />
            <CardBody>
              {inventory.error ? (
                <ErrorState compact error={inventory.error} onRetry={refresh} />
              ) : loading ? (
                <SkeletonRows rows={4} columns={2} />
              ) : metrics.categories.length ? (
                <CategoryValueChart rows={metrics.categories} />
              ) : (
                <EmptyState compact icon={Boxes} title="Aucun stock valorisable" description="Ajoutez des lignes de stock pour des produits du catalogue." />
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Occupation des entrepôts"
              description={`${metrics.sitesCount} site${metrics.sitesCount > 1 ? 's' : ''}`}
              actions={
                <Link to="/stock" className={layout.inlineLink}>
                  Détail <ArrowRight aria-hidden />
                </Link>
              }
            />
            <CardBody>
              {inventory.error ? (
                <ErrorState compact error={inventory.error} onRetry={refresh} />
              ) : inventory.isPending ? (
                <SkeletonRows rows={2} columns={1} />
              ) : metrics.sites.length ? (
                <div className={styles.sites}>
                  {metrics.sites.map((site) => (
                    <WarehouseUtilization key={site.id} site={site} />
                  ))}
                </div>
              ) : (
                <EmptyState compact icon={Warehouse} title="Aucun entrepôt" />
              )}
            </CardBody>
          </Card>
        </div>

        <div className={layout.split}>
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
                <ErrorState compact error={inventory.error} onRetry={refresh} />
              ) : inventory.isPending ? (
                <SkeletonRows rows={3} columns={4} />
              ) : metrics.alerts.length === 0 ? (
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
                    {metrics.alerts.slice(0, 6).map((line) => (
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

          <Card>
            <CardHeader
              title="Services"
              description="Contrôle de santé toutes les 15 s"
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
                        {service.protocol} · {service.storage}
                      </p>
                    </div>
                    {service.isPending ? (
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
        </div>
      </div>
    </>
  )
}
