from flask import Flask, request, jsonify
from flask_cors import CORS
from engines import config_from_env, load_engine, model_languages
from service_guard import allowed_dirs, protect, safe_path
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
# Work needs the backend's shared secret; files only from the shared temp folder (service_guard.py).
protect(app, ['/transcribe'])
AUDIO_DIRS = allowed_dirs()

BACKEND_URL = os.environ.get('BACKEND_URL', 'http://localhost:8000')
PROGRESS_MIN_STEP = 5

CONFIG = config_from_env()
print(f"Loading {CONFIG['engine']} engine, model {CONFIG['model']}...")
engine = load_engine(CONFIG)
print(f"Model loaded: {engine.name} {engine.model_name} on {engine.device} ({engine.compute_type})")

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
        'engine': engine.name,
        'model': engine.model_name,
        'timestamp': datetime.now().isoformat()
    })


@app.route('/transcribe', methods=['POST'])
def transcribe_audio():
    try:
        data = request.get_json()

        if not data or 'audio_path' not in data:
            return jsonify({'success': False, 'error': 'Missing audio_path'}), 400

        audio_path = safe_path(data['audio_path'], AUDIO_DIRS)
        language = data.get('language', None)
        recording_id = data.get('recording_id', None)

        if audio_path is None:
            return jsonify({'success': False, 'error': 'audio_path is not in an allowed folder'}), 400
        if not os.path.isfile(audio_path):
            return jsonify({'success': False, 'error': 'Audio file not found'}), 404

        if recording_id:
            send_progress_update(recording_id, 10, 'Transcription started...')

        last_progress = [10]

        def on_progress(percent):
            if recording_id and percent >= last_progress[0] + PROGRESS_MIN_STEP:
                send_progress_update(recording_id, percent, f'Processing... {percent}%')
                last_progress[0] = percent

        transcript = engine.transcribe(audio_path, language=language, on_progress=on_progress)

        if recording_id:
            send_progress_update(recording_id, 95, 'Finalizing transcript...')

        return jsonify({'success': True, 'transcript': transcript})

    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/languages', methods=['GET'])
def list_languages():
    """The languages this model can transcribe, and that it detects the language when none is given."""
    english_only = engine.model_name.endswith('.en')
    codes = ['en'] if english_only else model_languages(engine.name)
    return jsonify({'model': engine.model_name, 'detect': not english_only, 'languages': codes})


AVAILABLE_MODELS = [
    {'name': 'tiny', 'size': '39 MB', 'accuracy': 'lowest'},
    {'name': 'base', 'size': '74 MB', 'accuracy': 'low'},
    {'name': 'small', 'size': '244 MB', 'accuracy': 'medium'},
    {'name': 'medium', 'size': '769 MB', 'accuracy': 'high'},
    {'name': 'large-v3', 'size': '1550 MB', 'accuracy': 'highest'},
]


@app.route('/models', methods=['GET'])
def list_models():
    return jsonify({
        'engine': engine.name,
        'current_model': engine.model_name,
        'device': engine.device,
        'compute_type': engine.compute_type,
        'beam_size': CONFIG['beam_size'],
        'vad_filter': CONFIG['vad_filter'] if CONFIG['engine'] == 'faster' else False,
        'available_models': [
            {'name': m['name'], 'size': m['size'], 'accuracy': m['accuracy'], 'current': m['name'] == engine.model_name}
            for m in AVAILABLE_MODELS
        ]
    })


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5002))
    print(f"Transcription service starting on port {port}")
    get_socket_client()
    # Local development: this machine only (containers run gunicorn on 0.0.0.0 inside their own network).
    app.run(host=os.environ.get('HOST', '127.0.0.1'), port=port, debug=False, use_reloader=False)
