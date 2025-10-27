import Queue from 'bull';
import { AudioExtractionService } from '../services/audioExtractionService';
import { Recording } from '../models/Project';
import path from 'path';
import { getIO } from '../services/socketService';
import { WaveformService } from '../services/waveformService';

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

  try {
    // Emit initial progress
    io.emit('audio-extraction-progress', {
      recordingId,
      trackId,
      progress: 0,
      status: 'Starting audio extraction...',
    });

    // Extract audio from video with progress callback
    const audioFilePath = await AudioExtractionService.extractAudioFromVideo(
      videoFilePath,
      recordingName,
      (progress) => {
        // Emit progress updates via WebSocket
        io.emit('audio-extraction-progress', {
          recordingId,
          trackId,
          progress,
          status: `Extracting audio: ${progress}%`,
        });
      }
    );

    // Get the relative path for storage
    const relativePath = path.relative(process.cwd(), audioFilePath);

    // Get audio duration
    const audioDuration = await AudioExtractionService.getAudioDuration(audioFilePath);

    const audioFileName = path.basename(audioFilePath);

    console.log(`✅ Audio extraction completed for recording ${recordingId}`);

    // Generate waveform data
    let waveformData: number[] | undefined;
    try {
      io.emit('audio-extraction-progress', {
        recordingId,
        trackId,
        progress: 95,
        status: 'Generating waveform...',
      });
      waveformData = await WaveformService.generateWaveform(audioFilePath);
      console.log(`✅ Waveform generated for recording ${recordingId}`);
    } catch (error) {
      console.error(`⚠️  Failed to generate waveform for recording ${recordingId}:`, error);
      // Continue without waveform if generation fails
    }

    // Update the recording in database
    const recording = await Recording.findById(recordingId);
    if (recording) {
      const track = recording.tracks.find((t: any) => t.id === trackId);
      if (track) {
        track.url = relativePath;
        track.duration = audioDuration;
        track.name = audioFileName;
        track.status = 'ready';
        track.waveformData = waveformData;
        await recording.save();

        console.log(`✅ Track updated to ready status:`, {
          trackId,
          url: relativePath,
          duration: audioDuration,
        });

        // Send WebSocket event to notify client
        const io = getIO();
        io.emit('audio-extraction-complete', {
          recordingId,
          trackId,
          track: {
            id: trackId,
            name: audioFileName,
            type: 'audio',
            url: relativePath,
            duration: audioDuration,
            status: 'ready',
            waveformData,
          },
        });

        console.log(`📡 WebSocket event sent for recording ${recordingId}`);
      }
    }

    return { success: true, audioFilePath: relativePath };
  } catch (error: any) {
    console.error(`❌ Audio extraction failed for recording ${recordingId}:`, error);

    // Update track status to error
    const recording = await Recording.findById(recordingId);
    if (recording) {
      const track = recording.tracks.find((t: any) => t.id === trackId);
      if (track) {
        track.status = 'error';
        await recording.save();

        // Send WebSocket event for error
        const io = getIO();
        io.emit('audio-extraction-error', {
          recordingId,
          trackId,
          error: error.message,
        });
      }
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
