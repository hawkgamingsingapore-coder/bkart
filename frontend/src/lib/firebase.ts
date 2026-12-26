import { getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app = getApps().find((a) => a.name === "[DEFAULT]") || initializeApp(firebaseConfig);

// Isolated Firebase Auth instance for /partner (Email & Password ONLY — never shares Store Google/Gmail session)
const PARTNER_APP_NAME = "bkart-partner-portal";
const partnerApp =
  getApps().find((a) => a.name === PARTNER_APP_NAME) ||
  initializeApp(firebaseConfig, PARTNER_APP_NAME);

export const auth = getAuth(app);
export const partnerAuth = getAuth(partnerApp);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });
