import { isRouteErrorResponse, useRouteError } from 'react-router'
import { Compass, OctagonAlert } from 'lucide-react'
import { Button, ButtonLink } from '../../components/ui/Button.jsx'
import { Card } from '../../components/ui/Card.jsx'
import { EmptyState } from '../../components/ui/Feedback.jsx'

export function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        icon={Compass}
        title="Page introuvable"
        description="L’adresse demandée n’existe pas ou a été déplacée."
        action={
          <ButtonLink to="/" variant="primary">
            Retour à la vue d’ensemble
          </ButtonLink>
        }
      />
    </Card>
  )
}

/** Capture les erreurs de rendu d'une page sans faire tomber toute l'application. */
export function RouteErrorPage() {
  const error = useRouteError()
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : error instanceof Error ? error.message : 'Erreur inconnue'
  return (
    <Card>
      <EmptyState
        icon={OctagonAlert}
        title="Cette page a rencontré une erreur"
        description={message}
        action={
          <Button variant="primary" onClick={() => window.location.reload()}>
            Recharger la page
          </Button>
        }
      />
    </Card>
  )
}
