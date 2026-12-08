import { CircleCheck, CircleX, Clock, Package, PackageCheck, Truck, Ban } from 'lucide-react'

/** Libellé, ton et icône de chaque statut (le texte porte toujours le sens). */
export const ORDER_STATUS_META = {
  pending: { label: 'En attente de paiement', tone: 'info', icon: Clock },
  paid: { label: 'Payée', tone: 'success', icon: CircleCheck },
  payment_failed: { label: 'Paiement refusé', tone: 'danger', icon: CircleX },
  preparing: { label: 'En préparation', tone: 'brand', icon: Package },
  shipped: { label: 'Expédiée', tone: 'brand', icon: Truck },
  delivered: { label: 'Livrée', tone: 'success', icon: PackageCheck },
  cancelled: { label: 'Annulée', tone: 'neutral', icon: Ban },
}
