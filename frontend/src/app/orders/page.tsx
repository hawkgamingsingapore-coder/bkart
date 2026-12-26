"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Ban,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  RotateCcw,
  ShieldCheck,
  Truck,
  XCircle,
} from "lucide-react";
import {
  applyOrderRefund,
  cancelMyOrder,
  fetchMyOrders,
  peekCachedMyOrders,
} from "@/lib/api";
import { useAuth } from "@/lib/authContext";
import { DeliveryStatus, OrderRecord } from "@/types";
import BackBar from "@/components/BackBar";

const TRACK_STEPS: Array<{ key: DeliveryStatus; label: string }> = [
  { key: "PROCESSING", label: "Ordered" },
  { key: "PACKED", label: "Packed" },
  { key: "DISPATCHED", label: "Dispatched" },
  { key: "IN_TRANSIT", label: "In Transit" },
  { key: "OUT_FOR_DELIVERY", label: "Out for Delivery" },
  { key: "DELIVERED", label: "Delivered" },
];

const CANCEL_REASONS = [
  "Ordered by mistake",
  "Found a better price / changed mind",
  "Want to change size, color, or address",
  "Delivery taking longer than expected",
  "Other reason",
];

const REFUND_REASONS = [
  "Prepaid order cancelled — refund to source",
  "Product damaged or defective on arrival",
  "Wrong item, size, or color received",
  "Quality not as expected",
  "Other reason",
];

function getStepIndex(status: DeliveryStatus): number {
  if (status === "SHIPPED") return 2;
  const idx = TRACK_STEPS.findIndex((s) => s.key === status);
  return idx >= 0 ? idx : 0;
}

