import { useEffect, useMemo, useState } from 'react'
import { Archive, Package, PackagePlus, Pencil, Search, ShoppingCart, X } from 'lucide-react'
import { useAllProducts, useArchiveProduct, usePermission, useStock } from '../../lib/queries.js'
import { capitalize, formatCents, formatNumber, formatRelative } from '../../lib/format.js'
import { useDebouncedValue, useUrlState } from '../../lib/hooks.js'
import { nextSort, sortRows } from '../../lib/sort.js'
import { useToast } from '../../app/context.js'
import { useSession } from '../../lib/auth/session.js'
import { Badge } from '../../components/ui/Badge.jsx'
import { Button, ButtonLink } from '../../components/ui/Button.jsx'
import { Card, CardFooter } from '../../components/ui/Card.jsx'
import { ConfirmDialog } from '../../components/ui/Dialog.jsx'
import { PageHeader, Segmented, Toolbar } from '../../components/ui/Display.jsx'
import { EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback.jsx'
import { Input, Select } from '../../components/ui/Form.jsx'
import { SortHeader, Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'
import { ProductDrawer } from './ProductDrawer.jsx'
import { ProductFormDialog } from './ProductFormDialog.jsx'
import styles from './Catalog.module.css'

const normalize = (value) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

const NEW_ORDER_PATH = '/commandes?nouvelle=1'

export function CatalogPage() {
  const [params, setParams] = useUrlState()
  // Un client ou un visiteur ne voit que les produits en vente (même si ?statut= est dans l'URL)
  const { claims } = useSession()
  const isShopper = !claims || claims.roles?.includes('customer')
  const canOrder = usePermission('orders.create')
  const status = isShopper ? 'active' : (params.get('statut') ?? 'active')
  const category = params.get('categorie') ?? ''
  const selectedId = Number(params.get('produit')) || null
  const creating = params.get('nouveau') === '1'

  const [search, setSearch] = useState(params.get('q') ?? '')
  const debouncedSearch = useDebouncedValue(search)
  useEffect(() => setParams({ q: debouncedSearch.trim() }), [debouncedSearch, setParams])

  const [sort, setSort] = useState({ key: 'productId', direction: 'asc' })
  const onSort = (key) => setSort((current) => nextSort(current, key))
  const [editing, setEditing] = useState(null)
  const [archiving, setArchiving] = useState(null)

  const products = useAllProducts()
  const stock = useStock()
  const canWrite = usePermission('catalog.write')
  const archive = useArchiveProduct()
  const toast = useToast()

  const all = useMemo(() => products.data ?? [], [products.data])
  const unitsByProduct = useMemo(() => {
    const map = new Map()
    for (const line of stock.data ?? []) map.set(line.productId, (map.get(line.productId) ?? 0) + line.availableQuantity)
    return map
  }, [stock.data])

  const categories = useMemo(() => [...new Set(all.map((product) => product.category))].sort(), [all])
  const counts = useMemo(
    () => ({ active: all.filter((p) => p.status === 'active').length, inactive: all.filter((p) => p.status === 'inactive').length, all: all.length }),
    [all],
  )

  const rows = useMemo(() => {
    const needle = normalize(debouncedSearch.trim())
    const filtered = all.filter(
      (product) =>
        (status === 'all' || product.status === status) &&
        (!category || product.category === category) &&
        (!needle || normalize(`${product.name} ${product.description ?? ''} ${product.tags.join(' ')} ${product.productId}`).includes(needle)),
    )
    return sortRows(filtered, sort, { units: (product) => (stock.data ? unitsByProduct.get(product.productId) ?? 0 : null), indexedAt: (product) => product.indexedAt && Date.parse(product.indexedAt) })
  }, [all, status, category, debouncedSearch, sort, unitsByProduct, stock.data])

  const selected = all.find((product) => product.productId === selectedId)
  const hasFilters = Boolean(debouncedSearch.trim() || category || status !== 'active')

  const resetFilters = () => {
    setSearch('')
    setParams({ q: null, categorie: null, statut: null })
  }

  const confirmArchive = async () => {
    try {
      await archive.mutateAsync(archiving.productId)
      toast.success('Produit archivé', `${archiving.name} n’est plus proposé à la vente.`)
      setArchiving(null)
    } catch (error) {
      toast.error('Archivage impossible', error.message)
    }
  }

  return (
    <>
      <PageHeader
        title="Catalogue"
        description="Référentiel produits servi par le service Catalogue (GraphQL · MongoDB). Les produits archivés restent consultables pour préserver l’historique des commandes."
        actions={
          canWrite ? (
            <Button variant="primary" icon={PackagePlus} onClick={() => setParams({ nouveau: 1 })}>
              Nouveau produit
            </Button>
          ) : !claims ? (
            // Visiteur : connexion (ou création de compte), puis retour direct sur la fenêtre de commande
            <ButtonLink to={`/connexion?suite=${encodeURIComponent(NEW_ORDER_PATH)}`} variant="primary" icon={ShoppingCart}>
              Commander
            </ButtonLink>
          ) : (
            canOrder && (
              <ButtonLink to={NEW_ORDER_PATH} variant="primary" icon={ShoppingCart}>
                Commander
              </ButtonLink>
            )
          )
        }
      />

      <Card>
        <Toolbar>
          <Input
            icon={Search}
            className={styles.search}
            type="search"
            placeholder="Rechercher par nom, étiquette ou identifiant"
            aria-label="Rechercher un produit"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <Select className={styles.categorySelect} aria-label="Filtrer par catégorie" value={category} onChange={(event) => setParams({ categorie: event.target.value })}>
            <option value="">Toutes les catégories</option>
            {categories.map((item) => (
              <option key={item} value={item}>
                {capitalize(item)}
              </option>
            ))}
          </Select>
          {!isShopper && (
            <Segmented
              label="Filtrer par statut"
              value={status}
              onChange={(value) => setParams({ statut: value === 'active' ? null : value })}
              options={[
                { value: 'active', label: 'Actifs', count: counts.active },
                { value: 'inactive', label: 'Archivés', count: counts.inactive },
                { value: 'all', label: 'Tous', count: counts.all },
              ]}
            />
          )}
          {hasFilters && (
            <Button variant="ghost" size="sm" icon={X} onClick={resetFilters}>
              Réinitialiser
            </Button>
          )}
        </Toolbar>

        {products.error ? (
          <ErrorState error={products.error} onRetry={products.refetch} />
        ) : products.isPending ? (
          <SkeletonRows rows={6} columns={6} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Package}
            title={all.length ? 'Aucun produit ne correspond' : 'Le catalogue est vide'}
            description={all.length ? 'Modifiez la recherche ou les filtres.' : 'Créez votre premier produit pour commencer.'}
            action={
              all.length ? (
                <Button size="sm" onClick={resetFilters}>
                  Réinitialiser les filtres
                </Button>
              ) : (
                canWrite && (
                  <Button size="sm" variant="primary" icon={PackagePlus} onClick={() => setParams({ nouveau: 1 })}>
                    Nouveau produit
                  </Button>
                )
              )
            }
          />
        ) : (
          <Table caption="Produits du catalogue">
            <thead>
              <tr>
                <SortHeader column="name" sort={sort} onSort={onSort}>
                  Produit
                </SortHeader>
                <SortHeader column="category" sort={sort} onSort={onSort}>
                  Catégorie
                </SortHeader>
                <SortHeader column="priceCents" sort={sort} onSort={onSort} align="right">
                  Prix
                </SortHeader>
                {stock.allowed && (
                  <SortHeader column="units" sort={sort} onSort={onSort} align="right">
                    Stock total
                  </SortHeader>
                )}
                <th scope="col">Statut</th>
                <SortHeader column="indexedAt" sort={sort} onSort={onSort}>
                  Mis à jour
                </SortHeader>
                {canWrite && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((product) => (
                <tr key={product.productId}>
                  <td>
                    <button type="button" className={table.rowButton} onClick={() => setParams({ produit: product.productId })}>
                      <span className={table.cellPrimary}>{product.name}</span>
                      <span className={`${table.mono} ${styles.productId}`}>#{product.productId}</span>
                    </button>
                  </td>
                  <td className={table.cellSecondary}>{capitalize(product.category)}</td>
                  <td className={table.cellNum}>{formatCents(product.priceCents)}</td>
                  {stock.allowed && <td className={table.cellNum}>{stock.data ? formatNumber(unitsByProduct.get(product.productId) ?? 0) : '—'}</td>}
                  <td>
                    <Badge tone={product.status === 'active' ? 'success' : 'neutral'} dot>
                      {product.status === 'active' ? 'Actif' : 'Archivé'}
                    </Badge>
                  </td>
                  <td className={table.cellSecondary}>{formatRelative(product.indexedAt)}</td>
                  {canWrite && (
                  <td className={table.cellActions}>
                    <Button size="sm" variant="ghost" iconOnly icon={Pencil} aria-label={`Modifier ${product.name}`} title="Modifier" onClick={() => setEditing(product)} />
                    {product.status === 'active' && (
                      <Button size="sm" variant="ghost" iconOnly icon={Archive} aria-label={`Archiver ${product.name}`} title="Archiver" onClick={() => setArchiving(product)} />
                    )}
                  </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}

        {!products.isPending && !products.error && (
          <CardFooter>
            <span>
              {rows.length} produit{rows.length > 1 ? 's' : ''} affiché{rows.length > 1 ? 's' : ''} sur {all.length}
            </span>
            {stock.error && <span>Stock indisponible : quantités masquées</span>}
          </CardFooter>
        )}
      </Card>

      <ProductDrawer
        productId={selectedId}
        name={selected?.name}
        canWrite={canWrite}
        onClose={() => setParams({ produit: null })}
        onEdit={(product) => setEditing(product)}
        onArchive={(product) => setArchiving(product)}
      />

      <ProductFormDialog
        open={canWrite && (creating || editing !== null)}
        product={editing}
        categories={categories}
        onClose={() => {
          setEditing(null)
          setParams({ nouveau: null })
        }}
        onSaved={(saved) => {
          setEditing(null)
          setParams({ nouveau: null, produit: saved.productId })
        }}
      />

      <ConfirmDialog
        open={archiving !== null}
        onClose={() => setArchiving(null)}
        onConfirm={confirmArchive}
        loading={archive.isPending}
        tone="danger"
        title="Archiver ce produit ?"
        confirmLabel="Archiver"
        description={
          archiving &&
          `« ${archiving.name} » sera retiré du catalogue actif. Le document est conservé (suppression logique) et pourra être réactivé en modifiant son statut.`
        }
      />
    </>
  )
}
