import { useMemo, useState } from 'react'
import { ArrowRightLeft, Search, ShoppingCart, X } from 'lucide-react'
import { ORDER_STATUSES } from '../../lib/api/orders.js'
import { useOrders, usePermission } from '../../lib/queries.js'
import { useSession } from '../../lib/auth/session.js'
import { formatCents, formatDateTime, formatNumber } from '../../lib/format.js'
import { useUrlState } from '../../lib/hooks.js'
import { nextSort, sortRows } from '../../lib/sort.js'
import { Button } from '../../components/ui/Button.jsx'
import { Card, CardFooter } from '../../components/ui/Card.jsx'
import { PageHeader, Toolbar } from '../../components/ui/Display.jsx'
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback.jsx'
import { Input, Select } from '../../components/ui/Form.jsx'
import { SortHeader, Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'
import { ORDER_STATUS_META } from './orderStatus.js'
import { OrderStatusBadge } from './OrderStatusBadge.jsx'
import { NewOrderDialog, OrderStatusDialog } from './OrderDialogs.jsx'
import styles from './Orders.module.css'

export function OrdersPage() {
  const [params, setParams] = useUrlState()
  const status = params.get('statut') ?? ''
  const creating = params.get('nouvelle') === '1'
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState({ key: 'createdAt', direction: 'desc' })
  const [editing, setEditing] = useState(null)

  const { claims } = useSession()
  const isCustomer = claims?.roles?.includes('customer')
  const canCreate = usePermission('orders.create')
  const canUpdate = usePermission('orders.updateStatus')
  const orders = useOrders()
  const all = useMemo(() => orders.data ?? [], [orders.data])

  const rows = useMemo(() => {
    const needle = search.trim().replace(/^#/, '')
    const filtered = all.filter(
      (order) => (!status || order.status === status) && (!needle || String(order.id) === needle || (!isCustomer && String(order.customerId) === needle)),
    )
    // À date égale, le numéro de commande départage.
    return sortRows(filtered, sort, { createdAt: (order) => Date.parse(order.createdAt) + order.id / 1000 })
  }, [all, status, search, sort, isCustomer])

  const totalCents = rows.reduce((sum, order) => sum + order.totalCents, 0)
  const onSort = (key) => setSort((current) => nextSort(current, key))

  return (
    <>
      <PageHeader
        title={isCustomer ? 'Mes commandes' : 'Commandes'}
        description={
          isCustomer
            ? 'Suivez vos commandes et passez-en de nouvelles.'
            : 'Commandes servies par le service Commandes (REST · PostgreSQL), via la gateway Kong.'
        }
        actions={
          canCreate && (
            <Button variant="primary" icon={ShoppingCart} onClick={() => setParams({ nouvelle: 1 })}>
              Nouvelle commande
            </Button>
          )
        }
      />

      <Card>
        <Toolbar>
          <Input
            icon={Search}
            className={styles.search}
            type="search"
            placeholder={isCustomer ? 'Numéro de commande' : 'Numéro de commande ou de fiche client'}
            aria-label="Rechercher une commande"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select className={styles.statusSelect} aria-label="Filtrer par statut" value={status} onChange={(event) => setParams({ statut: event.target.value })}>
            <option value="">Tous les statuts</option>
            {ORDER_STATUSES.map((value) => (
              <option key={value} value={value}>
                {ORDER_STATUS_META[value].label} ({all.filter((order) => order.status === value).length})
              </option>
            ))}
          </Select>
          {(status || search) && (
            <Button
              variant="ghost"
              size="sm"
              icon={X}
              onClick={() => {
                setSearch('')
                setParams({ statut: null })
              }}
            >
              Réinitialiser
            </Button>
          )}
        </Toolbar>

        {orders.error ? (
          <ErrorState error={orders.error} onRetry={orders.refetch} />
        ) : orders.isPending ? (
          <SkeletonRows rows={6} columns={5} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title={all.length ? 'Aucune commande ne correspond' : 'Aucune commande'}
            description={all.length ? 'Modifiez la recherche ou le filtre.' : canCreate ? 'Créez une première commande.' : undefined}
          />
        ) : (
          <Table caption="Commandes">
            <thead>
              <tr>
                <SortHeader column="id" sort={sort} onSort={onSort}>
                  Commande
                </SortHeader>
                {!isCustomer && (
                  <SortHeader column="customerId" sort={sort} onSort={onSort}>
                    Fiche client
                  </SortHeader>
                )}
                <SortHeader column="totalCents" sort={sort} onSort={onSort} align="right">
                  Montant
                </SortHeader>
                <SortHeader column="status" sort={sort} onSort={onSort}>
                  Statut
                </SortHeader>
                <SortHeader column="createdAt" sort={sort} onSort={onSort}>
                  Créée le
                </SortHeader>
                {canUpdate && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((order) => (
                <tr key={order.id}>
                  <td className={table.cellPrimary}>#{order.id}</td>
                  {!isCustomer && <td className={table.mono}>#{order.customerId}</td>}
                  <td className={table.cellNum}>{formatCents(order.totalCents)}</td>
                  <td>
                    <OrderStatusBadge status={order.status} />
                  </td>
                  <td className={table.cellSecondary}>{formatDateTime(order.createdAt)}</td>
                  {canUpdate && (
                    <td className={table.cellActions}>
                      <Button size="sm" variant="ghost" icon={ArrowRightLeft} onClick={() => setEditing(order)}>
                        Statut
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        {!orders.isPending && !orders.error && (
          <CardFooter>
            <span>
              {formatNumber(rows.length)} commande{rows.length > 1 ? 's' : ''} sur {formatNumber(all.length)}
            </span>
            <span className="num">Total affiché : {formatCents(totalCents)}</span>
          </CardFooter>
        )}
      </Card>

      {canCreate && <NewOrderDialog open={creating} asCustomer={isCustomer} onClose={() => setParams({ nouvelle: null })} />}
      {canUpdate && <OrderStatusDialog order={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
