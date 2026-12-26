"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  Hash,
  Home,
  Loader2,
  LocateFixed,
  Lock,
  Mail,
  MapPin,
  Navigation,
  Phone,
  ShieldCheck,
  User,
  X,
} from "lucide-react";
import { fetchSavedAddress, saveSavedAddress } from "@/lib/api";
import { useAuth } from "@/lib/authContext";
import { useCart } from "@/lib/cartContext";
import { trackInitiateCheckout } from "@/lib/metaPixel";
import { CartItem, CustomerAddress } from "@/types";
import {
  BUY_NOW_ITEM_KEY,
  LAST_BUYER_PHONE_KEY,
} from "@/lib/storageKeys";
import {
  readLocalSavedAddress,
  writeLocalSavedAddress,
} from "@/lib/addressCache";
import {
  INDIAN_STATES,
  STATE_DISTRICTS,
  guessStateFromPincode,
} from "@/lib/indiaDistricts";
import BackBar from "@/components/BackBar";

interface PincodeLookupResult {
  district: string;
  state: string;
  areas: string[];
}

const PINCODE_CACHE_PREFIX = "bkart_pin_v1_";

function matchIndianState(rawState?: string): string {
  if (!rawState) return "";
  const clean = rawState.trim().toLowerCase();
  const exact = INDIAN_STATES.find((s) => s.toLowerCase() === clean);
  if (exact) return exact;
  if (clean.includes("delhi")) return "Delhi";
  if (clean.includes("dadra") || clean.includes("daman")) {
    return "Dadra and Nagar Haveli and Daman and Diu";
  }
  const partial = INDIAN_STATES.find(
    (s) => s.toLowerCase().includes(clean) || clean.includes(s.toLowerCase())
  );
  return partial || "";
}

