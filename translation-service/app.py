from flask import Flask, request, jsonify
from flask_cors import CORS
from deep_translator import GoogleTranslator
from deep_translator.constants import GOOGLE_LANGUAGES_TO_CODES
from service_guard import protect
import os
import sys

# Error reporting to Sentry, only when SENTRY_DSN is set (and the package is installed).
try:
    import sentry_sdk
    if os.environ.get('SENTRY_DSN'):
        sentry_sdk.init(dsn=os.environ['SENTRY_DSN'], environment=os.environ.get('NODE_ENV', 'development'), traces_sample_rate=0.0, send_default_pii=False)
except ImportError:
    pass

app = Flask(__name__)
CORS(app)
# Translating needs the backend's shared secret (service_guard.py); health and the language list stay open.
protect(app, ['/translate'])

sys.stdout.reconfigure(line_buffering=True)

MAX_CHUNK_SIZE = 4500

# Every language the Google endpoint takes (deep_translator's own table), keyed by Cue's code
# (backend utils/languages/catalog.ts): Google spells Hebrew 'iw', Javanese 'jw', Simplified Chinese 'zh-CN'.
GOOGLE_TO_CUE = {'iw': 'he', 'jw': 'jv', 'zh-CN': 'zh'}
CUE_TO_GOOGLE = {cue: google for google, cue in GOOGLE_TO_CUE.items()}
SUPPORTED_LANGUAGES = {GOOGLE_TO_CUE.get(code, code): name.title() for name, code in GOOGLE_LANGUAGES_TO_CODES.items()}

# Older spellings callers may still send.
LANG_CODE_MAP = {
    'zh': 'zh-CN',
    'zh-cn': 'zh-CN',
    'zh-tw': 'zh-TW',
    'he': 'iw',
    'jv': 'jw',
}


def google_code(code):
    return CUE_TO_GOOGLE.get(code, LANG_CODE_MAP.get(code, code))


@app.route('/health', methods=['GET'])
def health():
    return jsonify({
        'status': 'ok',
        'service': 'translation-service',
    }), 200


@app.route('/translate', methods=['POST'])
def translate():
    try:
        data = request.get_json(force=True, silent=True)

        if data is None:
            return jsonify({'error': 'Could not parse JSON data'}), 400

        if 'text' not in data or 'targetLanguage' not in data:
            return jsonify({'error': 'Missing required fields: text and targetLanguage'}), 400

        text = data['text']
        target_lang = google_code(data['targetLanguage'])
        source_lang = google_code(data.get('sourceLanguage') or 'auto')
        known = set(GOOGLE_LANGUAGES_TO_CODES.values())
        if target_lang not in known or (source_lang != 'auto' and source_lang not in known):
            return jsonify({'error': 'Language not supported'}), 400

        if not text or not isinstance(text, str):
            return jsonify({'error': f'Invalid text parameter: {type(text).__name__}'}), 400

        translator = GoogleTranslator(source=source_lang, target=target_lang)

        if len(text) <= MAX_CHUNK_SIZE:
            translated_text = translator.translate(text)
        else:
            chunks = []
            current_pos = 0
            while current_pos < len(text):
                end_pos = min(current_pos + MAX_CHUNK_SIZE, len(text))
                if end_pos < len(text):
                    break_point = max(
                        text.rfind('. ', current_pos, end_pos),
                        text.rfind('? ', current_pos, end_pos),
                        text.rfind('! ', current_pos, end_pos),
                        text.rfind('\n', current_pos, end_pos),
                    )
                    if break_point > current_pos:
                        end_pos = break_point + 1
                chunks.append(text[current_pos:end_pos])
                current_pos = end_pos

            translated_text = ''.join(translator.translate(chunk) for chunk in chunks)

        return jsonify({
            'translatedText': translated_text,
            'sourceLanguage': source_lang,
            'targetLanguage': target_lang,
        }), 200

    except Exception as e:
        print(f'Translation error: {str(e)}', file=sys.stderr)
        return jsonify({'error': f'Translation failed: {str(e)}'}), 500


@app.route('/languages', methods=['GET'])
def get_languages():
    try:
        return jsonify({
            'languages': [{'code': code, 'name': name} for code, name in SUPPORTED_LANGUAGES.items()],
            'count': len(SUPPORTED_LANGUAGES),
        }), 200
    except Exception as e:
        return jsonify({'error': f'Failed to get languages: {str(e)}'}), 500


if __name__ == '__main__':
    port = int(os.environ.get('PORT', 5003))
    print(f'Translation service starting on port {port}')
    app.run(host=os.environ.get('HOST', '127.0.0.1'), port=port, debug=False)
