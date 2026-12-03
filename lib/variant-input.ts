import { encodeVariantColor, readVariantColor } from './variant-options';

export function variantInput(input: Record<string, unknown>, stockMode: string) {
  const name = String(input.name ?? '').trim();
  const price = input.price == null || input.price === '' ? null : Number(input.price);
  const salePrice = input.salePrice == null || input.salePrice === '' ? null : Number(input.salePrice);
  const independentStock = input.stock !== '' && input.stock != null && input.independentStock !== false;
  const stock = Number(input.stock || 0);
  const sizeMl = input.sizeMl == null || input.sizeMl === '' ? null : Number(input.sizeMl);
  if (!name || (price !== null && (!Number.isFinite(price) || price < 0 || price > 1e9))) {
    throw new Error('Every variant needs a name and a valid regular price.');
  }
  if (salePrice !== null && (!Number.isFinite(salePrice) || salePrice < 0 || salePrice > (price ?? 1e9))) {
    throw new Error('Variant sale price must be between zero and its regular price.');
  }
  if (!Number.isInteger(stock) || stock < 0 || stock > 2147483647) {
    throw new Error('Variant stock must be a non-negative whole number.');
  }
  if ((sizeMl !== null && (!Number.isFinite(sizeMl) || sizeMl <= 0 || sizeMl > 2147483647)) ||
      (stockMode === 'ML' && !independentStock && sizeMl === null)) {
    throw new Error('Every shared-stock ittar variant needs a valid ml size.');
  }
  const color = readVariantColor(String(input.color ?? ''));
  return {
    name, price, salePrice, stock, sizeMl, independentStock,
    color: encodeVariantColor(color.name, input.colorHex === undefined ? color.hex : String(input.colorHex ?? '')),
    size: String(input.size ?? '').trim() || null,
    images: JSON.stringify(Array.isArray(input.images) ? input.images : []),
    active: input.active !== false,
  };
}

export function validateProductPricing(price: number, sale: number | null, stock: number) {
  if (!Number.isFinite(price) || price < 0 || price > 1e9) throw new Error('Enter a valid regular price.');
  if (sale !== null && (!Number.isFinite(sale) || sale < 0 || sale > price)) throw new Error('Sale price must be between zero and the regular price.');
  if (!Number.isInteger(stock) || stock < 0 || stock > 2147483647) throw new Error('Stock must be a non-negative whole number.');
}
