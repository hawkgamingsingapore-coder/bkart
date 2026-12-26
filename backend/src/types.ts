export interface ProductReview {
  id: string;
  productId: string;
  author: string;
  rating: number;
  comment: string;
  images: string[];
  videos: string[];
  orderNumber?: string;
  verifiedPurchase: boolean;
  createdAt: string;
}

export interface SubCategoryMeta {
  slug: string;
  name: string;
  count: number;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  sourceSlug?: string;
  sortOrder: number;
  productCount?: number;
  subCategories?: SubCategoryMeta[];
  createdAt: string;
}

export interface ProductColorVariant {
  color: string;
  images: string[];
  videos?: string[];
  sizes?: string[];
  description?: string;
  highlights?: string[];
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  category?: string;
  sourceCategory?: string;
  subCategory?: string;
  sku?: string;
  description: string;
  highlights: string[];
  sizes?: string[];
  colors?: string[];
  colorVariants?: ProductColorVariant[];
  mrp: number;
  price: number; // Regular price after weekly sale ends
  stock: number;
  inStock?: boolean;
  availabilityText?: string;
  images: string[];
  videos?: string[];
  isNew: boolean;
  isOnSale: boolean;
  sortOrder?: number;
  saleOrder?: number;
  saleDiscountPercent: number;
  saleStartsAt: string | null;
  saleEndsAt: string | null;
  saleMovedToAllAt: string | null;
  sourceUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductWithSaleState extends Product {
  isSaleActive: boolean;
  effectivePrice: number;
  totalDiscountPercent: number;
  remainingMs: number;
  averageRating?: number;
  totalReviews?: number;
}

export interface OrderItemInput {
  productId: string;
  quantity: number;
  selectedSize?: string;
  selectedColor?: string;
}

export interface OrderItemSnapshot {
  productId: string;
  name: string;
  image: string;
  quantity: number;
  selectedSize?: string;
  selectedColor?: string;
  unitPrice: number;
  mrp: number;
  wasOnSale: boolean;
  lineTotal: number;
}

export interface CustomerAddress {
  fullName: string;
  phone: string;
  email?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  pincode: string;
}

export interface UserProfile {
  uid: string;
  email: string | null;
  displayName: string | null;
  savedAddress: CustomerAddress | null;
  cart?: OrderItemInput[];
  updatedAt: string;
}

export type PaymentMode = "ONLINE_FULL" | "COD_PARTIAL";
export type DeliveryStatus =
  | "PROCESSING"
  | "PACKED"
  | "DISPATCHED"
  | "SHIPPED"
  | "IN_TRANSIT"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export type RefundStatus =
  | "NONE"
  | "REQUESTED"
  | "PROCESSING"
  | "REFUNDED"
  | "REJECTED";

export type AffiliateCommissionStatus =
  | "NONE"
  | "PENDING_PAYMENT"
  | "EARNED"
  | "REVERSED";

export type PayoutStatus = "PENDING" | "PAID" | "REJECTED";

export interface AffiliatePayoutRequest {
  id: string;
  amount: number;
  upiId: string;
  status: PayoutStatus;
  utr?: string | null;
  note?: string | null;
  requestedAt: string;
  processedAt?: string | null;
}

export interface AffiliateHistoricalOrder {
  orderNumber: string;
  buyerFirstName: string;
  city: string;
  state?: string;
  itemCount: number;
  firstItemName: string;
  paymentMode: PaymentMode;
  orderAmount: number;
  commissionAmount: number;
  deliveryStatus: DeliveryStatus;
  refundStatus?: RefundStatus;
  affiliateStatus?: AffiliateCommissionStatus;
  createdAt: string;
}

export interface AffiliateProfile {
  uid: string;
  code: string;
  channelName: string;
  telegramHandle?: string | null;
  displayName?: string | null;
  email?: string | null;
  payoutUpiId: string;
  commissionRate: number;
  clicks: number;
  isSuspended?: boolean;
  payoutRequests?: AffiliatePayoutRequest[];
  historicalOrders?: AffiliateHistoricalOrder[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderTrackingEvent {
  status: DeliveryStatus;
  location: string;
  note?: string;
  timestamp: string;
}

export interface AutoProgressionSchedule {
  packedAt: string;
  dispatchedAt: string;
  inTransitAt: string;
  outForDeliveryAt: string;
}

export interface AutoDeliverySettings {
  enabled: boolean;
  updatedAt: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId?: string | null;
  userEmail?: string | null;
  items: OrderItemSnapshot[];
  address: CustomerAddress;
  mrpTotal: number;
  subtotal: number;
  shippingFee: number;
  onlineDiscount: number;
  totalAmount: number;
  payableNow: number;
  codRemaining: number;
  totalSavings: number;
  paymentMode: PaymentMode;
  checkoutSource?: "cart" | "buy_now";
  paymentProvider: "lpay" | "demo";
  siteTag?: string | null;
  gatewayMerchantOrderNo?: string | null;
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  razorpaySignature: string | null;
  cashierUrl?: string | null;
  upiUtr?: string | null;
  demoMode: boolean;
  status: "CREATED" | "PAID" | "FAILED";
  deliveryStatus: DeliveryStatus;
  currentLocation?: string | null;
  trackingNumber?: string | null;
  courierName?: string | null;
  trackingHistory?: OrderTrackingEvent[];
  autoProgressEnabled?: boolean;
  autoSchedule?: AutoProgressionSchedule | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  cancelledBy?: "USER" | "ADMIN" | null;
  refundStatus?: RefundStatus;
  refundReason?: string | null;
  refundRequestedAt?: string | null;
  refundedAt?: string | null;
  refundAmount?: number | null;
  referralCode?: string | null;
  affiliateUid?: string | null;
  affiliateCommissionRate?: number;
  affiliateCommissionAmount?: number;
  affiliateStatus?: AffiliateCommissionStatus;
  createdAt: string;
  paidAt: string | null;
  deliveredAt: string | null;
}
