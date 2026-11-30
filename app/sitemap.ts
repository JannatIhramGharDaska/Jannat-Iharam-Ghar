import type { MetadataRoute } from 'next';
import { prisma } from '@/lib/prisma';
import { absoluteUrl, categoryPath, productPath } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, categories] = await Promise.all([
    prisma.product.findMany({
      where: { isArchived: false },
      select: { id: true, updatedAt: true },
    }),
    prisma.category.findMany({ select: { name: true }, orderBy: { name: 'asc' } }),
  ]);

  return [
    { url: absoluteUrl('/'), changeFrequency: 'weekly', priority: 1 },
    { url: absoluteUrl('/shop'), changeFrequency: 'daily', priority: 0.9 },
    ...categories.map(({ name }) => ({
      url: absoluteUrl(categoryPath(name)),
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
    ...products.map(({ id, updatedAt }) => ({
      url: absoluteUrl(productPath(id)),
      lastModified: updatedAt,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ];
}
