import fs from 'fs/promises';
import os from 'os';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { paymentsConfig, SELLING_NOT_SET_UP } from '../config/payments';
import { moneyEnv } from '../config/moneyEnv';
import { StripeError } from '../services/billing/stripeApi';
import { NotSetUpError } from '../services/payments/payoutAccounts';
import { createFileProduct, createVideoProduct, deleteProduct, productsOf, sourcesOf, updateProduct } from '../services/money/products';
import { downloadLink, emailPurchaseLinks, publicProduct, purchasesOf, purchaseView, refundPurchaseOf, startPurchase, watchLink } from '../services/money/purchases';
import { revenueCsv, revenueOf } from '../services/money/revenue';
import { readRange } from '../utils/payments/revenueRules';
import { logger } from '../utils/logger';

/**
 * Products, pay-per-view and revenue over REST (/api/money). The creator's
 * side needs a signed-in full account and acts on their own rows only; the
 * buyer's side is a product page and the buyer's own key. Prices always come
 * from the stored product; files are checked by their bytes, and only ever
 * leave as short-lived signed links.
 */

const me = (req: Request): string => String(req.user?.userId);
const body = (req: Request): Record<string, unknown> => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {});
const refuse = (res: Response, status: number, message: string) => res.status(status).json({ success: false, message });

function failed(res: Response, what: string, e: unknown): void {
  if (e instanceof NotSetUpError) { res.status(503).json({ success: false, code: 'not-set-up', message: `${SELLING_NOT_SET_UP}.` }); return; }
  if (e instanceof StripeError) {
    logger.warn(what, { status: e.status, code: e.code, error: e.message });
    res.status(502).json({ success: false, message: 'Stripe did not accept that. Try again in a minute.' });
    return;
  }
  logger.error(what, e as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

const guard = (what: string, fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response): Promise<void> => {
  try { await fn(req, res); } catch (e) { failed(res, what, e); }
};

const upload = multer({
  storage: multer.diskStorage({ destination: os.tmpdir(), filename: (_req, _f, cb) => cb(null, `cue-product-${Date.now()}-${Math.random().toString(36).slice(2)}`) }),
  limits: { fileSize: moneyEnv.PRODUCT_FILE_MAX_MB * 1024 * 1024, files: 1, fields: 4, fieldSize: 8192 },
}).single('file');

/** Multipart `file` (one) and `product` (JSON text); size refused while it streams. */
export function productUpload(req: Request, res: Response, next: NextFunction): void {
  upload(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') { refuse(res, 413, `Files can be up to ${moneyEnv.PRODUCT_FILE_MAX_MB} MB.`); return; }
    if (error) { refuse(res, 400, 'Choose one file.'); return; }
    next();
  });
}

function productFields(req: Request): unknown {
  const raw = body(req).product;
  if (typeof raw !== 'string') return null;
  try { return JSON.parse(raw) as unknown; } catch { return null; }
}

/** POST /api/money/products (multipart) */
export const postFileProduct = async (req: Request, res: Response): Promise<void> => {
  try {
    const out = await createFileProduct(me(req), productFields(req), req.file ? { path: req.file.path, originalname: req.file.originalname, size: req.file.size } : undefined);
    if (!out.ok) { refuse(res, out.status, out.message); return; }
    res.status(201).json({ success: true, product: out.value });
  } catch (e) {
    failed(res, 'Product upload failed', e);
  } finally {
    if (req.file?.path) await fs.rm(req.file.path, { force: true }).catch(() => undefined);
  }
};

/** POST /api/money/products/video {source, title, description, price, currency} */
export const postVideoProduct = guard('Pay-per-view create failed', async (req, res) => {
  const out = await createVideoProduct(me(req), req.body);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.status(201).json({ success: true, product: out.value });
});

/** GET /api/money/products */
export const getProducts = guard('Products read failed', async (req, res) => {
  const cfg = await paymentsConfig();
  res.json({ success: true, products: await productsOf(me(req)), maxFileMb: moneyEnv.PRODUCT_FILE_MAX_MB, feePercent: cfg.productFeePercent ?? 5 });
});

/** GET /api/money/products/sources: replays and exports that can be sold to watch. */
export const getProductSources = guard('Product sources read failed', async (req, res) => { res.json({ success: true, sources: await sourcesOf(me(req)) }); });

/** PATCH /api/money/products/:id */
export const patchProduct = guard('Product save failed', async (req, res) => {
  const out = await updateProduct(me(req), String(req.params.id), req.body);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true, product: out.value });
});

/** DELETE /api/money/products/:id (never sold only) */
export const removeProduct = guard('Product delete failed', async (req, res) => {
  const out = await deleteProduct(me(req), String(req.params.id));
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true });
});

/** GET /api/money/purchases */
export const getPurchases = guard('Purchases read failed', async (req, res) => { res.json({ success: true, purchases: await purchasesOf(me(req)) }); });

/** POST /api/money/purchases/:id/refund */
export const postPurchaseRefund = guard('Purchase refund failed', async (req, res) => {
  const out = await refundPurchaseOf(me(req), String(req.params.id));
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.json({ success: true, refund: out.value });
});

/** GET /api/money/public/products/:publicId */
export const getPublicProduct = guard('Product page read failed', async (req, res) => {
  const p = await publicProduct(req.params.publicId);
  if (!p) { refuse(res, 404, 'This product is not for sale.'); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, product: p });
});

/** POST /api/money/public/products/:publicId/buy {email} -> {url, key} */
export const postBuy = guard('Purchase start failed', async (req, res) => {
  const out = await startPurchase(req.params.publicId, body(req));
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, url: out.url, key: out.key });
});

/** POST /api/money/public/products/:publicId/links {email}: always the same answer. */
export const postPurchaseLinks = guard('Purchase links failed', async (req, res) => {
  await emailPurchaseLinks(req.params.publicId, body(req).email);
  res.json({ success: true, message: 'If that address bought from this creator, its links are on the way.' });
});

/** GET /api/money/purchase/:key */
export const getPurchase = guard('Purchase page read failed', async (req, res) => {
  const view = await purchaseView(req.params.key);
  if (!view) { refuse(res, 404, 'This link does not work.'); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, purchase: view });
});

/** POST /api/money/purchase/:key/download -> {url, left} */
export const postDownload = guard('Download link failed', async (req, res) => {
  const out = await downloadLink(req.params.key);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, ...out.value });
});

/** POST /api/money/purchase/:key/watch -> {url, expiresIn} */
export const postWatch = guard('Watch link failed', async (req, res) => {
  const out = await watchLink(req.params.key);
  if (!out.ok) { refuse(res, out.status, out.message); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, ...out.value });
});

/** GET /api/money/revenue?from=&to= */
export const getRevenue = guard('Revenue read failed', async (req, res) => {
  const r = readRange({ from: req.query.from, to: req.query.to }, Date.now());
  if (typeof r === 'string') { refuse(res, 400, r); return; }
  res.json({ success: true, revenue: await revenueOf(me(req), r) });
});

/** GET /api/money/revenue.csv?from=&to= */
export const getRevenueCsv = guard('Revenue export failed', async (req, res) => {
  const r = readRange({ from: req.query.from, to: req.query.to }, Date.now());
  if (typeof r === 'string') { refuse(res, 400, r); return; }
  const day = (t: number) => new Date(t).toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="cue-revenue-${day(r.from)}-to-${day(r.to)}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`﻿${await revenueCsv(me(req), r)}`);
});
