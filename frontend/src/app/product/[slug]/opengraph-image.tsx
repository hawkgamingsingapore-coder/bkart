import fs from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { Product, RatingSummary } from "@/types";

export const revalidate = 60;
export const alt = "B Kart Product Deal";
export const size = { width: 1200, height: 800 };
export const contentType = "image/png";

interface ProductOgResponse {
  product: Product;
  ratingSummary?: RatingSummary;
}

type SatoriFont = {
  name: string;
  data: ArrayBuffer;
  weight: 500 | 700 | 800;
  style: "normal";
};

let cachedFontsPromise: Promise<SatoriFont[] | undefined> | null = null;

async function readFontBuffer(filename: string): Promise<ArrayBuffer | null> {
  const candidates = [
    path.join(
      process.cwd(),
      "node_modules",
      "@fontsource",
      "plus-jakarta-sans",
      "files",
      filename
    ),
    path.join(
      process.cwd(),
      "frontend",
      "node_modules",
      "@fontsource",
      "plus-jakarta-sans",
      "files",
      filename
    ),
  ];
  for (const p of candidates) {
    try {
      const buf = await fs.readFile(p);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    } catch {
      // Try next candidate
    }
  }
  return null;
}

function loadBrandFonts(): Promise<SatoriFont[] | undefined> {
  if (!cachedFontsPromise) {
    cachedFontsPromise = (async () => {
      const [w500, w700, w800] = await Promise.all([
        readFontBuffer("plus-jakarta-sans-latin-500-normal.woff"),
        readFontBuffer("plus-jakarta-sans-latin-700-normal.woff"),
        readFontBuffer("plus-jakarta-sans-latin-800-normal.woff"),
      ]);
      const loaded: SatoriFont[] = [];
      if (w500) {
        loaded.push({
          name: "Plus Jakarta Sans",
          data: w500,
          weight: 500,
          style: "normal",
        });
      }
      if (w700) {
        loaded.push({
          name: "Plus Jakarta Sans",
          data: w700,
          weight: 700,
          style: "normal",
        });
      }
      if (w800) {
        loaded.push({
          name: "Plus Jakarta Sans",
          data: w800,
          weight: 800,
          style: "normal",
        });
      }
      return loaded.length > 0 ? loaded : undefined;
    })();
  }
  return cachedFontsPromise;
}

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

