'use client';

import { createContext, useContext, useState } from 'react';
import ProductImageGallery from './ProductImageGallery';

type GallerySelection = { variantId: string; image?: string };

const SelectionContext = createContext({
  images: [] as string[],
  selection: { variantId: '' } as GallerySelection,
  setSelection: (_selection: GallerySelection) => {},
});

export function ProductSelection({ children, images, initialSelection }: {
  children: React.ReactNode;
  images: string[];
  initialSelection: GallerySelection;
}) {
  const [selection, setSelection] = useState(initialSelection);
  return <SelectionContext.Provider value={{ images, selection, setSelection }}>{children}</SelectionContext.Provider>;
}

export function useProductSelection() {
  return useContext(SelectionContext);
}

export function SelectedProductGallery({ productName }: { productName: string }) {
  const { images, selection } = useProductSelection();
  const initialIndex = selection.image ? Math.max(0, images.indexOf(selection.image)) : 0;
  return <ProductImageGallery key={selection.variantId} images={images} initialIndex={initialIndex} productName={productName} />;
}
