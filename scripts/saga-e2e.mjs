// Test de bout en bout de la Saga sur la VRAIE plateforme (Kong → orders → catalog, inventory, payment, Postgres).
// Prérequis : docker compose up -d. Lit TEST_USERS_PASSWORD dans le .env à la racine.
//
//   node scripts/saga-e2e.mjs           scénarios A, B, C (aucun conteneur arrêté)
//   node scripts/saga-e2e.mjs --panne   + scénario D : payment arrêté puis relancé
//
// Code de sortie 0 si tout passe, 1 sinon. Les tests unitaires de la Saga (sans Docker) sont dans
// services/order-service/test/saga.test.js.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const API = process.env.MARKET_API || 'http://localhost:8000'
const PAYMENT_LIMIT_CENTS = 20000 // plafond du service payment

function readEnv(name) {
  const line = readFileSync(join(ROOT, '.env'), 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${name}=`))
  if (!line) throw new Error(`${name} absent du .env`)
  return line.slice(name.length + 1)
}

async function call(method, path, token, body) {
  const response = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({}))
  return { status: response.status, data: payload.data ?? payload }
}

async function login(email) {
  const { status, data } = await call('POST', '/v1/auth/login', null, { email, password: readEnv('TEST_USERS_PASSWORD') })
  if (status !== 200 || !data.token) throw new Error(`connexion refusée pour ${email} (${status}) : la plateforme tourne-t-elle ?`)
  return data.token
}

let failures = 0
function check(label, ok, detail = '') {
  console.log(`${ok ? '  OK ' : '  ÉCHEC'} ${label}${detail ? ` (${detail})` : ''}`)
  if (!ok) failures++
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function compose(...args) {
  execFileSync('docker', ['compose', ...args], { cwd: ROOT, stdio: 'ignore' })
}

async function waitHealthy(container) {
  for (let i = 0; i < 60; i++) {
    const state = execFileSync('docker', ['inspect', '-f', '{{.State.Health.Status}}', container]).toString().trim()
    if (state === 'healthy') return
    await sleep(1000)
  }
  throw new Error(`${container} ne redevient pas healthy`)
}

const client = await login('client@marketchicken.com')
const logistics = await login('logistique@marketchicken.com')

const stockOf = async (productId) => {
  const { data } = await call('GET', `/v1/stock?productId=${productId}`, logistics)
  return data.reduce((sum, line) => sum + line.availableQuantity, 0)
}
const maxInOneWarehouse = async (productId) => {
  const { data } = await call('GET', `/v1/stock?productId=${productId}`, logistics)
  return Math.max(0, ...data.map((line) => line.availableQuantity))
}
const order = (productId, quantity) => call('POST', '/v1/orders', client, { items: [{ productId, quantity }] })
const myOrders = async () => (await call('GET', '/v1/orders', client)).data

// Produits de test : un sous le plafond de paiement, un au-dessus, avec du stock
const { data: catalog } = await call('POST', '/graphql', null, { query: '{ products { productId name priceCents status } }' })
const products = catalog.products.filter((p) => p.status === 'active')
async function pick(filter) {
  for (const product of products.filter(filter).sort((a, b) => a.priceCents - b.priceCents)) {
    if (await maxInOneWarehouse(product.productId) >= 2) return product
  }
  throw new Error('aucun produit de test avec du stock')
}
const cheap = await pick((p) => p.priceCents <= PAYMENT_LIMIT_CENTS)
const pricey = await pick((p) => p.priceCents > PAYMENT_LIMIT_CENTS)

console.log(`A. ${cheap.name} (${cheap.priceCents / 100} €) : paiement accepté`)
let before = await stockOf(cheap.productId)
let result = await order(cheap.productId, 1)
check('commande créée et payée', result.status === 201 && result.data.status === 'paid', `${result.status} ${result.data.status}`)
check('stock retiré de 1', (await stockOf(cheap.productId)) === before - 1)

console.log(`B. ${pricey.name} (${pricey.priceCents / 100} €, plafond 200 €) : paiement refusé, compensation`)
before = await stockOf(pricey.productId)
result = await order(pricey.productId, 1)
check('commande en payment_failed', result.status === 201 && result.data.status === 'payment_failed', `${result.status} ${result.data.status}`)
check('stock rendu (inchangé)', (await stockOf(pricey.productId)) === before)

console.log('C. plus que le stock : refusée avant toute réservation')
before = await stockOf(cheap.productId)
const ordersBefore = (await myOrders()).length
result = await order(cheap.productId, Math.min(100, before + 1))
check('409', result.status === 409, String(result.status))
check('aucune commande créée', (await myOrders()).length === ordersBefore)
check('stock inchangé', (await stockOf(cheap.productId)) === before)

if (process.argv.includes('--panne')) {
  console.log('D. payment arrêté : la demande ne part pas, stock rendu, commande annulée')
  compose('stop', 'payment')
  try {
    before = await stockOf(cheap.productId)
    result = await order(cheap.productId, 1)
    check('503', result.status === 503, String(result.status))
    check('stock rendu (inchangé)', (await stockOf(cheap.productId)) === before)
    const last = (await myOrders()).sort((a, b) => b.id - a.id)[0]
    check('dernière commande annulée', last?.status === 'cancelled', last?.status)
  } finally {
    compose('start', 'payment')
    await waitHealthy('market-payment')
  }
  result = await order(cheap.productId, 1)
  check('payment relancé : la commande suivante est payée', result.data.status === 'paid', result.data.status)
}

console.log(failures ? `\n${failures} vérification(s) en échec` : '\nSaga : tout est bon')
process.exit(failures ? 1 : 0)
