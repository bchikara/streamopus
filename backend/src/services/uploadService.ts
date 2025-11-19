import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';

// Upload directories
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const AUDIO_DIR = path.join(UPLOADS_DIR, 'audio');
const VIDEO_DIR = path.join(UPLOADS_DIR, 'video');
const IMAGE_DIR = path.join(UPLOADS_DIR, 'images');

// Ensure upload directories exist
function ensureUploadDirectories(): void {
  [UPLOADS_DIR, AUDIO_DIR, VIDEO_DIR, IMAGE_DIR].forEach(dir => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });
}

// File type validation
export const ALLOWED_FILE_TYPES = {
  image: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'],
  audio: ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'],
  video: ['.mp4', '.mov', '.avi', '.webm', '.mkv', '.m4v'],
};

// File size limits (in bytes)
export const FILE_SIZE_LIMITS = {
  image: 10 * 1024 * 1024, // 10MB
  audio: 100 * 1024 * 1024, // 100MB
  video: 500 * 1024 * 1024, // 500MB
};

/**
 * Get file type from extension
 */
export function getFileType(filename: string): 'image' | 'audio' | 'video' | null {
  const ext = path.extname(filename).toLowerCase();

  if (ALLOWED_FILE_TYPES.image.includes(ext)) return 'image';
  if (ALLOWED_FILE_TYPES.audio.includes(ext)) return 'audio';
  if (ALLOWED_FILE_TYPES.video.includes(ext)) return 'video';

  return null;
}

/**
 * Validate file type
 */
export function isValidFileType(filename: string): boolean {
  return getFileType(filename) !== null;
}

/**
 * Get upload directory based on file type
 */
function getUploadDir(fileType: 'image' | 'audio' | 'video'): string {
  switch (fileType) {
    case 'image':
      return IMAGE_DIR;
    case 'audio':
      return AUDIO_DIR;
    case 'video':
      return VIDEO_DIR;
  }
}

/**
 * Multer storage configuration
 */
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    ensureUploadDirectories();

    const fileType = getFileType(file.originalname);
    if (!fileType) {
      return cb(new Error('Invalid file type'), '');
    }

    const uploadDir = getUploadDir(fileType);
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const fileType = getFileType(file.originalname);
    const ext = path.extname(file.originalname);
    const uniqueId = uuidv4();
    const filename = `${fileType}_${uniqueId}${ext}`;
    cb(null, filename);
  },
});

/**
 * Multer file filter
 */
const fileFilter = (req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const fileType = getFileType(file.originalname);

  if (!fileType) {
    return cb(new Error('Invalid file type. Only images, audio, and video files are allowed.'));
  }

  cb(null, true);
};

/**
 * Multer upload configuration (disk storage for regular uploads)
 */
export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: Math.max(...Object.values(FILE_SIZE_LIMITS)), // Use largest limit
  },
});

/**
 * Multer memory storage for chunk uploads (no disk storage needed)
 * Chunks are uploaded directly to R2, so we keep them in memory
 */
export const chunkUpload = multer({
  storage: multer.memoryStorage(), // Store in memory as Buffer
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB per chunk
  },
});

/**
 * Upload result interface
 */
export interface UploadResult {
  success: boolean;
  message: string;
  file?: {
    filename: string;
    originalName: string;
    path: string;
    size: number;
    type: 'image' | 'audio' | 'video';
    mimeType: string;
  };
}

/**
 * Process uploaded file and return metadata
 */
export function processUploadedFile(file: Express.Multer.File): UploadResult {
  try {
    const fileType = getFileType(file.originalname);

    if (!fileType) {
      return {
        success: false,
        message: 'Invalid file type',
      };
    }

    // Get relative path from uploads directory
    const relativePath = path.relative(UPLOADS_DIR, file.path);

    return {
      success: true,
      message: 'File uploaded successfully',
      file: {
        filename: file.filename,
        originalName: file.originalname,
        path: relativePath,
        size: file.size,
        type: fileType,
        mimeType: file.mimetype,
      },
    };
  } catch (error: any) {
    return {
      success: false,
      message: error.message || 'Failed to process uploaded file',
    };
  }
}

/**
 * Delete uploaded file
 */
export async function deleteUploadedFile(filePath: string): Promise<boolean> {
  try {
    const fullPath = path.join(UPLOADS_DIR, filePath);

    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
      return true;
    }

    return false;
  } catch (error) {
    console.error('Error deleting file:', error);
    return false;
  }
}

/**
 * Get file info
 */
export async function getUploadedFileInfo(filePath: string): Promise<{
  exists: boolean;
  size?: number;
  type?: 'image' | 'audio' | 'video';
}> {
  try {
    const fullPath = path.join(UPLOADS_DIR, filePath);

    if (!fs.existsSync(fullPath)) {
      return { exists: false };
    }

    const stats = fs.statSync(fullPath);
    const fileType = getFileType(filePath);

    return {
      exists: true,
      size: stats.size,
      type: fileType || undefined,
    };
  } catch (error) {
    return { exists: false };
  }
}
