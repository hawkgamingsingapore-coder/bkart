import { Product, ProductWithSaleState } from "../types";

export const DEFAULT_WEEKLY_SALE_DAYS = 7;

/**
 * Evaluates whether a product's weekly sale is currently active.
 * Once saleEndsAt passes, effectivePrice automatically reverts to product.price.
 */
export function computeProductSaleState(
  product: Product,
  nowMs: number = Date.now()
): ProductWithSaleState {
  const saleEndMs = product.saleEndsAt ? new Date(product.saleEndsAt).getTime() : 0;
  const isSaleActive =
    Boolean(product.isOnSale) &&
    product.saleDiscountPercent > 0 &&
    saleEndMs > nowMs;

  const effectivePrice = isSaleActive
    ? Math.max(1, Math.round(product.price * (1 - product.saleDiscountPercent / 100)))
    : product.price;

  const totalDiscountPercent =
    product.mrp > effectivePrice
      ? Math.round(((product.mrp - effectivePrice) / product.mrp) * 100)
      : 0;

  return {
    ...product,
    isSaleActive,
    effectivePrice,
    totalDiscountPercent,
    remainingMs: isSaleActive ? Math.max(0, saleEndMs - nowMs) : 0,
  };
}

/**
 * Checks if a product marked as on sale has crossed its saleEndsAt deadline.
 */
export function isSaleExpired(product: Product, nowMs: number = Date.now()): boolean {
  if (!product.isOnSale || !product.saleEndsAt) {
    return false;
  }
  return new Date(product.saleEndsAt).getTime() <= nowMs;
}
