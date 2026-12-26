# B Kart — E-Commerce Store (`bkart.shop`)

## Folder Structure
- `frontend/` — Next.js + TypeScript + Tailwind CSS (Flipkart-style White & Yellow theme, Weekly Sale, Product Detail, Cart, Checkout, Razorpay Payment, Seller Admin, Policy pages)
- `backend/` — Express + TypeScript + Firebase Firestore + Razorpay + Automated 7-Day Weekly Sale Cron Engine

## Deploy Frontend on Netlify
1. Connect GitHub repo `strimoflow-ctrl/bkart` to Netlify (`netlify.toml` is already configured with `base = "frontend"`).
2. Add environment variable once backend is hosted:
   - `BACKEND_INTERNAL_URL` = `https://your-backend-url.onrender.com` (or Railway URL)
3. Connect custom domain `bkart.shop` in Netlify Domain Management + BigRock DNS.

## Running Locally

### 1. Backend (`http://localhost:5000`)
```powershell
cd backend
npm install
npm run dev
```

### 2. Frontend (`http://localhost:3000`)
```powershell
cd frontend
npm install
npx next dev -p 3000 -H 0.0.0.0
```
