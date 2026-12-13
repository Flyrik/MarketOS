import { useState } from 'react'
import { NavLink } from 'react-router'
import { LogIn, LogOut, ShieldCheck } from 'lucide-react'
import { ButtonLink } from '../ui/Button.jsx'
import { TwoFactorDialog } from '../../features/auth/TwoFactorDialog.jsx'
import { navSectionsFor } from '../../app/navigation.js'
import { useServiceHealth } from '../../lib/queries.js'
import { logout, useSession } from '../../lib/auth/session.js'
import { can, primaryRoleLabel } from '../../lib/auth/permissions.js'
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
  const services = useServiceHealth().filter((service) => !service.unchecked)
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

function UserCard() {
  const { claims, email } = useSession()
  const initials = (email ?? '?').slice(0, 2).toUpperCase()
  const [twoFactorOpen, setTwoFactorOpen] = useState(false)
  return (
    <div className={styles.user}>
      <span className={styles.avatar} aria-hidden>
        {initials}
      </span>
      <span className={styles.userText}>
        <span className={styles.userEmail} title={email ?? undefined}>
          {email ?? 'Session active'}
        </span>
        <span className={styles.userRole}>{primaryRoleLabel(claims)}</span>
      </span>
      <button type="button" className={styles.logout} onClick={() => setTwoFactorOpen(true)} aria-label="Activer la double authentification" title="Activer la double authentification">
        <ShieldCheck aria-hidden />
      </button>
      <button type="button" className={styles.logout} onClick={() => logout()} aria-label="Se déconnecter" title="Se déconnecter">
        <LogOut aria-hidden />
      </button>
      <TwoFactorDialog open={twoFactorOpen} onClose={() => setTwoFactorOpen(false)} />
    </div>
  )
}

export function Sidebar({ open, onClose }) {
  const { claims } = useSession()
  const sections = navSectionsFor(claims)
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
          {sections.map((section) => (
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
          {can(claims, 'platform.status') && <PlatformStatus />}
          {claims ? (
            <UserCard />
          ) : (
            // Visiteur : il ne se connecte que s'il veut commander
            <ButtonLink to="/connexion" variant="primary" icon={LogIn} className={styles.login}>
              Se connecter
            </ButtonLink>
          )}
        </div>
      </aside>
    </>
  )
}
