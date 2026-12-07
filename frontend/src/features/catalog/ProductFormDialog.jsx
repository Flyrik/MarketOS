import { useId, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useCreateProduct, useUpdateProduct } from '../../lib/queries.js'
import { centsToEurosInput, parseEurosToCents } from '../../lib/format.js'
import { useToast } from '../../app/context.js'
import { Button } from '../../components/ui/Button.jsx'
import { Dialog } from '../../components/ui/Dialog.jsx'
import { Field, FormGrid, Input, Select, Textarea } from '../../components/ui/Form.jsx'
import styles from './Catalog.module.css'

/** Les attributs sont libres (MongoDB) : on retrouve le type à partir de la saisie. */
function parseAttributeValue(raw) {
  const value = raw.trim()
  if (value === 'true') return true
  if (value === 'false') return false
  if (value !== '' && !Number.isNaN(Number(value.replace(',', '.')))) return Number(value.replace(',', '.'))
  return value
}

function toFormState(product) {
  return {
    name: product?.name ?? '',
    category: product?.category ?? '',
    price: product ? centsToEurosInput(product.priceCents) : '',
    status: product?.status ?? 'active',
    description: product?.description ?? '',
    tags: product?.tags.join(', ') ?? '',
    attributes: Object.entries(product?.attributes ?? {}).map(([key, value]) => ({ key, value: String(value) })),
  }
}

function validate(form) {
  const errors = {}
  if (!form.name.trim()) errors.name = 'Le nom est obligatoire.'
  if (!form.category.trim()) errors.category = 'La catégorie est obligatoire.'
  if (parseEurosToCents(form.price) === null) errors.price = 'Indiquez un prix valide, par exemple 8,99.'
  const keys = form.attributes.map((row) => row.key.trim()).filter(Boolean)
  if (new Set(keys).size !== keys.length) errors.attributes = 'Chaque attribut doit avoir un nom unique.'
  return errors
}

function ProductForm({ product, categories, onDone, onCancel, formId }) {
  const [form, setForm] = useState(() => toFormState(product))
  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState(null)
  const create = useCreateProduct()
  const update = useUpdateProduct()
  const toast = useToast()
  const datalistId = useId()
  const pending = create.isPending || update.isPending

  const set = (field) => (event) => setForm((current) => ({ ...current, [field]: event.target.value }))
  const setAttribute = (index, field, value) =>
    setForm((current) => ({ ...current, attributes: current.attributes.map((row, i) => (i === index ? { ...row, [field]: value } : row)) }))

  const onSubmit = async (event) => {
    event.preventDefault()
    const nextErrors = validate(form)
    setErrors(nextErrors)
    setSubmitError(null)
    if (Object.keys(nextErrors).length) return

    const input = {
      name: form.name.trim(),
      category: form.category.trim().toLowerCase(),
      priceCents: parseEurosToCents(form.price),
      status: form.status,
      description: form.description.trim(),
      tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
      attributes: Object.fromEntries(form.attributes.filter((row) => row.key.trim()).map((row) => [row.key.trim(), parseAttributeValue(row.value)])),
    }

    try {
      const saved = product ? await update.mutateAsync({ productId: product.productId, input }) : await create.mutateAsync(input)
      toast.success(product ? 'Produit mis à jour' : 'Produit créé', `${saved.name} · #${saved.productId}`)
      onDone(saved)
    } catch (error) {
      setSubmitError(error.message)
    }
  }

  return (
    <form id={formId} onSubmit={onSubmit} noValidate className={styles.form}>
      {submitError && (
        <p className={styles.formError} role="alert">
          {submitError}
        </p>
      )}
      <Field label="Nom" required error={errors.name}>
        <Input value={form.name} onChange={set('name')} placeholder="Ex. Filets de poulet fermier x2" autoFocus />
      </Field>
      <FormGrid>
        <Field label="Catégorie" required error={errors.category} hint="Choisissez une catégorie existante ou créez-en une.">
          <Input value={form.category} onChange={set('category')} list={datalistId} placeholder="filets" />
        </Field>
        <Field label="Prix TTC" required error={errors.price}>
          <Input value={form.price} onChange={set('price')} inputMode="decimal" placeholder="0,00" suffix="EUR" />
        </Field>
      </FormGrid>
      <datalist id={datalistId}>
        {categories.map((category) => (
          <option key={category} value={category} />
        ))}
      </datalist>
      <Field label="Statut">
        <Select value={form.status} onChange={set('status')}>
          <option value="active">Actif · visible à la vente</option>
          <option value="inactive">Archivé · retiré du catalogue actif</option>
        </Select>
      </Field>
      <Field label="Description">
        <Textarea value={form.description} onChange={set('description')} rows={3} />
      </Field>
      <Field label="Étiquettes" hint="Séparées par des virgules.">
        <Input value={form.tags} onChange={set('tags')} placeholder="poulet, bio, fermier" />
      </Field>

      <fieldset className={styles.attributes}>
        <legend className={styles.attributesLegend}>Attributs spécifiques</legend>
        <p className={styles.attributesHint}>Propriétés propres à ce produit (weight_g, pieces, bio…). Les nombres et true/false sont typés automatiquement.</p>
        {form.attributes.map((row, index) => (
          <div key={index} className={styles.attributeRow}>
            <Input size="sm" aria-label={`Nom de l’attribut ${index + 1}`} placeholder="nom" value={row.key} onChange={(event) => setAttribute(index, 'key', event.target.value)} />
            <Input size="sm" aria-label={`Valeur de l’attribut ${index + 1}`} placeholder="valeur" value={row.value} onChange={(event) => setAttribute(index, 'value', event.target.value)} />
            <Button
              size="sm"
              variant="ghost"
              iconOnly
              icon={Trash2}
              aria-label={`Supprimer l’attribut ${row.key || index + 1}`}
              onClick={() => setForm((current) => ({ ...current, attributes: current.attributes.filter((_, i) => i !== index) }))}
            />
          </div>
        ))}
        {errors.attributes && <p className={styles.fieldError}>{errors.attributes}</p>}
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => setForm((current) => ({ ...current, attributes: [...current.attributes, { key: '', value: '' }] }))}>
          Ajouter un attribut
        </Button>
      </fieldset>

      <div className={styles.formFooter}>
        <Button onClick={onCancel} disabled={pending}>
          Annuler
        </Button>
        <Button type="submit" variant="primary" loading={pending}>
          {product ? 'Enregistrer' : 'Créer le produit'}
        </Button>
      </div>
    </form>
  )
}

export function ProductFormDialog({ open, product, categories, onClose, onSaved }) {
  const formId = useId()
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={product ? `Modifier « ${product.name} »` : 'Nouveau produit'}
      description={product ? `Produit #${product.productId}` : 'L’identifiant est attribué par le service Catalogue.'}
      size="md"
    >
      <ProductForm key={product?.productId ?? 'new'} product={product} categories={categories} formId={formId} onCancel={onClose} onDone={(saved) => onSaved?.(saved)} />
    </Dialog>
  )
}
