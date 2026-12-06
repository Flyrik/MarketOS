import { NavLink } from 'react-router'
import { NAV_SECTIONS } from '../../app/navigation.js'
import { useServiceHealth } from '../../lib/queries.js'
import styles from './Sidebar.module.css'

function Logo() {
  return (
    <svg viewBox="0 0 28 28" className={styles.logoMark} aria-hidden>
      <rect width="28" height="28" rx="7" fill="var(--brand)" />
      <path d="M7 19V9.5l4.5 5 2.5-3 2.5 3 4.5-5V19" fill="none" stroke="var(--brand-contrast)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function PlatformStatus() {
  const services = useServiceHealth()
  const checked = services.filter((service) => !service.isPending)
  const upCount = checked.filter((service) => service.up).length
  const allUp = checked.length === services.length && upCount === services.length
  const tone = checked.length === 0 ? 'pending' : allUp ? 'up' : upCount === 0 ? 'down' : 'degraded'
  const label = {
    pending: 'Vérification…',
    up: 'Tous les services répondent',
    degraded: 'Service partiellement indisponible',
    down: 'Services injoignables',
  }[tone]

  return (
    <NavLink to="/services" className={styles.status}>
      <span className={`${styles.statusDot} ${styles[tone]}`} aria-hidden />
      <span className={styles.statusText}>
        <span className={styles.statusLabel}>{label}</span>
        <span className={styles.statusMeta}>
          {upCount}/{services.length} services en ligne
        </span>
      </span>
    </NavLink>
  )
}

export function Sidebar({ open, onClose }) {
  return (
    <>
      <div className={`${styles.scrim} ${open ? styles.scrimVisible : ''}`} onClick={onClose} aria-hidden />
      <aside className={`${styles.sidebar} ${open ? styles.open : ''}`} aria-label="Navigation principale">
        <div className={styles.brand}>
          <Logo />
          <div className={styles.brandText}>
            <span className={styles.brandName}>MarketOS</span>
            <span className={styles.brandEnv}>Console d’exploitation</span>
          </div>
        </div>

        <nav className={styles.nav}>
          {NAV_SECTIONS.map((section) => (
            <div key={section.label} className={styles.section}>
              <p className={styles.sectionLabel}>{section.label}</p>
              <ul className={styles.list}>
                {section.items.map((item) => {
                  const Icon = item.icon
                  if (item.disabled) {
                    return (
                      <li key={item.label}>
                        <span className={`${styles.link} ${styles.disabled}`} aria-disabled="true">
                          <Icon className={styles.icon} aria-hidden />
                          <span className={styles.linkLabel}>{item.label}</span>
                          <span className={styles.hint}>{item.hint}</span>
                        </span>
                      </li>
                    )
                  }
                  return (
                    <li key={item.to}>
                      <NavLink to={item.to} end={item.end} className={({ isActive }) => `${styles.link} ${isActive ? styles.active : ''}`}>
                        <Icon className={styles.icon} aria-hidden />
                        <span className={styles.linkLabel}>{item.label}</span>
                      </NavLink>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className={styles.footer}>
          <PlatformStatus />
        </div>
      </aside>
    </>
  )
}
