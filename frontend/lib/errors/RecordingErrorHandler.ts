import { logger } from '@/lib/logger';
/**
 * Recording Error Handler
 * Provides user-friendly error messages with actionable recovery suggestions
 */

export interface RecordingError {
  title: string;
  message: string;
  technicalDetails?: string;
  recoverySuggestions: string[];
  severity: 'warning' | 'error' | 'critical';
  canRetry: boolean;
}

export class RecordingErrorHandler {
  /**
   * Parse and enhance error messages with user-friendly suggestions
   */
  static handleError(error: Error | string, context?: string): RecordingError {
    const errorMessage = typeof error === 'string' ? error : error.message;
    const errorString = errorMessage.toLowerCase();

    // Storage quota errors
    if (errorString.includes('quota') || errorString.includes('storage')) {
      return {
        title: 'Storage Space Running Low',
        message: 'Your browser is running out of storage space for recording.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Free up browser storage by closing other tabs',
          'Clear browser cache and cookies',
          'Delete old recordings from this site',
          'Use a different browser with more available storage',
          'Reduce recording quality in settings to use less storage',
        ],
        severity: 'critical',
        canRetry: false,
      };
    }

    // Network/Upload errors
    if (
      errorString.includes('network') ||
      errorString.includes('fetch') ||
      errorString.includes('upload') ||
      errorString.includes('failed to fetch')
    ) {
      return {
        title: 'Network Connection Issue',
        message: 'Unable to upload recording chunks due to network problems.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Check your internet connection',
          'Wait a moment and try again - uploads will retry automatically',
          'Pause uploads if on a metered connection',
          'Move to a location with better WiFi signal',
          'Switch to a more stable network connection',
        ],
        severity: 'warning',
        canRetry: true,
      };
    }

    // Media device errors
    if (
      errorString.includes('notfound') ||
      errorString.includes('device') ||
      errorString.includes('camera') ||
      errorString.includes('microphone')
    ) {
      return {
        title: 'Camera or Microphone Not Found',
        message: 'Unable to access your camera or microphone.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Check that your camera/microphone is connected',
          'Grant permission to use camera/microphone in browser settings',
          'Close other apps that might be using your camera/microphone',
          'Refresh the page and try again',
          'Check device settings to ensure camera/mic is enabled',
        ],
        severity: 'error',
        canRetry: true,
      };
    }

    // Permission errors
    if (
      errorString.includes('permission') ||
      errorString.includes('denied') ||
      errorString.includes('notallowed')
    ) {
      return {
        title: 'Permission Denied',
        message: 'Browser permissions are required to record.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Click the camera/microphone icon in your browser address bar',
          'Select "Allow" for camera and microphone access',
          'Refresh the page after granting permissions',
          'Check browser settings to ensure permissions are enabled',
          'Try using a different browser if issues persist',
        ],
        severity: 'error',
        canRetry: true,
      };
    }

    // Browser not supported
    if (
      errorString.includes('notsupported') ||
      errorString.includes('not supported') ||
      errorString.includes('unsupported')
    ) {
      return {
        title: 'Browser Not Supported',
        message: 'Your browser does not support this recording feature.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Update your browser to the latest version',
          'Use a modern browser like Chrome, Firefox, or Edge',
          'Enable experimental features in browser settings if available',
          'Contact support if you believe this is an error',
        ],
        severity: 'critical',
        canRetry: false,
      };
    }

    // Recording state errors
    if (errorString.includes('already recording') || errorString.includes('invalid state')) {
      return {
        title: 'Recording State Error',
        message: 'Unable to start recording due to invalid state.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Stop the current recording before starting a new one',
          'Refresh the page and try again',
          'Check that no other recording is in progress',
          'Wait a moment for the previous recording to finish uploading',
        ],
        severity: 'warning',
        canRetry: true,
      };
    }

    // Socket/Connection errors
    if (
      errorString.includes('socket') ||
      errorString.includes('disconnect') ||
      errorString.includes('connection')
    ) {
      return {
        title: 'Connection Lost',
        message: 'Lost connection to the recording server.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Check your internet connection',
          'Wait for automatic reconnection (should happen within 30 seconds)',
          'Refresh the page if reconnection fails',
          'Recording will resume automatically after reconnection',
          'Contact support if connection issues persist',
        ],
        severity: 'warning',
        canRetry: true,
      };
    }

    // Authentication errors
    if (
      errorString.includes('unauthorized') ||
      errorString.includes('authentication') ||
      errorString.includes('401')
    ) {
      return {
        title: 'Authentication Required',
        message: 'You need to be logged in to record.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Log in again to continue',
          'Refresh the page and sign in',
          'Clear browser cookies and log in again',
          'Contact support if you continue to have issues',
        ],
        severity: 'critical',
        canRetry: false,
      };
    }

    // Server errors
    if (
      errorString.includes('500') ||
      errorString.includes('server error') ||
      errorString.includes('internal')
    ) {
      return {
        title: 'Server Error',
        message: 'The recording server encountered an error.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Wait a moment and try again',
          'The server team has been notified',
          'Check status page for any ongoing issues',
          'Contact support if the error persists',
          'Your recording data is safe and will retry automatically',
        ],
        severity: 'error',
        canRetry: true,
      };
    }

    // Max retries exceeded
    if (errorString.includes('max retries') || errorString.includes('retry')) {
      return {
        title: 'Upload Failed After Multiple Attempts',
        message: 'Unable to upload recording chunks after several retries.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'Check your internet connection stability',
          'Try uploading again manually from the upload sidebar',
          'Wait for a better network connection before retrying',
          'Contact support with your recording ID for assistance',
          'Your recording data is saved locally and can be uploaded later',
        ],
        severity: 'error',
        canRetry: true,
      };
    }

    // Timeout errors
    if (errorString.includes('timeout') || errorString.includes('timed out')) {
      return {
        title: 'Upload Taking Too Long',
        message: 'Recording upload is taking longer than expected.',
        technicalDetails: errorMessage,
        recoverySuggestions: [
          'This is normal for large recordings on slow connections',
          'Upload will continue in the background',
          'Pause uploads if you need to use bandwidth for other tasks',
          'You can close the tab - uploads will resume when you return',
          'Check upload progress in the sidebar',
        ],
        severity: 'warning',
        canRetry: false,
      };
    }

    // Generic error with context
    return {
      title: context ? `${context} Error` : 'Recording Error',
      message: 'An unexpected error occurred during recording.',
      technicalDetails: errorMessage,
      recoverySuggestions: [
        'Refresh the page and try again',
        'Check your internet connection',
        'Update your browser to the latest version',
        'Contact support if the issue persists',
        'Include the technical details below when reporting this issue',
      ],
      severity: 'error',
      canRetry: true,
    };
  }

  /**
   * Format error for display in toast
   */
  static formatForToast(error: RecordingError): { title: string; message: string } {
    const suggestion = error.recoverySuggestions[0]; // First suggestion
    return {
      title: error.title,
      message: `${error.message} ${suggestion ? `\n💡 ${suggestion}` : ''}`,
    };
  }

  /**
   * Format error for detailed modal display
   */
  static formatForModal(error: RecordingError): {
    title: string;
    message: string;
    suggestions: string[];
    showTechnical: boolean;
    technicalDetails?: string;
  } {
    return {
      title: error.title,
      message: error.message,
      suggestions: error.recoverySuggestions,
      showTechnical: !!error.technicalDetails,
      technicalDetails: error.technicalDetails,
    };
  }

  /**
   * Determine if error should show a retry button
   */
  static canRetry(error: RecordingError): boolean {
    return error.canRetry;
  }

  /**
   * Get severity icon/color
   */
  static getSeverityStyle(severity: RecordingError['severity']): {
    icon: string;
    color: string;
    bgColor: string;
  } {
    switch (severity) {
      case 'warning':
        return {
          icon: '⚠️',
          color: 'text-yellow-500',
          bgColor: 'bg-yellow-900/20 border-yellow-700/30',
        };
      case 'error':
        return {
          icon: '❌',
          color: 'text-red-500',
          bgColor: 'bg-red-900/20 border-red-700/30',
        };
      case 'critical':
        return {
          icon: '🚨',
          color: 'text-red-600',
          bgColor: 'bg-red-900/30 border-red-700/50',
        };
      default:
        return {
          icon: 'ℹ️',
          color: 'text-blue-500',
          bgColor: 'bg-blue-900/20 border-blue-700/30',
        };
    }
  }
}

/**
 * Helper function to quickly handle and display errors
 */
export function handleRecordingError(
  error: Error | string,
  context?: string,
  showToast?: (message: string, type: 'success' | 'error' | 'warning') => void
): RecordingError {
  const enhancedError = RecordingErrorHandler.handleError(error, context);
  const { title, message } = RecordingErrorHandler.formatForToast(enhancedError);

  // Show toast if function provided
  if (showToast) {
    const toastType = enhancedError.severity === 'warning' ? 'warning' : 'error';
    showToast(`${title}: ${message}`, toastType);
  }

  // Log to console with full details
  logger.error(`[RecordingError] ${title}:`, {
    message: enhancedError.message,
    technical: enhancedError.technicalDetails,
    suggestions: enhancedError.recoverySuggestions,
    severity: enhancedError.severity,
  });

  return enhancedError;
}
