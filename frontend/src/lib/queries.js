import { useMemo } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import * as catalogApi from './api/catalog.js'
import * as inventoryApi from './api/inventory.js'
import * as ordersApi from './api/orders.js'
import { checkHealth, LIVE_SERVICES } from './api/health.js'
import { useSession } from './auth/session.js'
import { can } from './auth/permissions.js'

/** Clés de cache centralisées : une seule source pour lire et invalider. */
export const queryKeys = {
  products: (filters = {}) => ['catalog', 'products', filters],
  allProducts: ['catalog', 'products', { status: null }],
  product: (productId) => ['catalog', 'product', productId],
  catalogRoot: ['catalog'],
  warehouses: ['inventory', 'warehouses'],
  stock: ['inventory', 'stock'],
  stockAlerts: ['inventory', 'stock-alerts'],
  inventoryRoot: ['inventory'],
  orders: ['orders', 'list'],
  dashboard: ['orders', 'dashboard'], // sous ordersRoot : une nouvelle commande le rafraîchit
  recommendations: (productId) => ['orders', 'recommendations', productId],
  stockForecast: ['orders', 'stock-forecast'], // sous ordersRoot : une commande change la prévision
  ordersRoot: ['orders'],
  health: (serviceId) => ['health', serviceId],
}

/** Vrai si le rôle connecté a le droit : sinon la requête n'est pas envoyée (pas de 403 inutile). */
export function usePermission(permission) {
  const { claims } = useSession()
  return can(claims, permission)
}

/* ----------------------------- Catalogue ----------------------------- */

/** Tous les produits (actifs et archivés). Lecture publique. */
export function useAllProducts() {
  return useQuery({
    queryKey: queryKeys.allProducts,
    queryFn: ({ signal }) => catalogApi.listProducts({ status: null }, { signal }),
  })
}

export function useProduct(productId) {
  return useQuery({
    queryKey: queryKeys.product(productId),
    queryFn: ({ signal }) => catalogApi.getProduct(productId, { signal }),
    enabled: Number.isInteger(productId),
  })
}

function useCatalogMutation(mutationFn) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.catalogRoot }),
  })
}

export const useCreateProduct = () => useCatalogMutation(catalogApi.createProduct)
export const useUpdateProduct = () => useCatalogMutation(({ productId, input }) => catalogApi.updateProduct(productId, input))
export const useArchiveProduct = () => useCatalogMutation(catalogApi.archiveProduct)

/* ------------------------------- Stock ------------------------------- */

export function useWarehouses() {
  const allowed = usePermission('warehouses.read')
  return useQuery({
    queryKey: queryKeys.warehouses,
    queryFn: ({ signal }) => inventoryApi.listWarehouses({ signal }),
    enabled: allowed,
  })
}

/** options : réglages React Query en plus (ex. { refetchInterval } sur l'écran Logistique). */
export function useStock(options = {}) {
  const allowed = usePermission('stock.read')
  const query = useQuery({
    queryKey: queryKeys.stock,
    queryFn: ({ signal }) => inventoryApi.listStock({}, { signal }),
    enabled: allowed,
    ...options,
  })
  return { ...query, allowed }
}

/** Alertes temps réel (Spark Streaming) : relues toutes les 2 s, le rythme des micro-batchs Spark. */
export function useStockAlerts() {
  const allowed = usePermission('stock.read')
  return useQuery({
    queryKey: queryKeys.stockAlerts,
    queryFn: ({ signal }) => inventoryApi.listStockAlerts({ signal }),
    enabled: allowed,
    refetchInterval: 2_000,
  })
}

function useInventoryMutation(mutationFn) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.inventoryRoot }),
  })
}

export const useCreateWarehouse = () => useInventoryMutation(inventoryApi.createWarehouse)
export const useSetStock = () => useInventoryMutation(inventoryApi.setStock)

/* ----------------------------- Commandes ----------------------------- */

export function useOrders(options = {}) {
  const allowed = usePermission('orders.read')
  return useQuery({
    queryKey: queryKeys.orders,
    queryFn: ({ signal }) => ordersApi.listOrders({ signal }),
    enabled: allowed,
    ...options,
  })
}

