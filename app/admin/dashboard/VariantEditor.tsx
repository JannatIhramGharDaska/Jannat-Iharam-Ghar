'use client';

import { useId, useRef } from 'react';
import PromotionImage from './PromotionImage';
import { readImages } from '@/lib/variant';

export type VariantDraft = {
  id?: string;
  name: string;
  color?: string | null;
  size?: string | null;
  price: string | number | null;
  salePrice?: string | number | null;
  stock: string | number;
  sizeMl?: string | number | null;
  images: string;
  active: boolean;
  independentStock?: boolean;
};

const blank: VariantDraft = { name: '', price: '', stock: '0', images: '[]', active: true };
const inputStyle = 'mt-1 w-full rounded border border-[#765629] bg-[#171717] p-2 text-[#F5E6BB]';

export function variantPayload(variants: VariantDraft[], original: VariantDraft[] = []) {
  return variants.map((variant) => ({
    ...variant,
    images: readImages(variant.images),
    previousStock: original.find((item) => item.id === variant.id)?.stock,
  }));
}

export default function VariantEditor({ variants, onChange, stockMode = 'STANDARD' }: {
  variants: VariantDraft[];
  onChange: (variants: VariantDraft[]) => void;
  stockMode?: string;
}) {
  const id = useId();
  const current = useRef(variants);
  current.current = variants;
  return (
    <fieldset className="min-w-0 space-y-3 rounded-xl border border-[#765629] bg-[#201A10] p-4 text-[#F5E6BB] sm:col-span-2">
      <legend className="px-2 font-bold text-[#FFD76A]">Product variants</legend>
      <button type="button" className="rounded border border-[#765629] px-3 py-1" onClick={() => onChange([...variants, { ...blank }])}>Add Variant</button>
      {variants.length === 0 && <p className="text-sm">This product has no variants.</p>}
      {variants.map((variant, index) => {
        const update = (patch: Partial<VariantDraft>) => onChange(current.current.map((item, i) => i === index ? { ...item, ...patch } : item));
        const shared = variant.independentStock === false && stockMode !== 'VARIANT';
        return (
          <div key={variant.id ?? id + index} className="space-y-3 rounded border border-[#765629] p-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {([
                ['name', 'Name', 'text'], ['color', 'Color', 'text'], ['size', 'Size', 'text'],
                ['price', 'Regular price (PKR)', 'number'], ['salePrice', 'Sale price (PKR)', 'number'],
                ['stock', shared ? 'Stock (enter to use independent inventory)' : 'Stock quantity', 'number'],
                ...(stockMode === 'ML' || variant.sizeMl != null ? [['sizeMl', 'Volume (ml)', 'number']] : []),
              ] as [keyof VariantDraft, string, string][]).map(([field, label, type]) => (
                <label key={field} className="text-sm">
                  {label}
                  <input className={inputStyle} type={type} min={type === 'number' ? 0 : undefined}
                    step={field === 'stock' ? 1 : '0.01'} required={field === 'name' || (field === 'price' && !variant.id)}
                    value={field === 'stock' && shared ? '' : String(variant[field] ?? '')}
                    onChange={(event) => update({
                      [field]: event.target.value,
                      ...(field === 'stock' && shared ? { independentStock: true } : {}),
                    })} />
                </label>
              ))}
              <label className="text-sm sm:col-span-2">
                Image URL
                <input className={inputStyle} value={readImages(variant.images)[0] ?? ''}
                  onChange={(event) => update({ images: JSON.stringify([event.target.value, ...readImages(variant.images).slice(1)]) })} />
              </label>
            </div>
              <PromotionImage slot="variant-image" onUpload={(url) => update({ images: JSON.stringify([url, ...readImages(variant.images).slice(1)]) })} />
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label><input type="checkbox" checked={variant.active} onChange={(event) => update({ active: event.target.checked })} /> Active</label>
              <button type="button" className="underline" onClick={() => onChange([...variants, { ...variant, id: undefined, name: variant.name + ' (copy)', stock: shared ? '0' : variant.stock, independentStock: true }])}>Duplicate</button>
              <button type="button" className="underline" disabled={!!variant.id && !variant.active}
                onClick={() => {
                  if (!window.confirm(variant.id ? 'Archive this variant?' : 'Remove this unsaved variant?')) return;
                  if (variant.id) update({ active: false });
                  else onChange(variants.filter((_, i) => i !== index));
                }}>{variant.id ? 'Archive' : 'Remove'}</button>
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}