export default function CheckoutPage() {
  const router = useRouter();
  const { user, authLoading, getIdToken, openLoginModal } = useAuth();
  const { items } = useCart();

  const [isBuyNowMode, setIsBuyNowMode] = useState(false);
  const [buyNowItem, setBuyNowItem] = useState<CartItem | null>(null);
  const [buyNowChecked, setBuyNowChecked] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const buyNow = params.get("mode") === "buy-now";
    setIsBuyNowMode(buyNow);

    if (buyNow) {
      try {
        const raw = sessionStorage.getItem(BUY_NOW_ITEM_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as CartItem;
          if (parsed?.product?.id) {
            setBuyNowItem(parsed);
          }
        }
      } catch {
        // ignore parse errors
      }
    }
    setBuyNowChecked(true);
  }, []);

  const activeItems = isBuyNowMode ? (buyNowItem ? [buyNowItem] : []) : items;
  const itemCount = activeItems.reduce((sum, i) => sum + i.quantity, 0);
  const subtotal = activeItems.reduce(
    (sum, i) => sum + i.product.effectivePrice * i.quantity,
    0
  );
  const shippingFee = 0;
  const totalAmount = subtotal + shippingFee;
  const hasTrackedCheckoutRef = useRef(false);

  useEffect(() => {
    if (!buyNowChecked || hasTrackedCheckoutRef.current || activeItems.length === 0) {
      return;
    }
    hasTrackedCheckoutRef.current = true;
    trackInitiateCheckout({
      items: activeItems.map((i) => ({
        id: i.product.id,
        quantity: i.quantity,
      })),
      totalValue: totalAmount,
    });
  }, [buyNowChecked, activeItems, totalAmount]);

  const [address, setAddress] = useState<CustomerAddress>({
    fullName: "",
    phone: "",
    email: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    state: "",
    pincode: "",
  });
  const [locating, setLocating] = useState(false);
  const [locationMsg, setLocationMsg] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [pincodeStatus, setPincodeStatus] = useState<
    "idle" | "loading" | "verified" | "not_found"
  >("idle");
  const [nearbyAreas, setNearbyAreas] = useState<string[]>([]);
  const [districtMenuOpen, setDistrictMenuOpen] = useState(false);

  const hydratedFromRemoteRef = useRef(false);
  const userEditedRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pincodeMemCacheRef = useRef<Record<string, PincodeLookupResult>>({});
  const pincodeAbortRef = useRef<AbortController | null>(null);
  const districtBoxRef = useRef<HTMLDivElement | null>(null);

  const persistPartialToFirebase = useCallback(
    async (nextAddr: CustomerAddress) => {
      writeLocalSavedAddress(nextAddr, user?.uid);

      if (!user) return;
      try {
        const token = await getIdToken();
        if (token) {
          await saveSavedAddress(token, nextAddr);
        }
      } catch {
        // ignore background save failure
      }
    },
    [user, getIdToken]
  );

  // T=0ms instant localStorage hydration before Auth/Firebase settles
  useEffect(() => {
    window.scrollTo(0, 0);
    const local = readLocalSavedAddress();
    if (local) {
      setAddress(local);
      hydratedFromRemoteRef.current = true;
    }
  }, []);

  // Close district menu on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (
        districtBoxRef.current &&
        !districtBoxRef.current.contains(e.target as Node)
      ) {
        setDistrictMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  // Background Firebase sync + per-UID local cache refresh
  useEffect(() => {
    if (!user) return;

    const uidLocal = readLocalSavedAddress(user.uid);
    if (uidLocal && !userEditedRef.current) {
      setAddress((prev) => ({
        ...prev,
        ...uidLocal,
        fullName: uidLocal.fullName || user.displayName || prev.fullName,
        email: uidLocal.email || user.email || prev.email,
      }));
      hydratedFromRemoteRef.current = true;
    }

    let active = true;
    (async () => {
      try {
        const token = await getIdToken();
        if (token) {
          const res = await fetchSavedAddress(token);
          if (active && res.savedAddress) {
            setAddress((prev) => {
              if (userEditedRef.current) {
                return prev;
              }
              const merged: CustomerAddress = {
                fullName:
                  res.savedAddress?.fullName || prev.fullName || user.displayName || "",
                phone: res.savedAddress?.phone || prev.phone || "",
                email:
                  res.savedAddress?.email || prev.email || user.email || "",
                addressLine1:
                  res.savedAddress?.addressLine1 || prev.addressLine1 || "",
                addressLine2:
                  res.savedAddress?.addressLine2 || prev.addressLine2 || "",
                city: res.savedAddress?.city || prev.city || "",
                state: res.savedAddress?.state || prev.state || "",
                pincode: res.savedAddress?.pincode || prev.pincode || "",
              };
              writeLocalSavedAddress(merged, user.uid);
              return merged;
            });
            hydratedFromRemoteRef.current = true;
            return;
          }
        }
      } catch {
        // local cache already rendered above
      }

      if (active) {
        setAddress((prev) => {
          const filled: CustomerAddress = {
            ...prev,
            fullName: prev.fullName || user.displayName || "",
            email: prev.email || user.email || "",
          };
          if (!userEditedRef.current) {
            writeLocalSavedAddress(filled, user.uid);
          }
          return filled;
        });
        hydratedFromRemoteRef.current = true;
      }
    })();

    return () => {
      active = false;
    };
  }, [user, getIdToken]);

  // Debounced auto-save to Firebase whenever user edits
  useEffect(() => {
    if (!user || !hydratedFromRemoteRef.current || !userEditedRef.current) return;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      persistPartialToFirebase(address);
    }, 650);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [address, user, persistPartialToFirebase]);

  const applyPincodeLookupResult = useCallback(
    (result: PincodeLookupResult) => {
      setNearbyAreas(result.areas);
      setPincodeStatus("verified");
      setAddress((prev) => {
        const next: CustomerAddress = {
          ...prev,
          city: result.district || prev.city,
          state: result.state || prev.state,
        };
        writeLocalSavedAddress(next, user?.uid);
        return next;
      });
    },
    [user?.uid]
  );

  const lookupPincodeFast = useCallback(
    async (pin: string) => {
      if (pin.length !== 6) return;

      // 1. Instant 0ms memory / sessionStorage cache check
      const memCached = pincodeMemCacheRef.current[pin];
      if (memCached) {
        applyPincodeLookupResult(memCached);
        return;
      }

      try {
        const rawStored = sessionStorage.getItem(`${PINCODE_CACHE_PREFIX}${pin}`);
        if (rawStored) {
          const parsed = JSON.parse(rawStored) as PincodeLookupResult;
          if (parsed?.district || parsed?.state) {
            pincodeMemCacheRef.current[pin] = parsed;
            applyPincodeLookupResult(parsed);
            return;
          }
        }
      } catch {
        // ignore sessionStorage error
      }

      // 2. Instant offline prefix state guess while Postal API loads
      const guessedState = guessStateFromPincode(pin);
      if (guessedState) {
        setAddress((prev) => {
          if (prev.state) return prev;
          const next = { ...prev, state: guessedState };
          writeLocalSavedAddress(next, user?.uid);
          return next;
        });
      }

      // 3. Fast Postal API fetch with AbortController (3.5s timeout)
      pincodeAbortRef.current?.abort();
      const controller = new AbortController();
      pincodeAbortRef.current = controller;
      const timer = setTimeout(() => controller.abort(), 3500);
      setPincodeStatus("loading");

      try {
        const res = await fetch(`https://api.postalpincode.in/pincode/${pin}`, {
          signal: controller.signal,
        });
        const data = (await res.json()) as Array<{
          Status?: string;
          PostOffice?: Array<{ Name?: string; District?: string; State?: string }>;
        }>;
        const offices = data?.[0]?.PostOffice ?? [];
        const firstOffice = offices[0];
        if (data?.[0]?.Status === "Success" && firstOffice) {
          const uniqueAreas = Array.from(
            new Set(
              offices
                .map((o) => (o.Name || "").trim())
                .filter((name) => name.length > 0)
            )
          ).slice(0, 6);

          const result: PincodeLookupResult = {
            district: (firstOffice.District || "").trim(),
            state: matchIndianState(firstOffice.State) || guessedState,
            areas: uniqueAreas,
          };
          pincodeMemCacheRef.current[pin] = result;
          try {
            sessionStorage.setItem(
              `${PINCODE_CACHE_PREFIX}${pin}`,
              JSON.stringify(result)
            );
          } catch {
            // ignore quota error
          }
          applyPincodeLookupResult(result);
        } else {
          setNearbyAreas([]);
          setPincodeStatus("not_found");
        }
      } catch {
        // On timeout/offline keep guessed state & let instant District picker handle it
        setPincodeStatus("idle");
      } finally {
        clearTimeout(timer);
      }
    },
    [applyPincodeLookupResult, user?.uid]
  );

  // Cleanly abort pending pincode request on unmount
  useEffect(() => {
    return () => {
      pincodeAbortRef.current?.abort();
    };
  }, []);

  const handleField = (key: keyof CustomerAddress, rawValue: string) => {
    setFormError(null);
    userEditedRef.current = true;
    hydratedFromRemoteRef.current = true;
    let value = rawValue;

    if (key === "phone") {
      value = rawValue.replace(/\D/g, "").slice(0, 10);
    } else if (key === "pincode") {
      value = rawValue.replace(/\D/g, "").slice(0, 6);
      if (value.length < 6) {
        setPincodeStatus("idle");
        setNearbyAreas([]);
      }
    } else if (key === "fullName") {
      value = rawValue.slice(0, 60);
    } else if (key === "addressLine1") {
      value = rawValue.slice(0, 120);
    } else if (key === "addressLine2") {
      value = rawValue.slice(0, 80);
    } else if (key === "city") {
      value = rawValue.slice(0, 50);
    } else if (key === "email") {
      value = rawValue.slice(0, 80);
    }

    setAddress((prev) => {
      const next = { ...prev, [key]: value };
      writeLocalSavedAddress(next, user?.uid);
      return next;
    });

    if (key === "pincode" && value.length === 6) {
      void lookupPincodeFast(value);
    }
  };

  const handleStateChange = (newState: string) => {
    setFormError(null);
    userEditedRef.current = true;
    hydratedFromRemoteRef.current = true;

    setAddress((prev) => {
      const nextDistricts = newState ? STATE_DISTRICTS[newState] || [] : [];
      const currentCityMatchesState =
        prev.city &&
        nextDistricts.some(
          (d) => d.toLowerCase() === prev.city.trim().toLowerCase()
        );
      const next: CustomerAddress = {
        ...prev,
        state: newState,
        city: currentCityMatchesState ? prev.city : "",
      };
      writeLocalSavedAddress(next, user?.uid);
      return next;
    });
    if (newState) {
      setDistrictMenuOpen(true);
    }
  };

  const availableDistricts = useMemo(() => {
    if (!address.state) return [];
    return STATE_DISTRICTS[address.state] || [];
  }, [address.state]);

  const filteredDistricts = useMemo(() => {
    const q = address.city.trim().toLowerCase();
    if (!q) return availableDistricts;
    return availableDistricts.filter((d) => d.toLowerCase().includes(q));
  }, [availableDistricts, address.city]);

  const handleUseLiveLocation = () => {
    setLocationMsg(null);
    setFormError(null);

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationMsg("Aapke browser me location support available nahi hai.");
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&addressdetails=1`
          );
          const data = (await res.json()) as {
            display_name?: string;
            address?: {
              house_number?: string;
              road?: string;
              suburb?: string;
              neighbourhood?: string;
              city?: string;
              town?: string;
              village?: string;
              state_district?: string;
              state?: string;
              postcode?: string;
            };
          };

          const a = data.address ?? {};
          const line1Parts = [a.house_number, a.road].filter(Boolean).join(", ");
          const area = a.suburb || a.neighbourhood || "";
          const city =
            a.state_district || a.city || a.town || a.village || "";
          const matchedState = matchIndianState(a.state);
          const pin = (a.postcode ?? "").replace(/\D/g, "").slice(0, 6);

          userEditedRef.current = true;
          hydratedFromRemoteRef.current = true;
          setAddress((prev) => {
            const updated: CustomerAddress = {
              ...prev,
              addressLine1:
                line1Parts ||
                prev.addressLine1 ||
                (data.display_name ? data.display_name.slice(0, 100) : ""),
              addressLine2: area || prev.addressLine2,
              city: city || prev.city,
              state: matchedState || prev.state,
              pincode: pin || prev.pincode,
            };
            void persistPartialToFirebase(updated);
            return updated;
          });

          if (pin.length === 6) {
            void lookupPincodeFast(pin);
          }

          setLocationMsg("Live location se address fill ho gaya!");
        } catch {
          setLocationMsg(
            "Location mil gayi par address lookup fail hua — manually fill kar dein."
          );
        } finally {
          setLocating(false);
        }
      },
      (err) => {
        setLocating(false);
        if (err.code === err.PERMISSION_DENIED) {
          setLocationMsg("Location permission allow karein tab auto-fill hoga.");
        } else {
          setLocationMsg("Current location fetch nahi ho payi.");
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleNextToPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!user) {
      openLoginModal({ reason: "Order ke liye pehle Login karein" });
      return;
    }

    if (address.phone.length !== 10) {
      setFormError("Mobile number exact 10 digits ka hona chahiye.");
      return;
    }
    if (address.pincode.length !== 6) {
      setFormError("Pincode exact 6 digits ka hona chahiye.");
      return;
    }
    if (!address.state) {
      setFormError("Please apna State select karein.");
      return;
    }
    if (!address.city.trim()) {
      setFormError("Please apna District / City select ya enter karein.");
      return;
    }

    setSubmitting(true);
    try {
      if (address.phone.trim()) {
        localStorage.setItem(LAST_BUYER_PHONE_KEY, address.phone.trim());
      }
      writeLocalSavedAddress(address, user.uid);
      void persistPartialToFirebase(address);
    } finally {
      setSubmitting(false);
    }

    window.scrollTo(0, 0);
    router.push(isBuyNowMode ? "/payment?mode=buy-now" : "/payment");
  };

  const backTargetHref =
    isBuyNowMode && buyNowItem
      ? `/product/${buyNowItem.product.slug}`
      : "/cart";

  if (isBuyNowMode && !buyNowChecked) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div className="h-44 animate-pulse rounded-xl bg-white border border-gray-200 p-6" />
      </div>
    );
  }

  if (!authLoading && !user) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 space-y-3">
        <BackBar
          label="Back"
          fallbackHref={backTargetHref}
          rightText={isBuyNowMode ? "Buy Now • Checkout" : "Checkout"}
        />
        <div className="rounded-2xl bg-white p-8 text-center shadow-card border border-gray-200 space-y-4">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-yellow-100 border border-bkart-gold">
            <Lock className="h-7 w-7 text-bkart-ink" />
          </div>
          <h1 className="text-xl font-black text-bkart-ink">
            Login to Continue Checkout
          </h1>
          <p className="text-xs sm:text-sm text-gray-600">
            Ek baar login karke address save karein — har agle order par auto
            fill ho jayega.
          </p>
          <button
            type="button"
            onClick={() => openLoginModal()}
            className="inline-flex items-center gap-2 rounded-xl bg-bkart-yellow hover:bg-bkart-gold px-6 py-3 text-sm font-black text-bkart-ink border border-bkart-ink/20 shadow-sm"
          >
            Login with Google / Email
          </button>
        </div>
      </div>
    );
  }

  if (activeItems.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <div className="rounded-2xl bg-white p-8 shadow-card border border-gray-200">
          <h1 className="text-xl font-bold text-bkart-ink">
            {isBuyNowMode
              ? "No product selected for Buy Now"
              : "Your cart is empty"}
          </h1>
          <Link
            href="/"
            className="mt-4 inline-block rounded-xl bg-bkart-yellow px-5 py-2.5 text-sm font-bold text-bkart-ink"
          >
            Browse Deals
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-3 py-3 sm:px-6 sm:py-4 space-y-3.5">
      <BackBar
        label="Back"
        fallbackHref={backTargetHref}
        rightText={
          isBuyNowMode
            ? "Buy Now • Step 1 of 2 • Address"
            : "Step 1 of 2 • Address"
        }
      />

      {/* Crisp 2-Step Checkout Progress Header */}
      <div className="flex items-center justify-center gap-2 sm:gap-4 rounded-xl bg-white border border-gray-200 px-3 py-2 text-xs font-bold shadow-xs">
        <div className="flex items-center gap-1.5 text-emerald-700">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-[11px] font-black text-white">
            1
          </span>
          <span>Delivery Address</span>
        </div>
        <span className="h-[2px] w-8 sm:w-14 bg-gray-200 rounded-full" />
        <div className="flex items-center gap-1.5 text-gray-400">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-100 border border-gray-300 text-[11px] font-black text-gray-500">
            2
          </span>
          <span>Payment Method</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        <form
          onSubmit={handleNextToPayment}
          className="lg:col-span-8 space-y-4 rounded-2xl bg-white border border-gray-200 p-4 sm:p-6 shadow-card"
        >
          {/* Header + One-Tap GPS Fill */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-gray-100 pb-3.5">
            <div>
              <h1 className="flex items-center gap-2 text-base sm:text-lg font-black text-bkart-ink">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <MapPin className="h-4 w-4" />
                </span>
                Delivery Address
              </h1>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Pincode daalein — District &amp; State automatically fill ho jayenge
              </p>
            </div>

            <button
              type="button"
              disabled={locating}
              onClick={handleUseLiveLocation}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 px-3 py-2 text-xs font-extrabold text-emerald-800 border border-emerald-200 transition-colors"
            >
              <LocateFixed
                className={`h-3.5 w-3.5 ${locating ? "animate-spin" : ""}`}
              />
              <span>{locating ? "Detecting GPS..." : "Use Live Location"}</span>
            </button>
          </div>

          {locationMsg && (
            <div className="rounded-xl bg-blue-50 border border-blue-200 px-3.5 py-2 text-xs font-semibold text-blue-800">
              {locationMsg}
            </div>
          )}

          {formError && (
            <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2 text-xs font-bold text-red-700">
              {formError}
            </div>
          )}

          {/* Section 1: Contact Details */}
          <div className="space-y-3">
            <p className="text-[11px] font-black uppercase tracking-wider text-gray-400">
              1. Contact Info
            </p>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {/* Full Name */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Full Name *
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    required
                    maxLength={60}
                    value={address.fullName}
                    onChange={(e) => handleField("fullName", e.target.value)}
                    placeholder="Enter full name"
                    className="w-full rounded-xl border border-gray-300 bg-slate-50/40 pl-9 pr-3 py-2.5 text-sm font-medium text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  />
                </div>
              </div>

              {/* 10-Digit Mobile Number */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-gray-700">
                    Mobile Number *
                  </label>
                  <span
                    className={`inline-flex items-center gap-0.5 text-[10px] font-bold ${
                      address.phone.length === 10
                        ? "text-emerald-700"
                        : "text-gray-400"
                    }`}
                  >
                    {address.phone.length === 10 && (
                      <CheckCircle2 className="h-3 w-3" />
                    )}
                    {address.phone.length}/10
                  </span>
                </div>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    required
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={address.phone}
                    onChange={(e) => handleField("phone", e.target.value)}
                    placeholder="10-digit mobile number"
                    className="w-full rounded-xl border border-gray-300 bg-slate-50/40 pl-9 pr-3 py-2.5 text-sm font-semibold tabular-nums text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 2: Pincode, State & Searchable District Picker */}
          <div className="space-y-3 pt-1">
            <p className="text-[11px] font-black uppercase tracking-wider text-gray-400">
              2. Pincode, State &amp; District
            </p>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              {/* 6-Digit Pincode */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-gray-700">
                    Pincode *
                  </label>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                      pincodeStatus === "loading"
                        ? "text-amber-700"
                        : address.pincode.length === 6
                          ? "text-emerald-700"
                          : "text-gray-400"
                    }`}
                  >
                    {pincodeStatus === "loading" && (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    )}
                    {pincodeStatus === "verified" && (
                      <CheckCircle2 className="h-3 w-3" />
                    )}
                    {pincodeStatus === "loading"
                      ? "Detecting..."
                      : `${address.pincode.length}/6`}
                  </span>
                </div>
                <div className="relative">
                  <Hash className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={address.pincode}
                    onChange={(e) => handleField("pincode", e.target.value)}
                    placeholder="e.g. 110001"
                    className="w-full rounded-xl border border-gray-300 bg-slate-50/40 pl-9 pr-3 py-2.5 text-sm font-semibold tabular-nums text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  />
                </div>
                {pincodeStatus === "verified" && address.city && (
                  <p className="mt-1 text-[10px] font-bold text-emerald-700 truncate">
                    ✓ {address.city}, {address.state}
                  </p>
                )}
                {pincodeStatus === "not_found" && (
                  <p className="mt-1 text-[10px] font-semibold text-amber-700">
                    State &amp; District neeche se select karein
                  </p>
                )}
              </div>

              {/* State Select Dropdown */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  State *
                </label>
                <div className="relative">
                  <select
                    required
                    value={address.state}
                    onChange={(e) => handleStateChange(e.target.value)}
                    className="w-full appearance-none rounded-xl border border-gray-300 bg-slate-50/40 px-3 pr-8 py-2.5 text-sm font-medium text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  >
                    <option value="">Select State / UT</option>
                    {INDIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                </div>
              </div>

              {/* Fast Searchable District / City Picker */}
              <div ref={districtBoxRef} className="relative">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-gray-700">
                    District / City *
                  </label>
                  {availableDistricts.length > 0 && (
                    <span className="text-[10px] font-semibold text-emerald-700">
                      {availableDistricts.length} Districts
                    </span>
                  )}
                </div>
                <div className="relative">
                  <Building2 className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    required
                    maxLength={50}
                    autoComplete="off"
                    value={address.city}
                    onFocus={() => setDistrictMenuOpen(true)}
                    onChange={(e) => {
                      handleField("city", e.target.value);
                      setDistrictMenuOpen(true);
                    }}
                    placeholder={
                      address.state
                        ? "Search or select District..."
                        : "Select State or type City"
                    }
                    className="w-full rounded-xl border border-gray-300 bg-slate-50/40 pl-9 pr-14 py-2.5 text-sm font-medium text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                    {address.city && (
                      <button
                        type="button"
                        aria-label="Clear district"
                        onClick={() => {
                          handleField("city", "");
                          setDistrictMenuOpen(true);
                        }}
                        className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Toggle district list"
                      onClick={() => setDistrictMenuOpen((o) => !o)}
                      className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                    >
                      <ChevronDown
                        className={`h-4 w-4 transition-transform ${
                          districtMenuOpen ? "rotate-180" : ""
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {districtMenuOpen && (
                  <div className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-gray-200 bg-white py-1 shadow-xl">
                    {!address.state ? (
                      <div className="px-3 py-2.5 text-xs text-gray-500">
                        Pehle State select karein ya apna City naam type karein.
                      </div>
                    ) : filteredDistricts.length > 0 ? (
                      filteredDistricts.map((dist) => {
                        const isSelected =
                          address.city.trim().toLowerCase() ===
                          dist.toLowerCase();
                        return (
                          <button
                            key={dist}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              handleField("city", dist);
                              setDistrictMenuOpen(false);
                            }}
                            className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold transition-colors ${
                              isSelected
                                ? "bg-emerald-50 text-emerald-800"
                                : "text-gray-700 hover:bg-slate-50"
                            }`}
                          >
                            <span>{dist}</span>
                            {isSelected && (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                            )}
                          </button>
                        );
                      })
                    ) : (
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setDistrictMenuOpen(false);
                        }}
                        className="w-full px-3 py-2 text-left text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                      >
                        Use &ldquo;{address.city}&rdquo; as District / City
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Section 3: House, Street & Area */}
          <div className="space-y-3 pt-1">
            <p className="text-[11px] font-black uppercase tracking-wider text-gray-400">
              3. Street &amp; Area Details
            </p>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              {/* Address Line 1 */}
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  House No., Building, Street *
                </label>
                <div className="relative">
                  <Home className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    required
                    maxLength={120}
                    value={address.addressLine1}
                    onChange={(e) => handleField("addressLine1", e.target.value)}
                    placeholder="Flat / House No., Building Name, Street"
                    className="w-full rounded-xl border border-gray-300 bg-slate-50/40 pl-9 pr-3 py-2.5 text-sm font-medium text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  />
                </div>
              </div>

              {/* Address Line 2 + One-Tap Area Suggestions */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Landmark / Area (Optional)
                </label>
                <div className="relative">
                  <Navigation className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    maxLength={80}
                    value={address.addressLine2}
                    onChange={(e) => handleField("addressLine2", e.target.value)}
                    placeholder="Near school, temple, road..."
                    className="w-full rounded-xl border border-gray-300 bg-slate-50/40 pl-9 pr-3 py-2.5 text-sm font-medium text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  />
                </div>
              </div>

              {/* Optional Email */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  Email (Optional)
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                  <input
                    type="email"
                    maxLength={80}
                    value={address.email}
                    onChange={(e) => handleField("email", e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-gray-300 bg-slate-50/40 pl-9 pr-3 py-2.5 text-sm font-medium text-bkart-ink focus:bg-white focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/15 focus:outline-none transition-all"
                  />
                </div>
              </div>
            </div>

            {/* Instant One-Tap Nearby Post Office / Area Pills from Pincode */}
            {nearbyAreas.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] font-bold text-gray-500">
                  Quick Area Pick:
                </span>
                {nearbyAreas.map((areaName) => (
                  <button
                    key={areaName}
                    type="button"
                    onClick={() => handleField("addressLine2", areaName)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold transition-colors ${
                      address.addressLine2.trim().toLowerCase() ===
                      areaName.toLowerCase()
                        ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                        : "border-gray-200 bg-slate-50 text-gray-600 hover:border-emerald-400 hover:text-emerald-700"
                    }`}
                  >
                    + {areaName}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] disabled:opacity-60 px-6 py-3.5 text-sm font-black text-white border border-emerald-700 shadow-sm transition-all"
            >
              <span>
                {submitting ? "Saving Address..." : "NEXT — CHOOSE PAYMENT"}
              </span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>

        <aside className="lg:col-span-4 rounded-2xl bg-white border border-gray-200 p-4 sm:p-5 shadow-card space-y-3">
          <div className="flex items-center justify-between gap-2 border-b border-gray-200 pb-2">
            <h2 className="text-xs font-black uppercase tracking-wide text-gray-600">
              {isBuyNowMode
                ? `Buy Now Item (${itemCount})`
                : `Order Items (${itemCount})`}
            </h2>
            {isBuyNowMode && (
              <span className="rounded bg-bkart-yellow px-2 py-0.5 text-[10px] font-black text-bkart-ink">
                EXPRESS
              </span>
            )}
          </div>

          <div className="space-y-2.5 max-h-56 overflow-y-auto pr-1">
            {activeItems.map(({ product, quantity, selectedSize, selectedColor }) => (
              <div
                key={`${product.id}_${selectedSize || ""}_${selectedColor || ""}`}
                className="flex items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {product.images[0] && (
                    <img
                      src={product.images[0]}
                      alt={product.name}
                      className="h-10 w-10 shrink-0 rounded border border-gray-200 object-cover"
                    />
                  )}
                  <span className="line-clamp-2 text-gray-700">
                    {product.name}{" "}
                    {(selectedSize || selectedColor) && (
                      <span className="text-[10px] text-gray-500">
                        ({[selectedSize, selectedColor].filter(Boolean).join(", ")})
                      </span>
                    )}{" "}
                    <strong className="text-bkart-ink">× {quantity}</strong>
                  </span>
                </div>
                <span className="shrink-0 font-bold text-bkart-ink">
                  ₹{(product.effectivePrice * quantity).toLocaleString("en-IN")}
                </span>
              </div>
            ))}
          </div>

          <div className="border-t border-gray-200 pt-3 space-y-1.5 text-xs sm:text-sm">
            <div className="flex justify-between">
              <span className="text-gray-600">Product Total</span>
              <span className="font-bold">
                ₹{subtotal.toLocaleString("en-IN")}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-600">Delivery</span>
              <strong className="text-emerald-700">
                {shippingFee === 0 ? "FREE" : `₹${shippingFee}`}
              </strong>
            </div>
            <div className="border-t border-dashed border-gray-300 pt-2 flex justify-between font-black text-bkart-ink">
              <span>Standard Total</span>
              <span>₹{totalAmount.toLocaleString("en-IN")}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-gray-500">
            <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
            100% Safe &amp; Trusted B Kart Checkout
          </div>
        </aside>
      </div>
    </div>
  );
}
