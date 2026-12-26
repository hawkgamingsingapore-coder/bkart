import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  initFirebase,
  rtdbDelete,
  rtdbGet,
  rtdbPatch,
  rtdbPut,
} from "../config/firebase";
import { colName, getStoreId, getStoreMeta, rtdbNode, StoreId } from "../config/storeContext";
import { AffiliatePayoutRequest, AffiliateProfile, Order } from "../types";

export const DEFAULT_AFFILIATE_RATE = 0.30; // 30% commission on online paid amount
export const MIN_PAYOUT_AMOUNT = 200; // Rs. 200 minimum payout
export const MAX_PAYOUT_AMOUNT = 10000; // Rs. 10,000 maximum payout per request

const AFFILIATES_TTL_MS = 5 * 60_000;
const CLICK_DEDUPE_TTL_MS = 12 * 60 * 60_000;

interface AffiliateRuntime {
  cache: { data: AffiliateProfile[]; expiresAt: number } | null;
  inflight: Promise<AffiliateProfile[]> | null;
  recentClicks: Map<string, number>;
}

const runtimes = new Map<StoreId, AffiliateRuntime>();

function rt(storeId: StoreId = getStoreId()): AffiliateRuntime {
  let entry = runtimes.get(storeId);
  if (!entry) {
    entry = { cache: null, inflight: null, recentClicks: new Map() };
    runtimes.set(storeId, entry);
  }
  return entry;
}

function getLocalAffiliatesPath(): string {
  const storeName = getStoreMeta().localStoreFilename.replace(".json", "");
  return path.resolve(process.cwd(), "data", `${storeName}-affiliates.json`);
}

function readLocalAffiliates(): AffiliateProfile[] {
  try {
    const fp = getLocalAffiliatesPath();
    if (!fs.existsSync(fp)) return [];
    const parsed = JSON.parse(fs.readFileSync(fp, "utf-8"));
    return Array.isArray(parsed) ? (parsed as AffiliateProfile[]) : [];
  } catch {
    return [];
  }
}

function writeLocalAffiliates(items: AffiliateProfile[]): void {
  try {
    const fp = getLocalAffiliatesPath();
    const dir = path.dirname(fp);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fp, JSON.stringify(items, null, 2), "utf-8");
  } catch {}
}

export function sanitizeReferralCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "")
    .slice(0, 24);
}

