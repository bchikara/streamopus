"""Speech-to-text engines behind the /transcribe endpoint.

Both engines return the SAME dict, which is the 'transcript' object the backend
reads (backend/src/services/transcriptionService.ts):

    {
        'language': 'en',
        'words': [{'start': 0.0, 'end': 0.42, 'text': 'Hello', 'confidence': 0.98}, ...],
        'fullText': 'Hello world.',
        'duration': 3.2,
    }

Times are seconds rounded to 2 places, confidence is the word probability
rounded to 2 places (1.0 when the engine gave no word timings and the whole
segment stands in as one word).

Engine is picked by TRANSCRIBE_ENGINE:
  faster  (default) faster-whisper / CTranslate2, int8 on CPU, float16 on CUDA
  whisper           openai-whisper / PyTorch, kept for rollback

Other settings (all optional):
  WHISPER_MODEL         model size, default 'small' (small / medium / large-v3; 'large' = large-v3).
                        large-v3 is the launch quality on a GPU (docs/AI_PROVIDERS.md)
  WHISPER_DEVICE        'auto' (default), 'cpu' or 'cuda'
  WHISPER_COMPUTE_TYPE  faster only; default int8 on CPU, float16 on CUDA
  WHISPER_BEAM_SIZE     default 5 (same as both engines' own default)
  WHISPER_VAD           faster only; '1' turns on the Silero VAD filter. Off by
                        default: it did not help on the long-take test (STATE.md 2026-11-22)
  WHISPER_CPU_THREADS   faster only; default min(8, cpu count)
  WHISPER_NUM_WORKERS   faster only; parallel transcriptions the model allows, default 1
"""
import os

ENGINES = ('faster', 'whisper')


def _env_bool(name, default=False):
    value = os.environ.get(name)
    if value is None or value == '':
        return default
    return value.strip().lower() in ('1', 'true', 'yes', 'on')


def _env_int(name, default):
    try:
        return int(os.environ.get(name, '') or default)
    except ValueError:
        return default


MODEL_SIZES = ('tiny', 'base', 'small', 'medium', 'large-v3', 'large-v3-turbo', 'distil-large-v3')
MODEL_ALIASES = {'large': 'large-v3', 'turbo': 'large-v3-turbo'}


def model_from_env():
    """WHISPER_MODEL: small (default, CPU), medium, or large-v3 (best; wants a GPU).
    'large' means large-v3. Anything else (a local path or a Hugging Face id) is
    passed through with a warning, so a custom CTranslate2 model still loads."""
    raw = (os.environ.get('WHISPER_MODEL') or 'small').strip()
    model = MODEL_ALIASES.get(raw.lower(), raw)
    if model not in MODEL_SIZES:
        print(f"WHISPER_MODEL '{raw}' is not one of {MODEL_SIZES}; loading it as given")
    return model


def config_from_env():
    engine = (os.environ.get('TRANSCRIBE_ENGINE') or 'faster').strip().lower()
    if engine not in ENGINES:
        raise ValueError(f"TRANSCRIBE_ENGINE must be one of {ENGINES}, got '{engine}'")
    return {
        'engine': engine,
        'model': model_from_env(),
        'device': (os.environ.get('WHISPER_DEVICE') or 'auto').strip().lower(),
        'compute_type': (os.environ.get('WHISPER_COMPUTE_TYPE') or '').strip() or None,
        'beam_size': max(1, _env_int('WHISPER_BEAM_SIZE', 5)),
        'vad_filter': _env_bool('WHISPER_VAD', False),
        'cpu_threads': max(1, _env_int('WHISPER_CPU_THREADS', min(8, os.cpu_count() or 4))),
        'num_workers': max(1, _env_int('WHISPER_NUM_WORKERS', 1)),
    }


def _word(start, end, text, confidence):
    return {
        'start': round(float(start), 2),
        'end': round(float(end), 2),
        'text': text,
        'confidence': round(float(confidence), 2),
    }


