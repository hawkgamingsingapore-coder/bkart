"use client";

import React, { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Image as ImageIcon,
  MapPin,
  Minus,
  PlayCircle,
  Plus,
  RotateCcw,
  Ruler,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Star,
  Truck,
  Video,
  X,
  Zap,
} from "lucide-react";
import {
  checkReviewEligibility,
  fetchCategories,
  fetchProductDetail,
  peekCachedCategories,
  peekCachedProductDetail,
  peekCachedProductFromAnyList,
  submitProductReview,
  uploadReviewMedia,
} from "@/lib/api";
import { useAuth } from "@/lib/authContext";
import { useCart } from "@/lib/cartContext";
import { trackViewContent } from "@/lib/metaPixel";
import { BUY_NOW_ITEM_KEY } from "@/lib/storageKeys";
import { isAddressComplete, readLocalSavedAddress } from "@/lib/addressCache";
import {
  CartItem,
  Category,
  Product,
  ProductColorVariant,
  ProductReview,
  RatingSummary,
} from "@/types";
import CountdownTimer from "@/components/CountdownTimer";
import ProductCard from "@/components/ProductCard";
import SaleSticker from "@/components/SaleSticker";
import BackBar from "@/components/BackBar";

function resolveSwatchColor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("cobalt")) return "#1d4ed8";
  if (lower.includes("navy")) return "#1e3a8a";
  if (lower.includes("ice blue")) return "#7dd3fc";
  if (lower.includes("blue")) return "#2563eb";
  if (lower.includes("dark green")) return "#14532d";
  if (lower.includes("green")) return "#16a34a";
  if (lower.includes("wine")) return "#7f1d1d";
  if (lower.includes("red")) return "#dc2626";
  if (lower.includes("orange")) return "#ea580c";
  if (lower.includes("mustard") || lower.includes("yellow")) return "#eab308";
  if (lower.includes("pink")) return "#ec4899";
  if (lower.includes("off white") || lower.includes("full white") || lower.startsWith("white")) {
    return "#f8fafc";
  }
  if (lower.includes("grey") || lower.includes("gray")) return "#9ca3af";
  if (lower.includes("black")) return "#111827";
  if (lower.includes("brown")) return "#78350f";
  if (lower.includes("multi")) return "#a855f7";
  return "#d1d5db";
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

export interface InitialProductDetailData {
  product: Product;
  related: Product[];
  exploreMore?: Product[];
  reviews: ProductReview[];
  ratingSummary: RatingSummary;
}

interface ProductDetailClientProps {
  initialDetail?: InitialProductDetailData | null;
  initialCategories?: Category[] | null;
}

