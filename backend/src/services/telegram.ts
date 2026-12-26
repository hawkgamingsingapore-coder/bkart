import { getProductByIdOrSlug, listProductReviews } from "./dataStore";
import { computeProductSaleState } from "./saleAutomation";

function escapeTelegramHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export interface TelegramConfigStatus {
  configured: boolean;
  hasBotToken: boolean;
  hasChannelId: boolean;
  channelIdPreview: string | null;
}

export function getTelegramStatus(): TelegramConfigStatus {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const channel = process.env.TELEGRAM_CHANNEL_ID?.trim() || "";
  return {
    configured: Boolean(token && channel),
    hasBotToken: Boolean(token),
    hasChannelId: Boolean(channel),
    channelIdPreview: channel
      ? channel.startsWith("@")
        ? channel
        : `${channel.slice(0, 5)}...${channel.slice(-4)}`
      : null,
  };
}

function getSiteUrl(): string {
  const raw = process.env.FRONTEND_URL?.trim() || "https://bkart.shop";
  return raw.replace(/\/+$/, "");
}

async function fetchDealCardOrProductImage(
  ogUrl: string,
  fallbackImageUrl?: string
): Promise<{ buffer: Buffer; mimeType: string; filename: string; usedDealCard: boolean }> {
  try {
    const res = await fetch(ogUrl, { signal: AbortSignal.timeout(12000) });
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (res.ok && ct.startsWith("image/")) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 500) {
        return {
          buffer: buf,
          mimeType: ct.split(";")[0],
          filename: "bkart-deal.png",
          usedDealCard: true,
        };
      }
    }
  } catch {
    // Fallback to primary product photo below
  }

  if (fallbackImageUrl) {
    const res = await fetch(fallbackImageUrl, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const ct = (res.headers.get("content-type") || "image/jpeg").toLowerCase();
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 0) {
        return {
          buffer: buf,
          mimeType: ct.split(";")[0],
          filename: "product.jpg",
          usedDealCard: false,
        };
      }
    }
  }

  throw new Error("Could not fetch product deal card or image.");
}

export async function postProductToTelegramChannel(
  productIdOrSlug: string,
  overrideChannelId?: string
): Promise<{
  ok: true;
  messageId: number;
  chatId: string;
  usedDealCard: boolean;
}> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId =
    overrideChannelId?.trim() || process.env.TELEGRAM_CHANNEL_ID?.trim();

  if (!botToken) {
    throw new Error("TELEGRAM_BOT_TOKEN server env mein set nahi hai.");
  }
  if (!chatId) {
    throw new Error("TELEGRAM_CHANNEL_ID server env mein set nahi hai.");
  }

  const product = await getProductByIdOrSlug(productIdOrSlug);
  if (!product) {
    throw new Error("Product not found.");
  }

  const [state, reviews] = await Promise.all([
    Promise.resolve(computeProductSaleState(product)),
    listProductReviews(product.id).catch(() => []),
  ]);
  const siteUrl = getSiteUrl();
  const slugSegment = encodeURIComponent(state.slug);
  const productUrl = `${siteUrl}/product/${slugSegment}`;
  const ogCardUrl = `${siteUrl}/product/${slugSegment}/opengraph-image?v=${Date.now()}`;

  const imagePayload = await fetchDealCardOrProductImage(
    ogCardUrl,
    state.images[0]
  );

  const shortTitle =
    state.name.length > 56
      ? `${state.name.slice(0, 54).trimEnd()}...`
      : state.name;
  const priceStr = state.effectivePrice.toLocaleString("en-IN");
  const offPct =
    state.mrp > state.effectivePrice
      ? Math.round(((state.mrp - state.effectivePrice) / state.mrp) * 100)
      : 0;
  const totalReviews = reviews.length;
  const avgRatingNum =
    totalReviews > 0
      ? reviews.reduce((sum, r) => sum + (Number(r.rating) || 5), 0) / totalReviews
      : 0;

  const priceLine =
    offPct > 0
      ? `💰 <b>Deal Price: ₹${priceStr} (${offPct}% OFF)</b>`
      : `💰 <b>Deal Price: ₹${priceStr}</b>`;

  const captionLines = [
    `🔥 <b>${escapeTelegramHtml(shortTitle)}</b>`,
    "",
    priceLine,
    ...(totalReviews > 0
      ? [`⭐ ${avgRatingNum.toFixed(1)}★ (${totalReviews} ${totalReviews === 1 ? "Review" : "Reviews"})`]
      : []),
    "💵 Cash on Delivery Available",
  ];

  const form = new FormData();
  form.append("chat_id", chatId);
  form.append(
    "photo",
    new Blob([new Uint8Array(imagePayload.buffer)], { type: imagePayload.mimeType }),
    imagePayload.filename
  );
  form.append("caption", captionLines.join("\n"));
  form.append("parse_mode", "HTML");
  form.append(
    "reply_markup",
    JSON.stringify({
      inline_keyboard: [[{ text: "🛒 Buy Now", url: productUrl }]],
    })
  );

  const tgRes = await fetch(
    `https://api.telegram.org/bot${botToken}/sendPhoto`,
    {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(15000),
    }
  );
  const tgJson = (await tgRes.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
  };

  if (!tgRes.ok || !tgJson.ok) {
    throw new Error(
      tgJson.description || `Telegram API error (${tgRes.status})`
    );
  }

  return {
    ok: true,
    messageId: tgJson.result?.message_id ?? 0,
    chatId,
    usedDealCard: imagePayload.usedDealCard,
  };
}
