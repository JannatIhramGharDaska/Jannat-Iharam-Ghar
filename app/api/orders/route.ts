
import { after, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdmin } from '@/lib/auth';
import { priceCheckout } from '@/lib/checkout-pricing';
import { CheckoutError, checkoutErrorResponse, readCheckoutJson } from '@/lib/checkout-errors';
import { reserveCheckoutStock } from '@/lib/checkout-stock';
import type { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { processOrderPush, pushConfig } from '@/lib/admin-push';
import { metaPurchaseRequest, sendMetaPurchase } from '@/lib/meta-conversions';
import { paymentType } from '@/lib/commerce-measurement';

const receiptInclude = { items: { include: { product: true } } } satisfies Prisma.OrderInclude;
// Neon probes exceeded five seconds in the transaction and two seconds on reacquisition after an expiry.
const checkoutTransactionOptions = { isolationLevel: 'Serializable', maxWait: 4_000, timeout: 10_000 } as const;

function orderResponse(order: Prisma.OrderGetPayload<{ include: typeof receiptInclude }>, status: number) {
  return NextResponse.json({
    success: true,
    orderNumber: order.orderNumber,
    total: order.total,
    discount: order.discount,
    pricingBreakdown: order.pricingBreakdown,
    paymentType: paymentType(order.paymentMethod),
    items: order.items.map((item) => ({
      name: item.product.name, variant: item.variant || undefined, quantity: item.quantity, price: item.price,
    })),
  }, { status });
}

function isValidCloudinaryUrl(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return false;
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME;

  if (!cloudName) return false;

  try {
    const url = new URL(value);

    return (
      url.protocol === 'https:' &&
      url.hostname === 'res.cloudinary.com' &&
      url.pathname.startsWith(`/${cloudName}/image/upload/`)
    );
  } catch {
    return false;
  }
}

export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json(
      { error: 'Unauthorized' },
      { status: 401 }
    );
  }

  const orders = await prisma.order.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      items: {
        include: {
          product: true,
          reviewInvite: {
            select: {
              generationCount: true,
              lastGeneratedAt: true,
            },
          },
          review: true,
        },
      },
    },
  });

  return NextResponse.json({ orders });
}

