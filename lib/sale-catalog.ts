import { prisma } from '@/lib/prisma';
import { activePromotions, saleSettings } from '@/lib/promotions';
import { catalogProduct } from '@/lib/storefront-product';

export async function saleCatalog(campaignId?: string, page = 1, promotions = activePromotions(prisma)) {
  const campaigns = (await promotions).filter((offer) => offer.kind === 'SALE');
  const selected = campaigns.filter((offer) => campaignId ? offer.id === campaignId : saleSettings(offer).homepage)
    .sort((a, b) => saleSettings(a).order - saleSettings(b).order);
  const take = campaignId ? 24 : 8;

  return Promise.all(selected.map(async (offer) => {
    const settings = saleSettings(offer);
    const products = await prisma.product.findMany({
      where: {
        isArchived: false,
        OR: [{ id: { in: offer.productIds } }, { categoryId: { in: offer.categoryIds } }],
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * take,
      take: take + 1,
      include: { category: { select: { name: true } }, variants: { orderBy: { id: 'asc' } } },
    });

    return {
      offer, settings,
      more: products.length > take,
      products: products.slice(0, take).map((product) => ({
        id: product.id, name: product.name, sku: product.sku, categoryName: product.category.name,
        ...catalogProduct(product, campaigns),
      })),
    };
  }));
}

export type SaleSectionData = Awaited<ReturnType<typeof saleCatalog>>[number];
