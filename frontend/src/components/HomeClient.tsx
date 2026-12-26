"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  Check,
  ChevronDown,
  PackageCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import {
  fetchCategories,
  fetchProducts,
  peekCachedCategories,
  peekCachedProducts,
  seedClientCatalogCache,
} from "@/lib/api";
import { Category, Product, ProductsResponse } from "@/types";
import ProductCard from "@/components/ProductCard";
import SaleSticker from "@/components/SaleSticker";
import CountdownTimer from "@/components/CountdownTimer";

type SortKey = "newest" | "rating" | "discount" | "price_asc" | "price_desc";

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "newest", label: "Featured Order" },
  { value: "rating", label: "Top Rated ★" },
  { value: "discount", label: "Top Discount" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
];

interface HomeClientProps {
  initialCatalog?: ProductsResponse | null;
  initialCategories?: Category[] | null;
}

export default function HomeClient({
  initialCatalog = null,
  initialCategories = null,
}: HomeClientProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const search = searchParams.get("search") || "";
  const urlCategory = searchParams.get("category") || "all";

  const hasInitial = !search && Boolean(initialCatalog?.allProducts?.length);

  const [weeklySale, setWeeklySale] = useState<Product[]>(
    hasInitial ? initialCatalog?.weeklySale ?? [] : []
  );
  const [allCatalogProducts, setAllCatalogProducts] = useState<Product[]>(
    hasInitial ? initialCatalog?.allProducts ?? [] : []
  );
  const [categories, setCategories] = useState<Category[]>(
    initialCategories ?? []
  );
  const [selectedCategory, setSelectedCategory] = useState(urlCategory);
  const [under499Only, setUnder499Only] = useState(false);
  const [sort, setSort] = useState<SortKey>("newest");
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [loading, setLoading] = useState(!hasInitial);
  const [error, setError] = useState<string | null>(null);

  const hasLoadedCatalogRef = useRef(hasInitial);
  const categoryStripRef = useRef<HTMLDivElement | null>(null);
  const categoryBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const allProductsSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setSelectedCategory(urlCategory);
  }, [urlCategory]);

  // Seed client memory/sessionStorage immediately from SSR props so Product Detail opens instantly
  useEffect(() => {
    if (initialCatalog || initialCategories) {
      seedClientCatalogCache(initialCatalog, initialCategories);
    }
  }, [initialCatalog, initialCategories]);

  useEffect(() => {
    const strip = categoryStripRef.current;
    const btn = categoryBtnRefs.current[selectedCategory || "all"];
    if (!strip || !btn) return;
    const targetLeft =
      btn.offsetLeft - strip.clientWidth / 2 + btn.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
  }, [selectedCategory, categories.length]);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSortMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [sortMenuOpen]);

  useEffect(() => {
    let active = true;

    const cachedCats = peekCachedCategories();
    if (cachedCats?.categories) {
      setCategories(cachedCats.categories);
    }
    fetchCategories()
      .then((res) => {
        if (active) setCategories(res.categories ?? []);
      })
      .catch(() => {});

    if (hasInitial && !hasLoadedCatalogRef.current) {
      hasLoadedCatalogRef.current = true;
    }

    const cachedProds = peekCachedProducts(search, "newest", "");
    if (cachedProds) {
      setWeeklySale(cachedProds.weeklySale ?? []);
      setAllCatalogProducts(cachedProds.allProducts ?? []);
      setLoading(false);
      hasLoadedCatalogRef.current = true;
    }

    if (!search && hasLoadedCatalogRef.current) {
      const timer = setTimeout(() => {
        fetchProducts("", "newest", "")
          .then((prodRes) => {
            if (!active) return;
            setWeeklySale(prodRes.weeklySale ?? []);
            setAllCatalogProducts(prodRes.allProducts ?? []);
            setLoading(false);
          })
          .catch(() => {});
      }, 1500);
      return () => {
        active = false;
        clearTimeout(timer);
      };
    }

    setLoading(true);
    setError(null);
    fetchProducts(search, "newest", "")
      .then((prodRes) => {
        if (!active) return;
        setWeeklySale(prodRes.weeklySale ?? []);
        setAllCatalogProducts(prodRes.allProducts ?? []);
        hasLoadedCatalogRef.current = true;
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load catalog");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [search, hasInitial]);

  const handleSelectCategory = (slug: string, scrollToGrid = false) => {
    setSelectedCategory(slug);
    if (typeof window !== "undefined") {
      const nextParams = new URLSearchParams(window.location.search);
      if (slug === "all") {
        nextParams.delete("category");
      } else {
        nextParams.set("category", slug);
      }
      const q = nextParams.toString();
      const hash = window.location.hash || "";
      window.history.replaceState(
        window.history.state,
        "",
        `${window.location.pathname}${q ? `?${q}` : ""}${hash}`
      );
      if (scrollToGrid && allProductsSectionRef.current) {
        allProductsSectionRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  };

  const categoryThumbs = useMemo(() => {
    const map: Record<string, string> = {};
    for (const p of [...weeklySale, ...allCatalogProducts]) {
      const slug = (p.category || "").trim().toLowerCase();
      if (slug && !map[slug] && p.images?.[0]) {
        map[slug] = p.images[0];
      }
    }
    return map;
  }, [weeklySale, allCatalogProducts]);

  const sortedCatalogProducts = useMemo(() => {
    if (sort === "newest") return allCatalogProducts;
    const copy = [...allCatalogProducts];
    if (sort === "rating") {
      copy.sort(
        (a, b) =>
          (b.averageRating ?? 0) - (a.averageRating ?? 0) ||
          (b.totalReviews ?? 0) - (a.totalReviews ?? 0)
      );
    } else if (sort === "price_asc") {
      copy.sort(
        (a, b) =>
          (a.effectivePrice ?? a.price) - (b.effectivePrice ?? b.price)
      );
    } else if (sort === "price_desc") {
      copy.sort(
        (a, b) =>
          (b.effectivePrice ?? b.price) - (a.effectivePrice ?? a.price)
      );
    } else if (sort === "discount") {
      copy.sort(
        (a, b) => (b.totalDiscountPercent ?? 0) - (a.totalDiscountPercent ?? 0)
      );
    }
    return copy;
  }, [allCatalogProducts, sort]);

  const allProducts = useMemo(() => {
    let list = sortedCatalogProducts;
    if (selectedCategory && selectedCategory !== "all") {
      const target = selectedCategory.toLowerCase();
      list = list.filter(
        (p) => (p.category || "").trim().toLowerCase() === target
      );
    }
    if (under499Only) {
      list = list.filter((p) => (p.effectivePrice ?? p.price) <= 499);
    }
    return list;
  }, [sortedCatalogProducts, selectedCategory, under499Only]);

  const activeCategoryName = useMemo(() => {
    if (selectedCategory === "all") return null;
    return (
      categories.find((c) => c.slug === selectedCategory)?.name ||
      selectedCategory.replace(/-/g, " ")
    );
  }, [categories, selectedCategory]);

  const activeSortLabel =
    SORT_OPTIONS.find((o) => o.value === sort)?.label ?? "Featured Order";

  const heroThumb = weeklySale[0]?.images?.[0] || allCatalogProducts[0]?.images?.[0] || "";

  return (
    <div className="mx-auto w-full max-w-[1380px] px-2.5 py-3 sm:px-5 lg:px-6 sm:py-4 space-y-4 sm:space-y-5">
      {/* Active Search Indicator */}
      {search && (
        <div className="flex items-center justify-between rounded-xl bg-white px-4 py-2.5 shadow-card border border-gray-200">
          <p className="text-xs sm:text-sm font-medium text-gray-700">
            Search:{" "}
            <span className="font-bold text-bkart-ink">&ldquo;{search}&rdquo;</span>
          </p>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="inline-flex items-center gap-1 rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-bold text-bkart-ink hover:bg-gray-200"
          >
            <X className="h-3.5 w-3.5" /> Clear
          </button>
        </div>
      )}

      {/* Clean Full-Bleed Hero Banner Image (3:1 Ratio, Zero Cropping on Phone/Tab/PC) */}
      {!search && !loading && !error && (
        <section
          onClick={() =>
            allProductsSectionRef.current?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            })
          }
          className="relative cursor-pointer overflow-hidden rounded-xl sm:rounded-2xl border border-amber-200/80 bg-[#F5ECD9] shadow-sm aspect-[3/1] w-full"
        >
          <img
            src="/hero-banner.webp"
            width={2172}
            height={724}
            alt="B Kart Fresh Streetwear Drops — Up to 70% Off"
            fetchPriority="high"
            loading="eager"
            decoding="async"
            className="block h-full w-full object-cover"
          />
        </section>
      )}

      {/* Visual Shop by Category Story Strip */}
      {!search && !loading && !error && categories.length > 0 && (
        <section className="rounded-2xl bg-white border border-gray-200/90 shadow-xs p-2.5 sm:p-3.5">
          <div className="flex items-center justify-between px-1 mb-2">
            <span className="text-[11px] sm:text-xs font-black uppercase tracking-wider text-slate-600">
              Shop by Category
            </span>
            {selectedCategory !== "all" && (
              <button
                type="button"
                onClick={() => handleSelectCategory("all")}
                className="text-[11px] font-bold text-amber-700 hover:underline"
              >
                Reset Filter
              </button>
            )}
          </div>

          <div className="no-scrollbar flex items-stretch gap-2.5 overflow-x-auto pb-1 sm:grid sm:grid-cols-3 md:grid-cols-6 sm:gap-3 sm:overflow-visible sm:pb-0">
            <button
              type="button"
              onClick={() => handleSelectCategory("all", true)}
              className={`group shrink-0 sm:shrink w-[74px] sm:w-full flex flex-col items-center justify-center gap-1.5 rounded-xl p-2 transition-all border ${
                selectedCategory === "all"
                  ? "bg-amber-50 border-bkart-ink shadow-xs"
                  : "bg-slate-50/70 border-transparent hover:bg-slate-100"
              }`}
            >
              <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-xl overflow-hidden bg-white border border-gray-200 flex items-center justify-center p-1">
                {heroThumb ? (
                  <img
                    src={heroThumb}
                    alt="All Drops"
                    className="h-full w-full object-contain group-hover:scale-105 transition-transform"
                  />
                ) : (
                  <Sparkles className="h-5 w-5 text-amber-600" />
                )}
              </div>
              <span className="text-[10.5px] sm:text-xs font-extrabold text-center text-slate-900 leading-tight line-clamp-2">
                All Drops
              </span>
            </button>

            {categories.map((cat) => {
              const isActive = selectedCategory === cat.slug;
              const thumb = categoryThumbs[cat.slug];
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => handleSelectCategory(cat.slug, true)}
                  className={`group shrink-0 sm:shrink w-[78px] sm:w-full flex flex-col items-center justify-center gap-1.5 rounded-xl p-2 transition-all border ${
                    isActive
                      ? "bg-amber-50 border-bkart-ink shadow-xs"
                      : "bg-slate-50/70 border-transparent hover:bg-slate-100"
                  }`}
                >
                  <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-xl overflow-hidden bg-white border border-gray-200 flex items-center justify-center p-1">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={cat.name}
                        loading="lazy"
                        className="h-full w-full object-contain group-hover:scale-105 transition-transform"
                      />
                    ) : (
                      <Tag className="h-5 w-5 text-slate-400" />
                    )}
                  </div>
                  <span className="text-[10.5px] sm:text-xs font-extrabold text-center text-slate-800 leading-tight line-clamp-2">
                    {cat.name}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Error State */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <p className="font-bold">Backend connection error</p>
          <p className="mt-1">{error}</p>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && (
        <div className="min-h-[calc(100vh-110px)] space-y-5 animate-pulse">
          <div className="rounded-2xl bg-white border border-gray-200 overflow-hidden">
            <div className="h-14 bg-slate-900/90 border-b border-amber-300" />
            <div className="p-2.5 sm:p-4 grid grid-cols-2 gap-2.5 sm:gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {Array.from({ length: 10 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl bg-white border border-gray-200 p-2.5 space-y-2.5"
                >
                  <div className="aspect-square w-full rounded-xl bg-gray-200" />
                  <div className="h-3.5 w-4/5 rounded bg-gray-200" />
                  <div className="h-4 w-1/2 rounded bg-gray-200" />
                  <div className="h-8 w-full rounded-xl bg-yellow-100" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 1: WEEKLY SALE (Luxury Dark & Yellow Header) */}
      {!loading && !error && weeklySale.length > 0 && (
        <section className="rounded-2xl bg-gradient-to-b from-amber-50/50 via-white to-white border border-amber-300/90 shadow-md overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-[#111827] via-[#1E293B] to-[#111827] px-3.5 py-3 sm:px-5 sm:py-3.5 border-b-2 border-[#FFDE00]">
            <div className="flex items-center gap-2">
              <img
                src="/stickers/new-badge.png"
                alt="New"
                className="sticker-pulse h-4 sm:h-[18px] w-auto object-contain shrink-0"
              />
              <h2 className="text-base sm:text-xl font-black text-[#FFDE00] tracking-tight">
                Weekly Flash Sale
              </h2>
              <SaleSticker className="h-6 sm:h-7 w-auto object-contain shrink-0" />
            </div>

            <div className="flex items-center gap-2">
              <CountdownTimer freshCycleOnLoad compact />
            </div>
          </div>

          <div className="p-2.5 sm:p-4">
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
              {weeklySale.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* SECTION 2: ALL PRODUCTS */}
      {!loading && !error && (
        <section
          ref={allProductsSectionRef}
          id="all-products"
          className="rounded-2xl bg-white border border-gray-200/90 shadow-sm scroll-mt-20"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-2xl px-3.5 py-3 sm:px-5 border-b border-gray-200 border-l-4 border-l-bkart-ink bg-slate-50/80">
            <div className="flex items-center gap-2 min-w-0">
              <PackageCheck className="h-5 w-5 text-bkart-ink shrink-0" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base sm:text-xl font-black text-bkart-ink">
                    {activeCategoryName || "All Store Drops"}
                  </h2>
                  {activeCategoryName && (
                    <button
                      type="button"
                      onClick={() => handleSelectCategory("all")}
                      className="inline-flex items-center gap-1 rounded-full bg-[#FFDE00] px-2.5 py-0.5 text-[10px] font-black text-bkart-ink border border-bkart-ink/30 hover:bg-bkart-gold"
                    >
                      <span>{activeCategoryName}</span>
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-gray-500 truncate">
                  {allProducts.length} curated item{allProducts.length === 1 ? "" : "s"} • Instant filter &amp; sort
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setUnder499Only((prev) => !prev)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-extrabold transition-all ${
                  under499Only
                    ? "bg-[#FFDE00] border-bkart-ink text-bkart-ink shadow-xs"
                    : "bg-white border-gray-300 text-slate-700 hover:border-bkart-ink/50"
                }`}
              >
                <Tag className="h-3 w-3" />
                <span>Under ₹499</span>
                {under499Only && <X className="h-3 w-3" />}
              </button>

              {/* Sort Dropdown */}
              <div ref={sortMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setSortMenuOpen((o) => !o)}
                  aria-haspopup="listbox"
                  aria-expanded={sortMenuOpen}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-extrabold transition-all shadow-xs ${
                    sortMenuOpen || sort !== "newest"
                      ? "border-bkart-ink bg-white text-bkart-ink ring-1 ring-bkart-ink/10"
                      : "border-gray-300 bg-white text-bkart-ink hover:border-bkart-ink/50"
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-gray-500 shrink-0" />
                  <span>{activeSortLabel}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-gray-500 transition-transform duration-200 ${
                      sortMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {sortMenuOpen && (
                  <div
                    role="listbox"
                    aria-label="Sort products"
                    className="absolute right-0 top-full mt-1.5 w-52 rounded-xl border border-gray-200 bg-white p-1.5 shadow-xl z-30"
                  >
                    <p className="px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-gray-400">
                      Sort Products
                    </p>
                    <div className="space-y-0.5">
                      {SORT_OPTIONS.map((opt) => {
                        const active = sort === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="option"
                            aria-selected={active}
                            onClick={() => {
                              setSort(opt.value);
                              setSortMenuOpen(false);
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs font-bold transition-colors ${
                              active
                                ? "bg-bkart-ink text-white"
                                : "text-gray-700 hover:bg-gray-100 hover:text-bkart-ink"
                            }`}
                          >
                            <span>{opt.label}</span>
                            {active && (
                              <Check className="h-3.5 w-3.5 text-[#FFDE00] shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Single-Line Category Pills */}
          {categories.length > 0 && (
            <div className="border-b border-gray-100 bg-gradient-to-b from-white to-gray-50/70">
              <div
                ref={categoryStripRef}
                className="no-scrollbar flex flex-nowrap items-center gap-2 overflow-x-auto px-3 py-2.5 sm:px-5 scroll-smooth"
              >
                <button
                  ref={(el) => {
                    categoryBtnRefs.current["all"] = el;
                  }}
                  type="button"
                  onClick={() => handleSelectCategory("all")}
                  className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-all border ${
                    selectedCategory === "all"
                      ? "bg-bkart-ink text-white border-bkart-ink shadow-sm"
                      : "bg-white text-gray-700 border-gray-200 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-bkart-ink/40 hover:text-bkart-ink"
                  }`}
                >
                  {selectedCategory === "all" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#FFDE00]" />
                  )}
                  <span>All</span>
                </button>
                {categories.map((cat) => {
                  const isActive = selectedCategory === cat.slug;
                  return (
                    <button
                      key={cat.id}
                      ref={(el) => {
                        categoryBtnRefs.current[cat.slug] = el;
                      }}
                      type="button"
                      onClick={() => handleSelectCategory(cat.slug)}
                      className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold transition-all border ${
                        isActive
                          ? "bg-bkart-ink text-white border-bkart-ink shadow-sm"
                          : "bg-white text-gray-700 border-gray-200 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-bkart-ink/40 hover:text-bkart-ink"
                      }`}
                    >
                      {isActive && (
                        <span className="h-1.5 w-1.5 rounded-full bg-[#FFDE00]" />
                      )}
                      <span>{cat.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="p-2.5 sm:p-4 rounded-b-2xl">
            {allProducts.length === 0 ? (
              <div className="rounded-xl bg-bkart-canvas p-8 text-center space-y-2">
                <p className="text-sm font-bold text-slate-700">
                  Is filter mein koi product nahi mila.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setUnder499Only(false);
                    handleSelectCategory("all");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFDE00] px-3.5 py-1.5 text-xs font-black text-slate-950"
                >
                  Show All Products
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {allProducts.map((product) => (
                  <ProductCard key={product.id} product={product} />
                ))}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
