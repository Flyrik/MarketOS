import { useState } from 'react'
import { UserRound } from 'lucide-react'
import { ORDER_STATUSES } from '../../lib/api/orders.js'
import { useCreateCustomerProfile, useCreateOrder, useUpdateOrderStatus } from '../../lib/queries.js'
import { formatCents, parseEurosToCents } from '../../lib/format.js'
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

function OrderForm({ asCustomer, onDone, onCancel, onMissingProfile }) {
  const [customerId, setCustomerId] = useState('')
  const [amount, setAmount] = useState('')
  const [status, setStatus] = useState('pending')
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState(null)
  const create = useCreateOrder()
  const toast = useToast()

  const onSubmit = async (event) => {
    event.preventDefault()
    const nextErrors = {}
    const totalCents = parseEurosToCents(amount)
    if (totalCents === null) nextErrors.amount = 'Montant invalide, par exemple 24,90.'
    if (!asCustomer && !/^[1-9]\d*$/.test(customerId.trim())) nextErrors.customerId = 'Numéro de fiche client requis.'
    setErrors(nextErrors)
    setSubmitError(null)
    if (Object.keys(nextErrors).length) return

    try {
      const order = await create.mutateAsync(asCustomer ? { totalCents } : { customerId: Number(customerId), totalCents, status })
      toast.success('Commande créée', `Commande #${order.id} · ${formatCents(order.totalCents)}`)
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
      <FormGrid columns={asCustomer ? 1 : 2}>
        <Field label="Montant TTC" required error={errors.amount}>
          <Input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" placeholder="0,00" suffix="EUR" autoFocus={asCustomer} />
        </Field>
        {!asCustomer && (
          <Field label="Statut initial">
            <Select value={status} onChange={(event) => setStatus(event.target.value)}>
              {ORDER_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {ORDER_STATUS_META[value].label}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </FormGrid>
      {asCustomer && <p className={styles.hint}>Votre commande est créée en attente de paiement.</p>}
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
