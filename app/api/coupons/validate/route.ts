import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { priceCheckout } from '@/lib/checkout-pricing';

export async function POST(request: Request) {
  try {
    const { items, code } = await request.json();
    if (!String(code ?? '').trim()) throw new Error('Please enter a coupon code.');
    const { summary } = await priceCheckout(prisma, items, String(code).trim(), false);
    return NextResponse.json({ code: summary.couponCode, discount: summary.couponDiscount, subtotal: summary.subtotal });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Invalid coupon.' }, { status: 400 });
  }
}
