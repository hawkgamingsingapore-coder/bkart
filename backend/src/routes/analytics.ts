import { Request, Response, Router } from "express";
import { analyticsRateLimit, getClientIp } from "../middleware/security";
import { emitAdminEvent, pushLiveTick } from "../services/adminLiveHub";
import { recordStoreVisit } from "../services/visitorAnalytics";

const router = Router();

router.post("/visit", analyticsRateLimit, async (req: Request, res: Response) => {
  try {
    const visitorId = req.body?.visitorId ? String(req.body.visitorId) : "";
    const path = req.body?.path ? String(req.body.path) : "/";
    const ip = getClientIp(req);
    const userAgent = String(req.headers["user-agent"] || "");

    // Skip obvious automated bots/crawlers from inflating unique visitor counts
    if (/bot|crawler|spider|preview|whatsapp|telegrambot|facebookexternalhit/i.test(userAgent)) {
      res.json({ ok: true, counted: false });
      return;
    }

    const result = await recordStoreVisit({
      visitorId,
      ip,
      userAgent,
      path,
    });

    if (result.counted) {
      emitAdminEvent({
        kind: "VISITOR",
        title: "New Unique Visitor",
        detail: `Browsing ${path} • Live Now: ${result.summary.liveNow}`,
      });
    } else if (path.startsWith("/checkout") || path.startsWith("/payment")) {
      emitAdminEvent({
        kind: "VISITOR",
        title: path.startsWith("/payment") ? "Customer on Payment Page" : "Customer on Checkout",
        detail: `${path} • Live Now: ${result.summary.liveNow}`,
      });
    } else {
      void pushLiveTick();
    }

    res.json({
      ok: true,
      counted: result.counted,
    });
  } catch (error) {
    console.error("[Analytics POST /visit]", error);
    res.status(500).json({ ok: false });
  }
});

export default router;
