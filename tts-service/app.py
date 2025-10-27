"""
Free AI Voice Generation Service using Coqui TTS
No API keys required - completely free and open source
"""

from flask import Flask, request, jsonify, send_file
from flask_cors import CORS
from TTS.api import TTS
import os
import hashlib
import json
from datetime import datetime
import logging
import re
from pydub import AudioSegment
from pydub.utils import which

# Configure pydub to find ffmpeg
AudioSegment.converter = which("ffmpeg")
AudioSegment.ffmpeg = which("ffmpeg")
AudioSegment.ffprobe = which("ffprobe")

app = Flask(__name__)
CORS(app)

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Output directory for generated audio
OUTPUT_DIR = "/tmp/tts-outputs"
os.makedirs(OUTPUT_DIR, exist_ok=True)

# Initialize TTS models (lazy loading for better performance)
tts_models = {}

# Text chunking configuration
MAX_CHUNK_SIZE = 4500  # Leave buffer below 5000 limit
SENTENCE_END_PATTERN = r'(?<=[.!?])\s+'

def chunk_text_intelligently(text, max_size=MAX_CHUNK_SIZE):
    """
    Split text into chunks at sentence boundaries to stay under max_size.
    This ensures natural breaks in speech and avoids cutting mid-sentence.
    """
    # If text is small enough, return as single chunk
    if len(text) <= max_size:
        return [text]

    # Split into sentences
    sentences = re.split(SENTENCE_END_PATTERN, text.strip())

    chunks = []
    current_chunk = ""

    for sentence in sentences:
        # If a single sentence exceeds max_size, we need to split it further
        if len(sentence) > max_size:
            # If we have accumulated text, save it first
            if current_chunk:
                chunks.append(current_chunk.strip())
                current_chunk = ""

            # Split long sentence by commas, semicolons, or  colons
            sub_parts = re.split(r'(?<=[,;:])\s+', sentence)
            for part in sub_parts:
                if len(current_chunk) + len(part) + 1 <= max_size:
                    current_chunk += (" " if current_chunk else "") + part
                else:
                    if current_chunk:
                        chunks.append(current_chunk.strip())
                    current_chunk = part
        else:
            # Try to add sentence to current chunk
            test_chunk = current_chunk + (" " if current_chunk else "") + sentence
            if len(test_chunk) <= max_size:
                current_chunk = test_chunk
            else:
                # Current chunk is full, save it and start new one
                if current_chunk:
                    chunks.append(current_chunk.strip())
                current_chunk = sentence

    # Don't forget the last chunk
    if current_chunk:
        chunks.append(current_chunk.strip())

    return chunks

def merge_audio_files(audio_files, output_path):
    """
    Merge multiple audio files into a single file using pydub.
    """
    if not audio_files:
        raise ValueError("No audio files to merge")

    if len(audio_files) == 1:
        # If only one file, just copy it
        import shutil
        shutil.copy(audio_files[0], output_path)
        return output_path

    # Load and combine all audio files
    combined = AudioSegment.empty()
    for audio_file in audio_files:
        audio = AudioSegment.from_wav(audio_file)
        combined += audio

    # Export the combined audio
    combined.export(output_path, format="wav")

    # Clean up temporary files
    for audio_file in audio_files:
        try:
            os.remove(audio_file)
        except:
            pass

    return output_path

