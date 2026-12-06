import { useState } from 'react'
import { useCreateWarehouse, useSetStock } from '../../lib/queries.js'
import { formatNumber } from '../../lib/format.js'
import { useToast } from '../../app/context.js'
import { Button } from '../../components/ui/Button.jsx'
import { Dialog } from '../../components/ui/Dialog.jsx'
import { Field, FormGrid, Input, Select } from '../../components/ui/Form.jsx'
import styles from './Inventory.module.css'

const isNonNegativeInteger = (value) => /^\d+$/.test(String(value).trim())

function StockForm({ line, products, warehouses, onClose }) {
  const [productId, setProductId] = useState(line ? String(line.productId) : '')
  const [warehouseId, setWarehouseId] = useState(line ? String(line.warehouseId) : String(warehouses[0]?.id ?? ''))
  const [quantity, setQuantity] = useState(line ? String(line.availableQuantity) : '')
  const [error, setError] = useState(null)
  const [submitError, setSubmitError] = useState(null)
  const setStock = useSetStock()
  const toast = useToast()

  const onSubmit = async (event) => {
    event.preventDefault()
    setSubmitError(null)
    if (!productId || !warehouseId) return setError('Choisissez un produit et un entrepôt.')
    if (!isNonNegativeInteger(quantity)) return setError('La quantité doit être un entier positif ou nul.')
    setError(null)
    try {
      await setStock.mutateAsync({ productId: Number(productId), warehouseId: Number(warehouseId), quantity: Number(quantity) })
      toast.success('Stock mis à jour', `${formatNumber(Number(quantity))} unités disponibles.`)
      onClose()
    } catch (apiError) {
      setSubmitError(apiError.message)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className={styles.form}>
      {submitError && (
        <p className={styles.formError} role="alert">
          {submitError}
        </p>
      )}
      {line ? (
        <div className={styles.lineSummary}>
          <span>{line.productName}</span>
          <span className={styles.muted}>{line.warehouseName} · actuellement {formatNumber(line.availableQuantity)} u.</span>
        </div>
      ) : (
        <FormGrid>
          <Field label="Produit" required>
            <Select value={productId} onChange={(event) => setProductId(event.target.value)}>
              <option value="">Sélectionner…</option>
              {products.map((product) => (
                <option key={product.productId} value={product.productId}>
                  #{product.productId} · {product.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Entrepôt" required>
            <Select value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)}>
              {warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>
                  {warehouse.name}
                </option>
              ))}
            </Select>
          </Field>
        </FormGrid>
      )}
      <Field label="Quantité disponible" required error={error} hint="Remplace la quantité actuelle (inventaire physique, réception).">
        <Input value={quantity} onChange={(event) => setQuantity(event.target.value)} inputMode="numeric" suffix="u." autoFocus />
      </Field>
      <div className={styles.formFooter}>
        <Button onClick={onClose} disabled={setStock.isPending}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" loading={setStock.isPending}>
          Enregistrer
        </Button>
      </div>
    </form>
  )
}

/** Ajuste une ligne existante, ou crée une ligne produit × entrepôt si `line` est absent. */
export function StockDialog({ open, line, products, warehouses, onClose }) {
  return (
    <Dialog open={open} onClose={onClose} title={line ? 'Ajuster la quantité' : 'Ajouter une ligne de stock'} size="sm">
      <StockForm key={line ? `${line.productId}-${line.warehouseId}` : 'new'} line={line} products={products} warehouses={warehouses} onClose={onClose} />
    </Dialog>
  )
}

function WarehouseForm({ onClose }) {
  const [name, setName] = useState('')
  const [capacity, setCapacity] = useState('')
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState(null)
  const create = useCreateWarehouse()
  const toast = useToast()

  const onSubmit = async (event) => {
    event.preventDefault()
    const nextErrors = {}
    if (!name.trim()) nextErrors.name = 'Le nom est obligatoire.'
    if (!isNonNegativeInteger(capacity)) nextErrors.capacity = 'La capacité doit être un entier positif ou nul.'
    setErrors(nextErrors)
    setSubmitError(null)
    if (Object.keys(nextErrors).length) return
    try {
      const warehouse = await create.mutateAsync({ name: name.trim(), capacityUnits: Number(capacity) })
      toast.success('Entrepôt créé', warehouse.name)
      onClose()
    } catch (apiError) {
      setSubmitError(apiError.message)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className={styles.form}>
      {submitError && (
        <p className={styles.formError} role="alert">
          {submitError}
        </p>
      )}
      <Field label="Nom" required error={errors.name}>
        <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Entrepôt Marseille" autoFocus />
      </Field>
      <Field label="Capacité" required error={errors.capacity} hint="Nombre maximal d’unités stockables.">
        <Input value={capacity} onChange={(event) => setCapacity(event.target.value)} inputMode="numeric" suffix="u." />
      </Field>
      <div className={styles.formFooter}>
        <Button onClick={onClose} disabled={create.isPending}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" loading={create.isPending}>
          Créer l’entrepôt
        </Button>
      </div>
    </form>
  )
}

export function WarehouseDialog({ open, onClose }) {
  return (
    <Dialog open={open} onClose={onClose} title="Nouvel entrepôt" size="sm">
      <WarehouseForm onClose={onClose} />
    </Dialog>
  )
}
