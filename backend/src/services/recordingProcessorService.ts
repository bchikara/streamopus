import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';
import mongoose from 'mongoose';
import { Chunk, IChunk } from '../models/Chunk';
import { Track, ITrack } from '../models/Track';
import { ProcessingJob, IProcessingJob } from '../models/ProcessingJob';
import { Recording } from '../models/Project';
import Participant from '../models/Participant';
import { WaveformChunk } from '../models/WaveformChunk';

const execAsync = promisify(exec);

// Debug R2 configuration
console.log('🔧 R2 Configuration:', {
  endpoint: process.env.R2_ENDPOINT,
  region: process.env.R2_REGION,
  bucket: process.env.R2_BUCKET_NAME,
  hasAccessKey: !!process.env.R2_ACCESS_KEY_ID,
  hasSecretKey: !!process.env.R2_SECRET_ACCESS_KEY,
});

// Initialize S3 client for R2/S3
const s3Client = new S3Client({
  region: 'us-east-1', // Use standard region for R2 (not 'auto')
  endpoint: process.env.R2_ENDPOINT,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  },
  forcePathStyle: true, // Required for Cloudflare R2 - prevents bucket.s3.region.amazonaws.com URLs
  requestHandler: {
    connectionTimeout: 30000, // 30 seconds to establish connection
    requestTimeout: 120000, // 2 minutes for entire download
  },
  maxAttempts: 3, // Retry failed requests up to 3 times
});

const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'opus-recordings';

// Get Track URL for playback
// Returns backend proxy URL that streams from R2
// This avoids needing to enable public R2 access and provides authentication
function getTrackUrl(trackId: string): string {
  // Use backend streaming proxy
  // Format: /api/stream/track/:trackId
  // Frontend will prepend backend URL
  return `/api/stream/track/${trackId}`;
}

export interface ChunkMetadata {
  chunkId: string;
  participantId: string;
  streamType: 'camera' | 'screen' | 'audio';
  timestamp: number;
}

