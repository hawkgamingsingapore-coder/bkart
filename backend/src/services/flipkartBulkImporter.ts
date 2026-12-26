import crypto from "node:crypto";
import { Category, ProductColorVariant } from "../types";
import {
  addProductReview,
  createProduct,
  invalidateCatalogCache,
  invalidateReviewsCache,
  listCategories,
} from "./dataStore";
import { isR2Configured, uploadRemoteMediaToR2 } from "./r2Storage";

export interface StagedReview {
  id: string;
  author: string;
  rating: number;
  comment: string;
  images: string[];
  videos: string[];
  verifiedPurchase: boolean;
  createdAt: string;
  keep: boolean;
}

export interface StagedBulkProduct {
  tempId: string;
  sourceUrl: string;
  sourcePid: string;
  name: string;
  brand: string;
  category: string;
  description: string;
  highlights: string[];
  sizes: string[];
  colors: string[];
  colorVariants: ProductColorVariant[];
  originalPrice: number;
  originalMrp: number;
  price: number;
  mrp: number;
  stock: number;
  images: string[];
  videos: string[];
  isOnSale: boolean;
  saleDiscountPercent: number;
  saleDurationDays: number;
  sortOrder: number | null;
  saleOrder: number | null;
  reviews: StagedReview[];
  fetchedReviewsCount: number;
}

export interface PublishBulkItemInput {
  tempId?: string;
  sourceUrl?: string;
  sourcePid?: string;
  name: string;
  category: string;
  description: string;
  highlights: string[];
  sizes: string[];
  colors: string[];
  colorVariants?: ProductColorVariant[];
  price: number;
  mrp: number;
  stock: number;
  images: string[];
  videos?: string[];
  isOnSale?: boolean;
  saleDiscountPercent?: number;
  saleDurationDays?: number;
  sortOrder?: number | null;
  saleOrder?: number | null;
  reviews?: Array<{
    author: string;
    rating: number;
    comment: string;
    images?: string[];
    videos?: string[];
  }>;
}

const FLIPKART_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept:
    "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-IN,en;q=0.9",
  "Cache-Control": "no-cache",
};

