// Parle à PostgreSQL (schéma inventory), et rien d'autre : aucune règle métier ici.
// Chaque fonction reçoit "db" : le pool, ou le client d'une transaction ouverte par le service.

export async function ping(db) {
  await db.query('SELECT 1')
}

// ---- Entrepôts ----

export async function findWarehouses(db) {
  const result = await db.query(
    `SELECT id, name, capacity_units AS "capacityUnits"
     FROM inventory.warehouses
     ORDER BY id`,
  )
  return result.rows
}

export async function insertWarehouse(db, { name, capacityUnits }) {
  const result = await db.query(
    `INSERT INTO inventory.warehouses (name, capacity_units)
     VALUES ($1, $2)
     RETURNING id, name, capacity_units AS "capacityUnits"`,
    [name, capacityUnits],
  )
  return result.rows[0]
}

// ---- Stock ----

export async function findStock(db, { productId, warehouseId }) {
  const result = await db.query(
    `SELECT stock.product_id AS "productId",
            stock.warehouse_id AS "warehouseId",
            warehouse.name AS "warehouseName",
            stock.quantity AS "availableQuantity",
            warehouse.capacity_units AS "capacityUnits"
     FROM inventory.stock AS stock
     JOIN inventory.warehouses AS warehouse ON warehouse.id = stock.warehouse_id
     WHERE ($1::integer IS NULL OR stock.product_id = $1)
       AND ($2::integer IS NULL OR stock.warehouse_id = $2)
     ORDER BY stock.warehouse_id, stock.product_id`,
    [productId ?? null, warehouseId ?? null],
  )
  return result.rows
}

// Alertes de stock bas écrites par Spark Streaming, les plus récentes d'abord
export async function findRecentAlerts(db, limit) {
  const result = await db.query(
    `SELECT alert.event_id AS "eventId",
            alert.level,
            alert.product_id AS "productId",
            alert.warehouse_id AS "warehouseId",
            warehouse.name AS "warehouseName",
            alert.quantity_before AS "quantityBefore",
            alert.quantity_after AS "quantityAfter",
            alert.threshold,
            alert.event_time AS "eventTime",
            alert.detected_at AS "detectedAt"
     FROM inventory.stock_alerts AS alert
     LEFT JOIN inventory.warehouses AS warehouse ON warehouse.id = alert.warehouse_id
     ORDER BY alert.event_time DESC
     LIMIT $1`,
    [limit],
  )
  return result.rows
}

export async function upsertStock(db, { productId, warehouseId, quantity }) {
  const result = await db.query(
    `INSERT INTO inventory.stock (product_id, warehouse_id, quantity)
     VALUES ($1, $2, $3)
     ON CONFLICT (product_id, warehouse_id)
     DO UPDATE SET quantity = EXCLUDED.quantity
     RETURNING product_id AS "productId",
               warehouse_id AS "warehouseId",
               quantity AS "availableQuantity"`,
    [productId, warehouseId, quantity],
  )
  return result.rows[0]
}

// Retire la quantité seulement s'il en reste assez. Renvoie false sinon.
export async function decrementStock(db, { productId, warehouseId, quantity }) {
  const result = await db.query(
    `UPDATE inventory.stock
     SET quantity = quantity - $1
     WHERE product_id = $2
       AND warehouse_id = $3
       AND quantity >= $1
     RETURNING product_id`,
    [quantity, productId, warehouseId],
  )
  return result.rowCount > 0
}

export async function incrementStock(db, { productId, warehouseId, quantity }) {
  await db.query(
    `UPDATE inventory.stock
     SET quantity = quantity + $1
     WHERE product_id = $2 AND warehouse_id = $3`,
    [quantity, productId, warehouseId],
  )
}

// ---- Réservations ----

// Renvoie false si cette Idempotency-Key existe déjà (rien n'est inséré)
export async function insertReservation(db, { id, idempotencyKey, requestHash, orderId }) {
  const result = await db.query(
    `INSERT INTO inventory.reservations
       (id, idempotency_key, request_hash, order_id, status)
     VALUES ($1, $2, $3, $4, 'reserved')
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [id, idempotencyKey, requestHash, orderId],
  )
  return result.rowCount > 0
}

// Verrouille (FOR UPDATE) la réservation déjà créée avec cette clé
export async function lockReservationByKey(db, idempotencyKey) {
  const result = await db.query(
    `SELECT id, request_hash AS "requestHash"
     FROM inventory.reservations
     WHERE idempotency_key = $1
     FOR UPDATE`,
    [idempotencyKey],
  )
  return result.rows[0]
}

// Verrouille la réservation et renvoie son statut, ou null si elle n'existe pas
export async function lockReservationStatus(db, reservationId) {
  const result = await db.query(
    `SELECT status
     FROM inventory.reservations
     WHERE id = $1
     FOR UPDATE`,
    [reservationId],
  )
  return result.rows[0]?.status ?? null
}

export async function updateReservationStatus(db, reservationId, status) {
  await db.query(
    `UPDATE inventory.reservations
     SET status = $2, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [reservationId, status],
  )
}

export async function insertReservationItem(db, reservationId, { productId, warehouseId, quantity }) {
  await db.query(
    `INSERT INTO inventory.reservation_items
       (reservation_id, product_id, warehouse_id, quantity)
     VALUES ($1, $2, $3, $4)`,
    [reservationId, productId, warehouseId, quantity],
  )
}

export async function findReservationItems(db, reservationId) {
  const result = await db.query(
    `SELECT product_id AS "productId", warehouse_id AS "warehouseId", quantity
     FROM inventory.reservation_items
     WHERE reservation_id = $1
     ORDER BY warehouse_id, product_id`,
    [reservationId],
  )
  return result.rows
}

// La réservation avec ses lignes, ou null
export async function findReservation(db, reservationId) {
  const result = await db.query(
    `SELECT id, idempotency_key, order_id, status, created_at, updated_at
     FROM inventory.reservations
     WHERE id = $1`,
    [reservationId],
  )
  if (result.rowCount === 0) return null
  const reservation = result.rows[0]
  return {
    reservationId: reservation.id,
    idempotencyKey: reservation.idempotency_key,
    orderId: reservation.order_id,
    status: reservation.status,
    createdAt: reservation.created_at,
    updatedAt: reservation.updated_at,
    items: await findReservationItems(db, reservationId),
  }
}
