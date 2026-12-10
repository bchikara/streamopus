from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
from TTS.api import TTS
from service_guard import protect
import os
import hashlib
import re
import logging
import shutil
from pydub import AudioSegment
from pydub.utils import which

# Error reporting to Sentry, only when SENTRY_DSN is set (and the package is installed).
try:
    import sentry_sdk
    if os.environ.get('SENTRY_DSN'):
        sentry_sdk.init(dsn=os.environ['SENTRY_DSN'], environment=os.environ.get('NODE_ENV', 'development'), traces_sample_rate=0.0, send_default_pii=False)
except ImportError:
    pass

AudioSegment.converter = which("ffmpeg")
AudioSegment.ffmpeg = which("ffmpeg")
AudioSegment.ffprobe = which("ffprobe")

app = Flask(__name__)
CORS(app)
# Making speech needs the backend's shared secret (service_guard.py); health, the voice list and
# finished files (unguessable hashed names) stay open.
protect(app, ['/generate', '/clone', '/preview'])

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

OUTPUT_DIR = "/tmp/tts-outputs"
os.makedirs(OUTPUT_DIR, exist_ok=True)

tts_models = {}

MAX_CHUNK_SIZE = 4500
SENTENCE_END_PATTERN = r'(?<=[.!?])\s+'

VOICE_MODELS = {
    "jenny":       {"id": "jenny",       "name": "Jenny",       "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p225", "description": "Clear, professional female voice",    "quality": "high"},
    "emily":       {"id": "emily",       "name": "Emily",       "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p227", "description": "Smooth, natural female voice",         "quality": "high"},
    "mary":        {"id": "mary",        "name": "Mary",        "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p237", "description": "Expressive, warm female voice",        "quality": "high"},
    "sarah":       {"id": "sarah",       "name": "Sarah",       "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p240", "description": "Energetic, upbeat female voice",       "quality": "high"},
    "rachel":      {"id": "rachel",      "name": "Rachel",      "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p243", "description": "Confident, articulate female voice",   "quality": "high"},
    "laura":       {"id": "laura",       "name": "Laura",       "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p244", "description": "Gentle, soothing female voice",        "quality": "high"},
    "emma":        {"id": "emma",        "name": "Emma",        "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p245", "description": "Bright, cheerful female voice",        "quality": "high"},
    "sophia":      {"id": "sophia",      "name": "Sophia",      "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p246", "description": "Professional, polished female voice",  "quality": "high"},
    "olivia":      {"id": "olivia",      "name": "Olivia",      "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p247", "description": "Friendly, approachable female voice",  "quality": "high"},
    "isabella":    {"id": "isabella",    "name": "Isabella",    "gender": "female", "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p250", "description": "Elegant, refined female voice",        "quality": "high"},
    "james":       {"id": "james",       "name": "James",       "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p226", "description": "Strong, confident male voice",         "quality": "high"},
    "david":       {"id": "david",       "name": "David",       "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p228", "description": "Deep, authoritative male voice",       "quality": "high"},
    "michael":     {"id": "michael",     "name": "Michael",     "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p229", "description": "Professional, articulate male voice",  "quality": "high"},
    "alex":        {"id": "alex",        "name": "Alex",        "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p230", "description": "Versatile, clear male voice",          "quality": "high"},
    "william":     {"id": "william",     "name": "William",     "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p231", "description": "Calm, steady male voice",              "quality": "high"},
    "robert":      {"id": "robert",      "name": "Robert",      "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p232", "description": "Mature, reliable male voice",          "quality": "high"},
    "thomas":      {"id": "thomas",      "name": "Thomas",      "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p233", "description": "Friendly, engaging male voice",        "quality": "high"},
    "christopher": {"id": "christopher", "name": "Christopher", "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p236", "description": "Dynamic, energetic male voice",        "quality": "high"},
    "daniel":      {"id": "daniel",      "name": "Daniel",      "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p239", "description": "Warm, approachable male voice",        "quality": "high"},
    "matthew":     {"id": "matthew",     "name": "Matthew",     "gender": "male",   "language": "en", "model": "tts_models/en/vctk/vits", "speaker": "p256", "description": "Smooth, sophisticated male voice",     "quality": "high"},
    "clone": {
        "id": "clone", "name": "Voice Clone", "gender": "neutral", "language": "en",
        "model": "tts_models/multilingual/multi-dataset/xtts_v2",
        "description": "Clone any voice with a sample", "quality": "excellent", "supports_cloning": True,
    },
}


