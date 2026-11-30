export type InventoryProduct = { stock: number; stockMode: string };
export type InventoryVariant = { stock: number; independentStock: boolean; sizeMl: number | null };

export function usesVariantStock(product: InventoryProduct, variant: InventoryVariant) {
  return variant.independentStock || product.stockMode === 'VARIANT';
}

export function stockUnits(product: InventoryProduct, variant?: InventoryVariant) {
  return variant && !usesVariantStock(product, variant) && product.stockMode === 'ML'
    ? Math.ceil(variant.sizeMl ?? 1)
    : 1;
}

export function availableStock(product: InventoryProduct, variant?: InventoryVariant) {
  return variant && usesVariantStock(product, variant)
    ? variant.stock
    : Math.floor(product.stock / stockUnits(product, variant));
}

export function readImages(images: string): string[] {
  try {
    const parsed: unknown = JSON.parse(images);
    return Array.isArray(parsed) ? parsed.filter((image): image is string => typeof image === 'string' && !!image.trim()) : [];
  } catch {
    return [];
  }
}
