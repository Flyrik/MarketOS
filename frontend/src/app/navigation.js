import { Activity, LayoutDashboard, Package, ShoppingCart, Truck, Warehouse } from 'lucide-react'
import { can } from '../lib/auth/permissions.js'

/**
 * Source unique de la navigation : barre latérale, palette de commandes et titres.
 * `permission` : l'entrée n'apparaît que pour les rôles qui ont ce droit.
 * `auth` : l'entrée n'apparaît qu'une fois connecté (un visiteur ne voit que le catalogue).
 */
export const NAV_SECTIONS = [
  {
    label: 'Pilotage',
    items: [{ to: '/', label: 'Vue d’ensemble', icon: LayoutDashboard, end: true, auth: true }],
  },
  {
    label: 'Opérations',
    items: [
      { to: '/catalogue', label: 'Catalogue', icon: Package },
      { to: '/stock', label: 'Stock', icon: Warehouse, permission: 'stock.read' },
      { to: '/commandes', label: 'Commandes', icon: ShoppingCart, permission: 'orders.read' },
      { to: '/logistique', label: 'Logistique', icon: Truck, permission: 'warehouses.read' },
    ],
  },
  {
    label: 'Plateforme',
    items: [{ to: '/services', label: 'État des services', icon: Activity, permission: 'platform.status' }],
  },
]

const visible = (item, claims) => (!item.auth || Boolean(claims)) && (!item.permission || can(claims, item.permission))

export function navSectionsFor(claims) {
  return NAV_SECTIONS.map((section) => ({ ...section, items: section.items.filter((item) => visible(item, claims)) })).filter(
    (section) => section.items.length > 0,
  )
}

export function navItemsFor(claims) {
  return navSectionsFor(claims)
    .flatMap((section) => section.items)
    .filter((item) => !item.disabled)
}

export const ALL_NAV_ITEMS = NAV_SECTIONS.flatMap((section) => section.items).filter((item) => !item.disabled)
