import crypto from "node:crypto";
import { initFirebase, rtdbGet, rtdbPut } from "../config/firebase";
import { colName, getStoreId, rtdbNode, StoreId } from "../config/storeContext";
import { setVisitorLiveProvider } from "./adminLiveHub";

const VISITOR_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const LIVE_ACTIVE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const PERSIST_BATCH_MS = 45_000; // Batch visitor writes every 45s to minimize Firebase bandwidth
const FS_VISITOR_DOC = "visitors";

interface StoredVisitorStats {
  totalUniqueVisitors: number;
  dailyCounts: Record<string, number>;
  recentKeys: Record<string, number>;
  recentVisitTimestamps: number[];
  updatedAt: string;
}

export interface VisitorSummary {
  liveNow: number;
  todayUnique: number;
  yesterdayUnique: number;
  last24hUnique: number;
  totalUniqueVisitors: number;
  activePages: Array<{ path: string; count: number }>;
  dailyCounts: Record<string, number>;
  hourly24h: Array<{ hourLabel: string; visitors: number }>;
}

interface VisitorRuntimeState {
  cachedStats: StoredVisitorStats | null;
  loadStatsPromise: Promise<StoredVisitorStats> | null;
  persistTimer: NodeJS.Timeout | null;
  liveSessions: Map<string, { lastSeenAt: number; path: string }>;
}

const visitorStates = new Map<StoreId, VisitorRuntimeState>();

function getVisitorState(storeId: StoreId = getStoreId()): VisitorRuntimeState {
  let state = visitorStates.get(storeId);
  if (!state) {
    state = {
      cachedStats: null,
      loadStatsPromise: null,
      persistTimer: null,
      liveSessions: new Map(),
    };
    visitorStates.set(storeId, state);
  }
  return state;
}

