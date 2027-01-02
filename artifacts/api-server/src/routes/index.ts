import { Router, type IRouter } from "express";
import healthRouter from "./health";
import marketplaceRouter from "./marketplace";
import accountRouter from "./account";
import vendorRouter from "./vendor";
import storageRouter from "./storage";
import cartRouter from "./cart";
import adminOpsRouter from "./admin-ops";
import ordersRouter from "./orders";
import engagementRouter from "./engagement";
import vendorOnboardingRouter from "./vendor-onboarding";
import vendorPayoutRouter from "./vendor-payout";
import analyticsRouter from "./analytics";
import financialPolicyRouter from "./financial-policy";
import refundCasesRouter from "./refund-cases";
import vendorDirectTransfersRouter from "./vendor-direct-transfers";
import deliveryRulesRouter from "./delivery-rules";

const router: IRouter = Router();

router.use(healthRouter);
router.use(marketplaceRouter);
router.use(accountRouter);
router.use(vendorRouter);
router.use(storageRouter);
router.use(cartRouter);
router.use(adminOpsRouter);
router.use(ordersRouter);
router.use(engagementRouter);
router.use(vendorOnboardingRouter);
router.use(vendorPayoutRouter);
router.use(analyticsRouter);
router.use(financialPolicyRouter);
router.use(refundCasesRouter);
router.use(vendorDirectTransfersRouter);
router.use(deliveryRulesRouter);

export default router;
