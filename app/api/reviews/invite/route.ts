
import { NextResponse } from 'next/server';
import { randomBytes, createHash } from 'crypto';
import { prisma } from '@/lib/prisma';
import { isAdmin } from '@/lib/auth';
import { isReviewRequestSameOrigin, reviewDeadline } from '@/lib/review-invite';
import { absoluteUrl } from '@/lib/seo';

export const runtime = 'nodejs';

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export async function POST(req: Request) {
  try {
    if (!(await isAdmin())) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    if (!isReviewRequestSameOrigin(req)) {
      return NextResponse.json(
        { error: 'Invalid request origin.' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const orderItemId = String(body?.orderItemId || '').trim();

    if (!orderItemId) {
      return NextResponse.json(
        { error: 'Order item is required.' },
        { status: 400 }
      );
    }

    const orderItem = await prisma.orderItem.findUnique({
      where: { id: orderItemId },
      include: {
        order: {
          select: {
            status: true,
            createdAt: true,
          },
        },
        product: {
          select: {
            name: true,
          },
        },
        review: {
          select: {
            id: true,
          },
        },
      },
    });

    if (!orderItem) {
      return NextResponse.json(
        { error: 'Order item not found.' },
        { status: 404 }
      );
    }

    if (orderItem.order.status !== 'Delivered') {
      return NextResponse.json(
        {
          error: 'Review link can only be generated for delivered orders.',
        },
        { status: 400 }
      );
    }

    if (orderItem.review) {
      return NextResponse.json(
        {
          error: 'A review has already been submitted for this order item.',
        },
        { status: 400 }
      );
    }

    // Review expires 15 days after original order placement.
    const expiresAt = new Date(reviewDeadline(orderItem.order.createdAt));

    if (expiresAt.getTime() <= Date.now()) {
      return NextResponse.json(
        {
          error: 'Review period expired. Reviews are allowed within 15 days of placing the order.',
        },
        { status: 400 }
      );
    }

    const token = randomBytes(32).toString('hex');
    const tokenHash = hashToken(token);
    const generatedAt = new Date();

    const invite = await prisma.reviewInvite.upsert({
      where: { orderItemId },
      update: {
        tokenHash,
        expiresAt,
        usedAt: null,
        generationCount: { increment: 1 },
        lastGeneratedAt: generatedAt,
      },
      create: {
        orderItemId,
        tokenHash,
        expiresAt,
        generationCount: 1,
        lastGeneratedAt: generatedAt,
      },
      select: {
        generationCount: true,
        lastGeneratedAt: true,
      },
    });

    const reviewUrl = absoluteUrl('/review/' + token);

    return NextResponse.json({
      success: true,
      reviewUrl,
      productName: orderItem.product.name,
      expiresAt: expiresAt.toISOString(),
      generationCount: invite.generationCount,
      lastGeneratedAt: invite.lastGeneratedAt?.toISOString(),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Review invitation error:', error);

    return NextResponse.json(
      { error: 'Could not generate review link.' },
      { status: 500 }
    );
  }
}
