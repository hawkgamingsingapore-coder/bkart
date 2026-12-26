import { Request, Response, Router } from "express";
import { AuthenticatedRequest, requireFirebaseAuth } from "../middleware/auth";
import {
  affiliateClickRateLimit,
  affiliateWriteRateLimit,
  getClientIp,
} from "../middleware/security";
import { emitAdminEvent } from "../services/adminLiveHub";
import { listOrders } from "../services/dataStore";
import {
  buildSuggestedCode,
  computeAffiliateStats,
  createAffiliatePayoutRequest,
  DEFAULT_AFFILIATE_RATE,
  getAffiliateByUid,
  MAX_PAYOUT_AMOUNT,
  MIN_PAYOUT_AMOUNT,
  registerOrUpdateAffiliate,
  trackAffiliateClick,
} from "../services/affiliates";

const router = Router();

router.post("/track-click", affiliateClickRateLimit, async (req: Request, res: Response) => {
  try {
    const code = String(req.body?.code ?? "").trim();
    if (!code) {
      res.status(400).json({ counted: false });
      return;
    }
    const ip = getClientIp(req);
    const result = await trackAffiliateClick(code, ip);
    if (result.counted) {
      emitAdminEvent({
        kind: "AFFILIATE",
        title: `Referral Click (?ref=${code})`,
        detail: "Unique partner link visit recorded",
      });
    }
    res.json(result);
  } catch {
    res.json({ counted: false });
  }
});

router.get("/me", requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const profile = await getAffiliateByUid(req.user!.uid);
    if (!profile) {
      res.json({
        registered: false,
        commissionRatePercent: Math.round(DEFAULT_AFFILIATE_RATE * 100),
        minPayoutAmount: MIN_PAYOUT_AMOUNT,
        maxPayoutAmount: MAX_PAYOUT_AMOUNT,
        suggestedCode: buildSuggestedCode(req.user!.displayName, req.user!.email, req.user!.uid),
      });
      return;
    }

    const orders = await listOrders();
    const stats = computeAffiliateStats(profile, orders);
    res.json({
      registered: true,
      profile,
      stats,
    });
  } catch (error) {
    console.error("[Affiliates GET /me]", error);
    res.status(500).json({ error: "Failed to load partner dashboard." });
  }
});

router.post("/register", affiliateWriteRateLimit, requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const result = await registerOrUpdateAffiliate(req.user!, {
      fullName: req.body?.fullName,
      code: req.body?.code,
      channelName: req.body?.channelName !== undefined ? String(req.body.channelName) : undefined,
      telegramHandle: req.body?.telegramHandle,
      payoutUpiId: req.body?.payoutUpiId !== undefined ? String(req.body.payoutUpiId) : undefined,
    });
    if (result.error || !result.profile) {
      res.status(result.status || 400).json({ error: result.error || "Registration failed." });
      return;
    }

    const orders = await listOrders();
    const stats = computeAffiliateStats(result.profile, orders);
    emitAdminEvent({
      kind: "AFFILIATE",
      title: `New Partner Registered (${result.profile.channelName})`,
      detail: `Code: ?ref=${result.profile.code}`,
    });
    res.status(201).json({
      registered: true,
      profile: result.profile,
      stats,
    });
  } catch (error) {
    console.error("[Affiliates POST /register]", error);
    res.status(500).json({ error: "Failed to register partner account." });
  }
});

router.put("/me", affiliateWriteRateLimit, requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const existing = await getAffiliateByUid(req.user!.uid);
    if (!existing) {
      res.status(404).json({ error: "Partner profile not found." });
      return;
    }

    const result = await registerOrUpdateAffiliate(req.user!, {
      fullName: req.body?.fullName ?? existing.displayName ?? "",
      code: req.body?.code ?? existing.code,
      channelName: String(req.body?.channelName ?? existing.channelName),
      telegramHandle: req.body?.telegramHandle ?? existing.telegramHandle ?? "",
      payoutUpiId: String(req.body?.payoutUpiId ?? existing.payoutUpiId),
    });
    if (result.error || !result.profile) {
      res.status(result.status || 400).json({ error: result.error || "Update failed." });
      return;
    }

    const orders = await listOrders();
    const stats = computeAffiliateStats(result.profile, orders);
    res.json({
      registered: true,
      profile: result.profile,
      stats,
    });
  } catch (error) {
    console.error("[Affiliates PUT /me]", error);
    res.status(500).json({ error: "Failed to update partner profile." });
  }
});

router.post("/payout-request", affiliateWriteRateLimit, requireFirebaseAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const orders = await listOrders();
    const rawAmount = req.body?.amount;
    const result = await createAffiliatePayoutRequest(req.user!.uid, orders, {
      upiId: req.body?.upiId ? String(req.body.upiId) : undefined,
      amount:
        rawAmount !== undefined && rawAmount !== null && String(rawAmount).trim() !== ""
          ? Number(rawAmount)
          : undefined,
    });
    if (result.error || !result.profile) {
      res.status(result.status || 400).json({ error: result.error || "Payout request failed." });
      return;
    }

    const stats = computeAffiliateStats(result.profile, orders);
    emitAdminEvent({
      kind: "AFFILIATE",
      title: `Partner Payout Request (${result.profile.channelName})`,
      detail: `UPI: ${result.request?.upiId || result.profile.payoutUpiId}`,
      amount: result.request?.amount || 0,
    });
    res.status(201).json({
      registered: true,
      profile: result.profile,
      stats,
      request: result.request,
    });
  } catch (error) {
    console.error("[Affiliates POST /payout-request]", error);
    res.status(500).json({ error: "Failed to create payout request." });
  }
});

export default router;
