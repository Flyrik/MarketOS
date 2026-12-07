/** Seuils métier de disponibilité, en unités par ligne produit × entrepôt. */
export const STOCK_THRESHOLDS = {
  critical: 20,
  low: 50,
}

const LEVELS = {
  out: { id: 'out', label: 'Rupture', tone: 'danger', rank: 0 },
  critical: { id: 'critical', label: 'Critique', tone: 'danger', rank: 1 },
  low: { id: 'low', label: 'Bas', tone: 'warning', rank: 2 },
  ok: { id: 'ok', label: 'Disponible', tone: 'success', rank: 3 },
}

export function getStockLevel(quantity) {
  if (quantity <= 0) return LEVELS.out
  if (quantity < STOCK_THRESHOLDS.critical) return LEVELS.critical
  if (quantity < STOCK_THRESHOLDS.low) return LEVELS.low
  return LEVELS.ok
}

export const isAlert = (quantity) => getStockLevel(quantity).rank < LEVELS.ok.rank

/** Seuils d'occupation d'un entrepôt (stock / capacité). */
export function getUtilizationTone(ratio) {
  if (ratio >= 0.9) return 'danger'
  if (ratio >= 0.75) return 'warning'
  return 'brand'
}
