const pool = require('../config/db')

async function getAllOrders() {
  const result = await pool.query('SELECT * FROM orders.orders')
  return result.rows
}

async function getOrderById(id) {
    const result = await pool.query('SELECT * FROM orders.orders WHERE id = $1', [id])
    return result.rows[0]
}

async function getOrdersByUserId(userId) {
  // userId = le "sub" du jeton. Il est dans orders.customers, pas dans orders.orders → JOIN
  const result = await pool.query(
    `SELECT o.*
     FROM orders.orders o
     JOIN orders.customers c ON o.customer_id = c.id
     WHERE c.user_id = $1`,
    [userId]
  )
  return result.rows
}

//Fiche client
async function createCustomer(name, email, userId) {
  const result = await pool.query(
    'INSERT INTO orders.customers (name, email, user_id) VALUES ($1, $2, $3) RETURNING *',
    [name, email, userId]
  )
  return result.rows[0]
}

//Pour retrouver la fiche du client quand il commande
async function getCustomerByUserId(userId) {
    const result = await pool.query('SELECT * FROM orders.customers WHERE user_id = $1', [userId])
    return result.rows[0]
}

async function getOrderByIdForUser(id, userId) {
  // La commande n° id, seulement si son client est relié au compte userId (le "sub" du jeton)
  const result = await pool.query(
    `SELECT o.*
     FROM orders.orders o
     JOIN orders.customers c ON o.customer_id = c.id
     WHERE o.id = $1 AND c.user_id = $2`,
    [id, userId]
  )
  return result.rows[0]
}
async function createOrder(customerId, status, totalCents) {
  const result = await pool.query(
    'INSERT INTO orders.orders (customer_id, status, total_cents) VALUES ($1, $2, $3) RETURNING *',
    [customerId, status, totalCents]
  )
  return result.rows[0]
}

// Crée la commande ET ses lignes dans UNE transaction : tout ou rien (exigence du Word).
// items : [{ productId, quantity, unitPriceCents }] (prix déjà lus dans le catalogue par le service)
async function createOrderWithItems(customerId, status, totalCents, items) {
  const client = await pool.connect() // une seule connexion pour toutes les requêtes de la transaction
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      'INSERT INTO orders.orders (customer_id, status, total_cents) VALUES ($1, $2, $3) RETURNING *',
      [customerId, status, totalCents]
    )
    const order = rows[0]

    order.items = []
    for (const item of items) {
      const line = await client.query(
        // order_created_at : la clé étrangère pointe sur (id, created_at) car orders est partitionnée par date.
        // Relu par Postgres : une Date JS perd les microsecondes et ne correspondrait plus.
        `INSERT INTO orders.order_items (order_id, order_created_at, product_id, quantity, unit_price_cents)
         VALUES ($1, (SELECT created_at FROM orders.orders WHERE id = $1), $2, $3, $4)
         RETURNING product_id, quantity, unit_price_cents`,
        [order.id, item.productId, item.quantity, item.unitPriceCents]
      )
      order.items.push(line.rows[0])
    }

    await client.query('COMMIT')
    return order
  } catch (err) {
    await client.query('ROLLBACK') // une ligne échoue → la commande n'est pas créée non plus
    throw err
  } finally {
    client.release()
  }
}

async function updateOrderStatus(id, status) {
  const result = await pool.query(
    'UPDATE orders.orders SET status = $1 WHERE id = $2 RETURNING *',
    [status, id]
  )
  return result.rows[0]
}




// Vue d'ensemble : chiffres des commandes d'aujourd'hui (journée à l'heure de Paris).
// Le filtre sur created_at ne lit que la partition du mois en cours (08-orders-partition.sql).
const TODAY = `created_at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1`
const PAID = `status IN ('paid', 'preparing', 'shipped', 'delivered')` // encaissées = chiffre d'affaires

async function getDaySummary(timeZone) {
  const totals = await pool.query(
    `SELECT count(*)::int AS orders,
            count(*) FILTER (WHERE ${PAID})::int AS paid,
            count(*) FILTER (WHERE status = 'payment_failed')::int AS payment_failures,
            coalesce(sum(total_cents) FILTER (WHERE ${PAID}), 0)::int AS revenue_cents
     FROM orders.orders WHERE ${TODAY}`,
    [timeZone]
  )
  const hours = await pool.query(
    `SELECT extract(hour FROM created_at AT TIME ZONE $1)::int AS hour, count(*)::int AS orders
     FROM orders.orders WHERE ${TODAY} GROUP BY 1`,
    [timeZone]
  )
  return { totals: totals.rows[0], hours: hours.rows }
}

// Recommandation : produits présents dans les MÊMES commandes que productId, les plus fréquents d'abord
async function getBoughtTogether(productId, limit) {
  const result = await pool.query(
    `SELECT other.product_id AS "productId", count(DISTINCT other.order_id)::int AS "timesTogether"
     FROM orders.order_items mine
     JOIN orders.order_items other ON other.order_id = mine.order_id AND other.product_id <> mine.product_id
     WHERE mine.product_id = $1
     GROUP BY other.product_id
     ORDER BY 2 DESC, 1
     LIMIT $2`,
    [productId, limit]
  )
  return result.rows
}

// Meilleures ventes parmi une liste de produits : nombre de commandes qui contiennent chacun
// (les produits jamais commandés n'apparaissent pas : le service les met à 0)
async function getSalesCount(productIds) {
  const result = await pool.query(
    `SELECT product_id AS "productId", count(DISTINCT order_id)::int AS "orders"
     FROM orders.order_items
     WHERE product_id = ANY($1)
     GROUP BY product_id`,
    [productIds]
  )
  return result.rows
}

// Prévision des ruptures : unités vendues (commandes encaissées) par produit sur les `longDays` derniers jours,
// et sur les `shortDays` derniers. Le filtre sur created_at ne lit que les partitions de ces mois-là.
async function getUnitsSold(longDays, shortDays) {
  const result = await pool.query(
    `SELECT item.product_id AS "productId",
            sum(item.quantity)::int AS "unitsLong",
            coalesce(sum(item.quantity) FILTER (WHERE o.created_at >= now() - make_interval(days => $2)), 0)::int AS "unitsShort"
     FROM orders.order_items item
     JOIN orders.orders o ON o.id = item.order_id
     WHERE o.${PAID} AND o.created_at >= now() - make_interval(days => $1)
     GROUP BY item.product_id`,
    [longDays, shortDays]
  )
  return result.rows
}

// Depuis combien de jours le site encaisse des commandes (0 si aucune) : un site ouvert depuis 3 jours
// ne doit pas diviser ses ventes par 28
async function getSalesHistoryDays() {
  const result = await pool.query(
    `SELECT coalesce(extract(epoch FROM now() - min(created_at)) / 86400, 0)::float AS days
     FROM orders.orders WHERE ${PAID}`
  )
  return result.rows[0].days
}

module.exports = { getUnitsSold, getSalesHistoryDays, getSalesCount, getBoughtTogether, getDaySummary, getAllOrders, getOrderById, getOrdersByUserId, getOrderByIdForUser, createOrder, createOrderWithItems, updateOrderStatus, createCustomer, getCustomerByUserId}
