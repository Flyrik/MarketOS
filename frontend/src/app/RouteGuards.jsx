import { Navigate, useLocation } from 'react-router'
import { LoaderCircle, ShieldX } from 'lucide-react'
import { useSession } from '../lib/auth/session.js'
import { can } from '../lib/auth/permissions.js'
import { ButtonLink } from '../components/ui/Button.jsx'
import { Card } from '../components/ui/Card.jsx'
import { EmptyState } from '../components/ui/Feedback.jsx'
import styles from './RouteGuards.module.css'

/**
 * Page réservée aux comptes connectés ; un visiteur est envoyé vers la connexion
 * (ou vers anonymousTo : l'accueil renvoie un visiteur sur le catalogue, public).
 */
export function RequireAuth({ anonymousTo, children }) {
  const session = useSession()
  const location = useLocation()

  if (session.status === 'restoring') {
    return (
      <div className={styles.restoring} role="status">
        <LoaderCircle className={styles.spinner} aria-hidden />
        Restauration de la session…
      </div>
    )
  }
  if (session.status !== 'authenticated') {
    if (anonymousTo) return <Navigate to={anonymousTo} replace />
    // Après une déconnexion volontaire, pas de retour automatique : le compte suivant repart de l'accueil.
    const next = `${location.pathname}${location.search}`
    const keepNext = session.endedBy !== 'logout' && next !== '/'
    return <Navigate to={keepNext ? `/connexion?suite=${encodeURIComponent(next)}` : '/connexion'} replace />
  }
  return children
}

/** Page réservée à certains rôles (affichage uniquement : l'API refuse de toute façon). */
export function RequirePermission({ permission, children }) {
  const { claims } = useSession()
  if (can(claims, permission)) return children
  return (
    <Card>
      <EmptyState
        icon={ShieldX}
        title="Accès non autorisé"
        description="Votre rôle ne donne pas accès à cette page. Contactez un administrateur si vous en avez besoin."
        action={
          <ButtonLink to="/" variant="primary">
            Retour à la vue d’ensemble
          </ButtonLink>
        }
      />
    </Card>
  )
}