export default function ProductDetailClient({
  initialDetail = null,
  initialCategories = null,
}: ProductDetailClientProps) {
  const params = useParams<{ slug: string }>();
  const slugStr = String(params?.slug || "");
  const matchesInitial =
    Boolean(initialDetail?.product) &&
    (initialDetail?.product.slug === slugStr || initialDetail?.product.id === slugStr);

  const router = useRouter();
  const { user, getIdToken, openLoginModal } = useAuth();
  const { addToCart } = useCart();
  const mainImgRef = useRef<HTMLImageElement | null>(null);
  const galleryScrollRef = useRef<HTMLDivElement | null>(null);
  const topActionsRef = useRef<HTMLDivElement | null>(null);
  const exploreCatStripRef = useRef<HTMLDivElement | null>(null);
  const exploreCatLinkRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const lastTrackedViewIdRef = useRef<string | null>(null);

  const [showStickyBar, setShowStickyBar] = useState(false);
  const [sizeGuideOpen, setSizeGuideOpen] = useState(false);
  const [sizeGuideTab, setSizeGuideTab] = useState<"apparel" | "sneakers" | "jeans">("apparel");
  const [shareCopied, setShareCopied] = useState(false);

  const [pincodeInput, setPincodeInput] = useState("");
  const [pincodeChecking, setPincodeChecking] = useState(false);
  const [pincodeResult, setPincodeResult] = useState<{
    pincode: string;
    city: string;
    state: string;
    etaText: string;
  } | null>(null);
  const [pincodeError, setPincodeError] = useState<string | null>(null);

  const [product, setProduct] = useState<Product | null>(
    matchesInitial ? initialDetail!.product : null
  );
  const [related, setRelated] = useState<Product[]>(
    matchesInitial ? initialDetail!.related : []
  );
  const [exploreMore, setExploreMore] = useState<Product[]>(
    matchesInitial ? initialDetail!.exploreMore ?? [] : []
  );
  const [categories, setCategories] = useState<Category[]>(
    initialCategories ?? []
  );
  const [reviews, setReviews] = useState<ProductReview[]>(
    matchesInitial ? initialDetail!.reviews ?? [] : []
  );
  const [ratingSummary, setRatingSummary] = useState<RatingSummary>(
    matchesInitial
      ? initialDetail!.ratingSummary ?? { averageRating: 0, totalReviews: 0 }
      : { averageRating: 0, totalReviews: 0 }
  );

  const [selectedImage, setSelectedImage] = useState(0);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [selectedSize, setSelectedSize] = useState<string | undefined>(
    matchesInitial && initialDetail!.product.sizes?.length
      ? initialDetail!.product.sizes[0]
      : undefined
  );
  const [selectedColor, setSelectedColor] = useState<string | undefined>(
    matchesInitial && initialDetail!.product.colors?.length
      ? initialDetail!.product.colors[0]
      : undefined
  );
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  // Silent Auto-Unlocked Verified Delivered Review State
  const [canWriteReview, setCanWriteReview] = useState(false);
  const [verifiedBuyerName, setVerifiedBuyerName] = useState("Verified Buyer");
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [reviewImages, setReviewImages] = useState<string[]>([]);
  const [reviewVideos, setReviewVideos] = useState<string[]>([]);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewFeedback, setReviewFeedback] = useState<string | null>(null);

  const [loading, setLoading] = useState(!matchesInitial);
  const [reviewsLoading, setReviewsLoading] = useState(!matchesInitial);
  const [error, setError] = useState<string | null>(null);

  const checkPincode = async (rawPin: string, options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    const pin = rawPin.replace(/\D/g, "").slice(0, 6);
    if (!/^\d{6}$/.test(pin)) {
      if (!silent) setPincodeError("Enter a valid 6-digit pincode");
      return;
    }

    if (typeof window !== "undefined") {
      try {
        const cachedRaw = sessionStorage.getItem(`bkart_pincode:${pin}`);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as {
            pincode: string;
            city: string;
            state: string;
            etaText: string;
          };
          setPincodeInput(pin);
          setPincodeResult(cached);
          setPincodeError(null);
          return;
        }
      } catch {}
    }

    if (!silent) {
      setPincodeChecking(true);
      setPincodeError(null);
    }
    try {
      const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`);
      const data = await res.json();
      const row = Array.isArray(data) ? data[0] : null;
      const po = row?.PostOffice?.[0];
      if (row?.Status === "Success" && po) {
        const start = new Date(Date.now() + 4 * 86400000);
        const end = new Date(Date.now() + 6 * 86400000);
        const fmt = (d: Date) =>
          d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
        const resultObj = {
          pincode: pin,
          city: po.District || po.Name || "Your City",
          state: po.State || "India",
          etaText: `${fmt(start)} – ${fmt(end)}`,
        };
        if (silent) setPincodeInput(pin);
        setPincodeResult(resultObj);
        setPincodeError(null);
        if (typeof window !== "undefined") {
          try {
            sessionStorage.setItem(`bkart_pincode:${pin}`, JSON.stringify(resultObj));
          } catch {}
        }
      } else {
        setPincodeResult(null);
        if (!silent) {
          setPincodeError("Pincode not found. Check and try again.");
        }
      }
    } catch {
      if (!silent) {
        setPincodeError("Could not check pincode right now.");
      }
    } finally {
      if (!silent) setPincodeChecking(false);
    }
  };

  useEffect(() => {
    const saved = readLocalSavedAddress(user?.uid);
    const savedPin = saved?.pincode?.replace(/\D/g, "").slice(0, 6) || "";
    if (/^\d{6}$/.test(savedPin) && !pincodeInput) {
      checkPincode(savedPin, { silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  useEffect(() => {
    if (!product?.id || lastTrackedViewIdRef.current === product.id) return;
    lastTrackedViewIdRef.current = product.id;
    trackViewContent({
      id: product.id,
      name: product.name,
      category: product.category,
      value: product.effectivePrice,
    });
  }, [product?.id, product?.name, product?.category, product?.effectivePrice]);

  useEffect(() => {
    const el = topActionsRef.current;
    if (!el || !product) {
      setShowStickyBar(false);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        setShowStickyBar(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      },
      { threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [product?.id]);

  useEffect(() => {
    const activeSlug = (product?.category || "").toLowerCase();
    const strip = exploreCatStripRef.current;
    const link = activeSlug ? exploreCatLinkRefs.current[activeSlug] : null;
    if (!strip || !link) return;
    const targetLeft =
      link.offsetLeft - strip.clientWidth / 2 + link.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: "smooth" });
  }, [product?.category, categories.length, exploreMore.length]);

  useEffect(() => {
    const cachedCats = peekCachedCategories();
    if (cachedCats?.categories) {
      setCategories(cachedCats.categories);
    }
    fetchCategories()
      .then((res) => setCategories(res.categories ?? []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!params?.slug) return;
    const cachedDetail = peekCachedProductDetail(params.slug);
    const cachedListHit = cachedDetail
      ? null
      : peekCachedProductFromAnyList(params.slug);
    const instantProduct = cachedDetail?.product ?? cachedListHit?.product ?? null;

    if (cachedDetail) {
      setProduct(cachedDetail.product);
      setRelated(cachedDetail.related);
      setExploreMore(cachedDetail.exploreMore ?? []);
      setReviews(cachedDetail.reviews ?? []);
      setRatingSummary(cachedDetail.ratingSummary ?? { averageRating: 0, totalReviews: 0 });
      setLoading(false);
      setReviewsLoading(false);
    } else if (matchesInitial) {
      setLoading(false);
      setReviewsLoading(false);
    } else if (cachedListHit) {
      setProduct(cachedListHit.product);
      setRelated(cachedListHit.related);
      setExploreMore(cachedListHit.exploreMore ?? []);
      setReviews([]);
      setRatingSummary({ averageRating: 0, totalReviews: 0 });
      setLoading(false);
      setReviewsLoading(true);
    } else {
      setLoading(true);
      setReviewsLoading(true);
    }

    if (instantProduct) {
      setSelectedSize(
        instantProduct.sizes && instantProduct.sizes.length > 0
          ? instantProduct.sizes[0]
          : undefined
      );
      setSelectedColor(
        instantProduct.colors && instantProduct.colors.length > 0
          ? instantProduct.colors[0]
          : undefined
      );
    }
    setError(null);
    setSelectedImage(0);
    galleryScrollRef.current?.scrollTo({ left: 0, behavior: "auto" });
    setShowStickyBar(false);
    setQuantity(1);
    setDetailsExpanded(false);
    setReviewFeedback(null);
    setCanWriteReview(false);
    setReviewImages([]);
    setReviewVideos([]);

    fetchProductDetail(params.slug)
      .then((data) => {
        setProduct(data.product);
        setRelated(data.related);
        setExploreMore(data.exploreMore ?? []);
        setReviews(data.reviews ?? []);
        setRatingSummary(
          data.ratingSummary ?? { averageRating: 0, totalReviews: 0 }
        );
        setSelectedSize((prev) =>
          prev && data.product.sizes?.includes(prev)
            ? prev
            : data.product.sizes && data.product.sizes.length > 0
              ? data.product.sizes[0]
              : undefined
        );
        setSelectedColor((prev) =>
          prev && data.product.colors?.includes(prev)
            ? prev
            : data.product.colors && data.product.colors.length > 0
              ? data.product.colors[0]
              : undefined
        );
      })
      .catch((err: unknown) => {
        if (!instantProduct) {
          setError(
            err instanceof Error ? err.message : "Product could not be loaded."
          );
        }
      })
      .finally(() => {
        setLoading(false);
        setReviewsLoading(false);
      });
  }, [params?.slug]);

  // Automatically check silently if logged-in user has a DELIVERED order for this product
  useEffect(() => {
    if (!product || !user) {
      setCanWriteReview(false);
      return;
    }

    let active = true;
    (async () => {
      try {
        const token = await getIdToken();
        if (!token) return;
        const elig = await checkReviewEligibility(product.slug, "", token);
        if (active && elig.eligible) {
          setCanWriteReview(true);
          setVerifiedBuyerName(
            elig.buyerName || user.displayName || "Verified Buyer"
          );
        } else if (active) {
          setCanWriteReview(false);
        }
      } catch {
        if (active) setCanWriteReview(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [product, user, getIdToken]);

  const handleMediaSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    setUploadingMedia(true);
    setReviewFeedback(null);
    try {
      for (const file of files) {
        const dataUrl = await readFileAsDataUrl(file);
        const uploaded = await uploadReviewMedia(file.name, dataUrl);
        if (uploaded.mediaType === "video") {
          setReviewVideos((prev) => [...prev, uploaded.url].slice(0, 2));
        } else {
          setReviewImages((prev) => [...prev, uploaded.url].slice(0, 6));
        }
      }
    } catch (err: unknown) {
      setReviewFeedback(
        err instanceof Error ? err.message : "Media upload failed."
      );
    } finally {
      setUploadingMedia(false);
      e.target.value = "";
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product || !canWriteReview) return;
    setSubmittingReview(true);
    setReviewFeedback(null);

    try {
      const token = await getIdToken();
      const res = await submitProductReview(
        product.slug,
        {
          author: verifiedBuyerName,
          rating: reviewRating,
          comment: reviewComment,
          images: reviewImages,
          videos: reviewVideos,
        },
        token
      );
      setReviews(res.reviews);
      setRatingSummary(res.ratingSummary);
      setReviewComment("");
      setReviewRating(5);
      setReviewImages([]);
      setReviewVideos([]);
      setReviewFeedback("Thank you! Aapka review save ho gaya.");
    } catch (err: unknown) {
      setReviewFeedback(
        err instanceof Error ? err.message : "Could not submit review."
      );
    } finally {
      setSubmittingReview(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-[1380px] px-2.5 py-3 sm:px-5 lg:px-6 sm:py-4 min-h-[calc(100vh-110px)] space-y-4 animate-pulse">
        {/* BackBar Skeleton */}
        <div className="h-10 rounded-lg bg-white border border-gray-200 px-3 flex items-center justify-between">
          <div className="h-4 w-20 rounded bg-gray-200" />
          <div className="h-3.5 w-36 rounded bg-gray-100" />
        </div>

        {/* Main Product Card Skeleton */}
        <div className="grid grid-cols-1 gap-5 rounded-lg bg-white p-3.5 sm:p-5 md:p-6 shadow-card border border-gray-200 md:grid-cols-12">
          <div className="md:col-span-5 space-y-3">
            <div className="aspect-square md:max-h-[380px] lg:max-h-[410px] w-full rounded-lg bg-gray-200" />
            <div className="flex gap-2">
              {[0, 1, 2, 3, 4].map((idx) => (
                <div key={idx} className="h-12 w-12 md:h-14 md:w-14 rounded-md bg-gray-200" />
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div className="h-11 rounded-md bg-yellow-100" />
              <div className="h-11 rounded-md bg-amber-100" />
            </div>
          </div>

          <div className="md:col-span-7 space-y-4">
            <div className="h-5 w-40 rounded bg-red-100" />
            <div className="space-y-2">
              <div className="h-6 w-4/5 rounded bg-gray-200" />
              <div className="h-4 w-48 rounded bg-gray-200" />
            </div>
            <div className="h-20 w-full rounded-lg bg-yellow-50/70 border border-yellow-100" />
            <div className="space-y-2">
              <div className="h-4 w-28 rounded bg-gray-200" />
              <div className="flex gap-2">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="h-11 w-24 rounded-lg bg-gray-200" />
                ))}
              </div>
            </div>
            <div className="h-24 w-full rounded-lg bg-gray-100" />
          </div>
        </div>

        {/* Reviews Placeholder Skeleton (Keeps Footer Below Viewport) */}
        <div className="rounded-lg bg-white border border-gray-200 p-4 sm:p-6 space-y-3">
          <div className="h-5 w-36 rounded bg-gray-200" />
          <div className="h-24 w-full rounded-lg bg-gray-100" />
        </div>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-center">
        <div className="rounded-lg bg-white p-8 shadow-card border border-gray-200">
          <h1 className="text-lg font-bold text-bkart-ink">
            {error || "Product not found"}
          </h1>
          <Link
            href="/"
            className="mt-4 inline-flex items-center gap-2 rounded-md bg-bkart-yellow px-5 py-2.5 text-sm font-bold text-bkart-ink"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Home
          </Link>
        </div>
      </div>
    );
  }

  const colorVariants: ProductColorVariant[] = product.colorVariants ?? [];
  const activeVariant = colorVariants.find(
    (v) => v.color.toLowerCase() === (selectedColor || "").toLowerCase()
  );

  const images =
    activeVariant && activeVariant.images.length > 0
      ? activeVariant.images
      : product.images.length > 0
        ? product.images
        : [
            "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=800&q=80",
          ];
  const videos =
    activeVariant && activeVariant.videos && activeVariant.videos.length > 0
      ? activeVariant.videos
      : product.videos ?? [];
  const activeSizes =
    activeVariant && activeVariant.sizes && activeVariant.sizes.length > 0
      ? activeVariant.sizes
      : product.sizes ?? [];
  const activeDescription =
    activeVariant?.description && activeVariant.description.length > 20
      ? activeVariant.description
      : product.description;
  const activeHighlights =
    activeVariant?.highlights && activeVariant.highlights.length > 0
      ? activeVariant.highlights
      : product.highlights;

  const cartVariantProduct: Product = {
    ...product,
    images,
  };

  const handleSelectColor = (clr: string) => {
    setSelectedColor(clr);
    setSelectedImage(0);
    galleryScrollRef.current?.scrollTo({ left: 0, behavior: "auto" });
    const nextVar = colorVariants.find(
      (v) => v.color.toLowerCase() === clr.toLowerCase()
    );
    const nextSizes =
      nextVar && nextVar.sizes && nextVar.sizes.length > 0
        ? nextVar.sizes
        : product.sizes ?? [];
    if (nextSizes.length > 0 && (!selectedSize || !nextSizes.includes(selectedSize))) {
      setSelectedSize(nextSizes[0]);
    }
  };

  const startBuyNowCheckout = () => {
    const buyNowQty = Math.min(
      product.stock > 0 ? product.stock : 1,
      Math.max(1, quantity)
    );
    const buyNowItem: CartItem = {
      product: cartVariantProduct,
      quantity: buyNowQty,
      ...(selectedSize ? { selectedSize } : {}),
      ...(selectedColor ? { selectedColor } : {}),
    };
    let hasCompleteSavedAddress = false;
    try {
      sessionStorage.setItem(BUY_NOW_ITEM_KEY, JSON.stringify(buyNowItem));
      const cachedAddr = readLocalSavedAddress(user?.uid);
      hasCompleteSavedAddress = isAddressComplete(cachedAddr);
    } catch {
      // ignore storage failure
    }
    router.push(
      hasCompleteSavedAddress ? "/payment?mode=buy-now" : "/checkout?mode=buy-now"
    );
  };

  const handleBuyNow = () => {
    if (!user) {
      openLoginModal({
        reason: "Buy karne ke liye pehle Login karein",
        onSuccess: startBuyNowCheckout,
      });
      return;
    }
    startBuyNowCheckout();
  };

  const starCounts = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: reviews.filter((r) => r.rating === star).length,
  }));

  const unitEffectivePrice = product.effectivePrice;
  const totalEffectivePrice = unitEffectivePrice * quantity;
  const compareUnitPrice = product.isSaleActive ? product.price : product.mrp;
  const totalComparePrice = compareUnitPrice * quantity;

  const shortShareTitle =
    product.name.length > 52
      ? `${product.name.slice(0, 50).trimEnd()}…`
      : product.name;
  const discountVsMrp =
    product.mrp > unitEffectivePrice
      ? Math.round(((product.mrp - unitEffectivePrice) / product.mrp) * 100)
      : 0;
  const shareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/product/${product.slug}`
      : `https://bkart.shop/product/${product.slug}`;

  const handleQuickShare = async () => {
    const shareTitle = `${shortShareTitle} — ₹${unitEffectivePrice.toLocaleString("en-IN")}`;
    const shareText = `${shortShareTitle} • ₹${unitEffectivePrice.toLocaleString("en-IN")}${
      discountVsMrp > 0 ? ` (${discountVsMrp}% OFF)` : ""
    }`;

    try {
      const nav = navigator as Navigator & {
        share?: (data: ShareData) => Promise<void>;
      };
      if (nav.share) {
        await nav.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        return;
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 2000);
    } catch {}
  };

  const totalMrpCompare =
    product.mrp > unitEffectivePrice ? product.mrp * quantity : totalComparePrice;
  const totalSavedAmount = Math.max(0, totalMrpCompare - totalEffectivePrice);
  const mrpDiscountPct =
    totalMrpCompare > totalEffectivePrice
      ? Math.round(((totalMrpCompare - totalEffectivePrice) / totalMrpCompare) * 100)
      : 0;

  const renderActionButtons = (
    refObj: React.RefObject<HTMLDivElement | null>
  ) => (
    <div ref={refObj} className="grid grid-cols-2 gap-2.5 pt-1">
      <button
        type="button"
        disabled={product.stock <= 0}
        onClick={() =>
          addToCart(cartVariantProduct, quantity, undefined, mainImgRef.current, {
            selectedSize,
            selectedColor,
          })
        }
        className="flex items-center justify-center gap-1.5 rounded-md bg-bkart-yellow hover:bg-bkart-gold active:scale-[0.99] disabled:opacity-50 px-3 py-3 text-xs sm:text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm transition-all"
      >
        <ShoppingCart className="h-4 w-4" />
        ADD TO CART
      </button>
      <button
        type="button"
        disabled={product.stock <= 0}
        onClick={handleBuyNow}
        className="flex items-center justify-center gap-1.5 rounded-md bg-bkart-amber hover:bg-amber-500 active:scale-[0.99] disabled:opacity-50 px-3 py-3 text-xs sm:text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm transition-all"
      >
        <Zap className="h-4 w-4 fill-bkart-ink" />
        BUY NOW
      </button>
    </div>
  );

  const renderTrustBadges = () => (
    <div className="grid grid-cols-2 gap-2 pt-1">
      <div className="flex items-center gap-2 rounded-xl border border-gray-200/80 bg-slate-50/70 px-2.5 py-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
          <RotateCcw className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-black text-bkart-ink leading-tight">
            7-Day Easy Return
          </p>
          <p className="text-[10px] font-medium text-gray-500 truncate">
            Hassle-free exchange
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-gray-200/80 bg-slate-50/70 px-2.5 py-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
          <ShieldCheck className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-black text-bkart-ink leading-tight">
            Quality Checked
          </p>
          <p className="text-[10px] font-medium text-gray-500 truncate">
            Verified before packing
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-gray-200/80 bg-slate-50/70 px-2.5 py-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
          <BadgeCheck className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-black text-bkart-ink leading-tight">
            Cash on Delivery
          </p>
          <p className="text-[10px] font-medium text-gray-500 truncate">
            Available across India
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-xl border border-gray-200/80 bg-slate-50/70 px-2.5 py-2">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
          <Truck className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-black text-bkart-ink leading-tight">
            Live Tracking
          </p>
          <p className="text-[10px] font-medium text-gray-500 truncate">
            Track ID in My Orders
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-[1380px] px-2.5 pt-3 pb-24 sm:px-5 lg:px-6 sm:pt-4 md:pb-6 space-y-4">
      <BackBar label="Back" fallbackHref="/" rightText={product.name} />

      {/* MAIN PRODUCT OVERVIEW CARD */}
      <div className="grid grid-cols-1 gap-5 md:gap-6 lg:gap-8 rounded-lg bg-white p-3.5 sm:p-5 md:p-6 shadow-card border border-gray-200 md:grid-cols-12">
        {/* Left: Product Image Gallery + Action Buttons */}
        <div className="md:col-span-5 md:sticky md:top-24 self-start space-y-2.5">
          <div className="relative overflow-hidden rounded-lg border border-gray-200 bg-white aspect-square md:max-h-[360px] lg:max-h-[410px] w-full">
            {product.isSaleActive && (
              <div className="absolute left-2.5 top-2.5 z-10 pointer-events-none">
                <SaleSticker className="h-8 sm:h-9 w-auto object-contain drop-shadow" />
              </div>
            )}

            <div
              ref={galleryScrollRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (!el.clientWidth || images.length <= 1) return;
                const idx = Math.round(el.scrollLeft / el.clientWidth);
                if (idx !== selectedImage && idx >= 0 && idx < images.length) {
                  setSelectedImage(idx);
                }
              }}
              className="no-scrollbar flex h-full w-full overflow-x-auto snap-x snap-mandatory scroll-smooth"
            >
              {images.map((src, i) => (
                <div
                  key={`${src}-${i}`}
                  className="h-full w-full shrink-0 snap-center flex items-center justify-center p-1"
                >
                  <img
                    ref={i === selectedImage ? mainImgRef : undefined}
                    src={src}
                    alt={`${product.name} ${i + 1}`}
                    onClick={() => setLightboxImage(src)}
                    draggable={false}
                    className="h-full w-full object-contain cursor-zoom-in select-none"
                  />
                </div>
              ))}
            </div>

            {images.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Previous image"
                  onClick={() => {
                    const prevIdx = (selectedImage - 1 + images.length) % images.length;
                    setSelectedImage(prevIdx);
                    galleryScrollRef.current?.scrollTo({
                      left: prevIdx * galleryScrollRef.current.clientWidth,
                      behavior: "smooth",
                    });
                  }}
                  className="hidden sm:flex absolute left-2 top-1/2 -translate-y-1/2 z-10 h-8 w-8 items-center justify-center rounded-full bg-white/90 hover:bg-white border border-gray-200 text-bkart-ink shadow-sm transition-colors"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Next image"
                  onClick={() => {
                    const nextIdx = (selectedImage + 1) % images.length;
                    setSelectedImage(nextIdx);
                    galleryScrollRef.current?.scrollTo({
                      left: nextIdx * galleryScrollRef.current.clientWidth,
                      behavior: "smooth",
                    });
                  }}
                  className="hidden sm:flex absolute right-2 top-1/2 -translate-y-1/2 z-10 h-8 w-8 items-center justify-center rounded-full bg-white/90 hover:bg-white border border-gray-200 text-bkart-ink shadow-sm transition-colors"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <span className="pointer-events-none absolute right-2.5 bottom-2.5 z-10 rounded-full bg-slate-900/65 px-2 py-0.5 text-[10px] font-bold text-white tabular-nums">
                  {selectedImage + 1} / {images.length}
                </span>
              </>
            )}
          </div>

          {images.length > 1 && (
            <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1">
              {images.map((img, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    setSelectedImage(i);
                    galleryScrollRef.current?.scrollTo({
                      left: i * galleryScrollRef.current.clientWidth,
                      behavior: "smooth",
                    });
                  }}
                  className={`h-14 w-14 shrink-0 overflow-hidden rounded-md border-2 bg-white transition-all ${
                    selectedImage === i
                      ? "border-bkart-ink ring-2 ring-bkart-yellow"
                      : "border-gray-200 opacity-75 hover:opacity-100"
                  }`}
                >
                  <img
                    src={img}
                    alt={`${product.name} view ${i + 1}`}
                    decoding="async"
                    className="h-full w-full object-contain p-0.5"
                  />
                </button>
              ))}
            </div>
          )}

          {/* Classic Dual Action Buttons & 4-Pillar Trust Strip (Visible Right Below Thumbnails) */}
          {renderActionButtons(topActionsRef)}
          {renderTrustBadges()}
        </div>

        {/* Right: Dynamic Firebase-Driven Product Info */}
        <div className="md:col-span-7 space-y-3.5">
          {product.isSaleActive && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-black text-white tracking-wide">
                WEEKLY SALE • {product.saleDiscountPercent}% OFF
              </span>
              <CountdownTimer
                remainingMs={product.remainingMs}
                saleEndsAt={product.saleEndsAt}
                compact
              />
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-2.5">
              <h1 className="text-base sm:text-xl font-bold text-bkart-ink leading-snug">
                {product.name}
              </h1>
              <button
                type="button"
                onClick={handleQuickShare}
                aria-label="Share product"
                className="shrink-0 inline-flex items-center gap-1.5 rounded-full border border-gray-300 bg-white px-3 py-1.5 text-xs font-extrabold text-bkart-ink shadow-xs hover:border-bkart-ink hover:bg-yellow-50 transition-colors"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>{shareCopied ? "Link Copied!" : "Share"}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              {ratingSummary.totalReviews > 0 ? (
                <>
                  <a
                    href="#ratings-reviews"
                    className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 font-bold text-white hover:bg-emerald-700"
                  >
                    <span>{ratingSummary.averageRating}</span>
                    <Star className="h-3 w-3 fill-white" />
                  </a>
                  <a
                    href="#ratings-reviews"
                    className="font-medium text-gray-500 hover:text-bkart-ink"
                  >
                    {ratingSummary.totalReviews}{" "}
                    {ratingSummary.totalReviews === 1 ? "Rating" : "Ratings"}
                  </a>
                </>
              ) : (
                <span className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 font-bold text-white">
                  <span>New</span>
                  <Star className="h-3 w-3 fill-white" />
                </span>
              )}
              <span className="text-gray-300">•</span>
              <span
                className={`font-bold ${
                  product.stock > 0 ? "text-emerald-700" : "text-red-600"
                }`}
              >
                {product.stock > 0
                  ? `In Stock (${product.stock} left)`
                  : "Out of Stock"}
              </span>
            </div>
          </div>

          {/* Live Quantity-Multiplied Pricing Card */}
          <div className="rounded-lg bg-gradient-to-r from-yellow-50 to-white border border-bkart-gold/70 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-2xl sm:text-3xl font-black text-bkart-ink tabular-nums">
                ₹{totalEffectivePrice.toLocaleString("en-IN")}
              </span>
              {totalMrpCompare > totalEffectivePrice && (
                <span className="text-sm text-gray-400 line-through tabular-nums">
                  ₹{totalMrpCompare.toLocaleString("en-IN")}
                </span>
              )}
              {mrpDiscountPct > 0 && (
                <span className="text-sm font-extrabold text-emerald-700">
                  {mrpDiscountPct}% off
                </span>
              )}
            </div>

            {(totalSavedAmount > 0 || quantity > 1) && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                {totalSavedAmount > 0 && (
                  <span className="font-bold text-emerald-700">
                    You save ₹{totalSavedAmount.toLocaleString("en-IN")}
                  </span>
                )}
                {quantity > 1 && (
                  <span className="font-bold text-gray-600">
                    • ₹{unitEffectivePrice.toLocaleString("en-IN")} × {quantity}{" "}
                    items
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Dynamic Size & Color Variant Suggestions (From Firebase DB) */}
          {activeSizes.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs sm:text-sm font-bold text-gray-700">
                <div className="flex items-center gap-2">
                  <span>Select Size:</span>
                  {selectedSize && (
                    <span className="font-black text-bkart-ink">{selectedSize}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const lowerText = `${product.name} ${categories.find((c) => c.id === product.category || c.slug === product.category)?.name || product.category || ""}`.toLowerCase();
                    if (/shoe|sneaker|footwear|boot|loafer|slipper/.test(lowerText) || activeSizes.some((s) => /^uk\s*\d/i.test(s))) {
                      setSizeGuideTab("sneakers");
                    } else if (/jean|pant|cargo|trouser|denim|baggy/.test(lowerText) || activeSizes.every((s) => /^(26|28|30|32|34|36|38|40)$/.test(s.trim()))) {
                      setSizeGuideTab("jeans");
                    } else {
                      setSizeGuideTab("apparel");
                    }
                    setSizeGuideOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-gray-50 px-2 py-0.5 text-[11px] font-bold text-bkart-ink hover:border-bkart-ink hover:bg-bkart-yellow/30 transition-colors"
                >
                  <Ruler className="h-3 w-3" />
                  <span>Size Guide</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {activeSizes.map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setSelectedSize(sz)}
                    className={`min-w-10 rounded-md px-3 py-1.5 text-xs font-extrabold border transition-all ${
                      selectedSize === sz
                        ? "bg-[#FFDE00] border-bkart-ink text-bkart-ink ring-1 ring-bkart-ink shadow-sm"
                        : "bg-white border-gray-300 text-gray-700 hover:border-bkart-gold"
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          )}

          {product.colors && product.colors.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-gray-700">
                <span>Select Color:</span>
                {selectedColor && (
                  <span className="font-black text-bkart-ink">{selectedColor}</span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {product.colors.map((clr) => {
                  const variant = colorVariants.find(
                    (v) => v.color.toLowerCase() === clr.toLowerCase()
                  );
                  const thumb = variant?.images?.[0];
                  const isActive =
                    (selectedColor || "").toLowerCase() === clr.toLowerCase();

                  return (
                    <button
                      key={clr}
                      type="button"
                      onClick={() => handleSelectColor(clr)}
                      className={`inline-flex items-center gap-2 rounded-lg p-1.5 pr-3 text-xs font-extrabold border transition-all ${
                        isActive
                          ? "bg-[#FFDE00] border-bkart-ink text-bkart-ink ring-1 ring-bkart-ink shadow-sm"
                          : "bg-white border-gray-300 text-gray-700 hover:border-bkart-gold"
                      }`}
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={clr}
                          className="h-9 w-9 rounded object-contain border border-black/10 shrink-0 bg-white p-0.5"
                        />
                      ) : (
                        <span
                          className="ml-1.5 h-3.5 w-3.5 rounded-full border border-black/25 shrink-0"
                          style={{ backgroundColor: resolveSwatchColor(clr) }}
                        />
                      )}
                      <span>{clr}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quantity Selector */}
          <div className="flex items-center gap-3">
            <span className="text-xs sm:text-sm font-bold text-gray-700">
              Quantity:
            </span>
            <div className="inline-flex items-center rounded-md border border-gray-300 bg-white">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="px-3 py-1.5 text-bkart-ink hover:bg-gray-100"
                aria-label="Decrease quantity"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-9 text-center text-sm font-bold tabular-nums">
                {quantity}
              </span>
              <button
                type="button"
                onClick={() =>
                  setQuantity((q) => Math.min(product.stock || 99, q + 1))
                }
                className="px-3 py-1.5 text-bkart-ink hover:bg-gray-100"
                aria-label="Increase quantity"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Delivery & Pincode Checker */}
          <div className="rounded-lg border border-gray-200 bg-white p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-bkart-ink">
                <MapPin className="h-3.5 w-3.5 text-bkart-ink" />
                <span>Check Delivery & Estimated Date</span>
              </div>
              <span className="text-[11px] font-bold text-bkart-green">
                FREE Delivery
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={pincodeInput}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/\D/g, "").slice(0, 6);
                  setPincodeInput(cleaned);
                  setPincodeError(null);
                  if (cleaned.length < 6) setPincodeResult(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    checkPincode(pincodeInput);
                  }
                }}
                placeholder="Enter 6-digit pincode (e.g. 110001)"
                className="flex-1 rounded-md border border-gray-300 bg-gray-50 px-2.5 py-1.5 text-xs font-semibold text-bkart-ink placeholder:text-gray-400 focus:border-bkart-ink focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                disabled={pincodeChecking}
                onClick={() => checkPincode(pincodeInput)}
                className="shrink-0 rounded-md bg-bkart-ink px-3 py-1.5 text-xs font-black text-white hover:bg-black disabled:opacity-60 transition-colors"
              >
                {pincodeChecking ? "Checking..." : "Check"}
              </button>
            </div>
            {pincodeError && (
              <p className="text-[11px] font-semibold text-red-600">{pincodeError}</p>
            )}
            {pincodeResult && (
              <div className="flex items-start gap-2 rounded-md bg-green-50 border border-green-200 px-2.5 py-2 text-[11px] text-green-900">
                <Truck className="h-4 w-4 text-bkart-green shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-extrabold">
                    Delivery to {pincodeResult.city}, {pincodeResult.state} ({pincodeResult.pincode})
                  </p>
                  <p className="text-gray-700 font-medium">
                    Estimated by <span className="font-bold text-bkart-ink">{pincodeResult.etaText}</span> • Cash on Delivery & UPI available
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Compact Description (2 Lines) + Expand Arrow */}
          <div className="rounded-lg border border-gray-200 bg-gray-50/60 p-3.5 sm:p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-black uppercase tracking-wider text-gray-600">
                Product Details
              </h2>
              <button
                type="button"
                onClick={() => setDetailsExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded bg-white px-2.5 py-1 text-xs font-bold text-bkart-ink border border-gray-300 hover:bg-bkart-yellow/30 transition-colors"
              >
                <span>{detailsExpanded ? "Hide details" : "Full details"}</span>
                {detailsExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            <p
              className={`text-xs sm:text-sm leading-relaxed text-gray-700 ${
                detailsExpanded ? "" : "line-clamp-2"
              }`}
            >
              {activeDescription}
            </p>

            {detailsExpanded && activeHighlights.length > 0 && (
              <div className="pt-2 border-t border-gray-200 space-y-2">
                <p className="text-xs font-bold text-bkart-ink">
                  Key Highlights
                </p>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {activeHighlights.map((h, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2 text-xs text-gray-700"
                    >
                      <Check className="h-3.5 w-3.5 shrink-0 text-bkart-green mt-0.5" />
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* SECTION: PRODUCT PHOTOS & VIDEOS */}
      {(images.length > 0 || videos.length > 0) && (
        <section className="rounded-lg bg-white border border-gray-200 p-4 sm:p-6 shadow-card space-y-4">
          <div className="flex items-center justify-between border-b border-gray-200 pb-2.5">
            <h2 className="flex items-center gap-2 text-base sm:text-lg font-black text-bkart-ink">
              <ImageIcon className="h-4 w-4 text-bkart-amber" />
              Product Photos &amp; Videos
            </h2>
            <span className="text-xs font-semibold text-gray-500">
              {images.length} Photo{images.length === 1 ? "" : "s"}
              {videos.length > 0
                ? ` • ${videos.length} Video${videos.length === 1 ? "" : "s"}`
                : ""}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            {videos.length > 0 && (
              <div className="md:col-span-5 space-y-2">
                {videos.map((vid, idx) => (
                  <div
                    key={idx}
                    className="overflow-hidden rounded-lg border border-gray-200 bg-black"
                  >
                    <div className="flex items-center gap-1.5 bg-bkart-ink px-3 py-1.5 text-[11px] font-bold text-bkart-yellow">
                      <PlayCircle className="h-3.5 w-3.5" />
                      Product Video Preview
                    </div>
                    <video
                      src={vid}
                      controls
                      playsInline
                      preload="metadata"
                      className="w-full h-auto max-h-[75vh] object-contain block mx-auto bg-black"
                    />
                  </div>
                ))}
              </div>
            )}

            <div
              className={`${
                videos.length > 0 ? "md:col-span-7" : "md:col-span-12"
              } grid grid-cols-2 sm:grid-cols-3 gap-3`}
            >
              {images.map((img, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setLightboxImage(img)}
                  className="group relative aspect-square overflow-hidden rounded-lg border border-gray-200 bg-white flex items-center justify-center"
                >
                  <img
                    src={img}
                    alt={`${product.name} gallery ${idx + 1}`}
                    className="h-full w-full object-contain p-1 group-hover:scale-105 transition-transform duration-300"
                  />
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* SECTION: RATINGS & REVIEWS (Automatic — Write Option Appears ONLY for Delivered Buyers) */}
      <section
        id="ratings-reviews"
        className="rounded-lg bg-white border border-gray-200 p-4 sm:p-6 shadow-card space-y-5"
      >
        <div className="border-b border-gray-200 pb-2.5">
          <h2 className="text-base sm:text-lg font-black text-bkart-ink">
            Ratings &amp; Reviews
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Rating Summary Bars */}
          <div
            className={`${
              canWriteReview ? "lg:col-span-5" : "lg:col-span-12"
            } flex flex-col sm:flex-row gap-5 rounded-lg bg-gray-50 p-4 border border-gray-200`}
          >
            <div className="flex items-center gap-3 shrink-0">
              <div className="flex flex-col items-center justify-center rounded-lg bg-white px-4 py-3 border border-gray-200 shadow-sm">
                <div className="flex items-center gap-1 text-2xl font-black text-bkart-ink">
                  <span>
                    {ratingSummary.totalReviews > 0
                      ? ratingSummary.averageRating
                      : "0.0"}
                  </span>
                  <Star className="h-5 w-5 fill-bkart-amber text-bkart-amber" />
                </div>
                <span className="mt-0.5 text-[11px] font-semibold text-gray-500">
                  {ratingSummary.totalReviews}{" "}
                  {ratingSummary.totalReviews === 1 ? "Review" : "Reviews"}
                </span>
              </div>
              <div className="text-xs text-gray-600 max-w-[180px]">
                <p className="font-bold text-bkart-ink flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-bkart-green" />
                  Verified Feedback
                </p>
                <p className="mt-0.5">
                  Reviews from delivered B Kart orders.
                </p>
              </div>
            </div>

            <div className="flex-1 space-y-1.5">
              {starCounts.map(({ star, count }) => {
                const pct =
                  ratingSummary.totalReviews > 0
                    ? Math.round((count / ratingSummary.totalReviews) * 100)
                    : 0;
                return (
                  <div key={star} className="flex items-center gap-2 text-xs">
                    <span className="w-7 font-bold text-gray-700">{star} ★</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-200">
                      <div
                        className="h-full rounded-full bg-bkart-green transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-6 text-right text-[11px] text-gray-500">
                      {count}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Write Review Form — Automatically Shown ONLY When Admin Marked Buyer's Order DELIVERED */}
          {canWriteReview && (
            <form
              onSubmit={handleReviewSubmit}
              className="lg:col-span-7 rounded-lg border border-green-200 bg-green-50/30 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-black text-bkart-ink">
                  Write a Review
                </h3>
                <span className="inline-flex items-center gap-1 rounded bg-green-100 px-2 py-0.5 text-[10px] font-bold text-bkart-green">
                  <BadgeCheck className="h-3 w-3" /> Delivered Order Verified
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setReviewRating(star)}
                    aria-label={`Rate ${star} stars`}
                    className="p-0.5 transition-transform hover:scale-110"
                  >
                    <Star
                      className={`h-6 w-6 ${
                        star <= reviewRating
                          ? "fill-bkart-yellow text-bkart-amber"
                          : "text-gray-300"
                      }`}
                    />
                  </button>
                ))}
                <span className="ml-2 text-xs font-bold text-gray-600">
                  {reviewRating} / 5
                </span>
              </div>

              <textarea
                required
                rows={2}
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="Apna honest review likhein..."
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-xs sm:text-sm focus:border-bkart-ink focus:outline-none"
              />

              <div className="space-y-2">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-dashed border-gray-400 bg-white px-3 py-2 text-xs font-bold text-bkart-ink hover:bg-yellow-50">
                  <Camera className="h-4 w-4 text-bkart-amber" />
                  <Video className="h-4 w-4 text-bkart-ink" />
                  <span>
                    {uploadingMedia
                      ? "Uploading media..."
                      : "Add Photos or Videos"}
                  </span>
                  <input
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    onChange={handleMediaSelect}
                    className="hidden"
                  />
                </label>

                {(reviewImages.length > 0 || reviewVideos.length > 0) && (
                  <div className="flex flex-wrap gap-2">
                    {reviewImages.map((url, idx) => (
                      <div key={idx} className="relative h-14 w-14">
                        <img
                          src={url}
                          alt="Preview"
                          className="h-full w-full rounded border object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setReviewImages((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="absolute -right-1.5 -top-1.5 rounded-full bg-black text-white p-0.5"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                    {reviewVideos.map((url, idx) => (
                      <div key={idx} className="relative h-14 w-20">
                        <video
                          src={url}
                          className="h-full w-full rounded border object-cover bg-black"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setReviewVideos((prev) =>
                              prev.filter((_, i) => i !== idx)
                            )
                          }
                          className="absolute -right-1.5 -top-1.5 rounded-full bg-black text-white p-0.5"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submittingReview || uploadingMedia}
                className="rounded-md bg-bkart-yellow hover:bg-bkart-gold px-5 py-2.5 text-xs sm:text-sm font-black text-bkart-ink border border-bkart-ink/20"
              >
                {submittingReview ? "Submitting..." : "Submit Review"}
              </button>

              {reviewFeedback && (
                <p className="text-xs font-bold text-bkart-green">
                  {reviewFeedback}
                </p>
              )}
            </form>
          )}
        </div>

        {/* Reviews List */}
        {reviewsLoading && reviews.length === 0 ? (
          <div className="space-y-3 pt-1 animate-pulse">
            {[0, 1].map((idx) => (
              <div
                key={idx}
                className="rounded-lg border border-gray-100 bg-gray-50 p-3 space-y-2"
              >
                <div className="h-4 w-32 rounded bg-gray-200" />
                <div className="h-4 w-3/4 rounded bg-gray-200" />
              </div>
            ))}
          </div>
        ) : reviews.length === 0 ? (
          <p className="text-xs text-gray-500 pt-1">
            Abhi tak koi review nahi hai.
          </p>
        ) : (
          <div className="divide-y divide-gray-100 border-t border-gray-200 pt-2">
            {reviews.map((rev) => (
              <div key={rev.id} className="py-3.5 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-0.5 rounded bg-bkart-green px-1.5 py-0.5 text-[11px] font-bold text-white">
                    {rev.rating} <Star className="h-2.5 w-2.5 fill-white" />
                  </span>
                  <span className="text-xs font-bold text-bkart-ink">
                    {rev.author}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-600">
                    <BadgeCheck className="h-3 w-3 text-bkart-green" />
                    Verified Buyer
                  </span>
                  <span className="text-[11px] text-gray-400">
                    {new Date(rev.createdAt).toLocaleDateString("en-IN")}
                  </span>
                </div>

                <p className="text-xs sm:text-sm text-gray-700">{rev.comment}</p>

                {((rev.images && rev.images.length > 0) ||
                  (rev.videos && rev.videos.length > 0)) && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {(rev.images ?? []).map((img, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setLightboxImage(img)}
                        className="h-16 w-16 overflow-hidden rounded-md border border-gray-200"
                      >
                        <img
                          src={img}
                          alt="Customer review photo"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ))}
                    {(rev.videos ?? []).map((vid, i) => (
                      <video
                        key={i}
                        src={vid}
                        controls
                        playsInline
                        preload="metadata"
                        className="h-auto max-h-56 w-auto max-w-full rounded-md border border-gray-200 bg-black object-contain"
                      />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Related Same-Category Products */}
      {related.length > 0 && (
        <section className="rounded-lg bg-white border border-gray-200 p-4 sm:p-5 shadow-card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base sm:text-lg font-black text-bkart-ink capitalize">
              {product.category
                ? `Similar in ${product.category.replace(/-/g, " ")}`
                : "More Like This"}
            </h2>
            {product.category && (
              <Link
                href={`/?category=${encodeURIComponent(product.category)}#all-products`}
                className="text-xs font-extrabold text-bkart-blue hover:underline"
              >
                View All →
              </Link>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}

      {/* Cross-Category Store Recommendations (Jackets, Sneakers, Hoodies & More) */}
      {exploreMore.length > 0 && (
        <section className="rounded-xl bg-white border border-gray-200 p-4 sm:p-5 shadow-card space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm sm:text-lg font-black text-bkart-ink tracking-tight">
                More to Explore
              </h2>
              <p className="text-[11px] text-gray-500 truncate">
                Jackets, Sneakers &amp; Streetwear Drops
              </p>
            </div>
            <Link
              href="/#all-products"
              className="shrink-0 inline-flex items-center gap-1 rounded-full bg-bkart-ink hover:bg-black px-3.5 py-1.5 text-[11px] sm:text-xs font-extrabold text-[#FFDE00] shadow-sm transition-colors"
            >
              View Store <span aria-hidden="true">→</span>
            </Link>
          </div>

          {categories.length > 0 && (
            <div
              ref={exploreCatStripRef}
              className="no-scrollbar flex flex-nowrap items-center gap-2 overflow-x-auto pb-1 scroll-smooth"
            >
              {categories.map((cat) => {
                const isActive =
                  (product.category || "").toLowerCase() === cat.slug.toLowerCase();
                return (
                  <Link
                    key={cat.id}
                    ref={(el) => {
                      exploreCatLinkRefs.current[cat.slug.toLowerCase()] = el;
                    }}
                    href={`/?category=${encodeURIComponent(cat.slug)}#all-products`}
                    className={`shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-extrabold border transition-all ${
                      isActive
                        ? "bg-bkart-ink text-white border-bkart-ink shadow-sm"
                        : "bg-white text-gray-700 border-gray-200 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-bkart-ink/40 hover:text-bkart-ink"
                    }`}
                  >
                    {isActive && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#FFDE00]" />
                    )}
                    <span>{cat.name}</span>
                  </Link>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {exploreMore.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </section>
      )}

      {/* Mobile Sticky Bottom Action Bar — appears smoothly only after scrolling past top buttons */}
      <div
        aria-hidden={!showStickyBar}
        className={`md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-gray-200 bg-white/95 backdrop-blur px-3 py-2 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] transition-all duration-300 ease-out ${
          showStickyBar
            ? "translate-y-0 opacity-100"
            : "translate-y-full opacity-0 pointer-events-none"
        }`}
      >
        <div className="mx-auto flex max-w-xl items-center gap-2">
          <div className="min-w-0 pr-1">
            <p className="text-sm font-black text-bkart-ink leading-tight tabular-nums">
              ₹{totalEffectivePrice.toLocaleString("en-IN")}
            </p>
            {totalMrpCompare > totalEffectivePrice && (
              <p className="text-[10px] text-gray-400 line-through tabular-nums">
                ₹{totalMrpCompare.toLocaleString("en-IN")}
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={product.stock <= 0}
            onClick={() =>
              addToCart(cartVariantProduct, quantity, undefined, mainImgRef.current, {
                selectedSize,
                selectedColor,
              })
            }
            className="flex-1 flex items-center justify-center gap-1 rounded-md bg-bkart-yellow active:scale-[0.98] disabled:opacity-50 px-2.5 py-2.5 text-xs font-black text-bkart-ink border border-bkart-ink/20"
          >
            <ShoppingCart className="h-3.5 w-3.5" />
            ADD TO CART
          </button>
          <button
            type="button"
            disabled={product.stock <= 0}
            onClick={handleBuyNow}
            className="flex-1 flex items-center justify-center gap-1 rounded-md bg-bkart-amber hover:bg-amber-500 active:scale-[0.98] disabled:opacity-50 px-2.5 py-2.5 text-xs font-black text-bkart-ink border border-bkart-ink/20"
          >
            <Zap className="h-3.5 w-3.5 fill-bkart-ink" />
            BUY NOW
          </button>
        </div>
      </div>

      {/* Photo Lightbox Modal */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <img
            src={lightboxImage}
            alt="Full product preview"
            className="max-h-[85vh] max-w-full rounded-lg object-contain shadow-2xl"
          />
        </div>
      )}

      {/* Size Guide Modal */}
      {sizeGuideOpen && (
        <div
          onClick={() => setSizeGuideOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-xl bg-white shadow-2xl border border-gray-200 overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-gray-200 bg-gray-50 px-4 py-3">
              <div className="flex items-center gap-2">
                <Ruler className="h-4 w-4 text-bkart-ink" />
                <h3 className="text-sm sm:text-base font-black text-bkart-ink">
                  Size Guide & Fit Chart
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSizeGuideOpen(false)}
                className="rounded-md p-1 text-gray-500 hover:bg-gray-200 hover:text-bkart-ink"
                aria-label="Close Size Guide"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex border-b border-gray-200 bg-white px-4 pt-2 gap-2 text-xs font-bold">
              {(
                [
                  { id: "apparel", label: "Jackets & Hoodies" },
                  { id: "sneakers", label: "Sneakers" },
                  { id: "jeans", label: "Jeans & Pants" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSizeGuideTab(tab.id)}
                  className={`pb-2 px-2 border-b-2 transition-colors ${
                    sizeGuideTab === tab.id
                      ? "border-bkart-ink text-bkart-ink font-black"
                      : "border-transparent text-gray-500 hover:text-bkart-ink"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-4 space-y-3 max-h-[70vh] overflow-y-auto">
              {sizeGuideTab === "apparel" && (
                <>
                  <div className="overflow-x-auto rounded-lg border border-gray-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50 text-gray-700 font-black">
                        <tr>
                          <th className="px-3 py-2">Size</th>
                          <th className="px-3 py-2">Chest (in)</th>
                          <th className="px-3 py-2">Shoulder (in)</th>
                          <th className="px-3 py-2">Length (in)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-gray-700 font-medium">
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">S</td><td className="px-3 py-2">38</td><td className="px-3 py-2">17.5</td><td className="px-3 py-2">26</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">M</td><td className="px-3 py-2">40</td><td className="px-3 py-2">18.5</td><td className="px-3 py-2">27</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">L</td><td className="px-3 py-2">42</td><td className="px-3 py-2">19.5</td><td className="px-3 py-2">28</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">XL</td><td className="px-3 py-2">44</td><td className="px-3 py-2">20.5</td><td className="px-3 py-2">29</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">XXL</td><td className="px-3 py-2">46</td><td className="px-3 py-2">21.5</td><td className="px-3 py-2">30</td></tr>
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[11px] text-gray-600 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    <span className="font-bold text-bkart-ink">Fit Tip:</span> For Korean / oversized jackets & hoodies, pick your regular size for relaxed layering or go 1 size up for extra street drape.
                  </p>
                </>
              )}

              {sizeGuideTab === "sneakers" && (
                <>
                  <div className="overflow-x-auto rounded-lg border border-gray-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50 text-gray-700 font-black">
                        <tr>
                          <th className="px-3 py-2">UK / India</th>
                          <th className="px-3 py-2">EU</th>
                          <th className="px-3 py-2">Foot (cm)</th>
                          <th className="px-3 py-2">Inches</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-gray-700 font-medium">
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">UK 6</td><td className="px-3 py-2">40</td><td className="px-3 py-2">25.1</td><td className="px-3 py-2">9.9&quot;</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">UK 7</td><td className="px-3 py-2">41</td><td className="px-3 py-2">25.7</td><td className="px-3 py-2">10.1&quot;</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">UK 8</td><td className="px-3 py-2">42</td><td className="px-3 py-2">26.4</td><td className="px-3 py-2">10.4&quot;</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">UK 9</td><td className="px-3 py-2">43</td><td className="px-3 py-2">27.3</td><td className="px-3 py-2">10.7&quot;</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">UK 10</td><td className="px-3 py-2">44</td><td className="px-3 py-2">28.0</td><td className="px-3 py-2">11.0&quot;</td></tr>
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[11px] text-gray-600 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    <span className="font-bold text-bkart-ink">Fit Tip:</span> Measure heel-to-toe standing upright. If you have wide feet, choosing 1 size bigger gives better toe comfort.
                  </p>
                </>
              )}

              {sizeGuideTab === "jeans" && (
                <>
                  <div className="overflow-x-auto rounded-lg border border-gray-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-gray-50 text-gray-700 font-black">
                        <tr>
                          <th className="px-3 py-2">Size / Waist</th>
                          <th className="px-3 py-2">Hip (in)</th>
                          <th className="px-3 py-2">Outseam (in)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-gray-700 font-medium">
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">28 (S)</td><td className="px-3 py-2">38</td><td className="px-3 py-2">40</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">30 (M)</td><td className="px-3 py-2">40</td><td className="px-3 py-2">40.5</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">32 (L)</td><td className="px-3 py-2">42</td><td className="px-3 py-2">41</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">34 (XL)</td><td className="px-3 py-2">44</td><td className="px-3 py-2">41.5</td></tr>
                        <tr><td className="px-3 py-2 font-black text-bkart-ink">36 (XXL)</td><td className="px-3 py-2">46</td><td className="px-3 py-2">42</td></tr>
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[11px] text-gray-600 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                    <span className="font-bold text-bkart-ink">Fit Tip:</span> Baggy denim & parachute cargos come with relaxed thigh ease — select based on your true waist size.
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
