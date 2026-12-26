import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getApps } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import {
  initFirebase,
  rtdbDelete,
  rtdbGet,
  rtdbPatch,
  rtdbPut,
} from "../config/firebase";
import {
  AutoDeliverySettings,
  Category,
  CustomerAddress,
  DeliveryStatus,
  Order,
  OrderItemInput,
  OrderTrackingEvent,
  Product,
  ProductColorVariant,
  ProductReview,
  RefundStatus,
  UserProfile,
} from "../types";
import { isSaleExpired } from "./saleAutomation";
import {
  colName,
  getStoreId,
  getStoreMeta,
  rtdbNode,
  StoreId,
} from "../config/storeContext";

const AUTO_DELIVERY_DOC_ID = "autoDelivery";

// Long-lived RAM caches updated in-place on writes to minimize Firebase reads
const CATALOG_CACHE_TTL_MS = 15 * 60_000;
const REVIEWS_CACHE_TTL_MS = 15 * 60_000;
const ORDERS_CACHE_TTL_MS = 10 * 60_000;
const USERS_CACHE_TTL_MS = 10 * 60_000;
const USER_PROFILE_CACHE_TTL_MS = 5 * 60_000;
const AUTH_USERS_CACHE_TTL_MS = 15 * 60_000;
const SETTINGS_CACHE_TTL_MS = 15 * 60_000;

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

interface CachedAuthUserSummary {
  uid: string;
  email: string | null;
  displayName: string | null;
  updatedAt: string;
}
let authUsersCache: CacheEntry<CachedAuthUserSummary[]> | null = null;

interface StoreRuntime {
  categoriesCache: CacheEntry<Category[]> | null;
  productsCache: CacheEntry<Product[]> | null;
  ordersCache: CacheEntry<Order[]> | null;
  allReviewsCache: CacheEntry<ProductReview[]> | null;
  allUsersCache: CacheEntry<UserProfile[]> | null;
  autoDeliverySettingsCache: CacheEntry<AutoDeliverySettings> | null;
  categoriesInflight: Promise<Category[]> | null;
  productsInflight: Promise<Product[]> | null;
  ordersInflight: Promise<Order[]> | null;
  allReviewsInflight: Promise<ProductReview[]> | null;
  allUsersInflight: Promise<UserProfile[]> | null;
  reviewsCache: Map<string, CacheEntry<ProductReview[]>>;
  userProfileCache: Map<string, CacheEntry<UserProfile | null>>;
  nextSaleExpiryCheckMs: number | null;
}

const storeRuntimes = new Map<StoreId, StoreRuntime>();

function ds(storeId: StoreId = getStoreId()): StoreRuntime {
  let rt = storeRuntimes.get(storeId);
  if (!rt) {
    rt = {
      categoriesCache: null,
      productsCache: null,
      ordersCache: null,
      allReviewsCache: null,
      allUsersCache: null,
      autoDeliverySettingsCache: null,
      categoriesInflight: null,
      productsInflight: null,
      ordersInflight: null,
      allReviewsInflight: null,
      allUsersInflight: null,
      reviewsCache: new Map(),
      userProfileCache: new Map(),
      nextSaleExpiryCheckMs: null,
    };
    storeRuntimes.set(storeId, rt);
  }
  return rt;
}

function recomputeNextSaleExpiry(products: Product[]): void {
  let earliest = Infinity;
  for (const p of products) {
    if (p.isOnSale && p.saleEndsAt) {
      const endMs = new Date(p.saleEndsAt).getTime();
      if (Number.isFinite(endMs) && endMs < earliest) {
        earliest = endMs;
      }
    }
  }
  ds().nextSaleExpiryCheckMs = earliest;
}

export function invalidateCatalogCache(): void {
  ds().categoriesCache = null;
  ds().productsCache = null;
  ds().nextSaleExpiryCheckMs = null;
}

export function invalidateOrdersCache(): void {
  ds().ordersCache = null;
}

export function invalidateReviewsCache(productId?: string): void {
  ds().allReviewsCache = null;
  if (productId) {
    ds().reviewsCache.delete(productId);
  } else {
    ds().reviewsCache.clear();
  }
}

export function invalidateUsersCache(): void {
  ds().allUsersCache = null;
  authUsersCache = null;
}

function upsertCategoryInCache(cat: Category): void {
  const rt = ds();
  if (!rt.categoriesCache) return;
  const next = [
    ...rt.categoriesCache.data.filter((c) => c.id !== cat.id),
    cat,
  ].sort(
    (a, b) =>
      (a.sortOrder ?? 99) - (b.sortOrder ?? 99) || a.name.localeCompare(b.name)
  );
  rt.categoriesCache = {
    data: next,
    expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
  };
}

function removeCategoryFromCache(id: string): void {
  const rt = ds();
  if (!rt.categoriesCache) return;
  rt.categoriesCache = {
    data: rt.categoriesCache.data.filter((c) => c.id !== id),
    expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
  };
}

function normalizeRankNumber(val: unknown): number | undefined {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : undefined;
}