function parseInrNumber(val: unknown): number {
  if (val === null || val === undefined || typeof val === "boolean") return 0;
  if (typeof val === "number") return Number.isFinite(val) ? Math.round(val) : 0;
  const cleaned = String(val).replace(/[^\d.]/g, "");
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

export function normalizeFlipkartImage(url: string, width = 1500, quality = 90): string {
  if (!url) return "";
  return url
    .replace(/\{@width\}/g, String(width))
    .replace(/\{@height\}/g, String(width))
    .replace(/\{@quality\}/g, String(quality))
    .replace(/\/image\/\d+\/\d+\//, `/image/${width}/${width}/`)
    .replace(/\/blobio\/\d+\/\d+\//, `/blobio/${width}/${width}/`);
}

function extractInitialState(html: string): Record<string, unknown> | null {
  const match = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function findDicts(
  node: unknown,
  predicate: (obj: Record<string, unknown>) => boolean,
  out: Record<string, unknown>[] = []
): Record<string, unknown>[] {
  if (Array.isArray(node)) {
    for (const item of node) findDicts(item, predicate, out);
    return out;
  }
  if (node && typeof node === "object") {
    const rec = node as Record<string, unknown>;
    if (predicate(rec)) out.push(rec);
    for (const v of Object.values(rec)) {
      if (v && typeof v === "object") findDicts(v, predicate, out);
    }
  }
  return out;
}

function isAntiBotOrGatedHtml(html: string, status: number): boolean {
  if (status === 403 || status === 429) return true;
  const lower = html.slice(0, 4000).toLowerCase();
  return (
    lower.includes("cf-turnstile") ||
    lower.includes("g-recaptcha") ||
    lower.includes("hcaptcha") ||
    lower.includes("verify you are human") ||
    lower.includes("are you a human")
  );
}

async function fetchHtmlPage(url: string, timeoutMs = 18000): Promise<{ ok: boolean; html: string; status: number; gated: boolean }> {
  const resp = await fetch(url, {
    headers: FLIPKART_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = await resp.text();
  const gated = isAntiBotOrGatedHtml(html, resp.status);
  return { ok: resp.ok && !gated, html, status: resp.status, gated };
}

function normalizeFlipkartProductUrl(rawUrl: string): { cleanUrl: string; pid: string; key: string } | null {
  try {
    const u = new URL(rawUrl.trim());
    if (!/(^|\.)flipkart\.com$/i.test(u.hostname)) return null;
    const pid = (u.searchParams.get("pid") || "").trim();

    // Case 1: Standard canonical product URL: /slug/p/itm...
    const itmMatch = u.pathname.match(/(\/[^?#]*\/p\/itm[a-z0-9]+)/i);
    if (itmMatch) {
      const cleanUrl = `${u.origin}${itmMatch[1]}${pid ? `?pid=${encodeURIComponent(pid)}` : ""}`;
      return { cleanUrl, pid: pid || itmMatch[1].split("/").pop() || "item", key: pid || itmMatch[1] };
    }

    // Case 2: Flipkart shortened/app share URL: /item/p/product?pid=... or /.../p/product?pid=...
    if (/\/p\//i.test(u.pathname) && pid) {
      const cleanUrl = `${u.origin}${u.pathname}?pid=${encodeURIComponent(pid)}`;
      return { cleanUrl, pid, key: pid };
    }

    return null;
  } catch {
    return null;
  }
}

export async function expandFlipkartBulkInput(
  rawInput: string,
  maxPerSearch = 40
): Promise<{ urls: string[]; warnings: string[] }> {
  const tokens = String(rawInput || "")
    .split(/[\r\n,\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));

  const seen = new Set<string>();
  const urls: string[] = [];
  const warnings: string[] = [];

  for (const token of tokens) {
    const direct = normalizeFlipkartProductUrl(token);
    if (direct) {
      if (!seen.has(direct.key)) {
        seen.add(direct.key);
        urls.push(direct.cleanUrl);
      }
      continue;
    }

    // Guard: never treat a /p/ product URL as a search listing page (prevents pulling recommendation cards!)
    try {
      const parsed = new URL(token);
      if (!/(^|\.)flipkart\.com$/i.test(parsed.hostname)) {
        warnings.push(`Skipped non-Flipkart URL: ${token}`);
        continue;
      }
      if (/\/p\//i.test(parsed.pathname)) {
        warnings.push(`Invalid Flipkart product URL (missing pid or itm ID): ${token}`);
        continue;
      }

      const page = await fetchHtmlPage(token, 18000);
      if (!page.ok) {
        warnings.push(
          page.gated
            ? `Skipped anti-bot gated page (no bypass): ${token}`
            : `Failed listing URL (${page.status}): ${token}`
        );
        continue;
      }

      const matches = page.html.match(/\/[a-z0-9-]+\/p\/itm[a-z0-9]+(?:\?[^"'\s<>]*)?/gi) || [];
      let addedFromListing = 0;
      for (const rel of matches) {
        if (addedFromListing >= maxPerSearch) break;
        const abs = rel.startsWith("http") ? rel : `https://www.flipkart.com${rel}`;
        const norm = normalizeFlipkartProductUrl(abs);
        if (norm && !seen.has(norm.key)) {
          seen.add(norm.key);
          urls.push(norm.cleanUrl);
          addedFromListing++;
        }
      }
      if (addedFromListing === 0) {
        warnings.push(`No product links found inside listing: ${token}`);
      }
    } catch (err) {
      warnings.push(
        `Invalid or unreachable URL (${token}): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return { urls, warnings };
}

function guessBestCategorySlug(name: string, categories: Category[], preferredCategory?: string): string {
  if (preferredCategory && preferredCategory !== "auto") {
    return preferredCategory;
  }
  const lower = name.toLowerCase();
  const findByRegex = (rx: RegExp): string | undefined =>
    categories.find((c) => rx.test(`${c.slug} ${c.name}`.toLowerCase()))?.slug;

  if (/shoe|sneaker|speedcat|high top|loafer|boot|footwear|slipper/.test(lower)) {
    return findByRegex(/sneaker|shoe|footwear/) || categories[0]?.slug || "sneakers";
  }
  if (/jean|cargo|trouser|pant|denim|jogger/.test(lower)) {
    return findByRegex(/jean|cargo|bottom|pant/) || categories[0]?.slug || "baggy-jeans-cargos";
  }
  if (/hoodie|sweatshirt|pullover|sweater|cardigan/.test(lower)) {
    return findByRegex(/hoodie|sweat/) || categories[0]?.slug || "hoodies";
  }
  if (/leather|biker|faux|rider|pu jacket/.test(lower)) {
    return findByRegex(/leather|biker/) || categories[0]?.slug || "leather-biker-jackets";
  }
  if (/jacket|bomber|varsity|denim jacket|windcheater/.test(lower)) {
    return findByRegex(/korean|jacket/) || categories[0]?.slug || "korean-jackets";
  }
  return categories[0]?.slug || "korean-jackets";
}

function cleanColorName(rawColor: string): string {
  const c = String(rawColor || "").trim();
  if (!c) return "";
  const map: Record<string, string> = {
    BLAC: "Black",
    BLK: "Black",
    WHIT: "White",
    WHT: "White",
    BRWN: "Brown",
    BEIG: "Beige",
    GREY: "Grey",
    GRY: "Grey",
    GREN: "Green",
    GRN: "Green",
    BLUE: "Blue",
    BLU: "Blue",
    NAVY: "Navy",
    RED: "Red",
    MRN: "Maroon",
  };
  return map[c.toUpperCase()] || c.replace(/\b\w/g, (m) => m.toUpperCase());
}

async function fetchReviewsForFlipkartUrl(
  pdpUrl: string,
  pid: string,
  reviewsLimit: number
): Promise<StagedReview[]> {
  if (reviewsLimit <= 0) return [];
  const revBase = pdpUrl.replace(/\/p\//, "/product-reviews/");
  const maxPages = reviewsLimit > 10 ? 3 : 1;
  const reviews: StagedReview[] = [];
  const seenIds = new Set<string>();
  const nowIso = new Date().toISOString();

  for (let pageNum = 1; pageNum <= maxPages && reviews.length < reviewsLimit; pageNum++) {
    const sep = revBase.includes("?") ? "&" : "?";
    const pageUrl = `${revBase}${sep}page=${pageNum}`;
    try {
      const page = await fetchHtmlPage(pageUrl, 14000);
      if (!page.ok) break;
      const rstate = extractInitialState(page.html);
      if (!rstate) break;
      const mws = (rstate.multiWidgetState || {}) as Record<string, unknown>;
      const wdata = (mws.widgetsData || {}) as Record<string, unknown>;
      const slots = (wdata.slots || []) as unknown[];
      const revNodes = findDicts(slots, (o) => o.type === "ProductReviewValue");
      if (revNodes.length === 0) break;

      for (const node of revNodes) {
        if (reviews.length >= reviewsLimit) break;
        const rawId = String(node.id || `${pageNum}_${reviews.length}`);
        const rid = `rev_${pid.toLowerCase()}_${crypto
          .createHash("md5")
          .update(rawId)
          .digest("hex")
          .slice(0, 10)}`;
        if (seenIds.has(rid)) continue;
        seenIds.add(rid);

        const rating = Math.min(5, Math.max(1, Math.round(Number(node.rating) || 5)));
        const titleTxt = String(node.title || "").trim();
        const bodyTxt = String(node.text || "").trim();
        const comment =
          titleTxt && bodyTxt
            ? `${titleTxt} — ${bodyTxt}`
            : bodyTxt || titleTxt || "Good quality product.";
        const author = String(node.author || "Verified Buyer").trim() || "Verified Buyer";

        const revImages: string[] = [];
        const rawImgs = Array.isArray(node.images) ? node.images : [];
        for (const im of rawImgs.slice(0, 4)) {
          const val = (im && typeof im === "object"
            ? ((im as Record<string, unknown>).value as Record<string, unknown> | undefined)
            : undefined) || {};
          let rawImUrl = typeof val.imageURL === "string" ? val.imageURL : "";
          if (!rawImUrl && typeof val.imageId === "string" && val.imageId) {
            rawImUrl = `https://rukminim1.flixcart.com/blobio/1200/1200/imr/${val.imageId}?q=90`;
          }
          if (rawImUrl) {
            revImages.push(normalizeFlipkartImage(rawImUrl, 1200, 90));
          }
        }

        const revVideos: string[] = [];
        const rawVids = Array.isArray(node.videos) ? node.videos : [];
        for (const v of rawVids.slice(0, 2)) {
          const vStr = JSON.stringify(v || {});
          const vMatch = vStr.match(/https:\/\/[^"'\s\\]+\.(?:m3u8|mp4)/i);
          if (vMatch) revVideos.push(vMatch[0]);
        }

        reviews.push({
          id: rid,
          author,
          rating,
          comment,
          images: revImages,
          videos: revVideos,
          verifiedPurchase: Boolean(node.certifiedBuyer ?? true),
          createdAt: nowIso,
          keep: true,
        });
      }
    } catch {
      break;
    }
  }

  return reviews;
}

function parsePdpCoreFromHtml(
  html: string,
  cleanUrl: string,
  pid: string
): {
  name: string;
  brand: string;
  description: string;
  highlights: string[];
  price: number;
  mrp: number;
  images: string[];
  videos: string[];
  sizes: string[];
  color: string;
  inStock: boolean;
  swatchLinks: Array<{ color: string; url: string; pid: string }>;
  slots: unknown[];
} | null {
  const state = extractInitialState(html);
  if (!state) return null;

  const mws = (state.multiWidgetState || {}) as Record<string, unknown>;
  const pdr = (mws.pageDataResponse || {}) as Record<string, unknown>;
  const seoData = (pdr.seoData || {}) as Record<string, unknown>;
  const schemas = Array.isArray(seoData.schema) ? seoData.schema : [];
  const prodSchema =
    (schemas.find(
      (x) => x && typeof x === "object" && ("offers" in x || "sku" in x)
    ) as Record<string, unknown> | undefined) || {};
  const wdata = (mws.widgetsData || {}) as Record<string, unknown>;
  const slots = Array.isArray(wdata.slots) ? wdata.slots : [];

  const name = String(prodSchema.name || "Flipkart Product").trim();
  const brandObj = prodSchema.brand as Record<string, unknown> | undefined;
  const brand = String(brandObj?.name || "").trim();

  let description = String(prodSchema.description || "").trim();
  if (!description || description.includes("Flipkart.com")) {
    description = `${name} — Quality checked product with Pan-India Cash on Delivery & express dispatch.`;
  }

  const offers = (prodSchema.offers || {}) as Record<string, unknown>;
  let price = parseInrNumber(offers.price);
  let mrp = 0;
  const pricingObjs = findDicts(
    slots,
    (o) => "mrp" in o || "finalPrice" in o || "fsp" in o
  );
  for (const po of pricingObjs) {
    if (!price && po.finalPrice !== undefined) price = parseInrNumber(po.finalPrice);
    if (!price && po.fsp !== undefined) price = parseInrNumber(po.fsp);
    if (!mrp && po.mrp !== undefined) mrp = parseInrNumber(po.mrp);
  }
  if (price <= 0) price = 499;
  if (mrp <= price) mrp = Math.round(price * 1.45);

  const rawSchemaImages = Array.isArray(prodSchema.image) ? prodSchema.image : [];
  const images = rawSchemaImages
    .filter((u): u is string => typeof u === "string" && u.startsWith("http"))
    .map((u) => normalizeFlipkartImage(u, 1500, 90))
    .slice(0, 10);

  if (images.length === 0) return null;

  const videos: string[] = [];
  for (const sl of slots) {
    const slStr = JSON.stringify(sl);
    const lower = slStr.toLowerCase();
    if (lower.includes("recommendation") || lower.includes("similar")) continue;
    const vMatches = slStr.match(/https:\/\/[^"'\s\\]+\.(?:m3u8|mp4)/gi) || [];
    for (const v of vMatches) {
      if (!videos.includes(v) && videos.length < 3) videos.push(v);
    }
  }

  const slotsHeadJson = JSON.stringify(slots.slice(0, 16));
  const sizeMatches =
    slotsHeadJson.match(
      /"(?:text|value|title|label)"\s*:\s*"(XS|S|M|L|XL|XXL|3XL|Free Size|6|7|8|9|10|11|12|28|30|32|34|36|38|40)"/g
    ) || [];
  const sizes: string[] = [];
  for (const rawMatch of sizeMatches) {
    const m = rawMatch.match(/:\s*"([^"]+)"/);
    if (m && !sizes.includes(m[1])) sizes.push(m[1]);
  }

  const color = cleanColorName(String(prodSchema.color || ""));

  // Extract Highlights from Flipkart key features widget if present
  const highlights: string[] = [];
  const specNodes = findDicts(slots.slice(0, 24), (o) => Array.isArray(o.highlights) || (o.type === "KeyFeaturesValue" && Array.isArray(o.features)));
  for (const sn of specNodes) {
    const arr = (Array.isArray(sn.highlights) ? sn.highlights : sn.features) as unknown[];
    for (const h of arr) {
      const txt = typeof h === "string" ? h.trim() : "";
      if (txt && !highlights.includes(txt) && highlights.length < 6) {
        highlights.push(txt);
      }
    }
  }
  if (highlights.length === 0) {
    if (brand) highlights.push(`Brand: ${brand}`);
    highlights.push("Quality Checked Before Dispatch");
    highlights.push("Cash on Delivery & Free Pan-India Shipping");
  }

  // Extract Color Swatch Variant Links from Swatch widgets (Classic baseUrl + Flipkart ATLAS_WIDGET)
  const swatchLinks: Array<{ color: string; url: string; pid: string }> = [];
  const seenSwatchPid = new Set<string>([pid]);

  const tryAddSwatch = (rawLabel: string, rawHref: string) => {
    const label = cleanColorName(rawLabel);
    if (!label || !rawHref || !rawHref.includes("/p/")) return;
    const abs = rawHref.startsWith("http")
      ? rawHref
      : `https://www.flipkart.com${rawHref}`;
    const norm = normalizeFlipkartProductUrl(abs);
    if (!norm || seenSwatchPid.has(norm.pid)) return;
    if (/^(XS|S|M|L|XL|XXL|3XL|\d{1,2})$/i.test(label)) return;
    seenSwatchPid.add(norm.pid);
    swatchLinks.push({ color: label, url: norm.cleanUrl, pid: norm.pid });
  };

  // Pattern A: Flipkart ATLAS_WIDGET variant-selector-image-view
  const atlasVariants = findDicts(
    slots.slice(0, 16),
    (o) =>
      Boolean(
        o.trackerData_0 &&
          typeof o.trackerData_0 === "object" &&
          o.box_0 &&
          typeof o.box_0 === "object"
      )
  );
  for (const av of atlasVariants) {
    if (swatchLinks.length >= 6) break;
    const tracking = (av.trackerData_0 as Record<string, unknown>)?.tracking as
      | Record<string, unknown>
      | undefined;
    const action = (av.box_0 as Record<string, unknown>)?.action as
      | Record<string, unknown>
      | undefined;
    const rawHref = typeof action?.url === "string" ? action.url : "";
    const rawLabel =
      typeof tracking?.contentTitle === "string" ? tracking.contentTitle : "";
    const moduleId = String(tracking?.moduleId || "");
    const params = action?.params as Record<string, unknown> | undefined;
    if (moduleId.includes("SWATCH_IMAGE") || params?.isSwatch) {
      tryAddSwatch(rawLabel, rawHref);
    }
  }

  // Pattern B: Classic Flipkart baseUrl swatch items
  const swatchCandidates = findDicts(
    slots.slice(0, 16),
    (o) =>
      typeof o.baseUrl === "string" &&
      o.baseUrl.includes("/p/") &&
      (typeof o.value === "string" || typeof o.color === "string" || typeof o.swatchValue === "string")
  );
  for (const sc of swatchCandidates) {
    if (swatchLinks.length >= 6) break;
    tryAddSwatch(
      String(sc.value || sc.color || sc.swatchValue || ""),
      String(sc.baseUrl || "")
    );
  }

  const inStock = !String(offers.availability || "").includes("OutOfStock");
  return {
    name,
    brand,
    description,
    highlights,
    price,
    mrp,
    images,
    videos,
    sizes,
    color,
    inStock,
    swatchLinks,
    slots,
  };
}

export async function scrapeFlipkartProductForStaging(
  cleanUrl: string,
  options: {
    reviewsLimit?: number;
    fetchVariants?: boolean;
    preferredCategory?: string;
    categories?: Category[];
  } = {}
): Promise<StagedBulkProduct | { error: string; url: string }> {
  const norm = normalizeFlipkartProductUrl(cleanUrl);
  if (!norm) {
    return { error: "Invalid Flipkart product URL", url: cleanUrl };
  }

  const categories = options.categories ?? (await listCategories());
  const reviewsLimit = Math.min(25, Math.max(0, Math.round(options.reviewsLimit ?? 12)));
  const fetchVariants = options.fetchVariants !== false;

  const page = await fetchHtmlPage(norm.cleanUrl, 18000);
  if (!page.ok) {
    return {
      error: page.gated
        ? "Flipkart anti-bot/CAPTCHA page — skipped cleanly"
        : `HTTP ${page.status}`,
      url: norm.cleanUrl,
    };
  }

  const core = parsePdpCoreFromHtml(page.html, norm.cleanUrl, norm.pid);
  if (!core) {
    return { error: "Could not parse product details or images from Flipkart HTML", url: norm.cleanUrl };
  }

  // If URL was /item/p/product?pid=..., resolve its true /slug/p/itm... path from HTML so reviews fetch reliably
  let canonicalProductUrl = norm.cleanUrl;
  if (!/\/p\/itm/i.test(canonicalProductUrl) && norm.pid) {
    const escapedPid = norm.pid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`(\\/[a-z0-9-]+\\/(?:p|product-reviews)\\/itm[a-z0-9]+[^"'\\s\\\\]*pid=${escapedPid})`, "i");
    const foundPath = page.html.match(rx)?.[1];
    if (foundPath) {
      const normalizedPath = foundPath.replace("/product-reviews/", "/p/").replace(/\\u0026/g, "&");
      canonicalProductUrl = `https://www.flipkart.com${normalizedPath.split("&")[0]}`;
    }
  }

  const category = guessBestCategorySlug(core.name, categories, options.preferredCategory);
  const fallbackSizes =
    core.sizes.length > 0
      ? core.sizes
      : category.includes("sneaker") || category.includes("shoe")
        ? ["6", "7", "8", "9", "10"]
        : category.includes("jean") || category.includes("cargo")
          ? ["28", "30", "32", "34", "36"]
          : ["M", "L", "XL", "XXL"];

  const primaryColor = core.color || "Standard";
  const colorVariants: ProductColorVariant[] = [
    {
      color: primaryColor,
      images: core.images,
      videos: core.videos,
      sizes: fallbackSizes,
      description: core.description,
      highlights: core.highlights,
    },
  ];

  // Fetch sibling color variants in parallel if enabled and present
  if (fetchVariants && core.swatchLinks.length > 0) {
    const varResults = await Promise.allSettled(
      core.swatchLinks.map(async (sw) => {
        const vp = await fetchHtmlPage(sw.url, 15000);
        if (!vp.ok) return null;
        const vCore = parsePdpCoreFromHtml(vp.html, sw.url, sw.pid);
        if (!vCore) return null;
        return {
          color: sw.color || vCore.color || "Variant",
          images: vCore.images,
          videos: vCore.videos,
          sizes: vCore.sizes.length > 0 ? vCore.sizes : fallbackSizes,
          description: vCore.description,
          highlights: vCore.highlights,
        } as ProductColorVariant;
      })
    );

    for (const r of varResults) {
      if (r.status === "fulfilled" && r.value) {
        const dup = colorVariants.some(
          (cv) => cv.color.toLowerCase() === r.value!.color.toLowerCase()
        );
        if (!dup) colorVariants.push(r.value);
      }
    }
  }

  const colors = colorVariants
    .map((v) => v.color)
    .filter((c) => c && c !== "Standard");

  const reviews = await fetchReviewsForFlipkartUrl(canonicalProductUrl, norm.pid, reviewsLimit);

  return {
    tempId: `tmp_${crypto.randomUUID().slice(0, 8)}`,
    sourceUrl: canonicalProductUrl,
    sourcePid: norm.pid,
    name: core.name,
    brand: core.brand,
    category,
    description: core.description,
    highlights: core.highlights,
    sizes: fallbackSizes,
    colors,
    colorVariants: colorVariants.length > 1 || colors.length > 0 ? colorVariants : [],
    originalPrice: core.price,
    originalMrp: core.mrp,
    price: core.price,
    mrp: core.mrp,
    stock: core.inStock ? 35 : 15,
    images: core.images,
    videos: core.videos,
    isOnSale: false,
    saleDiscountPercent: 40,
    saleDurationDays: 7,
    sortOrder: null,
    saleOrder: null,
    reviews,
    fetchedReviewsCount: reviews.length,
  };
}

export async function processBulkFlipkartUrlList(
  urls: string[],
  options: {
    reviewsLimit?: number;
    fetchVariants?: boolean;
    preferredCategory?: string;
  } = {}
): Promise<{
  items: StagedBulkProduct[];
  failures: Array<{ url: string; error: string }>;
}> {
  const categories = await listCategories();
  const items: StagedBulkProduct[] = [];
  const failures: Array<{ url: string; error: string }> = [];

  for (let i = 0; i < urls.length; i += 3) {
    const batch = urls.slice(i, i + 3);
    const settled = await Promise.allSettled(
      batch.map((url) =>
        scrapeFlipkartProductForStaging(url, {
          reviewsLimit: options.reviewsLimit,
          fetchVariants: options.fetchVariants,
          preferredCategory: options.preferredCategory,
          categories,
        })
      )
    );
    for (let idx = 0; idx < settled.length; idx++) {
      const res = settled[idx];
      if (res.status === "fulfilled") {
        if ("error" in res.value) {
          failures.push({ url: res.value.url, error: res.value.error });
        } else {
          items.push(res.value);
        }
      } else {
        failures.push({
          url: batch[idx],
          error: res.reason instanceof Error ? res.reason.message : "Scrape error",
        });
      }
    }
  }

  return { items, failures };
}

export async function processBulkFlipkartLinks(options: {
  rawInput: string;
  reviewsLimit?: number;
  maxPerSearch?: number;
  fetchVariants?: boolean;
  preferredCategory?: string;
}): Promise<{
  items: StagedBulkProduct[];
  failures: Array<{ url: string; error: string }>;
  warnings: string[];
}> {
  const { urls, warnings } = await expandFlipkartBulkInput(
    options.rawInput,
    Math.min(50, Math.max(1, options.maxPerSearch ?? 40))
  );
  const { items, failures } = await processBulkFlipkartUrlList(urls, options);
  return { items, failures, warnings };
}

export async function publishStagedBulkProducts(
  items: PublishBulkItemInput[],
  options: { uploadToR2?: boolean } = {}
): Promise<{
  publishedCount: number;
  reviewsCreated: number;
  r2UploadedCount: number;
  r2SkippedCount: number;
  r2FailedCount: number;
  r2Enabled: boolean;
  createdProducts: Array<{ id: string; name: string; reviewsCount: number }>;
  errors: Array<{ name: string; error: string }>;
}> {
  const shouldUploadR2 = options.uploadToR2 !== false && isR2Configured();
  let r2UploadedCount = 0;
  let r2SkippedCount = 0;
  let r2FailedCount = 0;
  let reviewsCreated = 0;
  const createdProducts: Array<{ id: string; name: string; reviewsCount: number }> = [];
  const errors: Array<{ name: string; error: string }> = [];

  for (const item of items) {
    try {
      const prodFolder = `bulk_${(item.sourcePid || crypto.randomUUID().slice(0, 8)).toLowerCase()}`;
      const urlCache = new Map<string, string>();

      const mirrorUrl = async (
        srcUrl: string,
        folder: string,
        filePrefix: string,
        kind: "image" | "video"
      ): Promise<string> => {
        if (!srcUrl) return srcUrl;
        if (urlCache.has(srcUrl)) return urlCache.get(srcUrl)!;
        if (!shouldUploadR2) return srcUrl;
        try {
          const res = await uploadRemoteMediaToR2({
            sourceUrl: srcUrl,
            folder,
            filePrefix,
            kind,
          });
          if (res.uploaded) r2UploadedCount++;
          else if (res.skipped) r2SkippedCount++;
          urlCache.set(srcUrl, res.url);
          return res.url;
        } catch {
          r2FailedCount++;
          return srcUrl;
        }
      };

      const finalImages = await Promise.all(
        (item.images || []).map((u, idx) =>
          mirrorUrl(u, `products/${prodFolder}`, `img_${String(idx + 1).padStart(2, "0")}`, "image")
        )
      );

      const finalVideos = await Promise.all(
        (item.videos || []).map((u, idx) =>
          mirrorUrl(u, `videos/${prodFolder}`, `vid_${String(idx + 1).padStart(2, "0")}`, "video")
        )
      );

      const finalVariants: ProductColorVariant[] = [];
      for (let vIdx = 0; vIdx < (item.colorVariants || []).length; vIdx++) {
        const v = item.colorVariants![vIdx];
        const vSlug = v.color.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 18) || `var${vIdx}`;
        const vImgs = await Promise.all(
          (v.images || []).map((u, idx) =>
            mirrorUrl(u, `products/${prodFolder}`, `${vSlug}_${String(idx + 1).padStart(2, "0")}`, "image")
          )
        );
        const vVids = await Promise.all(
          (v.videos || []).map((u, idx) =>
            mirrorUrl(u, `videos/${prodFolder}`, `${vSlug}_vid_${String(idx + 1).padStart(2, "0")}`, "video")
          )
        );
        finalVariants.push({
          ...v,
          images: vImgs,
          ...(vVids.length > 0 ? { videos: vVids } : {}),
        });
      }

      const created = await createProduct({
        name: String(item.name || "B Kart Product").trim(),
        category: String(item.category || ""),
        description: String(item.description || "").trim(),
        highlights: Array.isArray(item.highlights) ? item.highlights : [],
        sizes: Array.isArray(item.sizes) ? item.sizes : [],
        colors: Array.isArray(item.colors) ? item.colors : [],
        colorVariants: finalVariants.length > 0 ? finalVariants : undefined,
        sourceUrl: item.sourceUrl,
        mrp: Math.max(1, Math.round(Number(item.mrp) || 999)),
        price: Math.max(1, Math.round(Number(item.price) || 499)),
        stock: Math.max(0, Math.round(Number(item.stock ?? 35))),
        images: finalImages.filter(Boolean),
        videos: finalVideos.filter(Boolean),
        isNew: Boolean(item.isOnSale),
        sortOrder: item.sortOrder ?? null,
        saleOrder: item.saleOrder ?? null,
        putInWeeklySale: Boolean(item.isOnSale),
        saleDiscountPercent: item.isOnSale
          ? Math.min(90, Math.max(1, Math.round(Number(item.saleDiscountPercent ?? 40))))
          : 0,
        saleDurationDays: Math.min(30, Math.max(1, Math.round(Number(item.saleDurationDays ?? 7)))),
      });

      const revsToSave = Array.isArray(item.reviews) ? item.reviews : [];
      let prodRevsSaved = 0;
      for (let rIdx = 0; rIdx < revsToSave.length; rIdx++) {
        const rev = revsToSave[rIdx];
        const rImgs = await Promise.all(
          (rev.images || []).map((u, idx) =>
            mirrorUrl(u, `reviews/${created.id}`, `r${rIdx + 1}_${idx + 1}`, "image")
          )
        );
        const rVids = await Promise.all(
          (rev.videos || []).map((u, idx) =>
            mirrorUrl(u, `reviews/${created.id}`, `rv${rIdx + 1}_${idx + 1}`, "video")
          )
        );
        await addProductReview({
          productId: created.id,
          author: String(rev.author || "Verified Buyer"),
          rating: Math.min(5, Math.max(1, Math.round(Number(rev.rating) || 5))),
          comment: String(rev.comment || "Nice product"),
          images: rImgs.filter(Boolean),
          videos: rVids.filter(Boolean),
        });
        prodRevsSaved++;
        reviewsCreated++;
      }

      createdProducts.push({
        id: created.id,
        name: created.name,
        reviewsCount: prodRevsSaved,
      });
    } catch (err) {
      errors.push({
        name: item.name || item.sourceUrl || "Product",
        error: err instanceof Error ? err.message : "Failed to publish product",
      });
    }
  }

  invalidateCatalogCache();
  invalidateReviewsCache();

  return {
    publishedCount: createdProducts.length,
    reviewsCreated,
    r2UploadedCount,
    r2SkippedCount,
    r2FailedCount,
    r2Enabled: shouldUploadR2,
    createdProducts,
    errors,
  };
}
