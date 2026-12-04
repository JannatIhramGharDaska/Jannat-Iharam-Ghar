import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { priceCheckout } from '@/lib/checkout-pricing';
import { CheckoutError, checkoutErrorResponse, readCheckoutJson } from '@/lib/checkout-errors';

export async function POST(request: Request) {
  try {
    const { items, couponCode, cod } = await readCheckoutJson(request);
    const { summary, measurement, items: pricedItems } = await priceCheckout(prisma, items, String(couponCode ?? '').trim(), cod === true);
    return NextResponse.json({ ...summary, measurement, unitPrices: pricedItems.map((item) => item.price) });
  } catch (error) {
    if (!(error instanceof CheckoutError)) console.error('Checkout quote failed:', error);
    return checkoutErrorResponse(error, 'quote');
  }
}
