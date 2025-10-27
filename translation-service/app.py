from flask import Flask, request, jsonify
from flask_cors import CORS
from deep_translator import GoogleTranslator
import os
import sys

app = Flask(__name__)
CORS(app)

# Force stdout to be unbuffered
sys.stdout.reconfigure(line_buffering=True)

# Supported language codes (matching deep-translator format)
SUPPORTED_LANGUAGES = {
    'es': 'Spanish',
    'fr': 'French',
    'de': 'German',
    'it': 'Italian',
    'pt': 'Portuguese',
    'ru': 'Russian',
    'ja': 'Japanese',
    'ko': 'Korean',
    'zh-CN': 'Chinese (Simplified)',  # Note: uppercase CN
    'zh-TW': 'Chinese (Traditional)',  # Note: uppercase TW
    'ar': 'Arabic',
    'hi': 'Hindi',
    'nl': 'Dutch',
    'pl': 'Polish',
    'tr': 'Turkish',
}

@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({
        'status': 'ok',
        'service': 'translation-service',
        'message': 'Translation service is running (Google Translate)'
    }), 200

@app.route('/translate', methods=['POST'])
def translate():
    """
    Translate text endpoint
    Expected JSON: {
        "text": "Text to translate",
        "targetLanguage": "es",
        "sourceLanguage": "en" (optional, defaults to "en")
    }
    """
    try:
        # Debug: Print raw request info
        print(f"\n📥 Received POST request to /translate")
        print(f"   Content-Type: {request.content_type}")
        print(f"   Content-Length: {request.content_length}")
        print(f"   Has data: {bool(request.data)}")

        # Get JSON data with force=True to handle content-type issues
        data = request.get_json(force=True, silent=True)

        print(f"   Parsed data is not None: {data is not None}")

        if data is None:
            # Try to get raw data
            raw_data = request.get_data(as_text=True)
            print(f"   Raw data: {raw_data[:200] if raw_data else 'None'}")
            return jsonify({
                'error': 'Could not parse JSON data',
                'raw_data_preview': raw_data[:200] if raw_data else None
            }), 400

        if 'text' not in data or 'targetLanguage' not in data:
            print(f"   Missing fields. Keys present: {list(data.keys())}")
            return jsonify({
                'error': 'Missing required fields: text and targetLanguage',
                'received_keys': list(data.keys())
            }), 400

        text = data['text']
        target_lang = data['targetLanguage']
        source_lang = data.get('sourceLanguage', 'en')

        # Convert language codes to match deep-translator's format
        # deep-translator uses 'zh-CN' (uppercase) not 'zh-cn' (lowercase)
        lang_mapping = {
            'zh': 'zh-CN',
            'zh-cn': 'zh-CN',
            'zh-tw': 'zh-TW'
        }

        target_lang = lang_mapping.get(target_lang, target_lang)
        source_lang = lang_mapping.get(source_lang, source_lang)

        print(f"\n🌐 Translation request:")
        print(f"   Source: {source_lang}")
        print(f"   Target: {target_lang}")
        print(f"   Text length: {len(text)} characters")

        # Validate inputs before translation
        if not text or not isinstance(text, str):
            return jsonify({
                'error': f'Invalid text parameter: {type(text).__name__}',
                'text_value': str(text)[:100] if text else None
            }), 400

        # Perform translation using Google Translate (via deep-translator)
        # Google Translate has a 5000 character limit, so we need to chunk large texts
        try:
            MAX_CHUNK_SIZE = 4500  # Leave some buffer under 5000

            if len(text) <= MAX_CHUNK_SIZE:
                # Small text - translate directly
                translator = GoogleTranslator(source=source_lang, target=target_lang)
                translated_text = translator.translate(text)
            else:
                # Large text - split into chunks and translate
                print(f"   📦 Text too large ({len(text)} chars), splitting into chunks...")

                chunks = []
                current_pos = 0

                while current_pos < len(text):
                    # Find a good breaking point (try to break at sentence end)
                    end_pos = min(current_pos + MAX_CHUNK_SIZE, len(text))

                    # If not at the end, try to find last period, question mark, or exclamation
                    if end_pos < len(text):
                        # Look backward for sentence boundaries
                        last_period = text.rfind('. ', current_pos, end_pos)
                        last_question = text.rfind('? ', current_pos, end_pos)
                        last_exclamation = text.rfind('! ', current_pos, end_pos)
                        last_newline = text.rfind('\n', current_pos, end_pos)

                        # Pick the latest sentence boundary
                        break_point = max(last_period, last_question, last_exclamation, last_newline)

                        if break_point > current_pos:
                            end_pos = break_point + 1  # Include the punctuation

                    chunk = text[current_pos:end_pos]
                    chunks.append(chunk)
                    current_pos = end_pos

                print(f"   📦 Split into {len(chunks)} chunks")

                # Translate each chunk
                translated_chunks = []
                translator = GoogleTranslator(source=source_lang, target=target_lang)

                for i, chunk in enumerate(chunks):
                    print(f"   🔄 Translating chunk {i+1}/{len(chunks)} ({len(chunk)} chars)...")
                    translated_chunk = translator.translate(chunk)
                    translated_chunks.append(translated_chunk)

                # Combine translated chunks
                translated_text = ''.join(translated_chunks)
                print(f"   ✅ All chunks translated and combined!")

        except Exception as translate_error:
            print(f"   ❌ Translation error: {str(translate_error)}")
            print(f"   Text type: {type(text)}")
            print(f"   Text length: {len(text) if isinstance(text, str) else 'N/A'}")
            print(f"   Source: {source_lang}, Target: {target_lang}")
            raise

        print(f"   ✅ Translation successful!")
        print(f"   Translated length: {len(translated_text)} characters\n")

        return jsonify({
            'translatedText': translated_text,
            'sourceLanguage': source_lang,
            'targetLanguage': target_lang
        }), 200

    except Exception as e:
        print(f"❌ Translation error: {str(e)}")
        return jsonify({
            'error': f'Translation failed: {str(e)}'
        }), 500

@app.route('/languages', methods=['GET'])
def get_languages():
    """Get list of available languages"""
    try:
        languages = [
            {'code': code, 'name': name}
            for code, name in SUPPORTED_LANGUAGES.items()
        ]

        return jsonify({
            'languages': languages,
            'count': len(languages)
        }), 200

    except Exception as e:
        return jsonify({
            'error': f'Failed to get languages: {str(e)}'
        }), 500

if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5003))
    print(f"\n{'='*60}")
    print(f"🌐 Translation Service starting on port {port}")
    print(f"   Using: Google Translate (deep-translator library)")
    print(f"   Supported languages: {len(SUPPORTED_LANGUAGES)}")
    print(f"   ✅ More reliable than googletrans!")
    print(f"{'='*60}\n")
    app.run(host='0.0.0.0', port=port, debug=False)