function getIstDateKey(ms = Date.now()): string {
  const istMs = ms + 330 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

function getIstHourKey(ms = Date.now()): string {
  const istMs = ms + 330 * 60 * 1000;
  return `${new Date(istMs).toISOString().slice(11, 13)}:00`;
}

function sha256Short(input: string): string {
  return crypto.createHash("sha256").update(input).digest("hex").slice(0, 24);
}

function pruneStats(stats: StoredVisitorStats, nowMs = Date.now()): void {
  const cutoff24h = nowMs - VISITOR_WINDOW_MS;
  for (const [k, ts] of Object.entries(stats.recentKeys)) {
    if (!Number.isFinite(ts) || ts < cutoff24h) {
      delete stats.recentKeys[k];
    }
  }
  stats.recentVisitTimestamps = (stats.recentVisitTimestamps || []).filter(
    (ts) => Number.isFinite(ts) && ts >= cutoff24h
  );

  const cutoffDate = getIstDateKey(nowMs - 35 * 24 * 60 * 60 * 1000);
  for (const dateKey of Object.keys(stats.dailyCounts)) {
    if (dateKey < cutoffDate) {
      delete stats.dailyCounts[dateKey];
    }
  }

  const liveCutoff = nowMs - LIVE_ACTIVE_WINDOW_MS;
  const { liveSessions } = getVisitorState();
  for (const [k, v] of liveSessions.entries()) {
    if (v.lastSeenAt < liveCutoff) {
      liveSessions.delete(k);
    }
  }
}

async function ensureVisitorStatsLoaded(): Promise<StoredVisitorStats> {
  const storeId = getStoreId();
  const vState = getVisitorState(storeId);
  if (vState.cachedStats) return vState.cachedStats;
  if (vState.loadStatsPromise) return vState.loadStatsPromise;

  vState.loadStatsPromise = (async () => {
    const empty: StoredVisitorStats = {
      totalUniqueVisitors: 0,
      dailyCounts: {},
      recentKeys: {},
      recentVisitTimestamps: [],
      updatedAt: new Date().toISOString(),
    };

    try {
      const { db, enabled, rtdbEnabled } = initFirebase();
      let loaded: Partial<StoredVisitorStats> | null = null;

      if (rtdbEnabled) {
        loaded = await rtdbGet<Partial<StoredVisitorStats>>(
          rtdbNode("analytics/visitors", storeId)
        );
      } else if (enabled && db) {
        const doc = await db
          .collection(colName("analytics", storeId))
          .doc(FS_VISITOR_DOC)
          .get();
        if (doc.exists) {
          loaded = doc.data() as Partial<StoredVisitorStats>;
        }
      }

      const normalized: StoredVisitorStats = {
        totalUniqueVisitors: Math.max(0, Number(loaded?.totalUniqueVisitors) || 0),
        dailyCounts:
          loaded?.dailyCounts && typeof loaded.dailyCounts === "object"
            ? { ...loaded.dailyCounts }
            : {},
        recentKeys:
          loaded?.recentKeys && typeof loaded.recentKeys === "object"
            ? { ...loaded.recentKeys }
            : {},
        recentVisitTimestamps: Array.isArray(loaded?.recentVisitTimestamps)
          ? loaded.recentVisitTimestamps
          : [],
        updatedAt: loaded?.updatedAt || new Date().toISOString(),
      };
      pruneStats(normalized);
      vState.cachedStats = normalized;
      return normalized;
    } catch {
      vState.cachedStats = empty;
      return empty;
    } finally {
      vState.loadStatsPromise = null;
    }
  })();

  return vState.loadStatsPromise;
}

async function persistVisitorStatsNow(
  stats: StoredVisitorStats,
  storeId: StoreId = getStoreId()
): Promise<void> {
  const { db, enabled, rtdbEnabled } = initFirebase();
  if (rtdbEnabled) {
    await rtdbPut(rtdbNode("analytics/visitors", storeId), stats);
  }
  if (enabled && db) {
    await db
      .collection(colName("analytics", storeId))
      .doc(FS_VISITOR_DOC)
      .set(stats)
      .catch(() => {});
  }
}

function scheduleVisitorStatsPersist(stats: StoredVisitorStats): void {
  const storeId = getStoreId();
  const vState = getVisitorState(storeId);
  if (vState.persistTimer) return;
  vState.persistTimer = setTimeout(() => {
    vState.persistTimer = null;
    pruneStats(stats);
    void persistVisitorStatsNow(stats, storeId).catch((err) => {
      console.error("[VisitorAnalytics] Persist error:", err);
    });
  }, PERSIST_BATCH_MS);
}

export async function recordStoreVisit(input: {
  visitorId?: string;
  ip?: string;
  userAgent?: string;
  path?: string;
}): Promise<{ counted: boolean; summary: VisitorSummary }> {
  const nowMs = Date.now();
  const stats = await ensureVisitorStatsLoaded();
  pruneStats(stats, nowMs);

  const cleanIp = String(input.ip || "").trim();
  const cleanUa = String(input.userAgent || "").trim().slice(0, 180);
  const cleanVid = String(input.visitorId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);

  const candidateKeys: string[] = [];
  if (cleanVid.length >= 6) {
    candidateKeys.push(sha256Short(`vid:${cleanVid}`));
  }
  if (cleanIp) {
    candidateKeys.push(sha256Short(`ip:${cleanIp}|ua:${cleanUa}`));
  }
  if (candidateKeys.length === 0) {
    candidateKeys.push(sha256Short(`anon:${cleanUa || "browser"}`));
  }

  const liveKey = candidateKeys[0];
  getVisitorState().liveSessions.set(liveKey, {
    lastSeenAt: nowMs,
    path: String(input.path || "/").slice(0, 120),
  });

  const cutoff24h = nowMs - VISITOR_WINDOW_MS;
  const alreadyCountedRecently = candidateKeys.some((k) => {
    const prevTs = stats.recentKeys[k];
    return typeof prevTs === "number" && prevTs >= cutoff24h;
  });

  let counted = false;
  if (!alreadyCountedRecently) {
    counted = true;
    const todayKey = getIstDateKey(nowMs);
    stats.totalUniqueVisitors += 1;
    stats.dailyCounts[todayKey] = (stats.dailyCounts[todayKey] || 0) + 1;
    stats.recentVisitTimestamps.push(nowMs);
    stats.updatedAt = new Date(nowMs).toISOString();
    for (const k of candidateKeys) {
      stats.recentKeys[k] = nowMs;
    }
    scheduleVisitorStatsPersist(stats);
  }

  return {
    counted,
    summary: buildSummaryFromStats(stats, nowMs),
  };
}

function buildActivePagesList(): Array<{ path: string; count: number }> {
  const counts = new Map<string, number>();
  for (const s of getVisitorState().liveSessions.values()) {
    const p = s.path || "/";
    counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([path, count]) => ({ path, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);
}

function buildHourly24h(
  stats: StoredVisitorStats,
  nowMs = Date.now()
): Array<{ hourLabel: string; visitors: number }> {
  const hourBuckets = new Map<string, number>();
  const labels: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const lbl = getIstHourKey(nowMs - i * 60 * 60 * 1000);
    if (!hourBuckets.has(lbl)) {
      hourBuckets.set(lbl, 0);
      labels.push(lbl);
    }
  }
  const cutoff12h = nowMs - 12 * 60 * 60 * 1000;
  for (const ts of stats.recentVisitTimestamps || []) {
    if (ts >= cutoff12h) {
      const lbl = getIstHourKey(ts);
      if (hourBuckets.has(lbl)) {
        hourBuckets.set(lbl, (hourBuckets.get(lbl) ?? 0) + 1);
      }
    }
  }
  return labels.map((hourLabel) => ({
    hourLabel,
    visitors: hourBuckets.get(hourLabel) ?? 0,
  }));
}

function buildSummaryFromStats(
  stats: StoredVisitorStats,
  nowMs = Date.now()
): VisitorSummary {
  pruneStats(stats, nowMs);
  const todayKey = getIstDateKey(nowMs);
  const yesterdayKey = getIstDateKey(nowMs - 24 * 60 * 60 * 1000);
  return {
    liveNow: getVisitorState().liveSessions.size,
    todayUnique: stats.dailyCounts[todayKey] || 0,
    yesterdayUnique: stats.dailyCounts[yesterdayKey] || 0,
    last24hUnique: stats.recentVisitTimestamps.length,
    totalUniqueVisitors: stats.totalUniqueVisitors,
    activePages: buildActivePagesList(),
    dailyCounts: { ...stats.dailyCounts },
    hourly24h: buildHourly24h(stats, nowMs),
  };
}

export async function getVisitorSummary(): Promise<VisitorSummary> {
  const stats = await ensureVisitorStatsLoaded();
  return buildSummaryFromStats(stats);
}

setVisitorLiveProvider(async () => {
  const s = await getVisitorSummary();
  return {
    liveNow: s.liveNow,
    todayUnique: s.todayUnique,
    yesterdayUnique: s.yesterdayUnique,
    last24hUnique: s.last24hUnique,
    totalUniqueVisitors: s.totalUniqueVisitors,
    activePages: s.activePages,
  };
});
