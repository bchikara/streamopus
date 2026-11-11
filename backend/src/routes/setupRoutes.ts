import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { createSetup, deleteSetup, listSetups, makeDefault, updateSetup, useSetup } from '../controllers/setupController';

const router = express.Router();

router.get('/', protect, listSetups);
router.post('/', protect, createSetup);
router.put('/:id', protect, updateSetup);
router.delete('/:id', protect, deleteSetup);
router.post('/:id/default', protect, makeDefault);
router.post('/:id/use', protect, useSetup);

export default router;
