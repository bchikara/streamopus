from flask import Flask, request, jsonify
from flask_cors import CORS
from faster_whisper import WhisperModel
import os
import sys
import requests
import socketio
from datetime import datetime

# Error reporting to Sentry, only when SENTRY_DSN is set (and the package is installed).
try:
    import sentry_sdk
    if os.environ.get('SENTRY_DSN'):
        sentry_sdk.init(dsn=os.environ['SENTRY_DSN'], environment=os.environ.get('NODE_ENV', 'development'), traces_sample_rate=0.0, send_default_pii=False)
except ImportError:
    pass

app = Flask(__name__)
CORS(app)

BACKEND_URL = os.environ.get('BACKEND_URL', 'http://localhost:8000')
PROGRESS_MIN_STEP = 5

print("Loading faster-whisper model (small, int8)...")
model = WhisperModel("small", device="cpu", compute_type="int8")
print("Model loaded")

sio = None
sio_connected = False


def get_socket_client():
    global sio, sio_connected

    if sio is None:
        try:
            sio = socketio.Client(logger=False, engineio_logger=False)
            sio.connect(BACKEND_URL, transports=['websocket', 'polling'])
            sio_connected = True
        except Exception as e:
            print(f"Socket.IO connection failed: {e}", file=sys.stderr)
            sio_connected = False
    elif not sio_connected:
        try:
            if not sio.connected:
                sio.connect(BACKEND_URL, transports=['websocket', 'polling'])
                sio_connected = True
        except Exception:
            pass

    return sio if sio_connected else None


def send_progress_update(recording_id, progress_percent, status='Transcribing...'):
    try:
        socket_client = get_socket_client()
        if socket_client and socket_client.connected:
            socket_client.emit('transcript-progress', {
                'recordingId': recording_id,
                'progress': progress_percent,
                'status': status
            })
        else:
            requests.post(
                f'{BACKEND_URL}/api/transcription/progress',
                json={'recordingId': recording_id, 'progress': progress_percent},
                headers={'x-webhook-secret': os.environ.get('TRANSCRIPTION_WEBHOOK_SECRET', '')},
                timeout=2
            )
    except Exception as e:
        print(f"Failed to send progress update: {e}", file=sys.stderr)


@app.route('/health', methods=['GET'])
def health():
    return jsonify({
        'status': 'healthy',
        'service': 'transcription',
        'model': 'whisper-small',
        'timestamp': datetime.now().isoformat()
    })


@app.route('/transcribe', methods=['POST'])
def transcribe_audio():
    try:
        data = request.get_json()

        if not data or 'audio_path' not in data:
            return jsonify({'success': False, 'error': 'Missing audio_path'}), 400

        audio_path = data['audio_path']
        language = data.get('language', None)
        recording_id = data.get('recording_id', None)

        if not os.path.exists(audio_path):
            return jsonify({'success': False, 'error': f'Audio file not found: {audio_path}'}), 404

        segments_iterator, info = model.transcribe(audio_path, word_timestamps=True, language=language)

        if recording_id:
            send_progress_update(recording_id, 10, 'Transcription started...')

        segments = []
        estimated_duration = info.duration if info.duration > 0 else 60
        last_progress = 10

        for segment in segments_iterator:
            segments.append(segment)
            if estimated_duration > 0 and segment.end > 0:
                segment_progress = min(int(10 + (segment.end / estimated_duration) * 80), 90)
                if recording_id and segment_progress >= last_progress + PROGRESS_MIN_STEP:
                    send_progress_update(recording_id, segment_progress, f'Processing... {segment_progress}%')
                    last_progress = segment_progress

        if recording_id:
            send_progress_update(recording_id, 95, 'Finalizing transcript...')

        full_text = ' '.join(segment.text.strip() for segment in segments)

        words = []
        for segment in segments:
            if hasattr(segment, 'words') and segment.words:
                for word in segment.words:
                    word_text = str(word.word).strip()
                    if not word_text:
                        continue
                    words.append({
                        'start': round(word.start, 2),
                        'end': round(word.end, 2),
                        'text': word_text,
                        'confidence': round(word.probability, 2) if hasattr(word, 'probability') else 1.0
                    })
            else:
                segment_text = segment.text.strip()
                if segment_text:
                    words.append({
                        'start': round(segment.start, 2),
                        'end': round(segment.end, 2),
                        'text': segment_text,
                        'confidence': 1.0
                    })

        return jsonify({
            'success': True,
            'transcript': {
                'language': info.language,
                'words': words,
                'fullText': full_text.strip(),
                'duration': round(info.duration, 2)
            }
        })

    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/models', methods=['GET'])
def list_models():
    return jsonify({
        'engine': 'faster-whisper',
        'current_model': 'small',
        'compute_type': 'int8',
        'available_models': [
            {'name': 'tiny', 'size': '39 MB', 'accuracy': 'lowest'},
            {'name': 'base', 'size': '74 MB', 'accuracy': 'low'},
            {'name': 'small', 'size': '244 MB', 'accuracy': 'medium', 'current': True},
            {'name': 'medium', 'size': '769 MB', 'accuracy': 'high'},
            {'name': 'large', 'size': '1550 MB', 'accuracy': 'highest'},
        ]
    })


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5002))
    print(f"Transcription service starting on port {port}")
    get_socket_client()
    app.run(host='0.0.0.0', port=port, debug=False, use_reloader=False)
