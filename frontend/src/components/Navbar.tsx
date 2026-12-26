"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Package, Search, ShoppingCart, User as UserIcon, X } from "lucide-react";
import { clearMyOrdersCache, fetchMyOrders, peekCachedMyOrders } from "@/lib/api";
import { useCart } from "@/lib/cartContext";
import { useAuth } from "@/lib/authContext";
import SaleSticker from "./SaleSticker";

export default function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const { itemCount, cartShaking } = useCart();
  const { user, getIdToken, openLoginModal, logout } = useAuth();
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [pendingOrdersCount, setPendingOrdersCount] = useState(0);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const refreshPendingOrders = useCallback(async () => {
    if (!user) {
      setPendingOrdersCount(0);
      clearMyOrdersCache();
      return;
    }
    const cached = peekCachedMyOrders();
    if (cached?.orders) {
      const pendingCached = cached.orders.filter(
        (o) =>
          o.status === "PAID" &&
          o.deliveryStatus !== "DELIVERED" &&
          o.deliveryStatus !== "CANCELLED"
      ).length;
      setPendingOrdersCount(pendingCached);
    }
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await fetchMyOrders(token);
      const pending = (res.orders ?? []).filter(
        (o) =>
          o.status === "PAID" &&
          o.deliveryStatus !== "DELIVERED" &&
          o.deliveryStatus !== "CANCELLED"
      ).length;
      setPendingOrdersCount(pending);
    } catch {
      // keep previous dot state silently
    }
  }, [user, getIdToken]);

  useEffect(() => {
    refreshPendingOrders();
  }, [refreshPendingOrders, pathname]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOrdersUpdated = () => {
      refreshPendingOrders();
    };
    window.addEventListener("bkart-orders-updated", onOrdersUpdated);
    return () =>
      window.removeEventListener("bkart-orders-updated", onOrdersUpdated);
  }, [refreshPendingOrders]);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [menuOpen]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed) {
      router.push(`/?search=${encodeURIComponent(trimmed)}`);
    } else {
      router.push("/");
    }
    setSearchOpen(false);
  };

  const displayFirstName =
    user?.displayName?.split(" ")[0] ||
    user?.email?.split("@")[0] ||
    "Account";

  return (
    <header className="sticky top-0 z-40 shadow-sm">
      {/* Main Header Matched to B Kart Yellow Logo */}
      <div className="bg-[#FFDE00] border-b border-bkart-gold">
        <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-2 px-3 py-1.5 sm:px-5 lg:px-6 sm:py-2">
          {/* Uploaded B Kart Logo */}
          <Link
            href="/"
            className="flex items-center shrink-0 group focus:outline-none"
          >
            <div className="h-10 w-24 sm:h-12 sm:w-32 overflow-hidden rounded flex items-center justify-center group-hover:scale-[1.03] transition-transform">
              <img
                src="/bkart-logo.jpg"
                alt="B Kart"
                className="w-full scale-[1.14] object-cover object-center"
              />
            </div>
          </Link>

          {/* Right Actions: Search, Login/Account, Cart */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen((prev) => !prev)}
              aria-label="Toggle search"
              className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-sm bg-white text-bkart-ink hover:bg-gray-100 border border-black/15 shadow-sm transition-colors"
            >
              {searchOpen ? (
                <X className="h-4 w-4 sm:h-5 sm:w-5" />
              ) : (
                <Search className="h-4 w-4 sm:h-5 sm:w-5" />
              )}
            </button>

            {/* Login / User Menu */}
            {!user ? (
              <button
                type="button"
                onClick={() => openLoginModal()}
                className="flex h-9 sm:h-10 items-center gap-1.5 rounded-sm bg-white px-2.5 sm:px-3.5 text-xs sm:text-sm font-extrabold text-bkart-ink hover:bg-gray-100 border border-black/15 shadow-sm transition-colors"
              >
                <UserIcon className="h-4 w-4" />
                <span>Login</span>
              </button>
            ) : (
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((prev) => !prev)}
                  className="flex h-9 sm:h-10 items-center gap-1.5 rounded-sm bg-white px-2 sm:px-3 text-xs font-extrabold text-bkart-ink hover:bg-gray-100 border border-black/15 shadow-sm transition-colors"
                >
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={displayFirstName}
                      className="h-5 w-5 rounded-full object-cover"
                    />
                  ) : (
                    <UserIcon className="h-4 w-4 text-bkart-green" />
                  )}
                  <span className="max-w-[54px] sm:max-w-[90px] truncate">{displayFirstName}</span>
                </button>

                {menuOpen && (
                  <div className="absolute right-0 mt-1.5 w-48 rounded-lg bg-white border border-gray-200 shadow-lg py-1.5 z-50 text-xs">
                    <div className="px-3 py-2 border-b border-gray-100">
                      <p className="font-bold text-bkart-ink truncate">
                        {user.displayName || "B Kart User"}
                      </p>
                      <p className="text-[10px] text-gray-500 truncate">
                        {user.email}
                      </p>
                    </div>
                    <Link
                      href="/orders"
                      onClick={() => setMenuOpen(false)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left font-bold text-bkart-ink hover:bg-yellow-50 border-b border-gray-100"
                    >
                      <Package className="h-3.5 w-3.5 text-bkart-amber" />
                      My Orders &amp; Track
                    </Link>
                    <button
                      type="button"
                      onClick={async () => {
                        setMenuOpen(false);
                        await logout();
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left font-bold text-red-600 hover:bg-red-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Logout
                    </button>
                  </div>
                )}
              </div>
            )}

            <Link
              href="/orders"
              aria-label="My Orders"
              className="relative flex h-9 sm:h-10 items-center gap-1 rounded-sm bg-white px-2 sm:px-3 text-xs font-extrabold text-bkart-ink hover:bg-gray-100 border border-black/15 shadow-sm transition-colors"
            >
              <span className="relative flex items-center">
                <Package className="h-4 w-4 text-bkart-amber shrink-0" />
                {pendingOrdersCount > 0 && (
                  <span
                    title={`${pendingOrdersCount} pending order(s)`}
                    className="absolute -right-1 -top-1 flex h-2.5 w-2.5"
                  >
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-600 ring-1 ring-white" />
                  </span>
                )}
              </span>
              <span className="hidden xs:inline sm:inline">Orders</span>
            </Link>

            <Link
              id="bkart-nav-cart-btn"
              href="/cart"
              className={`relative flex h-9 sm:h-10 items-center gap-1.5 rounded-sm bg-bkart-ink px-2.5 sm:px-3.5 text-xs sm:text-sm font-bold text-[#FFDE00] hover:bg-gray-800 transition-colors shadow-sm ${
                cartShaking ? "animate-cart-shake ring-2 ring-white" : ""
              }`}
            >
              <ShoppingCart className="h-4 w-4" />
              <span className="hidden xs:inline sm:inline">Cart</span>
              {itemCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-bkart-red px-1.5 text-[11px] font-extrabold text-white">
                  {itemCount}
                </span>
              )}
            </Link>
          </div>
        </div>

        {/* Expandable Compact Search Bar */}
        {searchOpen && (
          <div className="border-t border-bkart-gold/70 bg-yellow-200/80 px-3 py-2 sm:px-6">
            <form
              onSubmit={handleSearch}
              className="mx-auto flex max-w-2xl items-center bg-white rounded-sm shadow-sm overflow-hidden border border-black/15"
            >
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search jackets, hoodies, streetwear..."
                className="w-full px-3 py-2 text-sm text-bkart-ink placeholder:text-gray-400 focus:outline-none"
              />
              <button
                type="submit"
                className="bg-bkart-ink px-4 py-2 text-xs font-extrabold text-[#FFDE00] hover:bg-gray-800"
              >
                Search
              </button>
            </form>
          </div>
        )}
      </div>

      {/* Red Train-Style Moving Marquee Bar with Animated GIF Sticker */}
      <div className="bg-red-600 text-white border-b border-red-700 overflow-hidden py-1.5">
        <div className="animate-train-marquee flex items-center text-xs font-extrabold tracking-wide whitespace-nowrap">
          {[0, 1].map((dup) => (
            <div key={dup} className="flex items-center gap-6 px-3">
              <span className="inline-flex items-center gap-2">
                <SaleSticker
                  variant="hot-deal"
                  className="h-5 w-auto object-contain"
                />
                <span>NEW DROP — KOREAN JACKETS, LEATHER BIKERS &amp; SNEAKERS</span>
              </span>
              <span className="text-yellow-300">★</span>
              <span className="inline-flex items-center gap-2">
                <SaleSticker className="h-5 w-auto object-contain" />
                <span>QUALITY CHECKED • FAST PAN-INDIA DISPATCH</span>
              </span>
              <span className="text-yellow-300">★</span>
              <span>FREE DELIVERY ON ALL ORDERS</span>
              <span className="text-yellow-300">★</span>
            </div>
          ))}
        </div>
      </div>
    </header>
  );
}
