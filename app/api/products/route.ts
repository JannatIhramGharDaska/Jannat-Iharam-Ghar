
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdmin } from '@/lib/auth';
import { validateProductPricing, variantInput } from '@/lib/variant-input';
import { validateVariantCombinations } from '@/lib/variant-options';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const featured = searchParams.get('featured');
    const admin = await isAdmin();

    const products = await prisma.product.findMany({
      where: {
        ...(admin ? {} : { isArchived: false }),
        ...(featured === 'true'
          ? {
              featured: true,
              OR: [
                { stock: { gt: 0 } },
                { variants: { some: { active: true, stock: { gt: 0 } } } },
              ],
            }
          : {}),
      },
      include: {
        category: true,
        variants: admin ? true : { where: { active: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return NextResponse.json({
      products: products.map((p) => ({
        ...p,
        categoryName: p.category.name,
      })),
    });
  } catch (error) {
    console.error('Products GET error:', error);
    return NextResponse.json(
      { error: 'Could not load products.' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const b = await req.json();

    if (
      !b.name ||
      !b.sku ||
      !Number.isFinite(Number(b.price)) ||
      Number(b.price) < 0 ||
      !b.category
    ) {
      return NextResponse.json(
        { error: 'Name, SKU, price and category are required.' },
        { status: 400 }
      );
    }

    const stockMode = ['STANDARD', 'VARIANT', 'ML'].includes(b.stockMode)
      ? b.stockMode
      : 'STANDARD';

    const variants = Array.isArray(b.variants) ? b.variants : [];

    const price = Number(b.price);
    const stock = stockMode === 'VARIANT' ? 0 : Number(b.stock || 0);
    const salePrice = b.salePrice == null || b.salePrice === '' ? null : Number(b.salePrice);
    validateProductPricing(price, salePrice, stock);
    const variantData = variants.map((variant: Record<string, unknown>) => variantInput(variant, stockMode));
    validateVariantCombinations(variantData);

    for (const variant of variantData) validateProductPricing(variant.price ?? price, variant.salePrice, variant.stock);
    const categoryName = String(b.category).trim();
    const slug = categoryName.toLowerCase().replace(/[^a-z0-9]+/g, '-');

    const category = await prisma.category.upsert({
      where: { slug },
      update: {},
      create: { name: categoryName, slug },
    });

    const product = await prisma.product.create({
      data: {
        sku: String(b.sku).trim(),
        name: String(b.name).trim(),
        description: String(b.description || ''),
        price,
        salePrice,
        stock,
        stockMode,
        images: JSON.stringify(
          Array.isArray(b.images)
            ? b.images
            : [b.image || '/images/placeholder.svg']
        ),
        categoryId: category.id,
        featured: Boolean(b.featured),
        variants: { create: variantData },
      },
      include: {
        variants: true,
        category: true,
      },
    });

    return NextResponse.json({ product }, { status: 201 });
  } catch (error) {
    console.error('Product creation error:', error);

    return NextResponse.json(
      { error: error instanceof Error && !('code' in error) ? error.message : 'Could not create product. Check that SKU is unique.' },
      { status: 400 }
    );
  }
}
