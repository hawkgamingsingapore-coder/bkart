import {
  AutoProgressionSchedule,
  DeliveryStatus,
  Order,
  OrderTrackingEvent,
} from "../types";
import { getStoreId, getStoreMeta, StoreId } from "../config/storeContext";
import {
  getAutoDeliverySettings,
  getOrderById,
  listOrders,
  saveOrder,
} from "./dataStore";

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MIN_CHECK_THROTTLE_MS = 20_000;

interface AutoRuntimeState {
  lastCheckMs: number;
  nextEarliestAutoDueMs: number | null;
  activeRunPromise: Promise<AutoRunResult> | null;
}

const autoStates = new Map<StoreId, AutoRuntimeState>();

function getAutoState(storeId: StoreId = getStoreId()): AutoRuntimeState {
  let state = autoStates.get(storeId);
  if (!state) {
    state = {
      lastCheckMs: 0,
      nextEarliestAutoDueMs: null,
      activeRunPromise: null,
    };
    autoStates.set(storeId, state);
  }
  return state;
}

export function invalidateAutoDueHint(): void {
  const s = getAutoState();
  s.nextEarliestAutoDueMs = null;
  s.lastCheckMs = 0;
}

export interface AutoRunTransition {
  orderId: string;
  orderNumber: string;
  from: DeliveryStatus;
  to: DeliveryStatus;
}

