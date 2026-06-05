import { logger } from '@/lib/logger';
import React, { useEffect, useState } from 'react';
import { X, CheckCircle, AlertCircle, TrendingUp, Clock, HardDrive, Users, Wifi } from 'lucide-react';
import { indexedDBManager, StoredChunk } from '@/lib/storage/IndexedDBManager';

interface RecordingAnalytics {
  recordingId: string;
  duration: number; // milliseconds
  totalSize: number; // bytes
  totalChunks: number;
  completedChunks: number;
  failedChunks: number;
  averageUploadSpeed: number; // bytes per second
  participantCount: number;
  streamTypes: Set<string>;
  participantBreakdown: Array<{
    participantId: string;
    participantName: string;
    totalChunks: number;
    completedChunks: number;
    failedChunks: number;
    totalSize: number;
    streamTypes: Set<string>;
  }>;
  uploadStartTime: number;
  uploadEndTime: number;
  uploadDuration: number; // milliseconds
  successRate: number; // percentage
}

interface RecordingAnalyticsModalProps {
  isOpen: boolean;
  onClose: () => void;
  recordingId: string;
  participants: Map<string, { participantId?: string; userId?: string; socketId?: string; userName: string }>;
  recordingStartTime: number;
  recordingEndTime: number;
}

export const RecordingAnalyticsModal: React.FC<RecordingAnalyticsModalProps> = ({
  isOpen,
  onClose,
  recordingId,
  participants,
  recordingStartTime,
  recordingEndTime,
}) => {
  const [analytics, setAnalytics] = useState<RecordingAnalytics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (isOpen && recordingId) {
      calculateAnalytics();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally re-fetch only when the modal opens for a given recordingId; calculateAnalytics and the participants Map/timing props are recreated each render and would cause a re-fetch loop if added.
  }, [isOpen, recordingId]);

  const calculateAnalytics = async () => {
    setLoading(true);
    try {
      const chunks = await indexedDBManager.getRecordingChunks(recordingId);

      // Group chunks by participantId
      const participantChunks = new Map<string, StoredChunk[]>();
      chunks.forEach((chunk) => {
        const existing = participantChunks.get(chunk.participantId) || [];
        existing.push(chunk);
        participantChunks.set(chunk.participantId, existing);
      });

      // Calculate overall stats
      const totalChunks = chunks.length;
      const completedChunks = chunks.filter((c) => c.uploadStatus === 'completed').length;
      const failedChunks = chunks.filter((c) => c.uploadStatus === 'failed').length;
      const totalSize = chunks.reduce((sum, c) => sum + (c.blob?.size ?? 0), 0);
      const streamTypes = new Set(chunks.map((c) => c.streamType));

      // Calculate upload timing
      const uploadedChunks = chunks.filter((c) => c.uploadStatus === 'completed');
      const uploadStartTime = uploadedChunks.length > 0
        ? Math.min(...uploadedChunks.map((c) => c.timestamp))
        : recordingStartTime;
      const uploadEndTime = uploadedChunks.length > 0
        ? Math.max(...uploadedChunks.map((c) => c.timestamp + c.duration))
        : Date.now();
      const uploadDuration = uploadEndTime - uploadStartTime;
      const averageUploadSpeed = uploadDuration > 0 ? (totalSize / (uploadDuration / 1000)) : 0;

      // Calculate per-participant breakdown
      const participantBreakdown = Array.from(participantChunks.entries()).map(([participantId, chunks]) => {
        const participant = participants.get(participantId);
        return {
          participantId,
          participantName: participant?.userName || `Participant ${participantId.slice(0, 8)}`,
          totalChunks: chunks.length,
          completedChunks: chunks.filter((c) => c.uploadStatus === 'completed').length,
          failedChunks: chunks.filter((c) => c.uploadStatus === 'failed').length,
          totalSize: chunks.reduce((sum, c) => sum + (c.blob?.size ?? 0), 0),
          streamTypes: new Set(chunks.map((c) => c.streamType)),
        };
      });

      // Success rate
      const successRate = totalChunks > 0 ? (completedChunks / totalChunks) * 100 : 0;

      setAnalytics({
        recordingId,
        duration: recordingEndTime - recordingStartTime,
        totalSize,
        totalChunks,
        completedChunks,
        failedChunks,
        averageUploadSpeed,
        participantCount: participantChunks.size,
        streamTypes,
        participantBreakdown,
        uploadStartTime,
        uploadEndTime,
        uploadDuration,
        successRate,
      });
    } catch (error) {
      logger.error('[RecordingAnalytics] Failed to calculate analytics:', error);
    } finally {
      setLoading(false);
    }
  };

  // Format time duration
  const formatDuration = (ms: number): string => {
    const seconds = Math.floor(ms / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);

    if (hours > 0) {
      return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
    } else if (minutes > 0) {
      return `${minutes}m ${seconds % 60}s`;
    } else {
      return `${seconds}s`;
    }
  };

  // Format bytes
  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
  };

  // Format speed
  const formatSpeed = (bytesPerSecond: number): string => {
    return `${formatBytes(bytesPerSecond)}/s`;
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-gradient-to-b from-gray-900 to-black rounded-2xl shadow-2xl border border-gray-800 max-w-4xl w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 bg-gradient-to-b from-gray-900 to-gray-900/95 backdrop-blur-sm border-b border-gray-800 p-6 z-10">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <TrendingUp className="w-6 h-6 text-[#FF6600]" />
              <h2 className="text-2xl font-bold text-white">Recording Analytics</h2>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-gray-800 hover:bg-gray-700 transition-colors"
            >
              <X className="w-5 h-5 text-gray-400" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6">
          {loading ? (
            <div className="text-center py-12">
              <div className="w-12 h-12 border-4 border-[#FF6600] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
              <p className="text-gray-400">Calculating analytics...</p>
            </div>
          ) : analytics ? (
            <>
              {/* Overall Quality Score */}
              <div className="bg-gradient-to-br from-green-900/30 to-green-800/20 border border-green-700/30 rounded-xl p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      {analytics.successRate === 100 ? (
                        <CheckCircle className="w-6 h-6 text-green-500" />
                      ) : analytics.successRate >= 95 ? (
                        <CheckCircle className="w-6 h-6 text-yellow-500" />
                      ) : (
                        <AlertCircle className="w-6 h-6 text-red-500" />
                      )}
                      <h3 className="text-xl font-semibold text-white">
                        {analytics.successRate === 100
                          ? 'Excellent Quality'
                          : analytics.successRate >= 95
                          ? 'Good Quality'
                          : 'Needs Attention'}
                      </h3>
                    </div>
                    <p className="text-gray-400 text-sm">
                      {analytics.completedChunks} of {analytics.totalChunks} chunks uploaded successfully
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-4xl font-bold text-green-400">
                      {analytics.successRate.toFixed(1)}%
                    </div>
                    <div className="text-xs text-gray-500">Success Rate</div>
                  </div>
                </div>
              </div>

              {/* Key Metrics */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {/* Duration */}
                <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700/50">
                  <div className="flex items-center gap-2 mb-2">
                    <Clock className="w-4 h-4 text-blue-500" />
                    <div className="text-xs text-gray-400">Duration</div>
                  </div>
                  <div className="text-xl font-bold text-white">
                    {formatDuration(analytics.duration)}
                  </div>
                </div>

                {/* Total Size */}
                <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700/50">
                  <div className="flex items-center gap-2 mb-2">
                    <HardDrive className="w-4 h-4 text-purple-500" />
                    <div className="text-xs text-gray-400">Total Size</div>
                  </div>
                  <div className="text-xl font-bold text-white">
                    {formatBytes(analytics.totalSize)}
                  </div>
                </div>

                {/* Upload Speed */}
                <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700/50">
                  <div className="flex items-center gap-2 mb-2">
                    <Wifi className="w-4 h-4 text-green-500" />
                    <div className="text-xs text-gray-400">Avg Speed</div>
                  </div>
                  <div className="text-xl font-bold text-white">
                    {formatSpeed(analytics.averageUploadSpeed)}
                  </div>
                </div>

                {/* Participants */}
                <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700/50">
                  <div className="flex items-center gap-2 mb-2">
                    <Users className="w-4 h-4 text-orange-500" />
                    <div className="text-xs text-gray-400">Participants</div>
                  </div>
                  <div className="text-xl font-bold text-white">
                    {analytics.participantCount}
                  </div>
                </div>
              </div>

              {/* Stream Types */}
              <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700/50">
                <h4 className="text-sm font-semibold text-white mb-3">Recording Sources</h4>
                <div className="flex flex-wrap gap-2">
                  {Array.from(analytics.streamTypes).map((type) => (
                    <span
                      key={type}
                      className="px-3 py-1 bg-[#FF6600]/20 border border-[#FF6600]/30 rounded-full text-xs text-[#FF6600] font-medium"
                    >
                      {type}
                    </span>
                  ))}
                </div>
              </div>

              {/* Per-Participant Breakdown */}
              <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700/50">
                <h4 className="text-sm font-semibold text-white mb-4">Participant Breakdown</h4>
                <div className="space-y-3">
                  {analytics.participantBreakdown.map((participant) => (
                    <div
                      key={participant.participantId}
                      className="bg-gray-900/50 rounded-lg p-4 border border-gray-700/30"
                    >
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#FF6600] to-orange-600 flex items-center justify-center text-white text-sm font-bold">
                            {participant.participantName.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="text-sm font-medium text-white">
                              {participant.participantName}
                            </div>
                            <div className="text-xs text-gray-400">
                              {Array.from(participant.streamTypes).join(', ')}
                            </div>
                          </div>
                        </div>
                        {participant.completedChunks === participant.totalChunks ? (
                          <CheckCircle className="w-5 h-5 text-green-500" />
                        ) : (
                          <AlertCircle className="w-5 h-5 text-yellow-500" />
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-4 mt-3">
                        <div>
                          <div className="text-xs text-gray-400">Chunks</div>
                          <div className="text-sm font-medium text-white">
                            {participant.completedChunks}/{participant.totalChunks}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-gray-400">Size</div>
                          <div className="text-sm font-medium text-white">
                            {formatBytes(participant.totalSize)}
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-gray-400">Success</div>
                          <div className="text-sm font-medium text-white">
                            {participant.totalChunks > 0
                              ? ((participant.completedChunks / participant.totalChunks) * 100).toFixed(1)
                              : 0}
                            %
                          </div>
                        </div>
                      </div>
                      {participant.failedChunks > 0 && (
                        <div className="mt-2 flex items-center gap-2 text-xs text-red-500">
                          <AlertCircle className="w-3 h-3" />
                          {participant.failedChunks} chunk{participant.failedChunks > 1 ? 's' : ''} failed
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Upload Timeline */}
              <div className="bg-gray-800/50 rounded-lg p-4 border border-gray-700/50">
                <h4 className="text-sm font-semibold text-white mb-3">Upload Timeline</h4>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <div className="text-gray-400">Upload Duration</div>
                    <div className="text-white font-medium">
                      {formatDuration(analytics.uploadDuration)}
                    </div>
                  </div>
                  <div>
                    <div className="text-gray-400">Completed At</div>
                    <div className="text-white font-medium">
                      {new Date(analytics.uploadEndTime).toLocaleTimeString()}
                    </div>
                  </div>
                </div>
              </div>

              {/* Issues & Warnings */}
              {analytics.failedChunks > 0 && (
                <div className="bg-red-900/20 border border-red-700/30 rounded-lg p-4">
                  <div className="flex items-start gap-3">
                    <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-sm font-semibold text-red-400 mb-1">
                        Upload Issues Detected
                      </h4>
                      <p className="text-sm text-gray-400">
                        {analytics.failedChunks} chunk{analytics.failedChunks > 1 ? 's' : ''} failed
                        to upload. This may indicate network issues during the recording. Consider
                        retrying the failed uploads or re-recording if quality is compromised.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="text-center py-12 text-gray-500">
              <AlertCircle className="w-12 h-12 mx-auto mb-4 opacity-50" />
              <p>Unable to load analytics data</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="sticky bottom-0 bg-gradient-to-t from-gray-900 to-gray-900/95 backdrop-blur-sm border-t border-gray-800 p-6">
          <button
            onClick={onClose}
            className="w-full px-6 py-3 bg-[#FF6600] hover:bg-[#FF6600]/90 text-white font-semibold rounded-lg transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
