import BackBar from "@/components/BackBar";

export default function TermsPage() {
  return (
    <div className="mx-auto max-w-4xl px-3 py-4 sm:px-6 space-y-4">
      <BackBar label="Back" fallbackHref="/" rightText="Terms & Conditions" />
      <div className="rounded-lg bg-white border border-gray-200 p-5 sm:p-8 shadow-card space-y-4 text-sm text-gray-700 leading-relaxed">
        <h1 className="text-xl sm:text-2xl font-black text-bkart-ink">
          Terms &amp; Conditions — B Kart
        </h1>
        <p>
          By accessing and placing orders on <strong>B Kart</strong>{" "}
          (bkart.shop), you agree to the terms outlined below.
        </p>
        <h2 className="text-base font-bold text-bkart-ink">
          Pricing &amp; Weekly Sale
        </h2>
        <p>
          Weekly Sale discounts apply for a limited promotional period (7 days
          from launch) after which items return to their standard store price.
          All prices are listed in Indian Rupees (INR).
        </p>
        <h2 className="text-base font-bold text-bkart-ink">
          Orders &amp; Cash on Delivery
        </h2>
        <p>
          Orders placed with Cash on Delivery require a flat ₹108 advance
          booking payment online, which is deducted from the total product
          price. The remaining balance is payable at the time of delivery.
        </p>
        <h2 className="text-base font-bold text-bkart-ink">Shipping</h2>
        <p>
          Orders are dispatched within 1–2 business days and delivered within
          3–7 business days depending on your pincode.
        </p>
      </div>
    </div>
  );
}
