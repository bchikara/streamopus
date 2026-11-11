import express from 'express';
import { contactLimiter } from '../middleware/rateLimit';
import { submitContact } from '../controllers/contactController';

const router = express.Router();

router.post('/', contactLimiter, submitContact);

export default router;
