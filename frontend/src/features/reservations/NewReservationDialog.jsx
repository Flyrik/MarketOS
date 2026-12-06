import { useMemo, useState } from 'react'
import { Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { useCreateReservation, useInventoryOverview } from '../../lib/queries.js'
import { formatNumber } from '../../lib/format.js'
import { rememberReservation } from '../../lib/reservationRegistry.js'
import { useToast } from '../../app/context.js'
import { Button } from '../../components/ui/Button.jsx'
import { Dialog } from '../../components/ui/Dialog.jsx'
import { Field, Input, Select } from '../../components/ui/Form.jsx'
import styles from './Reservations.module.css'

let lineCounter = 0
const emptyLine = () => ({ key: ++lineCounter, productId: '', warehouseId: '', quantity: '1' })

function ReservationForm({ onClose, onCreated }) {
  // Générée une fois par demande : un renvoi après une coupure réseau réutilise
  // la même clé, et le service ne décrémente pas le stock une seconde fois.
  const [idempotencyKey] = useState(() => crypto.randomUUID())
  const [orderId, setOrderId] = useState('')
  const [lines, setLines] = useState(() => [emptyLine()])
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState(null)
  const inventory = useInventoryOverview()
  const create = useCreateReservation()
  const toast = useToast()

  const stockLines = useMemo(() => inventory.data?.lines ?? [], [inventory.data])
  const products = useMemo(() => {
    const map = new Map()
    for (const line of stockLines) if (!map.has(line.productId)) map.set(line.productId, line.productName)
    return [...map].sort((a, b) => a[0] - b[0])
  }, [stockLines])

  const available = (productId, warehouseId) =>
    stockLines.find((line) => line.productId === Number(productId) && line.warehouseId === Number(warehouseId))?.availableQuantity

  const updateLine = (key, changes) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...changes } : line)))

  const onSubmit = async (event) => {
    event.preventDefault()
    setSubmitError(null)
    const nextErrors = {}
    if (!/^[1-9]\d*$/.test(orderId.trim())) nextErrors.orderId = 'Numéro de commande entier positif requis.'
    const pairs = new Set()
    lines.forEach((line) => {
      const pair = `${line.productId}:${line.warehouseId}`
      if (!line.productId || !line.warehouseId) nextErrors[line.key] = 'Produit et entrepôt requis.'
      else if (!/^[1-9]\d*$/.test(line.quantity.trim())) nextErrors[line.key] = 'Quantité entière positive requise.'
      else if (pairs.has(pair)) nextErrors[line.key] = 'Ce couple produit × entrepôt figure déjà dans la demande.'
      else if (Number(line.quantity) > (available(line.productId, line.warehouseId) ?? 0)) nextErrors[line.key] = 'Quantité supérieure au disponible.'
      pairs.add(pair)
    })
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    try {
      const reservation = await create.mutateAsync({
        payload: {
          orderId: Number(orderId),
          items: lines.map((line) => ({ productId: Number(line.productId), warehouseId: Number(line.warehouseId), quantity: Number(line.quantity) })),
        },
        idempotencyKey,
      })
      rememberReservation(reservation.reservationId)
      toast.success('Réservation créée', `Commande #${reservation.orderId} · ${reservation.items.length} ligne${reservation.items.length > 1 ? 's' : ''}`)
      onCreated(reservation)
    } catch (error) {
      setSubmitError(error.message)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className={styles.form}>
      {submitError && (
        <p className={styles.formError} role="alert">
          {submitError}
        </p>
      )}
      <Field label="Numéro de commande" required error={errors.orderId} hint="Référence de la commande dans le futur service Commandes.">
        <Input value={orderId} onChange={(event) => setOrderId(event.target.value)} inputMode="numeric" placeholder="42" autoFocus />
      </Field>

      <fieldset className={styles.lines}>
        <legend className={styles.linesLegend}>Lignes à réserver</legend>
        {lines.map((line, index) => {
          const warehouses = stockLines.filter((stockLine) => stockLine.productId === Number(line.productId))
          const max = available(line.productId, line.warehouseId)
          return (
            <div key={line.key} className={styles.lineBlock}>
              <div className={styles.lineRow}>
                <Select
                  size="sm"
                  aria-label={`Produit de la ligne ${index + 1}`}
                  value={line.productId}
                  onChange={(event) => {
                    const first = stockLines.find((stockLine) => stockLine.productId === Number(event.target.value))
                    updateLine(line.key, { productId: event.target.value, warehouseId: first ? String(first.warehouseId) : '' })
                  }}
                >
                  <option value="">Produit…</option>
                  {products.map(([id, name]) => (
                    <option key={id} value={id}>
                      #{id} · {name}
                    </option>
                  ))}
                </Select>
                <Select size="sm" aria-label={`Entrepôt de la ligne ${index + 1}`} value={line.warehouseId} onChange={(event) => updateLine(line.key, { warehouseId: event.target.value })} disabled={!line.productId}>
                  <option value="">Entrepôt…</option>
                  {warehouses.map((stockLine) => (
                    <option key={stockLine.warehouseId} value={stockLine.warehouseId}>
                      {stockLine.warehouseName} ({formatNumber(stockLine.availableQuantity)} dispo.)
                    </option>
                  ))}
                </Select>
                <Input size="sm" aria-label={`Quantité de la ligne ${index + 1}`} value={line.quantity} onChange={(event) => updateLine(line.key, { quantity: event.target.value })} inputMode="numeric" />
                <Button
                  size="sm"
                  variant="ghost"
                  iconOnly
                  icon={Trash2}
                  aria-label={`Supprimer la ligne ${index + 1}`}
                  disabled={lines.length === 1}
                  onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                />
              </div>
              {errors[line.key] ? (
                <p className={styles.lineError}>{errors[line.key]}</p>
              ) : (
                max != null && <p className={styles.lineHint}>{formatNumber(max)} unités disponibles</p>
              )}
            </div>
          )
        })}
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => setLines((current) => [...current, emptyLine()])}>
          Ajouter une ligne
        </Button>
      </fieldset>

      <p className={styles.idempotency}>
        <ShieldCheck aria-hidden />
        <span>
          Réservation atomique : toutes les lignes sont réservées, ou aucune. Clé d’idempotence <code>{idempotencyKey.slice(0, 8)}…</code>
        </span>
      </p>

      <div className={styles.formFooter}>
        <Button onClick={onClose} disabled={create.isPending}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" loading={create.isPending} disabled={inventory.isPending}>
          Réserver
        </Button>
      </div>
    </form>
  )
}

export function NewReservationDialog({ open, onClose, onCreated }) {
  return (
    <Dialog open={open} onClose={onClose} title="Nouvelle réservation" description="Bloque des quantités en attendant le paiement de la commande." size="lg">
      <ReservationForm onClose={onClose} onCreated={onCreated} />
    </Dialog>
  )
}
