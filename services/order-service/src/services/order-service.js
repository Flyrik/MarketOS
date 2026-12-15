const repo = require('../repositories/order-repository')
const catalog = require('../clients/catalog-client')
const inventory = require('../clients/inventory-client')
const payment = require('../clients/payment-client')
const metrics = require('../metrics')

// Erreur « c'est la faute de la requête » : le controller la transforme en 400
function invalid(message) {
    const err = new Error(message)
    err.code = 'INVALID_ORDER'
    return err
}

// Pas assez de stock : le controller répond 409
function outOfStock(message) {
    const err = new Error(message)
    err.code = 'OUT_OF_STOCK'
    return err
}

// Une ligne JSON par étape de la Saga : on suit une commande dans les logs (docker compose logs orders),
// et un compteur par étape pour Grafana (GET /metrics)
function logSaga(orderId, step, detail = {}) {
    console.log(JSON.stringify({ time: new Date().toISOString(), saga: 'order', orderId, step, ...detail }))
    metrics.sagaStep(step)
}

// Compensation : rendre le stock réservé. Un échec est journalisé (stock bloqué, à rendre à la main) sans casser la réponse.
async function compensate(orderId, reservationId) {
    metrics.compensation()
    await inventory.release(reservationId)
        .catch((err) => logSaga(orderId, 'release_failed', { error: err.message }))
}

async function getAll() {
    return repo.getAllOrders()

}

async function getByUserId(userId) {
    return repo.getOrdersByUserId(userId)
}

async function getById(id) {
    return repo.getOrderById(id)
}

// user_id vient TOUJOURS du jeton (signé), jamais du body. Nom et email de contact : saisis par le client
// (l'email n'est pas dans le jeton : le Word interdit les données perso dans un JWT)
async function createProfile(user, name, email) {
    return repo.createCustomer(name, email, user.sub)
}

async function getCustomerByUserId(userId) {
    return repo.getCustomerByUserId(userId)
}

async function create(customerId, status, totalCents) {
    return repo.createOrder(customerId, status, totalCents)
}

// Commande avec des produits. items : [{ productId, quantity }] envoyés par le client.
// Le PRIX ne vient jamais du client : il est lu dans le catalogue, et le total est calculé ici.
// Puis la Saga : réserver le stock → payer → confirmer, ou rendre le stock si le paiement est refusé.
// Le statut final est décidé par la Saga (paid, payment_failed ou cancelled), jamais par l'appelant.
async function createWithItems(customerId, items) {
    if (!Array.isArray(items) || items.length === 0) throw invalid('La commande doit contenir au moins un produit')

    // Un même produit envoyé 2 fois → une seule ligne (quantités additionnées)
    const quantities = new Map()
    for (const item of items) {
        const productId = item?.productId
        const quantity = item?.quantity
        if (!Number.isInteger(productId) || productId < 1) throw invalid('productId invalide')
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw invalid('quantité invalide (entre 1 et 100)')
        quantities.set(productId, (quantities.get(productId) || 0) + quantity)
    }

    // Demande tous les produits au catalogue en même temps (pas un par un)
    const ids = [...quantities.keys()]
    const products = await Promise.all(ids.map((id) => catalog.getProduct(id)))

    const lines = ids.map((productId, i) => {
        const product = products[i]
        if (!product) throw invalid(`Produit ${productId} inconnu`)
        if (product.status !== 'active') throw invalid(`Produit ${productId} n'est plus en vente`)
        return { productId, quantity: quantities.get(productId), unitPriceCents: product.priceCents }
    })
    const totalCents = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0)

    // Saga 1. Un entrepôt par ligne, AVANT de créer la commande : inutile d'enregistrer une commande impossible
    const warehouseIds = await Promise.all(lines.map((line) => inventory.findWarehouse(line.productId, line.quantity)))
    const toReserve = lines.map((line, i) => {
        if (!warehouseIds[i]) throw outOfStock(`Stock insuffisant pour le produit ${line.productId}`)
        return { productId: line.productId, warehouseId: warehouseIds[i], quantity: line.quantity }
    })

    // Saga 2. La commande et ses lignes (une transaction), en pending tant que rien n'est payé
    const order = await repo.createOrderWithItems(customerId, 'pending', totalCents, lines)
    const setStatus = async (status) => {
        logSaga(order.id, status)
        return { ...(await repo.updateOrderStatus(order.id, status)), items: order.items }
    }
    logSaga(order.id, 'created', { totalCents })

    // Saga 3. Réserver le stock (toutes les lignes ou aucune)
    let reservation
    try {
        reservation = await inventory.reserve(order.id, toReserve)
    } catch (err) {
        // shortcut: si inventory a réservé mais que toutes les réponses se sont perdues (même après les retries), ce stock reste bloqué ; rare, à rendre à la main
        await setStatus('cancelled')
        throw err
    }
    if (!reservation) {
        // Quelqu'un a pris le stock entre l'étape 1 et maintenant
        await setStatus('cancelled')
        throw outOfStock('Stock insuffisant, la commande est annulée')
    }
    logSaga(order.id, 'reserved', { reservationId: reservation.reservationId })

    // Saga 4. Payer
    let paid
    try {
        paid = await payment.pay(order.id, totalCents)
    } catch (err) {
        if (err.notSent) {
            // payment n'a JAMAIS reçu la demande (circuit ouvert, connexion refusée) : le client n'a pas payé,
            // on peut rendre le stock et annuler sans risque (compensation)
            await compensate(order.id, reservation.reservationId)
            await setStatus('cancelled')
            throw err
        }
        // Délai dépassé ou 5xx, même après les retries : le client a peut-être été débité, on ne rend PAS le stock.
        // shortcut: la commande reste pending avec son stock réservé, à vérifier à la main (GET payment) ; plus tard : un job de réconciliation
        logSaga(order.id, 'payment_unknown', { error: err.message })
        throw err
    }

    if (paid) {
        // Le stock est déjà retiré : confirm ne fait que marquer la réservation comme définitive
        await inventory.confirm(reservation.reservationId)
            .catch((err) => logSaga(order.id, 'confirm_failed', { error: err.message }))
        return setStatus('paid')
    }

    // Compensation : paiement refusé → on rend le stock
    await compensate(order.id, reservation.reservationId)
    return setStatus('payment_failed')
}

