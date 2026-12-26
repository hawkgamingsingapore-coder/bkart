import BackBar from "@/components/BackBar";
import { Mail, MapPin, Phone } from "lucide-react";

export default function ContactPage() {
  return (
    <div className="mx-auto max-w-4xl px-3 py-4 sm:px-6 space-y-4">
      <BackBar label="Back" fallbackHref="/" rightText="Contact Us" />
      <div className="rounded-lg bg-white border border-gray-200 p-5 sm:p-8 shadow-card space-y-4 text-sm text-gray-700">
        <h1 className="text-xl sm:text-2xl font-black text-bkart-ink">
          Contact Us — B Kart
        </h1>
        <p>
          Need help with your order, payment, or delivery? Reach out to B Kart
          Customer Support:
        </p>
        <div className="space-y-3 pt-2">
          <div className="flex items-center gap-2.5">
            <Mail className="h-4 w-4 text-bkart-amber shrink-0" />
            <span>support@bkart.shop</span>
          </div>
          <div className="flex items-center gap-2.5">
            <Phone className="h-4 w-4 text-bkart-amber shrink-0" />
            <span>Customer Support Hours: Mon–Sat, 10:00 AM – 6:00 PM IST</span>
          </div>
          <div className="flex items-center gap-2.5">
            <MapPin className="h-4 w-4 text-bkart-amber shrink-0" />
            <span>B Kart Online Store, India</span>
          </div>
        </div>
      </div>
    </div>
  );
}
