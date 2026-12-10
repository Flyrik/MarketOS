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




module.exports = { getAllOrders, getOrderById, getOrdersByUserId, getOrderByIdForUser, createOrder, createOrderWithItems, updateOrderStatus, createCustomer, getCustomerByUserId}
