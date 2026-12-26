"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { CartItem, Product } from "@/types";
import { useAuth } from "@/lib/authContext";
import { addToUserCart, fetchUserCart, saveUserCart } from "@/lib/api";
import { trackAddToCart } from "@/lib/metaPixel";

export interface CartVariant {
  selectedSize?: string;
  selectedColor?: string;
}

interface CartContextValue {
  items: CartItem[];
  cartLoading: boolean;
  itemCount: number;
  mrpTotal: number;
  subtotal: number;
  shippingFee: number;
  totalAmount: number;
  totalSavings: number;
  cartShaking: boolean;
  addToCart: (
    product: Product,
    qty?: number,
    onAdded?: () => void,
    sourceEl?: HTMLElement | null,
    variant?: CartVariant
  ) => void;
  updateQuantity: (productId: string, qty: number, variant?: CartVariant) => void;
  removeFromCart: (productId: string, variant?: CartVariant) => void;
  clearCart: () => void;
}

const CartContext = createContext<CartContextValue | null>(null);

function sameLineItem(
  item: CartItem,
  productId: string,
  variant?: CartVariant
): boolean {
  return (
    item.product.id === productId &&
    (item.selectedSize || "") === (variant?.selectedSize || "") &&
    (item.selectedColor || "") === (variant?.selectedColor || "")
  );
}

