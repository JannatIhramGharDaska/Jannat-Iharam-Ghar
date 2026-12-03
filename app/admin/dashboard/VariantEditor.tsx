'use client';

import { useRef } from 'react';
import PromotionImage from './PromotionImage';
import { readImages } from '@/lib/variant';
import { normalizeColorHex, readVariantColor } from '@/lib/variant-options';

export type VariantDraft = {
  id?: string;
  draftId?: string;
  name: string;
  color?: string | null;
  colorName?: string;
  colorHex?: string;
  size?: string | null;
  price: string | number | null;
  salePrice?: string | number | null;
  stock: string | number;
  sizeMl?: string | number | null;
  images: string;
  imageUrls?: string;
  active: boolean;
  independentStock?: boolean;
};

const blank: VariantDraft = { name: '', price: '', stock: '0', images: '[]', active: true };
const inputStyle = 'mt-1 w-full rounded border border-[#765629] bg-[#171717] p-2 text-[#F5E6BB]';

export function variantPayload(variants: VariantDraft[], original: VariantDraft[] = []) {
  return variants.map(({ draftId, colorName, imageUrls, ...variant }) => {
    const color = colorName ?? readVariantColor(variant.color).name;
    return {
      ...variant,
      color: colorName ?? variant.color,
      name: variant.name.trim() || (!variant.id && variant.size?.trim() && color.trim() ? `${color.trim()} / ${variant.size.trim()}` : ''),
      images: imageUrls === undefined ? readImages(variant.images) : imageUrls.split('\n').map((url) => url.trim()).filter(Boolean),
      previousStock: original.find((item) => item.id === variant.id)?.stock,
    };
  });
}

export default function VariantEditor({ variants, onChange, stockMode = 'STANDARD' }: {
  variants: VariantDraft[];
  onChange: (variants: VariantDraft[]) => void;
  stockMode?: string;
}) {
  const current = useRef(variants);
  current.current = variants;
  return (
    <fieldset className="min-w-0 space-y-3 rounded-xl border border-[#765629] bg-[#201A10] p-4 text-[#F5E6BB] sm:col-span-2">
      <legend className="px-2 font-bold text-[#FFD76A]">Product variants</legend>
      <button type="button" className="rounded border border-[#765629] px-3 py-1" onClick={() => onChange([...variants, { ...blank, draftId: crypto.randomUUID() }])}>Add Variant</button>
      {variants.length === 0 && <p className="text-sm">This product has no variants.</p>}
      {variants.map((variant, index) => {
        const rowId = variant.id ?? variant.draftId;
        const update = (patch: Partial<VariantDraft>) => onChange(current.current.map((item, i) => i === index ? { ...item, ...patch } : item));
        const shared = variant.independentStock === false && stockMode !== 'VARIANT';
        const color = readVariantColor(variant.color);
        const colorName = variant.colorName ?? color.name;
        const hex = variant.colorHex ?? color.hex ?? '';
        const imageUrls = variant.imageUrls ?? readImages(variant.images).join('\n');
        const generatedName = !variant.id && colorName.trim() && variant.size?.trim() ? `${colorName.trim()} / ${variant.size.trim()}` : '';
        return (
          <div key={rowId} className="space-y-3 rounded border border-[#765629] p-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {([
                ['name', 'Name', 'text'], ['size', 'Size', 'text'],
                ['price', 'Regular price (PKR)', 'number'], ['salePrice', 'Sale price (PKR)', 'number'],
                ['stock', shared ? 'Stock (enter to use independent inventory)' : 'Stock quantity', 'number'],
                ...(stockMode === 'ML' || variant.sizeMl != null ? [['sizeMl', 'Volume (ml)', 'number']] : []),
              ] as [keyof VariantDraft, string, string][]).map(([field, label, type]) => (
                <label key={field} className="text-sm">
                  {label}
                  <input className={inputStyle} type={type} min={type === 'number' ? 0 : undefined}
                    step={field === 'stock' ? 1 : '0.01'} required={field === 'name' && !generatedName}
                    placeholder={field === 'name' ? generatedName : field === 'price' ? 'Uses product price if empty' : undefined}
                    value={field === 'stock' && shared ? '' : String(variant[field] ?? '')}
                    onChange={(event) => update({
                      [field]: event.target.value,
                      ...(field === 'stock' && shared ? { independentStock: true } : {}),
                    })} />
                </label>
              ))}
              <label className="text-sm">
                Color name
                <input className={inputStyle} value={colorName} onChange={(event) => update({
                  colorName: event.target.value, colorHex: event.target.value.trim() ? hex : '',
                })} />
              </label>
              <div className="flex items-end gap-2">
                <label className="min-w-0 flex-1 text-sm">
                  Hex color (optional)
                  <input className={inputStyle} value={hex} placeholder="#000000" pattern="#[0-9a-fA-F]{6}"
                    onChange={(event) => update({ colorHex: event.target.value })} />
                </label>
                <input aria-label="Pick swatch color" type="color" className="h-10 w-11 shrink-0 cursor-pointer rounded border border-[#765629] bg-[#171717] p-1"
                  value={normalizeColorHex(hex) ?? '#000000'} onChange={(event) => update({ colorHex: event.target.value })} />
              </div>
              <label className="text-sm sm:col-span-2">
                Image URLs (one per line)
                <textarea className={inputStyle} rows={2} value={imageUrls}
                  onChange={(event) => update({ imageUrls: event.target.value })} />
              </label>
            </div>
            <PromotionImage slot="variant-image" onUpload={(url) => {
              if (!current.current.some((item) => (item.id ?? item.draftId) === rowId)) return;
              onChange(current.current.map((item) => {
                if ((item.id ?? item.draftId) !== rowId) return item;
                const previous = item.imageUrls ?? readImages(item.images).join('\n');
                return { ...item, imageUrls: [previous.trimEnd(), url].filter(Boolean).join('\n') };
              }));
            }} />
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label><input type="checkbox" checked={variant.active} onChange={(event) => update({ active: event.target.checked })} /> Active</label>
              {colorName.trim() && (
                <button type="button" className="rounded border border-[#765629] px-2 py-1 text-[#FFD76A]" onClick={() => onChange([
                  ...current.current,
                  { ...blank, draftId: crypto.randomUUID(), color: colorName.trim(), colorHex: hex, price: variant.price, imageUrls, independentStock: true },
                ])}>Add size for {colorName.trim()}</button>
              )}
              <button type="button" className="underline" onClick={() => onChange([...variants, { ...variant, id: undefined, draftId: crypto.randomUUID(), name: variant.name + ' (copy)', stock: shared ? '0' : variant.stock, independentStock: true }])}>Duplicate</button>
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
