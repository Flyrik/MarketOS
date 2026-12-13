import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { CornerDownLeft, LogOut, Monitor, Moon, Package, PackagePlus, Search, ShoppingCart, Sun } from 'lucide-react'
import { navItemsFor } from '../../app/navigation.js'
import { logout, useSession } from '../../lib/auth/session.js'
import { can } from '../../lib/auth/permissions.js'
import { useTheme } from '../../app/context.js'
import { useAllProducts } from '../../lib/queries.js'
import { formatCents } from '../../lib/format.js'
import { Kbd } from '../ui/Feedback.jsx'
import styles from './CommandPalette.module.css'

const normalize = (value) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

function useCommands(onRun) {
  const navigate = useNavigate()
  const { setPreference } = useTheme()
  const products = useAllProducts()
  const { claims } = useSession()

  return useMemo(() => {
    const go = (to) => () => onRun(() => navigate(to))
    return [
      ...navItemsFor(claims).map((item) => ({ id: `nav-${item.to}`, group: 'Navigation', label: item.label, icon: item.icon, run: go(item.to) })),
      ...(can(claims, 'catalog.write') ? [{ id: 'new-product', group: 'Actions', label: 'Créer un produit', icon: PackagePlus, run: go('/catalogue?nouveau=1') }] : []),
      ...(can(claims, 'orders.create') ? [{ id: 'new-order', group: 'Actions', label: 'Nouvelle commande', icon: ShoppingCart, run: go('/commandes?nouvelle=1') }] : []),
      ...(claims ? [{ id: 'logout', group: 'Actions', label: 'Se déconnecter', icon: LogOut, run: () => onRun(() => logout()) }] : []),
      { id: 'theme-light', group: 'Préférences', label: 'Thème clair', icon: Sun, run: () => onRun(() => setPreference('light')) },
      { id: 'theme-dark', group: 'Préférences', label: 'Thème sombre', icon: Moon, run: () => onRun(() => setPreference('dark')) },
      { id: 'theme-system', group: 'Préférences', label: 'Thème du système', icon: Monitor, run: () => onRun(() => setPreference('system')) },
      ...(products.data ?? []).map((product) => ({
        id: `product-${product.productId}`,
        group: 'Produits',
        label: product.name,
        meta: `${product.category} · ${formatCents(product.priceCents)}`,
        keywords: `${product.category} ${product.tags.join(' ')} ${product.productId}`,
        icon: Package,
        run: go(`/catalogue?produit=${product.productId}`),
      })),
    ]
  }, [claims, navigate, onRun, products.data, setPreference])
}

function PaletteContent({ onClose }) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const commands = useCommands((action) => {
    onClose()
    action()
  })

  const results = useMemo(() => {
    const needle = normalize(query.trim())
    const matches = needle
      ? commands.filter((command) => normalize(`${command.label} ${command.keywords ?? ''}`).includes(needle))
      : commands.filter((command) => command.group !== 'Produits')
    return matches.slice(0, 12)
  }, [commands, query])

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => Math.min(index + 1, results.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter' && results[activeIndex]) {
      event.preventDefault()
      results[activeIndex].run()
    }
  }

  return (
    <div className={styles.palette}>
      <div className={styles.inputRow}>
        <Search className={styles.inputIcon} aria-hidden />
        <input
          autoFocus
          className={styles.input}
          placeholder="Rechercher une page, un produit, une action…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActiveIndex(0)
          }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-results"
          aria-activedescendant={results[activeIndex] ? `palette-${results[activeIndex].id}` : undefined}
          aria-label="Commande"
        />
        <Kbd>Échap</Kbd>
      </div>
      <ul className={styles.results} id="palette-results" role="listbox">
        {results.length === 0 && <li className={styles.empty}>Aucun résultat pour « {query} »</li>}
        {results.map((command, index) => {
          const header = command.group !== results[index - 1]?.group ? command.group : null
          const Icon = command.icon
          return (
            <li key={command.id} role="presentation">
              {header && <p className={styles.group}>{header}</p>}
              <div
                id={`palette-${command.id}`}
                role="option"
                aria-selected={index === activeIndex}
                className={`${styles.option} ${index === activeIndex ? styles.active : ''}`}
                onMouseMove={() => setActiveIndex(index)}
                onClick={command.run}
              >
                <Icon className={styles.optionIcon} aria-hidden />
                <span className={styles.optionLabel}>{command.label}</span>
                {command.meta && <span className={styles.optionMeta}>{command.meta}</span>}
                {index === activeIndex && <CornerDownLeft className={styles.enter} aria-hidden />}
              </div>
            </li>
          )
        })}
      </ul>
      <footer className={styles.footer}>
        <span>
          <Kbd>↑</Kbd> <Kbd>↓</Kbd> naviguer
        </span>
        <span>
          <Kbd>Entrée</Kbd> ouvrir
        </span>
      </footer>
    </div>
  )
}

/**
 * Palette basée sur <dialog> : elle passe au-dessus de toute autre modale
 * ouverte et le navigateur gère le focus, Échap et le reste de la page inerte.
 */
export function CommandPalette({ open, onClose }) {
  const ref = useRef(null)

  useEffect(() => {
    const dialog = ref.current
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className={styles.overlay}
      aria-label="Palette de commandes"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onMouseDown={(event) => event.target === ref.current && onClose()}
    >
      {open && <PaletteContent onClose={onClose} />}
    </dialog>
  )
}
