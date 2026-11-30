import Link from 'next/link';
import ProductCard from '@/components/ProductCard';
import SaleCountdown from '@/components/SaleCountdown';
import type { SaleSectionData } from '@/lib/sale-catalog';

export default function SaleSection({ campaign, full = false }: { campaign: SaleSectionData; full?: boolean }) {
  const { offer, settings, products } = campaign;
  return (
    <section className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <div className="overflow-hidden rounded-2xl border border-[#B88932]/50 bg-[#15120E]">
        {settings.banner && <img src={settings.banner} alt="" className="max-h-64 w-full object-cover" />}
        <div className="space-y-3 p-5 sm:p-8">
          {settings.badge && <span className="inline-block rounded-full border border-[#B88932] px-3 py-1 text-xs font-semibold text-[#FFD76A]">{settings.badge}</span>}
          {full ? <h1 className="text-3xl font-bold text-[#FFD76A]">{offer.name}</h1> : <h2 className="text-3xl font-bold text-[#FFD76A]">{offer.name}</h2>}
          {settings.subtitle && <p className="font-semibold">{settings.subtitle}</p>}
          {offer.message && <p className="whitespace-pre-line text-sm text-[#D9CDB4]">{offer.message}</p>}
          {settings.countdown && offer.endsAt && <SaleCountdown end={offer.endsAt.toISOString()} />}
          {!full && <Link className="inline-block rounded-lg border border-[#B88932] px-4 py-2 font-semibold text-[#FFD76A]" href={'/sale/' + offer.id}>{settings.button || 'View All Sale Products'}</Link>}
        </div>
      </div>
      {products.length ? (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
          {products.map((product) => <ProductCard key={product.id} product={product} />)}
        </div>
      ) : <p className="mt-4 text-sm text-[#D9CDB4]">No products are available in this sale.</p>}
    </section>
  );
}
