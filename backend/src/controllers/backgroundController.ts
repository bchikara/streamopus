import { Request, Response } from 'express';
import { mkdir } from 'fs/promises';
import { createWriteStream } from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import Background from '../models/Background';
import { logger } from '../utils/logger';

export const listBackgrounds = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    const backgrounds = await Background.find({ userId: new mongoose.Types.ObjectId(userId) })
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, data: backgrounds });
  } catch (error) {
    logger.error('Failed to fetch backgrounds:', error as Error);
    res.status(500).json({ success: false, message: 'Failed to fetch backgrounds' });
  }
};

export const uploadBackground = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;

    if (!req.file) {
      res.status(400).json({ success: false, message: 'No file uploaded' });
      return;
    }

    const uploadsDir = path.join(process.cwd(), 'uploads', 'backgrounds');
    await mkdir(uploadsDir, { recursive: true });

    const ext = path.extname(req.file.originalname);
    const filename = `${userId}-${Date.now()}${ext}`;
    const filePath = path.join(uploadsDir, filename);

    await new Promise<void>((resolve, reject) => {
      const ws = createWriteStream(filePath);
      ws.write(req.file!.buffer);
      ws.end();
      ws.on('finish', resolve);
      ws.on('error', reject);
    });

    const url = `/uploads/backgrounds/${filename}`;
    const name = req.body.name || req.file.originalname;

    const background = await Background.create({ userId: new mongoose.Types.ObjectId(userId), url, name });

    logger.debug('Background uploaded via REST', { userId, name });
    res.status(201).json({ success: true, data: background });
  } catch (error) {
    logger.error('Failed to upload background:', error as Error);
    res.status(500).json({ success: false, message: 'Failed to upload background' });
  }
};

export const deleteBackground = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.userId;
    const background = await Background.findOne({
      _id: req.params.id,
      userId: new mongoose.Types.ObjectId(userId),
    });

    if (!background) {
      res.status(404).json({ success: false, message: 'Background not found' });
      return;
    }

    await Background.findByIdAndDelete(req.params.id);
    logger.debug('Background deleted via REST', { id: req.params.id, userId });
    res.json({ success: true });
  } catch (error) {
    logger.error('Failed to delete background:', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete background' });
  }
};
