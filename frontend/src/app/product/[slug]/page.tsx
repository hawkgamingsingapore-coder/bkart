import React from "react";
import type { Metadata } from "next";
import ProductDetailClient, {
  InitialProductDetailData,
} from "@/components/ProductDetailClient";
import { Category } from "@/types";

export const revalidate = 60;

function getBackendUrl(): string {
  const defaultBackend =
    process.env.NODE_ENV === "production"
      ? "https://bkart.onrender.com"
      : "http://127.0.0.1:5000";
  return (
    process.env.BACKEND_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    defaultBackend
  );
}

function getSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://bkart-qt92.netlify.app").replace(
    /\/+$/,
    ""
  );
}

async function fetchProductDetailServer(
  slug: string
): Promise<InitialProductDetailData | null> {
  try {
    const res = await fetch(
      `${getBackendUrl()}/api/products/${encodeURIComponent(slug)}`,
      {
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as InitialProductDetailData;
  } catch {
    return null;
  }
}

async function fetchCategoriesServer(): Promise<Category[] | null> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/categories`, {
      next: { revalidate: 60 },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { categories?: Category[] };
    return json.categories ?? null;
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const detail = await fetchProductDetailServer(slug);
  const product = detail?.product;
  const siteUrl = getSiteUrl();
  const pageUrl = `${siteUrl}/product/${encodeURIComponent(slug)}`;
  const ogImageUrl = `${siteUrl}/product/${encodeURIComponent(slug)}/opengraph-image`;

  if (!product) {
    return {
      title: "Product — B Kart Store",
      description:
        "Shop curated Korean jackets, leather jackets, hoodies & sneakers on B Kart. Free Pan-India delivery & Flat ₹108 COD.",
      openGraph: {
        title: "B Kart Store",
        description:
          "Shop curated Korean jackets, leather jackets, hoodies & sneakers on B Kart.",
        url: pageUrl,
        siteName: "B Kart",
        type: "website",
        images: [{ url: ogImageUrl, width: 1200, height: 800, alt: "B Kart" }],
      },
      twitter: {
        card: "summary_large_image",
        images: [ogImageUrl],
      },
    };
  }

  const shortTitle =
    product.name.length > 56
      ? `${product.name.slice(0, 54).trimEnd()}…`
      : product.name;
  const priceStr = `₹${product.effectivePrice.toLocaleString("en-IN")}`;
  const offPct =
    product.mrp > product.effectivePrice
      ? Math.round(((product.mrp - product.effectivePrice) / product.mrp) * 100)
      : 0;
  const totalReviews = detail?.ratingSummary?.totalReviews ?? 0;
  const avgRating = detail?.ratingSummary?.averageRating ?? 0;

  const ogTitle = `${shortTitle} — ${priceStr}${
    offPct > 0 ? ` (${offPct}% OFF)` : ""
  }`;
  const ogDescription = [
    totalReviews > 0
      ? `★ ${avgRating} (${totalReviews} ${totalReviews === 1 ? "Review" : "Reviews"})`
      : "✨ New Drop",
    product.mrp > product.effectivePrice
      ? `MRP ₹${product.mrp.toLocaleString("en-IN")}`
      : null,
    "Flat ₹108 COD",
    "Free Pan-India Delivery",
  ]
    .filter(Boolean)
    .join(" • ");

  return {
    title: `${ogTitle} | B Kart`,
    description: ogDescription,
    openGraph: {
      title: ogTitle,
      description: ogDescription,
      url: pageUrl,
      siteName: "B Kart",
      type: "website",
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 800,
          alt: shortTitle,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: ogTitle,
      description: ogDescription,
      images: [ogImageUrl],
    },
  };
}

export default async function ProductDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [detail, categories] = await Promise.all([
    fetchProductDetailServer(slug),
    fetchCategoriesServer(),
  ]);

  return (
    <ProductDetailClient
      initialDetail={detail}
      initialCategories={categories}
    />
  );
}
