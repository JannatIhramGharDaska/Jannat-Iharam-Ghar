import { NextResponse } from 'next/server';
import { isAdmin } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { promotionInput } from '@/lib/promotion-input';

export async function GET(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const kind = new URL(request.url).searchParams.get('kind');
  if (kind !== 'QUANTITY' && kind !== 'SALE') return NextResponse.json({ error: 'Invalid promotion kind.' }, { status: 400 });
  const promotions = await prisma.promotion.findMany({ where: { kind }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  return NextResponse.json({ promotions });
}

export async function POST(request: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const raw = await request.json();
    const data = promotionInput(raw);
    const [products, categories] = await Promise.all([
      prisma.product.count({ where: { id: { in: data.productIds as string[] } } }),
      prisma.category.count({ where: { id: { in: data.categoryIds as string[] } } }),
    ]);
    if (products !== (data.productIds as string[]).length || categories !== (data.categoryIds as string[]).length) {
      throw new Error('A selected product or category no longer exists.');
    }
    if (raw.id) {
      const result = await prisma.promotion.updateMany({ where: { id: raw.id, kind: data.kind }, data });
      if (result.count !== 1) throw new Error('Promotion not found.');
      return NextResponse.json({ success: true });
    }
    const promotion = await prisma.promotion.create({ data });
    return NextResponse.json({ promotion }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error && !('code' in error) ? error.message : 'Could not save promotion.' }, { status: 400 });
  }
}