XTTS_MODEL = "tts_models/multilingual/multi-dataset/xtts_v2"
# XTTS v2's languages, in Cue's codes (backend utils/languages/providerLanguages.ts XTTS_LANGUAGES); XTTS says zh-cn.
XTTS_LANGUAGES = ["en", "es", "fr", "de", "it", "pt", "pl", "tr", "ru", "nl", "cs", "ar", "zh", "ja", "hu", "ko", "hi"]
# Voices in other languages: XTTS's own built-in studio speakers (stock voices, nobody's cloned voice).
# Off unless TTS_XTTS=1: the model is a 1.8 GB download under a non-commercial licence (dev only).
XTTS_ON = os.environ.get("TTS_XTTS") == "1"
XTTS_VOICES = {
    "ana":    {"id": "ana",    "name": "Ana",    "gender": "female", "language": "multi", "model": XTTS_MODEL, "xtts_speaker": "Ana Florence", "description": "Warm female voice, many languages", "quality": "high"},
    "damien": {"id": "damien", "name": "Damien", "gender": "male",   "language": "multi", "model": XTTS_MODEL, "xtts_speaker": "Damien Black", "description": "Calm male voice, many languages",  "quality": "high"},
}
if XTTS_ON:
    VOICE_MODELS.update(XTTS_VOICES)


def voice_languages(v):
    return XTTS_LANGUAGES if v.get("xtts_speaker") else [v["language"]]


def chunk_text_intelligently(text, max_size=MAX_CHUNK_SIZE):
    if len(text) <= max_size:
        return [text]

    sentences = re.split(SENTENCE_END_PATTERN, text.strip())
    chunks = []
    current_chunk = ""

    for sentence in sentences:
        if len(sentence) > max_size:
            if current_chunk:
                chunks.append(current_chunk.strip())
                current_chunk = ""
            for part in re.split(r'(?<=[,;:])\s+', sentence):
                if len(current_chunk) + len(part) + 1 <= max_size:
                    current_chunk += (" " if current_chunk else "") + part
                else:
                    if current_chunk:
                        chunks.append(current_chunk.strip())
                    current_chunk = part
        else:
            test_chunk = current_chunk + (" " if current_chunk else "") + sentence
            if len(test_chunk) <= max_size:
                current_chunk = test_chunk
            else:
                if current_chunk:
                    chunks.append(current_chunk.strip())
                current_chunk = sentence

    if current_chunk:
        chunks.append(current_chunk.strip())

    return chunks


def merge_audio_files(audio_files, output_path):
    if not audio_files:
        raise ValueError("No audio files to merge")

    if len(audio_files) == 1:
        shutil.copy(audio_files[0], output_path)
        return output_path

    combined = AudioSegment.empty()
    for f in audio_files:
        combined += AudioSegment.from_wav(f)

    combined.export(output_path, format="wav")

    for f in audio_files:
        try:
            os.remove(f)
        except Exception:
            pass

    return output_path


def get_tts_model(model_name):
    if model_name not in tts_models:
        logger.info(f"Loading TTS model: {model_name}")
        tts_models[model_name] = TTS(model_name)
    return tts_models[model_name]


@app.route('/health', methods=['GET'])
def health():
    return jsonify({
        "status": "healthy",
        "service": "tts-service",
        "models_loaded": len(tts_models),
        "available_voices": len(VOICE_MODELS),
    })


@app.route('/voices', methods=['GET'])
def get_voices():
    return jsonify({
        "success": True,
        "voices": [
            {
                "id": v["id"],
                "name": v["name"],
                "gender": v["gender"],
                "language": v["language"],
                "description": v["description"],
                "quality": v.get("quality", "medium"),
                "supportsCloning": v.get("supports_cloning", False),
                "languages": voice_languages(v),
            }
            # The cloning entry is not a voice anyone can pick (cloning needs recorded consent first).
            for v in VOICE_MODELS.values() if not v.get("supports_cloning")
        ],
    })


