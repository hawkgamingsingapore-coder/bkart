"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  AtSign,
  Calculator,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  IndianRupee,
  LayoutDashboard,
  Link2,
  LogOut,
  MousePointerClick,
  PackageCheck,
  QrCode,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  User,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  fetchCategories,
  fetchMyAffiliateDashboard,
  fetchProducts,
  peekCachedCategories,
  registerAffiliatePartner,
  requestAffiliatePayout,
  updateAffiliatePartner,
} from "@/lib/api";
import { onAuthStateChanged, signOut, User as FirebaseUser } from "firebase/auth";
import { partnerAuth } from "@/lib/firebase";
import { AffiliateMeResponse, Category, Product } from "@/types";
import PartnerAuthView from "@/components/partner/PartnerAuthView";
import CommissionChart from "@/components/partner/CommissionChart";

type PartnerTab = "overview" | "links" | "orders" | "payouts";
type OrderFilter = "ALL" | "ACTIVE" | "DELIVERED";
type PayoutHistoryFilter = "ALL" | "PENDING" | "PAID" | "REJECTED";

const PARTNER_CACHE_PREFIX = "bk_partner_dash_v1:";
const PRODUCTS_PER_PAGE = 24;

const STATUS_STYLE: Record<string, string> = {
  PROCESSING: "bg-amber-50 text-amber-700 border-amber-200",
  PACKED: "bg-amber-50 text-amber-800 border-amber-200",
  DISPATCHED: "bg-blue-50 text-blue-700 border-blue-200",
  SHIPPED: "bg-blue-50 text-blue-700 border-blue-200",
  IN_TRANSIT: "bg-indigo-50 text-indigo-700 border-indigo-200",
  OUT_FOR_DELIVERY: "bg-sky-50 text-sky-700 border-sky-200",
  DELIVERED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  CANCELLED: "bg-rose-50 text-rose-700 border-rose-200",
  REVERSED: "bg-rose-50 text-rose-700 border-rose-200",
};

