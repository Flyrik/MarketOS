import { Activity, ClipboardList, CreditCard, LayoutDashboard, Package, ShoppingCart, Warehouse } from 'lucide-react'

/** Source unique de la navigation : barre latérale, palette de commandes et titres. */
export const NAV_SECTIONS = [
  {
    label: 'Pilotage',
    items: [{ to: '/', label: 'Vue d’ensemble', icon: LayoutDashboard, end: true }],
  },
  {
    label: 'Opérations',
    items: [
      { to: '/catalogue', label: 'Catalogue', icon: Package },
      { to: '/stock', label: 'Stock', icon: Warehouse },
      { to: '/reservations', label: 'Réservations', icon: ClipboardList },
    ],
  },
  {
    label: 'À venir',
    items: [
      { label: 'Commandes', icon: ShoppingCart, disabled: true, hint: 'Phase 2' },
      { label: 'Paiements', icon: CreditCard, disabled: true, hint: 'Phase 2' },
    ],
  },
  {
    label: 'Plateforme',
    items: [{ to: '/services', label: 'État des services', icon: Activity }],
  },
]

export const NAV_ITEMS = NAV_SECTIONS.flatMap((section) => section.items).filter((item) => !item.disabled)