function compareStoreProducts(a: Product, b: Product): number {
  const ao = typeof a.sortOrder === "number" && a.sortOrder > 0 ? a.sortOrder : Number.MAX_SAFE_INTEGER;
  const bo = typeof b.sortOrder === "number" && b.sortOrder > 0 ? b.sortOrder : Number.MAX_SAFE_INTEGER;
  if (ao !== bo) return ao - bo;
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

function upsertProductInCache(product: Product): void {
  const rt = ds();
  const normalized = normalizeProductRecord(product);
  if (rt.productsCache) {
    const next = [
      ...rt.productsCache.data.filter((p) => p.id !== normalized.id),
      normalized,
    ].sort(compareStoreProducts);
    rt.productsCache = {
      data: next,
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
    };
    recomputeNextSaleExpiry(next);
  } else {
    rt.nextSaleExpiryCheckMs = null;
  }
}

function removeProductFromCache(id: string): void {
  const rt = ds();
  if (!rt.productsCache) return;
  const next = rt.productsCache.data.filter((p) => p.id !== id);
  rt.productsCache = {
    data: next,
    expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
  };
  recomputeNextSaleExpiry(next);
}

function upsertOrderInCache(order: Order): void {
  const rt = ds();
  if (!rt.ordersCache) return;
  const next = [
    ...rt.ordersCache.data.filter((o) => o.id !== order.id),
    order,
  ].sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  rt.ordersCache = {
    data: next,
    expiresAt: Date.now() + ORDERS_CACHE_TTL_MS,
  };
}

function upsertUserInCache(profile: UserProfile): void {
  const rt = ds();
  rt.userProfileCache.set(profile.uid, {
    data: profile,
    expiresAt: Date.now() + USER_PROFILE_CACHE_TTL_MS,
  });
  if (rt.allUsersCache) {
    const next = [
      ...rt.allUsersCache.data.filter((u) => u.uid !== profile.uid),
      profile,
    ].sort(
      (a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    rt.allUsersCache = {
      data: next,
      expiresAt: Date.now() + USERS_CACHE_TTL_MS,
    };
  }
}

function upsertReviewInCaches(review: ProductReview): void {
  const rt = ds();
  const prodEntry = rt.reviewsCache.get(review.productId);
  if (prodEntry) {
    const next = [
      ...prodEntry.data.filter((r) => r.id !== review.id),
      review,
    ].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    rt.reviewsCache.set(review.productId, {
      data: next,
      expiresAt: Date.now() + REVIEWS_CACHE_TTL_MS,
    });
  }
  if (rt.allReviewsCache) {
    const nextAll = [
      ...rt.allReviewsCache.data.filter((r) => r.id !== review.id),
      review,
    ].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    rt.allReviewsCache = {
      data: nextAll,
      expiresAt: Date.now() + REVIEWS_CACHE_TTL_MS,
    };
  }
}

function removeReviewFromCaches(reviewId: string, productId?: string): void {
  if (productId) {
    const prodEntry = ds().reviewsCache.get(productId);
    if (prodEntry) {
      ds().reviewsCache.set(productId, {
        data: prodEntry.data.filter((r) => r.id !== reviewId),
        expiresAt: Date.now() + REVIEWS_CACHE_TTL_MS,
      });
    }
  } else {
    for (const [pid, entry] of ds().reviewsCache.entries()) {
      const filtered = entry.data.filter((r) => r.id !== reviewId);
      if (filtered.length !== entry.data.length) {
        ds().reviewsCache.set(pid, {
          data: filtered,
          expiresAt: Date.now() + REVIEWS_CACHE_TTL_MS,
        });
      }
    }
  }
  const rt = ds();
  const cachedAllRev = rt.allReviewsCache;
  if (cachedAllRev) {
    rt.allReviewsCache = {
      data: cachedAllRev.data.filter((r) => r.id !== reviewId),
      expiresAt: Date.now() + REVIEWS_CACHE_TTL_MS,
    };
  }
}

function getLocalStorePath(): string {
  return path.resolve(process.cwd(), "data", getStoreMeta().localStoreFilename);
}

interface LocalStoreSchema {
  products: Product[];
  categories?: Category[];
  orders: Order[];
  reviews?: ProductReview[];
  users?: Record<string, UserProfile>;
  autoDelivery?: AutoDeliverySettings;
}

// ---------- AUTO DELIVERY SETTINGS (RTDB Primary -> Firestore -> Local) ----------

export async function getAutoDeliverySettings(): Promise<AutoDeliverySettings> {
  const rt = ds();
  if (rt.autoDeliverySettingsCache && rt.autoDeliverySettingsCache.expiresAt > Date.now()) {
    return rt.autoDeliverySettingsCache.data;
  }

  const { db, enabled, rtdbEnabled } = initFirebase();
  let setting: AutoDeliverySettings | null = null;

  if (rtdbEnabled) {
    setting = await rtdbGet<AutoDeliverySettings>(rtdbNode("settings/autoDelivery"));
  } else if (enabled && db) {
    const doc = await db.collection(colName("settings")).doc(AUTO_DELIVERY_DOC_ID).get();
    if (doc.exists) {
      setting = doc.data() as AutoDeliverySettings;
    }
  } else {
    const store = readLocalStore();
    setting = store.autoDelivery ?? null;
  }

  const resolved: AutoDeliverySettings = {
    enabled: setting?.enabled !== false,
    updatedAt: setting?.updatedAt || new Date().toISOString(),
  };
  ds().autoDeliverySettingsCache = {
    data: resolved,
    expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS,
  };
  return resolved;
}

export async function setAutoDeliverySettings(
  nextEnabled: boolean
): Promise<AutoDeliverySettings> {
  const next: AutoDeliverySettings = {
    enabled: Boolean(nextEnabled),
    updatedAt: new Date().toISOString(),
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPut(rtdbNode("settings/autoDelivery"), next);
  } else if (enabled && db) {
    await db.collection(colName("settings")).doc(AUTO_DELIVERY_DOC_ID).set(next);
  } else {
    const store = readLocalStore();
    store.autoDelivery = next;
    writeLocalStore(store);
  }

  ds().autoDeliverySettingsCache = {
    data: next,
    expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS,
  };
  return next;
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "product"}-${crypto.randomBytes(2).toString("hex")}`;
}

function readLocalStore(): LocalStoreSchema {
  const dir = path.dirname(getLocalStorePath());
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(getLocalStorePath())) {
    const initial: LocalStoreSchema = {
      products: [],
      orders: [],
      reviews: [],
      users: {},
    };
    fs.writeFileSync(
      getLocalStorePath(),
      JSON.stringify(initial, null, 2),
      "utf-8"
    );
    return initial;
  }
  const raw = fs.readFileSync(getLocalStorePath(), "utf-8");
  return JSON.parse(raw) as LocalStoreSchema;
}

function writeLocalStore(data: LocalStoreSchema): void {
  const dir = path.dirname(getLocalStorePath());
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(getLocalStorePath(), JSON.stringify(data, null, 2), "utf-8");
}

function normalizeProductRecord(raw: Product): Product {
  const colorVariants: ProductColorVariant[] = Array.isArray(raw.colorVariants)
    ? raw.colorVariants
        .filter((v) => v && typeof v.color === "string" && v.color.trim())
        .map((v) => ({
          color: v.color.trim(),
          images: Array.isArray(v.images) ? v.images : [],
          videos: Array.isArray(v.videos) ? v.videos : [],
          sizes: Array.isArray(v.sizes) ? v.sizes : [],
          description: typeof v.description === "string" ? v.description : undefined,
          highlights: Array.isArray(v.highlights) ? v.highlights : undefined,
        }))
    : [];

  const sortOrder = normalizeRankNumber(raw.sortOrder);
  const saleOrder = normalizeRankNumber(raw.saleOrder);

  return {
    ...raw,
    category: raw.category ? String(raw.category).trim().toLowerCase() : "",
    highlights: Array.isArray(raw.highlights) ? raw.highlights : [],
    sizes: Array.isArray(raw.sizes) ? raw.sizes : [],
    colors: Array.isArray(raw.colors) ? raw.colors : [],
    ...(colorVariants.length > 0 ? { colorVariants } : {}),
    ...(sortOrder ? { sortOrder } : {}),
    ...(saleOrder ? { saleOrder } : {}),
    images: Array.isArray(raw.images) ? raw.images : [],
    videos: Array.isArray(raw.videos) ? raw.videos : [],
  };
}

function slugifyCategory(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// ---------- CATEGORIES (RTDB Primary -> Firestore -> Local) ----------

export async function listCategories(): Promise<Category[]> {
  const rt = ds();
  if (rt.categoriesCache && rt.categoriesCache.expiresAt > Date.now()) {
    return rt.categoriesCache.data;
  }
  if (rt.categoriesInflight) {
    return rt.categoriesInflight;
  }

  const inflight = (async () => {
    const { db, enabled, rtdbEnabled } = initFirebase();
    let result: Category[] = [];

    if (rtdbEnabled) {
      const map = await rtdbGet<Record<string, Category>>(rtdbNode("categories"));
      const items = map ? Object.values(map) : [];
      result = items.sort(
        (a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99) || a.name.localeCompare(b.name)
      );
    } else if (enabled && db) {
      const snap = await db.collection(colName("categories")).get();
      result = snap.docs
        .map((d) => d.data() as Category)
        .sort(
          (a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99) || a.name.localeCompare(b.name)
        );
    } else {
      const store = readLocalStore();
      result = [...(store.categories ?? [])].sort(
        (a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99) || a.name.localeCompare(b.name)
      );
    }

    rt.categoriesCache = { data: result, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS };
    return result;
  })();
  rt.categoriesInflight = inflight;

  try {
    return await inflight;
  } finally {
    rt.categoriesInflight = null;
  }
}

export async function createCategory(input: {
  name: string;
  sortOrder?: number;
}): Promise<Category> {
  const nowIso = new Date().toISOString();
  const slug = slugifyCategory(input.name) || `cat-${crypto.randomBytes(2).toString("hex")}`;
  const category: Category = {
    id: `cat_${slug}`,
    name: input.name.trim(),
    slug,
    sortOrder: Number.isFinite(input.sortOrder) ? Number(input.sortOrder) : 10,
    createdAt: nowIso,
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPut(`${rtdbNode("categories")}/${category.id}`, category);
  } else if (enabled && db) {
    await db.collection(colName("categories")).doc(category.id).set(category);
  } else {
    const store = readLocalStore();
    store.categories = [
      ...(store.categories ?? []).filter((c) => c.id !== category.id),
      category,
    ];
    writeLocalStore(store);
  }

  upsertCategoryInCache(category);
  return category;
}

export async function deleteCategory(id: string): Promise<boolean> {
  const { db, enabled, rtdbEnabled } = initFirebase();
  let deleted = false;

  if (rtdbEnabled) {
    const known = ds().categoriesCache?.data.some((c) => c.id === id);
    const exists = known || Boolean(await rtdbGet<Category>(`${rtdbNode("categories")}/${id}`));
    if (exists) {
      await rtdbDelete(`${rtdbNode("categories")}/${id}`);
      deleted = true;
    }
  } else if (enabled && db) {
    const ref = db.collection(colName("categories")).doc(id);
    const snap = await ref.get();
    if (snap.exists) {
      await ref.delete();
      deleted = true;
    }
  } else {
    const store = readLocalStore();
    const prev = store.categories?.length ?? 0;
    store.categories = (store.categories ?? []).filter((c) => c.id !== id);
    if (store.categories.length !== prev) {
      writeLocalStore(store);
      deleted = true;
    }
  }

  if (deleted) {
    removeCategoryFromCache(id);
  }
  return deleted;
}

export async function seedFirebaseIfEmpty(): Promise<void> {
  if (getStoreId() !== "bkart") {
    return;
  }
  const { enabled, rtdbEnabled } = initFirebase();

  if (rtdbEnabled) {
    const existingCats = await listCategories();
    if (existingCats.length === 0) {
      const nowIso = new Date().toISOString();
      const starterCats: Category[] = [
        { id: "cat_jackets", name: "Jackets", slug: "jackets", sortOrder: 1, createdAt: nowIso },
        { id: "cat_hoodies", name: "Hoodies", slug: "hoodies", sortOrder: 2, createdAt: nowIso },
        { id: "cat_tees", name: "Oversized Tees", slug: "oversized-tees", sortOrder: 3, createdAt: nowIso },
        { id: "cat_bottoms", name: "Pants & Cargos", slug: "pants-cargos", sortOrder: 4, createdAt: nowIso },
        { id: "cat_shoes", name: "Shoes", slug: "shoes", sortOrder: 5, createdAt: nowIso },
      ];
      const catMap: Record<string, Category> = {};
      for (const c of starterCats) catMap[c.id] = c;
      await rtdbPut(rtdbNode("categories"), catMap);
      ds().categoriesCache = {
        data: starterCats,
        expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
      };
    }
    return;
  }

  if (!rtdbEnabled && !enabled) {
    readLocalStore();
  }
}

// ---------- PRODUCTS (RTDB Primary -> Firestore -> Local) ----------

export async function listAllProducts(): Promise<Product[]> {
  const rt = ds();
  if (rt.productsCache && rt.productsCache.expiresAt > Date.now()) {
    return rt.productsCache.data;
  }
  if (rt.productsInflight) {
    return rt.productsInflight;
  }

  const inflight = (async () => {
    const { db, enabled, rtdbEnabled } = initFirebase();
    let result: Product[] = [];

    if (rtdbEnabled) {
      const map = await rtdbGet<Record<string, Product>>(rtdbNode("products"));
      const items = map ? Object.values(map).map(normalizeProductRecord) : [];
      result = items.sort(compareStoreProducts);
    } else if (enabled && db) {
      const snapshot = await db
        .collection(colName("products"))
        .orderBy("createdAt", "desc")
        .get();
      result = snapshot.docs
        .map((doc) => normalizeProductRecord(doc.data() as Product))
        .sort(compareStoreProducts);
    } else {
      const store = readLocalStore();
      result = [...store.products]
        .map(normalizeProductRecord)
        .sort(compareStoreProducts);
    }

    rt.productsCache = { data: result, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS };
    recomputeNextSaleExpiry(result);
    return result;
  })();
  rt.productsInflight = inflight;

  try {
    return await inflight;
  } finally {
    rt.productsInflight = null;
  }
}

export async function getProductByIdOrSlug(
  idOrSlug: string
): Promise<Product | null> {
  const all = await listAllProducts();
  return all.find((p) => p.id === idOrSlug || p.slug === idOrSlug) ?? null;
}

export interface CreateProductInput {
  name: string;
  category?: string;
  description: string;
  highlights?: string[];
  sizes?: string[];
  colors?: string[];
  colorVariants?: ProductColorVariant[];
  sourceUrl?: string;
  mrp: number;
  price: number;
  stock: number;
  images: string[];
  videos?: string[];
  isNew?: boolean;
  sortOrder?: number | null;
  saleOrder?: number | null;
  putInWeeklySale?: boolean;
  saleDiscountPercent?: number;
  saleDurationDays?: number;
}

export async function createProduct(
  input: CreateProductInput
): Promise<Product> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const putInSale =
    Boolean(input.putInWeeklySale) && (input.saleDiscountPercent ?? 0) > 0;
  const durationDays =
    input.saleDurationDays && input.saleDurationDays > 0
      ? input.saleDurationDays
      : 7;

  const cleanSortOrder = normalizeRankNumber(input.sortOrder);
  const cleanSaleOrder = normalizeRankNumber(input.saleOrder);

  const cleanVariants: ProductColorVariant[] = Array.isArray(input.colorVariants)
    ? input.colorVariants
        .filter((v) => v && typeof v.color === "string" && v.color.trim())
        .map((v) => ({
          color: v.color.trim(),
          images: Array.isArray(v.images) ? v.images.filter(Boolean) : [],
          videos: Array.isArray(v.videos) ? v.videos.filter(Boolean) : [],
          sizes: Array.isArray(v.sizes) ? v.sizes.filter(Boolean) : [],
          ...(v.description ? { description: v.description } : {}),
          ...(Array.isArray(v.highlights) && v.highlights.length > 0 ? { highlights: v.highlights } : {}),
        }))
    : [];

  const product: Product = {
    id: `prod_${crypto.randomUUID().slice(0, 8)}`,
    name: input.name.trim(),
    slug: slugify(input.name),
    category: input.category ? slugifyCategory(input.category) : "",
    description: input.description.trim(),
    highlights: (input.highlights ?? []).filter(Boolean),
    sizes: (input.sizes ?? []).map((s) => s.trim()).filter(Boolean),
    colors: (input.colors ?? []).map((c) => c.trim()).filter(Boolean),
    ...(cleanVariants.length > 0 ? { colorVariants: cleanVariants } : {}),
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
    mrp: Math.max(1, Math.round(input.mrp)),
    price: Math.max(1, Math.round(input.price)),
    stock: Math.max(0, Math.round(input.stock)),
    images:
      input.images.length > 0
        ? input.images
        : [
            "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=800&q=80",
          ],
    videos: (input.videos ?? []).filter(Boolean),
    isNew: input.isNew ?? putInSale,
    ...(cleanSortOrder ? { sortOrder: cleanSortOrder } : {}),
    ...(cleanSaleOrder ? { saleOrder: cleanSaleOrder } : {}),
    isOnSale: putInSale,
    saleDiscountPercent: putInSale
      ? Math.min(90, Math.max(1, Math.round(input.saleDiscountPercent ?? 10)))
      : 0,
    saleStartsAt: putInSale ? nowIso : null,
    saleEndsAt: putInSale
      ? new Date(now + durationDays * 24 * 60 * 60 * 1000).toISOString()
      : null,
    saleMovedToAllAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPut(`${rtdbNode("products")}/${product.id}`, product);
  } else if (enabled && db) {
    await db.collection(colName("products")).doc(product.id).set(product);
  } else {
    const store = readLocalStore();
    store.products.unshift(product);
    writeLocalStore(store);
  }

  upsertProductInCache(product);
  return product;
}

export async function updateProduct(
  id: string,
  updates: Partial<CreateProductInput> & { endSaleNow?: boolean }
): Promise<Product | null> {
  const existing = await getProductByIdOrSlug(id);
  if (!existing) return null;

  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  let isOnSale = existing.isOnSale;
  let saleDiscountPercent = existing.saleDiscountPercent;
  let saleStartsAt = existing.saleStartsAt;
  let saleEndsAt = existing.saleEndsAt;
  let saleMovedToAllAt = existing.saleMovedToAllAt;

  if (updates.endSaleNow) {
    isOnSale = false;
    saleDiscountPercent = 0;
    saleEndsAt = nowIso;
    saleMovedToAllAt = nowIso;
  } else if (typeof updates.putInWeeklySale === "boolean") {
    if (updates.putInWeeklySale) {
      const durationDays =
        updates.saleDurationDays && updates.saleDurationDays > 0
          ? updates.saleDurationDays
          : 7;
      isOnSale = true;
      saleDiscountPercent = Math.min(
        90,
        Math.max(
          1,
          Math.round(
            updates.saleDiscountPercent ?? (existing.saleDiscountPercent || 15)
          )
        )
      );
      saleStartsAt = nowIso;
      saleEndsAt = new Date(
        now + durationDays * 24 * 60 * 60 * 1000
      ).toISOString();
      saleMovedToAllAt = null;
    } else {
      isOnSale = false;
      saleDiscountPercent = 0;
      saleMovedToAllAt = nowIso;
    }
  } else if (typeof updates.saleDiscountPercent === "number" && isOnSale) {
    saleDiscountPercent = Math.min(
      90,
      Math.max(1, Math.round(updates.saleDiscountPercent))
    );
  }

  const { sortOrder: existingSortOrder, saleOrder: existingSaleOrder, ...restExisting } = existing;
  const nextSortOrder =
    updates.sortOrder !== undefined
      ? normalizeRankNumber(updates.sortOrder)
      : existingSortOrder;
  const nextSaleOrder =
    updates.saleOrder !== undefined
      ? normalizeRankNumber(updates.saleOrder)
      : existingSaleOrder;

  const updated: Product = {
    ...restExisting,
    name: updates.name !== undefined ? updates.name.trim() : existing.name,
    category:
      updates.category !== undefined
        ? slugifyCategory(updates.category)
        : existing.category || "",
    description:
      updates.description !== undefined
        ? updates.description.trim()
        : existing.description,
    highlights: updates.highlights ?? existing.highlights,
    sizes:
      updates.sizes !== undefined
        ? updates.sizes.map((s) => s.trim()).filter(Boolean)
        : existing.sizes ?? [],
    colors:
      updates.colors !== undefined
        ? updates.colors.map((c) => c.trim()).filter(Boolean)
        : existing.colors ?? [],
    ...(updates.colorVariants !== undefined
      ? updates.colorVariants.length > 0
        ? { colorVariants: updates.colorVariants }
        : { colorVariants: [] }
      : existing.colorVariants && existing.colorVariants.length > 0
        ? { colorVariants: existing.colorVariants }
        : {}),
    mrp: updates.mrp !== undefined ? Math.round(updates.mrp) : existing.mrp,
    price:
      updates.price !== undefined ? Math.round(updates.price) : existing.price,
    stock:
      updates.stock !== undefined
        ? Math.max(0, Math.round(updates.stock))
        : existing.stock,
    images:
      updates.images && updates.images.length > 0
        ? updates.images
        : existing.images,
    videos: updates.videos ?? existing.videos ?? [],
    isNew: updates.isNew !== undefined ? updates.isNew : existing.isNew,
    ...(nextSortOrder ? { sortOrder: nextSortOrder } : {}),
    ...(nextSaleOrder ? { saleOrder: nextSaleOrder } : {}),
    isOnSale,
    saleDiscountPercent,
    saleStartsAt,
    saleEndsAt,
    saleMovedToAllAt,
    updatedAt: nowIso,
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPut(`${rtdbNode("products")}/${updated.id}`, updated);
  } else if (enabled && db) {
    await db.collection(colName("products")).doc(updated.id).set(updated);
  } else {
    const store = readLocalStore();
    store.products = store.products.map((p) =>
      p.id === updated.id ? updated : p
    );
    writeLocalStore(store);
  }

  upsertProductInCache(updated);
  return updated;
}

export async function deleteProduct(id: string): Promise<boolean> {
  const { db, enabled, rtdbEnabled } = initFirebase();
  let deleted = false;

  if (rtdbEnabled) {
    const known = ds().productsCache?.data.some((p) => p.id === id);
    const exists = known || Boolean(await rtdbGet<Product>(`${rtdbNode("products")}/${id}`));
    if (exists) {
      await rtdbDelete(`${rtdbNode("products")}/${id}`);
      deleted = true;
    }
  } else if (enabled && db) {
    const docRef = db.collection(colName("products")).doc(id);
    const snap = await docRef.get();
    if (snap.exists) {
      await docRef.delete();
      deleted = true;
    }
  } else {
    const store = readLocalStore();
    const prevLen = store.products.length;
    store.products = store.products.filter((p) => p.id !== id);
    if (store.products.length !== prevLen) {
      writeLocalStore(store);
      deleted = true;
    }
  }

  if (deleted) {
    removeProductFromCache(id);
  }
  return deleted;
}

/**
 * Automatically expires Weekly Sale products whose 7-day window has ended,
 * strips the sale % off, and saves them cleanly in All Products.
 */
export async function expireEndedWeeklySales(): Promise<{
  expiredCount: number;
  movedProductIds: string[];
}> {
  const rt = ds();
  const nowMs = Date.now();
  // O(1) zero-read guard when cached sales have not reached expiry yet
  if (rt.nextSaleExpiryCheckMs !== null && nowMs < rt.nextSaleExpiryCheckMs) {
    return { expiredCount: 0, movedProductIds: [] };
  }

  const nowIso = new Date(nowMs).toISOString();
  const products = await listAllProducts();
  const expired = products.filter((p) => isSaleExpired(p, nowMs));

  if (expired.length === 0) {
    return { expiredCount: 0, movedProductIds: [] };
  }

  const { db, enabled, rtdbEnabled } = initFirebase();
  const movedProductIds = expired.map((p) => p.id);

  if (rtdbEnabled) {
    const updates: Record<string, unknown> = {};
    for (const p of expired) {
      updates[`${p.id}/isOnSale`] = false;
      updates[`${p.id}/saleDiscountPercent`] = 0;
      updates[`${p.id}/isNew`] = false;
      updates[`${p.id}/saleMovedToAllAt`] = nowIso;
      updates[`${p.id}/updatedAt`] = nowIso;
    }
    await rtdbPatch(rtdbNode("products"), updates);
  } else if (enabled && db) {
    const batch = db.batch();
    for (const p of expired) {
      batch.update(db.collection(colName("products")).doc(p.id), {
        isOnSale: false,
        saleDiscountPercent: 0,
        isNew: false,
        saleMovedToAllAt: nowIso,
        updatedAt: nowIso,
      });
    }
    await batch.commit();
  } else {
    const store = readLocalStore();
    store.products = store.products.map((p) => {
      if (!movedProductIds.includes(p.id)) return p;
      return {
        ...p,
        isOnSale: false,
        saleDiscountPercent: 0,
        isNew: false,
        saleMovedToAllAt: nowIso,
        updatedAt: nowIso,
      };
    });
    writeLocalStore(store);
  }

  const cachedProds = ds().productsCache;
  if (cachedProds) {
    const expiredSet = new Set(movedProductIds);
    const updatedList = cachedProds.data.map((p) =>
      expiredSet.has(p.id)
        ? {
            ...p,
            isOnSale: false,
            saleDiscountPercent: 0,
            isNew: false,
            saleMovedToAllAt: nowIso,
            updatedAt: nowIso,
          }
        : p
    );
    ds().productsCache = {
      data: updatedList,
      expiresAt: Date.now() + CATALOG_CACHE_TTL_MS,
    };
    recomputeNextSaleExpiry(updatedList);
  } else {
    ds().nextSaleExpiryCheckMs = null;
  }

  console.log(
    `[Sale Automation] Moved ${expired.length} expired Weekly Sale product(s) to All Products.`
  );
  return { expiredCount: expired.length, movedProductIds };
}

// ---------- USERS & SAVED ADDRESSES (RTDB Primary -> Firestore -> Local) ----------

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const rt = ds();
  const cached = rt.userProfileCache.get(uid);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }
  if (rt.allUsersCache && rt.allUsersCache.expiresAt > Date.now()) {
    const found = rt.allUsersCache.data.find((u) => u.uid === uid) ?? null;
    if (found) {
      ds().userProfileCache.set(uid, {
        data: found,
        expiresAt: Date.now() + USER_PROFILE_CACHE_TTL_MS,
      });
      return found;
    }
  }

  const { db, enabled, rtdbEnabled } = initFirebase();
  let profile: UserProfile | null = null;

  if (rtdbEnabled) {
    profile = await rtdbGet<UserProfile>(`${rtdbNode("users")}/${uid}`);
  } else if (enabled && db) {
    const doc = await db.collection(colName("users")).doc(uid).get();
    profile = doc.exists ? (doc.data() as UserProfile) : null;
  } else {
    const store = readLocalStore();
    profile = store.users?.[uid] ?? null;
  }

  ds().userProfileCache.set(uid, {
    data: profile,
    expiresAt: Date.now() + USER_PROFILE_CACHE_TTL_MS,
  });
  return profile;
}

export async function saveUserAddress(input: {
  uid: string;
  email: string | null;
  displayName: string | null;
  address: CustomerAddress;
}): Promise<UserProfile> {
  const existing = await getUserProfile(input.uid);
  const profile: UserProfile = {
    uid: input.uid,
    email: input.email,
    displayName: input.displayName,
    savedAddress: input.address,
    cart: existing?.cart ?? [],
    updatedAt: new Date().toISOString(),
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPatch(`${rtdbNode("users")}/${input.uid}`, {
      uid: profile.uid,
      email: profile.email,
      displayName: profile.displayName,
      savedAddress: profile.savedAddress,
      updatedAt: profile.updatedAt,
    });
  } else if (enabled && db) {
    await db.collection(colName("users")).doc(input.uid).set(profile, { merge: true });
  } else {
    const store = readLocalStore();
    store.users = store.users ?? {};
    store.users[input.uid] = profile;
    writeLocalStore(store);
  }

  upsertUserInCache(profile);
  return profile;
}

export async function getUserCart(uid: string): Promise<OrderItemInput[]> {
  const profile = await getUserProfile(uid);
  return Array.isArray(profile?.cart) ? profile!.cart! : [];
}

export async function saveUserCart(input: {
  uid: string;
  email: string | null;
  displayName: string | null;
  items: OrderItemInput[];
}): Promise<OrderItemInput[]> {
  const normalized: OrderItemInput[] = input.items
    .filter((i) => i && typeof i.productId === "string" && i.productId.trim())
    .map((i) => ({
      productId: i.productId.trim(),
      quantity: Math.max(1, Math.round(Number(i.quantity) || 1)),
      ...(i.selectedSize ? { selectedSize: String(i.selectedSize).trim() } : {}),
      ...(i.selectedColor ? { selectedColor: String(i.selectedColor).trim() } : {}),
    }));

  const existing = await getUserProfile(input.uid);
  const nextProfile: UserProfile = {
    uid: input.uid,
    email: input.email,
    displayName: input.displayName,
    savedAddress: existing?.savedAddress ?? null,
    cart: normalized,
    updatedAt: new Date().toISOString(),
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPatch(`${rtdbNode("users")}/${input.uid}`, {
      uid: nextProfile.uid,
      email: nextProfile.email,
      displayName: nextProfile.displayName,
      cart: normalized,
      updatedAt: nextProfile.updatedAt,
    });
  } else if (enabled && db) {
    await db.collection(colName("users")).doc(input.uid).set(nextProfile, { merge: true });
  } else {
    const store = readLocalStore();
    store.users = store.users ?? {};
    store.users[input.uid] = nextProfile;
    writeLocalStore(store);
  }

  upsertUserInCache(nextProfile);
  return normalized;
}

export async function recordUserLoginActivity(input: {
  uid: string;
  email: string | null;
  displayName: string | null;
}): Promise<void> {
  if (!input.uid) return;
  const nowIso = new Date().toISOString();
  const existing = await getUserProfile(input.uid).catch(() => null);
  const existingMs = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
  const shouldPersist = !existing || !Number.isFinite(existingMs) || Date.now() - existingMs > 15 * 60_000;

  const nextProfile: UserProfile = {
    uid: input.uid,
    email: input.email || existing?.email || null,
    displayName: input.displayName || existing?.displayName || null,
    savedAddress: existing?.savedAddress ?? null,
    cart: Array.isArray(existing?.cart) ? existing!.cart : [],
    updatedAt: nowIso,
  };

  if (shouldPersist) {
    const { db, enabled, rtdbEnabled } = initFirebase();
    if (rtdbEnabled) {
      await rtdbPatch(`${rtdbNode("users")}/${input.uid}`, {
        uid: nextProfile.uid,
        email: nextProfile.email,
        displayName: nextProfile.displayName,
        updatedAt: nowIso,
      }).catch(() => {});
    } else if (enabled && db) {
      await db.collection(colName("users")).doc(input.uid).set(nextProfile, { merge: true }).catch(() => {});
    } else {
      const store = readLocalStore();
      store.users = store.users ?? {};
      store.users[input.uid] = nextProfile;
      writeLocalStore(store);
    }
  }

  if (authUsersCache && Array.isArray(authUsersCache.data)) {
    authUsersCache.data = [
      {
        uid: nextProfile.uid,
        email: nextProfile.email,
        displayName: nextProfile.displayName,
        updatedAt: nowIso,
      },
      ...authUsersCache.data.filter((u) => u.uid !== nextProfile.uid),
    ];
  }
  upsertUserInCache(nextProfile);
}

// ---------- HEAVY DATA: ORDERS & MEDIA REVIEWS (Firestore Primary -> RTDB -> Local) ----------

export async function saveOrder(order: Order): Promise<Order> {
  const { db, enabled, rtdbEnabled } = initFirebase();

  if (enabled && db) {
    await db.collection(colName("orders")).doc(order.id).set(order);
  } else if (rtdbEnabled) {
    await rtdbPut(`${rtdbNode("orders")}/${order.id}`, order);
  } else {
    const store = readLocalStore();
    const index = store.orders.findIndex((o) => o.id === order.id);
    if (index >= 0) {
      store.orders[index] = order;
    } else {
      store.orders.unshift(order);
    }
    writeLocalStore(store);
  }

  upsertOrderInCache(order);
  return order;
}

export async function getOrderById(id: string): Promise<Order | null> {
  const rt = ds();
  if (rt.ordersCache && rt.ordersCache.expiresAt > Date.now()) {
    const hit = rt.ordersCache.data.find((o) => o.id === id);
    if (hit) return hit;
  }

  const { db, enabled, rtdbEnabled } = initFirebase();

  if (enabled && db) {
    const doc = await db.collection(colName("orders")).doc(id).get();
    return doc.exists ? (doc.data() as Order) : null;
  }

  if (rtdbEnabled) {
    return await rtdbGet<Order>(`${rtdbNode("orders")}/${id}`);
  }

  const store = readLocalStore();
  return store.orders.find((o) => o.id === id) ?? null;
}

export async function getOrderByNumber(orderNumber: string): Promise<Order | null> {
  const rt = ds();
  const target = orderNumber.trim();
  if (!target) return null;

  if (rt.ordersCache && rt.ordersCache.expiresAt > Date.now()) {
    const hit = rt.ordersCache.data.find((o) => o.orderNumber === target);
    if (hit) return hit;
  }

  const { db, enabled, rtdbEnabled } = initFirebase();

  if (enabled && db) {
    const snap = await db
      .collection(colName("orders"))
      .where("orderNumber", "==", target)
      .limit(1)
      .get();
    if (!snap.empty) {
      return snap.docs[0].data() as Order;
    }
    return null;
  }

  const all = await listOrders();
  return all.find((o) => o.orderNumber === target) ?? null;
}

export async function getOrderByGatewayRef(ref: string): Promise<Order | null> {
  const target = ref.trim();
  if (!target) return null;
  const targetUpper = target.toUpperCase();

  const all = await listOrders();
  return (
    all.find(
      (o) =>
        o.id === target ||
        o.orderNumber.toUpperCase() === targetUpper ||
        (o.gatewayMerchantOrderNo &&
          o.gatewayMerchantOrderNo.toUpperCase() === targetUpper) ||
        (o.razorpayOrderId && o.razorpayOrderId.toUpperCase() === targetUpper)
    ) ?? null
  );
}

export async function findPaidOrderByUtr(
  utr: string,
  excludeOrderId?: string
): Promise<Order | null> {
  const clean = utr.trim().toUpperCase();
  if (!clean) return null;

  const all = await listOrders();
  return (
    all.find(
      (o) =>
        o.status === "PAID" &&
        o.id !== excludeOrderId &&
        o.upiUtr &&
        o.upiUtr.trim().toUpperCase() === clean
    ) ?? null
  );
}

export async function listOrders(): Promise<Order[]> {
  const rt = ds();
  if (rt.ordersCache && rt.ordersCache.expiresAt > Date.now()) {
    return rt.ordersCache.data;
  }
  if (rt.ordersInflight) {
    return rt.ordersInflight;
  }

  const inflight = (async () => {
    const { db, enabled, rtdbEnabled } = initFirebase();
    let result: Order[] = [];

    if (enabled && db) {
      const snap = await db
        .collection(colName("orders"))
        .orderBy("createdAt", "desc")
        .get();
      result = snap.docs.map((doc) => doc.data() as Order);
    } else if (rtdbEnabled) {
      const map = await rtdbGet<Record<string, Order>>(rtdbNode("orders"));
      result = map
        ? Object.values(map).sort(
            (a, b) =>
              new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          )
        : [];
    } else {
      const store = readLocalStore();
      result = [...store.orders].sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    }

    rt.ordersCache = {
      data: result,
      expiresAt: Date.now() + ORDERS_CACHE_TTL_MS,
    };
    return result;
  })();
  rt.ordersInflight = inflight;

  try {
    return await inflight;
  } finally {
    rt.ordersInflight = null;
  }
}

async function adjustStockForOrder(
  order: Order,
  direction: -1 | 1
): Promise<void> {
  const { db, enabled, rtdbEnabled } = initFirebase();
  const nowIso = new Date().toISOString();

  if (rtdbEnabled) {
    const currentProducts = ds().productsCache?.data ?? (await listAllProducts());
    const byId = new Map(currentProducts.map((p) => [p.id, p]));
    const updates: Record<string, unknown> = {};
    const changedProducts: Product[] = [];

    for (const item of order.items) {
      const current =
        byId.get(item.productId) ??
        (await rtdbGet<Product>(`${rtdbNode("products")}/${item.productId}`));
      if (!current) continue;
      const nextStock = Math.max(0, current.stock + direction * item.quantity);
      updates[`${item.productId}/stock`] = nextStock;
      updates[`${item.productId}/updatedAt`] = nowIso;
      changedProducts.push({ ...current, stock: nextStock, updatedAt: nowIso });
    }

    if (Object.keys(updates).length > 0) {
      await rtdbPatch(rtdbNode("products"), updates);
      changedProducts.forEach(upsertProductInCache);
    }
    return;
  }

  if (enabled && db) {
    const changedProducts: Product[] = [];
    await db.runTransaction(async (tx) => {
      for (const item of order.items) {
        const ref = db.collection(colName("products")).doc(item.productId);
        const snap = await tx.get(ref);
        if (!snap.exists) continue;
        const current = snap.data() as Product;
        const nextStock = Math.max(0, current.stock + direction * item.quantity);
        tx.update(ref, {
          stock: nextStock,
          updatedAt: nowIso,
        });
        changedProducts.push({ ...current, stock: nextStock, updatedAt: nowIso });
      }
    });
    changedProducts.forEach(upsertProductInCache);
    return;
  }

  const store = readLocalStore();
  for (const item of order.items) {
    const p = store.products.find((prod) => prod.id === item.productId);
    if (p) {
      p.stock = Math.max(0, p.stock + direction * item.quantity);
      p.updatedAt = nowIso;
      upsertProductInCache(p);
    }
  }
  writeLocalStore(store);
}

export async function decrementStockForOrder(order: Order): Promise<void> {
  return adjustStockForOrder(order, -1);
}

export async function restoreStockForOrder(order: Order): Promise<void> {
  return adjustStockForOrder(order, 1);
}

export async function listProductReviews(
  productId: string
): Promise<ProductReview[]> {
  const rt = ds();
  const nowMs = Date.now();
  const cached = rt.reviewsCache.get(productId);
  if (cached && cached.expiresAt > nowMs) {
    return cached.data;
  }

  if (rt.allReviewsCache && rt.allReviewsCache.expiresAt > nowMs) {
    const fromAll = rt.allReviewsCache.data
      .filter((r) => r.productId === productId)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    ds().reviewsCache.set(productId, {
      data: fromAll,
      expiresAt: nowMs + REVIEWS_CACHE_TTL_MS,
    });
    return fromAll;
  }

  const { db, enabled, rtdbEnabled } = initFirebase();
  let items: ProductReview[] = [];

  if (enabled && db) {
    const snap = await db
      .collection(colName("reviews"))
      .where("productId", "==", productId)
      .get();
    items = snap.docs
      .map((d) => d.data() as ProductReview)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  } else if (rtdbEnabled) {
    const map = await rtdbGet<Record<string, ProductReview>>(rtdbNode("reviews"));
    const list = map ? Object.values(map) : [];
    items = list
      .filter((r) => r.productId === productId)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  } else {
    const store = readLocalStore();
    items = (store.reviews ?? [])
      .filter((r) => r.productId === productId)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  }

  ds().reviewsCache.set(productId, {
    data: items,
    expiresAt: Date.now() + REVIEWS_CACHE_TTL_MS,
  });
  return items;
}

export async function addProductReview(input: {
  productId: string;
  author: string;
  rating: number;
  comment: string;
  images?: string[];
  videos?: string[];
  orderNumber?: string;
}): Promise<ProductReview> {
  const review: ProductReview = {
    id: `rev_${crypto.randomUUID().slice(0, 8)}`,
    productId: input.productId,
    author: input.author.trim() || "Verified Buyer",
    rating: Math.min(5, Math.max(1, Math.round(input.rating))),
    comment: input.comment.trim(),
    images: (input.images ?? []).filter(Boolean),
    videos: (input.videos ?? []).filter(Boolean),
    ...(input.orderNumber ? { orderNumber: input.orderNumber } : {}),
    verifiedPurchase: true,
    createdAt: new Date().toISOString(),
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (enabled && db) {
    await db.collection(colName("reviews")).doc(review.id).set(review);
  } else if (rtdbEnabled) {
    await rtdbPut(`${rtdbNode("reviews")}/${review.id}`, review);
  } else {
    const store = readLocalStore();
    store.reviews = [review, ...(store.reviews ?? [])];
    writeLocalStore(store);
  }

  upsertReviewInCaches(review);
  return review;
}

export async function updateOrderTracking(
  orderId: string,
  input: {
    deliveryStatus: DeliveryStatus;
    currentLocation?: string | null;
    trackingNumber?: string | null;
    courierName?: string | null;
    note?: string | null;
  }
): Promise<Order | null> {
  const existing = await getOrderById(orderId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const nextLocation =
    input.currentLocation !== undefined
      ? (input.currentLocation || "").trim() || null
      : existing.currentLocation ?? null;

  const history: OrderTrackingEvent[] = Array.isArray(existing.trackingHistory)
    ? [...existing.trackingHistory]
    : [];

  const brand = getStoreMeta().brandName;
  history.unshift({
    status: input.deliveryStatus,
    location:
      nextLocation ||
      (input.deliveryStatus === "DELIVERED"
        ? `${existing.address?.city || "Customer Address"}`
        : `${brand} Hub`),
    note: input.note?.trim() || undefined,
    timestamp: nowIso,
  });

  const updated: Order = {
    ...existing,
    deliveryStatus: input.deliveryStatus,
    currentLocation: nextLocation,
    trackingNumber:
      input.trackingNumber !== undefined
        ? (input.trackingNumber || "").trim() || null
        : existing.trackingNumber ?? null,
    courierName:
      input.courierName !== undefined
        ? (input.courierName || "").trim() || null
        : existing.courierName ?? null,
    trackingHistory: history.slice(0, 25),
    affiliateStatus: existing.affiliateStatus,
    cancelledAt:
      input.deliveryStatus === "CANCELLED"
        ? existing.cancelledAt || nowIso
        : existing.cancelledAt ?? null,
    cancelledBy:
      input.deliveryStatus === "CANCELLED"
        ? existing.cancelledBy || "ADMIN"
        : existing.cancelledBy ?? null,
    deliveredAt:
      input.deliveryStatus === "DELIVERED"
        ? existing.deliveredAt || nowIso
        : null,
  };

  return saveOrder(updated);
}

function orderBelongsToUser(
  order: Order,
  user: { uid: string; email: string | null }
): boolean {
  if (order.userId && order.userId === user.uid) return true;
  if (
    user.email &&
    order.userEmail &&
    order.userEmail.toLowerCase() === user.email.toLowerCase()
  ) {
    return true;
  }
  return false;
}

export async function cancelOrderByUser(
  orderId: string,
  user: { uid: string; email: string | null },
  input: { reason: string; requestRefund?: boolean }
): Promise<{ order?: Order; error?: string; status?: number }> {
  const existing = await getOrderById(orderId);
  if (!existing || !orderBelongsToUser(existing, user)) {
    return { error: "Order not found.", status: 404 };
  }
  if (existing.deliveryStatus === "DELIVERED") {
    return {
      error: "Delivered order cancel nahi ho sakta — aap Apply for Refund use karein.",
      status: 400,
    };
  }
  if (existing.deliveryStatus === "CANCELLED") {
    return { error: "Yeh order pehle hi cancel ho chuka hai.", status: 400 };
  }

  const nowIso = new Date().toISOString();
  const reason = input.reason.trim() || "Cancelled by customer";
  const shouldRequestRefund =
    Boolean(input.requestRefund ?? true) && (existing.payableNow ?? 0) > 0;

  const history: OrderTrackingEvent[] = Array.isArray(existing.trackingHistory)
    ? [...existing.trackingHistory]
    : [];
  history.unshift({
    status: "CANCELLED",
    location: "Cancelled by Customer",
    note: shouldRequestRefund
      ? `${reason} • Refund of Rs. ${existing.payableNow} requested`
      : reason,
    timestamp: nowIso,
  });

  const updated: Order = {
    ...existing,
    deliveryStatus: "CANCELLED",
    currentLocation: "Order Cancelled",
    cancelledAt: nowIso,
    cancelReason: reason,
    cancelledBy: "USER",
    refundStatus: shouldRequestRefund ? "REQUESTED" : existing.refundStatus ?? "NONE",
    refundReason: shouldRequestRefund ? reason : existing.refundReason ?? null,
    refundRequestedAt: shouldRequestRefund ? nowIso : existing.refundRequestedAt ?? null,
    refundAmount: shouldRequestRefund
      ? existing.payableNow
      : existing.refundAmount ?? null,
    affiliateStatus: existing.affiliateStatus,
    trackingHistory: history.slice(0, 25),
    deliveredAt: null,
  };

  await saveOrder(updated);
  if (existing.status === "PAID") {
    await restoreStockForOrder(existing);
  }
  return { order: updated };
}

export async function applyOrderRefundByUser(
  orderId: string,
  user: { uid: string; email: string | null },
  input: { reason: string }
): Promise<{ order?: Order; error?: string; status?: number }> {
  const existing = await getOrderById(orderId);
  if (!existing || !orderBelongsToUser(existing, user)) {
    return { error: "Order not found.", status: 404 };
  }
  if (
    existing.deliveryStatus !== "DELIVERED" &&
    existing.deliveryStatus !== "CANCELLED"
  ) {
    return {
      error: "Pehle order cancel karein ya delivery complete hone par refund apply karein.",
      status: 400,
    };
  }
  if ((existing.payableNow ?? 0) <= 0) {
    return { error: "Is order par koi paid amount nahi hai.", status: 400 };
  }
  if (
    existing.refundStatus === "REQUESTED" ||
    existing.refundStatus === "PROCESSING" ||
    existing.refundStatus === "REFUNDED"
  ) {
    return {
      error: `Refund already ${existing.refundStatus.toLowerCase()}.`,
      status: 400,
    };
  }

  const nowIso = new Date().toISOString();
  const reason = input.reason.trim() || "Customer requested refund";
  const history: OrderTrackingEvent[] = Array.isArray(existing.trackingHistory)
    ? [...existing.trackingHistory]
    : [];
  history.unshift({
    status: existing.deliveryStatus,
    location: "Refund Desk",
    note: `Refund of Rs. ${existing.payableNow} requested: ${reason}`,
    timestamp: nowIso,
  });

  const updated: Order = {
    ...existing,
    refundStatus: "REQUESTED",
    refundReason: reason,
    refundRequestedAt: nowIso,
    refundAmount: existing.payableNow,
    trackingHistory: history.slice(0, 25),
  };

  await saveOrder(updated);
  return { order: updated };
}

export async function updateOrderRefundStatus(
  orderId: string,
  input: { refundStatus: RefundStatus; refundAmount?: number; note?: string }
): Promise<Order | null> {
  const existing = await getOrderById(orderId);
  if (!existing) return null;

  const nowIso = new Date().toISOString();
  const history: OrderTrackingEvent[] = Array.isArray(existing.trackingHistory)
    ? [...existing.trackingHistory]
    : [];
  history.unshift({
    status: existing.deliveryStatus,
    location: `${getStoreMeta().brandName} Refund Team`,
    note: `Refund ${input.refundStatus}${input.note ? `: ${input.note.trim()}` : ""}`,
    timestamp: nowIso,
  });

  const updated: Order = {
    ...existing,
    refundStatus: input.refundStatus,
    refundAmount:
      input.refundAmount !== undefined
        ? Number(input.refundAmount)
        : existing.refundAmount ?? existing.payableNow,
    refundedAt:
      input.refundStatus === "REFUNDED"
        ? existing.refundedAt || nowIso
        : existing.refundedAt ?? null,
    affiliateStatus: existing.affiliateStatus,
    trackingHistory: history.slice(0, 25),
  };

  return saveOrder(updated);
}

export async function updateOrderDeliveryStatus(
  orderId: string,
  deliveryStatus: DeliveryStatus
): Promise<Order | null> {
  return updateOrderTracking(orderId, { deliveryStatus });
}

export async function listAllUsers(): Promise<UserProfile[]> {
  const rt = ds();
  if (rt.allUsersCache && rt.allUsersCache.expiresAt > Date.now()) {
    return rt.allUsersCache.data;
  }
  if (rt.allUsersInflight) {
    return rt.allUsersInflight;
  }

  const inflight = (async () => {
    const { db, enabled, rtdbEnabled } = initFirebase();
    const profileMap = new Map<string, UserProfile>();

    if (rtdbEnabled) {
      const rtdbUsers = await rtdbGet<Record<string, UserProfile>>(rtdbNode("users"));
      if (rtdbUsers) {
        for (const [uid, prof] of Object.entries(rtdbUsers)) {
          if (!prof) continue;
          profileMap.set(uid, {
            uid: prof.uid || uid,
            email: prof.email ?? null,
            displayName: prof.displayName ?? null,
            savedAddress: prof.savedAddress ?? null,
            cart: Array.isArray(prof.cart) ? prof.cart : [],
            updatedAt: prof.updatedAt || new Date().toISOString(),
          });
        }
      }
    } else if (enabled && db) {
      const snap = await db.collection(colName("users")).get();
      for (const d of snap.docs) {
        const prof = d.data() as UserProfile;
        profileMap.set(d.id, prof);
      }
    } else {
      const store = readLocalStore();
      for (const [uid, prof] of Object.entries(store.users ?? {})) {
        profileMap.set(uid, prof);
      }
    }

    if (enabled && getApps().length > 0) {
      let authSummaries = authUsersCache && authUsersCache.expiresAt > Date.now()
        ? authUsersCache.data
        : null;

      if (!authSummaries) {
        try {
          const collected: CachedAuthUserSummary[] = [];
          let nextPageToken: string | undefined = undefined;
          for (let page = 0; page < 5; page++) {
            const authRes = await getAuth().listUsers(1000, nextPageToken);
            for (const u of authRes.users) {
              collected.push({
                uid: u.uid,
                email: u.email ?? null,
                displayName: u.displayName ?? null,
                updatedAt:
                  u.metadata.lastSignInTime ||
                  u.metadata.creationTime ||
                  new Date().toISOString(),
              });
            }
            if (!authRes.pageToken) break;
            nextPageToken = authRes.pageToken;
          }
          authSummaries = collected;
          authUsersCache = {
            data: authSummaries,
            expiresAt: Date.now() + AUTH_USERS_CACHE_TTL_MS,
          };
        } catch {
          authSummaries = [];
        }
      }

      for (const u of authSummaries) {
        const existing = profileMap.get(u.uid);
        if (!existing) {
          profileMap.set(u.uid, {
            uid: u.uid,
            email: u.email,
            displayName: u.displayName,
            savedAddress: null,
            cart: [],
            updatedAt: u.updatedAt,
          });
        } else {
          const exMs = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
          const auMs = u.updatedAt ? new Date(u.updatedAt).getTime() : 0;
          profileMap.set(u.uid, {
            ...existing,
            email: existing.email || u.email || null,
            displayName: existing.displayName || u.displayName || null,
            updatedAt: auMs > exMs ? u.updatedAt : existing.updatedAt,
          });
        }
      }
    }

    const sorted = Array.from(profileMap.values()).sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
    rt.allUsersCache = { data: sorted, expiresAt: Date.now() + USERS_CACHE_TTL_MS };
    return sorted;
  })();
  rt.allUsersInflight = inflight;

  try {
    return await inflight;
  } finally {
    rt.allUsersInflight = null;
  }
}

export async function adminUpdateUser(
  uid: string,
  updates: {
    displayName?: string;
    savedAddress?: CustomerAddress | null;
    clearCart?: boolean;
  }
): Promise<UserProfile | null> {
  const existing = await getUserProfile(uid);
  const nowIso = new Date().toISOString();
  const next: UserProfile = {
    uid,
    email: existing?.email ?? null,
    displayName:
      updates.displayName !== undefined
        ? updates.displayName.trim() || null
        : existing?.displayName ?? null,
    savedAddress:
      updates.savedAddress !== undefined
        ? updates.savedAddress
        : existing?.savedAddress ?? null,
    cart: updates.clearCart ? [] : existing?.cart ?? [],
    updatedAt: nowIso,
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPut(`${rtdbNode("users")}/${uid}`, next);
  } else if (enabled && db) {
    await db.collection(colName("users")).doc(uid).set(next);
  } else {
    const store = readLocalStore();
    store.users = store.users ?? {};
    store.users[uid] = next;
    writeLocalStore(store);
  }

  upsertUserInCache(next);
  return next;
}

export async function adminDeleteUser(uid: string): Promise<boolean> {
  const { db, enabled, rtdbEnabled } = initFirebase();
  let deleted = false;

  if (rtdbEnabled) {
    await rtdbDelete(`${rtdbNode("users")}/${uid}`);
    deleted = true;
  } else if (enabled && db) {
    await db.collection(colName("users")).doc(uid).delete();
    deleted = true;
  } else {
    const store = readLocalStore();
    if (store.users && store.users[uid]) {
      delete store.users[uid];
      writeLocalStore(store);
      deleted = true;
    }
  }

  if (deleted) {
    ds().userProfileCache.delete(uid);
  const rt = ds();
  const cachedUsers = rt.allUsersCache;
  if (cachedUsers) {
    rt.allUsersCache = {
      data: cachedUsers.data.filter((u) => u.uid !== uid),
      expiresAt: Date.now() + USERS_CACHE_TTL_MS,
    };
  }
  }
  return deleted;
}

export async function listAllReviews(productId?: string): Promise<ProductReview[]> {
  const rt = ds();
  if (productId) {
    return listProductReviews(productId);
  }
  if (rt.allReviewsCache && rt.allReviewsCache.expiresAt > Date.now()) {
    return rt.allReviewsCache.data;
  }
  if (rt.allReviewsInflight) {
    return rt.allReviewsInflight;
  }

  const inflight = (async () => {
    const { db, enabled, rtdbEnabled } = initFirebase();
    let items: ProductReview[] = [];

    if (enabled && db) {
      const snap = await db.collection(colName("reviews")).get();
      items = snap.docs.map((d) => d.data() as ProductReview);
    } else if (rtdbEnabled) {
      const map = await rtdbGet<Record<string, ProductReview>>(rtdbNode("reviews"));
      items = map ? Object.values(map) : [];
    } else {
      const store = readLocalStore();
      items = store.reviews ?? [];
    }

    const sorted = items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    rt.allReviewsCache = { data: sorted, expiresAt: Date.now() + REVIEWS_CACHE_TTL_MS };
    return sorted;
  })();
  rt.allReviewsInflight = inflight;

  try {
    return await inflight;
  } finally {
    rt.allReviewsInflight = null;
  }
}

export async function adminUpdateReview(
  reviewId: string,
  updates: {
    author?: string;
    rating?: number;
    comment?: string;
    verifiedPurchase?: boolean;
  }
): Promise<ProductReview | null> {
  const { db, enabled, rtdbEnabled } = initFirebase();

  const applyPatch = (existing: ProductReview): ProductReview => ({
    ...existing,
    author:
      updates.author !== undefined
        ? updates.author.trim() || existing.author
        : existing.author,
    rating:
      updates.rating !== undefined
        ? Math.min(5, Math.max(1, Math.round(updates.rating)))
        : existing.rating,
    comment:
      updates.comment !== undefined
        ? updates.comment.trim()
        : existing.comment,
    verifiedPurchase:
      updates.verifiedPurchase !== undefined
        ? Boolean(updates.verifiedPurchase)
        : existing.verifiedPurchase,
  });

  if (enabled && db) {
    const ref = db.collection(colName("reviews")).doc(reviewId);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const updated = applyPatch(snap.data() as ProductReview);
    await ref.set(updated);
    upsertReviewInCaches(updated);
    return updated;
  }

  if (rtdbEnabled) {
    const existing = await rtdbGet<ProductReview>(`${rtdbNode("reviews")}/${reviewId}`);
    if (!existing) return null;
    const updated = applyPatch(existing);
    await rtdbPut(`${rtdbNode("reviews")}/${reviewId}`, updated);
    upsertReviewInCaches(updated);
    return updated;
  }

  const store = readLocalStore();
  const idx = (store.reviews ?? []).findIndex((r) => r.id === reviewId);
  if (idx < 0) return null;
  const updated = applyPatch(store.reviews![idx]);
  store.reviews![idx] = updated;
  writeLocalStore(store);
  upsertReviewInCaches(updated);
  return updated;
}

export async function adminDeleteReview(reviewId: string): Promise<boolean> {
  const { db, enabled, rtdbEnabled } = initFirebase();
  let deleted = false;
  let affectedProductId: string | undefined;

  if (enabled && db) {
    const ref = db.collection(colName("reviews")).doc(reviewId);
    const snap = await ref.get();
    if (snap.exists) {
      affectedProductId = (snap.data() as ProductReview).productId;
      await ref.delete();
      deleted = true;
    }
  } else if (rtdbEnabled) {
    const existing = await rtdbGet<ProductReview>(`${rtdbNode("reviews")}/${reviewId}`);
    if (existing) {
      affectedProductId = existing.productId;
      await rtdbDelete(`${rtdbNode("reviews")}/${reviewId}`);
      deleted = true;
    }
  } else {
    const store = readLocalStore();
    const found = (store.reviews ?? []).find((r) => r.id === reviewId);
    if (found) {
      affectedProductId = found.productId;
      store.reviews = (store.reviews ?? []).filter((r) => r.id !== reviewId);
      writeLocalStore(store);
      deleted = true;
    }
  }

  if (deleted) {
    removeReviewFromCaches(reviewId, affectedProductId);
  }
  return deleted;
}

export async function findDeliveredOrderForUser(
  productId: string,
  user: { uid: string; email: string | null; displayName: string | null }
): Promise<Order | null> {
  const orders = await listOrders();
  return (
    orders.find(
      (o) =>
        o.status === "PAID" &&
        o.deliveryStatus === "DELIVERED" &&
        o.items.some((item) => item.productId === productId) &&
        (o.userId === user.uid ||
          (user.email &&
            o.userEmail?.toLowerCase() === user.email.toLowerCase()))
    ) ?? null
  );
}

export async function findEligibleDeliveredOrder(
  productId: string,
  phoneOrOrderNumber: string
): Promise<{
  eligible: boolean;
  reason?: string;
  order?: Order;
}> {
  const query = phoneOrOrderNumber.trim();
  if (!query) {
    return {
      eligible: false,
      reason:
        "Apna Order Number (e.g. BK-123456) ya Mobile Number enter karein.",
    };
  }

  const orders = await listOrders();
  const cleanDigits = query.replace(/\D/g, "");
  const upperQuery = query.toUpperCase();

  const matchingOrders = orders.filter((o) => {
    const phoneDigits = (o.address?.phone ?? "").replace(/\D/g, "");
    const phoneMatches =
      cleanDigits.length >= 6 && phoneDigits.endsWith(cleanDigits);
    const orderNumMatches = o.orderNumber.toUpperCase() === upperQuery;
    const hasProduct = o.items.some((item) => item.productId === productId);
    return hasProduct && (phoneMatches || orderNumMatches);
  });

  if (matchingOrders.length === 0) {
    return {
      eligible: false,
      reason: "Is product ke liye aapka koi order nahi mila.",
    };
  }

  const deliveredOrder = matchingOrders.find(
    (o) => o.status === "PAID" && o.deliveryStatus === "DELIVERED"
  );

  if (!deliveredOrder) {
    return {
      eligible: false,
      reason:
        "Aapka order abhi deliver nahi hua hai. Delivery complete hone ke baad review khulega.",
    };
  }

  return { eligible: true, order: deliveredOrder };
}