export default function MyOrdersPage() {
  const { user, authLoading, getIdToken, openLoginModal } = useAuth();
  const [orders, setOrders] = useState<OrderRecord[]>(
    () => peekCachedMyOrders()?.orders ?? []
  );
  const [loading, setLoading] = useState(
    () => !(peekCachedMyOrders()?.orders)
  );
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Active Cancel / Refund Inline Drawer State
  const [activeAction, setActiveAction] = useState<{
    orderId: string;
    mode: "cancel" | "refund";
  } | null>(null);
  const [reasonPreset, setReasonPreset] = useState("");
  const [customNote, setCustomNote] = useState("");
  const [requestRefundOnCancel, setRequestRefundOnCancel] = useState(true);
  const [submittingAction, setSubmittingAction] = useState(false);

  const loadOrders = useCallback(
    async (silent = false) => {
      if (!user) {
        setOrders([]);
        setLoading(false);
        return;
      }
      const cached = peekCachedMyOrders();
      if (cached?.orders) {
        setOrders(cached.orders);
        setLoading(false);
      } else if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const token = await getIdToken();
        if (!token) return;
        const res = await fetchMyOrders(token, { force: silent });
        setOrders(res.orders ?? []);
      } catch (err: unknown) {
        if (!cached?.orders) {
          setError(
            err instanceof Error ? err.message : "Could not load your orders."
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [user, getIdToken]
  );

  useEffect(() => {
    if (!authLoading) {
      loadOrders(false);
    }
  }, [authLoading, loadOrders]);

  // Live polling every 15s so admin dispatch/location/refund updates reflect automatically
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(() => {
      loadOrders(true);
    }, 15000);
    return () => clearInterval(timer);
  }, [user, loadOrders]);

  const openActionBox = (orderId: string, mode: "cancel" | "refund") => {
    setActiveAction({ orderId, mode });
    setReasonPreset(mode === "cancel" ? CANCEL_REASONS[0] : REFUND_REASONS[0]);
    setCustomNote("");
    setRequestRefundOnCancel(true);
    setActionMsg(null);
    setError(null);
  };

  const handleConfirmAction = async (e: React.FormEvent, order: OrderRecord) => {
    e.preventDefault();
    if (!activeAction) return;
    setSubmittingAction(true);
    setError(null);
    setActionMsg(null);

    const finalReason = customNote.trim()
      ? `${reasonPreset} — ${customNote.trim()}`
      : reasonPreset;

    try {
      const token = await getIdToken();
      if (!token) {
        openLoginModal({ reason: "Continue karne ke liye login karein." });
        return;
      }

      if (activeAction.mode === "cancel") {
        const res = await cancelMyOrder(
          order.id,
          finalReason,
          requestRefundOnCancel,
          token
        );
        setOrders((prev) =>
          prev.map((o) => (o.id === order.id ? res.order : o))
        );
        setActionMsg(
          `Order #${order.orderNumber} cancel ho gaya (lifetime history me saved hai).`
        );
      } else {
        const res = await applyOrderRefund(order.id, finalReason, token);
        setOrders((prev) =>
          prev.map((o) => (o.id === order.id ? res.order : o))
        );
        setActionMsg(
          `Order #${order.orderNumber} ke liye Refund request submit ho gayi.`
        );
      }
      setActiveAction(null);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Action could not be completed."
      );
    } finally {
      setSubmittingAction(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-3 py-4 sm:px-6 sm:py-6 min-h-[calc(100vh-110px)] space-y-4">
      <BackBar label="Back to Store" fallbackHref="/" rightText="My Orders" />

      <div className="flex items-center gap-2.5 rounded-lg bg-white p-4 border border-gray-200 shadow-card">
        <Truck className="h-5 w-5 text-bkart-amber shrink-0" />
        <div>
          <h1 className="text-base sm:text-lg font-black text-bkart-ink">
            My Orders
          </h1>
          <p className="text-xs text-gray-500">
            Track live delivery status, cancel orders, ya apply for refund
          </p>
        </div>
      </div>

      {!authLoading && !user && (
        <div className="rounded-lg bg-white p-8 text-center border border-gray-200 shadow-card space-y-3">
          <Package className="mx-auto h-10 w-10 text-bkart-amber" />
          <h2 className="text-base font-black text-bkart-ink">
            Apne Orders Track Karne ke Liye Login Karein
          </h2>
          <p className="text-xs text-gray-500">
            Login karte hi aapke sabhi active, delivered aur cancelled orders yahan dikhenge.
          </p>
          <button
            type="button"
            onClick={() =>
              openLoginModal({ reason: "Apne orders dekhne ke liye login karein." })
            }
            className="rounded-md bg-bkart-yellow hover:bg-bkart-gold px-5 py-2.5 text-xs sm:text-sm font-black text-bkart-ink border border-bkart-ink/20"
          >
            Login Now
          </button>
        </div>
      )}

      {loading && user && (
        <div className="space-y-3 animate-pulse">
          {[0, 1].map((i) => (
            <div key={i} className="h-44 rounded-lg bg-white border border-gray-200 p-4" />
          ))}
        </div>
      )}

      {actionMsg && (
        <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-xs font-bold text-bkart-green">
          {actionMsg}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-700">
          {error}
        </div>
      )}

      {!loading && user && orders.length === 0 && !error && (
        <div className="rounded-lg bg-white p-8 text-center border border-gray-200 shadow-card space-y-3">
          <Package className="mx-auto h-10 w-10 text-gray-300" />
          <h2 className="text-base font-bold text-bkart-ink">
            Abhi tak koi order nahi mila
          </h2>
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-md bg-bkart-yellow hover:bg-bkart-gold px-5 py-2.5 text-xs font-black text-bkart-ink border border-bkart-ink/20"
          >
            Shop Weekly Sale Deals
          </Link>
        </div>
      )}

      {orders.map((order) => {
        const isCancelled = order.deliveryStatus === "CANCELLED";
        const isDelivered = order.deliveryStatus === "DELIVERED";
        const isPending = !isCancelled && !isDelivered;
        const activeStep = getStepIndex(order.deliveryStatus);
        const refundSt = order.refundStatus || "NONE";
        const canApplyRefund =
          (isCancelled || isDelivered) &&
          (order.payableNow ?? 0) > 0 &&
          (refundSt === "NONE" || refundSt === "REJECTED");
        const isDrawerOpen = activeAction?.orderId === order.id;

        return (
          <div
            key={order.id}
            className={`rounded-lg bg-white border shadow-card overflow-hidden ${
              isCancelled ? "border-red-200" : "border-gray-200"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 bg-gray-50 px-4 py-3 border-b border-gray-200">
              <div>
                <span className="text-sm font-black text-bkart-ink">
                  Order #{order.orderNumber}
                </span>
                <span className="ml-2 text-[11px] text-gray-500">
                  {new Date(order.createdAt).toLocaleString("en-IN")}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                    isCancelled
                      ? "bg-red-100 text-red-800"
                      : isDelivered
                        ? "bg-green-100 text-green-800"
                        : "bg-blue-100 text-blue-800"
                  }`}
                >
                  {order.deliveryStatus.replace(/_/g, " ")}
                </span>
                {refundSt !== "NONE" && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                      refundSt === "REFUNDED"
                        ? "bg-green-100 text-green-800"
                        : refundSt === "REJECTED"
                          ? "bg-red-100 text-red-700"
                          : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    Refund: {refundSt}
                  </span>
                )}
                <span className="rounded-full bg-yellow-100 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-900">
                  ₹{order.totalAmount.toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            <div className="p-4 space-y-4">
              {isCancelled ? (
                <div className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs space-y-1">
                  <p className="font-black text-red-800 flex items-center gap-1.5">
                    <XCircle className="h-4 w-4 shrink-0" />
                    Order Cancelled
                    {order.cancelledAt
                      ? ` • ${new Date(order.cancelledAt).toLocaleString("en-IN")}`
                      : ""}
                  </p>
                  {order.cancelReason && (
                    <p className="text-red-700">Reason: {order.cancelReason}</p>
                  )}
                  {refundSt !== "NONE" && (
                    <p className="font-bold text-amber-900">
                      Refund Status: {refundSt}
                      {order.refundAmount ? ` (₹${order.refundAmount.toLocaleString("en-IN")})` : ""}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  {/* Live Location Banner */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50/80 border border-emerald-200 px-3.5 py-2.5">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="relative flex h-2.5 w-2.5 shrink-0">
                        {!isDelivered && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-75" />
                        )}
                        <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-600" />
                      </span>
                      <MapPin className="h-4 w-4 text-emerald-700 shrink-0" />
                      <div>
                        <span className="font-bold text-emerald-950">
                          Live Location:{" "}
                        </span>
                        <span className="font-semibold text-emerald-900">
                          {order.currentLocation || "Processing at B Kart Hub"}
                        </span>
                      </div>
                    </div>
                    {(order.courierName || order.trackingNumber) && (
                      <span className="text-[11px] font-bold text-emerald-800">
                        {[order.courierName, order.trackingNumber]
                          .filter(Boolean)
                          .join(" • ")}
                      </span>
                    )}
                  </div>

                  {/* 6-Step Live Stepper */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
                    {TRACK_STEPS.map((step, idx) => {
                      const done = idx <= activeStep;
                      return (
                        <div
                          key={step.key}
                          className={`rounded-md border p-2 text-center text-[11px] font-bold transition-all ${
                            done
                              ? "bg-[#FFDE00]/30 border-bkart-ink text-bkart-ink"
                              : "bg-gray-50 border-gray-200 text-gray-400"
                          }`}
                        >
                          <div className="flex justify-center mb-1">
                            {done ? (
                              <CheckCircle2 className="h-4 w-4 text-bkart-green" />
                            ) : (
                              <Clock className="h-4 w-4 text-gray-300" />
                            )}
                          </div>
                          {step.label}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Ordered Items */}
              <div className="space-y-2 border-t border-gray-100 pt-3">
                {order.items.map((item, i) => (
                  <Link
                    key={i}
                    href={`/product/${item.productId}`}
                    className="flex items-center gap-3 rounded-md p-1.5 hover:bg-gray-50 transition-colors"
                  >
                    <img
                      src={item.image}
                      alt={item.name}
                      className="h-12 w-12 rounded object-cover border border-gray-200 shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-bkart-ink truncate">
                        {item.name}
                      </p>
                      <p className="text-[11px] text-gray-500">
                        Qty: {item.quantity}
                        {item.selectedSize ? ` • Size: ${item.selectedSize}` : ""}
                        {item.selectedColor ? ` • Color: ${item.selectedColor}` : ""}
                      </p>
                    </div>
                    <span className="text-xs font-black text-bkart-ink">
                      ₹{item.lineTotal.toLocaleString("en-IN")}
                    </span>
                  </Link>
                ))}
              </div>

              {/* Action Buttons: Cancel Order / Apply for Refund */}
              {(isPending || canApplyRefund) && (
                <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
                  {isPending && (
                    <button
                      type="button"
                      onClick={() => openActionBox(order.id, "cancel")}
                      className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-red-50 hover:bg-red-100 px-3.5 py-2 text-xs font-extrabold text-red-700 transition-colors"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      Cancel Order
                    </button>
                  )}
                  {canApplyRefund && (
                    <button
                      type="button"
                      onClick={() => openActionBox(order.id, "refund")}
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 hover:bg-amber-100 px-3.5 py-2 text-xs font-extrabold text-amber-900 transition-colors"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Apply for Refund
                    </button>
                  )}
                </div>
              )}

              {/* Inline Cancel / Refund Form */}
              {isDrawerOpen && (
                <form
                  onSubmit={(e) => handleConfirmAction(e, order)}
                  className="rounded-lg border border-gray-200 bg-gray-50 p-3.5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-black text-bkart-ink">
                      {activeAction.mode === "cancel"
                        ? "Cancel Order & Request Refund"
                        : "Apply for Refund"}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setActiveAction(null)}
                      className="text-[11px] font-bold text-gray-500 hover:text-bkart-ink"
                    >
                      Close
                    </button>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 mb-1">
                      Select Reason
                    </label>
                    <select
                      value={reasonPreset}
                      onChange={(e) => setReasonPreset(e.target.value)}
                      className="w-full rounded-md border border-gray-300 bg-white px-2.5 py-2 text-xs font-semibold text-bkart-ink"
                    >
                      {(activeAction.mode === "cancel"
                        ? CANCEL_REASONS
                        : REFUND_REASONS
                      ).map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-gray-600 mb-1">
                      Additional Note (Optional)
                    </label>
                    <input
                      type="text"
                      value={customNote}
                      onChange={(e) => setCustomNote(e.target.value)}
                      placeholder="Koi aur detail likhna chahein..."
                      className="w-full rounded-md border border-gray-300 bg-white px-2.5 py-2 text-xs"
                    />
                  </div>

                  {activeAction.mode === "cancel" && (order.payableNow ?? 0) > 0 && (
                    <label className="flex items-center gap-2 text-xs font-bold text-bkart-ink">
                      <input
                        type="checkbox"
                        checked={requestRefundOnCancel}
                        onChange={(e) =>
                          setRequestRefundOnCancel(e.target.checked)
                        }
                        className="h-4 w-4 rounded"
                      />
                      Also apply for Refund of ₹
                      {order.payableNow.toLocaleString("en-IN")}
                    </label>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={submittingAction}
                      className={`rounded-md px-4 py-2 text-xs font-black text-white disabled:opacity-50 ${
                        activeAction.mode === "cancel"
                          ? "bg-red-600 hover:bg-red-700"
                          : "bg-bkart-ink text-bkart-yellow hover:bg-gray-800"
                      }`}
                    >
                      {submittingAction
                        ? "Submitting..."
                        : activeAction.mode === "cancel"
                          ? "Confirm Cancellation"
                          : "Submit Refund Request"}
                    </button>
                    <span className="text-[11px] text-gray-500">
                      Order record history me hamesha safe rahega.
                    </span>
                  </div>
                </form>
              )}

              {/* Delivery Address + Tracking History */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-gray-100 pt-3 text-xs">
                <div className="rounded-md bg-gray-50 p-3 border border-gray-100">
                  <p className="font-bold text-bkart-ink flex items-center gap-1 mb-1">
                    <ShieldCheck className="h-3.5 w-3.5 text-bkart-green" />
                    Delivery Address
                  </p>
                  <p className="font-semibold text-gray-700">
                    {order.address.fullName} • {order.address.phone}
                  </p>
                  <p className="text-gray-500">
                    {order.address.addressLine1}
                    {order.address.addressLine2 ? `, ${order.address.addressLine2}` : ""}
                    , {order.address.city}, {order.address.state} - {order.address.pincode}
                  </p>
                </div>

                {order.trackingHistory && order.trackingHistory.length > 0 && (
                  <div className="rounded-md bg-gray-50 p-3 border border-gray-100 space-y-1.5">
                    <p className="font-bold text-bkart-ink mb-1">
                      Tracking Timeline
                    </p>
                    {order.trackingHistory.slice(0, 6).map((ev, idx) => (
                      <div key={idx} className="text-[11px] text-gray-600">
                        <strong className="text-bkart-ink">
                          {ev.status.replace(/_/g, " ")}
                        </strong>{" "}
                        — {ev.location}
                        {ev.note ? ` (${ev.note})` : ""}
                        <span className="block text-[10px] text-gray-400">
                          {new Date(ev.timestamp).toLocaleString("en-IN")}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
