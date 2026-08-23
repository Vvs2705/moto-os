import { describe, expect, it } from "vitest";
import { calculateStockAvailability } from "./stock";

describe("stock availability", () => {
  it("calculates physical, reserved and available quantities from movements and reservations", () => {
    const result = calculateStockAvailability({
      products: [
        { id: "oil", name: "Oleo 10W30", minStock: 5 },
        { id: "filter", name: "Filtro de oleo", minStock: 2 },
      ],
      movements: [
        { productId: "oil", quantity: 20 },
        { productId: "oil", quantity: -3 },
        { productId: "filter", quantity: 4 },
      ],
      reservations: [
        { productId: "oil", quantity: 2, active: true },
        { productId: "oil", quantity: 5, active: false },
        { productId: "filter", quantity: 1, active: true },
      ],
    });

    expect(result).toEqual([
      { id: "oil", name: "Oleo 10W30", minStock: 5, stock: 17, reserved: 2, available: 15 },
      { id: "filter", name: "Filtro de oleo", minStock: 2, stock: 4, reserved: 1, available: 3 },
    ]);
  });
});
