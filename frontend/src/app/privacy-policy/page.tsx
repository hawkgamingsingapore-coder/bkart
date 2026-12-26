import BackBar from "@/components/BackBar";

export default function PrivacyPolicyPage() {
  return (
    <div className="mx-auto max-w-4xl px-3 py-4 sm:px-6 space-y-4">
      <BackBar label="Back" fallbackHref="/" rightText="Privacy Policy" />
      <div className="rounded-lg bg-white border border-gray-200 p-5 sm:p-8 shadow-card space-y-4 text-sm text-gray-700 leading-relaxed">
        <h1 className="text-xl sm:text-2xl font-black text-bkart-ink">
          Privacy Policy — B Kart
        </h1>
        <p>
          At <strong>B Kart</strong> (bkart.shop), we respect your privacy and
          protect the personal information you provide when placing an order.
        </p>
        <h2 className="text-base font-bold text-bkart-ink">
          Information We Collect
        </h2>
        <p>
          We collect your name, delivery address, mobile number, and optional
          email solely to process orders, arrange shipping, and provide order
          updates.
        </p>
        <h2 className="text-base font-bold text-bkart-ink">
          Payments &amp; Security
        </h2>
        <p>
          All online payments (UPI, PhonePe, Google Pay, Paytm, Cards, Netbanking)
          are processed securely through verified &amp; encrypted payment gateways. B
          Kart does not store your card, PIN, or banking credentials on our servers.
        </p>
        <h2 className="text-base font-bold text-bkart-ink">Contact</h2>
        <p>
          For any privacy-related requests, please reach out via our Contact Us
          page.
        </p>
      </div>
    </div>
  );
}