# Available free voice models
VOICE_MODELS = {
    # Female voices from VCTK corpus (verified by listening)
    "jenny": {
        "id": "jenny",
        "name": "Jenny",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p225",
        "description": "Clear, professional female voice",
        "quality": "high"
    },
    "emily": {
        "id": "emily",
        "name": "Emily",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p227",
        "description": "Smooth, natural female voice",
        "quality": "high"
    },
    "mary": {
        "id": "mary",
        "name": "Mary",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p237",
        "description": "Expressive, warm female voice",
        "quality": "high"
    },
    "sarah": {
        "id": "sarah",
        "name": "Sarah",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p240",
        "description": "Energetic, upbeat female voice",
        "quality": "high"
    },
    "rachel": {
        "id": "rachel",
        "name": "Rachel",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p243",
        "description": "Confident, articulate female voice",
        "quality": "high"
    },
    "laura": {
        "id": "laura",
        "name": "Laura",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p244",
        "description": "Gentle, soothing female voice",
        "quality": "high"
    },
    "emma": {
        "id": "emma",
        "name": "Emma",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p245",
        "description": "Bright, cheerful female voice",
        "quality": "high"
    },
    "sophia": {
        "id": "sophia",
        "name": "Sophia",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p246",
        "description": "Professional, polished female voice",
        "quality": "high"
    },
    "olivia": {
        "id": "olivia",
        "name": "Olivia",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p247",
        "description": "Friendly, approachable female voice",
        "quality": "high"
    },
    "isabella": {
        "id": "isabella",
        "name": "Isabella",
        "gender": "female",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p250",
        "description": "Elegant, refined female voice",
        "quality": "high"
    },

    # Male voices from VCTK corpus (verified by listening)
    "james": {
        "id": "james",
        "name": "James",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p226",
        "description": "Strong, confident male voice",
        "quality": "high"
    },
    "david": {
        "id": "david",
        "name": "David",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p228",
        "description": "Deep, authoritative male voice",
        "quality": "high"
    },
    "michael": {
        "id": "michael",
        "name": "Michael",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p229",
        "description": "Professional, articulate male voice",
        "quality": "high"
    },
    "alex": {
        "id": "alex",
        "name": "Alex",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p230",
        "description": "Versatile, clear male voice",
        "quality": "high"
    },
    "william": {
        "id": "william",
        "name": "William",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p231",
        "description": "Calm, steady male voice",
        "quality": "high"
    },
    "robert": {
        "id": "robert",
        "name": "Robert",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p232",
        "description": "Mature, reliable male voice",
        "quality": "high"
    },
    "thomas": {
        "id": "thomas",
        "name": "Thomas",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p233",
        "description": "Friendly, engaging male voice",
        "quality": "high"
    },
    "christopher": {
        "id": "christopher",
        "name": "Christopher",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p236",
        "description": "Dynamic, energetic male voice",
        "quality": "high"
    },
    "daniel": {
        "id": "daniel",
        "name": "Daniel",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p239",
        "description": "Warm, approachable male voice",
        "quality": "high"
    },
    "matthew": {
        "id": "matthew",
        "name": "Matthew",
        "gender": "male",
        "language": "en",
        "model": "tts_models/en/vctk/vits",
        "speaker": "p256",
        "description": "Smooth, sophisticated male voice",
        "quality": "high"
    },

    # Voice cloning model (can clone any voice!)
    "clone": {
        "id": "clone",
        "name": "Voice Clone",
        "gender": "neutral",
        "language": "en",
        "model": "tts_models/multilingual/multi-dataset/xtts_v2",
        "description": "Clone any voice with a sample",
        "quality": "excellent",
        "supports_cloning": True
    }
}


def get_tts_model(model_name):
    """Lazy load TTS models to save memory"""
    if model_name not in tts_models:
        logger.info(f"Loading TTS model: {model_name}")
        tts_models[model_name] = TTS(model_name)
        logger.info(f"Model loaded: {model_name}")
    return tts_models[model_name]


@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({
        "status": "healthy",
        "service": "Free TTS Service",
        "models_loaded": len(tts_models),
        "available_voices": len(VOICE_MODELS)
    })


@app.route('/voices', methods=['GET'])
def get_voices():
    """Get all available voice options"""
    voices = []
    for voice_id, voice_data in VOICE_MODELS.items():
        voices.append({
            "id": voice_data["id"],
            "name": voice_data["name"],
            "gender": voice_data["gender"],
            "language": voice_data["language"],
            "description": voice_data["description"],
            "quality": voice_data.get("quality", "medium"),
            "supportsCloning": voice_data.get("supports_cloning", False)
        })

    return jsonify({
        "success": True,
        "voices": voices
    })


@app.route('/generate', methods=['POST'])
def generate_voice():
    """Generate voice from text"""
    try:
        data = request.json

        # Validate input
        if not data or 'text' not in data:
            return jsonify({
                "success": False,
                "message": "Text is required"
            }), 400

        text = data['text'].strip()
        voice_id = data.get('voiceId', 'jenny')
        speed = data.get('speed', 1.0)

        # Validate text length
        if len(text) == 0:
            return jsonify({
                "success": False,
                "message": "Text cannot be empty"
            }), 400

        # Get voice configuration
        if voice_id not in VOICE_MODELS:
            voice_id = 'jenny'  # Default fallback

        voice_config = VOICE_MODELS[voice_id]

        # Generate unique filename (MP3 format)
        text_hash = hashlib.md5(f"{text}{voice_id}{speed}".encode()).hexdigest()
        wav_filename = f"{voice_id}_{text_hash}.wav"
        mp3_filename = f"{voice_id}_{text_hash}.mp3"
        wav_path = os.path.join(OUTPUT_DIR, wav_filename)
        mp3_path = os.path.join(OUTPUT_DIR, mp3_filename)
        output_path = wav_path  # Generate WAV first
        output_filename = mp3_filename  # Return MP3 to client

        # Check if MP3 already exists (cache)
        already_cached = os.path.exists(mp3_path)
        if not already_cached:
            print("\n" + "="*80)
            print("🎙️  TTS AUDIO GENERATION STARTED")
            print("="*80)
            logger.info(f"📝 Voice: {voice_config['name']} ({voice_config['description']})")
            logger.info(f"📏 Text length: {len(text)} characters (~{len(text.split())} words)")
            logger.info(f"⚙️  Model: {voice_config['model']}")
            logger.info(f"🔊 Speaker: {voice_config.get('speaker', 'default')}")

            # Check if text needs chunking
            needs_chunking = len(text) > MAX_CHUNK_SIZE
            if needs_chunking:
                text_chunks = chunk_text_intelligently(text)
                logger.info(f"📦 Text requires chunking: Split into {len(text_chunks)} parts")
                for i, chunk in enumerate(text_chunks, 1):
                    logger.info(f"   Chunk {i}: {len(chunk)} characters")
            else:
                text_chunks = [text]

            print("="*80)

            # Load model
            logger.info("📦 Loading TTS model...")
            tts = get_tts_model(voice_config['model'])
            logger.info("✅ Model loaded successfully")

            # Generate speech for each chunk
            chunk_files = []
            for i, chunk in enumerate(text_chunks, 1):
                if len(text_chunks) > 1:
                    logger.info(f"🎵 Synthesizing chunk {i}/{len(text_chunks)}...")

                chunk_filename = f"{voice_id}_{text_hash}_chunk{i}.wav" if len(text_chunks) > 1 else wav_filename
                chunk_path = os.path.join(OUTPUT_DIR, chunk_filename)

                if 'speaker' in voice_config:
                    # Multi-speaker model
                    tts.tts_to_file(
                        text=chunk,
                        speaker=voice_config['speaker'],
                        file_path=chunk_path
                    )
                else:
                    # Single-speaker model
                    tts.tts_to_file(
                        text=chunk,
                        file_path=chunk_path
                    )

                chunk_files.append(chunk_path)

                if len(text_chunks) > 1:
                    logger.info(f"   ✅ Chunk {i} complete")

            # Merge chunks if necessary
            if len(chunk_files) > 1:
                logger.info(f"🔗 Merging {len(chunk_files)} audio chunks...")
                merge_audio_files(chunk_files, output_path)
                logger.info(f"✅ Chunks merged successfully!")

            logger.info(f"✅ Audio synthesis complete!")
            logger.info(f"💾 WAV file saved: {wav_filename}")

            # Convert WAV to MP3
            logger.info(f"🔄 Converting WAV to MP3...")
            try:
                audio = AudioSegment.from_wav(wav_path)
                audio.export(mp3_path, format="mp3", bitrate="192k")
                logger.info(f"✅ MP3 conversion complete!")
                logger.info(f"💾 MP3 file saved: {mp3_filename}")

                # Delete the WAV file to save space
                os.remove(wav_path)
                logger.info(f"🗑️  WAV file deleted (keeping MP3 only)")
            except Exception as e:
                import traceback
                logger.error(f"❌ MP3 conversion failed: {e}")
                logger.error(f"🔍 Full traceback:\n{traceback.format_exc()}")
                logger.error(f"🔧 FFmpeg path: {which('ffmpeg')}")
                logger.error(f"🔧 FFprobe path: {which('ffprobe')}")
                # Fall back to WAV if conversion fails
                mp3_path = wav_path
                output_filename = wav_filename
                logger.warning(f"⚠️  Falling back to WAV format: {wav_filename}")

            print("="*80)
            print("✅ TTS AUDIO GENERATION COMPLETED")
            print("="*80 + "\n")
        else:
            logger.info(f"⚡ Using cached audio: {output_filename}")

        # Get file info from MP3
        file_size = os.path.getsize(mp3_path)

        # Calculate duration from MP3 file
        try:
            audio = AudioSegment.from_mp3(mp3_path)
            duration = len(audio) / 1000.0  # Convert milliseconds to seconds
        except:
            # Fallback: estimate duration from file size
            duration = file_size / 32000  # Rough estimate

        # Return JSON response with file URL
        audio_url = f"http://localhost:5001/outputs/{output_filename}"

        return jsonify({
            "success": True,
            "message": "Voice generated successfully",
            "audioUrl": audio_url,
            "duration": round(duration, 2),
            "voiceName": voice_config['name'],
            "fileSize": file_size,
            "filename": output_filename
        })

    except Exception as e:
        import traceback
        error_traceback = traceback.format_exc()

        print("\n" + "="*80)
        print("❌ TTS AUDIO GENERATION FAILED")
        print("="*80)
        logger.error(f"💥 Error Type: {type(e).__name__}")
        logger.error(f"📝 Error Message: {str(e)}")
        logger.error(f"🎤 Voice ID: {voice_id}")
        logger.error(f"📏 Text length: {len(text)} characters")
        logger.error(f"🔍 Full Traceback:\n{error_traceback}")
        print("="*80 + "\n")

        return jsonify({
            "success": False,
            "message": f"Failed to generate voice: {str(e)}"
        }), 500


