import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Boxes, Plus, SlidersHorizontal, Warehouse } from 'lucide-react'
import { useAllProducts, useInventoryOverview, usePermission } from '../../lib/queries.js'
import { formatCents, formatNumber } from '../../lib/format.js'
import { useUrlState } from '../../lib/hooks.js'
import { nextSort, sortRows } from '../../lib/sort.js'
import { getStockLevel, isAlert, STOCK_THRESHOLDS } from '../../lib/stock.js'
import { Button } from '../../components/ui/Button.jsx'
import { Card, CardBody, CardFooter, CardHeader } from '../../components/ui/Card.jsx'
import { PageHeader, Segmented, Toolbar } from '../../components/ui/Display.jsx'
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback.jsx'
import { Select } from '../../components/ui/Form.jsx'
import { SortHeader, Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'
import { StockLevelBadge, WarehouseUtilization } from './StockWidgets.jsx'
import { StockDialog, WarehouseDialog } from './InventoryDialogs.jsx'
import layout from '../layout.module.css'
import styles from './Inventory.module.css'

export function InventoryPage() {
  const [params, setParams] = useUrlState()
  const level = params.get('niveau') ?? 'all'
  const warehouseFilter = Number(params.get('entrepot')) || null

  const [sort, setSort] = useState({ key: 'level', direction: 'asc' })
  const [adjusting, setAdjusting] = useState(null) // ligne, ou 'new'
  const [creatingWarehouse, setCreatingWarehouse] = useState(false)

  const inventory = useInventoryOverview()
  const products = useAllProducts()
  const canWriteStock = usePermission('stock.write')
  const canWriteWarehouses = usePermission('warehouses.write')
  const lines = useMemo(() => inventory.data?.lines ?? [], [inventory.data])
  const sites = inventory.data?.sites ?? []

  const rows = useMemo(() => {
    const filtered = lines.filter((line) => (!warehouseFilter || line.warehouseId === warehouseFilter) && (level === 'all' || isAlert(line.availableQuantity)))
    return sortRows(filtered, sort, {
      level: (line) => getStockLevel(line.availableQuantity).rank * 1e6 + line.availableQuantity,
    })
  }, [lines, warehouseFilter, level, sort])

  const alertCount = lines.filter((line) => (!warehouseFilter || line.warehouseId === warehouseFilter) && isAlert(line.availableQuantity)).length
  const onSort = (key) => setSort((current) => nextSort(current, key))

  return (
    <>
      <PageHeader
        title="Stock"
        description={`Quantités disponibles par entrepôt (service Stock · PostgreSQL). Seuils : critique sous ${STOCK_THRESHOLDS.critical} unités, bas sous ${STOCK_THRESHOLDS.low}.`}
        actions={
          <>
            {canWriteWarehouses && (
              <Button icon={Warehouse} onClick={() => setCreatingWarehouse(true)}>
                Nouvel entrepôt
              </Button>
            )}
            {canWriteStock && (
              <Button variant="primary" icon={Plus} onClick={() => setAdjusting('new')} disabled={!sites.length}>
                Ajouter une ligne
              </Button>
            )}
          </>
        }
      />

      <div className={layout.stack}>
        <section aria-label="Entrepôts" className={layout.cards}>
          {inventory.isPending
            ? Array.from({ length: 2 }, (_, index) => (
                <Card key={index}>
                  <SkeletonRows rows={2} columns={1} />
                </Card>
              ))
            : sites.map((site) => (
                <Card key={site.id} className={warehouseFilter === site.id ? styles.siteSelected : undefined}>
                  <button
                    type="button"
                    className={styles.siteButton}
                    aria-pressed={warehouseFilter === site.id}
                    onClick={() => setParams({ entrepot: warehouseFilter === site.id ? null : site.id })}
                  >
                    <WarehouseUtilization site={site} />
                  </button>
                </Card>
              ))}
        </section>

        <Card>
          <CardHeader title="Lignes de stock" description="Une ligne par couple produit × entrepôt" />
          <Toolbar>
            <Select className={styles.filter} aria-label="Filtrer par entrepôt" value={warehouseFilter ?? ''} onChange={(event) => setParams({ entrepot: event.target.value })}>
              <option value="">Tous les entrepôts</option>
              {sites.map((site) => (
                <option key={site.id} value={site.id}>
                  {site.name}
                </option>
              ))}
            </Select>
            <Segmented
              label="Filtrer par niveau"
              value={level}
              onChange={(value) => setParams({ niveau: value === 'all' ? null : value })}
              options={[
                { value: 'all', label: 'Toutes' },
                { value: 'alertes', label: 'Sous le seuil', count: alertCount },
              ]}
            />
          </Toolbar>
          <CardBody flush>
            {inventory.error ? (
              <ErrorState error={inventory.error} onRetry={inventory.refetch} />
            ) : inventory.isPending ? (
              <SkeletonRows rows={6} columns={5} />
            ) : rows.length === 0 ? (
              <EmptyState
                icon={Boxes}
                title={level === 'alertes' ? 'Aucune ligne sous le seuil' : 'Aucune ligne de stock'}
                description={level === 'alertes' ? 'Le stock est sain sur ce périmètre.' : 'Ajoutez une ligne pour suivre un produit dans un entrepôt.'}
              />
            ) : (
              <Table caption="Lignes de stock">
                <thead>
                  <tr>
                    <SortHeader column="productName" sort={sort} onSort={onSort}>
                      Produit
                    </SortHeader>
                    <SortHeader column="warehouseName" sort={sort} onSort={onSort}>
                      Entrepôt
                    </SortHeader>
                    <SortHeader column="availableQuantity" sort={sort} onSort={onSort} align="right">
                      Disponible
                    </SortHeader>
                    <SortHeader column="level" sort={sort} onSort={onSort}>
                      Niveau
                    </SortHeader>
                    <SortHeader column="valueCents" sort={sort} onSort={onSort} align="right">
                      Valeur
                    </SortHeader>
                    {canWriteStock && (
                      <th scope="col">
                        <span className="visually-hidden">Actions</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((line) => (
                    <tr key={`${line.productId}-${line.warehouseId}`}>
                      <td>
                        <Link to={`/catalogue?produit=${line.productId}`} className={table.cellPrimary}>
                          {line.productName}
                        </Link>
                        <span className={`${table.mono} ${styles.ref}`}>#{line.productId}</span>
                      </td>
                      <td className={table.cellSecondary}>{line.warehouseName}</td>
                      <td className={table.cellNum}>{formatNumber(line.availableQuantity)}</td>
                      <td>
                        <StockLevelBadge quantity={line.availableQuantity} />
                      </td>
                      <td className={table.cellNum}>{line.valueCents != null ? formatCents(line.valueCents) : '—'}</td>
                      {canWriteStock && (
                        <td className={table.cellActions}>
                          <Button size="sm" variant="ghost" icon={SlidersHorizontal} onClick={() => setAdjusting(line)}>
                            Ajuster
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardBody>
          {!inventory.isPending && !inventory.error && (
            <CardFooter>
              <span>
                {rows.length} ligne{rows.length > 1 ? 's' : ''} · {formatNumber(rows.reduce((sum, line) => sum + line.availableQuantity, 0))} unités
              </span>
              {inventory.catalogError && <span>Catalogue indisponible : noms et valeurs partiels</span>}
            </CardFooter>
          )}
        </Card>
      </div>

      <StockDialog
        open={adjusting !== null}
        line={adjusting === 'new' ? null : adjusting}
        products={(products.data ?? []).filter((product) => product.status === 'active')}
        warehouses={sites}
        onClose={() => setAdjusting(null)}
      />
      <WarehouseDialog open={creatingWarehouse} onClose={() => setCreatingWarehouse(false)} />
    </>
  )
}
