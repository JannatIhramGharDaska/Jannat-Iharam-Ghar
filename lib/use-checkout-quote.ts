'use client';

import { useEffect, useState } from 'react';
import type { CartItem } from '@/lib/cart-context';
import type { PricingSummary } from '@/lib/checkout-pricing';
import type { CommerceAmounts } from './commerce-measurement';

type Quote = PricingSummary & { unitPrices: number[]; measurement: CommerceAmounts };
type Result = { key: string; quote?: Quote; error?: string };

export function useCheckoutQuote(items: CartItem[], couponCode = '', cod = false) {
  const key = JSON.stringify({
    items: items.map(({ productId, variantId, variant, quantity }) => ({ productId, variantId, variant, quantity })),
    couponCode, cod,
  });
  const hasItems = items.length > 0;
  const [result, setResult] = useState<Result>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!hasItems) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/checkout/quote', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: key, signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not price your cart.');
        if (!controller.signal.aborted) setResult({ key, quote: data });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ key, error: error instanceof Error ? error.message : 'Could not price your cart.' });
      }
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [hasItems, key, revision]);

  return {
    quote: result?.key === key ? result.quote : undefined,
    error: result?.key === key ? result.error : undefined,
    refresh: () => {
      setResult(undefined);
      setRevision((value) => value + 1);
    },
  };
}