export async function POST(req: Request) {
  let orderId: string | undefined;
  try {
    const b = await readCheckoutJson(req);

    const customerName = String(b.customerName || '').trim();
    const customerPhone = String(b.customerPhone || '').trim();
    const deliveryAddress = String(b.deliveryAddress || '').trim();
    const city = String(b.city || '').trim();

    const paymentMethod = String(
      b.paymentMethod || 'Cash on Delivery (COD)'
    ).trim();

    const isCOD = paymentMethod === 'Cash on Delivery (COD)';
    const orderNotes = b.orderNotes ? String(b.orderNotes) : null;
    const couponCode = String(b.couponCode ?? '').trim().toUpperCase();

    if (
      !customerName ||
      !customerPhone ||
      !deliveryAddress ||
      !city ||
      !Array.isArray(b.items) ||
      !b.items.length || b.items.length > 100
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'Complete required fields and add products.',
        },
        { status: 400 }
      );
    }

    const attemptId = req.headers.get('Idempotency-Key');
    if (attemptId !== null) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptId)) {
        return NextResponse.json({ success: false, error: 'Invalid checkout attempt. Refresh checkout and try again.' }, { status: 400 });
      }
      // The same attempt and order intent reuse the existing primary key. Requotes and reuploads do not change it.
      const lines = (b.items as Array<{ productId?: string; variantId?: string; variant?: string; quantity?: number } | null>)
        .map((item) => JSON.stringify([item?.productId, item?.variantId || null, item?.variantId ? null : item?.variant, item?.quantity])).sort();
      orderId = createHash('sha256').update(JSON.stringify([
        attemptId.toLowerCase(), customerName, customerPhone, deliveryAddress, city, orderNotes, paymentMethod, couponCode, lines,
      ])).digest('hex');
      const existing = await prisma.order.findUnique({ where: { id: orderId }, include: receiptInclude });
      if (existing) return orderResponse(existing, 200);
    }

    let paymentScreenshot: string | null = null;

    if (!isCOD) {
      if (!isValidCloudinaryUrl(b.paymentScreenshot)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Please upload a valid payment screenshot.',
          },
          { status: 400 }
        );
      }

      paymentScreenshot = b.paymentScreenshot;
    }

    const orderNumber = 'JIG-' + randomUUID().slice(0, 12).toUpperCase();
    const notificationsEnabled = !!pushConfig();
    const { id: committedOrderId, measurement, ...receipt } = await prisma.$transaction(async (tx) => {
      const { stock, coupon, items, itemNames, summary, measurement } = await priceCheckout(
        tx, b.items, couponCode, isCOD,
      );
      if (b.expectedTotal !== undefined && b.expectedTotal !== summary.total) {
        throw new CheckoutError('Order total changed. Review the updated summary before placing your order.');
      }
      if (coupon) {
        const updated = await tx.coupon.updateMany({
          where: { id: coupon.coupon.id, usedCount: coupon.coupon.usedCount },
          data: { usedCount: { increment: 1 } },
        });
        if (updated.count !== 1) throw new CheckoutError('Coupon is no longer available.');
      }
      await reserveCheckoutStock(tx, stock);
      const pushQueuedAt = new Date();

      const order = await tx.order.create({
        data: {
          ...(orderId ? { id: orderId } : {}),
          orderNumber,
          isNew: true,
          customerName,
          customerPhone,
          deliveryAddress,
          city,
          orderNotes,
          paymentMethod,
          paymentScreenshot,
          paymentStatus: isCOD ? 'Not Required' : 'Pending',
          subtotal: summary.subtotal,
          deliveryFee: summary.deliveryFee,
          discount: summary.quantityDiscount + summary.couponDiscount,
          couponCode: summary.couponCode,
          couponId: coupon?.coupon.id ?? null,
          total: summary.total,
          pricingBreakdown: { ...summary, measurement },
          items: {
            create: items,
          },
          ...(notificationsEnabled ? { pushJob: { create: { createdAt: pushQueuedAt, nextAttempt: pushQueuedAt } } } : {}),
        },
        select: { id: true, orderNumber: true, total: true, discount: true, pricingBreakdown: true },
      });
      return {
        ...order,
        measurement,
        items: items.map((item, index) => ({ name: itemNames[index], variant: item.variant || undefined, quantity: item.quantity, price: item.price })),
      };
    }, checkoutTransactionOptions);

    if (notificationsEnabled) {
      try {
        after(async () => {
          try {
            await processOrderPush(committedOrderId);
          } catch {
            console.warn('Order push dispatch interrupted; queued for recovery.');
          }
        });
      } catch {
        console.warn('Order push dispatch unavailable; queued for recovery.');
      }
    }
    try {
      const meta = metaPurchaseRequest(req);
      if (meta) {
        const eventTime = Math.floor(Date.now() / 1000);
        after(async () => {
          try {
            await sendMetaPurchase(meta, receipt.orderNumber, measurement, paymentType(paymentMethod), eventTime);
          } catch {
            console.warn('Meta purchase delivery failed.');
          }
        });
      }
    } catch {
      console.warn('Meta purchase delivery could not be scheduled.');
    }
    return NextResponse.json({ ...receipt, paymentType: paymentType(paymentMethod), success: true }, { status: 201 });
  } catch (e) {
    if (!(e instanceof CheckoutError)) console.error('Checkout order failed:', e);
    if (orderId) {
      try {
        const existing = await prisma.order.findUnique({ where: { id: orderId }, include: receiptInclude });
        if (existing) return orderResponse(existing, 200);
      } catch (lookupError) {
        console.error('Checkout receipt lookup failed:', lookupError);
      }
    }
    return checkoutErrorResponse(e, 'order');
  }
}
