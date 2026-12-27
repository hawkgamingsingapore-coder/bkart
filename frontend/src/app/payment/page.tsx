"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Loader2,
  Lock,
  MapPin,
  QrCode,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Truck,
  Volume2,
} from "lucide-react";
import { createRazorpayOrder, fetchSavedAddress, verifyRazorpayPayment } from "@/lib/api";
import { readActiveReferralCode } from "@/lib/referral";
import { useAuth } from "@/lib/authContext";
import { useCart } from "@/lib/cartContext";
import { trackPurchase } from "@/lib/metaPixel";
import {
  CartItem,
  CustomerAddress,
  OrderRecord,
  PaymentMode,
  RazorpayInitResponse,
} from "@/types";
import {
  BUY_NOW_ITEM_KEY,
  LAST_BUYER_PHONE_KEY,
} from "@/lib/storageKeys";
import {
  isAddressComplete,
  readLocalSavedAddress,
  writeLocalSavedAddress,
} from "@/lib/addressCache";
import SaleSticker from "@/components/SaleSticker";
import BackBar from "@/components/BackBar";

const PENDING_PAYMENT_KEY = "bkart_pending_payment";

function clearPendingPaymentStorage(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(PENDING_PAYMENT_KEY);
  } catch {}
}

let sharedAudioCtx: AudioContext | null = null;

function unlockOrderAudio(): void {
  if (typeof window === "undefined") return;
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === "suspended") {
      sharedAudioCtx.resume().catch(() => {});
    }
  } catch {}
}

function playOrderSuccessSound(): void {
  if (typeof window === "undefined") return;
  try {
    unlockOrderAudio();
    const ctx = sharedAudioCtx;
    if (!ctx) return;

    // Pleasant 4-note celebratory chime (C5 -> E5 -> G5 -> C6)
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const now = ctx.currentTime;

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === notes.length - 1 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, start + (idx === 3 ? 0.55 : 0.25));

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.6);
    });
  } catch {}
}

