'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';

export interface CartItem {
  id: string;
  productId: string;
  sku: string;
  name: string;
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

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [buyNowItem, setBuyNowItem] = useState<CartItem | null>(null);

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
  const clearBuyNowItem = () => setBuyNowItem(null);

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