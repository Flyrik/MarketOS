// La logique métier du stock : réservations atomiques, idempotence, rendu du stock (Saga).
// Les entrées sont déjà validées par le controller.
import { createHash, randomUUID } from 'node:crypto'
import { HttpError } from '../exceptions/http-error.js'
import * as repo from '../repositories/inventory-repository.js'

// Exécute "work" dans une transaction : tout est validé (COMMIT) ou tout est annulé (ROLLBACK)
async function inTransaction(pool, work) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export function createInventoryService(pool) {
  function health() {
    return repo.ping(pool)
  }

  function getWarehouses() {
    return repo.findWarehouses(pool)
  }

  async function createWarehouse(warehouse) {
    try {
      return await repo.insertWarehouse(pool, warehouse)
    } catch (error) {
      // 23505 = violation de UNIQUE sur le nom
      if (error.code === '23505') {
        throw new HttpError(409, 'WAREHOUSE_EXISTS', 'Un entrepôt porte déjà ce nom.')
      }
      throw error
    }
  }

  function getStock(filters) {
    return repo.findStock(pool, filters)
  }

  function setStock(stock) {
    return repo.upsertStock(pool, stock)
  }

  // Réserve toutes les lignes, ou aucune. Une même Idempotency-Key rejouée renvoie
  // la réservation déjà faite au lieu de retirer le stock une deuxième fois.
  function reserve({ orderId, items, idempotencyKey }) {
    const requestHash = createHash('sha256').update(JSON.stringify({ orderId, items })).digest('hex')

    return inTransaction(pool, async (client) => {
      const reservationId = randomUUID()
      const inserted = await repo.insertReservation(client, {
        id: reservationId,
        idempotencyKey,
        requestHash,
        orderId,
      })

      if (!inserted) {
        // Clé déjà vue : même demande → on renvoie l'ancienne réservation, autre demande → 409
        const existing = await repo.lockReservationByKey(client, idempotencyKey)
        if (existing.requestHash !== requestHash) {
          throw new HttpError(
            409,
            'IDEMPOTENCY_KEY_REUSED',
            'Cette clé Idempotency-Key a déjà été utilisée avec une autre demande.',
          )
        }
        return { reservation: await repo.findReservation(client, existing.id), replayed: true }
      }

      for (const item of items) {
        if (!(await repo.decrementStock(client, item))) {
          // Lève une erreur → ROLLBACK : les lignes déjà réservées sont annulées aussi
          throw new HttpError(
            409,
            'INSUFFICIENT_STOCK',
            `Stock absent ou insuffisant pour le produit ${item.productId} dans l’entrepôt ${item.warehouseId}.`,
          )
        }
        await repo.insertReservationItem(client, reservationId, item)
      }

      return { reservation: await repo.findReservation(client, reservationId), replayed: false }
    })
  }

  function getReservation(reservationId) {
    return repo.findReservation(pool, reservationId)
  }

  // reserved → confirmed (paiement réussi) ou reserved → released (Saga : on rend le stock).
  // Refaire la même transition renvoie la réservation telle quelle (idempotent).
  function transitionReservation(reservationId, targetStatus) {
    return inTransaction(pool, async (client) => {
      const currentStatus = await repo.lockReservationStatus(client, reservationId)
      if (currentStatus === null) return null

      if (currentStatus !== targetStatus) {
        if (currentStatus !== 'reserved') {
          throw new HttpError(
            409,
            'RESERVATION_ALREADY_FINAL',
            `La réservation est déjà ${currentStatus} et ne peut pas être ${targetStatus}.`,
          )
        }
        if (targetStatus === 'released') {
          for (const item of await repo.findReservationItems(client, reservationId)) {
            await repo.incrementStock(client, item)
          }
        }
        await repo.updateReservationStatus(client, reservationId, targetStatus)
      }

      return repo.findReservation(client, reservationId)
    })
  }

  // shortcut: les 20 dernières alertes seulement, sans filtre ni pagination ; à ajouter si l'écran en a besoin
  function getStockAlerts() {
    return repo.findRecentAlerts(pool, 20)
  }

  return {
    health,
    getWarehouses,
    createWarehouse,
    getStock,
    getStockAlerts,
    setStock,
    reserve,
    getReservation,
    transitionReservation,
  }
}