export default function PaymentPage() {
  const router = useRouter();
  const { user, authLoading, getIdToken, openLoginModal } = useAuth();
  const { items, clearCart } = useCart();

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
        // ignore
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
  const checkoutHref = isBuyNowMode ? "/checkout?mode=buy-now" : "/checkout";

  const [address, setAddress] = useState<CustomerAddress | null>(null);
  const [addressChecked, setAddressChecked] = useState(false);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("ONLINE_FULL");
  const [submitting, setSubmitting] = useState(false);
  const [verifyingReturn, setVerifyingReturn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoModal, setDemoModal] = useState<RazorpayInitResponse | null>(null);
  const [cashierModal, setCashierModal] = useState<RazorpayInitResponse | null>(null);
  const [cashierFrameLoaded, setCashierFrameLoaded] = useState(false);
  const [cashierQrUrl, setCashierQrUrl] = useState<string | null>(null);
  const [cashierSecondsLeft, setCashierSecondsLeft] = useState(300);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [upiUtr, setUpiUtr] = useState("");
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [upiSecondsLeft, setUpiSecondsLeft] = useState(600);
  const [confirmedOrder, setConfirmedOrder] = useState<OrderRecord | null>(null);

  useEffect(() => {
    if (!confirmedOrder) return;
    trackPurchase({
      orderId: confirmedOrder.id,
      items: (confirmedOrder.items ?? []).map((i) => ({
        id: i.productId,
        quantity: i.quantity,
      })),
      totalValue: confirmedOrder.totalAmount,
    });
  }, [confirmedOrder]);

  useEffect(() => {
    const local = readLocalSavedAddress(user?.uid);
    if (local && isAddressComplete(local)) {
      setAddress(local);
      setAddressChecked(true);
      return;
    }

    if (authLoading) return;
    if (!user) {
      if (local) setAddress(local);
      setAddressChecked(true);
      return;
    }

    let active = true;
    getIdToken()
      .then((token) => (token ? fetchSavedAddress(token) : null))
      .then((res) => {
        if (!active) return;
        if (res?.savedAddress && isAddressComplete(res.savedAddress)) {
          setAddress(res.savedAddress);
          writeLocalSavedAddress(res.savedAddress, user.uid);
        } else if (local) {
          setAddress(local);
        }
      })
      .catch(() => {
        if (active && local) setAddress(local);
      })
      .finally(() => {
        if (active) setAddressChecked(true);
      });

    return () => {
      active = false;
    };
  }, [user, authLoading, getIdToken]);

  useEffect(() => {
    if (!demoModal) {
      setQrDataUrl(null);
      setUpiUtr("");
      setCopiedUpi(false);
      return;
    }

    setUpiSecondsLeft(600);
    const uri =
      demoModal.upiIntent?.upiUri ||
      `upi://pay?pa=bkart.store@upi&pn=B%20Kart%20Store&am=${demoModal.summary.payableNow.toFixed(
        2
      )}&cu=INR&tn=${encodeURIComponent(demoModal.orderNumber)}`;

    QRCode.toDataURL(uri, {
      width: 240,
      margin: 1,
      color: { dark: "#111827", light: "#FFFFFF" },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(null));

    const timer = setInterval(() => {
      setUpiSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [demoModal]);

  // Verify gateway redirect return (?lpayOrderId=... / ?order_id=... OR saved pending gateway session)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    let returnedOrderId = params.get("lpayOrderId") || params.get("orderId");
    let returnedOrderNumber = params.get("order_id");
    const fromGatewayRedirect = Boolean(returnedOrderId || returnedOrderNumber);

    if (!fromGatewayRedirect) {
      try {
        const raw = sessionStorage.getItem(PENDING_PAYMENT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            orderId?: string;
            orderNumber?: string;
            createdAt?: number;
          };
          if (
            parsed?.createdAt &&
            Date.now() - parsed.createdAt < 25 * 60_000 &&
            (parsed.orderId || parsed.orderNumber)
          ) {
            returnedOrderId = parsed.orderId || null;
            returnedOrderNumber = parsed.orderNumber || null;
          } else {
            clearPendingPaymentStorage();
          }
        }
      } catch {}
    }

    if (!returnedOrderId && !returnedOrderNumber) return;

    setVerifyingReturn(true);
    if (authLoading) return;
    if (!user) {
      setVerifyingReturn(false);
      openLoginModal({ reason: "Please sign in to confirm your payment" });
      return;
    }

    let cancelled = false;
    const redirectStatus = (params.get("status") || "").toUpperCase();
    const maxAttempts =
      fromGatewayRedirect &&
      (redirectStatus === "FAILURE" || redirectStatus === "FAILED" || redirectStatus === "CANCELLED")
        ? 2
        : fromGatewayRedirect
          ? 24
          : 8;

    (async () => {
      try {
        const token = await getIdToken();
        if (!token || cancelled) return;

        const payload = returnedOrderId
          ? { orderId: returnedOrderId }
          : { orderNumber: returnedOrderNumber! };

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (cancelled) return;
          const res = await verifyRazorpayPayment(payload, token);
          if (res.verified) {
            if (!cancelled) {
              clearPendingPaymentStorage();
              setConfirmedOrder(res.order);
              playOrderSuccessSound();
              if (res.order.checkoutSource === "buy_now" || isBuyNowMode) {
                try {
                  sessionStorage.removeItem(BUY_NOW_ITEM_KEY);
                } catch {}
              } else {
                clearCart();
              }
              window.dispatchEvent(new Event("bkart-orders-updated"));
              router.replace("/payment");
            }
            return;
          }
          if (res.failed) {
            if (!cancelled) {
              clearPendingPaymentStorage();
              setError("Payment failed ya cancel ho gayi. Koi paisa nahi kata — dubara try karein.");
              router.replace(isBuyNowMode ? "/payment?mode=buy-now" : "/payment");
            }
            return;
          }
          if (attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 1000));
          }
        }

        if (!cancelled) {
          clearPendingPaymentStorage();
          setError(
            fromGatewayRedirect
              ? "Payment abhi verify nahi hui (Pending). Agar paise kat gaye hain toh My Orders check karein."
              : "Pichhla payment complete nahi hua. Dubara payment kar sakte hain."
          );
          if (fromGatewayRedirect) {
            router.replace(isBuyNowMode ? "/payment?mode=buy-now" : "/payment");
          }
        }
      } catch {
        if (!cancelled) {
          clearPendingPaymentStorage();
          setError("Payment status verify karne mein error aaya. Please My Orders check karein.");
        }
      } finally {
        if (!cancelled) setVerifyingReturn(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, authLoading, isBuyNowMode, getIdToken, clearCart, router, openLoginModal]);

  useEffect(() => {
    if (!cashierModal) {
      setCashierQrUrl(null);
      return;
    }

    setCashierSecondsLeft(300);
    if (cashierModal.qrImageDataUrl) {
      setCashierQrUrl(cashierModal.qrImageDataUrl);
    } else if (cashierModal.upiIntent?.upiUri) {
      QRCode.toDataURL(cashierModal.upiIntent.upiUri, {
        width: 260,
        margin: 1,
        color: { dark: "#111827", light: "#FFFFFF" },
      })
        .then((url) => setCashierQrUrl(url))
        .catch(() => setCashierQrUrl(null));
    }

    const countdownTimer = setInterval(() => {
      setCashierSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    if (!user) {
      return () => clearInterval(countdownTimer);
    }

    let active = true;

    const pollStatus = async () => {
      try {
        const token = await getIdToken();
        if (!token || !active) return;
        const res = await verifyRazorpayPayment(
          { orderId: cashierModal.orderId },
          token
        );
        if (active && res.verified) {
          clearPendingPaymentStorage();
          window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
          setConfirmedOrder(res.order);
          playOrderSuccessSound();
          setCashierModal(null);
          if (res.order.checkoutSource === "buy_now" || isBuyNowMode) {
            try {
              sessionStorage.removeItem(BUY_NOW_ITEM_KEY);
            } catch {}
          } else {
            clearCart();
          }
          window.dispatchEvent(new Event("bkart-orders-updated"));
        } else if (active && res.failed) {
          clearPendingPaymentStorage();
          setCashierModal(null);
          setError("Payment fail ya reject ho gayi. Koi paisa nahi kata — dubara try karein.");
        }
      } catch {
        // keep polling silently while customer pays
      }
    };

    const timer = setInterval(pollStatus, 1500);
    return () => {
      active = false;
      clearInterval(timer);
      clearInterval(countdownTimer);
    };
  }, [cashierModal, user, isBuyNowMode, getIdToken, clearCart]);

  // Pre-warm auth token on mount & reset loading spinner if browser restores page via Back (bfcache)
  useEffect(() => {
    if (user) {
      void getIdToken().catch(() => {});
    }
    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        setSubmitting(false);
        try {
          if (sessionStorage.getItem(PENDING_PAYMENT_KEY)) {
            window.location.reload();
          }
        } catch {}
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, [user, getIdToken]);

  const onlineDiscount = Math.round(subtotal * 0.2);
  const onlinePayNow = Math.max(1, subtotal - onlineDiscount + shippingFee);

  // Flat ₹108 COD booking advance regardless of product price (₹100 + ~6% gateway/domain buffer)
  const COD_FLAT_ADVANCE = 108;
  const codAdvanceNow = Math.max(1, Math.min(subtotal, COD_FLAT_ADVANCE));
  const codProductRemaining = Math.max(0, subtotal - codAdvanceNow);
  const codRemainingOnDelivery = codProductRemaining + shippingFee;

  const activePayNow =
    paymentMode === "ONLINE_FULL" ? onlinePayNow : codAdvanceNow;

  const handleLaunchRazorpay = async () => {
    if (!user) {
      openLoginModal({ reason: "Please sign in to proceed with payment" });
      return;
    }
    if (!address) {
      router.push(checkoutHref);
      return;
    }
    if (activeItems.length === 0) {
      setError(
        isBuyNowMode
          ? "No product selected for Buy Now."
          : "Your cart is empty."
      );
      return;
    }

    setError(null);
    setSubmitting(true);
    unlockOrderAudio();

    try {
      const idToken = await getIdToken();
      if (!idToken) {
        openLoginModal({ reason: "Session expired — please login again" });
        setSubmitting(false);
        return;
      }

      const activeReferral = readActiveReferralCode();
      const init = await createRazorpayOrder(
        {
          items: activeItems.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
            ...(i.selectedSize ? { selectedSize: i.selectedSize } : {}),
            ...(i.selectedColor ? { selectedColor: i.selectedColor } : {}),
          })),
          address,
          paymentMode,
          checkoutSource: isBuyNowMode ? "buy_now" : "cart",
          ...(activeReferral ? { referralCode: activeReferral } : {}),
        },
        idToken
      );

      if (init.cashierUrl && !init.demoMode) {
        try {
          sessionStorage.setItem(
            PENDING_PAYMENT_KEY,
            JSON.stringify({
              orderId: init.orderId,
              orderNumber: init.orderNumber,
              createdAt: Date.now(),
            })
          );
        } catch {}
        window.location.href = init.cashierUrl;
        return;
      }

      if (init.upiIntent?.upiUri && !init.demoMode) {
        try {
          sessionStorage.setItem(
            PENDING_PAYMENT_KEY,
            JSON.stringify({
              orderId: init.orderId,
              orderNumber: init.orderNumber,
              createdAt: Date.now(),
            })
          );
        } catch {}
        setCashierFrameLoaded(false);
        setCashierModal(init);
        setSubmitting(false);
        return;
      }

      setDemoModal(init);
      setSubmitting(false);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to create payment order."
      );
      setSubmitting(false);
    }
  };

  const handleConfirmDemoPayment = async () => {
    if (!demoModal) return;
    const cleanUtr = upiUtr.trim().replace(/[^a-zA-Z0-9]/g, "");
    if (!cleanUtr || cleanUtr.length < 8) {
      setError("12-digit UPI UTR / Transaction Reference ID enter karein (ya Fill Test UTR dabayein).");
      return;
    }

    setSubmitting(true);
    setError(null);
    unlockOrderAudio();
    try {
      const idToken = await getIdToken();
      if (!idToken) {
        openLoginModal({ reason: "Please login to complete payment" });
        setSubmitting(false);
        return;
      }
      const res = await verifyRazorpayPayment(
        {
          orderId: demoModal.orderId,
          utr: cleanUtr,
        },
        idToken
      );
      if (address?.phone) {
        localStorage.setItem(LAST_BUYER_PHONE_KEY, address.phone);
      }
      window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
      setConfirmedOrder(res.order);
      playOrderSuccessSound();
      setDemoModal(null);
      if (res.order.checkoutSource === "buy_now" || isBuyNowMode) {
        try {
          sessionStorage.removeItem(BUY_NOW_ITEM_KEY);
        } catch {}
      } else {
        clearCart();
      }
      window.dispatchEvent(new Event("bkart-orders-updated"));
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Payment confirmation failed."
      );
    } finally {
      setSubmitting(false);
    }
  };

  // ORDER CONFIRMED VIEW (Celebration Animation + Chime Sound)
  if (confirmedOrder) {
    const confettiColors = [
      "bg-bkart-yellow",
      "bg-bkart-green",
      "bg-bkart-amber",
      "bg-red-500",
      "bg-blue-500",
    ];
    return (
      <div className="mx-auto max-w-xl px-3 py-8 sm:px-6 min-h-[calc(100vh-110px)]">
        <div className="relative overflow-hidden rounded-xl bg-white border-2 border-emerald-300 p-6 shadow-card text-center space-y-4 animate-order-pop">
          {/* Confetti Sparkles */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-32 overflow-hidden">
            {Array.from({ length: 14 }).map((_, i) => (
              <span
                key={i}
                style={{
                  left: `${6 + i * 7}%`,
                  animationDelay: `${(i % 5) * 0.14}s`,
                }}
                className={`animate-confetti absolute top-0 h-2.5 w-2 rounded-sm ${
                  confettiColors[i % confettiColors.length]
                }`}
              />
            ))}
          </div>

          <div className="relative mx-auto flex h-28 w-28 items-center justify-center rounded-full bg-emerald-50 ring-4 ring-emerald-200/70">
            <img
              src="/stickers/order-success.svg"
              alt="Order Confirmed"
              className="h-24 w-24 animate-order-pop"
            />
          </div>

          <div>
            <span className="inline-block rounded-full bg-green-100 px-3 py-1 text-[11px] font-black text-bkart-green">
              {confirmedOrder.paymentMode === "ONLINE_FULL"
                ? "PAID • 20% OFF"
                : "COD BOOKED • ADVANCE PAID"}
            </span>
            <h1 className="mt-2 text-2xl font-black text-bkart-ink">
              Order Confirmed!
            </h1>
            <p className="mt-1 text-xs text-gray-500">
              Order ID:{" "}
              <strong className="text-bkart-ink">
                {confirmedOrder.orderNumber}
              </strong>
            </p>
            <button
              type="button"
              onClick={playOrderSuccessSound}
              className="mt-2 inline-flex items-center gap-1 rounded-full bg-gray-100 hover:bg-gray-200 px-2.5 py-1 text-[11px] font-bold text-gray-600 transition-colors"
            >
              <Volume2 className="h-3 w-3 text-bkart-green" />
              Replay Sound
            </button>
          </div>

          <div className="rounded-lg bg-bkart-canvas p-3.5 text-left text-xs space-y-1.5 border border-gray-200">
            <div className="flex justify-between font-bold text-bkart-ink">
              <span>Paid Now</span>
              <span>₹{confirmedOrder.payableNow.toLocaleString("en-IN")}</span>
            </div>
            {confirmedOrder.codRemaining > 0 && (
              <div className="flex justify-between font-bold text-amber-700">
                <span>Pay on Delivery</span>
                <span>
                  ₹{confirmedOrder.codRemaining.toLocaleString("en-IN")}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/orders"
              className="inline-flex items-center justify-center rounded-md bg-bkart-ink hover:bg-gray-800 px-6 py-3 text-sm font-black text-bkart-yellow shadow-sm"
            >
              Track Live Order
            </Link>
            <Link
              href="/"
              className="inline-flex items-center justify-center rounded-md bg-bkart-yellow hover:bg-bkart-gold px-6 py-3 text-sm font-black text-bkart-ink border border-bkart-ink/20"
            >
              Continue Shopping
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (verifyingReturn) {
    return (
      <div className="mx-auto max-w-md px-4 py-16">
        <div className="rounded-2xl bg-white border border-gray-200 p-8 text-center shadow-card space-y-3">
          <Loader2 className="mx-auto h-10 w-10 animate-spin text-bkart-green" />
          <h1 className="text-lg font-black text-bkart-ink">
            Confirming Your Payment...
          </h1>
          <p className="text-xs text-gray-500">
            Please wait a moment while we automatically verify your transaction.
          </p>
        </div>
      </div>
    );
  }

  if ((isBuyNowMode && !buyNowChecked) || !addressChecked) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <div className="h-44 animate-pulse rounded-lg bg-white border border-gray-200 p-6" />
      </div>
    );
  }

  if (activeItems.length === 0 || !address) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10 space-y-3">
        <BackBar label="Back" fallbackHref={checkoutHref} />
        <div className="rounded-lg bg-white p-8 text-center shadow-card border border-gray-200 space-y-3">
          <h1 className="text-lg font-bold text-bkart-ink">
            {activeItems.length === 0
              ? isBuyNowMode
                ? "No product selected for Buy Now"
                : "Your cart is empty"
              : "Please enter delivery address first"}
          </h1>
          <Link
            href={activeItems.length === 0 ? "/" : checkoutHref}
            className="inline-block rounded-md bg-bkart-yellow px-5 py-2.5 text-sm font-black text-bkart-ink"
          >
            {activeItems.length === 0 ? "Shop Now" : "Add Address"}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-3 py-3 sm:px-6 sm:py-5 space-y-3">
      <BackBar
        label="Back to Address"
        fallbackHref={checkoutHref}
        rightText={
          isBuyNowMode
            ? "Buy Now • Step 2 of 2 • Payment"
            : "Step 2 of 2 • Payment"
        }
      />

      {/* Slim 1-Line Delivering To Strip */}
      <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3.5 py-2 border border-gray-200 shadow-card text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="h-3.5 w-3.5 text-bkart-green shrink-0" />
          <span className="truncate text-gray-700">
            <strong className="text-bkart-ink">{address.fullName}</strong> •{" "}
            {address.city} {address.pincode}
          </span>
        </div>
        <Link
          href={checkoutHref}
          className="shrink-0 font-bold text-bkart-ink underline"
        >
          Change
        </Link>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-700">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* Left: Clean Visual Payment Selector */}
        <div className="lg:col-span-8 rounded-lg bg-white border border-gray-200 p-4 sm:p-5 shadow-card space-y-3.5">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2.5">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-bkart-green" />
              <h1 className="text-base sm:text-lg font-black text-bkart-ink">
                Select Payment
              </h1>
            </div>
            <SaleSticker
              variant="hot-deal"
              className="h-6 w-auto object-contain"
            />
          </div>

          {/* OPTION 1: ONLINE PAY (ONLY Compressed PhonePe & GPay App Icons, 20% OFF) */}
          <button
            type="button"
            onClick={() => setPaymentMode("ONLINE_FULL")}
            className={`w-full text-left rounded-lg p-3.5 sm:p-4 transition-all border-2 ${
              paymentMode === "ONLINE_FULL"
                ? "border-bkart-ink bg-yellow-50/70 shadow-sm"
                : "border-gray-200 bg-white hover:border-bkart-gold"
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div
                  className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                    paymentMode === "ONLINE_FULL"
                      ? "border-bkart-ink bg-bkart-yellow"
                      : "border-gray-400"
                  }`}
                >
                  {paymentMode === "ONLINE_FULL" && (
                    <div className="h-2.5 w-2.5 rounded-full bg-bkart-ink" />
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm sm:text-base font-black text-bkart-ink">
                      Online Pay
                    </span>
                    <span className="inline-flex items-center gap-1 rounded bg-bkart-green px-2 py-0.5 text-[10px] font-black text-white">
                      <Sparkles className="h-3 w-3" /> 20% OFF
                    </span>
                  </div>

                  {/* Only Compressed PhonePe & Google Pay Icons */}
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2 py-1 shadow-sm">
                      <img
                        src="/icons/phonepe.png"
                        alt="PhonePe"
                        className="h-6 w-6 object-contain"
                      />
                      <span className="text-[11px] font-bold text-gray-800">
                        PhonePe
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 rounded-md border border-gray-200 bg-white px-2 py-1 shadow-sm">
                      <img
                        src="/icons/gpay.png"
                        alt="Google Pay"
                        className="h-6 w-6 object-contain"
                      />
                      <span className="text-[11px] font-bold text-gray-800">
                        Google Pay
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="text-right shrink-0">
                <p className="text-[11px] text-gray-400 line-through">
                  ₹{(subtotal + shippingFee).toLocaleString("en-IN")}
                </p>
                <p className="text-lg sm:text-xl font-black text-bkart-ink">
                  ₹{onlinePayNow.toLocaleString("en-IN")}
                </p>
              </div>
            </div>
          </button>

          {/* OPTION 2: CASH ON DELIVERY (Compact Card — Full Trust Note Below CTA Button) */}
          <button
            type="button"
            onClick={() => setPaymentMode("COD_PARTIAL")}
            className={`w-full text-left rounded-lg p-3.5 sm:p-4 transition-all border-2 ${
              paymentMode === "COD_PARTIAL"
                ? "border-bkart-ink bg-yellow-50/70 shadow-sm"
                : "border-gray-200 bg-white hover:border-bkart-gold"
            }`}
          >
            <div className="flex items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                <div
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
                    paymentMode === "COD_PARTIAL"
                      ? "border-bkart-ink bg-bkart-yellow"
                      : "border-gray-400"
                  }`}
                >
                  {paymentMode === "COD_PARTIAL" && (
                    <div className="h-2.5 w-2.5 rounded-full bg-bkart-ink" />
                  )}
                </div>

                <img
                  src="/stickers/fast-delivery.svg"
                  alt="COD"
                  className="h-7 w-auto object-contain shrink-0"
                />

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm sm:text-base font-black text-bkart-ink">
                      Cash on Delivery
                    </span>
                    <span className="inline-flex items-center rounded bg-amber-100 border border-amber-300 px-1.5 py-0.5 text-[9.5px] sm:text-[10px] font-black text-amber-900">
                      PARTIAL COD
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] sm:text-xs font-semibold text-gray-500">
                    {`₹${codAdvanceNow.toLocaleString("en-IN")} booking advance • Pay ₹${codRemainingOnDelivery.toLocaleString("en-IN")} on delivery`}
                  </p>
                </div>
              </div>

              <div className="text-right shrink-0 pl-1">
                <p className="text-[9.5px] sm:text-[10px] font-extrabold uppercase tracking-wide text-gray-500">
                  Booking Pay
                </p>
                <p className="text-lg sm:text-xl font-black text-bkart-ink">
                  ₹{codAdvanceNow.toLocaleString("en-IN")}
                </p>
              </div>
            </div>
          </button>

          {/* Primary Action Button */}
          <button
            type="button"
            disabled={submitting}
            onClick={handleLaunchRazorpay}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-bkart-yellow hover:bg-bkart-gold active:scale-[0.99] disabled:opacity-80 disabled:cursor-wait px-4 sm:px-5 py-3.5 text-sm sm:text-base font-black text-bkart-ink border border-bkart-ink/20 shadow-sm transition-all"
          >
            {submitting ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin shrink-0" />
                <span>Opening Payment Page...</span>
              </>
            ) : (
              <>
                <CreditCard className="h-5 w-5 shrink-0" />
                <span>
                  {paymentMode === "COD_PARTIAL"
                    ? `CONFIRM COD ORDER • PAY ₹${activePayNow.toLocaleString("en-IN")}`
                    : onlineDiscount > 0
                      ? `PAY ₹${activePayNow.toLocaleString("en-IN")} NOW (SAVE ₹${onlineDiscount.toLocaleString("en-IN")})`
                      : `PAY ₹${activePayNow.toLocaleString("en-IN")} NOW`}
                </span>
              </>
            )}
          </button>

          {paymentMode === "COD_PARTIAL" && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/75 px-3.5 py-3 text-center space-y-1.5">
              <p className="text-[13px] sm:text-sm font-bold text-gray-800 leading-relaxed">
                <span className="font-black text-red-600">Fake Orders</span> रोकने के लिए सिर्फ{" "}
                <span className="font-black text-bkart-ink">
                  ₹{codAdvanceNow.toLocaleString("en-IN")}
                </span>{" "}
                advance लिया जाता है • बाकी{" "}
                <span className="font-black text-bkart-ink">
                  ₹{codRemainingOnDelivery.toLocaleString("en-IN")}
                </span>{" "}
                delivery के समय दें।
              </p>
              <p className="text-xs sm:text-[13px] font-extrabold text-bkart-green">
                ✓ कोई extra charge नहीं • Cancel करने पर 100% refund।
              </p>
            </div>
          )}

          {/* Courier Partner Badges + Secure UPI Seal */}
          <div className="rounded-lg border border-gray-200 bg-gray-50/90 p-3 sm:p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-extrabold text-bkart-ink">
                <Truck className="h-3.5 w-3.5 text-bkart-green shrink-0" />
                <span>Trusted Delivery Partners • Dispatch in 24 hrs</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded border border-gray-300 bg-white px-2 py-0.5 text-[10px] font-black tracking-wide text-slate-800">
                  DELHIVERY
                </span>
                <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-black tracking-wide text-blue-800">
                  BLUEDART
                </span>
                <span className="rounded border border-orange-200 bg-orange-50 px-2 py-0.5 text-[10px] font-black tracking-wide text-orange-800">
                  XPRESSBEES
                </span>
              </div>
            </div>

            <div className="border-t border-gray-200/80 pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 font-bold text-emerald-800">
                <Lock className="h-3.5 w-3.5 text-bkart-green shrink-0" />
                <span>100% Encrypted UPI • Verified Gateway</span>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100/80 border border-emerald-200 px-2 py-0.5 text-[10px] font-extrabold text-emerald-900">
                <ShieldCheck className="h-3 w-3" />
                Instant Order ID &amp; Tracking
              </span>
            </div>
          </div>
        </div>

        {/* Right: Clean Compact Summary */}
        <aside className="lg:col-span-4 rounded-lg bg-white border border-gray-200 p-4 shadow-card space-y-2.5">
          <div className="flex items-center justify-between border-b border-gray-100 pb-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-black uppercase text-gray-500">
                {isBuyNowMode
                  ? `Buy Now (${itemCount})`
                  : `Summary (${itemCount})`}
              </span>
              {isBuyNowMode && (
                <span className="rounded bg-bkart-yellow px-1.5 py-0.5 text-[9px] font-black text-bkart-ink">
                  DIRECT
                </span>
              )}
            </div>
            <SaleSticker className="h-5 w-auto object-contain" />
          </div>

          {/* Selected Item(s) Preview */}
          <div className="space-y-2 max-h-40 overflow-y-auto pr-1 border-b border-gray-100 pb-2">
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
                      className="h-9 w-9 shrink-0 rounded border border-gray-200 object-cover"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-bold text-bkart-ink">
                      {product.name}
                    </p>
                    <p className="text-[10px] text-gray-500 truncate">
                      {[
                        selectedColor,
                        selectedSize,
                        `Qty: ${quantity}`,
                      ]
                        .filter(Boolean)
                        .join(" • ")}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 font-bold text-bkart-ink">
                  ₹{(product.effectivePrice * quantity).toLocaleString("en-IN")}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-1.5 text-xs sm:text-sm">
            <div className="flex justify-between">
              <span className="text-gray-600">Product Price</span>
              <span className="font-semibold">
                ₹{subtotal.toLocaleString("en-IN")}
              </span>
            </div>

            <div className="flex justify-between">
              <span className="text-gray-600">Delivery Charge</span>
              <strong className="text-bkart-green">FREE</strong>
            </div>

            {paymentMode === "ONLINE_FULL" ? (
              <div className="flex justify-between font-bold text-bkart-green">
                <span>Online Discount (20% Off)</span>
                <span>− ₹{onlineDiscount.toLocaleString("en-IN")}</span>
              </div>
            ) : (
              <>
                <div className="flex justify-between font-semibold text-bkart-green">
                  <span>COD Advance (Price mein Adjust)</span>
                  <span>− ₹{codAdvanceNow.toLocaleString("en-IN")}</span>
                </div>
                <div className="flex justify-between font-semibold text-gray-700">
                  <span>Delivery par Dena Hai (COD)</span>
                  <span>
                    ₹{codRemainingOnDelivery.toLocaleString("en-IN")}
                  </span>
                </div>
              </>
            )}

            <div className="border-t border-dashed border-gray-300 pt-2 flex justify-between text-base font-black text-bkart-ink">
              <span>Pay Now</span>
              <span>₹{activePayNow.toLocaleString("en-IN")}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 pt-1 text-[11px] text-gray-500">
            <ShieldCheck className="h-4 w-4 text-bkart-green shrink-0" />
            <span>
              {paymentMode === "COD_PARTIAL"
                ? "100% Secure UPI • No Extra Fee • Cancel par 100% Refund"
                : "100% Secure UPI Checkout"}
            </span>
          </div>
        </aside>
      </div>

      {/* Interactive UPI QR + UTR Test Checkout Modal */}
      {demoModal && (() => {
        const upiId = demoModal.upiIntent?.upiId || "bkart.store@upi";
        const upiUri =
          demoModal.upiIntent?.upiUri ||
          `upi://pay?pa=${encodeURIComponent(upiId)}&pn=B%20Kart%20Store&am=${demoModal.summary.payableNow.toFixed(
            2
          )}&cu=INR&tn=${encodeURIComponent(demoModal.orderNumber)}`;
        const mins = String(Math.floor(upiSecondsLeft / 60)).padStart(2, "0");
        const secs = String(upiSecondsLeft % 60).padStart(2, "0");

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4 overflow-y-auto">
            <div className="my-auto w-full max-w-md rounded-xl bg-white border-2 border-bkart-ink shadow-2xl overflow-hidden">
              <div className="bg-[#FFDE00] px-4 py-3 border-b border-bkart-gold flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <QrCode className="h-5 w-5 text-bkart-ink shrink-0" />
                  <div className="min-w-0">
                    <p className="text-[10px] font-extrabold uppercase tracking-wide text-bkart-ink/80">
                      UPI QR Checkout (Local Test Preview)
                    </p>
                    <p className="text-sm font-black text-bkart-ink truncate">
                      B Kart • {demoModal.orderNumber}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="block text-lg font-black text-bkart-ink leading-tight">
                    ₹{demoModal.summary.payableNow.toLocaleString("en-IN")}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-bkart-ink/80">
                    <Clock className="h-3 w-3" /> {mins}:{secs}
                  </span>
                </div>
              </div>

              <div className="p-4 space-y-3.5 max-h-[82vh] overflow-y-auto">
                {error && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">
                    {error}
                  </div>
                )}

                {/* QR Display */}
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 flex flex-col items-center text-center">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="UPI Payment QR Code"
                      className="h-44 w-44 rounded-md border border-gray-200 bg-white p-1.5 shadow-sm"
                    />
                  ) : (
                    <div className="h-44 w-44 rounded-md border border-gray-200 bg-white flex items-center justify-center text-xs text-gray-400">
                      Generating QR...
                    </div>
                  )}

                  <div className="mt-2.5 flex items-center gap-1.5 rounded-full bg-white border border-gray-200 px-3 py-1 text-[11px] font-bold text-bkart-ink">
                    <span>UPI ID: {upiId}</span>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(upiId).catch(() => {});
                        setCopiedUpi(true);
                        setTimeout(() => setCopiedUpi(false), 2000);
                      }}
                      className="inline-flex items-center gap-0.5 text-bkart-blue font-extrabold hover:underline"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedUpi ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11px] text-gray-500">
                    PhonePe, Google Pay, ya Paytm se scan karke ₹
                    {demoModal.summary.payableNow.toLocaleString("en-IN")} pay karein
                  </p>
                </div>

                {/* Mobile Quick UPI App Deep Links */}
                <div className="grid grid-cols-3 gap-2">
                  <a
                    href={upiUri.replace("upi://pay", "phonepe://pay")}
                    className="flex items-center justify-center gap-1 rounded-lg border border-gray-200 bg-white hover:bg-purple-50 py-2 px-2 text-[11px] font-bold text-bkart-ink shadow-sm"
                  >
                    <img src="/icons/phonepe.png" alt="" className="h-4 w-4 object-contain" />
                    PhonePe
                  </a>
                  <a
                    href={upiUri.replace("upi://pay", "tez://upi/pay")}
                    className="flex items-center justify-center gap-1 rounded-lg border border-gray-200 bg-white hover:bg-blue-50 py-2 px-2 text-[11px] font-bold text-bkart-ink shadow-sm"
                  >
                    <img src="/icons/gpay.png" alt="" className="h-4 w-4 object-contain" />
                    GPay
                  </a>
                  <a
                    href={upiUri}
                    className="flex items-center justify-center gap-1 rounded-lg border border-gray-200 bg-white hover:bg-yellow-50 py-2 px-2 text-[11px] font-bold text-bkart-ink shadow-sm"
                  >
                    <Smartphone className="h-3.5 w-3.5 text-bkart-amber" />
                    Any UPI
                  </a>
                </div>

                {/* Step 2: 12-Digit UTR Input */}
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="upi-utr-input"
                      className="text-[11px] font-black uppercase text-bkart-ink"
                    >
                      Enter 12-Digit UTR / Reference No.
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setUpiUtr(String(Math.floor(400000000000 + Math.random() * 599999999999)));
                      }}
                      className="rounded bg-bkart-ink px-2 py-0.5 text-[10px] font-bold text-bkart-yellow hover:bg-gray-800"
                    >
                      Fill Test UTR
                    </button>
                  </div>
                  <input
                    id="upi-utr-input"
                    type="text"
                    value={upiUtr}
                    onChange={(e) => setUpiUtr(e.target.value)}
                    placeholder="e.g. 432918274612"
                    maxLength={24}
                    className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-xs font-bold tracking-wider text-bkart-ink focus:border-bkart-ink focus:outline-none"
                  />
                  {demoModal.summary.codRemaining > 0 && (
                    <p className="text-[11px] font-semibold text-amber-800">
                      COD Balance: ₹
                      {demoModal.summary.codRemaining.toLocaleString("en-IN")}{" "}
                      delivery par pay karna hoga.
                    </p>
                  )}
                </div>

                <div className="flex gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setDemoModal(null);
                    }}
                    className="flex-1 rounded-md border border-gray-300 px-3 py-2.5 text-xs font-bold text-gray-700 hover:bg-gray-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitting || upiSecondsLeft === 0}
                    onClick={handleConfirmDemoPayment}
                    className="flex-[1.5] inline-flex items-center justify-center gap-1.5 rounded-md bg-bkart-green hover:bg-green-700 disabled:opacity-55 px-3 py-2.5 text-xs font-black text-white shadow-sm"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {submitting ? "Verifying..." : "Verify & Confirm Order"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full-Screen Professional UPI Checkout */}
      {cashierModal && (() => {
        const upiUri = cashierModal.upiIntent?.upiUri || null;
        const hasNativeQr = Boolean(upiUri && (cashierQrUrl || cashierModal.qrImageDataUrl));
        const mins = String(Math.floor(cashierSecondsLeft / 60)).padStart(2, "0");
        const secs = String(cashierSecondsLeft % 60).padStart(2, "0");
        const phonePeHref = upiUri ? upiUri.replace(/^upi:\/\/pay/i, "phonepe://pay") : "#";
        const gpayHref = upiUri ? upiUri.replace(/^upi:\/\/pay/i, "tez://upi/pay") : "#";
        const paytmHref = upiUri ? upiUri.replace(/^upi:\/\/pay/i, "paytmmp://pay") : "#";

        return (
          <div className="fixed inset-0 z-50 flex flex-col bg-[#f3f4f6] overflow-y-auto">
            {/* Sleek Fintech Header */}
            <header className="sticky top-0 z-20 bg-bkart-ink text-white border-b-2 border-[#FFDE00] px-3 py-3 sm:px-6 shadow-md shrink-0">
              <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      clearPendingPaymentStorage();
                      setError(null);
                      setCashierModal(null);
                    }}
                    aria-label="Back to payment options"
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 text-xs font-bold text-white transition-colors"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Back</span>
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-[#FFDE00] px-1.5 py-0.5 text-[10px] font-black text-bkart-ink">
                        B Kart
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-300">
                        <Lock className="h-3 w-3 text-[#FFDE00]" />
                        Secure Checkout
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-gray-400 truncate">
                      Order #{cashierModal.orderNumber}
                    </p>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-bold tabular-nums text-[#FFDE00]">
                    <Clock className="h-3 w-3" /> {mins}:{secs}
                  </span>
                </div>
              </div>
            </header>

            <div className="flex-1 flex flex-col mx-auto w-full max-w-lg px-3 py-4 sm:px-4 justify-between gap-4">
              {/* Main Checkout Card */}
              <div className="rounded-2xl bg-white border border-gray-200 shadow-xl overflow-hidden flex flex-col">
                {/* Amount Hero Band */}
                <div className="bg-gradient-to-r from-[#FFFCE6] via-[#FFFDF5] to-white border-b border-gray-100 px-5 py-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                      Amount Payable
                    </p>
                    <p className="text-2xl sm:text-3xl font-black text-bkart-ink tabular-nums mt-0.5">
                      ₹{cashierModal.summary.payableNow.toLocaleString("en-IN")}
                      <span className="text-sm font-bold text-gray-400">.00</span>
                    </p>
                    {cashierModal.summary.codRemaining > 0 && (
                      <p className="text-[11px] font-semibold text-amber-700 mt-0.5">
                        Balance ₹{cashierModal.summary.codRemaining.toLocaleString("en-IN")} due on delivery
                      </p>
                    )}
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-[10px] font-extrabold text-bkart-green shrink-0">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    256-Bit SSL
                  </div>
                </div>

                {hasNativeQr ? (
                  /* Native B Kart UPI QR + 1-Tap App Launcher UI */
                  <div className="p-5 space-y-5">
                    {/* Framed QR Section */}
                    <div className="flex flex-col items-center text-center">
                      <div className="relative rounded-2xl border-2 border-gray-200 bg-white p-3.5 shadow-sm">
                        <span className="absolute -top-1 -left-1 h-4 w-4 border-t-4 border-l-4 border-[#FFDE00] rounded-tl-md" />
                        <span className="absolute -top-1 -right-1 h-4 w-4 border-t-4 border-r-4 border-[#FFDE00] rounded-tr-md" />
                        <span className="absolute -bottom-1 -left-1 h-4 w-4 border-b-4 border-l-4 border-[#FFDE00] rounded-bl-md" />
                        <span className="absolute -bottom-1 -right-1 h-4 w-4 border-b-4 border-r-4 border-[#FFDE00] rounded-br-md" />
                        <img
                          src={cashierQrUrl || cashierModal.qrImageDataUrl || ""}
                          alt="Scan UPI QR Code to Pay"
                          className="h-48 w-48 sm:h-52 sm:w-52 object-contain"
                        />
                      </div>
                      <p className="mt-3 text-xs font-bold text-bkart-ink">
                        Scan QR code with any UPI app
                      </p>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        Supports PhonePe, Google Pay, Paytm, BHIM &amp; all bank UPI apps
                      </p>
                    </div>

                    {/* Sleek Divider */}
                    <div className="relative flex items-center justify-center">
                      <div className="absolute inset-x-0 border-t border-gray-200" />
                      <span className="relative bg-white px-3 text-[10px] font-extrabold uppercase tracking-widest text-gray-400">
                        Or Pay Directly via App
                      </span>
                    </div>

                    {/* Vertical Crisp App Launcher Cards */}
                    <div className="space-y-2.5">
                      <a
                        href={phonePeHref}
                        className="group flex items-center justify-between rounded-xl border border-gray-200 hover:border-purple-400 bg-white hover:bg-purple-50/40 px-4 py-3 shadow-sm transition-all active:scale-[0.99]"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-purple-50 border border-purple-100">
                            <img src="/icons/phonepe.png" alt="PhonePe" className="h-6 w-6 object-contain" />
                          </div>
                          <div>
                            <p className="text-xs sm:text-sm font-black text-bkart-ink">
                              PhonePe UPI
                            </p>
                            <p className="text-[11px] text-gray-500">
                              Instant checkout in PhonePe app
                            </p>
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-gray-400 group-hover:text-bkart-ink group-hover:translate-x-0.5 transition-transform" />
                      </a>

                      <a
                        href={gpayHref}
                        className="group flex items-center justify-between rounded-xl border border-gray-200 hover:border-blue-400 bg-white hover:bg-blue-50/40 px-4 py-3 shadow-sm transition-all active:scale-[0.99]"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 border border-blue-100">
                            <img src="/icons/gpay.png" alt="Google Pay" className="h-6 w-6 object-contain" />
                          </div>
                          <div>
                            <p className="text-xs sm:text-sm font-black text-bkart-ink">
                              Google Pay
                            </p>
                            <p className="text-[11px] text-gray-500">
                              Fast one-tap GPay payment
                            </p>
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-gray-400 group-hover:text-bkart-ink group-hover:translate-x-0.5 transition-transform" />
                      </a>

                      <a
                        href={paytmHref || upiUri || "#"}
                        className="group flex items-center justify-between rounded-xl border border-gray-200 hover:border-bkart-ink bg-white hover:bg-gray-50 px-4 py-3 shadow-sm transition-all active:scale-[0.99]"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 border border-amber-100">
                            <Smartphone className="h-5 w-5 text-bkart-amber" />
                          </div>
                          <div>
                            <p className="text-xs sm:text-sm font-black text-bkart-ink">
                              Paytm, BHIM &amp; Other UPI Apps
                            </p>
                            <p className="text-[11px] text-gray-500">
                              Open default UPI payment app
                            </p>
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-gray-400 group-hover:text-bkart-ink group-hover:translate-x-0.5 transition-transform" />
                      </a>

                      {cashierModal.cashierUrl && (
                        <div className="pt-1 text-center">
                          <a
                            href={cashierModal.cashierUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-gray-500 hover:text-bkart-ink underline underline-offset-2"
                          >
                            UPI app open na ho toh Gateway Cashier Page kholein ↗
                          </a>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Full-Screen Uncropped Gateway View */
                  <div className="relative min-h-[600px] sm:min-h-[640px] bg-white">
                    {!cashierFrameLoaded && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-white text-xs font-bold text-gray-500">
                        <Loader2 className="h-7 w-7 animate-spin text-bkart-amber" />
                        <span>Initializing Secure UPI Payment...</span>
                      </div>
                    )}
                    <iframe
                      src={cashierModal.cashierUrl || ""}
                      title={`UPI Checkout ${cashierModal.orderNumber}`}
                      allow="payment *; clipboard-write"
                      onLoad={() => setCashierFrameLoaded(true)}
                      className="h-[610px] sm:h-[650px] w-full border-0 bg-white"
                    />
                  </div>
                )}

                {/* Professional Automatic Verification Status Footer */}
                <div className="bg-emerald-50/80 border-t border-emerald-100 px-5 py-3.5 flex items-start gap-3">
                  <span className="relative mt-1 flex h-2.5 w-2.5 shrink-0">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-bkart-green" />
                  </span>
                  <div>
                    <p className="text-xs font-extrabold text-bkart-ink">
                      Awaiting Payment Confirmation
                    </p>
                    <p className="text-[11px] text-gray-600 leading-snug mt-0.5">
                      Once completed in your UPI app, your order will be verified automatically. Please keep this page open.
                    </p>
                  </div>
                </div>
              </div>

              {/* Trust & Security Strip matching Store Footer */}
              <div className="rounded-xl bg-white border border-gray-200 p-3.5 shadow-sm grid grid-cols-3 gap-2 text-center">
                <div className="flex flex-col items-center gap-1">
                  <Truck className="h-4 w-4 text-bkart-amber" />
                  <span className="text-[11px] font-black text-bkart-ink">Fast Dispatch</span>
                  <span className="text-[10px] text-gray-500 hidden sm:inline">Quick processing</span>
                </div>
                <div className="flex flex-col items-center gap-1 border-x border-gray-100">
                  <ShieldCheck className="h-4 w-4 text-bkart-green" />
                  <span className="text-[11px] font-black text-bkart-ink">Trusted &amp; Safe</span>
                  <span className="text-[10px] text-gray-500 hidden sm:inline">256-bit encrypted</span>
                </div>
                <div className="flex flex-col items-center gap-1">
                  <CheckCircle2 className="h-4 w-4 text-bkart-blue" />
                  <span className="text-[11px] font-black text-bkart-ink">Instant Verify</span>
                  <span className="text-[10px] text-gray-500 hidden sm:inline">Auto confirmation</span>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
