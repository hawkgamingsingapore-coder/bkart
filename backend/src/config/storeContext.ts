export type StoreId = "bkart";

export interface StoreMeta {
  id: StoreId;
  brandName: string;
  siteTag: string;
  apiPrefix: string;
  orderPrefix: string;
  upiId: string;
  upiName: string;
  supportEmail: string;
  rtdbRoot: string;
  fsPrefix: string;
  localStoreFilename: string;
}

function cleanOrderTag(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 14);
  return cleaned || fallback;
}

export function getStoreMeta(_storeId: StoreId = "bkart"): StoreMeta {
  const brandName = process.env.STORE_BRAND_NAME?.trim() || "B Kart";
  const orderPrefix = cleanOrderTag(process.env.STORE_ORDER_PREFIX, "BK");
  const siteTag = cleanOrderTag(process.env.LPAY_ORDER_TAG || process.env.STORE_LABEL, "BKART");
  const upiId = process.env.STORE_UPI_ID?.trim() || "bkart.store@upi";
  const upiName = process.env.STORE_UPI_NAME?.trim() || `${brandName} Store`;
  const supportEmail = process.env.STORE_SUPPORT_EMAIL?.trim() || "customer@bkart.shop";

  return {
    id: "bkart",
    brandName,
    siteTag,
    apiPrefix: "/api",
    orderPrefix,
    upiId,
    upiName,
    supportEmail,
    rtdbRoot: "bkart",
    fsPrefix: "",
    localStoreFilename: "store.json",
  };
}

export function getStoreId(): StoreId {
  return "bkart";
}

export function rtdbNode(subpath: string, _storeId: StoreId = "bkart"): string {
  const clean = subpath.replace(/^\/+/, "");
  return `bkart/${clean}`;
}

export function colName(baseCollection: string, _storeId: StoreId = "bkart"): string {
  return baseCollection;
}
