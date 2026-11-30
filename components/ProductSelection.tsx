'use client';

import { createContext, useContext, useState } from 'react';
import ProductImageGallery from './ProductImageGallery';

const SelectionContext = createContext({
  images: [] as string[],
  setImages: (_images: string[]) => {},
});

export function ProductSelection({ children, initialImages }: { children: React.ReactNode; initialImages: string[] }) {
  const [images, setImages] = useState(initialImages);
  return <SelectionContext.Provider value={{ images, setImages }}>{children}</SelectionContext.Provider>;
}

export function useProductSelection() {
  return useContext(SelectionContext);
}

export function SelectedProductGallery({ productName }: { productName: string }) {
  const { images } = useProductSelection();
  return <ProductImageGallery key={images.join('|')} images={images} productName={productName} />;
}