async function updateStatus(id, status ) {
    return repo.updateOrderStatus(id, status)
}
async function getByIdForUser(id, userId) {
    return repo.getOrderByIdForUser(id, userId)
}

// Vue d'ensemble : la « journée » est celle de Paris, pas celle du serveur (UTC)
const TIME_ZONE = 'Europe/Paris'

// Met en forme les chiffres du jour : 24 heures (0 si aucune commande), panier moyen sur les commandes payées
function buildSummary(totals, hours) {
    const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: 0 }))
    for (const row of hours) byHour[row.hour].orders = row.orders
    return {
        ordersCount: totals.orders,
        paidCount: totals.paid,
        paymentFailures: totals.payment_failures,
        revenueCents: totals.revenue_cents,
        averageBasketCents: totals.paid ? Math.round(totals.revenue_cents / totals.paid) : 0,
        byHour,
    }
}

async function getDashboardSummary() {
    const { totals, hours } = await repo.getDaySummary(TIME_ZONE)
    return buildSummary(totals, hours)
}

// Recommandations : d'abord « souvent achetés ensemble », complétées par la même catégorie
// (démarrage à froid : un produit jamais commandé avec un autre a quand même des suggestions)
function mergeRecommendations(productId, together, sameCategory, limit) {
    const recos = together.map((row) => ({ productId: row.productId, reason: 'bought_together', timesTogether: row.timesTogether }))
    for (const product of sameCategory) {
        if (recos.length >= limit) break
        if (product.productId === productId || recos.some((r) => r.productId === product.productId)) continue
        recos.push({ productId: product.productId, reason: 'same_category' })
    }
    return recos.slice(0, limit)
}

// Classe les produits de la catégorie : les plus vendus d'abord, puis par numéro (jamais au hasard)
function sortByBestSellers(products, sales) {
    const orders = new Map(sales.map((row) => [row.productId, row.orders]))
    return [...products].sort((a, b) =>
        (orders.get(b.productId) ?? 0) - (orders.get(a.productId) ?? 0) || a.productId - b.productId)
}

