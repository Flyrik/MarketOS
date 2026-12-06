import { useMemo } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import * as catalogApi from './api/catalog.js'
import * as inventoryApi from './api/inventory.js'
import { checkHealth, LIVE_SERVICES } from './api/health.js'

/** Clés de cache centralisées : une seule source pour lire et invalider. */
export const queryKeys = {
  products: (filters = {}) => ['catalog', 'products', filters],
  allProducts: ['catalog', 'products', { status: null }],
  product: (productId) => ['catalog', 'product', productId],
  catalogRoot: ['catalog'],
  warehouses: ['inventory', 'warehouses'],
  stock: ['inventory', 'stock'],
  reservation: (reservationId) => ['inventory', 'reservation', reservationId],
  inventoryRoot: ['inventory'],
  health: (serviceId) => ['health', serviceId],
}

/* ----------------------------- Catalogue ----------------------------- */

export function useProducts(filters) {
  return useQuery({
    queryKey: queryKeys.products(filters),
    queryFn: ({ signal }) => catalogApi.listProducts(filters, { signal }),
    placeholderData: (previous) => previous,
  })
}

/** Tous les produits (actifs et archivés), utilisés pour les jointures. */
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
  return useQuery({
    queryKey: queryKeys.warehouses,
    queryFn: ({ signal }) => inventoryApi.listWarehouses({ signal }),
  })
}

export function useStock() {
  return useQuery({
    queryKey: queryKeys.stock,
    queryFn: ({ signal }) => inventoryApi.listStock({}, { signal }),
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
export const useCreateReservation = () =>
  useInventoryMutation(({ payload, idempotencyKey }) => inventoryApi.createReservation(payload, idempotencyKey))
export const useConfirmReservation = () => useInventoryMutation(inventoryApi.confirmReservation)
export const useReleaseReservation = () => useInventoryMutation(inventoryApi.releaseReservation)

export function useReservations(reservationIds) {
  return useQueries({
    queries: reservationIds.map((reservationId) => ({
      queryKey: queryKeys.reservation(reservationId),
      queryFn: ({ signal }) => inventoryApi.getReservation(reservationId, { signal }),
      retry: false,
    })),
  })
}

/* ------------------------------ Santé ------------------------------- */

export function useServiceHealth() {
  const results = useQueries({
    queries: LIVE_SERVICES.map((service) => ({
      queryKey: queryKeys.health(service.id),
      queryFn: () => checkHealth(service),
      refetchInterval: 15_000,
      retry: false,
    })),
  })
  return LIVE_SERVICES.map((service, index) => ({ ...service, ...results[index].data, isPending: results[index].isPending }))
}

/* --------------------------- Vue consolidée --------------------------- */

/**
 * Joint les lignes de stock (service Stock) aux produits (service Catalogue).
 * Les deux services restent indépendants : la jointure se fait côté client,
 * jamais en lisant la base d'un autre service.
 */
export function useInventoryOverview() {
  const stock = useStock()
  const products = useAllProducts()
  const warehouses = useWarehouses()

  const data = useMemo(() => {
    if (!stock.data || !warehouses.data) return null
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
    const sites = warehouses.data.map((warehouse) => {
      const siteLines = lines.filter((line) => line.warehouseId === warehouse.id)
      const units = siteLines.reduce((sum, line) => sum + line.availableQuantity, 0)
      return {
        ...warehouse,
        units,
        references: siteLines.length,
        utilization: warehouse.capacityUnits > 0 ? units / warehouse.capacityUnits : 0,
      }
    })
    return { lines, sites, productById }
  }, [stock.data, products.data, warehouses.data])

  return {
    data,
    isPending: stock.isPending || warehouses.isPending,
    error: stock.error ?? warehouses.error,
    catalogError: products.error,
    refetch: () => Promise.all([stock.refetch(), products.refetch(), warehouses.refetch()]),
  }
}