function launchFlyToCartAnimation(
  imageSrc: string,
  sourceEl: HTMLElement | null | undefined,
  onArrive: () => void
) {
  if (typeof window === "undefined" || typeof document === "undefined") {
    onArrive();
    return;
  }

  const targetEl = document.getElementById("bkart-nav-cart-btn");
  if (!sourceEl || !targetEl) {
    onArrive();
    return;
  }

  const sourceRect = sourceEl.getBoundingClientRect();
  const targetRect = targetEl.getBoundingClientRect();

  const startSize = Math.min(84, Math.max(48, sourceRect.width * 0.45));
  const startX = sourceRect.left + sourceRect.width / 2 - startSize / 2;
  const startY = sourceRect.top + sourceRect.height / 2 - startSize / 2;

  const endX = targetRect.left + targetRect.width / 2 - startSize / 2;
  const endY = targetRect.top + targetRect.height / 2 - startSize / 2;

  const flyer = document.createElement("img");
  flyer.src =
    imageSrc ||
    "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=400&q=80";
  flyer.alt = "";
  flyer.style.position = "fixed";
  flyer.style.left = `${startX}px`;
  flyer.style.top = `${startY}px`;
  flyer.style.width = `${startSize}px`;
  flyer.style.height = `${startSize}px`;
  flyer.style.objectFit = "cover";
  flyer.style.borderRadius = "12px";
  flyer.style.border = "2px solid #FFE500";
  flyer.style.boxShadow = "0 12px 24px rgba(0,0,0,0.22)";
  flyer.style.zIndex = "9999";
  flyer.style.pointerEvents = "none";

  document.body.appendChild(flyer);

  const deltaX = endX - startX;
  const deltaY = endY - startY;

  const anim = flyer.animate(
    [
      {
        transform: "translate(0px, 0px) scale(1) rotate(0deg)",
        opacity: 1,
      },
      {
        transform: `translate(${deltaX * 0.35}px, ${Math.min(deltaY * 0.35, -55)}px) scale(0.84) rotate(-8deg)`,
        opacity: 0.98,
        offset: 0.35,
      },
      {
        transform: `translate(${deltaX * 0.72}px, ${deltaY * 0.72 - 18}px) scale(0.48) rotate(-4deg)`,
        opacity: 0.88,
        offset: 0.72,
      },
      {
        transform: `translate(${deltaX}px, ${deltaY}px) scale(0.16) rotate(0deg)`,
        opacity: 0.2,
      },
    ],
    {
      duration: 1200,
      easing: "cubic-bezier(0.25, 0.1, 0.25, 1)",
      fill: "forwards",
    }
  );

  anim.onfinish = () => {
    flyer.remove();
    onArrive();
  };
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const { user, getIdToken, openLoginModal } = useAuth();
  const [items, setItems] = useState<CartItem[]>([]);
  const [cartLoading, setCartLoading] = useState(false);
  const [cartShaking, setCartShaking] = useState(false);
  const skipNextRemoteLoadRef = useRef(false);
  const lastSyncAtRef = useRef(0);

  const syncFromServer = useCallback(async () => {
    if (!user) {
      setItems([]);
      return;
    }
    lastSyncAtRef.current = Date.now();
    setCartLoading(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetchUserCart(token);
      if (!skipNextRemoteLoadRef.current) {
        setItems(res.items ?? []);
      }
      skipNextRemoteLoadRef.current = false;
    } catch {
      // keep current state if network temporarily unavailable
    } finally {
      setCartLoading(false);
    }
  }, [user, getIdToken]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      return;
    }

    syncFromServer();

    const handleFocus = () => {
      if (Date.now() - lastSyncAtRef.current > 15_000) {
        syncFromServer();
      }
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [user, syncFromServer]);

  const persistCartItems = useCallback(
    async (nextItems: CartItem[]) => {
      const token = await getIdToken();
      if (!token) return;
      try {
        await saveUserCart(
          token,
          nextItems.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
            ...(i.selectedSize ? { selectedSize: i.selectedSize } : {}),
            ...(i.selectedColor ? { selectedColor: i.selectedColor } : {}),
          }))
        );
      } catch {
        // ignore transient error
      }
    },
    [getIdToken]
  );

  const triggerCartShake = () => {
    setCartShaking(false);
    requestAnimationFrame(() => {
      setCartShaking(true);
      setTimeout(() => setCartShaking(false), 600);
    });
  };

  const commitAdd = (
    product: Product,
    qty: number,
    sourceEl?: HTMLElement | null,
    variant?: CartVariant
  ) => {
    const resolvedVariant: CartVariant = {
      selectedSize:
        variant?.selectedSize ||
        (product.sizes && product.sizes.length > 0 ? product.sizes[0] : undefined),
      selectedColor:
        variant?.selectedColor ||
        (product.colors && product.colors.length > 0 ? product.colors[0] : undefined),
    };

    skipNextRemoteLoadRef.current = true;
    setItems((prev) => {
      const idx = prev.findIndex((i) =>
        sameLineItem(i, product.id, resolvedVariant)
      );
      if (idx >= 0) {
        const next = [...prev];
        const maxStock = product.stock > 0 ? product.stock : 1;
        const nextQty = Math.min(maxStock, next[idx].quantity + qty);
        next[idx] = { ...next[idx], product, quantity: nextQty };
        return next;
      }
      return [
        ...prev,
        {
          product,
          quantity: Math.max(1, qty),
          ...(resolvedVariant.selectedSize
            ? { selectedSize: resolvedVariant.selectedSize }
            : {}),
          ...(resolvedVariant.selectedColor
            ? { selectedColor: resolvedVariant.selectedColor }
            : {}),
        },
      ];
    });

    launchFlyToCartAnimation(
      product.images[0] || "",
      sourceEl,
      triggerCartShake
    );

    trackAddToCart({
      id: product.id,
      name: product.name,
      quantity: Math.max(1, qty),
      value: product.effectivePrice,
    });

    getIdToken()
      .then((token) =>
        token
          ? addToUserCart(token, product.id, qty, resolvedVariant)
          : null
      )
      .then((res) => {
        skipNextRemoteLoadRef.current = false;
        if (res) setItems(res.items ?? []);
      })
      .catch(() => {
        skipNextRemoteLoadRef.current = false;
      });
  };

  const addToCart = (
    product: Product,
    qty = 1,
    onAdded?: () => void,
    sourceEl?: HTMLElement | null,
    variant?: CartVariant
  ) => {
    if (!user) {
      openLoginModal({
        reason: "Add to Cart aur Buy karne ke liye pehle Login karein",
        onSuccess: () => {
          commitAdd(product, qty, sourceEl, variant);
          onAdded?.();
        },
      });
      return;
    }

    commitAdd(product, qty, sourceEl, variant);
    onAdded?.();
  };

  const updateQuantity = (
    productId: string,
    qty: number,
    variant?: CartVariant
  ) => {
    if (qty <= 0) {
      removeFromCart(productId, variant);
      return;
    }
    setItems((prev) => {
      const next = prev.map((item) =>
        sameLineItem(item, productId, variant)
          ? {
              ...item,
              quantity: Math.min(
                item.product.stock > 0 ? item.product.stock : 1,
                qty
              ),
            }
          : item
      );
      persistCartItems(next);
      return next;
    });
  };

  const removeFromCart = (productId: string, variant?: CartVariant) => {
    setItems((prev) => {
      const next = prev.filter((item) => !sameLineItem(item, productId, variant));
      persistCartItems(next);
      return next;
    });
  };

  const clearCart = () => {
    setItems([]);
    persistCartItems([]);
  };

  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);
  const mrpTotal = items.reduce((sum, i) => sum + i.product.mrp * i.quantity, 0);
  const subtotal = items.reduce(
    (sum, i) => sum + i.product.effectivePrice * i.quantity,
    0
  );
  const shippingFee = 0;
  const totalAmount = subtotal + shippingFee;
  const totalSavings = Math.max(0, mrpTotal - subtotal);

  return (
    <CartContext.Provider
      value={{
        items,
        cartLoading,
        itemCount,
        mrpTotal,
        subtotal,
        shippingFee,
        totalAmount,
        totalSavings,
        cartShaking,
        addToCart,
        updateQuantity,
        removeFromCart,
        clearCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart must be used within CartProvider");
  }
  return ctx;
}
