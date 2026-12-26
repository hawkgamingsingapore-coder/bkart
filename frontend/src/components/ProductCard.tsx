"use client";

import React, { useRef } from "react";
import Link from "next/link";
import { ShoppingCart, Star } from "lucide-react";
import { Product } from "@/types";
import { useCart } from "@/lib/cartContext";
import { prefetchProductDetail } from "@/lib/api";
import SaleSticker from "./SaleSticker";

interface ProductCardProps {
  product: Product;
}

export default function ProductCard({ product }: ProductCardProps) {
  const { addToCart } = useCart();
  const imgRef = useRef<HTMLImageElement | null>(null);

  const handleQuickAdd = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    addToCart(product, 1, undefined, imgRef.current);
  };

  const isSale = product.isSaleActive;
  const comparePrice =
    isSale && product.price > product.effectivePrice
      ? product.price
      : product.mrp > product.effectivePrice
        ? product.mrp
        : 0;
  const badgeDiscount = isSale
    ? product.saleDiscountPercent
    : comparePrice > product.effectivePrice
      ? Math.round(((comparePrice - product.effectivePrice) / comparePrice) * 100)
      : 0;
  const reviewCount = product.totalReviews ?? 0;
  const avgRating = product.averageRating ?? 0;

  return (
    <Link
      href={`/product/${product.slug}`}
      onMouseEnter={() => prefetchProductDetail(product.slug)}
      onTouchStart={() => prefetchProductDetail(product.slug)}
      className={`group relative min-w-0 flex flex-col justify-between rounded-2xl bg-white p-2 sm:p-3 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg ${
        isSale
          ? "border border-amber-300/90 shadow-sm hover:border-amber-400"
          : "border border-gray-200/90 shadow-xs hover:border-gray-300"
      }`}
    >
      {/* Product Image Stage */}
      <div className="relative mb-2 sm:mb-2.5 aspect-square w-full overflow-hidden rounded-xl bg-gradient-to-b from-slate-50 via-white to-slate-50/70 border border-gray-100 flex items-center justify-center p-1.5">
        {isSale && (
          <div className="absolute left-1.5 top-1.5 z-10 pointer-events-none">
            <SaleSticker className="h-5 sm:h-7 w-auto object-contain drop-shadow-sm" />
          </div>
        )}

        {badgeDiscount > 0 && (
          <span className="absolute right-1 top-1 sm:right-1.5 sm:top-1.5 z-10 rounded bg-red-600 px-1.5 py-[1px] text-[8px] sm:text-[9px] font-black tracking-wide text-white shadow-xs">
            {badgeDiscount}% OFF
          </span>
        )}

        <img
          ref={imgRef}
          src={
            product.images[0] ||
            "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=800&q=80"
          }
          alt={product.name}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-contain group-hover:scale-[1.05] transition-transform duration-300"
        />

        {/* Bottom-Left Frosted Rating Pill */}
        {reviewCount > 0 && (
          <div className="absolute left-1.5 bottom-1.5 z-10 inline-flex items-center gap-1 rounded-md bg-white/95 backdrop-blur-xs border border-black/10 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-900 shadow-xs tabular-nums">
            <span>{avgRating.toFixed(1)}</span>
            <Star className="h-2.5 w-2.5 fill-emerald-600 text-emerald-600" />
            <span className="text-gray-400 font-semibold">|</span>
            <span className="text-gray-600 font-bold">{reviewCount}</span>
          </div>
        )}

        {/* Bottom-Right Color Variants Pill */}
        {product.colors && product.colors.length > 1 && (
          <div className="absolute right-1.5 bottom-1.5 z-10 inline-flex items-center gap-1 rounded-md bg-slate-900/80 backdrop-blur-xs px-1.5 py-0.5 text-[9.5px] font-bold text-white shadow-xs">
            <span className="h-1.5 w-1.5 rounded-full bg-[#FFDE00]" />
            <span>{product.colors.length} Colors</span>
          </div>
        )}
      </div>

      {/* Product Info */}
      <div className="flex flex-1 flex-col justify-between gap-2 px-0.5">
        <div>
          <h3 className="line-clamp-2 overflow-hidden min-h-[2.7em] max-h-[2.7em] text-[12px] sm:text-[13.5px] font-bold text-slate-900 group-hover:text-amber-700 transition-colors leading-[1.35]">
            {product.name}
          </h3>

          {/* Price Row */}
          <div className="mt-1.5 flex flex-wrap items-baseline gap-1.5">
            <span className="text-base sm:text-lg font-black text-slate-950 tabular-nums">
              ₹{product.effectivePrice.toLocaleString("en-IN")}
            </span>

            {comparePrice > product.effectivePrice && (
              <span className="text-[11px] sm:text-xs text-gray-400 line-through tabular-nums">
                ₹{comparePrice.toLocaleString("en-IN")}
              </span>
            )}

            {isSale && product.mrp > product.effectivePrice && (
              <span className="text-[10.5px] font-extrabold text-emerald-700">
                {Math.round(((product.mrp - product.effectivePrice) / product.mrp) * 100)}% off MRP
              </span>
            )}
          </div>
        </div>

        {/* Action Button */}
        <div className="pt-2 border-t border-gray-100">
          {product.stock > 0 ? (
            <button
              type="button"
              onClick={handleQuickAdd}
              className={`flex w-full items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-extrabold transition-all active:scale-[0.98] active:bg-bkart-yellow ${
                isSale
                  ? "bg-bkart-yellow hover:bg-bkart-gold text-bkart-ink border border-bkart-ink/20 shadow-sm"
                  : "bg-white hover:bg-yellow-50 text-bkart-ink border border-gray-300 hover:border-bkart-gold"
              }`}
            >
              <ShoppingCart className="h-3.5 w-3.5" />
              Add to Cart
            </button>
          ) : (
            <span className="block w-full text-center rounded-md bg-gray-100 px-2.5 py-2 text-xs font-bold text-gray-500">
              Out of Stock
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