@app.route('/clone', methods=['POST'])
def clone_voice():
    """Clone a voice from a reference audio sample"""
    try:
        # This endpoint expects:
        # - text: the text to speak
        # - referenceAudio: base64 encoded audio file (6-30 seconds)

        data = request.json
        text = data.get('text', '').strip()
        reference_audio_base64 = data.get('referenceAudio')

        if not text or not reference_audio_base64:
            return jsonify({
                "success": False,
                "message": "Text and reference audio are required"
            }), 400

        # Decode base64 audio
        import base64
        audio_data = base64.b64decode(reference_audio_base64)

        # Save reference audio temporarily
        ref_audio_path = os.path.join(OUTPUT_DIR, f"ref_{hashlib.md5(audio_data).hexdigest()}.wav")
        with open(ref_audio_path, 'wb') as f:
            f.write(audio_data)

        # Generate unique output filename
        output_filename = f"cloned_{hashlib.md5(text.encode()).hexdigest()}.wav"
        output_path = os.path.join(OUTPUT_DIR, output_filename)

        logger.info("Generating voice clone...")

        # Load voice cloning model
        tts = get_tts_model("tts_models/multilingual/multi-dataset/xtts_v2")

        # Generate cloned voice
        tts.tts_to_file(
            text=text,
            speaker_wav=ref_audio_path,
            language="en",
            file_path=output_path
        )

        # Clean up reference audio
        os.remove(ref_audio_path)

        logger.info("Voice cloned successfully")

        return send_file(
            output_path,
            mimetype='audio/wav',
            as_attachment=True,
            download_name=output_filename
        )

    except Exception as e:
        logger.error(f"Error cloning voice: {str(e)}")
        return jsonify({
            "success": False,
            "message": f"Failed to clone voice: {str(e)}"
        }), 500


@app.route('/preview/<voice_id>', methods=['GET'])
def get_preview(voice_id):
    """Generate a preview for a voice"""
    preview_text = "Hello, this is a preview of my voice. I can help you create professional voice overs for your content."

    try:
        if voice_id not in VOICE_MODELS:
            return jsonify({
                "success": False,
                "message": "Invalid voice ID"
            }), 400

        voice_config = VOICE_MODELS[voice_id]

        # Generate preview filename
        preview_filename = f"preview_{voice_id}.wav"
        preview_path = os.path.join(OUTPUT_DIR, preview_filename)

        # Check cache
        if os.path.exists(preview_path):
            return send_file(preview_path, mimetype='audio/wav')

        # Generate preview
        tts = get_tts_model(voice_config['model'])

        if 'speaker' in voice_config:
            tts.tts_to_file(
                text=preview_text,
                speaker=voice_config['speaker'],
                file_path=preview_path
            )
        else:
            tts.tts_to_file(
                text=preview_text,
                file_path=preview_path
            )

        return send_file(preview_path, mimetype='audio/wav')

    except Exception as e:
        logger.error(f"Error generating preview: {str(e)}")
        return jsonify({
            "success": False,
            "message": str(e)
        }), 500


@app.route('/outputs/<filename>', methods=['GET'])
def serve_output(filename):
    """Serve generated audio files"""
    try:
        file_path = os.path.join(OUTPUT_DIR, filename)
        if not os.path.exists(file_path):
            return jsonify({
                "success": False,
                "message": "File not found"
            }), 404

        response = send_file(file_path, mimetype='audio/wav')
        # Add CORS headers for audio playback
        response.headers['Access-Control-Allow-Origin'] = '*'
        response.headers['Access-Control-Allow-Methods'] = 'GET, OPTIONS'
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type'
        return response

    except Exception as e:
        logger.error(f"Error serving file: {str(e)}")
        return jsonify({
            "success": False,
            "message": str(e)
        }), 500


if __name__ == '__main__':
    # For development - using port 5001 (port 5000 is used by macOS AirPlay, 8000 by Node server)
    # Disable debug mode to prevent Flask reloader from doubling memory usage
    # The reloader would load TTS models twice, causing out-of-memory crashes
    app.run(host='0.0.0.0', port=5001, debug=False)
