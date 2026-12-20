import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { createExport, createReviewPreview, getExportSharpness, listExports } from '../controllers/editExportController';
import { createEdit, deleteEdit, duplicateEdit, editBodyLimit, getEdit, getEditDoc, listEdits, saveEdit } from '../controllers/editController';
import { getEditCleanup, getEditShots } from '../controllers/editCleanupController';
import { getEditRetakes, refineEditRetakes } from '../controllers/editRetakesController';
import { syncAngles } from '../controllers/angleSyncController';
import { listAllEdits } from '../controllers/editLibraryController';
import { getSource, imageUpload, uploadImage } from '../controllers/editSourceController';
import { createBinFolder, deleteBinFolder, getBin, listBinShows, moveBinItem, removeBinItem, renameBinFolder, renameBinItem } from '../controllers/mediaBinController';
import { postAssist, postAssistApplied } from '../controllers/editAssistController';
import { editAssistLimiter } from '../middleware/aiTrustLimits';
import { createVersion, deleteVersion, getVersion, listVersions, renameVersion, restoreVersion } from '../controllers/editVersionController';

const router = express.Router();

router.use(protect, editorLimiter);
router.post('/', editBodyLimit, createEdit);
router.get('/', listEdits);
// Before '/:id', so 'all' is never read as an edit id.
router.get('/all', listAllEdits);
router.get('/:id', getEdit);
router.get('/:id/doc', getEditDoc);
router.get('/:id/cleanup', getEditCleanup);
router.get('/:id/shots', getEditShots);
router.get('/:id/retakes', getEditRetakes);
router.post('/:id/retakes/refine', requireActive('ai', PAYER.editParam), refineEditRetakes);
router.post('/:id/angle-sync', syncAngles);
router.post('/:id/assist', editAssistLimiter, requireActive('ai', PAYER.editParam), postAssist);
router.post('/:id/assist/:runId/applied', postAssistApplied);
router.get('/:id/bin', getBin);
router.get('/:id/bin/shows', listBinShows);
router.post('/:id/bin/folders', createBinFolder);
router.patch('/:id/bin/folders/:folderId', renameBinFolder);
router.delete('/:id/bin/folders/:folderId', deleteBinFolder);
router.put('/:id/bin/items/:recordingId/folder', moveBinItem);
router.patch('/:id/bin/items/:recordingId', renameBinItem);
router.delete('/:id/bin/items/:recordingId', removeBinItem);
router.get('/:id/sources/:recordingId', getSource);
router.post('/:id/images', imageUpload, uploadImage);
router.put('/:id', editBodyLimit, saveEdit);
router.post('/:id/duplicate', duplicateEdit);
router.delete('/:id', deleteEdit);
router.post('/:id/exports', requireActive('export', PAYER.editParam), createExport);
// Send for review before exporting: a quick 720p preview render, shared by a review link once ready (services/review/reviewPreview.ts).
router.post('/:id/review-preview', requireActive('export', PAYER.editParam), createReviewPreview);
router.get('/:id/exports', listExports);
router.get('/:id/exports/sharpness', getExportSharpness);
router.get('/:id/versions', listVersions);
router.post('/:id/versions', editBodyLimit, createVersion);
router.get('/:id/versions/:vid', getVersion);
router.patch('/:id/versions/:vid', renameVersion);
router.delete('/:id/versions/:vid', deleteVersion);
router.post('/:id/versions/:vid/restore', restoreVersion);

export default router;