async function fetchProductForOg(slug: string): Promise<ProductOgResponse | null> {
  try {
    const res = await fetch(
      `${getBackendUrl()}/api/products/${encodeURIComponent(slug)}`,
      {
        next: { revalidate: 60 },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return null;
    return (await res.json()) as ProductOgResponse;
  } catch {
    return null;
  }
}

async function fetchImageAsDataUrl(url?: string): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "image/jpeg").toLowerCase();
    if (ct.includes("webp")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${ct};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

export default async function OpenGraphImage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [data, fonts] = await Promise.all([
    fetchProductForOg(slug),
    loadBrandFonts(),
  ]);
  const product = data?.product ?? null;
  const ratingSummary = data?.ratingSummary ?? { averageRating: 0, totalReviews: 0 };
  const fontFamily = fonts ? '"Plus Jakarta Sans"' : "sans-serif";

  if (!product) {
    return new ImageResponse(
      (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#0F172A",
            color: "#FFFFFF",
            fontFamily,
            borderTop: "12px solid #FFDE00",
            padding: "56px",
          }}
        >
          <div
            style={{
              display: "flex",
              backgroundColor: "#FFDE00",
              color: "#0F172A",
              padding: "12px 30px",
              borderRadius: "999px",
              fontSize: 28,
              fontWeight: 800,
              marginBottom: 24,
            }}
          >
            B KART
          </div>
          <div style={{ display: "flex", fontSize: 56, fontWeight: 800 }}>
            Korean Jackets, Sneakers &amp; Streetwear
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 28,
              fontWeight: 500,
              marginTop: 16,
              color: "#CBD5E1",
            }}
          >
            Free Delivery • Rs. 108 COD • bkart.shop
          </div>
        </div>
      ),
      { ...size, ...(fonts ? { fonts } : {}) }
    );
  }

  const imageDataUrl = await fetchImageAsDataUrl(product.images?.[0]);
  const shortTitle =
    product.name.length > 52
      ? `${product.name.slice(0, 50).trimEnd()}...`
      : product.name;
  const priceText = product.effectivePrice.toLocaleString("en-IN");
  const savingsAmt = Math.max(0, product.mrp - product.effectivePrice);
  const offPct =
    savingsAmt > 0 ? Math.round((savingsAmt / product.mrp) * 100) : 0;
  const showRating = ratingSummary.totalReviews > 0;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#F8FAFC",
          fontFamily,
        }}
      >
        {/* Clean Bold Header Bar */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: "#0F172A",
            borderBottom: "6px solid #FFDE00",
            padding: "18px 38px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: "16px",
            }}
          >
            <div
              style={{
                display: "flex",
                backgroundColor: "#FFDE00",
                color: "#0F172A",
                padding: "7px 22px",
                borderRadius: "999px",
                fontSize: 24,
                fontWeight: 800,
                letterSpacing: "0.03em",
              }}
            >
              B KART
            </div>
            {product.isSaleActive && product.saleDiscountPercent > 0 && (
              <div
                style={{
                  display: "flex",
                  backgroundColor: "#EF4444",
                  color: "#FFFFFF",
                  padding: "7px 18px",
                  borderRadius: "999px",
                  fontSize: 21,
                  fontWeight: 800,
                }}
              >
                {`SALE • ${product.saleDiscountPercent}% OFF`}
              </div>
            )}
          </div>

          <div
            style={{
              display: "flex",
              fontSize: 24,
              fontWeight: 800,
              color: "#FFDE00",
            }}
          >
            bkart.shop
          </div>
        </div>

        {/* Main 3:2 Mobile-Friendly Showcase (Large Text, Zero Clutter) */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            flex: 1,
            padding: "32px 38px",
            gap: "36px",
            alignItems: "stretch",
          }}
        >
          {/* Left: Big Clean Product Image */}
          <div
            style={{
              width: "490px",
              height: "648px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "#FFFFFF",
              borderRadius: "28px",
              border: "2px solid #E2E8F0",
              boxShadow: "0 12px 30px rgba(15, 23, 42, 0.08)",
              padding: "14px",
            }}
          >
            {imageDataUrl ? (
              <img
                src={imageDataUrl}
                alt={shortTitle}
                style={{
                  width: "100%",
                  height: "100%",
                  objectFit: "contain",
                }}
              />
            ) : (
              <div
                style={{
                  display: "flex",
                  fontSize: 38,
                  fontWeight: 800,
                  color: "#64748B",
                }}
              >
                B KART
              </div>
            )}
          </div>

          {/* Right: Big Title + Good Rating + Giant Price + Clean COD Badge */}
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              paddingTop: "6px",
              paddingBottom: "6px",
            }}
          >
            {/* Title & Optional Rating */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "18px",
              }}
            >
              {showRating && (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: "12px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "row",
                      alignItems: "center",
                      gap: "7px",
                      backgroundColor: "#16A34A",
                      color: "#FFFFFF",
                      padding: "7px 16px",
                      borderRadius: "10px",
                      fontSize: 25,
                      fontWeight: 800,
                    }}
                  >
                    <span>{String(ratingSummary.averageRating)}</span>
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="#FFFFFF">
                      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                    </svg>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      fontSize: 24,
                      fontWeight: 700,
                      color: "#475569",
                    }}
                  >
                    {`(${ratingSummary.totalReviews} ${
                      ratingSummary.totalReviews === 1 ? "Review" : "Reviews"
                    })`}
                  </div>
                </div>
              )}

              <div
                style={{
                  display: "flex",
                  fontSize: 48,
                  fontWeight: 800,
                  color: "#0F172A",
                  lineHeight: 1.16,
                  letterSpacing: "-0.02em",
                }}
              >
                {shortTitle}
              </div>
            </div>

            {/* Giant Hero Price Block */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                backgroundColor: "#FEF9C3",
                border: "3px solid #FACC15",
                borderRadius: "26px",
                padding: "26px 30px",
                gap: "12px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    fontSize: 22,
                    fontWeight: 800,
                    color: "#92400E",
                    letterSpacing: "0.05em",
                  }}
                >
                  {product.isSaleActive ? "WEEKLY SALE PRICE" : "SPECIAL STORE PRICE"}
                </div>
                {offPct > 0 && (
                  <div
                    style={{
                      display: "flex",
                      backgroundColor: "#16A34A",
                      color: "#FFFFFF",
                      padding: "6px 16px",
                      borderRadius: "10px",
                      fontSize: 25,
                      fontWeight: 800,
                    }}
                  >
                    {`${offPct}% OFF`}
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "baseline",
                  gap: "18px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexDirection: "row",
                    alignItems: "baseline",
                    color: "#0F172A",
                  }}
                >
                  <span style={{ fontSize: 44, fontWeight: 800, marginRight: 6 }}>
                    Rs.
                  </span>
                  <span style={{ fontSize: 112, fontWeight: 800, lineHeight: 1 }}>
                    {priceText}
                  </span>
                </div>
              </div>
            </div>

            {/* Clean Bottom Perk — clear of bottom-right timestamp overlay */}
            <div
              style={{
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                fontSize: 25,
                fontWeight: 800,
                color: "#1E293B",
                paddingRight: "110px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  flexDirection: "row",
                  alignItems: "center",
                  gap: "10px",
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#16A34A" strokeWidth="3">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <span>Cash on Delivery Available</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    ),
    { ...size, ...(fonts ? { fonts } : {}) }
  );
}
