import { Router, type IRouter } from "express";
import healthRouter from "./health";
import marketplaceRouter from "./marketplace";
import accountRouter from "./account";
import vendorRouter from "./vendor";

const router: IRouter = Router();

router.use(healthRouter);
router.use(marketplaceRouter);
router.use(accountRouter);
router.use(vendorRouter);

export default router;
