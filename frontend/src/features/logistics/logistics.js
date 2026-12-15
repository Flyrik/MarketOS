/** Même seuil que le Data Lake (FILL_RATE_ALERT_PCT dans data-engineering/spark/batch/lake/transforms.py). */
export const FILL_ALERT = 0.9

/** Une commande payée avance d'une étape à la fois jusqu'à la livraison. */
export const SHIPPING_STEPS = [
  { status: 'paid', title: 'À préparer', next: 'preparing', action: 'Préparer' },
  { status: 'preparing', title: 'En préparation', next: 'shipped', action: 'Expédier' },
  { status: 'shipped', title: 'Expédiées', next: 'delivered', action: 'Marquer livrée' },
]