export class RecordingProcessorService {
  /**
   * Validate chunk file integrity
   */
  static async validateChunk(chunkPath: string): Promise<{ valid: boolean; error?: string; size?: number }> {
    try {
      // Check if file exists
      if (!fs.existsSync(chunkPath)) {
        return { valid: false, error: 'File does not exist' };
      }

      // Check file size (should be > 0 and < 500MB)
      const stats = fs.statSync(chunkPath);
      if (stats.size === 0) {
        return { valid: false, error: 'File is empty (0 bytes)', size: 0 };
      }
      if (stats.size > 500 * 1024 * 1024) {
        return { valid: false, error: 'File too large (>500MB)', size: stats.size };
      }

      // RELAXED VALIDATION:
      // MediaRecorder with timeslice creates chunks where:
      // - First chunk (chunk_0): Has full EBML/WebM header (playable standalone)
      // - Subsequent chunks: Are WebM "cluster" data without header (NOT playable standalone)
      //
      // This is NORMAL behavior for WebM streaming! Chunks will be concatenated by FFmpeg.
      // We only validate that:
      // 1. File exists and has reasonable size
      // 2. File starts with valid WebM/binary data (not text/HTML error)
      // 3. ✅ NEW: Video chunks must be >= 500KB (filter out corrupted tiny chunks)

      // Read first few bytes to check it's binary data (not an error page)
      const buffer = Buffer.alloc(100);
      const fd = fs.openSync(chunkPath, 'r');
      const bytesRead = fs.readSync(fd, buffer, 0, 100, 0);
      fs.closeSync(fd);

      // Check if it looks like binary data (WebM chunks can start with various bytes)
      // Reject if it looks like HTML/text error (starts with <!DOCTYPE, <html, etc.)
      const headerStr = buffer.slice(0, bytesRead).toString('utf8', 0, Math.min(20, bytesRead));
      if (headerStr.includes('<!DOCTYPE') || headerStr.includes('<html') || headerStr.includes('Error')) {
        return { valid: false, error: 'File appears to be HTML/text error, not WebM data', size: stats.size };
      }

      // ✅ FIX #11: Filter out corrupted tiny video chunks
      // Video chunks (camera/screen) should be >= 500KB for 10-second recordings
      // Audio chunks can be smaller (typically 200-300KB)
      const isVideoChunk = chunkPath.includes('/camera/') || chunkPath.includes('/screen/');
      const MIN_VIDEO_CHUNK_SIZE = 500 * 1024; // 500KB

      if (isVideoChunk && stats.size < MIN_VIDEO_CHUNK_SIZE) {
        return {
          valid: false,
          error: `Video chunk too small (${Math.round(stats.size / 1024)}KB < ${MIN_VIDEO_CHUNK_SIZE / 1024}KB) - likely corrupted`,
          size: stats.size
        };
      }

      // Accept chunk if it has reasonable size and binary content
      // FFmpeg will handle concatenation of WebM clusters
      return { valid: true, size: stats.size };

    } catch (error) {
      return { valid: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
  }

  /**
   * Download a single chunk from R2 using Chunk document
   * ✅ PHASE 2: Query Chunk collection for R2 keys (don't reconstruct)
   */
  static async downloadChunk(chunk: IChunk): Promise<string> {
    try {
      // ✅ Use R2 key from Chunk document (not reconstructed)
      const key = chunk.s3Key;
      const bucket = chunk.s3Bucket;

      console.log(`📥 Downloading chunk from R2: ${key}`);

      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: key,
      });

      const response = await s3Client.send(command);

      if (!response.Body) {
        throw new Error(`No body in response for chunk: ${chunk._id}`);
      }

      // Create temp directory
      const tempDir = path.join(process.cwd(), 'temp', 'chunks');
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }

      // Save chunk to temp file
      const tempFilePath = path.join(tempDir, `${chunk._id}.webm`);
      const writeStream = fs.createWriteStream(tempFilePath);

      // Convert Body to Node.js readable stream
      const readable = response.Body as Readable;

      await new Promise<void>((resolve, reject) => {
        readable.pipe(writeStream);
        writeStream.on('finish', () => resolve());
        writeStream.on('error', reject);
      });

      console.log(`✅ Chunk downloaded: ${tempFilePath}`);
      return tempFilePath;
    } catch (error) {
      console.error(`❌ Failed to download chunk ${chunk._id}:`, error);
      throw error;
    }
  }

  /**
   * Download all chunks from R2 using Chunk documents
   * ✅ PHASE 2: Uses Chunk collection (not chunkIds array)
   */
  static async downloadAllChunks(
    chunks: IChunk[],
    onProgress?: (downloaded: number, total: number) => void
  ): Promise<{ chunkPaths: string[]; chunkDocs: IChunk[] }> {
    console.log(`\n📦 Downloading ${chunks.length} chunks from R2...`);

    const chunkPaths: string[] = [];
    const validChunkDocs: IChunk[] = [];

    // Sort chunks by chunkIndex to ensure proper order
    const sortedChunks = chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);

    for (let i = 0; i < sortedChunks.length; i++) {
      const chunk = sortedChunks[i];
      try {
        const chunkPath = await this.downloadChunk(chunk);

        // Validate chunk integrity
        const validation = await this.validateChunk(chunkPath);
        if (!validation.valid) {
          console.error(`❌ Chunk validation failed: ${chunk._id}`);
          console.error(`   Reason: ${validation.error}`);
          console.error(`   Size: ${validation.size || 0} bytes`);

          // Mark chunk as invalid in database
          chunk.isValid = false;
          chunk.validationError = validation.error;
          chunk.validatedAt = new Date();
          await chunk.save();

          // Clean up invalid file
          if (fs.existsSync(chunkPath)) {
            fs.unlinkSync(chunkPath);
          }
          continue;
        }

        // Mark chunk as validated
        chunk.isValid = true;
        chunk.validatedAt = new Date();
        await chunk.save();

        console.log(`✅ Chunk validated: ${chunk._id} (${Math.round((validation.size || 0) / 1024)}KB)`);
        chunkPaths.push(chunkPath);
        validChunkDocs.push(chunk);

        if (onProgress) {
          onProgress(i + 1, sortedChunks.length);
        }

        console.log(`Progress: ${i + 1}/${sortedChunks.length}`);
      } catch (error) {
        console.error(`⚠️  Failed to download chunk ${chunk._id}, skipping...`);
        // Continue with other chunks
      }
    }

    console.log(`✅ Downloaded ${chunkPaths.length}/${sortedChunks.length} chunks`);
    return { chunkPaths, chunkDocs: validChunkDocs };
  }

  /**
   * Concatenate video chunks using FFmpeg
   */
  static async concatenateChunks(
    chunkPaths: string[],
    outputFileName: string,
    onProgress?: (progress: number) => void
  ): Promise<string> {
    console.log(`\n🎬 Concatenating ${chunkPaths.length} chunks with FFmpeg...`);

    // Create concat file for FFmpeg
    const tempDir = path.join(process.cwd(), 'temp', 'concat');
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }

    const concatFilePath = path.join(tempDir, `concat-${uuidv4()}.txt`);
    const concatContent = chunkPaths
      .map((p) => `file '${p.replace(/'/g, "'\\''")}'`)
      .join('\n');

    fs.writeFileSync(concatFilePath, concatContent);
    console.log(`📝 Concat file created: ${concatFilePath}`);

    // Output path
    const uploadsDir = path.join(process.cwd(), 'uploads', 'recordings');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const outputPath = path.join(uploadsDir, `${outputFileName}.mp4`);

    // Build concat protocol input
    // NOTE: MediaRecorder creates fragmented WebM where only chunk 0 has headers.
    // Using concat PROTOCOL (not concat demuxer) to merge at binary level before demuxing.
    // This allows WebM demuxer to read the complete stream properly.
    const concatInput = chunkPaths.join('|');
    const ffmpegCommand = `ffmpeg -i "concat:${concatInput}" -c:v libx264 -crf 23 -preset fast -c:a aac -b:a 128k "${outputPath}"`;

    console.log(`🚀 Running FFmpeg command...`);
    console.log(`   Command: ffmpeg -i "concat:<${chunkPaths.length} files>" -c:v libx264 ...`);
    console.log(`⚠️  Using concat protocol for MediaRecorder fragmented WebM chunks`);

    try {
      const { stdout, stderr } = await execAsync(ffmpegCommand, { maxBuffer: 50 * 1024 * 1024 }); // 50MB buffer

      // FFmpeg outputs to stderr even on success
      if (stderr && !stderr.includes('Error')) {
        console.log(`FFmpeg output: ${stderr.substring(0, 500)}`);
      }

      console.log(`✅ Concatenation complete: ${outputPath}`);

      // Clean up concat file
      fs.unlinkSync(concatFilePath);

      if (onProgress) {
        onProgress(100);
      }

      return outputPath;
    } catch (error) {
      console.error(`❌ FFmpeg concatenation failed:`, error);

      // Clean up concat file
      if (fs.existsSync(concatFilePath)) {
        fs.unlinkSync(concatFilePath);
      }

      throw error;
    }
  }

  /**
   * Extract audio track from video
   */
  static async extractAudio(
    videoPath: string,
    outputFileName: string
  ): Promise<string> {
    console.log(`\n🎵 Extracting audio track...`);

    const uploadsDir = path.join(process.cwd(), 'uploads', 'audio');
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    const audioPath = path.join(uploadsDir, `${outputFileName}.mp3`);

    const ffmpegCommand = `ffmpeg -i "${videoPath}" -vn -acodec libmp3lame -q:a 2 "${audioPath}"`;

    console.log(`🚀 Running FFmpeg command for audio extraction...`);

    try {
      const { stderr } = await execAsync(ffmpegCommand);

      if (stderr && !stderr.includes('Error')) {
        console.log(`FFmpeg output: ${stderr.substring(0, 300)}`);
      }

      console.log(`✅ Audio extraction complete: ${audioPath}`);
      return audioPath;
    } catch (error) {
      console.error(`❌ Audio extraction failed:`, error);
      throw error;
    }
  }

  /**
   * Get video duration using FFprobe
   */
  static async getVideoDuration(videoPath: string): Promise<number> {
    try {
      const command = `ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${videoPath}"`;
      const { stdout } = await execAsync(command);
      const duration = parseFloat(stdout.trim());
      return Math.floor(duration); // Return duration in seconds
    } catch (error) {
      console.error(`❌ Failed to get video duration:`, error);
      return 0;
    }
  }

  /**
   * Extract comprehensive media metadata using FFprobe
   * ✅ PHASE 2: For Track document creation
   */
  static async extractMediaMetadata(filePath: string): Promise<{
    duration: number;
    codec: string;
    bitrate: number;
    format: string;
    size: number;
    // Video-specific
    resolution?: string;
    width?: number;
    height?: number;
    fps?: number;
    aspectRatio?: string;
    // Audio-specific
    sampleRate?: number;
    channels?: number;
    audioCodec?: string;
  }> {
    try {
      const command = `ffprobe -v error -show_format -show_streams -of json "${filePath}"`;
      const { stdout } = await execAsync(command);
      const probe = JSON.parse(stdout);

      const format = probe.format;
      const videoStream = probe.streams.find((s: any) => s.codec_type === 'video');
      const audioStream = probe.streams.find((s: any) => s.codec_type === 'audio');

      const metadata: any = {
        duration: parseFloat(format.duration) || 0,
        codec: videoStream?.codec_name || audioStream?.codec_name || 'unknown',
        bitrate: parseInt(format.bit_rate) || 0,
        format: format.format_name?.split(',')[0] || 'unknown',
        size: parseInt(format.size) || fs.statSync(filePath).size,
      };

      // Video metadata
      if (videoStream) {
        metadata.width = videoStream.width;
        metadata.height = videoStream.height;
        metadata.resolution = `${videoStream.width}x${videoStream.height}`;
        metadata.fps = eval(videoStream.r_frame_rate || '0'); // e.g., "30/1" => 30

        // Calculate aspect ratio
        if (videoStream.width && videoStream.height) {
          const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
          const divisor = gcd(videoStream.width, videoStream.height);
          metadata.aspectRatio = `${videoStream.width / divisor}:${videoStream.height / divisor}`;
        }
      }

      // Audio metadata
      if (audioStream) {
        metadata.sampleRate = parseInt(audioStream.sample_rate) || 0;
        metadata.channels = audioStream.channels || 0;
        metadata.audioCodec = audioStream.codec_name;
      }

      return metadata;
    } catch (error) {
      console.error(`❌ Failed to extract media metadata:`, error);
      // Return defaults
      const stats = fs.statSync(filePath);
      return {
        duration: 0,
        codec: 'unknown',
        bitrate: 0,
        format: 'unknown',
        size: stats.size,
      };
    }
  }

  /**
   * Generate thumbnail from video at specific timestamp
   */
  static async generateThumbnail(
    videoPath: string,
    outputFileName: string,
    timestamp: number = 2 // Capture at 2 seconds by default
  ): Promise<string> {
    console.log(`\n🖼️  Generating thumbnail from video...`);
    console.log(`   Video: ${videoPath}`);
    console.log(`   Timestamp: ${timestamp}s`);

    try {
      const tempDir = path.join(process.cwd(), 'temp', 'thumbnails');
      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
      }

      const outputPath = path.join(tempDir, `${outputFileName}.jpg`);

      // FFmpeg command to extract frame at timestamp
      // -ss: seek to position
      // -i: input file
      // -frames:v 1: extract one frame
      // -q:v 2: quality (2-5 is good, lower = better quality)
      // -vf scale=1280:-1: scale to 1280px width, maintain aspect ratio
      const ffmpegCommand = `ffmpeg -ss ${timestamp} -i "${videoPath}" -frames:v 1 -q:v 2 -vf scale=1280:-1 "${outputPath}"`;

      console.log(`   Running: ${ffmpegCommand.substring(0, 100)}...`);

      const { stdout, stderr } = await execAsync(ffmpegCommand);

      if (stderr && !stderr.includes('Error')) {
        console.log(`FFmpeg output: ${stderr.substring(0, 200)}`);
      }

      // Verify thumbnail was created
      if (!fs.existsSync(outputPath)) {
        throw new Error('Thumbnail file was not created');
      }

      const stats = fs.statSync(outputPath);
      console.log(`✅ Thumbnail generated: ${outputPath} (${Math.round(stats.size / 1024)}KB)`);

      return outputPath;
    } catch (error) {
      console.error(`❌ Thumbnail generation failed:`, error);
      throw error;
    }
  }

  /**
   * Upload processed video to R2/S3 (optional - for long-term storage)
   */
  static async uploadToR2(
    filePath: string,
    key: string
  ): Promise<string> {
    console.log(`\n☁️  Uploading to R2: ${key}`);

    try {
      const fileStream = fs.createReadStream(filePath);
      const fileBuffer = await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = [];
        fileStream.on('data', (chunk: string | Buffer) => {
          const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
          chunks.push(buffer);
        });
        fileStream.on('end', () => resolve(Buffer.concat(chunks)));
        fileStream.on('error', reject);
      });

      const command = new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: key,
        Body: fileBuffer,
        ContentType: 'video/mp4',
      });

      await s3Client.send(command);

      console.log(`✅ Uploaded to R2: ${key}`);
      return key;
    } catch (error) {
      console.error(`❌ Upload to R2 failed:`, error);
      throw error;
    }
  }

  /**
   * Clean up temporary chunk files
   */
  static async cleanupChunks(chunkPaths: string[]): Promise<void> {
    console.log(`\n🧹 Cleaning up ${chunkPaths.length} temporary chunks...`);

    for (const chunkPath of chunkPaths) {
      try {
        if (fs.existsSync(chunkPath)) {
          fs.unlinkSync(chunkPath);
        }
      } catch (error) {
        console.error(`⚠️  Failed to delete chunk: ${chunkPath}`, error);
      }
    }

    console.log(`✅ Cleanup complete`);
  }

  /**
   * ✅ PHASE 2 & 3: Process entire recording using Chunk collection
   * - Queries Chunk collection (not passed as input)
   * - Groups by participantId + sourceId (multi-participant support)
   * - Creates Track documents
   * - Creates and updates ProcessingJob
   * - Marks chunks as processed
   * - Updates Recording with track references
   */
  static async processRecording(
    recordingId: string,
    projectId: string,
    onProgress?: (stage: string, progress: number) => void
  ): Promise<{
    trackIds: mongoose.Types.ObjectId[];
    duration: number;
    processingJobId: mongoose.Types.ObjectId;
  }> {
    console.log('\n╔═══════════════════════════════════════════════════════════╗');
    console.log('║   🎬 RECORDING PROCESSING STARTED (PHASE 2/3)            ║');
    console.log('╚═══════════════════════════════════════════════════════════╝');
    console.log(`Recording ID: ${recordingId}`);
    console.log(`Project ID: ${projectId}`);

    let processingJob: IProcessingJob | null = null;

    try {
      // ✅ CRITICAL FIX: DO NOT link chunks here!
      // Chunks are already linked by finalization queue using tempRecordingId
      // Linking here by sessionId would incorrectly pick up old unlinked chunks
      console.log('\n🔗 Verifying recording exists...');

      const recordingDoc = await Recording.findById(recordingId);
      if (!recordingDoc) {
        throw new Error(`Recording not found: ${recordingId}`);
      }

      console.log(`✅ Recording verified: ${recordingId}`);

      // ✅ PHASE 2: Query Chunk collection (now they're linked!)
      console.log('\n📦 Querying Chunk collection...');
      const chunks = await Chunk.find({
        recordingId: new mongoose.Types.ObjectId(recordingId),
        uploadStatus: 'completed',
        deletedAt: null,
      }).sort({
        chunkIndex: 1,      // Primary sort by index
        uploadedAt: 1       // ✅ FIX #11: Secondary sort for duplicate indices (use timestamp)
      });

      if (chunks.length === 0) {
        throw new Error('No chunks found for recording');
      }

      console.log(`✅ Found ${chunks.length} chunks`);

      // ✅ PHASE 3: Group chunks by participantId + sourceId
      console.log('\n👥 Grouping chunks by participant + source...');
      const grouped = new Map<string, IChunk[]>();

      for (const chunk of chunks) {
        const key = `${chunk.participantId}-${chunk.sourceId}`;
        if (!grouped.has(key)) {
          grouped.set(key, []);
        }
        grouped.get(key)!.push(chunk);
      }

      console.log(`✅ Grouped into ${grouped.size} participant-source combinations`);
      for (const [key, chunkGroup] of grouped.entries()) {
        console.log(`   - ${key}: ${chunkGroup.length} chunks`);
      }

      // ✅ PHASE 2: Create ProcessingJob
      console.log('\n📋 Creating ProcessingJob...');
      processingJob = new ProcessingJob({
        recordingId: new mongoose.Types.ObjectId(recordingId),
        projectId: new mongoose.Types.ObjectId(projectId),
        type: 'recording-processing',
        status: 'processing',
        stages: [
          { name: 'download_chunks', status: 'pending', progress: 0 },
          { name: 'validate_chunks', status: 'pending', progress: 0 },
          { name: 'concatenate', status: 'pending', progress: 0 },
          { name: 'extract_audio', status: 'pending', progress: 0 },
          { name: 'create_tracks', status: 'pending', progress: 0 },
          { name: 'update_recording', status: 'pending', progress: 0 },
        ],
        input: {
          totalChunks: chunks.length,
          participantCount: grouped.size,
        },
        attemptCount: 0,
        maxAttempts: 3,
        canRetry: true,
        priority: 0,
      });
      await processingJob.save();
      console.log(`✅ ProcessingJob created: ${processingJob._id}`);

      const createdTracks: mongoose.Types.ObjectId[] = [];
      let maxDuration = 0;
      const allChunkPaths: string[] = []; // Store all chunk paths for cleanup AFTER waveform processing

      // ✅ PHASE 3: Process each participant + source group
      let groupIndex = 0;
      for (const [key, chunkGroup] of grouped.entries()) {
        groupIndex++;
        // Extract participantId (first 24 chars) and sourceId (rest after dash)
        // Key format: "{participantId}-{sourceId}" where sourceId may contain dashes (e.g., "audio-1")
        const participantId = key.substring(0, 24);
        const sourceId = key.substring(25); // Everything after the first dash

        // Fetch participant name for better track naming
        let participantName = 'Unknown';
        try {
          console.log(`🔍 Looking for participant by userId: ${participantId}`);
          // Note: participantId from chunks is actually the userId!
          // Query Participant collection by userId field, not _id
          const participant = await Participant.findOne({ userId: participantId });
          console.log(`📝 Participant found:`, participant ? {
            id: participant._id,
            name: participant.name,
            userId: participant.userId,
            role: participant.role
          } : 'null');

          if (participant && participant.name) {
            // Clean up name for filename: remove spaces, special chars
            participantName = participant.name.replace(/[^a-zA-Z0-9]/g, '');
            console.log(`✅ Using participant name: ${participantName}`);
          } else if (participant) {
            console.warn(`⚠️  Participant found but has no name`);
          } else {
            console.warn(`⚠️  No participant found with userId: ${participantId}`);
          }
        } catch (error) {
          console.error(`❌ Error fetching participant ${participantId}:`, error);
        }

        console.log(`\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);
        console.log(`Processing Group ${groupIndex}/${grouped.size}: ${key} (${participantName})`);
        console.log(`━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`);

        // Stage 1: Download chunks
        await processingJob.startStage('download_chunks');
        if (onProgress) onProgress('downloading', 0);

        const { chunkPaths, chunkDocs } = await this.downloadAllChunks(
          chunkGroup,
          (downloaded, total) => {
            // Don't call updateStageProgress here - causes ParallelSaveError
            // Progress updates happen too frequently during download
            const progress = Math.floor((downloaded / total) * 100);
            if (onProgress) onProgress('downloading', progress);
          }
        );

        if (chunkPaths.length === 0) {
          console.warn(`⚠️  No valid chunks for ${key}, skipping...`);
          continue;
        }

        await processingJob.completeStage('download_chunks', {
          chunksDownloaded: chunkPaths.length,
          totalChunks: chunkGroup.length,
        });

        // Stage 2: Validate (already done in downloadAllChunks)
        await processingJob.startStage('validate_chunks');
        await processingJob.completeStage('validate_chunks', {
          validChunks: chunkPaths.length,
          invalidChunks: chunkGroup.length - chunkPaths.length,
        });

        // Stage 3: Concatenate chunks
        await processingJob.startStage('concatenate');
        if (onProgress) onProgress('concatenating', 0);

        const outputFileName = `track-${recordingId}-${participantId}-${sourceId}-${Date.now()}`;
        const videoPath = await this.concatenateChunks(
          chunkPaths,
          outputFileName,
          (progress) => {
            // Don't call updateStageProgress here - causes ParallelSaveError
            // Progress updates happen too frequently during concatenation
            if (onProgress) onProgress('concatenating', progress);
          }
        );

        const videoMetadata = await this.extractMediaMetadata(videoPath);
        maxDuration = Math.max(maxDuration, videoMetadata.duration);

        await processingJob.completeStage('concatenate', {
          outputPath: videoPath,
          outputSize: videoMetadata.size,
          duration: videoMetadata.duration,
        });

        // Determine track type from chunks
        const hasVideo = chunkGroup.some(c => c.streamType === 'video' || c.streamType === 'audio-video');
        const sourceType = chunkGroup[0].sourceType;

        console.log(`📊 Track metadata:`, {
          trackType: sourceType,
          duration: videoMetadata.duration,
          previousMax: maxDuration,
          chunks: chunkGroup.length,
        });

        // Stage 4: Create Track documents
        // No need to extract audio separately - we record mic and camera separately!
        // - mic chunks → audio track (mp3)
        // - camera chunks → video track with embedded audio (mp4)
        await processingJob.startStage('create_tracks');

        // Create track with participant name
        // Format: "BhupeshChikara_camera.mp4" or "BhupeshChikara_mic.mp3"
        const fileExtension = hasVideo ? 'mp4' : 'mp3';
        const trackName = `${participantName}_${sourceType}`;
        const fileName = `${trackName}.${fileExtension}`;

        // Upload processed file to R2 with descriptive filename
        const videoR2Key = `processed/${recordingId}/${participantId}/${sourceId}/${fileName}`;
        await this.uploadToR2(videoPath, videoR2Key);

        // Generate Track ID first (needed for URL)
        const trackObjectId = new mongoose.Types.ObjectId();

        // Create video/main Track document
        const track = new Track({
          _id: trackObjectId, // Use pre-generated ID
          recordingId: new mongoose.Types.ObjectId(recordingId),
          participantId: new mongoose.Types.ObjectId(participantId),
          sourceId,
          sourceType,
          sourceName: trackName, // e.g., "BhupeshChikara_camera"
          type: hasVideo ? 'video' : 'audio',
          s3Bucket: BUCKET_NAME,
          s3Key: videoR2Key,
          url: getTrackUrl(trackObjectId.toString()),
          size: videoMetadata.size,
          codec: videoMetadata.codec,
          bitrate: videoMetadata.bitrate,
          duration: videoMetadata.duration,
          format: videoMetadata.format,
          resolution: videoMetadata.resolution,
          width: videoMetadata.width,
          height: videoMetadata.height,
          fps: videoMetadata.fps,
          aspectRatio: videoMetadata.aspectRatio,
          sampleRate: videoMetadata.sampleRate,
          channels: videoMetadata.channels,
          audioCodec: videoMetadata.audioCodec,
          status: 'ready',
          processedAt: new Date(),
          chunkIds: chunkDocs.map(c => c._id),
          chunkCount: chunkDocs.length,
          qualityProfile: 'source',
          isOriginalQuality: true,
          hidden: false,
        });
        await track.save();

        createdTracks.push(track._id as mongoose.Types.ObjectId);
        console.log(`✅ ${hasVideo ? 'Video' : 'Audio'} track created: ${track._id}`);

        // ✅ PHASE 2: Mark chunks as processed
        for (const chunk of chunkDocs) {
          await chunk.markAsProcessed(track._id as mongoose.Types.ObjectId);
        }
        console.log(`✅ Marked ${chunkDocs.length} chunks as processed`);

        await processingJob.completeStage('create_tracks', {
          trackId: track._id,
          trackName: fileName,
          tracksCreated: 1,
        });

        // Store chunk paths for cleanup AFTER waveform processing
        allChunkPaths.push(...chunkPaths);
      }

      // Stage 6: Update Recording with track references
      await processingJob.startStage('update_recording');

      const recording = await Recording.findById(recordingId);
      if (recording) {
        recording.trackIds = createdTracks;
        recording.status = 'ready';
        recording.duration = maxDuration;
        recording.processingJobId = processingJob._id as mongoose.Types.ObjectId;
        await recording.save();
        console.log(`✅ Recording updated with ${createdTracks.length} tracks`);
      }

      await processingJob.completeStage('update_recording', {
        trackCount: createdTracks.length,
      });

      // Complete ProcessingJob
      await processingJob.complete({
        trackIds: createdTracks,
        duration: maxDuration,
      });

      // ✅ NEW: Finalize waveforms from uploaded chunks (real-time generation)
      // This concatenates waveform chunks uploaded during recording
      await this.finalizeWaveforms(recordingId);

      // ✅ Cleanup temporary files AFTER all processing (including waveforms)
      console.log(`\n🧹 Cleaning up ${allChunkPaths.length} temporary chunk files...`);
      await this.cleanupChunks(allChunkPaths);
      console.log(`✅ Cleanup complete`);

      console.log('\n╔═══════════════════════════════════════════════════════════╗');
      console.log('║   ✅ RECORDING PROCESSING COMPLETE                       ║');
      console.log('╚═══════════════════════════════════════════════════════════╝');
      console.log(`Tracks Created: ${createdTracks.length}`);
      console.log(`Duration: ${maxDuration}s`);
      console.log(`ProcessingJob ID: ${processingJob._id}`);

      return {
        trackIds: createdTracks,
        duration: maxDuration,
        processingJobId: processingJob._id as mongoose.Types.ObjectId,
      };
    } catch (error) {
      console.error('\n╔═══════════════════════════════════════════════════════════╗');
      console.error('║   ❌ RECORDING PROCESSING FAILED                         ║');
      console.error('╚═══════════════════════════════════════════════════════════╝');
      console.error('Error:', error);

      // Fail ProcessingJob if it exists
      if (processingJob) {
        await processingJob.fail(error instanceof Error ? error.message : 'Unknown error');
      }

      // Update Recording status to error
      const recording = await Recording.findById(recordingId);
      if (recording) {
        recording.status = 'error';
        await recording.save();
      }

      throw error;
    }
  }

  /**
   * ✅ NEW: Finalize waveforms from uploaded chunks (real-time waveform generation)
   * Concatenates waveform chunks uploaded during recording into full waveform data
   */
  static async finalizeWaveforms(recordingId: string): Promise<void> {
    console.log(`\n🎵 [WaveformFinalize] Finalizing waveforms for recording ${recordingId}`);

    try {
      // Get the recording to find tempRecordingId
      const recording = await Recording.findById(recordingId);
      if (!recording || !recording.tempRecordingId) {
        console.warn(`⚠️  Recording not found or missing tempRecordingId: ${recordingId}`);
        return;
      }

      const tempRecordingId = recording.tempRecordingId;
      console.log(`   Using tempRecordingId: ${tempRecordingId}`);

      // Update all waveform chunks to use real recordingId
      const updateResult = await WaveformChunk.updateMany(
        { tempRecordingId },
        { $set: { recordingId: new mongoose.Types.ObjectId(recordingId) } }
      );
      console.log(`   📝 Updated ${updateResult.modifiedCount} waveform chunks with real recordingId`);

      // Get all tracks for this recording
      const tracks = await Track.find({ recordingId, status: 'ready' });

      if (tracks.length === 0) {
        console.warn(`⚠️  No tracks found for recording ${recordingId}`);
        return;
      }

      console.log(`   Found ${tracks.length} tracks to process`);

      for (const track of tracks) {
        console.log(`\n  📊 Processing track ${track._id} (${track.sourceType}: ${track.sourceName})`);

        // Get all waveform chunks for this track's source
        // Match by sourceId (unique identifier per source - e.g., 'audio-1', 'camera-1')
        const chunks = await WaveformChunk.find({
          recordingId,
          sourceId: track.sourceId,
        }).sort({ chunkIndex: 1 });

        if (chunks.length === 0) {
          console.warn(`     ⚠️  No waveform chunks found for sourceId: ${track.sourceId} (may be video track or waveform disabled)`);
          continue;
        }

        console.log(`     Found ${chunks.length} waveform chunks (sourceId: ${track.sourceId})`);

        // Concatenate samples from all chunks
        const fullWaveform = chunks.flatMap(chunk => chunk.samples);

        console.log(`     ✅ Concatenated ${chunks.length} chunks → ${fullWaveform.length} samples`);

        // Downsample to 500 samples (Spotify approach - constant resolution regardless of length)
        const TARGET_SAMPLES = 500;
        let finalWaveform: number[];

        if (fullWaveform.length > TARGET_SAMPLES) {
          // Downsample: divide into 500 buckets, take max value in each bucket
          finalWaveform = [];
          const samplesPerBucket = fullWaveform.length / TARGET_SAMPLES;

          for (let i = 0; i < TARGET_SAMPLES; i++) {
            const start = Math.floor(i * samplesPerBucket);
            const end = Math.floor((i + 1) * samplesPerBucket);
            const bucket = fullWaveform.slice(start, end);
            const maxInBucket = Math.max(...bucket);
            finalWaveform.push(maxInBucket);
          }

          console.log(`     🔽 Downsampled ${fullWaveform.length} → ${finalWaveform.length} samples (Spotify approach)`);
        } else {
          // Keep as-is if already <= 500 samples
          finalWaveform = fullWaveform;
          console.log(`     ✅ Keeping ${finalWaveform.length} samples (no downsampling needed)`);
        }

        // Save to track
        track.waveformData = finalWaveform;
        await track.save();

        console.log(`     💾 Saved waveform data to track ${track._id}`);

        // Update chunks with trackId for future reference
        await WaveformChunk.updateMany(
          { recordingId, sourceId: track.sourceId },
          { $set: { trackId: track._id } }
        );
        console.log(`     🔗 Linked ${chunks.length} chunks to trackId ${track._id}`);
      }

      // Cleanup: Delete waveform chunks (no longer needed)
      const deleteResult = await WaveformChunk.deleteMany({ recordingId });
      console.log(`\n  🗑️  Cleaned up ${deleteResult.deletedCount} waveform chunks`);

      console.log(`\n✅ [WaveformFinalize] Complete for recording ${recordingId}`);
    } catch (error) {
      console.error(`❌ [WaveformFinalize] Error:`, error);
      // Don't throw - waveform finalization failure shouldn't break recording processing
    }
  }
}
