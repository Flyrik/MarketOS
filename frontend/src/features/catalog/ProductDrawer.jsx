import { Archive, Pencil } from 'lucide-react'
import { useProduct, useStock } from '../../lib/queries.js'
import { capitalize, formatCents, formatDateTime, formatNumber } from '../../lib/format.js'
import { Badge } from '../../components/ui/Badge.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { Dialog } from '../../components/ui/Dialog.jsx'
import { DescriptionList } from '../../components/ui/Display.jsx'
import { ErrorState, Skeleton } from '../../components/ui/Feedback.jsx'
import { StockLevelBadge } from '../inventory/StockWidgets.jsx'
import styles from './Catalog.module.css'

function formatAttribute(value) {
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non'
  if (value !== null && typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function ProductDetail({ productId, canWrite, onEdit, onArchive }) {
  const product = useProduct(productId)
  const stock = useStock()

  if (product.isPending) {
    return (
      <div className={styles.drawerLoading}>
        <Skeleton width="60%" height={22} />
        <Skeleton width="40%" />
        <Skeleton height={120} />
      </div>
    )
  }
  if (product.error) return <ErrorState error={product.error} onRetry={product.refetch} />
  if (!product.data) return <ErrorState error={{ message: `Le produit #${productId} n’existe pas.` }} />

  const item = product.data
  const lines = (stock.data ?? []).filter((line) => line.productId === productId)
  const attributes = Object.entries(item.attributes ?? {})

  return (
    <div className={styles.drawer}>
      <div className={styles.drawerHead}>
        <div className={styles.drawerBadges}>
          <Badge tone={item.status === 'active' ? 'success' : 'neutral'} dot>
            {item.status === 'active' ? 'Actif' : 'Archivé'}
          </Badge>
          <Badge>{capitalize(item.category)}</Badge>
        </div>
        <p className={`${styles.drawerPrice} num`}>{formatCents(item.priceCents)}</p>
        {item.description && <p className={styles.drawerDescription}>{item.description}</p>}
        {canWrite && (
          <div className={styles.drawerActions}>
            <Button icon={Pencil} onClick={() => onEdit(item)}>
              Modifier
            </Button>
            {item.status === 'active' && (
              <Button variant="ghost" icon={Archive} onClick={() => onArchive(item)}>
                Archiver
              </Button>
            )}
          </div>
        )}
      </div>

      {stock.allowed && (
      <section className={styles.drawerSection} aria-labelledby="drawer-stock">
        <h3 id="drawer-stock" className={styles.drawerSectionTitle}>
          Disponibilité par entrepôt
        </h3>
        {stock.error ? (
          <p className={styles.muted}>Service Stock indisponible : {stock.error.message}</p>
        ) : stock.isPending ? (
          <Skeleton height={48} />
        ) : lines.length === 0 ? (
          <p className={styles.muted}>Aucune ligne de stock pour ce produit.</p>
        ) : (
          <ul className={styles.stockList}>
            {lines.map((line) => (
              <li key={line.warehouseId}>
                <span>{line.warehouseName}</span>
                <span className={`${styles.stockQty} num`}>{formatNumber(line.availableQuantity)} u.</span>
                <StockLevelBadge quantity={line.availableQuantity} />
              </li>
            ))}
          </ul>
        )}
      </section>
      )}

      <section className={styles.drawerSection} aria-labelledby="drawer-attributes">
        <h3 id="drawer-attributes" className={styles.drawerSectionTitle}>
          Attributs
        </h3>
        {attributes.length ? (
          <DescriptionList items={attributes.map(([key, value]) => ({ term: key, value: formatAttribute(value) }))} />
        ) : (
          <p className={styles.muted}>Aucun attribut spécifique.</p>
        )}
      </section>

      <section className={styles.drawerSection} aria-labelledby="drawer-meta">
        <h3 id="drawer-meta" className={styles.drawerSectionTitle}>
          Informations
        </h3>
        <DescriptionList
          items={[
            { term: 'Identifiant', value: <code>#{item.productId}</code> },
            {
              term: 'Étiquettes',
              value: item.tags.length ? (
                <span className={styles.tags}>
                  {item.tags.map((tag) => (
                    <Badge key={tag}>{tag}</Badge>
                  ))}
                </span>
              ) : (
                '—'
              ),
            },
            { term: 'Dernière indexation', value: formatDateTime(item.indexedAt) },
          ]}
        />
      </section>
    </div>
  )
}

export function ProductDrawer({ productId, name, canWrite, onClose, onEdit, onArchive }) {
  return (
    <Dialog open={productId !== null} onClose={onClose} placement="right" title={name ?? `Produit #${productId}`} description={productId ? `Fiche produit #${productId}` : undefined}>
      {productId !== null && <ProductDetail productId={productId} canWrite={canWrite} onEdit={onEdit} onArchive={onArchive} />}
    </Dialog>
  )
}
