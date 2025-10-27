from flask import Flask, request, jsonify
from flask_cors import CORS
from faster_whisper import WhisperModel
import os
import json
from datetime import datetime
import requests
import sys
import threading
import socketio

app = Flask(__name__)
CORS(app)

# Load faster-whisper model (small for balance of speed/accuracy)
# Using int8 quantization for 4x less memory and faster inference
print("🎤 Loading faster-whisper model (small with int8 quantization)...")
print("   This will download the model on first run...")
model = WhisperModel("small", device="cpu", compute_type="int8")
print("✅ faster-whisper model loaded successfully!")
print("   Expected performance: 4-5x faster than OpenAI Whisper")

# Global variable to store progress tracking
progress_tracking = {}
BACKEND_URL = os.environ.get('BACKEND_URL', 'http://localhost:8000')

# Initialize Socket.IO client (will connect lazily on first use)
sio = None
sio_connected = False

def get_socket_client():
    """Get or create Socket.IO client connection"""
    global sio, sio_connected

    if sio is None:
        try:
            print(f"🔌 Connecting to backend Socket.IO server at {BACKEND_URL}...")
            sio = socketio.Client(logger=False, engineio_logger=False)
            sio.connect(BACKEND_URL, transports=['websocket', 'polling'])
            sio_connected = True
            print("✅ Connected to backend Socket.IO server!")
        except Exception as e:
            print(f"⚠️  Failed to connect to backend Socket.IO: {e}")
            print("   Will continue without real-time progress (HTTP fallback)")
            sio_connected = False
    elif not sio_connected:
        # Try to reconnect if previously failed
        try:
            if not sio.connected:
                print(f"🔄 Attempting to reconnect to Socket.IO...")
                sio.connect(BACKEND_URL, transports=['websocket', 'polling'])
                sio_connected = True
                print("✅ Reconnected to backend Socket.IO server!")
        except Exception as e:
            # Silently fail - fallback is already in place
            pass

    return sio if sio_connected else None

# Removed ProgressCapture class - we're simulating progress instead

@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({
        'status': 'healthy',
        'service': 'transcription',
        'model': 'whisper-small',
        'timestamp': datetime.now().isoformat()
    })

def send_progress_update(recording_id, progress_percent, status='Transcribing...'):
    """Send progress update to backend via Socket.IO (preferred) or HTTP POST (fallback)"""
    try:
        print(f"📤 [TRANSCRIPTION SERVICE] Sending progress: {progress_percent}% to backend")
        socket_client = get_socket_client()
        if socket_client and socket_client.connected:
            # Use Socket.IO for real-time progress updates
            print(f"   Using Socket.IO - Recording: {recording_id}")
            socket_client.emit('transcript-progress', {
                'recordingId': recording_id,
                'progress': progress_percent,
                'status': status
            })
            print(f"   ✅ Socket.IO emit successful: {progress_percent}%")
        else:
            # Fallback to HTTP POST if Socket.IO not available
            print(f"   Using HTTP fallback - Recording: {recording_id}")
            requests.post(
                f'{BACKEND_URL}/api/transcription/progress',
                json={
                    'recordingId': recording_id,
                    'progress': progress_percent
                },
                timeout=2
            )
            print(f"   ✅ HTTP POST successful: {progress_percent}%")
    except Exception as e:
        print(f"⚠️  Failed to send progress update: {e}")

