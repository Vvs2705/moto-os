export type StockProduct = {
  id: string;
  name: string;
  minStock: number;
};

export type StockMovement = {
  productId: string;
  quantity: number;
};

export type StockReservation = {
  productId: string;
  quantity: number;
  active: boolean;
};

export type StockAvailabilityInput = {
  products: StockProduct[];
  movements: StockMovement[];
  reservations: StockReservation[];
};

export type StockAvailabilityResult = StockProduct & {
  stock: number;
  reserved: number;
  available: number;
};

export function calculateStockAvailability(input: StockAvailabilityInput): StockAvailabilityResult[] {
  const movementTotals = sumByProduct(input.movements);
  const reservationTotals = sumByProduct(input.reservations.filter((reservation) => reservation.active));

  return input.products.map((product) => {
    const stock = movementTotals.get(product.id) ?? 0;
    const reserved = reservationTotals.get(product.id) ?? 0;

    return {
      ...product,
      stock,
      reserved,
      available: stock - reserved,
    };
  });
}

function sumByProduct(rows: Array<{ productId: string; quantity: number }>) {
  const totals = new Map<string, number>();

  for (const row of rows) {
    totals.set(row.productId, (totals.get(row.productId) ?? 0) + row.quantity);
  }

  return totals;
}
