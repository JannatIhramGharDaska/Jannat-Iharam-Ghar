import Link from 'next/link';
import { notFound } from 'next/navigation';
import SaleSection from '@/components/SaleSection';
import { saleCatalog } from '@/lib/sale-catalog';

export const dynamic = 'force-dynamic';

export default async function SalePage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { id } = await params;
  const requested = Number((await searchParams).page ?? 1);
  const page = Number.isInteger(requested) && requested > 0 && requested <= 10000 ? requested : 1;
  const [campaign] = await saleCatalog(id, page);
  if (!campaign) notFound();

  return (
    <main className="min-h-screen bg-[#080808] text-[#F5F0E6]">
      <SaleSection campaign={campaign} full />
      <nav aria-label="Sale pages" className="mx-auto flex max-w-7xl gap-5 px-4 pb-8 text-[#FFD76A]">
        {page > 1 && <Link href={'?page=' + (page - 1)}>Previous page</Link>}
        {campaign.more && <Link href={'?page=' + (page + 1)}>Next page</Link>}
      </nav>
    </main>
  );
}
