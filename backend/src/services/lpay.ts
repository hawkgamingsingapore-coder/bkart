import { getStoreMeta } from "../config/storeContext";

const LPAY_TIMEOUT_MS = 15_000;

export function getLpayConfig(): {
  merchantId: string | null;
  apiKey: string | null;
  baseUrl: string;
  siteTag: string;
} {
  const merchantId = process.env.LPAY_MERCHANT_ID?.trim() || null;
  const apiKey = process.env.LPAY_API_KEY?.trim() || null;
  const baseUrl = (
    process.env.LPAY_BASE_URL?.trim() || "https://api.lpay.cam"
  ).replace(/\/+$/, "");
  const siteTag = getStoreMeta().siteTag;
  return { merchantId, apiKey, baseUrl, siteTag };
}

export function isLpayConfigured(): boolean {
  const { merchantId, apiKey } = getLpayConfig();
  return Boolean(merchantId && apiKey);
}

export function shouldUseLpay(): boolean {
  const explicit = process.env.PAYMENT_PROVIDER?.trim().toLowerCase();
  if (explicit === "demo") return false;
  if (explicit && explicit !== "lpay") return false;
  return isLpayConfigured();
}

/**
 * Prefixes every order sent to LPAY with the store's env tag (e.g. CRYVEX_BK-123456)
 * so multiple storefronts sharing one LPAY account are cleanly identifiable.
 */
export function buildLpayMerchantOrderNo(orderNumber: string): string {
  const { siteTag } = getLpayConfig();
  const cleanOrderNo = orderNumber.trim();
  if (cleanOrderNo.toUpperCase().startsWith(`${siteTag}_`)) {
    return cleanOrderNo;
  }
  return `${siteTag}_${cleanOrderNo}`;
}

export interface LpayCreateResult {
  platformOrderId: string;
  merchantOrderNo: string;
  paymentUrl: string;
  checkoutUrl: string;
  upiIntent: string | null;
  qrUrl: string | null;
  allocatedUpi: string | null;
  allocatedUpiName: string | null;
  amount: number;
}

export async function createLpayPayinOrder(input: {
  orderNumber: string;
  amount: number;
  callbackUrl: string;
}): Promise<LpayCreateResult> {
  const { merchantId, apiKey, baseUrl } = getLpayConfig();
  if (!merchantId || !apiKey) {
    throw new Error(
      "LPAY_MERCHANT_ID and LPAY_API_KEY must be configured on backend."
    );
  }

  const merchantOrderNo = buildLpayMerchantOrderNo(input.orderNumber);
  const roundedAmount = Math.round(input.amount);

  const res = await fetch(`${baseUrl}/api/v2/pay/in`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      merchant_id: merchantId,
      api_key: apiKey,
      order_no: merchantOrderNo,
      amount: String(roundedAmount),
      callback_url: input.callbackUrl,
    }),
    signal: AbortSignal.timeout(LPAY_TIMEOUT_MS),
  });

  const json = (await res.json().catch(() => ({}))) as {
    code?: number;
    status?: string | boolean;
    message?: string;
    msg?: string;
    order_id?: string;
    payment_url?: string;
    checkout_url?: string;
    upi_intent?: string;
    qr_url?: string;
    allocated_upi?: string;
    allocated_upi_name?: string;
    payable_amount?: number | string;
    amount?: number | string;
    data?: {
      order_no?: string;
      merchant_order_no?: string;
      pay_url?: string;
      payment_url?: string;
      checkout_url?: string;
      upi_intent?: string;
      qr_url?: string;
      allocated_upi?: string;
      payable_amount?: number | string;
      amount?: number | string;
    };
  };

  const data = json.data || {};
  const statusStr = String(json.status ?? "").toLowerCase();
  const isOk =
    res.ok &&
    (statusStr === "success" || statusStr === "true" || json.code === 200 || json.code === 1);

  const platformOrderId = String(json.order_id || data.order_no || "").trim();
  const paymentUrl = String(
    json.payment_url || data.payment_url || data.pay_url || ""
  ).trim();
  const checkoutUrl = String(
    json.checkout_url || data.checkout_url || paymentUrl || ""
  ).trim();
  const upiIntent =
    String(json.upi_intent || data.upi_intent || "").trim() || null;

  if (!isOk || (!checkoutUrl && !paymentUrl && !upiIntent) || !platformOrderId) {
    throw new Error(
      json.message ||
        json.msg ||
        `LPAY create payin failed (HTTP ${res.status})`
    );
  }

  return {
    platformOrderId,
    merchantOrderNo,
    paymentUrl: paymentUrl || checkoutUrl,
    checkoutUrl: checkoutUrl || paymentUrl,
    upiIntent,
    qrUrl: String(json.qr_url || data.qr_url || "").trim() || null,
    allocatedUpi:
      String(json.allocated_upi || data.allocated_upi || "").trim() || null,
    allocatedUpiName:
      String(json.allocated_upi_name || "").trim() || null,
    amount: Number(json.payable_amount ?? json.amount ?? roundedAmount),
  };
}