function readPartnerCache(uid: string): AffiliateMeResponse | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(`${PARTNER_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data: AffiliateMeResponse; savedAt: number };
    if (parsed?.data && Date.now() - parsed.savedAt < 5 * 60_000) {
      return parsed.data;
    }
  } catch {}
  return null;
}

function writePartnerCache(uid: string, res: AffiliateMeResponse): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(
      `${PARTNER_CACHE_PREFIX}${uid}`,
      JSON.stringify({ data: res, savedAt: Date.now() })
    );
  } catch {}
}

function clearAllPartnerCache(): void {
  if (typeof window === "undefined") return;
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(PARTNER_CACHE_PREFIX)) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {}
}

export default function PartnerPortalPage() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    const unsub = onAuthStateChanged(partnerAuth, (nextUser) => {
      if (
        nextUser &&
        !nextUser.providerData.some((p) => p.providerId === "password")
      ) {
        // Store Gmail login must never auto-login into Partner Desk
        void signOut(partnerAuth);
        setUser(null);
        setAuthLoading(false);
        return;
      }
      setUser(nextUser);
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  const getIdToken = useCallback(async () => {
    if (!partnerAuth.currentUser) return null;
    return partnerAuth.currentUser.getIdToken();
  }, []);

  const logout = useCallback(async () => {
    await signOut(partnerAuth);
  }, []);

  const [data, setData] = useState<AffiliateMeResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [signupPending, setSignupPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<PartnerTab>("overview");
  const lastUidRef = useRef<string | null>(null);

  const [fullName, setFullName] = useState("");
  const [telegramHandle, setTelegramHandle] = useState("");
  const [payoutUpiId, setPayoutUpiId] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [estOrdersPerDay, setEstOrdersPerDay] = useState(8);

  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawUpiOverride, setWithdrawUpiOverride] = useState("");
  const [requestingPayout, setRequestingPayout] = useState(false);
  const [payoutHistoryFilter, setPayoutHistoryFilter] =
    useState<PayoutHistoryFilter>("ALL");

  const [categories, setCategories] = useState<Category[]>(
    () => peekCachedCategories()?.categories ?? []
  );
  const [selectedLinkCat, setSelectedLinkCat] = useState("all");
  const [prodQuery, setProdQuery] = useState("");
  const [allLinkProducts, setAllLinkProducts] = useState<Product[]>([]);
  const [visibleCount, setVisibleCount] = useState(PRODUCTS_PER_PAGE);
  const [productsLoading, setProductsLoading] = useState(false);

  const [orderSearch, setOrderSearch] = useState("");
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("ALL");

  const handleInputFocus = useCallback((e: React.FocusEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    setTimeout(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 180);
  }, []);

  const siteOrigin =
    typeof window !== "undefined"
      ? window.location.origin
      : process.env.NEXT_PUBLIC_SITE_URL || "https://bkart.shop";

  const syncFormFromResponse = useCallback((res: AffiliateMeResponse) => {
    if (res.profile) {
      setFullName(res.profile.displayName || res.profile.channelName || "");
      setTelegramHandle(res.profile.telegramHandle || "");
      setPayoutUpiId(res.profile.payoutUpiId || "");
      setWithdrawUpiOverride(res.profile.payoutUpiId || "");
    } else {
      setFullName("");
      setTelegramHandle("");
      setPayoutUpiId("");
      setWithdrawUpiOverride("");
    }
    const avail = res.stats?.availableBalance ?? 0;
    const minAmt = res.stats?.minPayoutAmount ?? 200;
    const maxAmt = res.stats?.maxPayoutAmount ?? 10000;
    if (avail >= minAmt) {
      setWithdrawAmount(String(Math.min(maxAmt, avail)));
    } else {
      setWithdrawAmount("");
    }
  }, []);

  useEffect(() => {
    const nextUid = user?.uid ?? null;
    if (lastUidRef.current === nextUid) return;
    lastUidRef.current = nextUid;

    setError(null);
    setSuccessMsg(null);
    setQrDataUrl(null);
    setActiveTab("overview");

    if (!nextUid) {
      setData(null);
      setFullName("");
      setTelegramHandle("");
      setPayoutUpiId("");
      setWithdrawUpiOverride("");
      return;
    }

    const cached = readPartnerCache(nextUid);
    if (cached) {
      setData(cached);
      syncFormFromResponse(cached);
    } else {
      setData(null);
      setFullName(user?.displayName || "");
      setTelegramHandle("");
      setPayoutUpiId("");
      setWithdrawUpiOverride("");
    }
  }, [user?.uid, user?.displayName, syncFormFromResponse]);

  const loadDashboard = useCallback(
    async (silent = false) => {
      if (!user) {
        setData(null);
        return;
      }
      if (silent) setRefreshing(true);
      else if (!readPartnerCache(user.uid)) setLoading(true);
      setError(null);
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetchMyAffiliateDashboard(token);
        setData(res);
        writePartnerCache(user.uid, res);
        syncFormFromResponse(res);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Partner dashboard load nahi ho paya."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user, getIdToken, syncFormFromResponse]
  );

  useEffect(() => {
    if (!authLoading && user && !signupPending) {
      void loadDashboard(Boolean(readPartnerCache(user.uid)));
    }
  }, [authLoading, user, signupPending, loadDashboard]);

  useEffect(() => {
    if (categories.length > 0) return;
    fetchCategories()
      .then((res) => setCategories(res.categories ?? []))
      .catch(() => {});
  }, [categories.length]);

  const profileCode = data?.profile?.code;
  useEffect(() => {
    if (!profileCode) {
      setQrDataUrl(null);
      return;
    }
    const url = `${siteOrigin}/?ref=${encodeURIComponent(profileCode)}`;
    QRCode.toDataURL(url, {
      width: 240,
      margin: 1,
      color: { dark: "#111827", light: "#FFFFFF" },
    })
      .then((u) => setQrDataUrl(u))
      .catch(() => {});
  }, [profileCode, siteOrigin]);

  useEffect(() => {
    if (!data?.registered || activeTab !== "links") return;
    let active = true;
    const timer = setTimeout(async () => {
      setProductsLoading(true);
      try {
        const res = await fetchProducts(
          prodQuery.trim(),
          "newest",
          selectedLinkCat === "all" ? "" : selectedLinkCat
        );
        if (!active) return;
        const list = res.allProducts ?? [];
        setAllLinkProducts(list);
        setVisibleCount(PRODUCTS_PER_PAGE);
      } catch {
      } finally {
        if (active) setProductsLoading(false);
      }
    }, prodQuery ? 200 : 0);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [data?.registered, activeTab, prodQuery, selectedLinkCat]);

  const products = useMemo(
    () => allLinkProducts.slice(0, visibleCount),
    [allLinkProducts, visibleCount]
  );
  const prodTotal = allLinkProducts.length;
  const prodHasMore = visibleCount < allLinkProducts.length;

  const handleLoadMoreLinkProducts = () => {
    setVisibleCount((prev) => prev + PRODUCTS_PER_PAGE);
  };

  const handleCopy = (key: string, text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text);
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleLogout = async () => {
    clearAllPartnerCache();
    setData(null);
    await logout();
  };

  const handleRegisterOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSavingProfile(true);
    try {
      const token = await getIdToken();
      if (!token) {
        setError("Session expire ho gaya hai. Dobara login karein.");
        return;
      }

      const payload = {
        fullName: fullName.trim() || undefined,
        channelName: fullName.trim() || undefined,
        telegramHandle: telegramHandle.trim() || undefined,
        payoutUpiId: payoutUpiId.trim() || undefined,
      };

      const res = data?.registered
        ? await updateAffiliatePartner(payload, token)
        : await registerAffiliatePartner(payload, token);

      setData(res);
      if (user) writePartnerCache(user.uid, res);
      syncFormFromResponse(res);
      setSuccessMsg(
        data?.registered
          ? "Partner profile & UPI settings update ho gayi!"
          : "Partner account active ho gaya! Ab product links share karein."
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Partner details save nahi ho paayin."
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePayoutRequest = async () => {
    setError(null);
    setSuccessMsg(null);
    const upi = withdrawUpiOverride.trim();
    if (!upi || !upi.includes("@") || upi.length < 5) {
      setError("Withdrawal ke liye valid UPI ID enter karein (e.g. name@okaxis / 98xxxx@ybl).");
      return;
    }

    const minAmt = stats?.minPayoutAmount ?? 200;
    const maxAmt = stats?.maxPayoutAmount ?? 10000;
    const avail = stats?.availableBalance ?? 0;
    const parsedAmount = Math.round(Number(withdrawAmount));

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError(
        `Withdrawal amount enter karein (Min ₹${minAmt} - Max ₹${maxAmt.toLocaleString("en-IN")}).`
      );
      return;
    }
    if (parsedAmount < minAmt) {
      setError(`Minimum withdrawal amount ₹${minAmt} hai.`);
      return;
    }
    if (parsedAmount > maxAmt) {
      setError(
        `Ek baar mein maximum ₹${maxAmt.toLocaleString("en-IN")} hi withdraw kar sakte hain.`
      );
      return;
    }
    if (parsedAmount > avail) {
      setError(`Available balance sirf ₹${avail.toLocaleString("en-IN")} hai.`);
      return;
    }

    setRequestingPayout(true);
    try {
      const token = await getIdToken();
      if (!token) return;
      const res = await requestAffiliatePayout(token, {
        upiId: upi,
        amount: parsedAmount,
      });
      setData(res);
      if (user) writePartnerCache(user.uid, res);
      syncFormFromResponse(res);
      setSuccessMsg(
        `₹${parsedAmount.toLocaleString("en-IN")} ka withdrawal submit ho gaya! Jab tak Admin approve nahi karta status IN PROCESS rahega.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Withdrawal request fail ho gayi.");
    } finally {
      setRequestingPayout(false);
    }
  };

  const profile = data?.profile;
  const stats = data?.stats;

  const quickDestinations = useMemo(() => {
    const base = [{ label: "Full Store Home", path: "/" }];
    for (const c of categories.slice(0, 5)) {
      base.push({ label: c.name, path: `/?category=${encodeURIComponent(c.slug)}` });
    }
    return base;
  }, [categories]);

  const filteredOrders = useMemo(() => {
    const list = stats?.recentOrders ?? [];
    const q = orderSearch.trim().toLowerCase();
    return list.filter((ord) => {
      if (orderFilter === "ACTIVE") {
        if (ord.deliveryStatus === "DELIVERED") {
          return false;
        }
      } else if (orderFilter === "DELIVERED") {
        if (ord.deliveryStatus !== "DELIVERED") {
          return false;
        }
      }
      if (!q) return true;
      return (
        ord.orderNumber.toLowerCase().includes(q) ||
        ord.firstItemName.toLowerCase().includes(q) ||
        ord.city.toLowerCase().includes(q)
      );
    });
  }, [stats?.recentOrders, orderFilter, orderSearch]);

  const sortedPayouts = useMemo(() => {
    return [...(profile?.payoutRequests ?? [])].sort(
      (a, b) =>
        (new Date(b.requestedAt).getTime() || 0) -
        (new Date(a.requestedAt).getTime() || 0)
    );
  }, [profile?.payoutRequests]);

  const filteredPayouts = useMemo(() => {
    if (payoutHistoryFilter === "ALL") return sortedPayouts;
    return sortedPayouts.filter((p) => p.status === payoutHistoryFilter);
  }, [sortedPayouts, payoutHistoryFilter]);

  if (authLoading || signupPending || (user && loading && !data)) {
    return (
      <div className="min-h-screen bg-[#0B0F1A] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-white">
          <div className="bg-[#FFDE00] text-[#111827] px-3.5 py-1.5 rounded-2xl font-black text-base animate-pulse shadow-lg">
            B Kart
          </div>
          <p className="text-sm font-semibold text-slate-300">
            {signupPending ? "Creating your Partner Link..." : "Opening Partner Desk..."}
          </p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <PartnerAuthView
        onBusyChange={setSignupPending}
        onRegisteredSuccess={(res) => {
          setData(res);
          if (res.profile?.uid) writePartnerCache(res.profile.uid, res);
          syncFormFromResponse(res);
          setSuccessMsg("Partner account ready hai! Apne links share karna shuru karein.");
        }}
      />
    );
  }

  if (!data?.registered || !profile || !stats) {
    return (
      <div className="min-h-[100dvh] bg-[#0B0F1A] flex flex-col overflow-x-clip">
        <header className="border-b border-white/10 bg-[#111827] px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between sticky top-0 z-20">
          <div className="flex items-center gap-2.5 text-white">
            <span className="bg-[#FFDE00] text-[#111827] px-2.5 py-1 rounded-lg font-black text-xs">
              B Kart
            </span>
            <span className="font-extrabold text-sm sm:text-base">
              Partners Desk
            </span>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="text-xs font-bold text-slate-300 hover:text-white border border-white/15 px-3 py-1.5 rounded-lg flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </header>

        <div className="flex-1 flex items-start sm:items-center justify-center p-4 pt-6 pb-40 sm:p-6">
          <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl p-5 sm:p-8 border border-slate-200">
            <div className="mb-5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-100 text-amber-800">
                <ShieldCheck className="w-3.5 h-3.5" />
                One Quick Step
              </span>
              <h1 className="text-xl font-black text-slate-900 mt-2">
                Activate Partner Account
              </h1>
              <p className="text-xs text-slate-500 mt-1">
                Signed in as <strong className="text-slate-800">{user.email}</strong>. Bas apna naam aur Telegram ID daalein — referral code khud generate ho jayega.
              </p>
            </div>

            {error && (
              <div className="mb-4 flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3.5 py-2.5 text-xs font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleRegisterOrUpdate} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Full Name *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    enterKeyHint="next"
                    onFocus={handleInputFocus}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your Name"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white pl-10 pr-3.5 py-2.5 text-base sm:text-sm scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50 focus:border-amber-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Telegram ID *
                </label>
                <div className="relative">
                  <AtSign className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    required
                    enterKeyHint="done"
                    onFocus={handleInputFocus}
                    value={telegramHandle}
                    onChange={(e) => setTelegramHandle(e.target.value)}
                    placeholder="@your_telegram"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white pl-10 pr-3.5 py-2.5 text-base sm:text-sm scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50 focus:border-amber-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="w-full bg-[#FFDE00] hover:bg-yellow-400 text-[#111827] border border-amber-400 font-black py-3.5 rounded-xl text-sm transition disabled:opacity-60 shadow-lg shadow-yellow-500/20"
              >
                {savingProfile ? "Generating Your Link..." : "Activate Partner Dashboard"}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const mainRefLink = `${siteOrigin}/?ref=${encodeURIComponent(profile.code)}`;
  const partnerLabel = profile.displayName || profile.channelName || user.email || "Partner";
  const dailySeries = stats.dailySeries ?? [];
  const statusBreakdown = stats.statusBreakdown ?? {
    processing: Math.max(0, stats.totalOrders - stats.deliveredOrders),
    inTransit: 0,
    delivered: stats.deliveredOrders,
    reversed: stats.cancelledOrRefundedOrders,
  };
  const todayCommission = stats.todayCommission ?? 0;
  const todayOrders = stats.todayOrders ?? 0;
  const yesterdayCommission = stats.yesterdayCommission ?? 0;
  const conversionRatePercent = stats.conversionRatePercent ?? 0;
  const pendingCheckoutCount = stats.pendingCheckoutCount ?? 0;
  const payoutProgressPct = Math.min(
    100,
    Math.round((stats.availableBalance / Math.max(1, stats.minPayoutAmount)) * 100)
  );
  // Mixed B Kart average (~50% COD ₹108 -> ₹32, ~50% Online ₹450 -> ₹135 = avg ~₹83 per order)
  const estCodCut = Math.round(108 * (stats.commissionRatePercent / 100));
  const estFullCut = Math.round(479 * (stats.commissionRatePercent / 100));
  const estDailyEarn = Math.round(estOrdersPerDay * ((estCodCut + estFullCut) / 2));
  const estMonthlyEarn = estDailyEarn * 30;

  const navItems: Array<{
    id: PartnerTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Overview & Graphs", shortLabel: "Overview", icon: LayoutDashboard },
    { id: "links", label: "Product Links", shortLabel: "Links", icon: Link2 },
    {
      id: "orders",
      label: "Referred Orders",
      shortLabel: "Orders",
      icon: PackageCheck,
      badge: stats.totalOrders,
    },
    { id: "payouts", label: "Payouts & Profile", shortLabel: "Payouts", icon: Wallet },
  ];

  return (
    <div className="min-h-[100dvh] bg-[#F4F5F8] text-slate-900 flex flex-col lg:flex-row overflow-x-clip">
      {/* Desktop Dark-Slate + B Kart Yellow Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 xl:w-72 lg:shrink-0 bg-[#111827] text-white sticky top-0 h-screen border-r border-white/10">
        <div className="p-5 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="bg-[#FFDE00] text-[#111827] rounded-xl px-3 py-1 font-black text-sm shadow-sm">
              B Kart
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#FFDE00]/15 text-[#FFDE00] border border-[#FFDE00]/30">
              {stats.commissionRatePercent}% CUT
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1.5">Partner Control Desk</p>

          <div className="mt-4 bg-white/[0.06] border border-white/10 rounded-2xl p-3.5">
            <p className="text-xs font-extrabold text-white truncate">{partnerLabel}</p>
            <p className="text-[11px] text-slate-300 truncate mt-0.5">
              {profile.email || user.email}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold bg-[#FFDE00]/20 text-[#FFDE00] px-2 py-0.5 rounded-md">
                ?ref={profile.code}
              </span>
              {profile.telegramHandle && (
                <span className="text-[10px] font-semibold bg-white/10 text-slate-200 px-2 py-0.5 rounded-md truncate max-w-[120px]">
                  {profile.telegramHandle}
                </span>
              )}
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3.5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-3 rounded-xl text-sm font-bold transition ${
                  active
                    ? "bg-[#FFDE00] text-[#111827] shadow-lg shadow-yellow-500/15 font-black"
                    : "text-slate-300 hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {typeof item.badge === "number" && (
                  <span
                    className={`text-[11px] px-2 py-0.5 rounded-full font-extrabold ${
                      active ? "bg-[#111827]/15 text-[#111827]" : "bg-white/10 text-slate-300"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-2">
          <Link
            href="/"
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/10 text-xs font-bold text-slate-200 transition"
          >
            Open Live Storefront <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-xs font-bold text-rose-200 transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile & Tablet App Topbar */}
      <div className="lg:hidden sticky top-0 z-30 bg-[#111827]/95 backdrop-blur-md text-white border-b border-white/10 shadow-md">
        <div className="px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="bg-[#FFDE00] text-[#111827] px-2 py-1 rounded-lg font-black text-xs shrink-0">
              BK
            </span>
            <div className="min-w-0">
              <p className="text-xs font-black truncate">{partnerLabel}</p>
              <p className="text-[10px] text-[#FFDE00] font-semibold truncate">
                ?ref={profile.code}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("payouts")}
              className="bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 px-2.5 py-1 rounded-xl text-[11px] font-extrabold active:scale-95 transition"
            >
              ₹{stats.availableBalance.toLocaleString("en-IN")}
            </button>
            <button
              type="button"
              onClick={() => void loadDashboard(true)}
              aria-label="Refresh Dashboard"
              className="p-2 rounded-xl bg-white/10 text-slate-200 active:scale-95 transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              aria-label="Sign Out"
              className="p-2 rounded-xl bg-rose-500/20 text-rose-200 active:scale-95 transition"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 min-w-0">
        <header className="hidden lg:flex items-center justify-between bg-white border-b border-slate-200/80 px-6 h-16 sticky top-0 z-20">
          <div>
            <h1 className="text-lg font-black text-slate-900">
              {navItems.find((n) => n.id === activeTab)?.label}
            </h1>
            <p className="text-xs text-slate-500">
              {stats.commissionRatePercent}% on Online Paid (COD ₹108 par ₹{estCodCut} • Full Online par 30%) • Min ₹
              {stats.minPayoutAmount} Withdraw
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-1.5 rounded-xl text-xs font-bold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Available: ₹{stats.availableBalance.toLocaleString("en-IN")}
            </div>
            <button
              type="button"
              onClick={() => void loadDashboard(true)}
              disabled={refreshing}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#111827] hover:bg-slate-800 text-[#FFDE00] text-xs font-bold transition disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "Syncing..." : "Refresh"}
            </button>
          </div>
        </header>

        <div className="max-w-7xl mx-auto p-3.5 sm:p-5 lg:p-6 pb-32 lg:pb-10 space-y-5">
          {profile.isSuspended && (
            <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold">
              <ShieldAlert className="w-5 h-5 shrink-0 text-amber-600 mt-0.5" />
              <span>
                Aapka partner account temporarily suspended hai. Referral tracking aur withdrawals paused hain — Admin se contact karein.
              </span>
            </div>
          )}

          {error && (
            <div className="flex items-center justify-between gap-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold">
              <span className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {error}
              </span>
              <button type="button" onClick={() => setError(null)} className="text-xs underline">
                Dismiss
              </button>
            </div>
          )}

          {successMsg && (
            <div className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {successMsg}
              </span>
              <button
                type="button"
                onClick={() => setSuccessMsg(null)}
                className="text-xs underline"
              >
                OK
              </button>
            </div>
          )}

          {/* TAB 1: OVERVIEW & GRAPHS */}
          {activeTab === "overview" && (
            <div className="space-y-5">
              {/* Main Referral Link + QR Code Banner */}
              <div className="bg-gradient-to-r from-[#111827] via-[#1E293B] to-[#27200A] text-white rounded-2xl p-4 sm:p-5 shadow-lg border border-yellow-400/25">
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#FFDE00]">
                      <Sparkles className="w-4 h-4" />
                      YOUR ACTIVE B KART AFFILIATE LINK ({stats.commissionRatePercent}% ON ONLINE PAID)
                    </div>
                    <p className="text-sm sm:text-base font-extrabold text-white truncate mt-1.5">
                      {mainRefLink}
                    </p>
                    <p className="text-[11px] text-slate-300 mt-1">
                      7-day attribution active — COD ₹108 advance par ₹{estCodCut} aur Full Online Pay par poora 30% cut milta hai.
                    </p>

                    <div className="flex flex-wrap items-center gap-2 mt-3">
                      <button
                        type="button"
                        onClick={() => handleCopy("main-ref", mainRefLink)}
                        className="inline-flex items-center gap-1.5 bg-white text-slate-900 hover:bg-yellow-50 px-4 py-2 rounded-xl text-xs font-extrabold transition shadow-sm"
                      >
                        {copiedKey === "main-ref" ? (
                          <>
                            <Check className="w-4 h-4 text-emerald-600" /> Copied Link
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4" /> Copy Store Link
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("links")}
                        className="inline-flex items-center gap-1.5 bg-[#FFDE00] hover:bg-yellow-400 text-[#111827] px-4 py-2 rounded-xl text-xs font-black transition"
                      >
                        <ShoppingBag className="w-3.5 h-3.5" />
                        Browse All Product Links
                      </button>
                    </div>
                  </div>

                  {qrDataUrl && (
                    <div className="flex items-center gap-3 bg-white/10 border border-white/15 rounded-2xl p-2.5 self-start md:self-center shrink-0">
                      <img
                        src={qrDataUrl}
                        alt="Partner Referral QR"
                        className="w-16 h-16 rounded-lg bg-white p-1"
                      />
                      <div className="pr-1">
                        <p className="text-[11px] font-bold text-white flex items-center gap-1">
                          <QrCode className="w-3.5 h-3.5 text-[#FFDE00]" /> Scan QR
                        </p>
                        <a
                          href={qrDataUrl}
                          download={`bkart-partner-${profile.code}.png`}
                          className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#FFDE00] hover:text-white underline"
                        >
                          <Download className="w-3 h-3" /> Save QR PNG
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Today&apos;s Cut</span>
                    <span className="w-8 h-8 rounded-xl bg-[#FFDE00]/30 text-amber-800 flex items-center justify-center">
                      <TrendingUp className="w-4 h-4" />
                    </span>
                  </div>
                  <p className="text-2xl sm:text-3xl font-black text-slate-900 mt-2">
                    ₹{todayCommission.toLocaleString("en-IN")}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    <strong className="text-slate-700">{todayOrders}</strong> paid today • Yesterday ₹
                    {yesterdayCommission.toLocaleString("en-IN")}
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Available Balance</span>
                    <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                      <Wallet className="w-4 h-4" />
                    </span>
                  </div>
                  <p className="text-2xl sm:text-3xl font-black text-emerald-700 mt-2">
                    ₹{stats.availableBalance.toLocaleString("en-IN")}
                  </p>
                  <div className="mt-2">
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-emerald-500 rounded-full"
                        style={{ width: `${payoutProgressPct}%` }}
                      />
                    </div>
                    <p className="text-[10px] text-slate-500 mt-1">
                      {stats.availableBalance >= stats.minPayoutAmount ? (
                        <button
                          type="button"
                          onClick={() => setActiveTab("payouts")}
                          className="text-emerald-700 font-bold hover:underline"
                        >
                          Ready to Withdraw (Min ₹{stats.minPayoutAmount}) →
                        </button>
                      ) : (
                        `₹${stats.minPayoutAmount - stats.availableBalance} more to min ₹${stats.minPayoutAmount}`
                      )}
                    </p>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Total Earned</span>
                    <span className="w-8 h-8 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center">
                      <IndianRupee className="w-4 h-4" />
                    </span>
                  </div>
                  <p className="text-2xl sm:text-3xl font-black text-slate-900 mt-2">
                    ₹{stats.earnedCommission.toLocaleString("en-IN")}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    From ₹{stats.grossSalesAmount.toLocaleString("en-IN")} online paid ({stats.totalOrders} paid)
                  </p>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-500">
                    <span>Clicks &amp; CR%</span>
                    <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                      <MousePointerClick className="w-4 h-4" />
                    </span>
                  </div>
                  <p className="text-2xl sm:text-3xl font-black text-slate-900 mt-2">
                    {stats.clicks.toLocaleString("en-IN")}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Conv: <strong className="text-slate-800">{conversionRatePercent}%</strong>
                    {pendingCheckoutCount > 0 && (
                      <span className="ml-1.5 text-amber-700 font-semibold">
                        • {pendingCheckoutCount} checkout(s) live
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <CommissionChart
                dailySeries={dailySeries}
                statusBreakdown={statusBreakdown}
                todayCommission={todayCommission}
                yesterdayCommission={yesterdayCommission}
              />

              {/* Conversion Funnel + Interactive Income Calculator */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                  <h2 className="text-sm font-bold text-slate-900 mb-3">
                    Live Traffic Conversion Funnel
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    {[
                      { label: "Clicks", val: stats.clicks, bg: "bg-slate-50 text-slate-900" },
                      { label: "Checkouts (24h)", val: pendingCheckoutCount, bg: "bg-amber-50 text-amber-800" },
                      { label: "Paid Orders", val: stats.totalOrders, bg: "bg-yellow-50 text-amber-900" },
                      { label: "Delivered", val: stats.deliveredOrders, bg: "bg-emerald-50 text-emerald-800" },
                    ].map((step) => (
                      <div key={step.label} className={`rounded-xl p-3 border border-slate-200/60 ${step.bg}`}>
                        <p className="text-lg sm:text-xl font-black">{step.val}</p>
                        <p className="text-[10px] font-bold uppercase opacity-80 mt-0.5">{step.label}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Calculator className="w-4 h-4 text-amber-600" />
                      Monthly Income Estimator
                    </h2>
                    <span className="text-xs font-extrabold text-amber-700">
                      {estOrdersPerDay} orders / day
                    </span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={50}
                    value={estOrdersPerDay}
                    onChange={(e) => setEstOrdersPerDay(Number(e.target.value))}
                    className="w-full accent-amber-500 cursor-pointer"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs bg-amber-50/60 rounded-xl px-3.5 py-2 border border-amber-200/70">
                    <span className="text-slate-600">
                      Mix (COD ₹{estCodCut} / Online ~₹{estFullCut}): <strong className="text-slate-900">₹{estDailyEarn.toLocaleString("en-IN")}/day</strong>
                    </span>
                    <span className="text-emerald-700 font-extrabold">
                      Monthly: ₹{estMonthlyEarn.toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>
              </div>

              {/* Recent Orders Preview */}
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900">
                      Latest Referred Orders
                    </h2>
                    <p className="text-xs text-slate-500">
                      Verified online payments attributed to your link (30% on paid online amount)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("orders")}
                    className="text-xs font-bold text-amber-700 hover:underline"
                  >
                    View All ({stats.recentOrders.length}) →
                  </button>
                </div>

                {stats.recentOrders.length === 0 ? (
                  <div className="text-center py-8 bg-slate-50 rounded-xl border border-dashed border-slate-200">
                    <p className="text-xs sm:text-sm font-semibold text-slate-600">
                      Abhi tak koi paid referred order nahi aaya hai.
                    </p>
                    <p className="text-xs text-slate-400 mt-1">
                      &ldquo;Product Links&rdquo; tab se koi bhi product link copy karke share karein!
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stats.recentOrders.slice(0, 5).map((ord) => (
                      <div
                        key={ord.orderNumber}
                        className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-bold text-slate-900">
                              #{ord.orderNumber}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${ord.paymentMode === "COD_PARTIAL" ? "bg-amber-100 text-amber-800" : "bg-blue-50 text-blue-700"}`}>
                              {ord.paymentMode === "COD_PARTIAL" ? "COD Adv" : "Online"}
                            </span>
                            <span className="text-slate-600">
                              {ord.buyerFirstName} ({ord.city})
                            </span>
                          </div>
                          <p className="text-slate-500 truncate max-w-xs sm:max-w-md mt-0.5">
                            {ord.firstItemName} ({ord.itemCount}x)
                          </p>
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="text-right">
                            <p className="font-extrabold text-emerald-700">
                              {ord.affiliateStatus === "REVERSED"
                                ? "₹0"
                                : `+₹${ord.commissionAmount.toLocaleString("en-IN")}`}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              on ₹{ord.orderAmount.toLocaleString("en-IN")} paid
                            </p>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              STATUS_STYLE[
                                ord.affiliateStatus === "REVERSED"
                                  ? "REVERSED"
                                  : ord.deliveryStatus
                              ] || "bg-slate-100 text-slate-700 border-slate-200"
                            }`}
                          >
                            {ord.affiliateStatus === "REVERSED"
                              ? "REVERSED"
                              : ord.deliveryStatus}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: ALL PRODUCT LINKS */}
          {activeTab === "links" && (
            <div className="space-y-5">
              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Quick Category &amp; Store Links
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 mb-3">
                  Kisi bhi collection link par 1 click karke apna <code className="text-amber-700 font-bold">?ref={profile.code}</code> link copy karein.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {quickDestinations.map((dest) => {
                    const sep = dest.path.includes("?") ? "&" : "?";
                    const url = `${siteOrigin}${dest.path}${sep}ref=${encodeURIComponent(
                      profile.code
                    )}`;
                    const key = `dest-${dest.label}`;
                    return (
                      <div
                        key={dest.label}
                        className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800">{dest.label}</p>
                          <p className="text-[11px] text-slate-400 truncate">{url}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(key, url)}
                          className="shrink-0 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-amber-400 text-xs font-bold text-slate-700 flex items-center gap-1"
                        >
                          {copiedKey === key ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copy
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900">
                      All Store Products ({prodTotal.toLocaleString("en-IN")})
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Online Pay (20% Off) par poora 30% cut aur COD ₹108 Advance par ₹{estCodCut} cut milta hai.
                    </p>
                  </div>

                  <div className="relative w-full sm:w-80">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      enterKeyHint="search"
                      onFocus={handleInputFocus}
                      value={prodQuery}
                      onChange={(e) => setProdQuery(e.target.value)}
                      placeholder="Search product name, category..."
                      className="w-full pl-10 pr-8 py-2 rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white text-base sm:text-sm scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50 focus:border-amber-500"
                    />
                    {prodQuery && (
                      <button
                        type="button"
                        onClick={() => setProdQuery("")}
                        aria-label="Clear search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs font-bold px-1"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                {categories.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                    <button
                      type="button"
                      onClick={() => setSelectedLinkCat("all")}
                      className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                        selectedLinkCat === "all"
                          ? "bg-[#111827] text-[#FFDE00]"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      All Categories
                    </button>
                    {categories.map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedLinkCat(cat.slug)}
                        className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                          selectedLinkCat === cat.slug
                            ? "bg-[#FFDE00] text-[#111827] font-black"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                      >
                        {cat.name}
                      </button>
                    ))}
                  </div>
                )}

                {productsLoading ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    {Array.from({ length: 6 }).map((_, n) => (
                      <div
                        key={n}
                        className="h-24 rounded-xl bg-slate-100 animate-pulse border border-slate-200/60"
                      />
                    ))}
                  </div>
                ) : products.length === 0 ? (
                  <div className="text-center py-10 text-xs text-slate-500 bg-slate-50 rounded-xl">
                    Koi matching product nahi mila. Koi doosra keyword ya category try karein.
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                      {products.map((prod) => {
                        const prodUrl = `${siteOrigin}/product/${encodeURIComponent(
                          prod.slug
                        )}?ref=${encodeURIComponent(profile.code)}`;
                        const displayPrice = prod.effectivePrice || prod.price || 0;
                        const onlinePayAmt = Math.max(
                          1,
                          displayPrice - Math.round(displayPrice * 0.2)
                        );
                        const onlineComm = Math.round(
                          onlinePayAmt * (stats.commissionRatePercent / 100)
                        );
                        const codComm = Math.round(
                          Math.min(displayPrice, 108) *
                            (stats.commissionRatePercent / 100)
                        );
                        return (
                          <div
                            key={prod.id}
                            className="flex gap-3 p-3 rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-white transition"
                          >
                            {prod.images?.[0] ? (
                              <img
                                src={prod.images[0]}
                                alt={prod.name}
                                className="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-200 bg-white"
                              />
                            ) : (
                              <div className="w-16 h-16 rounded-xl bg-slate-200 shrink-0" />
                            )}

                            <div className="flex-1 min-w-0 flex flex-col justify-between">
                              <div>
                                <p className="text-xs font-bold text-slate-900 line-clamp-1">
                                  {prod.name}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                  <span className="text-xs font-extrabold text-slate-800">
                                    ₹{displayPrice}
                                  </span>
                                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                    Online: ₹{onlineComm}
                                  </span>
                                  <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                    COD: ₹{codComm}
                                  </span>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleCopy(`link-${prod.id}`, prodUrl)}
                                className={`mt-2 w-full py-1.5 px-3 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition ${
                                  copiedKey === `link-${prod.id}`
                                    ? "bg-emerald-600 text-white"
                                    : "bg-[#111827] hover:bg-[#FFDE00] hover:text-[#111827] text-white"
                                }`}
                              >
                                {copiedKey === `link-${prod.id}` ? (
                                  <>
                                    <Check className="w-3.5 h-3.5" /> Link Copied!
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" /> Copy Link
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-2 flex flex-col items-center gap-2">
                      {prodHasMore && (
                        <button
                          type="button"
                          onClick={handleLoadMoreLinkProducts}
                          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#111827] hover:bg-[#FFDE00] hover:text-[#111827] text-white text-xs font-bold transition"
                        >
                          Load More Products
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <p className="text-[11px] text-slate-400 font-semibold">
                        Showing {products.length.toLocaleString("en-IN")} of{" "}
                        {prodTotal.toLocaleString("en-IN")} products
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: REFERRED ORDERS LEDGER */}
          {activeTab === "orders" && (
            <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <h2 className="text-sm sm:text-base font-bold text-slate-900">
                    Referred Orders Ledger ({filteredOrders.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Commission online paid amount par count hota hai (COD ₹108 par ₹{estCodCut}, Full Online par poora 30%).
                  </p>
                </div>

                <div className="relative w-full md:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    enterKeyHint="search"
                    onFocus={handleInputFocus}
                    value={orderSearch}
                    onChange={(e) => setOrderSearch(e.target.value)}
                    placeholder="Order #, product, city..."
                    className="w-full pl-8 pr-3 py-2 md:py-1.5 rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white text-base sm:text-sm md:text-xs scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50"
                  />
                </div>
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    { id: "ALL", label: "All Paid Orders" },
                    { id: "ACTIVE", label: "In Progress" },
                    { id: "DELIVERED", label: "Delivered" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOrderFilter(f.id)}
                    className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                      orderFilter === f.id
                        ? "bg-[#111827] text-[#FFDE00]"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {filteredOrders.length === 0 ? (
                <div className="text-center py-12 bg-slate-50 rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                  Is filter ke liye koi referred order nahi mila.
                </div>
              ) : (
                <>
                  <div className="space-y-2.5 md:hidden">
                    {filteredOrders.map((ord) => {
                      const isRev = ord.affiliateStatus === "REVERSED";
                      const badgeKey = isRev ? "REVERSED" : ord.deliveryStatus;
                      return (
                        <div
                          key={ord.orderNumber}
                          className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-slate-900">
                                #{ord.orderNumber}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${ord.paymentMode === "COD_PARTIAL" ? "bg-amber-100 text-amber-800" : "bg-blue-50 text-blue-700"}`}>
                                {ord.paymentMode === "COD_PARTIAL" ? "COD" : "Online"}
                              </span>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                STATUS_STYLE[badgeKey] ||
                                "bg-slate-100 text-slate-700 border-slate-200"
                              }`}
                            >
                              {badgeKey}
                            </span>
                          </div>
                          <p className="font-semibold text-slate-800 line-clamp-1">
                            {ord.firstItemName} ({ord.itemCount}x)
                          </p>
                          <p className="text-[10px] text-slate-400">
                            {new Date(ord.createdAt).toLocaleDateString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </p>
                          <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
                            <span>
                              {ord.buyerFirstName} • {ord.city}
                            </span>
                            <span>
                              Paid ₹{ord.orderAmount} →{" "}
                              <strong className={isRev ? "text-rose-600" : "text-emerald-700"}>
                                {isRev ? "₹0" : `+₹${ord.commissionAmount}`}
                              </strong>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                          <th className="py-3 px-2 font-bold">Order ID</th>
                          <th className="py-3 px-2 font-bold">Product &amp; Qty</th>
                          <th className="py-3 px-2 font-bold">Buyer / City</th>
                          <th className="py-3 px-2 font-bold text-right">Online Paid</th>
                          <th className="py-3 px-2 font-bold text-right">30% Cut</th>
                          <th className="py-3 px-2 font-bold text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredOrders.map((ord) => {
                          const isRev = ord.affiliateStatus === "REVERSED";
                          const badgeKey = isRev ? "REVERSED" : ord.deliveryStatus;
                          return (
                            <tr key={ord.orderNumber} className="hover:bg-slate-50/70">
                              <td className="py-3 px-2 font-mono font-bold text-slate-900">
                                #{ord.orderNumber}{" "}
                                <span className={`ml-1 px-1.5 py-0.5 rounded text-[9.5px] font-sans font-bold ${ord.paymentMode === "COD_PARTIAL" ? "bg-amber-100 text-amber-800" : "bg-blue-50 text-blue-700"}`}>
                                  {ord.paymentMode === "COD_PARTIAL" ? "COD ₹108" : "Full Online"}
                                </span>
                                <div className="text-[10px] font-sans font-normal text-slate-400">
                                  {new Date(ord.createdAt).toLocaleDateString("en-IN", {
                                    day: "2-digit",
                                    month: "short",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                </div>
                              </td>
                              <td className="py-3 px-2 text-slate-700 max-w-[240px]">
                                <span className="font-semibold line-clamp-1">
                                  {ord.firstItemName}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  Qty: {ord.itemCount}
                                </span>
                              </td>
                              <td className="py-3 px-2 text-slate-600">
                                {ord.buyerFirstName}
                                <span className="text-slate-400"> • {ord.city}</span>
                              </td>
                              <td className="py-3 px-2 text-right font-semibold text-slate-800">
                                ₹{ord.orderAmount.toLocaleString("en-IN")}
                              </td>
                              <td className="py-3 px-2 text-right font-extrabold">
                                {isRev ? (
                                  <span className="text-rose-600">₹0</span>
                                ) : (
                                  <span className="text-emerald-700">
                                    +₹{ord.commissionAmount.toLocaleString("en-IN")}
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-2 text-right">
                                <span
                                  className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                    STATUS_STYLE[badgeKey] ||
                                    "bg-slate-100 text-slate-700 border-slate-200"
                                  }`}
                                >
                                  {badgeKey}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 4: PAYOUTS & PROFILE SETTINGS */}
          {activeTab === "payouts" && (() => {
            const minWithdraw = stats.minPayoutAmount ?? 200;
            const maxWithdrawLimit = stats.maxPayoutAmount ?? 10000;
            const maxAllowedNow = Math.min(maxWithdrawLimit, stats.availableBalance);
            const numericWithdrawAmount = Math.round(Number(withdrawAmount) || 0);
            const canSubmitWithdraw =
              !requestingPayout &&
              !profile.isSuspended &&
              stats.availableBalance >= minWithdraw &&
              numericWithdrawAmount >= minWithdraw &&
              numericWithdrawAmount <= maxAllowedNow;
            const pendingCount = sortedPayouts.filter((p) => p.status === "PENDING").length;
            const paidCount = sortedPayouts.filter((p) => p.status === "PAID").length;
            const rejectedCount = sortedPayouts.filter((p) => p.status === "REJECTED").length;
            const quickAmounts = [200, 500, 1000, 5000].filter(
              (amt) => amt <= maxAllowedNow && amt >= minWithdraw
            );

            return (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 space-y-5">
                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Request UPI Withdrawal
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Minimum ₹{minWithdraw} aur Maximum ₹{maxWithdrawLimit.toLocaleString("en-IN")} per request. Admin approve karne tak status <strong className="text-amber-700">IN PROCESS</strong> rahega.
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-extrabold border border-emerald-200 shrink-0">
                      Available: ₹{stats.availableBalance.toLocaleString("en-IN")}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5 bg-slate-50 rounded-xl p-3 border border-slate-200/70 text-center">
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400">Earned</p>
                      <p className="text-sm font-black text-slate-900 mt-0.5">
                        ₹{stats.earnedCommission.toLocaleString("en-IN")}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400">In Process</p>
                      <p className="text-sm font-black text-amber-600 mt-0.5">
                        ₹{stats.pendingPayouts.toLocaleString("en-IN")}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase text-slate-400">Paid Out</p>
                      <p className="text-sm font-black text-emerald-700 mt-0.5">
                        ₹{stats.settledPayouts.toLocaleString("en-IN")}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-bold text-slate-700">
                          Withdrawal Amount (₹{minWithdraw} – ₹{maxWithdrawLimit.toLocaleString("en-IN")})
                        </label>
                        {maxAllowedNow >= minWithdraw && (
                          <button
                            type="button"
                            onClick={() => setWithdrawAmount(String(maxAllowedNow))}
                            className="text-[11px] font-bold text-emerald-700 hover:underline"
                          >
                            Max: ₹{maxAllowedNow.toLocaleString("en-IN")}
                          </button>
                        )}
                      </div>

                      <div className="relative">
                        <IndianRupee className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="number"
                          inputMode="numeric"
                          min={minWithdraw}
                          max={maxWithdrawLimit}
                          step={1}
                          onFocus={handleInputFocus}
                          value={withdrawAmount}
                          onChange={(e) => setWithdrawAmount(e.target.value)}
                          placeholder={`Enter amount (${minWithdraw} - ${maxWithdrawLimit})`}
                          className="w-full rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white pl-9 pr-3.5 py-2.5 text-base sm:text-sm font-bold text-slate-900 scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                        />
                      </div>

                      {maxAllowedNow >= minWithdraw && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {quickAmounts.map((amt) => (
                            <button
                              key={amt}
                              type="button"
                              onClick={() => setWithdrawAmount(String(amt))}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                                numericWithdrawAmount === amt
                                  ? "bg-emerald-600 text-white border-emerald-600"
                                  : "bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200"
                              }`}
                            >
                              ₹{amt.toLocaleString("en-IN")}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => setWithdrawAmount(String(maxAllowedNow))}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                              numericWithdrawAmount === maxAllowedNow
                                ? "bg-emerald-600 text-white border-emerald-600"
                                : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                            }`}
                          >
                            Max (₹{maxAllowedNow.toLocaleString("en-IN")})
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <input
                        type="text"
                        enterKeyHint="done"
                        onFocus={handleInputFocus}
                        value={withdrawUpiOverride}
                        onChange={(e) => setWithdrawUpiOverride(e.target.value)}
                        placeholder="Enter UPI ID (e.g. yourname@okaxis / 98xxxx@ybl)"
                        className="flex-1 rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white px-3.5 py-2.5 text-base sm:text-sm scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                      />
                      <button
                        type="button"
                        disabled={!canSubmitWithdraw}
                        onClick={handlePayoutRequest}
                        className="px-5 py-3 sm:py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold transition disabled:opacity-50 shrink-0"
                      >
                        {requestingPayout
                          ? "Submitting..."
                          : numericWithdrawAmount >= minWithdraw
                            ? `Withdraw ₹${numericWithdrawAmount.toLocaleString("en-IN")}`
                            : "Submit Withdrawal"}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h3 className="text-sm font-bold text-slate-900">
                      Withdrawal History ({sortedPayouts.length})
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: "ALL", label: `All (${sortedPayouts.length})` },
                          { id: "PENDING", label: `In Process (${pendingCount})` },
                          { id: "PAID", label: `Approved (${paidCount})` },
                          { id: "REJECTED", label: `Failed (${rejectedCount})` },
                        ] as const
                      ).map((chip) => (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setPayoutHistoryFilter(chip.id)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                            payoutHistoryFilter === chip.id
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {filteredPayouts.length === 0 ? (
                    <div className="text-center py-8 bg-slate-50 rounded-xl text-xs text-slate-500">
                      {sortedPayouts.length === 0
                        ? "Abhi tak koi withdrawal request submit nahi ki gayi hai."
                        : "Is filter mein koi withdrawal entry nahi hai."}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {filteredPayouts.map((p) => (
                        <div
                          key={p.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 text-xs"
                        >
                          <div className="space-y-1">
                            <p className="font-extrabold text-slate-900 text-sm">
                              ₹{p.amount.toLocaleString("en-IN")}{" "}
                              <span className="text-xs font-semibold text-slate-600">
                                → {p.upiId}
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Requested:{" "}
                              {new Date(p.requestedAt).toLocaleString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                              {p.processedAt && (
                                <>
                                  {" • "}
                                  {p.status === "PAID" ? "Approved" : "Updated"}:{" "}
                                  {new Date(p.processedAt).toLocaleString("en-IN", {
                                    day: "2-digit",
                                    month: "short",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                </>
                              )}
                            </p>
                            {p.utr && (
                              <p className="text-[11px] font-mono font-bold text-emerald-700">
                                UTR: {p.utr}
                              </p>
                            )}
                            {p.note && (
                              <p
                                className={`text-[11px] font-semibold ${
                                  p.status === "REJECTED"
                                    ? "text-rose-600"
                                    : "text-slate-600"
                                }`}
                              >
                                {p.status === "REJECTED" ? "Reason: " : "Note: "}
                                {p.note}
                              </p>
                            )}
                          </div>

                          <span
                            className={`inline-flex items-center gap-1 self-start sm:self-center px-3 py-1 rounded-full text-[10.5px] font-extrabold border shrink-0 ${
                              p.status === "PAID"
                                ? "bg-emerald-100 text-emerald-800 border-emerald-200"
                                : p.status === "REJECTED"
                                  ? "bg-rose-100 text-rose-700 border-rose-200"
                                  : "bg-amber-100 text-amber-800 border-amber-200"
                            }`}
                          >
                            {p.status === "PAID" && <CheckCircle2 className="w-3.5 h-3.5" />}
                            {p.status === "PENDING" && <Clock className="w-3.5 h-3.5" />}
                            {p.status === "REJECTED" && <XCircle className="w-3.5 h-3.5" />}
                            {p.status === "PAID"
                              ? "APPROVED • PAID"
                              : p.status === "REJECTED"
                                ? "FAILED / REJECTED"
                                : "IN PROCESS"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="lg:col-span-5">
                <form
                  onSubmit={handleRegisterOrUpdate}
                  className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-5 space-y-3.5"
                >
                  <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                    <Settings className="w-4 h-4 text-amber-600" />
                    <h2 className="text-sm sm:text-base font-bold text-slate-900">
                      Partner Profile &amp; UPI
                    </h2>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Account Email
                    </label>
                    <input
                      type="text"
                      disabled
                      value={profile.email || user.email || ""}
                      className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs text-slate-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Assigned Referral Code (Auto-Generated)
                    </label>
                    <input
                      type="text"
                      disabled
                      value={`?ref=${profile.code}`}
                      className="w-full rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs font-mono font-bold text-slate-700"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Full Name *
                    </label>
                    <div className="relative">
                      <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        required
                        enterKeyHint="next"
                        onFocus={handleInputFocus}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white pl-8 pr-3 py-2.5 sm:py-2 text-base sm:text-sm scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Telegram ID *
                    </label>
                    <div className="relative">
                      <AtSign className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        required
                        enterKeyHint="next"
                        onFocus={handleInputFocus}
                        value={telegramHandle}
                        onChange={(e) => setTelegramHandle(e.target.value)}
                        className="w-full rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white pl-8 pr-3 py-2.5 sm:py-2 text-base sm:text-sm scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Saved Payout UPI ID
                    </label>
                    <input
                      type="text"
                      enterKeyHint="done"
                      onFocus={handleInputFocus}
                      value={payoutUpiId}
                      onChange={(e) => setPayoutUpiId(e.target.value)}
                      placeholder="name@okaxis / 98xxxx@ybl"
                      className="w-full rounded-xl border border-slate-300 bg-slate-50/50 focus:bg-white px-3.5 py-2.5 sm:py-2 text-base sm:text-sm scroll-mt-24 focus:outline-none focus:ring-2 focus:ring-yellow-400/50"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="w-full bg-[#111827] hover:bg-slate-800 text-[#FFDE00] font-bold py-3 sm:py-2.5 rounded-xl text-sm transition disabled:opacity-60"
                  >
                    {savingProfile ? "Saving..." : "Save Profile Changes"}
                  </button>
                </form>
              </div>
            </div>
            );
          })()}
        </div>
      </div>

      {/* Mobile & Tablet Bottom App Navigation Bar */}
      <nav
        aria-label="Partner App Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-lg border-t border-slate-200/90 shadow-[0_-6px_24px_rgba(15,23,42,0.08)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 h-16 max-w-xl mx-auto px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  if (typeof window !== "undefined") {
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }
                }}
                className={`relative flex flex-col items-center justify-center gap-1 rounded-xl mx-0.5 my-1.5 transition active:scale-95 ${
                  active ? "text-[#111827] bg-[#FFDE00]/35" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {active && (
                  <span className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-amber-600" />
                )}
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {typeof item.badge === "number" && item.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#111827] text-[#FFDE00] text-[9px] font-extrabold flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] font-extrabold leading-none">
                  {item.shortLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
