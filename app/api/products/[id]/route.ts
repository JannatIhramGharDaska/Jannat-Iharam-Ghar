
import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isAdmin } from '@/lib/auth';
import type { Prisma } from '@prisma/client';
import { validateProductPricing, variantInput } from '@/lib/variant-input';
import { duplicateActiveCombinations, validateVariantCombinations } from '@/lib/variant-options';

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_req: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    const admin = await isAdmin();

    const p = await prisma.product.findFirst({
      where: {
        id,
        ...(admin ? {} : { isArchived: false }),
      },
      include: {
        category: true,
        variants: admin ? true : { where: { active: true } },
      },
    });

    if (!p) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    return NextResponse.json({
      product: { ...p, categoryName: p.category.name },
    });
  } catch (error) {
    console.error('Product GET error:', error);
    return NextResponse.json(
      { error: 'Could not load product.' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request, { params }: RouteContext) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await params;
    const b = await req.json();

    const current = await prisma.product.findUnique({
      where: { id },
    });

    if (!current) {
      return NextResponse.json({ error: 'Product not found.' }, { status: 404 });
    }

    const stockMode = b.stockMode ?? current.stockMode;

    if (!['STANDARD', 'VARIANT', 'ML'].includes(stockMode)) {
      return NextResponse.json(
        { error: 'Invalid stock mode.' },
        { status: 400 }
      );
    }

    if (b.variants !== undefined && !Array.isArray(b.variants)) {
      return NextResponse.json(
        { error: 'Variants must be an array.' },
        { status: 400 }
      );
    }

    const variants = (b.variants as Record<string, unknown>[] | undefined)?.map((variant) => ({
      id: typeof variant.id === 'string' ? variant.id : undefined,
      data: variantInput(variant, stockMode),
      previousStock: typeof variant.previousStock === 'number' ? variant.previousStock : undefined,
    }));
    const retained = variants?.flatMap((variant) => variant.id ? [variant.id] : []);
    if (retained && new Set(retained).size !== retained.length) throw new Error('Duplicate variant ID.');

    const price = b.price === undefined ? current.price : Number(b.price);
    const salePrice = b.salePrice === undefined ? current.salePrice : b.salePrice === null ? null : Number(b.salePrice);
    const stock = b.stock === undefined ? current.stock : Number(b.stock);
    validateProductPricing(price, salePrice, stock);
    for (const variant of variants ?? []) {
      validateProductPricing(variant.data.price ?? price, variant.data.salePrice, variant.data.stock);
    }

    const updateData: Prisma.ProductUncheckedUpdateManyInput = {
      ...(b.name !== undefined ? { name: String(b.name).trim() } : {}),
      ...(b.description !== undefined
        ? { description: String(b.description) }
        : {}),
      ...(b.sku !== undefined ? { sku: String(b.sku).trim() } : {}),
      ...(b.featured !== undefined ? { featured: Boolean(b.featured) } : {}),
      ...(b.images !== undefined
        ? {
            images:
              typeof b.images === 'string'
                ? b.images
                : JSON.stringify(b.images),
          }
        : {}),
      ...(b.categoryId !== undefined
        ? { categoryId: String(b.categoryId) }
        : {}),
      ...(b.price !== undefined ? { price: Number(b.price) } : {}),
      ...(b.stock !== undefined && stock !== b.previousStock ? { stock } : {}),
      ...(b.salePrice !== undefined
        ? { salePrice: b.salePrice === null ? null : Number(b.salePrice) }
        : {}),
      ...(b.stockMode !== undefined ? { stockMode } : {}),
    };

    const product = await prisma.$transaction(async (tx) => {
      if (b.stock !== undefined && stock !== b.previousStock && typeof b.previousStock === 'number') {
        const result = await tx.product.updateMany({
          where: { id, stock: b.previousStock }, data: updateData,
        });
        if (result.count !== 1) throw new Error('Product stock changed. Reload the product and try again.');
      } else {
        await tx.product.update({ where: { id }, data: updateData });
      }
      if (variants && retained) {
        const combinations = variants.map(({ id: variantId, data }) => ({ ...data, id: variantId }));
        if (duplicateActiveCombinations(combinations).length) {
          const original = await tx.variant.findMany({ where: { productId: id, active: true } });
          validateVariantCombinations(combinations, original);
        }
        await tx.variant.updateMany({
          where: { productId: id, id: { notIn: retained } },
          data: { active: false },
        });
        for (const variant of variants) {
          if (variant.id) {
            const { stock, ...details } = variant.data;
            const stockEdited = stock !== variant.previousStock;
            const result = await tx.variant.updateMany({
              where: { id: variant.id, productId: id, ...(stockEdited && variant.previousStock !== undefined ? { stock: variant.previousStock } : {}) },
              data: { ...details, ...(stockEdited ? { stock } : {}) },
            });
            if (result.count !== 1) throw new Error('A variant changed or no longer belongs to this product. Reload and try again.');
          } else {
            await tx.variant.create({ data: { ...variant.data, productId: id } });
          }
        }
      }

      return tx.product.findUniqueOrThrow({
        where: { id },
        include: {
          variants: true,
          category: true,
        },
      });

    }, { isolationLevel: 'Serializable' });

    return NextResponse.json({ product });
  } catch (error) {
    console.error('Product update error:', error);
    return NextResponse.json(
      { error: error instanceof Error && !('code' in error) ? error.message : 'Could not update product.' },
      { status: 400 }
    );
  }
}

export async function DELETE(_req: Request, { params }: RouteContext) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await params;

    const product = await prisma.product.findUnique({
      where: { id },
      select: { id: true, isArchived: true },
    });

    if (!product) {
      return NextResponse.json(
        { error: 'Product not found.' },
        { status: 404 }
      );
    }

    const orderHistory = await prisma.orderItem.count({
      where: { productId: id },
    });

    if (orderHistory > 0) {
      await prisma.product.update({
        where: { id },
        data: {
          isArchived: true,
          featured: false,
        },
      });

      return NextResponse.json({
        success: true,
        archived: true,
        message: 'Product archived. Previous order history is preserved.',
      });
    }

    await prisma.product.delete({
      where: { id },
    });

    return NextResponse.json({
      success: true,
      archived: false,
      message: 'Product permanently deleted.',
    });
  } catch (error) {
    console.error('Product delete error:', error);
    return NextResponse.json(
      { error: 'Could not delete product.' },
      { status: 400 }
    );
  }
}
