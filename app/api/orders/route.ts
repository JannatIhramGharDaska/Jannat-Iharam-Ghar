
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdmin } from '@/lib/auth';
import { priceCheckout } from '@/lib/checkout-pricing';
import { randomUUID } from 'node:crypto';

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
  try {
    const b = await req.json();

    const customerName = String(b.customerName || '').trim();
    const customerPhone = String(b.customerPhone || '').trim();
    const deliveryAddress = String(b.deliveryAddress || '').trim();
    const city = String(b.city || '').trim();

    const paymentMethod = String(
      b.paymentMethod || 'Cash on Delivery (COD)'
    ).trim();

    const isCOD = paymentMethod === 'Cash on Delivery (COD)';

    if (
      !customerName ||
      !customerPhone ||
      !deliveryAddress ||
      !city ||
      !Array.isArray(b.items) ||
      !b.items.length
    ) {
      return NextResponse.json(
        {
          success: false,
          error: 'Complete required fields and add products.',
        },
        { status: 400 }
      );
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
    const order = await prisma.$transaction(async (tx) => {
      const { stock, coupon, items, summary } = await priceCheckout(
        tx, b.items, String(b.couponCode ?? '').trim(), isCOD,
      );
      if (b.expectedTotal !== undefined && b.expectedTotal !== summary.total) {
        throw new Error('Order total changed. Review the updated summary before placing your order.');
      }
      if (coupon) {
        const updated = await tx.coupon.updateMany({
          where: { id: coupon.coupon.id, usedCount: coupon.coupon.usedCount },
          data: { usedCount: { increment: 1 } },
        });
        if (updated.count !== 1) throw new Error('Coupon is no longer available.');
      }
      for (const key of [...stock.keys()].sort()) {
        const { id, quantity, variant } = stock.get(key)!;
        const decrement = { stock: { decrement: quantity } };
        const result = variant
          ? await tx.variant.updateMany({ where: { id, active: true, stock: { gte: quantity } }, data: decrement })
          : await tx.product.updateMany({ where: { id, isArchived: false, stock: { gte: quantity } }, data: decrement });
        if (result.count !== 1) throw new Error('Insufficient stock. Please refresh your cart.');
      }

      return tx.order.create({
        data: {
          orderNumber,
          isNew: true,
          customerName,
          customerPhone,
          deliveryAddress,
          city,
          orderNotes: b.orderNotes
            ? String(b.orderNotes)
            : null,
          paymentMethod,
          paymentScreenshot,
          paymentStatus: isCOD ? 'Not Required' : 'Pending',
          subtotal: summary.subtotal,
          deliveryFee: summary.deliveryFee,
          discount: summary.quantityDiscount + summary.couponDiscount,
          couponCode: summary.couponCode,
          couponId: coupon?.coupon.id ?? null,
          total: summary.total,
          pricingBreakdown: summary,
          items: {
            create: items,
          },
        },
        include: {
          items: {
            include: { product: true },
          },
        },
      });
    }, { isolationLevel: 'Serializable' });

    return NextResponse.json(
      {
        success: true,
        orderNumber: order.orderNumber,
        total: order.total,
        discount: order.discount,
        pricingBreakdown: order.pricingBreakdown,
        items: order.items.map((i) => ({
          name: i.product.name,
          variant: i.variant || undefined,
          quantity: i.quantity,
          price: i.price,
        })),
      },
      { status: 201 }
    );
  } catch (e) {
    if (e && typeof e === 'object' && 'code' in e && e.code === 'P2034') {
      return NextResponse.json({ error: 'Stock or pricing changed. Review your cart and try again.' }, { status: 409 });
    }

    return NextResponse.json(
      {
        success: false,
        error:
          e instanceof Error
            ? e.message
            : 'Could not place order.',
      },
      { status: 400 }
    );
  }
}
