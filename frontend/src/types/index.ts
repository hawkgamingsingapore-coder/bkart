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

export interface RatingSummary {
  averageRating: number;
  totalReviews: number;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  sortOrder: number;
  productCount?: number;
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
  description: string;
  highlights: string[];
  sizes?: string[];
  colors?: string[];
  colorVariants?: ProductColorVariant[];
  mrp: number;
  price: number;
  stock: number;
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
  isSaleActive: boolean;
  effectivePrice: number;
  totalDiscountPercent: number;
  remainingMs: number;
  averageRating?: number;
  totalReviews?: number;
}

export interface ProductsResponse {
  weeklySale: Product[];
  allProducts: Product[];
  totalCount: number;
  serverTime: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
  selectedSize?: string;
  selectedColor?: string;
}

export interface CustomerAddress {
  fullName: string;
  phone: string;
  email: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  pincode: string;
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

export interface OrderTrackingEvent {
  status: DeliveryStatus;
  location: string;
  note?: string;
  timestamp: string;
}

export interface RazorpayInitResponse {
  orderId: string;
  orderNumber: string;
  razorpayOrderId: string;
  razorpayKeyId: string | null;
  cashierUrl?: string | null;
  qrImageDataUrl?: string | null;
  paymentProvider?: "lpay" | "demo";
  siteTag?: string | null;
  amountPaise: number;
  currency: string;
  demoMode: boolean;
  paymentMode: PaymentMode;
  upiIntent?: {
    upiId: string;
    payeeName: string;
    amount: number;
    note: string;
    upiUri: string;
  } | null;
  summary: {
    mrpTotal: number;
    subtotal: number;
    shippingFee: number;
    onlineDiscount: number;
    totalAmount: number;
    payableNow: number;
    codRemaining: number;
    totalSavings: number;
  };
}

export interface OrderRecord {
  id: string;
  orderNumber: string;
  items: {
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
  }[];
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
  razorpayOrderId: string;
  razorpayPaymentId: string | null;
  upiUtr?: string | null;
  demoMode: boolean;
  status: "CREATED" | "PAID" | "FAILED";
  deliveryStatus: DeliveryStatus;
  currentLocation?: string | null;
  trackingNumber?: string | null;
  courierName?: string | null;
  trackingHistory?: OrderTrackingEvent[];
  autoProgressEnabled?: boolean;
  autoSchedule?: {
    packedAt: string;
    dispatchedAt: string;
    inTransitAt: string;
    outForDeliveryAt: string;
  } | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  cancelledBy?: "USER" | "ADMIN" | null;
  refundStatus?: RefundStatus;
  refundReason?: string | null;
  refundRequestedAt?: string | null;
  refundedAt?: string | null;
  refundAmount?: number | null;
  createdAt: string;
  paidAt: string | null;
  deliveredAt: string | null;
}

export interface AffiliatePayoutRequest {
  id: string;
  amount: number;
  upiId: string;
  status: "PENDING" | "PAID" | "REJECTED";
  utr?: string | null;
  note?: string | null;
  requestedAt: string;
  processedAt?: string | null;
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
  createdAt: string;
  updatedAt: string;
}

export interface AffiliateDailyPoint {
  date: string;
  label: string;
  orders: number;
  grossSales: number;
  commission: number;
}

export interface AffiliateDashboardStats {
  clicks: number;
  commissionRatePercent: number;
  minPayoutAmount: number;
  maxPayoutAmount?: number;
  totalOrders: number;
  deliveredOrders: number;
  cancelledOrRefundedOrders: number;
  pendingCheckoutCount?: number;
  todayOrders?: number;
  todayCommission?: number;
  yesterdayCommission?: number;
  conversionRatePercent?: number;
  grossSalesAmount: number;
  earnedCommission: number;
  settledPayouts: number;
  pendingPayouts: number;
  availableBalance: number;
  statusBreakdown?: {
    processing: number;
    inTransit: number;
    delivered: number;
    reversed: number;
  };
  dailySeries?: AffiliateDailyPoint[];
  recentOrders: Array<{
    orderNumber: string;
    buyerFirstName: string;
    city: string;
    state: string;
    itemCount: number;
    firstItemName: string;
    paymentMode?: string;
    orderAmount: number;
    commissionAmount: number;
    deliveryStatus: string;
    refundStatus: string;
    affiliateStatus: string;
    createdAt: string;
  }>;
}

export interface AffiliateMeResponse {
  registered: boolean;
  commissionRatePercent?: number;
  minPayoutAmount?: number;
  maxPayoutAmount?: number;
  suggestedCode?: string;
  profile?: AffiliateProfile;
  stats?: AffiliateDashboardStats;
}