@app.route('/transcribe', methods=['POST'])
def transcribe_audio():
    """
    Transcribe audio file and return transcript with word-level timestamps

    Request body:
    {
        "audio_path": "/absolute/path/to/audio.mp3",
        "language": "en" (optional, default: auto-detect),
        "recording_id": "123abc" (optional, for progress tracking)
    }

    Response:
    {
        "success": true,
        "transcript": {
            "language": "en",
            "words": [
                { "start": 0.0, "end": 0.5, "text": "Hello", "confidence": 0.95 },
                { "start": 0.5, "end": 1.2, "text": "world", "confidence": 0.98 }
            ],
            "fullText": "Hello world",
            "duration": 1.2
        }
    }
    """
    try:
        data = request.get_json()

        print("=" * 80)
        print("🎤 TRANSCRIBE ENDPOINT CALLED")
        print("=" * 80)
        print(f"📦 Request data received: {data}")
        print("=" * 80)

        if not data or 'audio_path' not in data:
            return jsonify({
                'success': False,
                'error': 'Missing audio_path in request body'
            }), 400

        audio_path = data['audio_path']
        language = data.get('language', None)  # None means auto-detect
        recording_id = data.get('recording_id', None)  # For progress tracking

        print(f"🔍 EXTRACTED VALUES:")
        print(f"   audio_path = {audio_path}")
        print(f"   language = {language}")
        print(f"   recording_id = {recording_id}")
        print(f"   recording_id TYPE = {type(recording_id)}")
        print(f"   recording_id BOOL = {bool(recording_id)}")
        print(f"   recording_id IS NONE = {recording_id is None}")
        print("=" * 80)

        # Verify file exists
        if not os.path.exists(audio_path):
            return jsonify({
                'success': False,
                'error': f'Audio file not found: {audio_path}'
            }), 404

        # Transcribe with word timestamps using faster-whisper
        print(f"🔧 Starting faster-whisper transcription for recording {recording_id or 'unknown'}")

        # faster-whisper returns (segments_iterator, info) tuple
        segments_iterator, info = model.transcribe(
            audio_path,
            word_timestamps=True,
            language=language
        )

        print(f"✅ Transcription started!")
        print(f"   Detected language: {info.language}")
        print(f"   Language probability: {info.language_probability:.2f}")
        print(f"   Duration: {info.duration:.2f}s")

        # Send initial progress
        if recording_id:
            send_progress_update(recording_id, 10, 'Transcription started...')

        # Convert iterator to list while sending progress updates
        # Process segments and track progress
        segments = []
        estimated_duration = info.duration if info.duration > 0 else 60  # Default to 60s if unknown
        last_progress = 10

        print(f"📊 Processing audio segments (estimated duration: {estimated_duration:.1f}s)...")

        for segment in segments_iterator:
            segments.append(segment)

            # Calculate progress based on segment timestamps (10% start + 80% processing + 10% finalization)
            if estimated_duration > 0 and segment.end > 0:
                # Map segment progress (0s -> 10%, duration -> 90%)
                segment_progress = int(10 + (segment.end / estimated_duration) * 80)
                segment_progress = min(segment_progress, 90)  # Cap at 90%

                # Only send update if progress increased by at least 5%
                if recording_id and segment_progress >= last_progress + 5:
                    send_progress_update(recording_id, segment_progress, f'Processing audio... {segment_progress}%')
                    last_progress = segment_progress

        # Send 95% progress before text extraction
        if recording_id:
            send_progress_update(recording_id, 95, 'Finalizing transcript...')

        # Extract full text from all segments
        full_text = " ".join([segment.text.strip() for segment in segments])
        print(f"   Full text preview: {full_text[:100]}...")

        # Extract words with timestamps from faster-whisper segments
        words = []
        skipped_empty_words = 0

        for segment in segments:
            # faster-whisper segments have .words attribute (list of Word objects)
            if hasattr(segment, 'words') and segment.words:
                # Process word-level timestamps
                for word in segment.words:
                    # Get word text and clean it
                    word_text = str(word.word).strip()

                    # Skip empty words, whitespace-only, or None
                    if not word_text or len(word_text) == 0:
                        skipped_empty_words += 1
                        print(f"⚠️  Skipping empty word at {word.start}s", file=sys.__stderr__)
                        continue

                    words.append({
                        'start': round(word.start, 2),
                        'end': round(word.end, 2),
                        'text': word_text,
                        'confidence': round(word.probability, 2) if hasattr(word, 'probability') else 1.0
                    })
            else:
                # Fallback: use segment-level timestamps
                segment_text = segment.text.strip()
                if segment_text:  # Only add if not empty
                    words.append({
                        'start': round(segment.start, 2),
                        'end': round(segment.end, 2),
                        'text': segment_text,
                        'confidence': 1.0
                    })

        if skipped_empty_words > 0:
            print(f"⚠️  Skipped {skipped_empty_words} empty words during transcription", file=sys.__stderr__)

        # Build response
        transcript = {
            'language': info.language,
            'words': words,
            'fullText': full_text.strip(),
            'duration': round(info.duration, 2)
        }

        return jsonify({
            'success': True,
            'transcript': transcript
        })

    except Exception as e:
        print(f"❌ Transcription error: {str(e)}")
        import traceback
        traceback.print_exc()

        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

@app.route('/models', methods=['GET'])
def list_models():
    """List available faster-whisper models"""
    return jsonify({
        'engine': 'faster-whisper',
        'current_model': 'small',
        'compute_type': 'int8',
        'performance_boost': '4-5x faster than OpenAI Whisper',
        'available_models': [
            {
                'name': 'tiny',
                'size': '39 MB',
                'speed': 'fastest (10x with faster-whisper)',
                'accuracy': 'lowest'
            },
            {
                'name': 'base',
                'size': '74 MB',
                'speed': 'very fast (8x with faster-whisper)',
                'accuracy': 'low'
            },
            {
                'name': 'small',
                'size': '244 MB',
                'speed': 'fast (5x with faster-whisper)',
                'accuracy': 'medium',
                'recommended': True,
                'current': True
            },
            {
                'name': 'medium',
                'size': '769 MB',
                'speed': 'medium (4x with faster-whisper)',
                'accuracy': 'high'
            },
            {
                'name': 'large',
                'size': '1550 MB',
                'speed': 'moderate (3x with faster-whisper)',
                'accuracy': 'highest'
            }
        ]
    })

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5002))
    print(f"\n🎤 Transcription Service starting on port {port}")
    print(f"   Using Whisper model: small")
    print(f"   Endpoints:")
    print(f"     - POST /transcribe - Transcribe audio file")
    print(f"     - GET  /health     - Health check")
    print(f"     - GET  /models     - List available models\n")

    # Connect to Socket.IO on startup (after backend is ready)
    socket_client = get_socket_client()
    if socket_client:
        print(f"✅ Socket.IO ready for real-time progress updates")
    else:
        print(f"⚠️  Socket.IO not connected - will use HTTP fallback")

    # DISABLE debug mode to avoid Flask's reloader caching issues
    # Use environment variable to control if needed
    app.run(host='0.0.0.0', port=port, debug=False, use_reloader=False)
