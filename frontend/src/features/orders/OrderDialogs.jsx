import { useState } from 'react'
import { Plus, UserRound } from 'lucide-react'
import { ORDER_STATUSES } from '../../lib/api/orders.js'
import { useAllProducts, useCreateCustomerProfile, useCreateOrder, useRecommendations, useUpdateOrderStatus } from '../../lib/queries.js'
import { formatCents } from '../../lib/format.js'
import { useToast } from '../../app/context.js'
import { Button } from '../../components/ui/Button.jsx'
import { Dialog } from '../../components/ui/Dialog.jsx'
import { Field, FormGrid, Input, Select } from '../../components/ui/Form.jsx'
import { ORDER_STATUS_META } from './orderStatus.js'
import styles from './Orders.module.css'

/** Le service renvoie 409 quand un client commande sans fiche client. */
const isMissingProfile = (error) => error?.status === 409 && /profil/i.test(error.message)

function ProfileForm({ onCreated, onCancel }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [error, setError] = useState(null)
  const create = useCreateCustomerProfile()
  const toast = useToast()

  const onSubmit = async (event) => {
    event.preventDefault()
    if (!name.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Indiquez un nom et un email valides.')
    setError(null)
    try {
      await create.mutateAsync({ name: name.trim(), email: email.trim() })
      toast.success('Fiche client créée', 'Vous pouvez maintenant passer commande.')
      onCreated()
    } catch (apiError) {
      setError(apiError.status === 409 && /existant/i.test(apiError.message) ? 'Votre fiche existe déjà.' : apiError.message)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className={styles.form}>
      <div className={styles.callout}>
        <UserRound aria-hidden />
        <p>Avant votre première commande, créez votre fiche client. Ces coordonnées servent au suivi de vos commandes.</p>
      </div>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
      <FormGrid>
        <Field label="Nom" required>
          <Input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" autoFocus />
        </Field>
        <Field label="Email de contact" required>
          <Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
        </Field>
      </FormGrid>
      <div className={styles.formFooter}>
        <Button onClick={onCancel} disabled={create.isPending}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" loading={create.isPending}>
          Créer ma fiche
        </Button>
      </div>
    </form>
  )
}

/** « Souvent acheté avec » le premier produit choisi ; masqué s'il n'y a rien à proposer. */
function Suggestions({ productId, available, chosenIds, onAdd }) {
  const recommendations = useRecommendations(productId)
  const suggestions = (recommendations.data ?? [])
    .filter((item) => !chosenIds.includes(item.productId))
    .map((item) => ({ ...item, product: available.find((product) => product.productId === item.productId) }))
    .filter((item) => item.product) // produit archivé ou inconnu du catalogue : on ne le propose pas
  if (suggestions.length === 0) return null

  return (
    <div className={styles.suggestions}>
      <p className={styles.suggestionsTitle}>Souvent acheté avec</p>
      <ul>
        {suggestions.map(({ productId: id, reason, timesTogether, product }) => (
          <li key={id}>
            <span>
              {product.name} · {formatCents(product.priceCents)}
              <span className={styles.hint}> — {reason === 'bought_together' ? `acheté ensemble ${timesTogether} fois` : 'même catégorie'}</span>
            </span>
            <Button size="sm" variant="ghost" icon={Plus} onClick={() => onAdd(id)} aria-label={`Ajouter ${product.name}`}>
              Ajouter
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function OrderForm({ asCustomer, onDone, onCancel, onMissingProfile }) {
  const [customerId, setCustomerId] = useState('')
  const [lines, setLines] = useState([{ productId: '', quantity: 1 }])
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState(null)
  const create = useCreateOrder()
  const products = useAllProducts()
  const toast = useToast()

  // Seuls les produits en vente sont proposés
  const available = (products.data ?? []).filter((product) => product.status === 'active')
  const priceOf = (productId) => available.find((product) => product.productId === Number(productId))?.priceCents ?? 0
  // Total affiché à titre indicatif : le vrai total est calculé par le serveur avec les prix du catalogue
  const estimatedCents = lines.reduce((sum, line) => sum + priceOf(line.productId) * line.quantity, 0)

  const setLine = (index, field, value) => setLines((current) => current.map((line, i) => (i === index ? { ...line, [field]: value } : line)))
  // Remplit la première ligne vide, sinon ajoute une ligne
  const addProduct = (productId) =>
    setLines((current) => {
      const empty = current.findIndex((line) => !line.productId)
      const line = { productId: String(productId), quantity: 1 }
      return empty === -1 ? [...current, line] : current.map((old, i) => (i === empty ? line : old))
    })
  const chosenIds = lines.filter((line) => line.productId).map((line) => Number(line.productId))

  const onSubmit = async (event) => {
    event.preventDefault()
    const nextErrors = {}
    const items = lines.filter((line) => line.productId).map((line) => ({ productId: Number(line.productId), quantity: line.quantity }))
    if (items.length === 0) nextErrors.items = 'Choisissez au moins un produit.'
    if (!asCustomer && !/^[1-9]\d*$/.test(customerId.trim())) nextErrors.customerId = 'Numéro de fiche client requis.'
    setErrors(nextErrors)
    setSubmitError(null)
    if (Object.keys(nextErrors).length) return

    try {
      const order = await create.mutateAsync(asCustomer ? { items } : { customerId: Number(customerId), items })
      // La Saga a déjà tenté le paiement : la commande existe dans les deux cas
      if (order.status === 'payment_failed') {
        toast.error('Paiement refusé', `Commande #${order.id} · ${formatCents(order.totalCents)} : le stock réservé a été rendu.`)
      } else {
        toast.success('Commande payée', `Commande #${order.id} · ${formatCents(order.totalCents)}`)
      }
      onDone()
    } catch (error) {
      if (asCustomer && isMissingProfile(error)) return onMissingProfile()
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
      {!asCustomer && (
        <Field label="Fiche client" required error={errors.customerId} hint="Identifiant de la fiche dans le service Commandes.">
          <Input value={customerId} onChange={(event) => setCustomerId(event.target.value)} inputMode="numeric" placeholder="1" autoFocus />
        </Field>
      )}
      {lines.map((line, index) => (
        <FormGrid key={index} columns={2}>
          <Field label={`Produit ${index + 1}`} required={index === 0} error={index === 0 ? errors.items : undefined}>
            <Select value={line.productId} onChange={(event) => setLine(index, 'productId', event.target.value)} disabled={products.isLoading}>
              <option value="">{products.isLoading ? 'Chargement du catalogue…' : 'Choisir un produit'}</option>
              {available.map((product) => (
                <option key={product.productId} value={product.productId}>
                  {product.name} · {formatCents(product.priceCents)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Quantité">
            <Input type="number" min={1} max={100} value={line.quantity} onChange={(event) => setLine(index, 'quantity', Math.min(100, Math.max(1, Number(event.target.value) || 1)))} />
          </Field>
        </FormGrid>
      ))}
      <Button variant="ghost" icon={Plus} onClick={() => setLines((current) => [...current, { productId: '', quantity: 1 }])}>
        Ajouter un produit
      </Button>
      {chosenIds.length > 0 && <Suggestions productId={chosenIds[0]} available={available} chosenIds={chosenIds} onAdd={addProduct} />}
      <p className={styles.hint}>Total estimé : {formatCents(estimatedCents)} (le prix final est calculé par le serveur).</p>
      <p className={styles.hint}>Le stock est réservé puis le paiement est fait tout de suite (refusé au-dessus de 200 €).</p>
      <div className={styles.formFooter}>
        <Button onClick={onCancel} disabled={create.isPending}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" loading={create.isPending}>
          Créer la commande
        </Button>
      </div>
    </form>
  )
}

export function NewOrderDialog({ open, asCustomer, onClose }) {
  const [step, setStep] = useState('order')
  const close = () => {
    setStep('order')
    onClose()
  }
  return (
    <Dialog open={open} onClose={close} title={step === 'profile' ? 'Votre fiche client' : 'Nouvelle commande'} size="sm">
      {step === 'profile' ? (
        <ProfileForm onCreated={() => setStep('order')} onCancel={close} />
      ) : (
        <OrderForm asCustomer={asCustomer} onDone={close} onCancel={close} onMissingProfile={() => setStep('profile')} />
      )}
    </Dialog>
  )
}

function StatusForm({ order, onClose }) {
  const [status, setStatus] = useState(order.status)
  const [error, setError] = useState(null)
  const update = useUpdateOrderStatus()
  const toast = useToast()

  const onSubmit = async (event) => {
    event.preventDefault()
    if (status === order.status) return onClose()
    setError(null)
    try {
      await update.mutateAsync({ orderId: order.id, status })
      toast.success('Statut mis à jour', `Commande #${order.id} : ${ORDER_STATUS_META[status].label}`)
      onClose()
    } catch (apiError) {
      setError(apiError.message)
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className={styles.form}>
      {error && (
        <p className={styles.formError} role="alert">
          {error}
        </p>
      )}
      <Field label="Nouveau statut">
        <Select value={status} onChange={(event) => setStatus(event.target.value)} autoFocus>
          {ORDER_STATUSES.map((value) => (
            <option key={value} value={value}>
              {ORDER_STATUS_META[value].label}
            </option>
          ))}
        </Select>
      </Field>
      <div className={styles.formFooter}>
        <Button onClick={onClose} disabled={update.isPending}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" loading={update.isPending}>
          Enregistrer
        </Button>
      </div>
    </form>
  )
}

export function OrderStatusDialog({ order, onClose }) {
  return (
    <Dialog open={order !== null} onClose={onClose} title={order ? `Commande #${order.id}` : ''} description={order ? `${formatCents(order.totalCents)} · fiche client #${order.customerId}` : undefined} size="sm">
      {order && <StatusForm key={order.id} order={order} onClose={onClose} />}
    </Dialog>
  )
}