/** Chiffres du jour, recalculés par le service Commandes toutes les 30 s. */
export function useDashboardSummary() {
  const allowed = usePermission('dashboard.read')
  return useQuery({
    queryKey: queryKeys.dashboard,
    queryFn: ({ signal }) => ordersApi.getDashboardSummary({ signal }),
    enabled: allowed,
    refetchInterval: 30_000,
  })
}

/** Produits souvent achetés avec productId (rien n'est envoyé tant qu'aucun produit n'est choisi). */
export function useRecommendations(productId) {
  return useQuery({
    queryKey: queryKeys.recommendations(productId),
    queryFn: ({ signal }) => ordersApi.getRecommendations(productId, { signal }),
    enabled: Number.isInteger(productId),
  })
}

/** Jours avant rupture par produit (service Commandes, stock lu dans inventory). */
export function useStockForecast(options = {}) {
  const allowed = usePermission('forecast.read')
  return useQuery({
    queryKey: queryKeys.stockForecast,
    queryFn: ({ signal }) => ordersApi.getStockForecast({ signal }),
    enabled: allowed,
    ...options,
  })
}

function useOrdersMutation(mutationFn) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.ordersRoot }),
  })
}

export const useCreateOrder = () => useOrdersMutation(ordersApi.createOrder)
export const useUpdateOrderStatus = () => useOrdersMutation(({ orderId, status }) => ordersApi.updateOrderStatus(orderId, status))
export const useCreateCustomerProfile = () => useOrdersMutation(ordersApi.createCustomerProfile)

/* ------------------------------ Santé ------------------------------- */

export function useServiceHealth() {
  const { claims } = useSession()
  const results = useQueries({
    queries: LIVE_SERVICES.map((service) => ({
      queryKey: queryKeys.health(service.id),
      queryFn: () => checkHealth(service),
      enabled: !service.permission || can(claims, service.permission),
      // Kong limite à 100 requêtes par minute et par IP : on sonde avec parcimonie.
      refetchInterval: 30_000,
      retry: false,
    })),
  })
  return LIVE_SERVICES.map((service, index) => {
    const unchecked = Boolean(service.permission) && !can(claims, service.permission)
    return { ...service, ...results[index].data, unchecked, isPending: !unchecked && results[index].isPending }
  })
}

/* --------------------------- Vue consolidée --------------------------- */

/**
 * Joint les lignes de stock (service Stock) aux produits (service Catalogue).
 * Les entrepôts sont déduits des lignes de stock (elles portent le nom et la
 * capacité) ; la liste complète, qui inclut les entrepôts vides, n'est
 * ajoutée que si le rôle peut la lire.
 */
export function useInventoryOverview(options = {}) {
  const stock = useStock(options)
  const products = useAllProducts()
  const warehouses = useWarehouses()

  const data = useMemo(() => {
    if (!stock.data) return null
    const productById = new Map((products.data ?? []).map((product) => [product.productId, product]))
    const lines = stock.data.map((line) => {
      const product = productById.get(line.productId)
      return {
        ...line,
        product,
        productName: product?.name ?? `Produit #${line.productId}`,
        valueCents: product ? product.priceCents * line.availableQuantity : null,
      }
    })

    const siteMap = new Map()
    for (const warehouse of warehouses.data ?? []) siteMap.set(warehouse.id, { ...warehouse })
    for (const line of lines) {
      if (!siteMap.has(line.warehouseId)) siteMap.set(line.warehouseId, { id: line.warehouseId, name: line.warehouseName, capacityUnits: line.capacityUnits })
    }
    const sites = [...siteMap.values()]
      .sort((a, b) => a.id - b.id)
      .map((site) => {
        const siteLines = lines.filter((line) => line.warehouseId === site.id)
        const units = siteLines.reduce((sum, line) => sum + line.availableQuantity, 0)
        return { ...site, units, references: siteLines.length, utilization: site.capacityUnits > 0 ? units / site.capacityUnits : 0 }
      })
    return { lines, sites, productById }
  }, [stock.data, products.data, warehouses.data])

  return {
    data,
    allowed: stock.allowed,
    isPending: stock.allowed && stock.isPending,
    error: stock.error,
    catalogError: products.error,
    refetch: () => Promise.all([stock.refetch(), products.refetch(), warehouses.refetch()]),
  }
}
