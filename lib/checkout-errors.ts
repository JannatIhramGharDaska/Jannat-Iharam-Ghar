import { NextResponse } from 'next/server';

export class CheckoutError extends Error {}

export async function readCheckoutJson(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new CheckoutError('Invalid checkout request.');
  }
  return body;
}

export function checkoutErrorResponse(error: unknown, operation: 'order' | 'quote' | 'coupon') {
  const failure = operation === 'order' ? { success: false } : {};
  if (error instanceof CheckoutError) {
    return NextResponse.json({ ...failure, error: error.message }, { status: 400 });
  }

  const info = error as { code?: string; errorCode?: string; meta?: { code?: string } } | null;
  const code = info?.code ?? info?.errorCode;
  const sqlState = code === 'P2010' ? info?.meta?.code : code;
  if (code === 'P2034' || sqlState === '40001' || sqlState === '40P01') {
    return NextResponse.json({ ...failure, error: 'Stock or pricing changed. Review your cart and try again.' }, { status: 409 });
  }

  const temporary = ['P2002', 'P2028', 'P1001', 'P1017', 'P2024', 'P1008'].includes(code ?? '');
  const message = operation === 'order'
    ? 'We could not confirm this order. Please retry this checkout to check the result.'
    : 'We could not update your checkout. Please try again.';
  return NextResponse.json({ ...failure, error: message }, { status: temporary ? 503 : 500 });
}