def build_transcript(language, duration, segments):
    """segments: list of (seg_start, seg_end, seg_text, words) where words is a
    list of (start, end, text, probability) or None. Same rules as the original
    faster-whisper code in app.py."""
    full_text = ' '.join(text.strip() for _, _, text, _ in segments)
    words = []
    for seg_start, seg_end, seg_text, seg_words in segments:
        if seg_words:
            for start, end, text, probability in seg_words:
                word_text = str(text).strip()
                if not word_text:
                    continue
                words.append(_word(start, end, word_text, 1.0 if probability is None else probability))
        else:
            segment_text = seg_text.strip()
            if segment_text:
                words.append(_word(seg_start, seg_end, segment_text, 1.0))
    return {
        'language': language,
        'words': words,
        'fullText': full_text.strip(),
        'duration': round(float(duration), 2),
    }


class FasterWhisperEngine:
    name = 'faster-whisper'

    def __init__(self, cfg):
        import ctranslate2
        from faster_whisper import WhisperModel

        device = cfg['device']
        if device == 'auto':
            device = 'cuda' if ctranslate2.get_cuda_device_count() > 0 else 'cpu'
        compute_type = cfg['compute_type'] or ('float16' if device == 'cuda' else 'int8')
        self.cfg = cfg
        self.device = device
        self.compute_type = compute_type
        self.model_name = cfg['model']
        self.model = WhisperModel(
            cfg['model'],
            device=device,
            compute_type=compute_type,
            cpu_threads=cfg['cpu_threads'],
            num_workers=cfg['num_workers'],
        )

    def transcribe(self, audio_path, language=None, on_progress=None):
        """on_progress(percent) is called as segments finish (10..90)."""
        segments_iter, info = self.model.transcribe(
            audio_path,
            language=language,
            word_timestamps=True,
            beam_size=self.cfg['beam_size'],
            vad_filter=self.cfg['vad_filter'],
        )
        estimated = info.duration if info.duration > 0 else 60
        segments = []
        for seg in segments_iter:
            words = [(w.start, w.end, w.word, getattr(w, 'probability', None)) for w in (seg.words or [])]
            segments.append((seg.start, seg.end, seg.text, words))
            if on_progress and seg.end > 0:
                on_progress(min(int(10 + (seg.end / estimated) * 80), 90))
        return build_transcript(info.language, info.duration, segments)


class OpenAIWhisperEngine:
    name = 'openai-whisper'

    def __init__(self, cfg):
        import torch
        import whisper

        device = cfg['device']
        if device == 'auto':
            device = 'cuda' if torch.cuda.is_available() else 'cpu'
        self.cfg = cfg
        self.device = device
        self.compute_type = 'float16' if device == 'cuda' else 'float32'
        self.model_name = cfg['model']
        self._whisper = whisper
        self.model = whisper.load_model(cfg['model'], device=device)

    def transcribe(self, audio_path, language=None, on_progress=None):
        whisper = self._whisper
        audio = whisper.load_audio(audio_path)
        duration = len(audio) / whisper.audio.SAMPLE_RATE
        result = self.model.transcribe(
            audio,
            language=language,
            word_timestamps=True,
            beam_size=self.cfg['beam_size'],
            fp16=self.device == 'cuda',
            verbose=None,
        )
        segments = []
        for seg in result.get('segments', []):
            words = [(w['start'], w['end'], w['word'], w.get('probability')) for w in (seg.get('words') or [])]
            segments.append((seg['start'], seg['end'], seg['text'], words))
        if on_progress:
            on_progress(90)
        return build_transcript(result.get('language'), duration, segments)


def model_languages(engine_name):
    """Every language code the loaded model knows, from the engine's own tokenizer table
    (backend utils/languages/providerLanguages.ts WHISPER_LANGUAGES must match it).
    English-only models ('.en') know English only."""
    if engine_name == 'openai-whisper':
        from whisper.tokenizer import LANGUAGES
        codes = list(LANGUAGES.keys())
    else:
        from faster_whisper.tokenizer import _LANGUAGE_CODES
        codes = list(_LANGUAGE_CODES)
    return sorted(codes)


def load_engine(cfg=None):
    cfg = cfg or config_from_env()
    if cfg['engine'] == 'whisper':
        return OpenAIWhisperEngine(cfg)
    return FasterWhisperEngine(cfg)
