
'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShoppingBag, Zap, Minus, Plus, ChevronDown } from 'lucide-react';
import { useCart } from '@/lib/cart-context';
import { absoluteUrl, productPath } from '@/lib/seo';
import { WHATSAPP_NUMBER } from '@/lib/whatsapp';
import { readVariantColor, variantColorKey, variantOptionKey, variantOptionMode } from '@/lib/variant-options';
import { useProductSelection } from './ProductSelection';
import { trackCommerce } from '@/lib/storefront-tracking';
import { useCommerceView } from '@/lib/use-storefront-tracking';

function publicImageUrl(image: string) {
  const source = image.trim();
  if (!source || (!source.startsWith('/') && !/^https?:\/\//i.test(source))) return;

  try {
    const url = new URL(absoluteUrl(source));
    if (
      !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !url.hostname.includes('.') || /^(?:\[|\d+\.\d+\.\d+\.\d+$)/.test(url.hostname) ||
      /\.(?:localhost|local|test|invalid|example)\.?$/i.test(url.hostname) ||
      /(?:^|\/)placeholder(?:[._/-]|$)/i.test(decodeURIComponent(url.pathname)) ||
      url.pathname === '/'
    ) return;

    return url.href;
  } catch {
    return undefined;
  }
}

type Product = {
  id: string;
  sku: string;
  name: string;
  categoryName?: string;
  price: number;
  salePrice: number | null;
  stock: number;
  legacyVariantPicker?: boolean;
  images: string[];
  saleBadge?: string;
  allowsQuantityOffer?: boolean;
  offers?: { id: string; name: string; message: string; threshold: number; allowOffers: boolean }[];
  variants?: {
    id: string;
    name: string;
    stock: number;
    salePrice: number | null;
    images: string[];
    saleBadge?: string;
    allowsQuantityOffer?: boolean;
    size?: string | null;
    sizeMl?: number | null;
    color?: string | null;
    price: number | null;
  }[];
};

export default function ProductPurchase({
  product,
}: {
  product: Product;
}) {
  const { addToCart, setBuyNowItem } = useCart();
  const router = useRouter();
  const { setSelection } = useProductSelection();

  const [cartFeedback, setCartFeedback] = useState(0);

  useEffect(() => {
    if (!cartFeedback) return;
    const timer = window.setTimeout(() => setCartFeedback(0), 2800);
    return () => window.clearTimeout(timer);
  }, [cartFeedback]);

  const variants = product.variants ?? [];
  const initialVariant = variants.find((item) => item.stock > 0) ?? variants[0];
  const [qty, setQty] = useState(1);
  const [selectedVariant, setSelectedVariant] = useState(initialVariant?.id ?? '');
  const [selectedColor, setSelectedColor] = useState(initialVariant ? variantColorKey(initialVariant) : '');
  const originalControls = useRef<HTMLDivElement>(null);
  const [showPurchaseBar, setShowPurchaseBar] = useState(false);

  useEffect(() => {
    if (!originalControls.current || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => setShowPurchaseBar(!entry.isIntersecting));
    observer.observe(originalControls.current);
    return () => observer.disconnect();
  }, []);

  const hasVariants = variants.length > 0;
  const variant = variants.find((item) => item.id === selectedVariant);
  const optionMode = product.legacyVariantPicker ? undefined : variantOptionMode(variants);
  const colors = new Map<string, ReturnType<typeof readVariantColor>>();
  const sizes = new Map<string, string>();
  if (optionMode) {
    for (const item of variants) {
      const color = readVariantColor(item.color);
      const key = variantColorKey(item);
      if (color.name && !colors.get(key)?.hex) colors.set(key, color);
      if (item.size) sizes.set(variantOptionKey(item.size), item.size.trim());
    }
  }
  const selectionNeeded = hasVariants && !variant;

  const regularPrice = variant?.price ?? product.price;
  const selectedPrice = (variant ? variant.salePrice : product.salePrice) ?? regularPrice;
  const stock = variant?.stock ?? product.stock;
  const badge = variant ? variant.saleBadge : product.saleBadge;
  const allowsQuantityOffer = variant ? variant.allowsQuantityOffer : product.allowsQuantityOffer;
  const images = variant?.images.length ? variant.images : product.images;
  const canPurchase = stock >= qty && (!hasVariants || !!variant);
  const priceLabel = `PKR ${selectedPrice.toLocaleString()}`;
  const size = [variant?.size?.trim(), variant?.sizeMl ? `${variant.sizeMl} ml` : null].filter(Boolean).join(' / ');
  const color = readVariantColor(variant?.color).name;
  const imageUrl = [...(variant?.images ?? []), ...product.images].map(publicImageUrl).find(Boolean);
  const availabilityMessage = [
    'Assalam o Alaikum!',
    '',
    'I would like to check the availability of this product.',
    '',
    `Product: ${product.name}`,
    ...(variant?.name.trim() ? [`Variant: ${variant.name}`] : []),
    ...(optionMode?.colors && color ? [`Color: ${color}`] : []),
    ...(size ? [`Size: ${size}`] : []),
    `Quantity: ${qty}`,
    `Price: ${priceLabel}`,
    '',
    `Product Link: ${absoluteUrl(productPath(product.id))}`,
    ...(imageUrl ? ['', `Product Image: ${imageUrl}`] : []),
    '',
    'Please confirm its availability. Thank you!',
  ].join('\n');

  const selectedItem = {
    id: `${product.id}-${selectedVariant || 'default'}`,
    productId: product.id,
    sku: product.sku,
    name: product.name,
    category: product.categoryName,
    price: selectedPrice,
    image: images[0],
    variant: variant?.name,
    variantId: variant?.id,
    quantity: qty,
  };
  useCommerceView('product', {
    items: [{ ...selectedItem, quantity: 1, discount: Math.max(0, regularPrice - selectedPrice) }],
    value: selectedPrice,
  }, product.id);

  function selectVariant(item?: typeof variant) {
    setSelectedVariant(item?.id ?? '');
    setQty(1);
    setSelection({ variantId: item?.id ?? '', image: item?.images[0] });
  }

  function selectColor(key: string) {
    if (key === selectedColor) return;
    setSelectedColor(key);
    selectVariant(variants.find((item) => variantColorKey(item) === key && (
      !optionMode?.sizes || (variant && variantOptionKey(item.size) === variantOptionKey(variant.size) && item.stock > 0)
    )));
  }

  function addSelectedToCart() {
    if (!canPurchase) return;
    addToCart(selectedItem);
    trackCommerce('add', {
      items: [{ ...selectedItem, discount: Math.max(0, regularPrice - selectedPrice) }],
      value: Math.round(selectedPrice * qty * 100) / 100,
    });
    setCartFeedback((count) => count + 1);
  }

  const buyNow = () => {
    if (!canPurchase) return;
    setBuyNowItem(selectedItem);
    router.push('/checkout?buyNow=1');
  };

  const purchaseActions = (
    <>
      <button type="button" disabled={!canPurchase} onClick={addSelectedToCart}
        className="jig-press flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-[#C58A22] via-[#FFE08A] to-[#C58A22] px-2 py-2 text-center text-sm font-extrabold text-[#17110A] hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
        <ShoppingBag aria-hidden="true" className="hidden h-4 w-4 shrink-0 sm:block" />
        Add to Cart
      </button>
      <button type="button" disabled={!canPurchase} onClick={buyNow}
        className="jig-press flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-lg border border-[#D4AF37] bg-[#141414] px-2 py-2 text-center text-sm font-extrabold text-[#FFE08A] hover:bg-[#2A2114] disabled:cursor-not-allowed disabled:opacity-40">
        <Zap aria-hidden="true" className="hidden h-4 w-4 shrink-0 sm:block" />
        Place Order
      </button>
    </>
  );

  return (
    <div className="jig-fields space-y-4 text-[#F5F0E6] sm:space-y-5">

      {/* Variant Selector */}
      {hasVariants && !optionMode && (
        <div className="space-y-3">
          <label
            htmlFor="product-variant"
            className="block text-sm font-bold text-[#F3D27A] uppercase tracking-wide"
          >
            Select Variant
          </label>

          <div className="relative">
            <select
              id="product-variant"
              value={selectedVariant}
              onChange={(e) => selectVariant(variants.find((item) => item.id === e.target.value))}
              className="w-full appearance-none rounded-xl border border-[#C99A3B] bg-[#1B1B1B] text-[#FFF1C5] px-4 pr-12 py-3.5 text-sm font-medium outline-none focus:border-[#FFE08A] focus:ring-2 focus:ring-[#D4AF37]/20 transition-all cursor-pointer"
            >
              <option value="" className="bg-[#1B1B1B] text-white">
                Choose a variant
              </option>

              {product.variants?.map((v) => (
                <option
                  key={v.id}
                  value={v.id}
                  className="bg-[#1B1B1B] text-[#FFF1C5]"
                >
                  {v.name}{v.stock <= 0 ? " (out of stock)" : ""}
                </option>
              ))}
            </select>

            <ChevronDown className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[#FFD76A]" />
          </div>

        </div>
      )}

      {optionMode?.colors && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-bold text-[#F3D27A]">Color <span className="font-normal text-[#D6CBB7]">{colors.get(selectedColor)?.name}</span></legend>
          <div className="flex flex-wrap gap-2">
            {[...colors].map(([key, option]) => (
              <button key={key} type="button" aria-label={option.name} aria-pressed={key === selectedColor} title={option.name}
                onClick={() => selectColor(key)}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-[#795D2F] bg-[#151515] focus-visible:outline focus-visible:outline-[#FFE08A] aria-pressed:border-2 aria-pressed:border-[#FFD76A]">
                <span aria-hidden="true" style={{ backgroundColor: option.hex ?? undefined }}
                  className="flex h-7 w-7 items-center justify-center rounded-full border border-white/25 bg-[#29251E] text-xs text-[#FFF1C5]">
                  {!option.hex && option.name.slice(0, 2).toUpperCase()}
                </span>
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {optionMode?.sizes && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-sm font-bold text-[#F3D27A]">Size</legend>
          <div className="flex flex-wrap gap-2">
            {[...sizes].map(([key, label]) => {
              const item = variants.find((entry) => variantOptionKey(entry.size) === key &&
                (!optionMode.colors || variantColorKey(entry) === selectedColor));
              return (
                <button key={key} type="button" disabled={!item || item.stock < 1} aria-pressed={!!item && item.id === selectedVariant}
                  onClick={() => selectVariant(item)}
                  className="min-h-11 rounded-lg border border-[#795D2F] px-3 text-sm font-semibold text-[#FFF1C5] focus-visible:outline focus-visible:outline-[#FFE08A] aria-pressed:border-[#FFD76A] aria-pressed:bg-[#332710] disabled:cursor-not-allowed disabled:text-[#AFA391] disabled:line-through">
                  {label}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className="rounded-xl border border-[#9B722D]/40 bg-[#201A10] p-4">
        <div key={selectedVariant} className="flex flex-wrap items-center gap-3">
          <strong className="text-2xl text-[#FFD76A]">{priceLabel} /-</strong>
          {selectedPrice < regularPrice && <>
            <del className="text-[#C8B58D]">PKR {regularPrice.toLocaleString()} /-</del>
            <span className="rounded-full border border-[#B88932] px-3 py-1 text-xs text-[#FFD76A]">{badge || 'Sale'}</span>
          </>}
        </div>
        <p className="mt-2 text-sm" aria-live="polite">{selectionNeeded ? `Choose an available ${optionMode?.sizes ? 'size' : 'variant'}` : stock > 0 ? 'In stock: ' + stock : 'Out of stock'}</p>
        {variant && !optionMode && (color || size) && (
          <p className="mt-1 text-sm text-[#C8B58D]">{[color, size].filter(Boolean).join(' · ')}</p>
        )}
      </div>

      {product.offers?.filter((offer) => !badge || (allowsQuantityOffer && offer.allowOffers)).map((offer) => (
        <div key={offer.id} className="rounded-xl border border-[#B88932]/50 bg-[#201A10] p-4">
          <strong className="text-[#FFD76A]">{offer.name}</strong>
          {offer.message !== offer.name && <p className="text-sm text-[#F5E4B6]">{offer.message}</p>}
          {qty < offer.threshold && <p className="mt-1 text-xs text-[#C8B58D]">Add {offer.threshold - qty} more eligible {offer.threshold - qty === 1 ? 'item' : 'items'} to unlock this offer.</p>}
        </div>
      ))}

      {/* Quantity */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <span className="text-sm font-semibold text-[#F3D27A]">
          Quantity
        </span>

        <div className="inline-flex items-center overflow-hidden rounded-xl border border-[#B88932] bg-[#171717]">
          <button
            type="button"
            aria-label="Decrease quantity"
            disabled={qty <= 1}
            onClick={() => setQty(Math.max(1, qty - 1))}
            className="jig-press p-3 text-[#FFD76A] hover:bg-[#302514] disabled:opacity-30 transition-colors"
          >
            <Minus className="w-4 h-4" />
          </button>

          <span className="min-w-12 text-center text-sm font-bold text-white">
            <span key={qty} className="jig-feedback inline-block">{qty}</span>
          </span>

          <button
            type="button"
            aria-label="Increase quantity"
            disabled={!canPurchase || qty >= stock}
            onClick={() =>
              setQty(Math.min(stock, qty + 1))
            }
            className="jig-press p-3 text-[#FFD76A] hover:bg-[#302514] disabled:opacity-30 transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div ref={originalControls} data-product-purchase-controls={showPurchaseBar ? 'away' : 'visible'} className="relative grid grid-cols-2 gap-2">
        {purchaseActions}
        <div role="status" className="pointer-events-none absolute inset-x-0 bottom-full z-10 mb-2 flex justify-center">
          {cartFeedback > 0 && (
            <span key={cartFeedback} className="jig-feedback rounded-lg border border-[#B88932] bg-[#201A10] px-4 py-2 text-sm font-semibold text-[#FFD76A] shadow-lg">
              Added to cart
            </span>
          )}
        </div>
      </div>

      {showPurchaseBar && (
        <div data-product-purchase-bar className="fixed inset-x-0 bottom-0 z-40 border-t border-[#B88932] bg-[#12100D] px-4 pt-2 shadow-[0_-8px_28px_rgba(0,0,0,0.55)] md:hidden" aria-label="Quick purchase">
          <div className="mb-2 flex min-h-5 items-center justify-between gap-2 text-xs text-[#D6CBB7]">
            {selectionNeeded ? <span>Choose an option to order</span> : (
              <><span>Product total</span><strong className="text-sm text-[#FFD76A]">PKR {(Math.round(selectedPrice * 100) * qty / 100).toLocaleString()}</strong></>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">{purchaseActions}</div>
          {cartFeedback > 0 && <span aria-hidden="true" className="absolute bottom-full left-4 mb-2 rounded-lg border border-[#B88932] bg-[#201A10] px-3 py-2 text-xs text-[#FFD76A]">Added to cart</span>}
        </div>
      )}

      <a
        href={`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(availabilityMessage)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="jig-press w-full rounded-xl border-2 border-[#21885E] bg-[#126447] text-white font-extrabold py-4 px-5 flex items-center justify-center gap-3 hover:bg-[#157653] hover:border-[#30B780] transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4ADE80]"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 shrink-0">
          <path d="M12.04 2a9.84 9.84 0 0 0-8.53 14.75L2.12 22l5.37-1.41a9.86 9.86 0 0 0 4.54 1.12h.01A9.86 9.86 0 0 0 12.04 2Zm0 18.04a8.18 8.18 0 0 1-4.17-1.14l-.3-.18-3.18.84.85-3.1-.2-.32a8.17 8.17 0 1 1 7 3.9Zm4.48-6.12c-.25-.12-1.46-.72-1.68-.8-.23-.08-.39-.12-.55.13-.17.24-.64.8-.78.96-.15.17-.29.19-.54.06-.24-.12-1.04-.38-1.98-1.22a7.4 7.4 0 0 1-1.37-1.7c-.14-.25-.01-.38.11-.5.11-.11.25-.29.37-.43.13-.15.17-.25.25-.41.08-.17.04-.31-.02-.43-.06-.13-.55-1.34-.76-1.83-.2-.48-.4-.42-.55-.43h-.47c-.17 0-.43.06-.66.31-.22.25-.86.84-.86 2.05s.88 2.38 1 2.54c.13.16 1.74 2.65 4.21 3.72.59.25 1.05.4 1.41.52.59.19 1.13.16 1.55.1.47-.07 1.46-.6 1.66-1.17.21-.58.21-1.07.15-1.17-.06-.11-.23-.17-.47-.3Z" />
        </svg>
        Check Availability
      </a>

    </div>
  );
}