export interface AutoRunResult {
  skipped: boolean;
  globalEnabled: boolean;
  checkedCount: number;
  updatedCount: number;
  transitions: AutoRunTransition[];
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const STAGE_RANK: Record<DeliveryStatus, number> = {
  PROCESSING: 0,
  PACKED: 1,
  DISPATCHED: 2,
  SHIPPED: 2,
  IN_TRANSIT: 3,
  OUT_FOR_DELIVERY: 4,
  DELIVERED: 5,
  CANCELLED: -1,
};

/**
 * Generates a unique, randomized realistic delivery schedule for an order:
 * - PACKED: 1 to 2 hours after payment (60–120 mins)
 * - DISPATCHED: Next calendar day (IST 9:30 AM – 6:30 PM random, min +8h after packing)
 * - IN_TRANSIT: 3 to 4 hours after dispatch (180–240 mins)
 * - OUT_FOR_DELIVERY: ~2 days after transit (44–52 hours random)
 * - DELIVERED: Always left manual for admin
 */
export function buildRandomAutoSchedule(
  baseIso?: string | null
): AutoProgressionSchedule {
  const parsed = baseIso ? new Date(baseIso).getTime() : NaN;
  const baseMs = Number.isFinite(parsed) ? parsed : Date.now();

  // Stage 1: 1 to 2 hours after payment
  const packedMs = baseMs + randomInt(60, 120) * 60_000;

  // Stage 2: Next day (IST) random window 9:30 AM - 6:30 PM, at least 8h after packing
  const baseIst = new Date(baseMs + IST_OFFSET_MS);
  const nextDayIstMidnightUtc =
    Date.UTC(
      baseIst.getUTCFullYear(),
      baseIst.getUTCMonth(),
      baseIst.getUTCDate() + 1,
      0,
      0,
      0,
      0
    ) - IST_OFFSET_MS;

  const candidateDispatchMs =
    nextDayIstMidnightUtc + randomInt(9 * 60 + 30, 18 * 60 + 30) * 60_000;
  const minDispatchMs = packedMs + 8 * 60 * 60_000;
  const dispatchedMs = Math.max(
    candidateDispatchMs,
    minDispatchMs + randomInt(15, 180) * 60_000
  );

  // Stage 3: 3 to 4 hours after dispatch
  const inTransitMs = dispatchedMs + randomInt(180, 240) * 60_000;

  // Stage 4: ~2 days (44 to 52 hours) after in-transit
  const outForDeliveryMs =
    inTransitMs + randomInt(44 * 60, 52 * 60) * 60_000;

  return {
    packedAt: new Date(packedMs).toISOString(),
    dispatchedAt: new Date(dispatchedMs).toISOString(),
    inTransitAt: new Date(inTransitMs).toISOString(),
    outForDeliveryAt: new Date(outForDeliveryMs).toISOString(),
  };
}

function stageMetadata(
  stage: DeliveryStatus,
  order: Order
): { location: string; note: string } {
  const city = order.address?.city?.trim() || order.address?.state?.trim() || "Destination City";
  const phoneHint = order.address?.phone ? ` (${order.address.phone})` : "";
  const brand = getStoreMeta().brandName;

  switch (stage) {
    case "PACKED":
      return {
        location: `${brand} Fulfillment Center`,
        note: "Order packed with quality check and ready for dispatch",
      };
    case "DISPATCHED":
      return {
        location: `${brand} Central Dispatch Hub`,
        note: "Handed over to courier partner for inter-city linehaul",
      };
    case "IN_TRANSIT":
      return {
        location: `In Transit toward ${city} Hub`,
        note: `Shipment moving through regional sorting facility toward ${city}`,
      };
    case "OUT_FOR_DELIVERY":
      return {
        location: `${city} Delivery Station`,
        note: `Out for delivery today — executive may call customer${phoneHint}`,
      };
    default:
      return {
        location: order.currentLocation || `${brand} Hub`,
        note: "Order status updated",
      };
  }
}

function getScheduledMilestones(
  order: Order
): Array<{ status: DeliveryStatus; atMs: number; atIso: string }> {
  const schedule = order.autoSchedule;
  if (!schedule) return [];

  return [
    { status: "PACKED", atIso: schedule.packedAt, atMs: new Date(schedule.packedAt).getTime() },
    { status: "DISPATCHED", atIso: schedule.dispatchedAt, atMs: new Date(schedule.dispatchedAt).getTime() },
    { status: "IN_TRANSIT", atIso: schedule.inTransitAt, atMs: new Date(schedule.inTransitAt).getTime() },
    { status: "OUT_FOR_DELIVERY", atIso: schedule.outForDeliveryAt, atMs: new Date(schedule.outForDeliveryAt).getTime() },
  ];
}

export function getNextPendingAutoMilestone(order: Order): {
  status: DeliveryStatus;
  triggerAt: string;
} | null {
  if (order.status !== "PAID" || order.autoProgressEnabled === false) {
    return null;
  }
  const currentRank = STAGE_RANK[order.deliveryStatus] ?? 0;
  if (currentRank < 0 || currentRank >= STAGE_RANK.OUT_FOR_DELIVERY) {
    return null;
  }

  const schedule =
    order.autoSchedule ?? buildRandomAutoSchedule(order.paidAt || order.createdAt);
  const milestones: Array<{ status: DeliveryStatus; atIso: string }> = [
    { status: "PACKED", atIso: schedule.packedAt },
    { status: "DISPATCHED", atIso: schedule.dispatchedAt },
    { status: "IN_TRANSIT", atIso: schedule.inTransitAt },
    { status: "OUT_FOR_DELIVERY", atIso: schedule.outForDeliveryAt },
  ];

  const next = milestones.find((m) => STAGE_RANK[m.status] > currentRank);
  return next ? { status: next.status, triggerAt: next.atIso } : null;
}

/**
 * Checks active PAID orders with autoProgressEnabled !== false and advances any
 * due stage up to OUT_FOR_DELIVERY. DELIVERED is never auto-marked.
 */
export async function processAutoOrderProgressions(options?: {
  force?: boolean;
}): Promise<AutoRunResult> {
  const autoState = getAutoState();
  const nowMs = Date.now();
  if (!options?.force) {
    if (autoState.nextEarliestAutoDueMs !== null && nowMs < autoState.nextEarliestAutoDueMs) {
      return {
        skipped: true,
        globalEnabled: true,
        checkedCount: 0,
        updatedCount: 0,
        transitions: [],
      };
    }
    if (nowMs - autoState.lastCheckMs < MIN_CHECK_THROTTLE_MS) {
      return {
        skipped: true,
        globalEnabled: true,
        checkedCount: 0,
        updatedCount: 0,
        transitions: [],
      };
    }
  }

  if (autoState.activeRunPromise) {
    return autoState.activeRunPromise;
  }

  autoState.activeRunPromise = (async () => {
    autoState.lastCheckMs = Date.now();
    const settings = await getAutoDeliverySettings();
    if (!settings.enabled) {
      autoState.nextEarliestAutoDueMs = null;
      return {
        skipped: false,
        globalEnabled: false,
        checkedCount: 0,
        updatedCount: 0,
        transitions: [],
      };
    }

    const orders = await listOrders();
    const transitions: AutoRunTransition[] = [];
    let checkedCount = 0;
    let nextDueCandidate = Infinity;

    for (const order of orders) {
      if (order.status !== "PAID") continue;
      if (order.autoProgressEnabled === false) continue;

      const currentRank = STAGE_RANK[order.deliveryStatus] ?? 0;
      if (currentRank < 0 || currentRank >= STAGE_RANK.OUT_FOR_DELIVERY) {
        continue;
      }

      checkedCount += 1;
      let nextOrder: Order = order;
      let dirty = false;

      if (!nextOrder.autoSchedule) {
        nextOrder = {
          ...nextOrder,
          autoProgressEnabled: nextOrder.autoProgressEnabled ?? true,
          autoSchedule: buildRandomAutoSchedule(order.paidAt || order.createdAt),
        };
        dirty = true;
      }

      const milestones = getScheduledMilestones(nextOrder);
      const dueMilestones = milestones.filter(
        (m) =>
          STAGE_RANK[m.status] > currentRank &&
          Number.isFinite(m.atMs) &&
          m.atMs <= nowMs
      );

      if (dueMilestones.length > 0) {
        const fromStatus = nextOrder.deliveryStatus;
        const history: OrderTrackingEvent[] = Array.isArray(nextOrder.trackingHistory)
          ? [...nextOrder.trackingHistory]
          : [];

        let finalStage = fromStatus;
        let finalLocation = nextOrder.currentLocation ?? null;

        for (const milestone of dueMilestones) {
          const meta = stageMetadata(milestone.status, nextOrder);
          history.unshift({
            status: milestone.status,
            location: meta.location,
            note: meta.note,
            timestamp: new Date(Math.min(nowMs, milestone.atMs)).toISOString(),
          });
          finalStage = milestone.status;
          finalLocation = meta.location;
        }

        nextOrder = {
          ...nextOrder,
          deliveryStatus: finalStage,
          currentLocation: finalLocation,
          trackingHistory: history.slice(0, 25),
        };
        dirty = true;

        transitions.push({
          orderId: nextOrder.id,
          orderNumber: nextOrder.orderNumber,
          from: fromStatus,
          to: finalStage,
        });
      }

      if (dirty) {
        await saveOrder(nextOrder);
      }

      const updatedRank = STAGE_RANK[nextOrder.deliveryStatus] ?? 0;
      const upcoming = milestones.find(
        (m) => STAGE_RANK[m.status] > updatedRank && Number.isFinite(m.atMs)
      );
      if (upcoming && upcoming.atMs < nextDueCandidate) {
        nextDueCandidate = upcoming.atMs;
      }
    }

    autoState.nextEarliestAutoDueMs = nextDueCandidate;

    if (transitions.length > 0) {
      console.log(
        `[Auto Order Delivery] Advanced ${transitions.length} order(s):`,
        transitions.map((t) => `${t.orderNumber}:${t.from}->${t.to}`).join(", ")
      );
    }

    return {
      skipped: false,
      globalEnabled: true,
      checkedCount,
      updatedCount: transitions.length,
      transitions,
    };
  })();

  try {
    return await autoState.activeRunPromise;
  } finally {
    autoState.activeRunPromise = null;
  }
}

/**
 * Manually advances an order immediately by one stage using auto-generated location & note.
 */
export async function advanceOrderOneAutoStep(orderId: string): Promise<Order | null> {
  const existing = await getOrderById(orderId);
  if (!existing) return null;

  const currentRank = STAGE_RANK[existing.deliveryStatus] ?? 0;
  if (currentRank < 0 || currentRank >= STAGE_RANK.OUT_FOR_DELIVERY) {
    return existing;
  }

  const nextStages: DeliveryStatus[] = [
    "PACKED",
    "DISPATCHED",
    "IN_TRANSIT",
    "OUT_FOR_DELIVERY",
  ];
  const nextStage = nextStages.find((st) => STAGE_RANK[st] > currentRank);
  if (!nextStage) return existing;

  const meta = stageMetadata(nextStage, existing);
  const nowIso = new Date().toISOString();
  const history: OrderTrackingEvent[] = Array.isArray(existing.trackingHistory)
    ? [...existing.trackingHistory]
    : [];
  history.unshift({
    status: nextStage,
    location: meta.location,
    note: meta.note,
    timestamp: nowIso,
  });

  const updated: Order = {
    ...existing,
    deliveryStatus: nextStage,
    currentLocation: meta.location,
    trackingHistory: history.slice(0, 25),
  };
  return saveOrder(updated);
}
