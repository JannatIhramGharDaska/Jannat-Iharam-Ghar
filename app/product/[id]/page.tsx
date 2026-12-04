
import type { Metadata } from 'next';
import { prisma } from '@/lib/prisma';
import { absoluteUrl, categoryPath, productPath, serializeJsonLd } from '@/lib/seo';
import { notFound } from 'next/navigation';
import ProductPurchase from '@/components/ProductPurchase';
import ProductCard from '@/components/ProductCard';
import { ProductSelection, SelectedProductGallery } from '@/components/ProductSelection';
import { activePromotions, applies, offerMessage, quantitySettings } from '@/lib/promotions';
import { readImages } from '@/lib/variant';
import { catalogProduct, storefrontPricing } from '@/lib/storefront-product';
import Link from 'next/link';
import { ArrowLeft, ShieldCheck, Truck, Star } from 'lucide-react';
import styles from './related-products.module.css';

type ProductPageProps = { params: Promise<{ id: string }> };

const getProduct = (id: string) =>
  prisma.product.findUnique({
    where: { id },
    include: { category: true, variants: { orderBy: { id: 'asc' } } },
  });

export async function generateMetadata({ params }: ProductPageProps): Promise<Metadata> {
  const { id } = await params;
  const product = await prisma.product.findUnique({
    where: { id },
    select: { id: true, name: true, description: true, isArchived: true },
  });
  if (!product) notFound();

  const url = absoluteUrl(productPath(product.id));
  return {
    title: product.name,
    description: product.description,
    alternates: { canonical: url },
    openGraph: {
      type: 'website',
      url,
      title: product.name,
      description: product.description,
      siteName: 'Jannat Ihram Ghar',
      locale: 'en_PK',
    },
    robots: { index: !product.isArchived, follow: true },
  };
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { id } = await params;
  const p = await getProduct(id);
  if (!p) notFound();

  const [reviews, relatedRows, promotions] = await Promise.all([
    prisma.review.findMany({
      where: {
        productId: p.id,
        status: 'Approved',
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        rating: true,
        comment: true,
        createdAt: true,
        orderItem: {
          select: {
            order: {
              select: { customerName: true },
            },
          },
        },
      },
    }),
    prisma.product.findMany({
      where: { categoryId: p.categoryId, isArchived: false, id: { not: p.id } },
      select: {
        id: true, sku: true, name: true, categoryId: true, price: true,
        salePrice: true, stock: true, stockMode: true, images: true,
        variants: { orderBy: { id: 'asc' } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    }),
    activePromotions(prisma),
  ]);

  const averageRating = reviews.length
    ? reviews.reduce((sum, review) => sum + review.rating, 0) /
      reviews.length
    : null;

  let productImages: string[] = [];

  try {
    const parsed: unknown = JSON.parse(p.images || '[]');

    if (Array.isArray(parsed)) {
      productImages = parsed.filter(
        (image): image is string =>
          typeof image === 'string' && image.trim() !== ''
      );
    }
  } catch {
    productImages = [];
  }

  const saleCampaigns = promotions.filter((offer) => offer.kind === 'SALE');
  const relatedProducts = relatedRows
    .map((row) => ({ id: row.id, sku: row.sku, name: row.name, ...catalogProduct(row, saleCampaigns) }))
    .sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0))
    .slice(0, 8);
  const campaigns = p.isArchived ? [] : saleCampaigns;
  const offers = p.isArchived ? [] : promotions.filter((offer) => offer.kind === 'QUANTITY' && applies(offer, p));
  const productPricing = storefrontPricing(p, campaigns, undefined, p.variants.length > 0);
  const variants = p.variants.filter((variant) => variant.active).map((variant) => ({
    ...variant, ...storefrontPricing(p, campaigns, variant),
    images: readImages(variant.images),
  }));
  const first = variants.find((variant) => variant.stock > 0) ?? variants[0];
  const galleryImages = [...new Set([...productImages, ...variants.flatMap((variant) => variant.images)])];
  const displayPrice = first
    ? first.salePrice ?? first.price ?? p.price
    : productPricing.salePrice ?? p.price;
  const inStock = (first?.stock ?? productPricing.stock) > 0;

  return (
    <main className="min-h-screen bg-[#080808] text-[#F5F0E6]">
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-8 lg:py-10">

        {!p.isArchived && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: serializeJsonLd({
                '@context': 'https://schema.org',
                '@type': 'Product',
                url: absoluteUrl(productPath(p.id)),
                name: p.name,
                description: p.description,
                sku: p.sku,
                category: p.category.name,
                offers: {
                  '@type': 'Offer',
                  url: absoluteUrl(productPath(p.id)),
                  priceCurrency: 'PKR',
                  price: displayPrice,
                  availability: inStock
                    ? 'https://schema.org/InStock'
                    : 'https://schema.org/OutOfStock',
                },
              }),
            }}
          />
        )}
        {/* Breadcrumb */}
        <div className="mb-4 sm:mb-6">
          <Link
            href="/shop"
            className="inline-flex items-center gap-2 text-sm text-[#FFD76A] hover:text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Shop
          </Link>
        </div>

        {/* Product Details */}
        <ProductSelection key={p.id} images={galleryImages} initialSelection={{ variantId: first?.id ?? '', image: first?.images[0] }}>
        <div className="grid gap-5 md:grid-cols-2 md:items-start md:gap-8 lg:gap-12">

          {/* Product Gallery */}
          <div className="min-w-0 rounded-2xl border border-[#B88932]/40 bg-[#141414] p-2 shadow-[0_10px_40px_rgba(0,0,0,0.45)] sm:p-3">
            <SelectedProductGallery productName={p.name} />
          </div>

          {/* Product Information */}
          <section className="min-w-0 space-y-4 sm:space-y-5">

            <div className="space-y-3">
              <p className="text-xs sm:text-sm font-semibold uppercase tracking-[0.15em] text-[#E8C46A]">
                {p.category.name}
                <span className="mx-2 text-[#777777]">•</span>
                SKU: {p.sku}
              </p>

              <h1 className="text-2xl font-bold leading-tight text-transparent bg-clip-text bg-gradient-to-r from-[#FFF0A5] via-[#E9BA49] to-[#C58A22] sm:text-3xl lg:text-4xl">
                {p.name}
              </h1>

              {averageRating !== null ? (
                <a
                  href="#customer-reviews"
                  className="inline-flex flex-wrap items-center gap-2 text-sm hover:opacity-80 transition-opacity"
                >
                  <span
                    className="flex items-center gap-0.5 text-[#FFD45C]"
                    aria-label={`${averageRating.toFixed(1)} out of 5 stars`}
                  >
                    {Array.from({ length: 5 }, (_, i) => (
                      <Star
                        key={i}
                        className={`w-4 h-4 ${
                          i < Math.round(averageRating)
                            ? 'fill-current'
                            : ''
                        }`}
                      />
                    ))}
                  </span>
                  <span className="font-semibold text-[#F5E4B6]">
                    {averageRating.toFixed(1)} / 5
                  </span>
                  <span className="text-[#AAA39A]">
                    ({reviews.length} reviews)
                  </span>
                </a>
              ) : (
                <p className="text-xs text-[#AAA39A]">
                  No reviews yet
                </p>
              )}
            </div>

            {p.isArchived ? <p>This product is no longer available.</p> : (
              <div className="rounded-2xl border border-[#B88932]/35 bg-[#141414] p-3 sm:p-5">
                <ProductPurchase product={{
                  id: p.id, sku: p.sku, name: p.name, categoryName: p.category.name, ...productPricing,
                  legacyVariantPicker: p.stockMode === 'ML' || ['ittar', 'wallet', 'wallets'].includes(p.category.name.toLowerCase()),
                  images: productImages.length ? productImages : ['/images/placeholder.svg'], variants,
                  offers: offers.map((offer) => {
                    const settings = quantitySettings(offer);
                    return { id: offer.id, name: offer.name, message: offerMessage(offer), threshold: settings.minimum + settings.reward, allowOffers: offer.allowOffers };
                  }),
                }} />
              </div>
            )}

            <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#C9C1B4] sm:text-base">
              {p.description}
            </p>

            {/* Trust Features */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex items-center gap-3 rounded-xl border border-[#4D3B23] bg-[#131313] p-4">
                <ShieldCheck className="w-6 h-6 text-[#FFD76A] shrink-0" />
                <span className="text-xs text-[#D6CBB7]">
                  Quality Products
                </span>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-[#4D3B23] bg-[#131313] p-4">
                <Truck className="w-6 h-6 text-[#FFD76A] shrink-0" />
                <span className="text-xs text-[#D6CBB7]">
                  Delivery Across Pakistan
                </span>
              </div>
            </div>
          </section>
        </div>
        </ProductSelection>

        {/* Customer Reviews */}
        <section
          id="customer-reviews"
          className="mt-16 pt-10 border-t border-[#B88932]/40 scroll-mt-28"
        >
          <div className="space-y-3 mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-[#FFF0A5] via-[#E9BA49] to-[#C58A22]">
              Customer Reviews
            </h2>

            {averageRating !== null ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[#FFD45C] text-xl">
                  {'★'.repeat(Math.round(averageRating))}
                  {'☆'.repeat(5 - Math.round(averageRating))}
                </span>

                <span className="text-[#E5D6B8] text-sm">
                  {averageRating.toFixed(1)} out of 5
                  {' · '}
                  {reviews.length} verified{' '}
                  {reviews.length === 1 ? 'review' : 'reviews'}
                </span>
              </div>
            ) : (
              <p className="text-sm text-[#AAA39A]">
                No reviews yet. Reviews from verified customers
                will appear here after approval.
              </p>
            )}
          </div>

          {reviews.length > 0 && (
            <div className="grid md:grid-cols-2 gap-5">
              {reviews.map((review) => (
                <article
                  key={review.id}
                  className="rounded-2xl border border-[#765A30]/50 bg-[#151515] p-5 sm:p-6 space-y-3 shadow-[0_10px_30px_rgba(0,0,0,0.25)]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span
                      className="text-[#FFD45C] text-lg tracking-wide"
                      aria-label={`${review.rating} out of 5 stars`}
                    >
                      {'★'.repeat(review.rating)}
                      {'☆'.repeat(5 - review.rating)}
                    </span>

                    <span className="text-[10px] font-bold uppercase tracking-wide text-[#F3D27A] border border-[#B88932]/40 rounded-full px-3 py-1">
                      Verified Purchase
                    </span>
                  </div>

                  <p className="text-sm font-bold text-[#F7E8C3]">
                    {review.orderItem.order.customerName}
                  </p>

                  <p className="text-sm text-[#D0C7B9] whitespace-pre-wrap break-words leading-relaxed">
                    {review.comment}
                  </p>

                  <p className="text-xs text-[#918B83]">
                    {review.createdAt.toLocaleDateString('en-PK', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                      timeZone: 'Asia/Karachi',
                    })}
                  </p>
                </article>
              ))}
            </div>
          )}
        </section>

        {relatedProducts.length > 0 && (
          <section aria-labelledby="related-products-heading" className="mt-10 border-t border-[#B88932]/40 pt-6 sm:mt-14">
            <div className="mb-3 flex items-baseline justify-between gap-2 sm:mb-4">
              <h2 id="related-products-heading" className="text-lg font-bold text-[#F3D27A] sm:text-2xl">
                You May Also Like
              </h2>
              <Link
                href={categoryPath(p.category.name)}
                className="shrink-0 rounded px-1 py-2 text-sm font-semibold text-[#FFD76A] hover:text-white focus-visible:outline focus-visible:outline-[#FFD76A]"
              >
                View All <span aria-hidden="true">→</span>
              </Link>
            </div>
            <ul className={styles.track}>
              {relatedProducts.map((product) => (
                <li key={product.id} className={styles.card}>
                  <ProductCard product={product} compact />
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  );
}
