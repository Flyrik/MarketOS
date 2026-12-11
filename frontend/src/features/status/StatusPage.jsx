import { useQueryClient } from '@tanstack/react-query'
import { CircleCheck, CircleX, ExternalLink, Lock, LoaderCircle, RefreshCw } from 'lucide-react'
import { INTERNAL_SERVICES, PLATFORM_TOOLS } from '../../lib/api/health.js'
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
  if (service.unchecked) return <Badge title="Votre rôle n’a pas accès à ce service">Non vérifiable</Badge>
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
  const checked = services.filter((service) => !service.isPending && !service.unchecked)
  const down = checked.filter((service) => !service.up)

  return (
    <>
      <PageHeader
        title="État des services"
        description="Disponibilité des microservices, sondés à travers la gateway Kong, et accès aux outils de supervision."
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
              {services.some((service) => service.isPending)
                ? 'Vérification en cours…'
                : down.length
                  ? `${down.length} service${down.length > 1 ? 's' : ''} injoignable${down.length > 1 ? 's' : ''}`
                  : 'Tous les services répondent'}
            </p>
            <p className={styles.bannerText}>
              {down.length
                ? 'Vérifiez les conteneurs : docker compose ps, puis docker compose logs <service>.'
                : 'Les points /healthz ne sont pas exposés par Kong : chaque service est sondé par un appel léger à travers la gateway, toutes les 30 secondes.'}
            </p>
          </div>
        </div>

        <Card>
          <CardHeader title="Services" description="Latence mesurée depuis le navigateur, gateway comprise" />
          <CardBody flush>
            <Table caption="Services">
              <thead>
                <tr>
                  <th scope="col">Service</th>
                  <th scope="col">Périmètre</th>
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
                    <td className={table.cellSecondary}>{service.detail}</td>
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

        <div className={layout.halves}>
          <Card>
            <CardHeader title="Supervision" description="Outils de la plateforme, ouverts dans un nouvel onglet" />
            <CardBody flush>
              <ul className={styles.tools}>
                {PLATFORM_TOOLS.map((tool) => (
                  <li key={tool.id}>
                    <a href={tool.url} target="_blank" rel="noreferrer" className={styles.tool}>
                      <span>
                        <span className={styles.toolName}>{tool.name}</span>
                        <span className={styles.toolDetail}>{tool.detail}</span>
                      </span>
                      <ExternalLink aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Services internes" description="Pas exposés via Kong : seuls les autres services les appellent" />
            <CardBody flush>
              <ul className={styles.tools}>
                {INTERNAL_SERVICES.map((service) => (
                  <li key={service.id} className={styles.tool}>
                    <span>
                      <span className={styles.toolName}>{service.name}</span>
                      <span className={styles.toolDetail}>{service.detail}</span>
                    </span>
                    <Badge icon={Lock}>Interne</Badge>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  )
}
