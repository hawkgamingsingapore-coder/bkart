export const META_PIXEL_ID = (
  process.env.NEXT_PUBLIC_META_PIXEL_ID?.trim() || "588736404299088"
).replace(/[^0-9]/g, "");

type FbqFn = (
  method: "init" | "track" | "trackCustom",
  eventOrId: string,
  params?: Record<string, unknown>,
  options?: { eventID?: string }
) => void;

function getFbq(): FbqFn | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { fbq?: FbqFn };
  return typeof w.fbq === "function" ? w.fbq : null;
}

export function trackPageView(): void {
  try {
    getFbq()?.("track", "PageView");
  } catch {}
}

export function trackViewContent(input: {
  id: string;
  name: string;
  category?: string;
  value: number;
}): void {
  try {
    getFbq()?.("track", "ViewContent", {
      content_ids: [input.id],
      content_name: input.name,
      ...(input.category ? { content_category: input.category } : {}),
      content_type: "product",
      value: Number(input.value) || 0,
      currency: "INR",
    });
  } catch {}
}

export function trackAddToCart(input: {
  id: string;
  name: string;
  quantity: number;
  value: number;
}): void {
  try {
    const qty = Math.max(1, Math.round(input.quantity || 1));
    getFbq()?.("track", "AddToCart", {
      content_ids: [input.id],
      content_name: input.name,
      content_type: "product",
      value: (Number(input.value) || 0) * qty,
      currency: "INR",
      num_items: qty,
    });
  } catch {}
}

export function trackInitiateCheckout(input: {
  items: { id: string; quantity: number }[];
  totalValue: number;
}): void {
  try {
    if (!input.items.length) return;
    getFbq()?.("track", "InitiateCheckout", {
      content_ids: input.items.map((i) => i.id),
      content_type: "product",
      value: Number(input.totalValue) || 0,
      currency: "INR",
      num_items: input.items.reduce((s, i) => s + Math.max(1, i.quantity || 1), 0),
    });
  } catch {}
}

export function trackPurchase(input: {
  orderId: string;
  items: { id: string; quantity: number }[];
  totalValue: number;
}): void {
  try {
    if (!input.orderId) return;
    const dedupKey = `bkart_fb_purchase:${input.orderId}`;
    try {
      if (sessionStorage.getItem(dedupKey) === "1") return;
      sessionStorage.setItem(dedupKey, "1");
    } catch {}

    getFbq()?.(
      "track",
      "Purchase",
      {
        content_ids: input.items.map((i) => i.id),
        content_type: "product",
        value: Number(input.totalValue) || 0,
        currency: "INR",
        num_items: input.items.reduce(
          (s, i) => s + Math.max(1, i.quantity || 1),
          0
        ),
      },
      { eventID: input.orderId }
    );
  } catch {}
}
