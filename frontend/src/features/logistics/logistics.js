/** Même seuil que le Data Lake (FILL_RATE_ALERT_PCT dans data-engineering/spark/batch/lake/transforms.py). */
export const FILL_ALERT = 0.9

/** Niveaux de la prévision des ruptures (GET /v1/forecast/stockouts). */
export const FORECAST_LEVELS = {
  out_of_stock: { label: 'Rupture', tone: 'danger' },
  critical: { label: 'Moins de 7 j', tone: 'danger' },
  warning: { label: 'Moins de 14 j', tone: 'warning' },
  ok: { label: 'Couvert', tone: 'success' },
  no_sales: { label: 'Sans vente', tone: 'neutral' },
}

/** Une commande payée avance d'une étape à la fois jusqu'à la livraison. */
export const SHIPPING_STEPS = [
  { status: 'paid', title: 'À préparer', next: 'preparing', action: 'Préparer' },
  { status: 'preparing', title: 'En préparation', next: 'shipped', action: 'Expédier' },
  { status: 'shipped', title: 'Expédiées', next: 'delivered', action: 'Marquer livrée' },
]
