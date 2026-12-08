import { ORDER_STATUS_META } from './orderStatus.js'
import { Badge } from '../../components/ui/Badge.jsx'

export function OrderStatusBadge({ status }) {
  const meta = ORDER_STATUS_META[status] ?? { label: status, tone: 'neutral' }
  return (
    <Badge tone={meta.tone} icon={meta.icon}>
      {meta.label}
    </Badge>
  )
}