function upsertInCache(profile: AffiliateProfile): void {
  const r = rt();
  if (!r.cache) return;
  const next = [
    ...r.cache.data.filter((a) => a.uid !== profile.uid),
    profile,
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  r.cache = { data: next, expiresAt: Date.now() + AFFILIATES_TTL_MS };
}

function removeFromCache(uid: string): void {
  const r = rt();
  if (!r.cache) return;
  r.cache = {
    data: r.cache.data.filter((a) => a.uid !== uid),
    expiresAt: Date.now() + AFFILIATES_TTL_MS,
  };
}

export async function listAllAffiliates(): Promise<AffiliateProfile[]> {
  const r = rt();
  if (r.cache && r.cache.expiresAt > Date.now()) {
    return r.cache.data;
  }
  if (r.inflight) return r.inflight;

  const inflight = (async () => {
    const { db, enabled, rtdbEnabled } = initFirebase();
    let items: AffiliateProfile[] = [];

    if (rtdbEnabled) {
      const map = await rtdbGet<Record<string, AffiliateProfile>>(rtdbNode("affiliates"));
      items = map ? Object.values(map).filter(Boolean) : [];
    } else if (enabled && db) {
      const snap = await db.collection(colName("affiliates")).get();
      items = snap.docs.map((d) => d.data() as AffiliateProfile);
    } else {
      items = readLocalAffiliates();
    }

    const sorted = items.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    r.cache = { data: sorted, expiresAt: Date.now() + AFFILIATES_TTL_MS };
    return sorted;
  })();

  r.inflight = inflight;
  try {
    return await inflight;
  } finally {
    r.inflight = null;
  }
}

async function saveAffiliateProfile(profile: AffiliateProfile): Promise<AffiliateProfile> {
  const { db, enabled, rtdbEnabled } = initFirebase();
  const clean = JSON.parse(JSON.stringify(profile)) as AffiliateProfile;

  if (rtdbEnabled) {
    await rtdbPut(`${rtdbNode("affiliates")}/${clean.uid}`, clean);
  }
  if (enabled && db) {
    await db.collection(colName("affiliates")).doc(clean.uid).set(clean);
  }
  if (!rtdbEnabled && !(enabled && db)) {
    const all = readLocalAffiliates();
    const next = [...all.filter((a) => a.uid !== clean.uid), clean];
    writeLocalAffiliates(next);
  }

  upsertInCache(clean);
  return clean;
}

export async function getAffiliateByUid(uid: string): Promise<AffiliateProfile | null> {
  const all = await listAllAffiliates();
  return all.find((a) => a.uid === uid) ?? null;
}

export async function getAffiliateByCode(rawCode: string): Promise<AffiliateProfile | null> {
  const code = sanitizeReferralCode(rawCode);
  if (!code || code.length < 3) return null;
  const all = await listAllAffiliates();
  const found = all.find((a) => a.code.toLowerCase() === code) ?? null;
  if (!found || found.isSuspended) return null;
  return found;
}

export function buildSuggestedCode(
  _displayName?: string | null,
  _email?: string | null,
  _uid?: string
): string {
  // Always generate an opaque, non-name-based unique partner code to avoid name collisions
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.randomBytes(6);
  let suffix = "";
  for (let i = 0; i < 6; i++) {
    suffix += chars[bytes[i] % chars.length];
  }
  return `bk_${suffix}`;
}

export async function registerOrUpdateAffiliate(
  user: { uid: string; email: string | null; displayName: string | null },
  input: {
    fullName?: string;
    code?: string;
    channelName?: string;
    telegramHandle?: string;
    payoutUpiId?: string;
  }
): Promise<{ profile?: AffiliateProfile; error?: string; status?: number }> {
  const fullName = String(input.fullName || "").trim().slice(0, 80);
  const telegramHandle = String(input.telegramHandle || "")
    .trim()
    .replace(/^@+/, "")
    .slice(0, 60);
  const rawChannel = String(input.channelName || "").trim().slice(0, 80);
  const payoutUpiId = String(input.payoutUpiId || "").trim().slice(0, 80);

  if (payoutUpiId && (!payoutUpiId.includes("@") || payoutUpiId.length < 5)) {
    return {
      error: "Valid UPI ID enter karein (e.g. yourname@okaxis / 98xxxx@ybl).",
      status: 400,
    };
  }

  const all = await listAllAffiliates();
  const existing = all.find((a) => a.uid === user.uid) ?? null;

  const resolvedChannelName =
    rawChannel ||
    existing?.channelName ||
    fullName ||
    user.displayName ||
    (telegramHandle ? `@${telegramHandle}` : "") ||
    "B Kart Partner";

  let chosenCode = existing?.code || "";
  if (input.code && input.code.trim()) {
    const cleaned = sanitizeReferralCode(input.code);
    if (cleaned.length < 3 || cleaned.length > 24) {
      return {
        error: "Referral code 3 se 24 characters ka hona chahiye (sirf a-z, 0-9, -, _).",
        status: 400,
      };
    }
    const taken = all.find((a) => a.code.toLowerCase() === cleaned && a.uid !== user.uid);
    if (taken) {
      return {
        error: `Code "${cleaned}" pehle se kisi aur partner ne liya hua hai. Koi doosra try karein.`,
        status: 409,
      };
    }
    chosenCode = cleaned;
  } else if (!chosenCode) {
    let candidate = buildSuggestedCode();
    while (all.some((a) => a.code.toLowerCase() === candidate && a.uid !== user.uid)) {
      candidate = buildSuggestedCode();
    }
    chosenCode = candidate;
  }

  const nowIso = new Date().toISOString();
  const nextProfile: AffiliateProfile = {
    uid: user.uid,
    code: chosenCode,
    channelName: resolvedChannelName,
    telegramHandle: telegramHandle ? `@${telegramHandle}` : existing?.telegramHandle ?? null,
    displayName: fullName || user.displayName || existing?.displayName || null,
    email: user.email ?? existing?.email ?? null,
    payoutUpiId: payoutUpiId || existing?.payoutUpiId || "",
    commissionRate: existing?.commissionRate ?? DEFAULT_AFFILIATE_RATE,
    clicks: existing?.clicks ?? 0,
    isSuspended: existing?.isSuspended ?? false,
    payoutRequests: existing?.payoutRequests ?? [],
    ...(existing?.historicalOrders ? { historicalOrders: existing.historicalOrders } : {}),
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const saved = await saveAffiliateProfile(nextProfile);
  return { profile: saved };
}

export async function trackAffiliateClick(
  rawCode: string,
  ip: string
): Promise<{ counted: boolean }> {
  const affiliate = await getAffiliateByCode(rawCode);
  if (!affiliate) return { counted: false };

  const r = rt();
  const now = Date.now();
  const dedupeKey = `${affiliate.code}:${ip || "anon"}`;
  const lastSeen = r.recentClicks.get(dedupeKey);
  if (lastSeen && now - lastSeen < CLICK_DEDUPE_TTL_MS) {
    return { counted: false };
  }
  if (r.recentClicks.size > 5000) {
    r.recentClicks.clear();
  }
  r.recentClicks.set(dedupeKey, now);

  const nextClicks = (affiliate.clicks || 0) + 1;
  const updated: AffiliateProfile = {
    ...affiliate,
    clicks: nextClicks,
    updatedAt: new Date(now).toISOString(),
  };

  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPatch(`${rtdbNode("affiliates")}/${affiliate.uid}`, {
      clicks: nextClicks,
      updatedAt: updated.updatedAt,
    }).catch(() => {});
  }
  if (enabled && db) {
    await db
      .collection(colName("affiliates"))
      .doc(affiliate.uid)
      .update({ clicks: nextClicks, updatedAt: updated.updatedAt })
      .catch(() => {});
  }
  if (!rtdbEnabled && !(enabled && db)) {
    const all = readLocalAffiliates();
    writeLocalAffiliates([...all.filter((a) => a.uid !== updated.uid), updated]);
  }
  upsertInCache(updated);
  return { counted: true };
}

export interface AffiliateDailyPoint {
  date: string;
  label: string;
  orders: number;
  grossSales: number;
  commission: number;
}

export interface AffiliateDashboardSummary {
  clicks: number;
  commissionRatePercent: number;
  minPayoutAmount: number;
  maxPayoutAmount: number;
  totalOrders: number;
  deliveredOrders: number;
  cancelledOrRefundedOrders: number;
  pendingCheckoutCount: number;
  todayOrders: number;
  todayCommission: number;
  yesterdayCommission: number;
  conversionRatePercent: number;
  grossSalesAmount: number;
  earnedCommission: number;
  settledPayouts: number;
  pendingPayouts: number;
  availableBalance: number;
  statusBreakdown: {
    processing: number;
    inTransit: number;
    delivered: number;
    reversed: number;
  };
  dailySeries: AffiliateDailyPoint[];
  recentOrders: Array<{
    orderNumber: string;
    buyerFirstName: string;
    city: string;
    state: string;
    itemCount: number;
    firstItemName: string;
    paymentMode: string;
    orderAmount: number;
    commissionAmount: number;
    deliveryStatus: string;
    refundStatus: string;
    affiliateStatus: string;
    createdAt: string;
  }>;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function toIstDateKey(ms: number): string {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

function formatShortIstLabel(dateKey: string): string {
  const parts = dateKey.split("-");
  const monthIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  return `${Number(parts[2])} ${SHORT_MONTHS[monthIdx]}`;
}

export function computeAffiliateStats(
  profile: AffiliateProfile,
  allOrders: Order[]
): AffiliateDashboardSummary {
  const matchesPartner = (o: Order) =>
    o.affiliateUid === profile.uid ||
    (Boolean(o.referralCode) &&
      String(o.referralCode).toLowerCase() === profile.code.toLowerCase());

  const livePaidOrders = allOrders.filter((o) => o.status === "PAID" && matchesPartner(o));
  const seenOrderNos = new Set(livePaidOrders.map((o) => o.orderNumber));

  type NormalizedPartnerEntry = {
    orderNumber: string;
    buyerFirstName: string;
    city: string;
    state: string;
    itemCount: number;
    firstItemName: string;
    paymentMode: string;
    orderAmount: number;
    commissionAmount: number;
    deliveryStatus: string;
    refundStatus: string;
    isReversed: boolean;
    affiliateStatus: string;
    createdAt: string;
  };

  const normalizedEntries: NormalizedPartnerEntry[] = livePaidOrders.map((o) => {
    const firstName = (o.address?.fullName || "Customer").trim().split(/\s+/)[0] || "Customer";
    const maskedName =
      firstName.length > 2 ? `${firstName.slice(0, 2)}***` : `${firstName}*`;
    const isRev = false;
    const baseAmt = o.payableNow || o.totalAmount || 0;
    const comm =
      typeof o.affiliateCommissionAmount === "number"
        ? o.affiliateCommissionAmount
        : Math.round(baseAmt * (profile.commissionRate || DEFAULT_AFFILIATE_RATE));

    return {
      orderNumber: o.orderNumber,
      buyerFirstName: maskedName,
      city: o.address?.city || "India",
      state: o.address?.state || "",
      itemCount: (o.items ?? []).reduce((s, it) => s + (it.quantity || 1), 0),
      firstItemName: o.items?.[0]?.name || "B Kart Order",
      paymentMode: o.paymentMode || "ONLINE_FULL",
      orderAmount: baseAmt,
      commissionAmount: comm,
      deliveryStatus: o.deliveryStatus,
      refundStatus: o.refundStatus || "NONE",
      isReversed: isRev,
      affiliateStatus:
        o.affiliateStatus && o.affiliateStatus !== "REVERSED"
          ? o.affiliateStatus
          : "EARNED",
      createdAt: o.createdAt,
    };
  });

  for (const h of profile.historicalOrders ?? []) {
    if (!h || seenOrderNos.has(h.orderNumber)) continue;
    seenOrderNos.add(h.orderNumber);
    const isRev = false;
    normalizedEntries.push({
      orderNumber: h.orderNumber,
      buyerFirstName: h.buyerFirstName || "Cu***",
      city: h.city || "India",
      state: h.state || "",
      itemCount: h.itemCount || 1,
      firstItemName: h.firstItemName || "B Kart Order",
      paymentMode: h.paymentMode || "COD_PARTIAL",
      orderAmount: Number(h.orderAmount) || 0,
      commissionAmount: Number(h.commissionAmount) || 0,
      deliveryStatus: h.deliveryStatus || "DELIVERED",
      refundStatus: h.refundStatus || "NONE",
      isReversed: isRev,
      affiliateStatus:
        h.affiliateStatus && h.affiliateStatus !== "REVERSED"
          ? h.affiliateStatus
          : "EARNED",
      createdAt: h.createdAt,
    });
  }

  normalizedEntries.sort(
    (a, b) =>
      (new Date(b.createdAt).getTime() || 0) -
      (new Date(a.createdAt).getTime() || 0)
  );

  const nowMs = Date.now();
  const pendingCheckoutCount = allOrders.filter((o) => {
    if (o.status !== "CREATED" || !matchesPartner(o)) return false;
    const ageMs = nowMs - (new Date(o.createdAt).getTime() || 0);
    return ageMs >= 0 && ageMs <= 24 * 60 * 60 * 1000;
  }).length;

  const activeOrders = normalizedEntries.filter((o) => !o.isReversed);
  const deliveredOrders = activeOrders.filter((o) => o.deliveryStatus === "DELIVERED").length;
  const inTransitOrders = activeOrders.filter(
    (o) =>
      o.deliveryStatus === "DISPATCHED" ||
      o.deliveryStatus === "SHIPPED" ||
      o.deliveryStatus === "IN_TRANSIT" ||
      o.deliveryStatus === "OUT_FOR_DELIVERY"
  ).length;
  const processingOrders = Math.max(0, activeOrders.length - deliveredOrders - inTransitOrders);
  const cancelledOrRefundedOrders = normalizedEntries.length - activeOrders.length;

  const grossSalesAmount = activeOrders.reduce(
    (sum, o) => sum + o.orderAmount,
    0
  );
  const earnedCommission = activeOrders.reduce(
    (sum, o) => sum + o.commissionAmount,
    0
  );

  // Build 14-day IST time series (d-13 .. today)
  const dayBuckets = new Map<string, AffiliateDailyPoint>();
  const dayKeys: string[] = [];
  for (let offset = 13; offset >= 0; offset--) {
    const key = toIstDateKey(nowMs - offset * 24 * 60 * 60 * 1000);
    dayKeys.push(key);
    dayBuckets.set(key, {
      date: key,
      label: formatShortIstLabel(key),
      orders: 0,
      grossSales: 0,
      commission: 0,
    });
  }

  for (const o of activeOrders) {
    const createdMs = new Date(o.createdAt).getTime();
    if (!Number.isFinite(createdMs)) continue;
    const key = toIstDateKey(createdMs);
    const bucket = dayBuckets.get(key);
    if (!bucket) continue;
    bucket.orders += 1;
    bucket.grossSales += o.orderAmount;
    bucket.commission += o.commissionAmount;
  }

  const dailySeries = dayKeys.map((k) => dayBuckets.get(k)!);
  const todayPoint = dailySeries[dailySeries.length - 1];
  const yesterdayPoint = dailySeries[dailySeries.length - 2];

  const clicks = profile.clicks || 0;
  const conversionRatePercent =
    clicks > 0 ? Math.min(100, Number(((activeOrders.length / clicks) * 100).toFixed(1))) : 0;

  const payouts = profile.payoutRequests ?? [];
  const settledPayouts = payouts
    .filter((p) => p.status === "PAID")
    .reduce((sum, p) => sum + p.amount, 0);
  const pendingPayouts = payouts
    .filter((p) => p.status === "PENDING")
    .reduce((sum, p) => sum + p.amount, 0);
  const availableBalance = Math.max(0, earnedCommission - settledPayouts - pendingPayouts);

  const recentOrders = normalizedEntries.slice(0, 120).map((o) => ({
    orderNumber: o.orderNumber,
    buyerFirstName: o.buyerFirstName,
    city: o.city,
    state: o.state,
    itemCount: o.itemCount,
    firstItemName: o.firstItemName,
    paymentMode: o.paymentMode,
    orderAmount: o.orderAmount,
    commissionAmount: o.commissionAmount,
    deliveryStatus: o.deliveryStatus,
    refundStatus: o.refundStatus,
    affiliateStatus: o.affiliateStatus,
    createdAt: o.createdAt,
  }));

  return {
    clicks,
    commissionRatePercent: Math.round((profile.commissionRate || DEFAULT_AFFILIATE_RATE) * 100),
    minPayoutAmount: MIN_PAYOUT_AMOUNT,
    maxPayoutAmount: MAX_PAYOUT_AMOUNT,
    totalOrders: activeOrders.length,
    deliveredOrders,
    cancelledOrRefundedOrders,
    pendingCheckoutCount,
    todayOrders: todayPoint?.orders ?? 0,
    todayCommission: todayPoint?.commission ?? 0,
    yesterdayCommission: yesterdayPoint?.commission ?? 0,
    conversionRatePercent,
    grossSalesAmount,
    earnedCommission,
    settledPayouts,
    pendingPayouts,
    availableBalance,
    statusBreakdown: {
      processing: processingOrders,
      inTransit: inTransitOrders,
      delivered: deliveredOrders,
      reversed: cancelledOrRefundedOrders,
    },
    dailySeries,
    recentOrders,
  };
}

export async function createAffiliatePayoutRequest(
  uid: string,
  allOrders: Order[],
  options?: { upiId?: string; amount?: number } | string
): Promise<{
  profile?: AffiliateProfile;
  request?: AffiliatePayoutRequest;
  error?: string;
  status?: number;
}> {
  const profile = await getAffiliateByUid(uid);
  if (!profile) {
    return {
      error: "Affiliate account nahi mila. Pehle Partner profile register karein.",
      status: 404,
    };
  }
  if (profile.isSuspended) {
    return {
      error: "Aapka partner account temporarily suspended hai. Admin se contact karein.",
      status: 403,
    };
  }

  const stats = computeAffiliateStats(profile, allOrders);
  if (stats.availableBalance < MIN_PAYOUT_AMOUNT) {
    return {
      error: `Minimum payout Rs. ${MIN_PAYOUT_AMOUNT} hai. Abhi available balance Rs. ${stats.availableBalance} hai.`,
      status: 400,
    };
  }

  const opts = typeof options === "string" ? { upiId: options } : options ?? {};
  const rawAmt = opts.amount;
  const requestedAmount =
    rawAmt !== undefined && Number.isFinite(Number(rawAmt))
      ? Math.round(Number(rawAmt))
      : Math.min(MAX_PAYOUT_AMOUNT, stats.availableBalance);

  if (requestedAmount < MIN_PAYOUT_AMOUNT) {
    return {
      error: `Minimum withdrawal Rs. ${MIN_PAYOUT_AMOUNT} hai.`,
      status: 400,
    };
  }
  if (requestedAmount > MAX_PAYOUT_AMOUNT) {
    return {
      error: `Ek baar mein maximum withdrawal limit Rs. ${MAX_PAYOUT_AMOUNT.toLocaleString("en-IN")} hai.`,
      status: 400,
    };
  }
  if (requestedAmount > stats.availableBalance) {
    return {
      error: `Available balance Rs. ${stats.availableBalance.toLocaleString("en-IN")} se zyada withdrawal nahi ho sakta.`,
      status: 400,
    };
  }

  const upiId = (opts.upiId || profile.payoutUpiId || "").trim();
  if (!upiId || !upiId.includes("@") || upiId.length < 5) {
    return { error: "Valid UPI ID enter karein payout receive karne ke liye.", status: 400 };
  }

  const reqEntry: AffiliatePayoutRequest = {
    id: `payreq_${crypto.randomBytes(5).toString("hex")}`,
    amount: requestedAmount,
    upiId,
    status: "PENDING",
    requestedAt: new Date().toISOString(),
    processedAt: null,
  };

  const updated: AffiliateProfile = {
    ...profile,
    payoutUpiId: upiId,
    payoutRequests: [reqEntry, ...(profile.payoutRequests ?? [])].slice(0, 200),
    updatedAt: new Date().toISOString(),
  };

  const saved = await saveAffiliateProfile(updated);
  return { profile: saved, request: reqEntry };
}

export async function resolveAffiliatePayoutRequest(
  uid: string,
  requestId: string,
  decision: "PAID" | "REJECTED",
  options?: { utr?: string; note?: string }
): Promise<AffiliateProfile | null> {
  const profile = await getAffiliateByUid(uid);
  if (!profile) return null;

  const list = [...(profile.payoutRequests ?? [])];
  const idx = list.findIndex((p) => p.id === requestId);
  if (idx < 0) return null;
  if (list[idx].status !== "PENDING") {
    return profile;
  }

  const nowIso = new Date().toISOString();
  list[idx] = {
    ...list[idx],
    status: decision,
    utr: options?.utr?.trim() || list[idx].utr || null,
    note: options?.note?.trim() || list[idx].note || null,
    processedAt: nowIso,
  };

  const updated: AffiliateProfile = {
    ...profile,
    payoutRequests: list,
    updatedAt: nowIso,
  };
  return saveAffiliateProfile(updated);
}

export async function adminUpdateAffiliate(
  uid: string,
  updates: {
    displayName?: string;
    channelName?: string;
    telegramHandle?: string;
    code?: string;
    payoutUpiId?: string;
    commissionRatePercent?: number;
    isSuspended?: boolean;
  }
): Promise<{ affiliate?: AffiliateProfile; error?: string; status?: number }> {
  const all = await listAllAffiliates();
  const existing = all.find((a) => a.uid === uid);
  if (!existing) {
    return { error: "Affiliate partner not found.", status: 404 };
  }

  let nextCode = existing.code;
  if (updates.code !== undefined && updates.code.trim()) {
    const cleaned = sanitizeReferralCode(updates.code);
    if (cleaned.length < 3 || cleaned.length > 24) {
      return { error: "Referral code must be 3-24 characters (a-z, 0-9, -, _).", status: 400 };
    }
    const taken = all.find((a) => a.code.toLowerCase() === cleaned && a.uid !== uid);
    if (taken) {
      return { error: `Code "${cleaned}" already belongs to another partner.`, status: 409 };
    }
    nextCode = cleaned;
  }

  let nextRate = existing.commissionRate ?? DEFAULT_AFFILIATE_RATE;
  if (updates.commissionRatePercent !== undefined) {
    const pct = Number(updates.commissionRatePercent);
    if (!Number.isFinite(pct) || pct < 1 || pct > 80) {
      return { error: "Commission rate must be between 1% and 80%.", status: 400 };
    }
    nextRate = Number((pct / 100).toFixed(4));
  }

  const tgRaw =
    updates.telegramHandle !== undefined
      ? updates.telegramHandle.trim().replace(/^@+/, "").slice(0, 60)
      : undefined;

  const nextProfile: AffiliateProfile = {
    ...existing,
    displayName:
      updates.displayName !== undefined
        ? updates.displayName.trim().slice(0, 80) || existing.displayName || null
        : existing.displayName,
    channelName:
      updates.channelName !== undefined
        ? updates.channelName.trim().slice(0, 80) || existing.channelName
        : existing.channelName,
    telegramHandle:
      tgRaw !== undefined ? (tgRaw ? `@${tgRaw}` : null) : existing.telegramHandle,
    code: nextCode,
    payoutUpiId:
      updates.payoutUpiId !== undefined
        ? updates.payoutUpiId.trim().slice(0, 80)
        : existing.payoutUpiId,
    commissionRate: nextRate,
    isSuspended:
      updates.isSuspended !== undefined
        ? Boolean(updates.isSuspended)
        : Boolean(existing.isSuspended),
    updatedAt: new Date().toISOString(),
  };

  const saved = await saveAffiliateProfile(nextProfile);
  return { affiliate: saved };
}

export async function adminDeleteAffiliate(uid: string): Promise<boolean> {
  const existing = await getAffiliateByUid(uid);
  if (!existing) return false;
  const { db, enabled, rtdbEnabled } = initFirebase();

  if (rtdbEnabled) {
    await rtdbDelete(`${rtdbNode("affiliates")}/${uid}`);
  }
  if (enabled && db) {
    await db.collection(colName("affiliates")).doc(uid).delete().catch(() => {});
  }
  if (!rtdbEnabled && !(enabled && db)) {
    const all = readLocalAffiliates();
    writeLocalAffiliates(all.filter((a) => a.uid !== uid));
  }
  removeFromCache(uid);
  return true;
}
