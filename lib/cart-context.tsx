'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';

export interface CartItem {
  id: string;
  productId: string;
  sku: string;
  name: string;
  category?: string;
  price: number;
  image: string;
  variant?: string;
  variantId?: string;
  quantity: number;
}

interface CartContextType {
  cart: CartItem[];
  addToCart: (item: CartItem) => void;
  removeFromCart: (id: string) => void;
  updateQuantity: (id: string, delta: number) => void;
  clearCart: () => void;
  buyNowItem: CartItem | null;
  setBuyNowItem: (item: CartItem) => void;
  clearBuyNowItem: () => void;
  cartSubtotal: number;
  deliveryFee: number;
  cartTotal: number;
}

const CartContext = createContext<CartContextType | undefined>(undefined);
const buyNowStorageKey = 'jannat_buy_now';

function isSavedBuyNowItem(value: unknown): value is CartItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<CartItem>;
  return typeof item.id === 'string' && typeof item.productId === 'string' && !!item.productId &&
    typeof item.sku === 'string' && typeof item.name === 'string' && typeof item.image === 'string' &&
    typeof item.price === 'number' && Number.isFinite(item.price) &&
    typeof item.quantity === 'number' && Number.isInteger(item.quantity) && item.quantity > 0 &&
    (item.variantId === undefined || typeof item.variantId === 'string') &&
    (item.variant === undefined || typeof item.variant === 'string');
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [buyNowItem, setBuyNowSelection] = useState<CartItem | null>(null);

  const deliveryFee = 200;

  useEffect(() => {
    const saved = localStorage.getItem('jannat_cart');
    if (saved) {
      try {
        setCart(JSON.parse(saved));
      } catch {
        // Ignore invalid saved cart data.
      }
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('jannat_cart', JSON.stringify(cart));
  }, [cart]);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(buyNowStorageKey) ?? 'null');
      if (isSavedBuyNowItem(saved)) setBuyNowSelection(saved);
    } catch {
      // An unavailable session store does not prevent in-memory Buy Now checkout.
    }
  }, []);

  const setBuyNowItem = (item: CartItem) => {
    setBuyNowSelection(item);
    try { sessionStorage.setItem(buyNowStorageKey, JSON.stringify(item)); } catch { /* Keep the in-memory selection. */ }
  };

  const addToCart = (item: CartItem) => {
    setCart((prev) => {
      const existing = prev.find(
        (i) => i.productId === item.productId && (i.variantId || i.variant) === (item.variantId || item.variant)
      );

      if (existing) {
        return prev.map((i) =>
          i.productId === item.productId && (i.variantId || i.variant) === (item.variantId || item.variant)
            ? { ...i, quantity: i.quantity + item.quantity }
            : i
        );
      }

      return [...prev, item];
    });
  };

  const removeFromCart = (id: string) => {
    setCart((prev) => prev.filter((item) => item.id !== id));
  };

  const updateQuantity = (id: string, delta: number) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          const newQty = item.quantity + delta;
          return newQty > 0 ? { ...item, quantity: newQty } : item;
        }
        return item;
      })
    );
  };

  const clearCart = () => setCart([]);
  const clearBuyNowItem = () => {
    setBuyNowSelection(null);
    try { sessionStorage.removeItem(buyNowStorageKey); } catch { /* The in-memory selection is cleared. */ }
  };

  const cartSubtotal = cart.reduce(
    (acc, item) => acc + item.price * item.quantity,
    0
  );

  const cartTotal = cartSubtotal > 0 ? cartSubtotal + deliveryFee : 0;

  return (
    <CartContext.Provider
      value={{
        cart,
        addToCart,
        removeFromCart,
        updateQuantity,
        clearCart,
        buyNowItem,
        setBuyNowItem,
        clearBuyNowItem,
        cartSubtotal,
        deliveryFee,
        cartTotal,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export const useCart = () => {
  const context = useContext(CartContext);

  if (!context) {
    throw new Error('useCart must be used within CartProvider');
  }

  return context;
}