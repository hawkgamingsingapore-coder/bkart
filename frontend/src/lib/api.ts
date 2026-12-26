import {
  AffiliateMeResponse,
  CartItem,
  Category,
  CustomerAddress,
  OrderRecord,
  PaymentMode,
  Product,
  ProductReview,
  ProductsResponse,
  RatingSummary,
  RazorpayInitResponse,
} from "@/types";

export const API_BASE = process.env.NEXT_PUBLIC_API_URL || "";

const CLIENT_CACHE_TTL_MS = 120_000;
const clientMemoryCache = new Map<string, { data: unknown; expiresAt: number }>();
const inflightRequests = new Map<string, Promise<unknown>>();

function readClientCache<T>(key: string): T | null {
  const mem = clientMemoryCache.get(key);
  if (mem && mem.expiresAt > Date.now()) {
    return mem.data as T;
  }
  if (typeof window !== "undefined") {
    try {
      const raw = sessionStorage.getItem(`bkart_cache:${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as { data: T; expiresAt: number };
        if (parsed.expiresAt > Date.now()) {
          clientMemoryCache.set(key, parsed);
          return parsed.data;
        }
        sessionStorage.removeItem(`bkart_cache:${key}`);
      }
    } catch {}
  }
  return null;
}

function writeClientCache<T>(key: string, data: T): void {
  const entry = { data, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS };
  clientMemoryCache.set(key, entry);
  if (typeof window !== "undefined") {
    try {
      sessionStorage.setItem(`bkart_cache:${key}`, JSON.stringify(entry));
    } catch {}
  }
}

export function clearClientCatalogCache(): void {
  clientMemoryCache.clear();
  if (typeof window !== "undefined") {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith("bkart_cache:")) {
          sessionStorage.removeItem(k);
        }
      }
    } catch {}
  }
}

function buildProductsCacheKey(search?: string, sort?: string, category?: string): string {
  return `products:${search || ""}:${sort || "newest"}:${category || "all"}`;
}

export function peekCachedCategories(): { categories: Category[] } | null {
  return readClientCache<{ categories: Category[] }>("categories");
}

export function peekCachedProducts(
  search?: string,
  sort?: string,
  category?: string
): ProductsResponse | null {
  return readClientCache<ProductsResponse>(buildProductsCacheKey(search, sort, category));
}

export function seedClientCatalogCache(
  catalog?: ProductsResponse | null,
  categories?: Category[] | null
): void {
  if (catalog && Array.isArray(catalog.allProducts)) {
    writeClientCache(buildProductsCacheKey("", "newest", "all"), catalog);
  }
  if (categories && categories.length > 0) {
    writeClientCache("categories", { categories });
  }
}

export function peekCachedProductDetail(idOrSlug: string): {
  product: Product;
  related: Product[];
  exploreMore?: Product[];
  reviews: ProductReview[];
  ratingSummary: RatingSummary;
} | null {
  return readClientCache(`product:${idOrSlug}`);
}

export function peekCachedMyOrders(): { orders: OrderRecord[] } | null {
  return readClientCache<{ orders: OrderRecord[] }>("my-orders");
}

export function clearMyOrdersCache(): void {
  clientMemoryCache.delete("my-orders");
  if (typeof window !== "undefined") {
    try {
      sessionStorage.removeItem("bkart_cache:my-orders");
    } catch {}
  }
}

export function peekCachedProductFromAnyList(idOrSlug: string): {
  product: Product;
  related: Product[];
  exploreMore: Product[];
} | null {
  const lists: ProductsResponse[] = [];
  for (const [k, v] of clientMemoryCache.entries()) {
    if (k.startsWith("products:") && v.expiresAt > Date.now()) {
      lists.push(v.data as ProductsResponse);
    }
  }
  if (lists.length === 0 && typeof window !== "undefined") {
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const sk = sessionStorage.key(i);
        if (!sk || !sk.startsWith("bkart_cache:products:")) continue;
        const raw = sessionStorage.getItem(sk);
        if (!raw) continue;
        const parsed = JSON.parse(raw) as { data: ProductsResponse; expiresAt: number };
        if (parsed.expiresAt > Date.now()) {
          lists.push(parsed.data);
        }
      }
    } catch {}
  }

  for (const list of lists) {
    const pool = [...(list.allProducts ?? []), ...(list.weeklySale ?? [])];
    const dedup = new Map<string, Product>();
    for (const p of pool) dedup.set(p.id, p);
    const all = Array.from(dedup.values());
    const found = all.find((p) => p.slug === idOrSlug || p.id === idOrSlug);
    if (found) {
      const cat = (found.category || "").trim().toLowerCase();
      const related = (cat
        ? all.filter(
            (p) => p.id !== found.id && (p.category || "").trim().toLowerCase() === cat
          )
        : all.filter((p) => p.id !== found.id)
      ).slice(0, 8);
      const used = new Set([found.id, ...related.map((r) => r.id)]);
      const buckets = new Map<string, Product[]>();
      for (const p of all) {
        if (used.has(p.id)) continue;
        const k = (p.category || "other").trim().toLowerCase();
        const arr = buckets.get(k) ?? [];
        arr.push(p);
        buckets.set(k, arr);
      }
      const exploreMore: Product[] = [];
      const queues = Array.from(buckets.values());
      let round = 0;
      while (exploreMore.length < 12) {
        let added = false;
        for (const q of queues) {
          if (round < q.length && exploreMore.length < 12) {
            exploreMore.push(q[round]);
            added = true;
          }
        }
        if (!added) break;
        round++;
      }
      return { product: found, related, exploreMore };
    }
  }
  return null;
}

export function prefetchProductDetail(idOrSlug: string): void {
  if (!idOrSlug || peekCachedProductDetail(idOrSlug)) return;
  fetchProductDetail(idOrSlug).catch(() => {});
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string }).error || `Request failed (${res.status})`
    );
  }
  return data as T;
}

export interface SessionUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL?: string | null;
}

export async function authFetchProviders(): Promise<{
  emailEnabled: boolean;
  googleEnabled: boolean;
}> {
  const res = await fetch(`${API_BASE}/api/auth/providers`, {
    cache: "no-store",
  });
  return parseJson<{ emailEnabled: boolean; googleEnabled: boolean }>(res);
}

export async function authFetchMe(
  token: string
): Promise<{ user: SessionUser }> {
  const res = await fetch(`${API_BASE}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  return parseJson<{ user: SessionUser }>(res);
}

export async function authSignIn(payload: {
  email: string;
  password: string;
}): Promise<{ token: string; user: SessionUser }> {
  const res = await fetch(`${API_BASE}/api/auth/signin`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<{ token: string; user: SessionUser }>(res);
}

export async function authSignUp(payload: {
  fullName: string;
  email: string;
  password: string;
}): Promise<{ token: string; user: SessionUser }> {
  const res = await fetch(`${API_BASE}/api/auth/signup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJson<{ token: string; user: SessionUser }>(res);
}

export async function authForgotPassword(
  email: string
): Promise<{ sent: boolean }> {
  const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  return parseJson<{ sent: boolean }>(res);
}

export async function fetchCategories(): Promise<{ categories: Category[] }> {
  const key = "categories";
  const inflight = inflightRequests.get(key);
  if (inflight) return inflight as Promise<{ categories: Category[] }>;

  const req = fetch(`${API_BASE}/api/categories`)
    .then((res) => parseJson<{ categories: Category[] }>(res))
    .then((data) => {
      writeClientCache(key, data);
      return data;
    })
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, req);
  return req;
}

export async function fetchProducts(
  search?: string,
  sort?: string,
  category?: string
): Promise<ProductsResponse> {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (sort) params.set("sort", sort);
  if (category) params.set("category", category);
  const query = params.toString() ? `?${params.toString()}` : "";
  const key = buildProductsCacheKey(search, sort, category);
  const inflight = inflightRequests.get(key);
  if (inflight) return inflight as Promise<ProductsResponse>;

  const req = fetch(`${API_BASE}/api/products${query}`)
    .then((res) => parseJson<ProductsResponse>(res))
    .then((data) => {
      writeClientCache(key, data);
      return data;
    })
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, req);
  return req;
}

export async function fetchProductDetail(idOrSlug: string): Promise<{
  product: Product;
  related: Product[];
  exploreMore?: Product[];
  reviews: ProductReview[];
  ratingSummary: RatingSummary;
}> {
  const key = `product:${idOrSlug}`;
  const inflight = inflightRequests.get(key);
  if (inflight) {
    return inflight as Promise<{
      product: Product;
      related: Product[];
      exploreMore?: Product[];
      reviews: ProductReview[];
      ratingSummary: RatingSummary;
    }>;
  }

  const req = fetch(`${API_BASE}/api/products/${encodeURIComponent(idOrSlug)}`)
    .then((res) =>
      parseJson<{
        product: Product;
        related: Product[];
        exploreMore?: Product[];
        reviews: ProductReview[];
        ratingSummary: RatingSummary;
      }>(res)
    )
    .then((data) => {
      writeClientCache(key, data);
      return data;
    })
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, req);
  return req;
}

export async function checkReviewEligibility(
  idOrSlug: string,
  query = "",
  idToken?: string | null
): Promise<{
  eligible: boolean;
  reason?: string;
  buyerName?: string;
  orderNumber?: string;
}> {
  const headers: Record<string, string> = {};
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const q = query ? `?query=${encodeURIComponent(query)}` : "";
  const res = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(idOrSlug)}/review-eligibility${q}`,
    { headers, cache: "no-store" }
  );
  return parseJson<{
    eligible: boolean;
    reason?: string;
    buyerName?: string;
    orderNumber?: string;
  }>(res);
}

export async function uploadReviewMedia(
  filename: string,
  dataUrl: string
): Promise<{ url: string; mediaType: "image" | "video" }> {
  const res = await fetch(`${API_BASE}/api/products/upload-review-media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, dataUrl }),
  });
  return parseJson<{ url: string; mediaType: "image" | "video" }>(res);
}

export async function submitProductReview(
  idOrSlug: string,
  payload: {
    orderQuery?: string;
    author: string;
    rating: number;
    comment: string;
    images: string[];
    videos: string[];
  },
  idToken?: string | null
): Promise<{
  review: ProductReview;
  reviews: ProductReview[];
  ratingSummary: RatingSummary;
}> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  const res = await fetch(
    `${API_BASE}/api/products/${encodeURIComponent(idOrSlug)}/reviews`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
  const data = await parseJson<{
    review: ProductReview;
    reviews: ProductReview[];
    ratingSummary: RatingSummary;
  }>(res);
  clearClientCatalogCache();
  return data;
}

export async function fetchUserCart(
  idToken: string
): Promise<{ items: CartItem[] }> {
  const res = await fetch(`${API_BASE}/api/users/me/cart`, {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  });
  return parseJson<{ items: CartItem[] }>(res);
}

export async function saveUserCart(
  idToken: string,
  items: Array<{
    productId: string;
    quantity: number;
    selectedSize?: string;
    selectedColor?: string;
  }>
): Promise<{ items: CartItem[] }> {
  const res = await fetch(`${API_BASE}/api/users/me/cart`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ items }),
  });
  return parseJson<{ items: CartItem[] }>(res);
}

export async function addToUserCart(
  idToken: string,
  productId: string,
  quantity: number,
  variant?: { selectedSize?: string; selectedColor?: string }
): Promise<{ items: CartItem[] }> {
  const res = await fetch(`${API_BASE}/api/users/me/cart/add`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      productId,
      quantity,
      ...(variant?.selectedSize ? { selectedSize: variant.selectedSize } : {}),
      ...(variant?.selectedColor ? { selectedColor: variant.selectedColor } : {}),
    }),
  });
  return parseJson<{ items: CartItem[] }>(res);
}

export async function fetchSavedAddress(idToken: string): Promise<{
  savedAddress: CustomerAddress | null;
  displayName?: string | null;
  email?: string | null;
}> {
  const key = "saved-address";
  const inflight = inflightRequests.get(key);
  if (inflight) {
    return inflight as Promise<{
      savedAddress: CustomerAddress | null;
      displayName?: string | null;
      email?: string | null;
    }>;
  }

  const req = fetch(`${API_BASE}/api/users/me/address`, {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  })
    .then((res) =>
      parseJson<{
        savedAddress: CustomerAddress | null;
        displayName?: string | null;
        email?: string | null;
      }>(res)
    )
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, req);
  return req;
}

export async function saveSavedAddress(
  idToken: string,
  address: CustomerAddress
): Promise<{ savedAddress: CustomerAddress }> {
  const res = await fetch(`${API_BASE}/api/users/me/address`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ address }),
  });
  return parseJson<{ savedAddress: CustomerAddress }>(res);
}

export async function createRazorpayOrder(
  payload: {
    items: {
      productId: string;
      quantity: number;
      selectedSize?: string;
      selectedColor?: string;
    }[];
    address: CustomerAddress;
    paymentMode: PaymentMode;
    checkoutSource?: "cart" | "buy_now";
    referralCode?: string;
  },
  idToken: string
): Promise<RazorpayInitResponse> {
  const res = await fetch(`${API_BASE}/api/orders/create-order`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJson<RazorpayInitResponse>(res);
}

export async function verifyRazorpayPayment(
  payload: {
    orderId?: string;
    orderNumber?: string;
    razorpay_order_id?: string;
    razorpay_payment_id?: string;
    razorpay_signature?: string;
    utr?: string;
  },
  idToken: string
): Promise<{
  verified: boolean;
  pending?: boolean;
  failed?: boolean;
  status?: string;
  payinState?: number;
  order: OrderRecord;
}> {
  const res = await fetch(`${API_BASE}/api/orders/verify-payment`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  const data = await parseJson<{
    verified: boolean;
    pending?: boolean;
    failed?: boolean;
    status?: string;
    payinState?: number;
    order: OrderRecord;
  }>(res);
  if (data.verified) {
    clearMyOrdersCache();
  }
  return data;
}

export async function fetchMyOrders(
  idToken: string,
  options?: { force?: boolean }
): Promise<{ orders: OrderRecord[] }> {
  const key = "my-orders";
  if (!options?.force) {
    const inflight = inflightRequests.get(key);
    if (inflight) return inflight as Promise<{ orders: OrderRecord[] }>;
  }

  const req = fetch(`${API_BASE}/api/users/me/orders`, {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  })
    .then((res) => parseJson<{ orders: OrderRecord[] }>(res))
    .then((data) => {
      writeClientCache(key, data);
      return data;
    })
    .finally(() => {
      inflightRequests.delete(key);
    });

  inflightRequests.set(key, req);
  return req;
}

export async function cancelMyOrder(
  orderId: string,
  reason: string,
  requestRefund: boolean,
  idToken: string
): Promise<{ order: OrderRecord }> {
  const res = await fetch(
    `${API_BASE}/api/users/me/orders/${encodeURIComponent(orderId)}/cancel`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ reason, requestRefund }),
    }
  );
  const data = await parseJson<{ order: OrderRecord }>(res);
  clearClientCatalogCache();
  clearMyOrdersCache();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("bkart-orders-updated"));
  }
  return data;
}

export async function trackAffiliateClick(code: string): Promise<void> {
  try {
    await fetch(`${API_BASE}/api/affiliates/track-click`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
      keepalive: true,
    });
  } catch {}
}

export async function fetchMyAffiliateDashboard(
  idToken: string
): Promise<AffiliateMeResponse> {
  const res = await fetch(`${API_BASE}/api/affiliates/me`, {
    headers: { Authorization: `Bearer ${idToken}` },
    cache: "no-store",
  });
  return parseJson<AffiliateMeResponse>(res);
}

export async function registerAffiliatePartner(
  payload: {
    fullName?: string;
    code?: string;
    channelName?: string;
    telegramHandle?: string;
    payoutUpiId?: string;
  },
  idToken: string
): Promise<AffiliateMeResponse> {
  const res = await fetch(`${API_BASE}/api/affiliates/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJson<AffiliateMeResponse>(res);
}

export async function updateAffiliatePartner(
  payload: {
    fullName?: string;
    code?: string;
    channelName?: string;
    telegramHandle?: string;
    payoutUpiId?: string;
  },
  idToken: string
): Promise<AffiliateMeResponse> {
  const res = await fetch(`${API_BASE}/api/affiliates/me`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJson<AffiliateMeResponse>(res);
}

export async function requestAffiliatePayout(
  idToken: string,
  options?: { upiId?: string; amount?: number } | string
): Promise<AffiliateMeResponse> {
  const payload =
    typeof options === "string"
      ? { upiId: options }
      : {
          ...(options?.upiId ? { upiId: options.upiId } : {}),
          ...(options?.amount !== undefined ? { amount: options.amount } : {}),
        };
  const res = await fetch(`${API_BASE}/api/affiliates/payout-request`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJson<AffiliateMeResponse>(res);
}

export async function applyOrderRefund(
  orderId: string,
  reason: string,
  idToken: string
): Promise<{ order: OrderRecord }> {
  const res = await fetch(
    `${API_BASE}/api/users/me/orders/${encodeURIComponent(orderId)}/refund`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ reason }),
    }
  );
  const data = await parseJson<{ order: OrderRecord }>(res);
  clearMyOrdersCache();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("bkart-orders-updated"));
  }
  return data;
}
