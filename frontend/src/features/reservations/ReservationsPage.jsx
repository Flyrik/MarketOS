import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CircleCheck, ClipboardList, ClipboardPlus, Info, Search, Undo2, X } from 'lucide-react'
import { getReservation } from '../../lib/api/inventory.js'
import { queryKeys, useConfirmReservation, useInventoryOverview, useReleaseReservation, useReservations } from '../../lib/queries.js'
import { formatNumber, formatRelative } from '../../lib/format.js'
import { useUrlState } from '../../lib/hooks.js'
import { forgetReservation, rememberReservation, useReservationRegistry } from '../../lib/reservationRegistry.js'
import { useToast } from '../../app/context.js'
import { Badge } from '../../components/ui/Badge.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { ConfirmDialog } from '../../components/ui/Dialog.jsx'
import { PageHeader, Toolbar } from '../../components/ui/Display.jsx'
import { EmptyState, Skeleton } from '../../components/ui/Feedback.jsx'
import { Input } from '../../components/ui/Form.jsx'
import { Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'
import { NewReservationDialog } from './NewReservationDialog.jsx'
import layout from '../layout.module.css'
import styles from './Reservations.module.css'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const STATUS = {
  reserved: { label: 'Réservée', tone: 'info' },
  confirmed: { label: 'Confirmée', tone: 'success' },
  released: { label: 'Libérée', tone: 'neutral' },
}

const ACTIONS = {
  confirm: {
    title: 'Confirmer la réservation ?',
    description: 'À faire une fois le paiement accepté. Les quantités restent définitivement sorties du stock disponible.',
    label: 'Confirmer',
    tone: 'primary',
    success: 'Réservation confirmée',
  },
  release: {
    title: 'Libérer la réservation ?',
    description: 'Les quantités réservées sont rendues au stock disponible. Action à utiliser en cas d’annulation ou d’échec de paiement.',
    label: 'Libérer le stock',
    tone: 'danger',
    success: 'Stock libéré',
  },
}

export function ReservationsPage() {
  const [params, setParams] = useUrlState()
  const creating = params.get('nouvelle') === '1'
  const ids = useReservationRegistry()
  const reservations = useReservations(ids)
  const inventory = useInventoryOverview()
  const confirm = useConfirmReservation()
  const release = useReleaseReservation()
  const queryClient = useQueryClient()
  const toast = useToast()

  const [lookup, setLookup] = useState('')
  const [lookupError, setLookupError] = useState(null)
  const [looking, setLooking] = useState(false)
  const [pendingAction, setPendingAction] = useState(null) // { type, reservation }

  const productName = (id) => inventory.data?.productById.get(id)?.name ?? `Produit #${id}`
  const warehouseName = (id) => inventory.data?.sites.find((site) => site.id === id)?.name ?? `Entrepôt #${id}`

  const onLookup = async (event) => {
    event.preventDefault()
    const id = lookup.trim()
    if (!UUID.test(id)) return setLookupError('Identifiant invalide : un UUID est attendu.')
    setLookupError(null)
    setLooking(true)
    try {
      await queryClient.fetchQuery({ queryKey: queryKeys.reservation(id), queryFn: () => getReservation(id), retry: false })
      rememberReservation(id)
      setLookup('')
    } catch (error) {
      setLookupError(error.status === 404 ? 'Aucune réservation avec cet identifiant.' : error.message)
    } finally {
      setLooking(false)
    }
  }

  const runAction = async () => {
    const { type, reservation } = pendingAction
    try {
      await (type === 'confirm' ? confirm : release).mutateAsync(reservation.reservationId)
      toast.success(ACTIONS[type].success, `Commande #${reservation.orderId}`)
      setPendingAction(null)
    } catch (error) {
      toast.error('Action impossible', error.message)
    }
  }

  return (
    <>
      <PageHeader
        title="Réservations"
        description="Blocage de stock entre la prise de commande et le paiement : réserver, puis confirmer après paiement ou libérer en cas d’annulation."
        actions={
          <Button variant="primary" icon={ClipboardPlus} onClick={() => setParams({ nouvelle: 1 })}>
            Nouvelle réservation
          </Button>
        }
      />

      <div className={layout.stack}>
        <div className={layout.notice}>
          <Info aria-hidden />
          <span>
            Le service Stock n’expose pas encore de liste des réservations. Cette vue suit les réservations créées ou retrouvées depuis ce navigateur ; chacune est relue en direct depuis l’API.
          </span>
        </div>

        <Card>
          <CardHeader title="Réservations suivies" description={`${ids.length} réservation${ids.length > 1 ? 's' : ''}`} />
          <Toolbar>
            <form className={styles.lookup} onSubmit={onLookup}>
              <Input
                icon={Search}
                className={styles.lookupInput}
                placeholder="Retrouver une réservation par identifiant (UUID)"
                aria-label="Identifiant de réservation"
                aria-invalid={lookupError ? true : undefined}
                value={lookup}
                onChange={(event) => setLookup(event.target.value)}
              />
              <Button type="submit" loading={looking}>
                Retrouver
              </Button>
            </form>
            {lookupError && (
              <p className={styles.lookupError} role="alert">
                {lookupError}
              </p>
            )}
          </Toolbar>
          <CardBody flush>
            {ids.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="Aucune réservation suivie"
                description="Créez une réservation ou retrouvez-en une par son identifiant."
                action={
                  <Button size="sm" variant="primary" icon={ClipboardPlus} onClick={() => setParams({ nouvelle: 1 })}>
                    Nouvelle réservation
                  </Button>
                }
              />
            ) : (
              <Table caption="Réservations suivies">
                <thead>
                  <tr>
                    <th scope="col">Réservation</th>
                    <th scope="col">Commande</th>
                    <th scope="col">Contenu</th>
                    <th scope="col">Statut</th>
                    <th scope="col">Mise à jour</th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ids.map((id, index) => {
                    const query = reservations[index]
                    const reservation = query?.data
                    if (query?.isPending) {
                      return (
                        <tr key={id}>
                          <td className={table.mono}>{id.slice(0, 8)}</td>
                          <td colSpan={5}>
                            <Skeleton width="40%" />
                          </td>
                        </tr>
                      )
                    }
                    if (!reservation) {
                      return (
                        <tr key={id}>
                          <td className={table.mono}>{id.slice(0, 8)}</td>
                          <td colSpan={4} className={table.cellSecondary}>
                            {query?.error?.status === 404 ? 'Réservation introuvable sur le service.' : query?.error?.message}
                          </td>
                          <td className={table.cellActions}>
                            <Button size="sm" variant="ghost" iconOnly icon={X} aria-label="Retirer de la liste" title="Retirer de la liste" onClick={() => forgetReservation(id)} />
                          </td>
                        </tr>
                      )
                    }
                    const status = STATUS[reservation.status]
                    const units = reservation.items.reduce((sum, item) => sum + item.quantity, 0)
                    return (
                      <tr key={id}>
                        <td>
                          <span className={table.mono} title={id}>
                            {id.slice(0, 8)}
                          </span>
                        </td>
                        <td className={table.cellPrimary}>#{reservation.orderId}</td>
                        <td>
                          <ul className={styles.items}>
                            {reservation.items.map((item) => (
                              <li key={`${item.productId}-${item.warehouseId}`}>
                                <span className="num">{formatNumber(item.quantity)} ×</span> {productName(item.productId)}
                                <span className={styles.itemWarehouse}> · {warehouseName(item.warehouseId)}</span>
                              </li>
                            ))}
                          </ul>
                          <span className={styles.itemsTotal}>{formatNumber(units)} unités</span>
                        </td>
                        <td>
                          <Badge tone={status.tone} dot>
                            {status.label}
                          </Badge>
                        </td>
                        <td className={table.cellSecondary}>{formatRelative(reservation.updatedAt)}</td>
                        <td className={table.cellActions}>
                          {reservation.status === 'reserved' && (
                            <>
                              <Button size="sm" variant="ghost" icon={CircleCheck} onClick={() => setPendingAction({ type: 'confirm', reservation })}>
                                Confirmer
                              </Button>
                              <Button size="sm" variant="ghost" icon={Undo2} onClick={() => setPendingAction({ type: 'release', reservation })}>
                                Libérer
                              </Button>
                            </>
                          )}
                          <Button size="sm" variant="ghost" iconOnly icon={X} aria-label="Retirer de la liste" title="Retirer de la liste" onClick={() => forgetReservation(id)} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            )}
          </CardBody>
        </Card>
      </div>

      <NewReservationDialog open={creating} onClose={() => setParams({ nouvelle: null })} onCreated={() => setParams({ nouvelle: null })} />

      <ConfirmDialog
        open={pendingAction !== null}
        onClose={() => setPendingAction(null)}
        onConfirm={runAction}
        loading={confirm.isPending || release.isPending}
        title={pendingAction && ACTIONS[pendingAction.type].title}
        description={pendingAction && ACTIONS[pendingAction.type].description}
        confirmLabel={pendingAction && ACTIONS[pendingAction.type].label}
        tone={pendingAction ? ACTIONS[pendingAction.type].tone : 'primary'}
      />
    </>
  )
}
