import { useLocation } from 'react-router'
import { Menu, Monitor, Moon, Search, Sun } from 'lucide-react'
import { ALL_NAV_ITEMS } from '../../app/navigation.js'
import { useTheme } from '../../app/context.js'
import { Button } from '../ui/Button.jsx'
import { Kbd } from '../ui/Feedback.jsx'
import styles from './Topbar.module.css'

const THEME_CYCLE = { system: 'light', light: 'dark', dark: 'system' }
const THEME_META = {
  system: { icon: Monitor, label: 'Thème : système' },
  light: { icon: Sun, label: 'Thème : clair' },
  dark: { icon: Moon, label: 'Thème : sombre' },
}

const isMac = navigator.userAgent.includes('Mac')

export function Topbar({ onOpenPalette, onOpenNav }) {
  const location = useLocation()
  const { preference, setPreference } = useTheme()
  const current = ALL_NAV_ITEMS.find((item) => (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)))
  const theme = THEME_META[preference]

  return (
    <header className={styles.topbar}>
      <Button variant="ghost" iconOnly icon={Menu} className={styles.menuButton} aria-label="Ouvrir la navigation" onClick={onOpenNav} />

      <nav aria-label="Fil d’Ariane" className={styles.breadcrumb}>
        <span className={styles.crumbRoot}>MarketOS</span>
        {current && (
          <>
            <span className={styles.crumbSeparator} aria-hidden>
              /
            </span>
            <span className={styles.crumbCurrent} aria-current="page">
              {current.label}
            </span>
          </>
        )}
      </nav>

      <button type="button" className={styles.search} onClick={onOpenPalette} aria-label="Rechercher ou lancer une commande" aria-keyshortcuts="Control+K Meta+K">
        <Search className={styles.searchIcon} aria-hidden />
        <span className={styles.searchText}>Rechercher un produit, une page…</span>
        <span className={styles.searchKeys}>
          <Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <div className={styles.actions}>
        <Button
          variant="ghost"
          iconOnly
          icon={theme.icon}
          aria-label={`${theme.label}. Changer de thème`}
          title={theme.label}
          onClick={() => setPreference(THEME_CYCLE[preference])}
        />
        <span className={styles.envBadge}>
          <span className={styles.envDot} aria-hidden />
          Dev
        </span>
      </div>
    </header>
  )
}
