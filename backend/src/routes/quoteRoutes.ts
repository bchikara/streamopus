import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { editorLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import { aiRank, previewQuote, suggestQuotes } from '../controllers/quoteController';
import {
  createQuoteCard, deleteQuoteCard, downloadQuoteCard, getQuoteCard, listQuoteCards, makeQuoteVideo, updateQuoteCard,
} from '../controllers/quoteCardController';

/** Quote cards from a take's lines (controllers/quoteController, quoteCardController). */
const router = Router();

// GET /api/quotes/suggest?recordingId= — the best lines, every sentence, the starting look
router.get('/suggest', protect, suggestQuotes);

// POST /api/quotes/ai-rank — the suggestions reordered by AI (503 while not set up)
router.post('/ai-rank', protect, heavyWorkLimiter, aiRank);

// POST /api/quotes/preview — the card drawn at half size, as a data URL
router.post('/preview', protect, editorLimiter, previewQuote);

// GET /api/quotes?recordingIds=a,b — saved cards for these takes
router.get('/', protect, listQuoteCards);

// POST /api/quotes — save a card and draw its PNG. A read-only account makes nothing new (402, the take's payer, as audiograms).
router.post('/', protect, requireActive('export', PAYER.recordingBody), heavyWorkLimiter, createQuoteCard);

// GET /api/quotes/:id — one card (polled while its video is made)
router.get('/:id', protect, getQuoteCard);

// PATCH /api/quotes/:id — change the text or look; the PNG is drawn again
router.patch('/:id', protect, updateQuoteCard);

// DELETE /api/quotes/:id — the card and its files
router.delete('/:id', protect, deleteQuoteCard);

// POST /api/quotes/:id/video — make the short video of the line
router.post('/:id/video', protect, heavyWorkLimiter, makeQuoteVideo);

// GET /api/quotes/:id/download?kind=png|mp4 — short-lived download link
router.get('/:id/download', protect, downloadQuoteCard);

export default router;