async function getRecommendations(productId, limit = 3) {
    const together = await repo.getBoughtTogether(productId, limit)
    let sameCategory = []
    if (together.length < limit) {
        try {
            const product = await catalog.getProduct(productId)
            if (product) {
                const products = await catalog.getProductsByCategory(product.category)
                const sales = await repo.getSalesCount(products.map((p) => p.productId))
                sameCategory = sortByBestSellers(products, sales)
            }
        } catch {
            // catalogue indisponible : on renvoie quand même l'historique (un bonus ne doit rien bloquer)
        }
    }
    return mergeRecommendations(productId, together, sameCategory, limit)
}

// ── Prévision des ruptures de stock (bonus) ─────────────────────────────────
// Rythme de vente = unités vendues / jours, sur 28 jours et sur 7 jours ; on garde le plus rapide des deux
// (une accélération récente avance la rupture : mieux vaut prévenir trop tôt que trop tard).
// Jours avant rupture = stock disponible (tous entrepôts) / rythme.
const FORECAST = { longDays: 28, shortDays: 7, coverDays: 30, criticalDays: 7, warningDays: 14 }

// Un site ouvert depuis moins longtemps que la fenêtre divise par son vrai historique (au moins 1 jour)
function dailyRate(units, windowDays, historyDays) {
    return units / Math.max(1, Math.min(windowDays, historyDays))
}

function forecastLevel(available, daysLeft) {
    if (available === 0) return 'out_of_stock'
    if (daysLeft === null) return 'no_sales'
    if (daysLeft < FORECAST.criticalDays) return 'critical'
    if (daysLeft < FORECAST.warningDays) return 'warning'
    return 'ok'
}

// stock : lignes d'inventory (une par produit et entrepôt). sales : [{ productId, unitsLong, unitsShort }].
// Fonction pure (testée sans base ni réseau).
function buildStockForecast(stock, sales, historyDays, now = new Date()) {
    const available = new Map()
    for (const row of stock) available.set(row.productId, (available.get(row.productId) ?? 0) + row.availableQuantity)
    const sold = new Map(sales.map((row) => [row.productId, row]))
    for (const productId of sold.keys()) if (!available.has(productId)) available.set(productId, 0)

    const items = [...available].map(([productId, quantity]) => {
        const s = sold.get(productId) ?? { unitsLong: 0, unitsShort: 0 }
        const rate = Math.max(
            dailyRate(s.unitsLong, FORECAST.longDays, historyDays),
            dailyRate(s.unitsShort, FORECAST.shortDays, historyDays))
        const daysLeft = quantity === 0 ? 0 : rate > 0 ? Math.floor((quantity / rate) * 10) / 10 : null
        const stockoutDate = daysLeft === null ? null
            : new Date(now.getTime() + daysLeft * 86_400_000).toISOString().slice(0, 10)
        return {
            productId,
            available: quantity,
            unitsSold: s.unitsLong,
            dailyRate: Math.round(rate * 100) / 100,
            daysLeft,
            stockoutDate,
            // De quoi tenir coverDays jours au rythme actuel
            suggestedReorder: Math.max(0, Math.ceil(rate * FORECAST.coverDays) - quantity),
            level: forecastLevel(quantity, daysLeft),
        }
    })
    // Les ruptures les plus proches d'abord, les produits sans vente à la fin
    items.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || a.productId - b.productId)
    return {
        generatedAt: now.toISOString(),
        historyDays: Math.round(historyDays * 10) / 10,
        windowDays: FORECAST.longDays,
        recentWindowDays: FORECAST.shortDays,
        coverDays: FORECAST.coverDays,
        items,
    }
}

async function getStockForecast() {
    const [stock, sales, historyDays] = await Promise.all([
        inventory.getAllStock(),
        repo.getUnitsSold(FORECAST.longDays, FORECAST.shortDays),
        repo.getSalesHistoryDays(),
    ])
    return buildStockForecast(stock, sales, historyDays)
}

module.exports = { FORECAST, buildStockForecast, getStockForecast, sortByBestSellers, mergeRecommendations, getRecommendations, buildSummary, getDashboardSummary, getAll, getById, getByUserId, create, createWithItems, updateStatus , getByIdForUser, createProfile, getCustomerByUserId }