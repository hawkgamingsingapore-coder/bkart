import BackBar from "@/components/BackBar";

export default function RefundPolicyPage() {
  return (
    <div className="mx-auto max-w-4xl px-3 py-4 sm:px-6 space-y-4">
      <BackBar label="Back" fallbackHref="/" rightText="Refund & Shipping" />
      <div className="rounded-lg bg-white border border-gray-200 p-5 sm:p-8 shadow-card space-y-4 text-sm text-gray-700 leading-relaxed">
        <h1 className="text-xl sm:text-2xl font-black text-bkart-ink">
          Refund, Cancellation &amp; Shipping Policy — B Kart
        </h1>
        <h2 className="text-base font-bold text-bkart-ink">
          Order Cancellation
        </h2>
        <p>
          You can request a cancellation before your order is dispatched by
          contacting our support team with your Order ID.
        </p>
        <h2 className="text-base font-bold text-bkart-ink">
          Returns &amp; Refunds
        </h2>
        <p>
          If you receive a damaged, defective, or wrong item, please share an
          unboxing photo or video within 7 days of delivery. Approved refunds
          are processed back to your original payment method (UPI/Bank/Card)
          within 5–7 business days.
        </p>
        <h2 className="text-base font-bold text-bkart-ink">
          Shipping Timeline
        </h2>
        <p>
          B Kart offers free delivery across India. Standard delivery time is
          3–7 business days from order confirmation.
        </p>
      </div>
    </div>
  );
}
