import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { priceCheckout } from '@/lib/checkout-pricing';

export async function POST(request: Request) {
  try {
    const { items, couponCode, cod } = await request.json();
    const { summary, items: pricedItems } = await priceCheckout(prisma, items, String(couponCode ?? '').trim(), cod === true);
    return NextResponse.json({ ...summary, unitPrices: pricedItems.map((item) => item.price) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not price your cart.' }, { status: 400 });
  }
}
