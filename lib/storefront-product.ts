import type { Promotion, Variant } from '@prisma/client';
import { cents, salePrice, saleSettings } from '@/lib/promotions';
import { availableStock, readImages } from '@/lib/variant';

export function storefrontPricing(product: {
  id: string; categoryId: string; price: number; salePrice: number | null; stock: number; stockMode: string; images: string;
}, campaigns: Promotion[], variant?: Variant, hasVariants = false) {
  const price = variant?.price ?? product.price;
  const current = salePrice(cents(price), variant ? variant.salePrice : product.salePrice, campaigns, product);
  return {
    price,
    salePrice: current.amount < cents(price) ? current.amount / 100 : null,
    allowsQuantityOffer: current.campaign?.allowOffers,
    saleBadge: current.campaign ? saleSettings(current.campaign).badge || current.campaign.name : undefined,
    stock: variant ? availableStock(product, variant) : hasVariants ? 0 : product.stock,
  };
}

export function catalogProduct<T extends {
  id: string; categoryId: string; price: number; salePrice: number | null; stock: number; stockMode: string; images: string; variants: Variant[];
}>(product: T, campaigns: Promotion[]) {
  const active = product.variants.filter((variant) => variant.active);
  const variant = active.find((item) => availableStock(product, item) > 0) ?? active[0];
  return {
    ...storefrontPricing(product, campaigns, variant, product.variants.length > 0),
    images: variant && readImages(variant.images).length ? variant.images : product.images,
  };
}
