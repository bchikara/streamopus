import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import {
  memberJoinLimiter, memberLinkLimiter, memberPageLimiter, moneyPublicLimiter, moneyWriteLimiter, productUploadLimiter, purchaseLinkLimiter,
  purchasePageLimiter, purchaseStartLimiter, tipStartLimiter,
} from '../middleware/moneyLimits';
import {
  getCreatorPage, getMember, getMembers, getSettings, getTiers, getTips, patchSettings, patchTier, postJoin, postMemberCancel,
  postMemberKeep, postMemberLink, postMemberPortal, postMemberWatch, postTier, postTip, postTipRefund,
} from '../controllers/moneyController';
import {
  getProducts, getProductSources, getPublicProduct, getPurchase, getPurchases, getRevenue, getRevenueCsv, patchProduct, postBuy, postDownload,
  postFileProduct, postPurchaseLinks, postPurchaseRefund, postVideoProduct, postWatch, productUpload, removeProduct,
} from '../controllers/productController';
import { getDeals, patchDeal, postDeal, removeDeal } from '../controllers/sponsorController';

/** Tips and memberships (/api/money; mon-tips, mon-memberships). Connect events arrive on /api/payments/webhook. */
const router = express.Router();

const own = [protect, fullAccountOnly, moneyWriteLimiter];
router.get('/settings', ...own, getSettings);
router.patch('/settings', ...own, patchSettings);
router.get('/tips', ...own, getTips);
router.post('/tips/:id/refund', ...own, postTipRefund);
router.get('/tiers', ...own, getTiers);
router.post('/tiers', ...own, postTier);
router.patch('/tiers/:id', ...own, patchTier);
router.get('/members', ...own, getMembers);

// Products, pay-per-view and revenue (mon-digital-products-ppv, ana-revenue-reports).
router.get('/products', ...own, getProducts);
router.get('/products/sources', ...own, getProductSources);
router.post('/products', protect, fullAccountOnly, productUploadLimiter, productUpload, postFileProduct);
router.post('/products/video', ...own, postVideoProduct);
router.patch('/products/:id', ...own, patchProduct);
router.delete('/products/:id', ...own, removeProduct);
router.get('/purchases', ...own, getPurchases);
router.post('/purchases/:id/refund', ...own, postPurchaseRefund);
router.get('/revenue', ...own, getRevenue);
router.get('/revenue.csv', ...own, getRevenueCsv);
// Sponsor deals (mon-sponsorship).
router.get('/sponsors', ...own, getDeals);
router.post('/sponsors', ...own, postDeal);
router.patch('/sponsors/:id', ...own, patchDeal);
router.delete('/sponsors/:id', ...own, removeDeal);
router.get('/public/products/:publicId', moneyPublicLimiter, getPublicProduct);
router.post('/public/products/:publicId/buy', purchaseStartLimiter, postBuy);
router.post('/public/products/:publicId/links', purchaseLinkLimiter, postPurchaseLinks);
router.get('/purchase/:key', purchasePageLimiter, getPurchase);
router.post('/purchase/:key/download', purchasePageLimiter, postDownload);
router.post('/purchase/:key/watch', purchasePageLimiter, postWatch);

router.post('/public/link', memberLinkLimiter, postMemberLink);
router.get('/public/:publicId', moneyPublicLimiter, getCreatorPage);
router.post('/public/:publicId/tips', tipStartLimiter, postTip);
router.post('/public/:publicId/members', memberJoinLimiter, postJoin);

router.get('/member/:key', memberPageLimiter, getMember);
router.post('/member/:key/cancel', memberPageLimiter, postMemberCancel);
router.post('/member/:key/keep', memberPageLimiter, postMemberKeep);
router.post('/member/:key/portal', memberPageLimiter, postMemberPortal);
router.post('/member/:key/watch/:publicId', memberPageLimiter, postMemberWatch);

export default router;
