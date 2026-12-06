import { useQueryClient } from '@tanstack/react-query'
import { CircleCheck, CircleX, Clock, LoaderCircle, RefreshCw } from 'lucide-react'
import { PLANNED_SERVICES } from '../../lib/api/health.js'
import { useServiceHealth } from '../../lib/queries.js'
import { formatTime } from '../../lib/format.js'
import { Badge } from '../../components/ui/Badge.jsx'
import { Button } from '../../components/ui/Button.jsx'
import { Card, CardBody, CardHeader } from '../../components/ui/Card.jsx'
import { PageHeader } from '../../components/ui/Display.jsx'
import { Table } from '../../components/ui/Table.jsx'
import table from '../../components/ui/Table.module.css'
import layout from '../layout.module.css'
import styles from './StatusPage.module.css'

function ServiceStatus({ service }) {
  if (service.isPending) return <Badge icon={LoaderCircle}>Vérification…</Badge>
  return service.up ? (
    <Badge tone="success" icon={CircleCheck}>
      Opérationnel
    </Badge>
  ) : (
    <Badge tone="danger" icon={CircleX}>
      Injoignable
    </Badge>
  )
}

export function StatusPage() {
  const services = useServiceHealth()
  const queryClient = useQueryClient()
  const checked = services.filter((service) => !service.isPending)
  const down = checked.filter((service) => !service.up)

  return (
    <>
      <PageHeader
        title="État des services"
        description="Contrôle de santé des microservices déployés et feuille de route des briques de la plateforme."
        actions={
          <Button icon={RefreshCw} onClick={() => queryClient.invalidateQueries({ queryKey: ['health'] })}>
            Vérifier maintenant
          </Button>
        }
      />

      <div className={layout.stack}>
        <div className={`${styles.banner} ${down.length ? styles.bannerDown : styles.bannerUp}`} role="status">
          {down.length ? <CircleX aria-hidden /> : <CircleCheck aria-hidden />}
          <div>
            <p className={styles.bannerTitle}>
              {checked.length < services.length
                ? 'Vérification en cours…'
                : down.length
                  ? `${down.length} service${down.length > 1 ? 's' : ''} injoignable${down.length > 1 ? 's' : ''}`
                  : 'Tous les services déployés répondent'}
            </p>
            <p className={styles.bannerText}>
              {down.length
                ? 'Vérifiez que les conteneurs sont démarrés : docker compose up -d'
                : 'Contrôle automatique toutes les 15 secondes via les points /healthz.'}
            </p>
          </div>
        </div>

        <Card>
          <CardHeader title="Services déployés" description="Latence mesurée depuis le navigateur, proxy de développement compris" />
          <CardBody flush>
            <Table caption="Services déployés">
              <thead>
                <tr>
                  <th scope="col">Service</th>
                  <th scope="col">Stockage</th>
                  <th scope="col">Port</th>
                  <th scope="col">État</th>
                  <th scope="col" className={table.cellNum}>
                    Latence
                  </th>
                  <th scope="col" className={table.cellNum}>
                    Dernier contrôle
                  </th>
                </tr>
              </thead>
              <tbody>
                {services.map((service) => (
                  <tr key={service.id}>
                    <td>
                      <span className={table.cellPrimary}>{service.name}</span>
                      <span className={styles.protocol}>{service.protocol}</span>
                    </td>
                    <td className={table.cellSecondary}>{service.storage}</td>
                    <td className={table.mono}>{service.port}</td>
                    <td>
                      <ServiceStatus service={service} />
                    </td>
                    <td className={table.cellNum}>{service.latencyMs != null ? `${service.latencyMs} ms` : '—'}</td>
                    <td className={`${table.cellNum} ${table.cellSecondary}`}>{formatTime(service.checkedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Feuille de route" description="Briques prévues par l’architecture, pas encore livrées" />
          <CardBody flush>
            <Table caption="Briques prévues">
              <thead>
                <tr>
                  <th scope="col">Brique</th>
                  <th scope="col">Périmètre</th>
                  <th scope="col">Échéance</th>
                  <th scope="col">État</th>
                </tr>
              </thead>
              <tbody>
                {PLANNED_SERVICES.map((service) => (
                  <tr key={service.id}>
                    <td className={table.cellPrimary}>{service.name}</td>
                    <td className={table.cellSecondary}>{service.detail}</td>
                    <td className={table.cellSecondary}>{service.phase}</td>
                    <td>
                      <Badge icon={Clock}>Non déployé</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </CardBody>
        </Card>
      </div>
    </>
  )
}