@app.route('/generate', methods=['POST'])
def generate_voice():
    try:
        data = request.json

        if not data or 'text' not in data:
            return jsonify({"success": False, "message": "Text is required"}), 400

        text = data['text'].strip()
        if not text:
            return jsonify({"success": False, "message": "Text cannot be empty"}), 400

        voice_id = data.get('voiceId', 'jenny')
        if voice_id not in VOICE_MODELS:
            voice_id = 'jenny'

        voice_config = VOICE_MODELS[voice_id]
        language = (data.get('language') or 'en').strip()
        if voice_config.get('supports_cloning') or language not in voice_languages(voice_config):
            return jsonify({"success": False, "message": "This voice does not speak that language"}), 400

        text_hash = hashlib.md5(f"{text}{voice_id}{language}".encode()).hexdigest()
        wav_path = os.path.join(OUTPUT_DIR, f"{voice_id}_{text_hash}.wav")
        mp3_path = os.path.join(OUTPUT_DIR, f"{voice_id}_{text_hash}.mp3")

        if not os.path.exists(mp3_path):
            text_chunks = chunk_text_intelligently(text)
            tts = get_tts_model(voice_config['model'])

            chunk_files = []
            for i, chunk in enumerate(text_chunks, 1):
                chunk_path = os.path.join(OUTPUT_DIR, f"{voice_id}_{text_hash}_chunk{i}.wav") if len(text_chunks) > 1 else wav_path

                if voice_config.get('xtts_speaker'):
                    tts.tts_to_file(text=chunk, speaker=voice_config['xtts_speaker'], language='zh-cn' if language == 'zh' else language, file_path=chunk_path)
                elif 'speaker' in voice_config:
                    tts.tts_to_file(text=chunk, speaker=voice_config['speaker'], file_path=chunk_path)
                else:
                    tts.tts_to_file(text=chunk, file_path=chunk_path)

                chunk_files.append(chunk_path)

            if len(chunk_files) > 1:
                merge_audio_files(chunk_files, wav_path)

            try:
                AudioSegment.from_wav(wav_path).export(mp3_path, format="mp3", bitrate="192k")
                os.remove(wav_path)
            except Exception as e:
                logger.error(f"MP3 conversion failed: {e}")
                mp3_path = wav_path

        output_filename = os.path.basename(mp3_path)
        file_size = os.path.getsize(mp3_path)

        try:
            duration = round(len(AudioSegment.from_mp3(mp3_path)) / 1000.0, 2)
        except Exception:
            duration = round(file_size / 32000, 2)

        return jsonify({
            "success": True,
            "audioUrl": f"http://localhost:5001/outputs/{output_filename}",
            "duration": duration,
            "voiceName": voice_config['name'],
            "fileSize": file_size,
            "filename": output_filename,
        })

    except Exception as e:
        import traceback
        logger.error(f"TTS generation failed: {e}\n{traceback.format_exc()}")
        return jsonify({"success": False, "message": f"Failed to generate voice: {str(e)}"}), 500


@app.route('/clone', methods=['POST'])
def clone_voice():
    try:
        import base64

        data = request.json
        text = data.get('text', '').strip()
        reference_audio_base64 = data.get('referenceAudio')

        if not text or not reference_audio_base64:
            return jsonify({"success": False, "message": "Text and reference audio are required"}), 400

        audio_data = base64.b64decode(reference_audio_base64)
        ref_audio_path = os.path.join(OUTPUT_DIR, f"ref_{hashlib.md5(audio_data).hexdigest()}.wav")
        with open(ref_audio_path, 'wb') as f:
            f.write(audio_data)

        output_filename = f"cloned_{hashlib.md5(text.encode()).hexdigest()}.wav"
        output_path = os.path.join(OUTPUT_DIR, output_filename)

        tts = get_tts_model("tts_models/multilingual/multi-dataset/xtts_v2")
        tts.tts_to_file(text=text, speaker_wav=ref_audio_path, language="en", file_path=output_path)

        os.remove(ref_audio_path)

        return send_file(output_path, mimetype='audio/wav', as_attachment=True, download_name=output_filename)

    except Exception as e:
        logger.error(f"Voice cloning failed: {str(e)}")
        return jsonify({"success": False, "message": f"Failed to clone voice: {str(e)}"}), 500


@app.route('/preview/<voice_id>', methods=['GET'])
def get_preview(voice_id):
    preview_text = "Hello, this is a preview of my voice. I can help you create professional voice overs for your content."

    try:
        if voice_id not in VOICE_MODELS:
            return jsonify({"success": False, "message": "Invalid voice ID"}), 400

        voice_config = VOICE_MODELS[voice_id]
        preview_path = os.path.join(OUTPUT_DIR, f"preview_{voice_id}.wav")

        if os.path.exists(preview_path):
            return send_file(preview_path, mimetype='audio/wav')

        tts = get_tts_model(voice_config['model'])

        if 'speaker' in voice_config:
            tts.tts_to_file(text=preview_text, speaker=voice_config['speaker'], file_path=preview_path)
        else:
            tts.tts_to_file(text=preview_text, file_path=preview_path)

        return send_file(preview_path, mimetype='audio/wav')

    except Exception as e:
        logger.error(f"Preview generation failed: {str(e)}")
        return jsonify({"success": False, "message": str(e)}), 500


@app.route('/outputs/<filename>', methods=['GET'])
def serve_output(filename):
    try:
        file_path = os.path.join(OUTPUT_DIR, filename)
        if not os.path.exists(file_path):
            return jsonify({"success": False, "message": "File not found"}), 404

        response = send_file(file_path, mimetype='audio/wav')
        response.headers['Access-Control-Allow-Origin'] = '*'
        response.headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS'
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
        return response

    except Exception as e:
        logger.error(f"Error serving file: {str(e)}")
        return jsonify({"success": False, "message": str(e)}), 500


if __name__ == '__main__':
    # Port 5001: avoids macOS AirPlay (5000) and Node server (8000); reloader disabled to prevent double model load
    app.run(host=os.environ.get('HOST', '127.0.0.1'), port=int(os.environ.get('PORT', 5001)), debug=False)
