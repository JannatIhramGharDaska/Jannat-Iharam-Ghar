import type { PricingSummary } from '@/lib/checkout-pricing';

export const pkr = (value: number) => 'PKR ' + value.toLocaleString('en-PK', { maximumFractionDigits: 2 });

function Row({ label, value }: { label: string; value: number }) {
  return <div className="flex justify-between gap-3 text-sm"><span>{label}</span><span className="whitespace-nowrap font-semibold">{value < 0 ? '− ' : ''}{pkr(Math.abs(value))}</span></div>;
}

export default function CheckoutSummary({ quote, error }: { quote?: PricingSummary; error?: string }) {
  if (error) return <p role="alert" className="text-sm text-red-300">{error}</p>;
  if (!quote) return <p role="status" className="text-sm text-[#C8B58D]">Updating order summary…</p>;
  const campaignSavings = quote.sales.reduce((sum, sale) => sum + sale.amount, 0);
  const manualSavings = Math.round((quote.saleDiscount - campaignSavings) * 100) / 100;
  return (
    <div className="space-y-3 text-[#F5E6BB]" aria-live="polite">
      {quote.progress.map((offer) => (
        <div key={offer.id} className="rounded-xl border border-[#B88932]/60 bg-[#201A10] p-3">
          <strong className="text-sm text-[#FFD76A]">{offer.name}</strong>
          {offer.message !== offer.name && <p className="text-xs">{offer.message}</p>}
          <p className="mt-1 text-xs">Add {offer.additional} more eligible {offer.additional === 1 ? 'item' : 'items'} to unlock this offer.</p>
        </div>
      ))}
      <Row label="Original subtotal" value={quote.originalSubtotal} />
      {manualSavings > 0 && <Row label="Sale discount" value={-manualSavings} />}
      {quote.sales.map((sale) => <Row key={sale.id} label={sale.name} value={-sale.amount} />)}
      {quote.quantityOffers.map((offer) => <Row key={offer.id} label={offer.name} value={-offer.amount} />)}
      {quote.couponCode && <Row label={'Coupon ' + quote.couponCode} value={-quote.couponDiscount} />}
      <Row label="Shipping" value={quote.deliveryFee} />
      {quote.codFee > 0 && <Row label="Cash on Delivery fee" value={quote.codFee} />}
      <div className="border-t border-[#B88932]/40 pt-3 font-bold text-[#FFD76A]"><Row label="Total payable" value={quote.total} /></div>
      <Row label="Total savings" value={quote.savings} />
    </div>
  );
}
