import type { Prisma, Promotion } from '@prisma/client';
import { CheckoutError } from './checkout-errors';
import { validateCoupon } from '@/lib/coupon';
import { activePromotions, cents, quantityOffers, salePrice } from '@/lib/promotions';
import { stockUnits, usesVariantStock } from '@/lib/variant';

type StockReservation = { id: string; variant: boolean; quantity: number; available: number; name: string };

export async function priceCheckout(db: Prisma.TransactionClient, raw: unknown, couponCode: string, cod: boolean) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 100) throw new CheckoutError('Add up to 100 product lines to your order.');
  const ids = [...new Set<string>(raw.map((item) => {
    if (typeof item?.productId !== 'string') throw new CheckoutError('Invalid cart item.');
    return item.productId;
  }))];
  const [products, promotions] = await Promise.all([
    db.product.findMany({ where: { id: { in: ids }, isArchived: false }, include: { variants: true } }),
    activePromotions(db),
  ]);
  const productsById = new Map(products.map((product) => [product.id, product]));
  const campaigns = promotions.filter((promotion) => promotion.kind === 'SALE');
  const stock = new Map<string, StockReservation>();

  const lines = raw.map((item) => {
    const product = productsById.get(item.productId);
    const quantity = item.quantity;
    if (!product || !Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      throw new CheckoutError('A product or quantity is unavailable. Refresh your cart.');
    }
    // Older carts stored just the variant name. Resolve it only when unambiguous.
    const matches = product.variants.filter((variant) => item.variantId
      ? variant.id === item.variantId
      : variant.name === item.variant);
    const selected = matches.length === 1 ? matches[0] : undefined;
    if ((item.variantId || item.variant || product.variants.length) && !selected?.active) {
      throw new CheckoutError('Select an available variant for ' + product.name + '.');
    }

    const variantStock = !!selected && usesVariantStock(product, selected);
    const key = variantStock ? 'variant:' + selected!.id : 'product:' + product.id;
    const reservation = stock.get(key) ?? {
      id: variantStock ? selected!.id : product.id,
      variant: variantStock,
      quantity: 0,
      available: variantStock ? selected!.stock : product.stock,
      name: product.name,
    };
    reservation.quantity += quantity * stockUnits(product, selected);
    if (reservation.quantity > reservation.available) throw new CheckoutError('Insufficient stock for ' + product.name + '.');
    stock.set(key, reservation);

    const regular = cents(Math.max(0, selected?.price ?? product.price));
    const { amount, campaign } = salePrice(regular, selected ? selected.salePrice : product.salePrice, campaigns, product);
    return { product, variantId: selected?.id ?? null, variant: selected?.name ?? null, quantity, regular, amount, campaign };
  });

  const original = lines.reduce((sum, line) => sum + line.regular * line.quantity, 0);
  const subtotal = lines.reduce((sum, line) => sum + line.amount * line.quantity, 0);
  const quantity = quantityOffers(lines, promotions.filter((promotion) => promotion.kind === 'QUANTITY'));
  const saleTotals = new Map<Promotion, number>();
  for (const line of lines) {
    if (line.campaign) saleTotals.set(line.campaign, (saleTotals.get(line.campaign) ?? 0) + (line.regular - line.amount) * line.quantity);
  }
  const quantityDiscount = quantity.applied.reduce((sum, item) => sum + item.amount, 0);
  if (couponCode && [...saleTotals.keys(), ...quantity.applied.map(({ offer }) => offer)].some((offer) => !offer.allowCoupons)) {
    throw new CheckoutError('This coupon cannot be combined with the automatic offers in your cart.');
  }
  const coupon = couponCode ? await validateCoupon(couponCode, (subtotal - quantityDiscount) / 100, db) : null;
  const couponDiscount = cents(coupon?.discount ?? 0);
  const deliveryFee = 200;
  const codFee = cod ? 70 : 0;

  return {
    stock, coupon,
    itemNames: lines.map((line) => line.product.name),
    items: lines.map((line) => ({
      productId: line.product.id, quantity: line.quantity, price: line.amount / 100,
      variant: line.variant, variantId: line.variantId,
    })),
    summary: {
      originalSubtotal: original / 100,
      subtotal: subtotal / 100,
      saleDiscount: (original - subtotal) / 100,
      sales: Array.from(saleTotals, ([offer, amount]) => ({ id: offer.id, name: offer.name, amount: amount / 100 })),
      quantityOffers: quantity.applied.map(({ offer, amount }) => ({ id: offer.id, name: offer.name, amount: amount / 100 })),
      quantityDiscount: quantityDiscount / 100,
      progress: quantity.progress,
      couponCode: coupon?.coupon.code ?? null,
      couponDiscount: couponDiscount / 100,
      deliveryFee,
      codFee,
      savings: (original - subtotal + quantityDiscount + couponDiscount) / 100,
      total: (subtotal - quantityDiscount - couponDiscount) / 100 + deliveryFee + codFee,
    },
  };
}

export type PricingSummary = Awaited<ReturnType<typeof priceCheckout>>['summary'];
