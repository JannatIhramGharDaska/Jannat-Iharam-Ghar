import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { priceCheckout } from '@/lib/checkout-pricing';
import { CheckoutError, checkoutErrorResponse, readCheckoutJson } from '@/lib/checkout-errors';

export async function POST(request: Request) {
  try {
    const { items, code } = await readCheckoutJson(request);
    if (!String(code ?? '').trim()) throw new CheckoutError('Please enter a coupon code.');
    const { summary } = await priceCheckout(prisma, items, String(code).trim(), false);
    return NextResponse.json({ code: summary.couponCode, discount: summary.couponDiscount, subtotal: summary.subtotal });
  } catch (error) {
    if (!(error instanceof CheckoutError)) console.error('Checkout coupon validation failed:', error);
    return checkoutErrorResponse(error, 'coupon');
  }
}
