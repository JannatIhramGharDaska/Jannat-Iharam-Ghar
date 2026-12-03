const colorPrefix = 'jig-color:v1:';

export function normalizeColorHex(value: string) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : null;
}

export function readVariantColor(value?: string | null): { name: string; hex: string | null } {
  const text = value?.trim() ?? '';
  if (text.startsWith(colorPrefix)) {
    const [hex, ...parts] = text.slice(colorPrefix.length).split(':');
    const name = parts.join(':').trim();
    const normalized = normalizeColorHex(hex);
    if (normalized && name) return { name, hex: normalized };
  }
  return { name: text, hex: null };
}

export function encodeVariantColor(name: string, hex?: string | null) {
  const label = name.trim();
  if (!hex) return label || null;
  const normalized = normalizeColorHex(hex.trim());
  if (!label || !normalized) throw new Error('A swatch needs a color name and a six-digit hex code.');
  return `${colorPrefix}${normalized}:${label}`;
}

export function variantOptionKey(value?: string | null) {
  return value?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
}

type VariantOptions = { color?: string | null; size?: string | null; sizeMl?: number | null };

export function variantColorKey(variant: VariantOptions) {
  return variantOptionKey(readVariantColor(variant.color).name);
}

function optionPair(variant: VariantOptions) {
  return JSON.stringify([variantColorKey(variant), variantOptionKey(variant.size)]);
}

export function variantOptionMode(variants: VariantOptions[]) {
  const colors = variants.every((variant) => !!variantColorKey(variant));
  const sizes = variants.every((variant) => !!variantOptionKey(variant.size));
  if (!variants.length || variants.some((variant) =>
    variant.sizeMl != null || !!variantColorKey(variant) !== colors || !!variantOptionKey(variant.size) !== sizes
  ) || new Set(variants.map(optionPair)).size !== variants.length) return;
  if (colors || sizes) return { colors, sizes };
}

type SavedVariant = VariantOptions & { active: boolean; id?: string };

export function duplicateActiveCombinations(variants: SavedVariant[]) {
  const groups = new Map<string, SavedVariant[]>();
  for (const variant of variants) {
    if (!variant.active || !variantColorKey(variant) || !variantOptionKey(variant.size)) continue;
    const key = optionPair(variant);
    const group = groups.get(key) ?? [];
    group.push(variant);
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

export function validateVariantCombinations(variants: SavedVariant[], original: SavedVariant[] = []) {
  const originalById = new Map(original.filter((variant) => variant.active).map((variant) => [variant.id, variant]));
  for (const group of duplicateActiveCombinations(variants)) {
    if (group.every((variant) => {
      const existing = variant.id && originalById.get(variant.id);
      return existing && optionPair(existing) === optionPair(variant);
    })) continue;
    const [variant] = group;
    throw new Error(`Duplicate active combination: ${readVariantColor(variant.color).name} / ${variant.size}.`);
  }
}
