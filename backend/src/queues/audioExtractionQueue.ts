import Queue from 'bull';
import { AudioExtractionService } from '../services/audioExtractionService';
import { Recording } from '../models/Project';
import { Track } from '../models/Track';
import path from 'path';
import { getIO } from '../services/socketService';
import { WaveformService } from '../services/waveformService';
import { R2FileManager } from '../services/r2FileManager';

export interface AudioExtractionJob {
  recordingId: string;
  videoFilePath: string;
  recordingName: string;
  trackId: string;
}

// Create Bull queue for audio extraction
export const audioExtractionQueue = new Queue<AudioExtractionJob>('audio-extraction', {
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379'),
  },
});

// Process audio extraction jobs
audioExtractionQueue.process(async (job) => {
  const { recordingId, videoFilePath, recordingName, trackId } = job.data;

  console.log('\n╔═══════════════════════════════════════════════════════════╗');
  console.log('║   🎵 AUDIO EXTRACTION JOB STARTED                         ║');
  console.log('╚═══════════════════════════════════════════════════════════╝');
  console.log(`Job ID: ${job.id}`);
  console.log(`Recording ID: ${recordingId}`);
  console.log(`Track ID: ${trackId}`);
  console.log(`Recording Name: ${recordingName}`);
  console.log(`Video File Path: ${videoFilePath}`);

  // Get IO instance for progress updates
  const io = getIO();
  let localVideoPath: string | null = null;
  let localAudioPath: string | null = null;

  try {
    // Emit initial progress
    io.emit('audio-extraction-progress', {
      recordingId,
      trackId,
      progress: 0,
      status: 'Starting audio extraction...',
    });

    // Check if videoFilePath is an R2 key (starts with "uploads/")
    const isR2Key = videoFilePath.startsWith('uploads/');

    if (isR2Key) {
      console.log(`📥 Downloading video from R2: ${videoFilePath}`);
      io.emit('audio-extraction-progress', {
        recordingId,
        trackId,
        progress: 5,
        status: 'Downloading video from cloud storage...',
      });

      // Download from R2 to temp location
      localVideoPath = await R2FileManager.downloadFromR2(videoFilePath);
      console.log(`✅ Video downloaded to: ${localVideoPath}`);

      io.emit('audio-extraction-progress', {
        recordingId,
        trackId,
        progress: 15,
        status: 'Extracting audio from video...',
      });
    } else {
      // Local file path (backward compatibility)
      localVideoPath = videoFilePath;
    }

    // Extract audio from video with progress callback
    localAudioPath = await AudioExtractionService.extractAudioFromVideo(
      localVideoPath,
      recordingName,
      (progress) => {
        // Scale progress from 15% to 70% (audio extraction phase)
        const scaledProgress = 15 + Math.round(progress * 0.55);
        // Emit progress updates via WebSocket
        io.emit('audio-extraction-progress', {
          recordingId,
          trackId,
          progress: scaledProgress,
          status: `Extracting audio: ${progress}%`,
        });
      }
    );

    console.log(`✅ Audio extraction completed: ${localAudioPath}`);

    // Get audio duration
    const audioDuration = await AudioExtractionService.getAudioDuration(localAudioPath);
    const audioFileName = path.basename(localAudioPath);

    // Upload extracted audio to R2
    let audioR2Key: string;
    let audioUrl: string;

    if (isR2Key) {
      console.log(`📤 Uploading extracted audio to R2...`);
      io.emit('audio-extraction-progress', {
        recordingId,
        trackId,
        progress: 75,
        status: 'Uploading audio to cloud storage...',
      });

      const uploadResult = await R2FileManager.uploadToR2(localAudioPath, 'audio');
      audioR2Key = uploadResult.key;
      audioUrl = uploadResult.url;

      console.log(`✅ Audio uploaded to R2: ${audioR2Key}`);
    } else {
      // Backward compatibility: use relative path
      audioR2Key = path.relative(process.cwd(), localAudioPath);
      audioUrl = audioR2Key;
    }

    // Generate waveform data
    let waveformData: number[] | undefined;
    try {
      io.emit('audio-extraction-progress', {
        recordingId,
        trackId,
        progress: 85,
        status: 'Generating waveform...',
      });
      waveformData = await WaveformService.generateWaveform(localAudioPath);
      console.log(`✅ Waveform generated for recording ${recordingId}`);
    } catch (error) {
      console.error(`⚠️  Failed to generate waveform for recording ${recordingId}:`, error);
      // Continue without waveform if generation fails
    }

    // Update Track document in database
    const track = await Track.findById(trackId);
    if (track) {
      track.s3Key = audioR2Key; // R2 key or relative path
      track.url = audioUrl; // ✅ Set actual URL instead of 'pending-extraction'
      track.duration = audioDuration;
      track.sourceName = audioFileName;
      track.status = 'ready';
      track.waveformData = waveformData;
      await track.save();

      console.log(`✅ Track updated to ready status:`, {
        trackId,
        s3Key: audioR2Key,
        duration: audioDuration,
        waveformSamples: waveformData?.length || 0,
      });

      // Update video track duration (same duration as audio)
      const videoTrack = await Track.findOne({
        recordingId: recordingId,
        type: 'video',
      });

      if (videoTrack && videoTrack.duration === 0) {
        videoTrack.duration = audioDuration;
        await videoTrack.save();
        console.log(`✅ Video track duration updated to ${audioDuration}s`);
      }

      // Update recording duration
      const recording = await Recording.findById(recordingId);
      if (recording) {
        recording.duration = audioDuration;
        await recording.save();
        console.log(`✅ Recording duration updated to ${audioDuration}s`);
      }

      // Send WebSocket event to notify client
      io.emit('audio-extraction-complete', {
        recordingId,
        trackId: String(track._id),
        track: {
          id: String(track._id),
          name: audioFileName,
          type: 'audio',
          url: audioR2Key,
          duration: audioDuration,
          status: 'ready',
          waveformData,
        },
      });

      console.log(`📡 WebSocket event sent for recording ${recordingId}`);
    } else {
      console.error(`⚠️  Track not found with ID: ${trackId}`);
    }

    // Clean up temp files if we downloaded from R2
    if (isR2Key) {
      if (localVideoPath) {
        await R2FileManager.deleteTempFile(localVideoPath);
      }
      if (localAudioPath) {
        await R2FileManager.deleteTempFile(localAudioPath);
      }
    }

    return { success: true, audioFilePath: audioR2Key };
  } catch (error: any) {
    console.error(`❌ Audio extraction failed for recording ${recordingId}:`, error);

    // Clean up temp files even on error
    const isR2Key = videoFilePath.startsWith('uploads/');
    if (isR2Key) {
      if (localVideoPath) {
        await R2FileManager.deleteTempFile(localVideoPath);
      }
      if (localAudioPath) {
        await R2FileManager.deleteTempFile(localAudioPath);
      }
    }

    // Update track status to error
    const track = await Track.findById(trackId);
    if (track) {
      track.status = 'error';
      await track.save();

      // Send WebSocket event for error
      const io = getIO();
      io.emit('audio-extraction-error', {
        recordingId,
        trackId: String(track._id),
        error: error.message,
      });
    }

    throw error;
  }
});

// Log queue events
audioExtractionQueue.on('completed', (job) => {
  console.log(`✅ Job ${job.id} completed`);
});

audioExtractionQueue.on('failed', (job, err) => {
  console.error('\n╔═══════════════════════════════════════════════════════════╗');
  console.error('║   ❌ AUDIO EXTRACTION JOB FAILED                          ║');
  console.error('╚═══════════════════════════════════════════════════════════╝');
  console.error(`Job ID: ${job?.id}`);
  console.error(`Recording ID: ${job?.data?.recordingId}`);
  console.error(`Track ID: ${job?.data?.trackId}`);
  console.error(`Video File Path: ${job?.data?.videoFilePath}`);
  console.error(`Error message: ${err.message}`);
  console.error(`Error stack:`, err.stack);
  console.error('═══════════════════════════════════════════════════════════\n');
});

audioExtractionQueue.on('error', (error) => {
  console.error('❌ Queue error:', error);
});

console.log('✅ Audio extraction queue initialized');
