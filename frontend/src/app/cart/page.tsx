"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Lock, Minus, Plus, ShieldCheck, ShoppingBag, Trash2 } from "lucide-react";
import { useCart } from "@/lib/cartContext";
import { useAuth } from "@/lib/authContext";
import BackBar from "@/components/BackBar";

export default function CartPage() {
  const { user, authLoading, openLoginModal } = useAuth();
  const {
    items,
    cartLoading,
    itemCount,
    mrpTotal,
    subtotal,
    shippingFee,
    totalAmount,
    totalSavings,
    updateQuantity,
    removeFromCart,
  } = useCart();

  if (authLoading || (user && cartLoading && items.length === 0)) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8 min-h-[calc(100vh-110px)] space-y-3">
        <BackBar label="Back" fallbackHref="/" rightText="My Cart" />
        <div className="h-52 animate-pulse rounded-lg bg-white border border-gray-200 p-6" />
      </div>
    );
  }

  if (!authLoading && !user) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8 min-h-[calc(100vh-110px)] space-y-3">
        <BackBar label="Back" fallbackHref="/" rightText="My Cart" />
        <div className="rounded-lg bg-white p-8 text-center shadow-card border border-gray-200 space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-yellow-100 border border-bkart-gold">
            <Lock className="h-7 w-7 text-bkart-ink" />
          </div>
          <h1 className="text-xl font-black text-bkart-ink">
            Login Required for Cart
          </h1>
          <p className="text-xs sm:text-sm text-gray-600">
            Cart me items add karne aur order karne ke liye Google ya Email se
            login karein.
          </p>
          <button
            type="button"
            onClick={() => openLoginModal()}
            className="inline-flex items-center gap-2 rounded-md bg-bkart-yellow hover:bg-bkart-gold px-6 py-3 text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm"
          >
            Login Now
          </button>
        </div>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 min-h-[calc(100vh-110px)]">
        <div className="rounded-md bg-white p-10 text-center shadow-card border border-gray-200 space-y-4">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-yellow-100 border-2 border-bkart-yellow">
            <ShoppingBag className="h-10 w-10 text-bkart-ink" />
          </div>
          <h1 className="text-2xl font-black text-bkart-ink">
            Your B Kart Cart is Empty!
          </h1>
          <p className="text-sm text-gray-600">
            Weekly Sale ke deals aur products check karein aur apne pasand ke
            items add karein.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/orders"
              className="inline-flex items-center gap-2 rounded-sm bg-bkart-ink hover:bg-gray-800 px-5 py-3 text-sm font-black text-bkart-yellow shadow-sm"
            >
              My Orders &amp; Track <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/"
              className="inline-flex items-center gap-2 rounded-sm bg-bkart-yellow hover:bg-bkart-gold px-6 py-3 text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm"
            >
              Shop Now <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-3 py-3 sm:px-6 sm:py-5 space-y-3.5">
      <BackBar label="Back" fallbackHref="/" rightText={`My Cart (${itemCount})`} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* Left: Cart Items */}
        <div className="lg:col-span-8 rounded-md bg-white border border-gray-200 shadow-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-gray-200 bg-bkart-yellow/35 px-5 py-3.5">
            <h1 className="text-lg font-black text-bkart-ink">
              My Cart ({itemCount} {itemCount === 1 ? "item" : "items"})
            </h1>
            <div className="flex items-center gap-3">
              <Link
                href="/orders"
                className="text-xs font-bold text-bkart-ink underline hover:text-amber-700"
              >
                My Orders
              </Link>
              <Link
                href="/"
                className="text-xs font-bold text-bkart-ink underline hover:text-amber-700"
              >
                + Add more items
              </Link>
            </div>
          </div>

          <div className="divide-y divide-gray-200">
            {items.map(({ product, quantity, selectedSize, selectedColor }) => {
              const variant = { selectedSize, selectedColor };
              return (
              <div
                key={`${product.id}_${selectedSize || ""}_${selectedColor || ""}`}
                className="flex flex-row gap-3 sm:gap-4 p-3 sm:p-5 items-start"
              >
                <Link
                  href={`/product/${product.slug}`}
                  className="h-20 w-20 sm:h-28 sm:w-28 shrink-0 overflow-hidden rounded border border-gray-200 bg-gray-50"
                >
                  <img
                    src={product.images[0]}
                    alt={product.name}
                    className="h-full w-full object-cover"
                  />
                </Link>

                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      href={`/product/${product.slug}`}
                      className="text-sm sm:text-base font-bold text-bkart-ink hover:text-amber-700"
                    >
                      {product.name}
                    </Link>
                    {product.isSaleActive && (
                      <span className="shrink-0 rounded bg-bkart-yellow px-2 py-0.5 text-[10px] font-black text-bkart-ink border border-bkart-ink/20">
                        WEEKLY SALE
                      </span>
                    )}
                  </div>

                  {(selectedSize || selectedColor) && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-gray-600">
                      {selectedSize && (
                        <span className="rounded bg-gray-100 px-2 py-0.5 border border-gray-200">
                          Size: <strong className="text-bkart-ink">{selectedSize}</strong>
                        </span>
                      )}
                      {selectedColor && (
                        <span className="rounded bg-gray-100 px-2 py-0.5 border border-gray-200">
                          Color: <strong className="text-bkart-ink">{selectedColor}</strong>
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span className="text-lg font-black text-bkart-ink">
                      ₹{(product.effectivePrice * quantity).toLocaleString("en-IN")}
                    </span>
                    {product.mrp > product.effectivePrice && (
                      <span className="text-xs text-gray-400 line-through">
                        ₹{(product.mrp * quantity).toLocaleString("en-IN")}
                      </span>
                    )}
                    {product.totalDiscountPercent > 0 && (
                      <span className="text-xs font-bold text-bkart-green">
                        {product.totalDiscountPercent}% off
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-2">
                    <div className="inline-flex items-center rounded-sm border border-gray-300 bg-white">
                      <button
                        type="button"
                        onClick={() => updateQuantity(product.id, quantity - 1, variant)}
                        className="px-2.5 py-1 hover:bg-gray-100"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="h-3.5 w-3.5" />
                      </button>
                      <span className="min-w-8 text-center text-xs font-bold">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        disabled={quantity >= product.stock}
                        onClick={() => updateQuantity(product.id, quantity + 1, variant)}
                        className="px-2.5 py-1 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
                        aria-label="Increase quantity"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeFromCart(product.id, variant)}
                      className="inline-flex items-center gap-1 text-xs font-bold text-gray-600 hover:text-bkart-red"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Remove
                    </button>
                  </div>
                </div>
              </div>
              );
            })}
          </div>

          <div className="flex justify-end border-t border-gray-200 bg-gray-50 p-4">
            <Link
              href="/checkout"
              className="inline-flex items-center gap-2 rounded-sm bg-bkart-amber hover:bg-amber-500 px-8 py-3 text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm"
            >
              PLACE ORDER <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {/* Right: Sticky Price Details */}
        <aside className="lg:col-span-4 lg:sticky lg:top-28 rounded-md bg-white border border-gray-200 shadow-card overflow-hidden">
          <div className="border-b border-gray-200 px-5 py-3.5">
            <h2 className="text-sm font-black uppercase tracking-wide text-gray-600">
              Price Details
            </h2>
          </div>

          <div className="p-5 space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-700">Price ({itemCount} items)</span>
              <span className="font-semibold">
                ₹{mrpTotal.toLocaleString("en-IN")}
              </span>
            </div>

            <div className="flex justify-between text-bkart-green font-semibold">
              <span>Discount</span>
              <span>− ₹{totalSavings.toLocaleString("en-IN")}</span>
            </div>

            <div className="flex justify-between">
              <span className="text-gray-700">Delivery Charges</span>
              {shippingFee === 0 ? (
                <span className="font-bold text-bkart-green">FREE</span>
              ) : (
                <span className="font-semibold">₹{shippingFee}</span>
              )}
            </div>

            <div className="border-t border-dashed border-gray-300 pt-3 flex justify-between text-base font-black text-bkart-ink">
              <span>Total Amount</span>
              <span>₹{totalAmount.toLocaleString("en-IN")}</span>
            </div>

            {totalSavings > 0 && (
              <div className="rounded bg-green-50 border border-green-200 px-3 py-2 text-xs font-bold text-bkart-green">
                You will save ₹{totalSavings.toLocaleString("en-IN")} on this
                order!
              </div>
            )}

            <Link
              href="/checkout"
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-sm bg-bkart-yellow hover:bg-bkart-gold px-4 py-3 text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm"
            >
              PROCEED TO PAYMENT
            </Link>

            <div className="flex items-center gap-2 pt-2 text-[11px] text-gray-500">
              <ShieldCheck className="h-4 w-4 text-bkart-green shrink-0" />
              <span>100% Safe &amp; Secure Checkout</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
