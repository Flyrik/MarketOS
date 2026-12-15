/**
 * Droits par rôle, recopiés de docs/rbac.md.
 * Côté front, ils servent uniquement à l'affichage (masquer un bouton ou un
 * menu inutile) : la vraie vérification est faite par Kong et chaque service.
 */
export const PERMISSIONS = {
  'catalog.write': ['admin', 'catalog_manager'],
  'stock.read': ['admin', 'catalog_manager', 'analyst', 'logistics'],
  'stock.write': ['admin', 'logistics'],
  'warehouses.read': ['admin', 'analyst', 'logistics'],
  'warehouses.write': ['admin', 'logistics'],
  'orders.read': ['admin', 'analyst', 'logistics', 'customer'],
  'orders.create': ['admin', 'customer'],
  'orders.updateStatus': ['admin', 'logistics'],
  'customer.profile': ['customer'],
  'dashboard.read': ['admin', 'catalog_manager', 'analyst', 'logistics'],
  'forecast.read': ['admin', 'catalog_manager', 'analyst', 'logistics'],
  'platform.status': ['admin', 'catalog_manager', 'analyst', 'logistics'],
}

export const ROLE_LABELS = {
  admin: 'Administrateur',
  catalog_manager: 'Responsable catalogue',
  analyst: 'Analyste',
  logistics: 'Logistique',
  customer: 'Client',
  service_account: 'Compte de service',
}

export function can(claims, permission) {
  const roles = claims?.roles ?? []
  return roles.some((role) => PERMISSIONS[permission]?.includes(role))
}

export const primaryRoleLabel = (claims) => ROLE_LABELS[claims?.roles?.[0]] ?? 'Utilisateur'
