import type { Prisma } from '@prisma/client';
import { CheckoutError } from './checkout-errors';
import { prisma } from '@/lib/prisma';

export async function validateCoupon(rawCode: unknown, subtotal: number, db: Prisma.TransactionClient = prisma) {
  const code = String(rawCode || '').trim().toUpperCase();
  if (!code) throw new CheckoutError('Please enter a coupon code.');
  const coupon = await db.coupon.findUnique({ where: { code } });
  if (!coupon || !coupon.active) throw new CheckoutError('Invalid or inactive coupon.');
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= Date.now()) throw new CheckoutError('Coupon has expired.');
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) throw new CheckoutError('Coupon usage limit reached.');
  if (subtotal < coupon.minSubtotal) throw new CheckoutError(`Minimum order amount is PKR ${coupon.minSubtotal}.`);
  const discount = coupon.type === 'PERCENT'
    ? Math.round(subtotal * coupon.value / 100 * 100) / 100
    : Math.min(subtotal, coupon.value);
  return { coupon, discount: Math.max(0, Math.min(subtotal, discount)) };
}
