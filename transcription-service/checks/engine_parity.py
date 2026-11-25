"""Parity check: faster-whisper vs openai-whisper on the same speech.

Makes a short speech WAV with macOS `say` (16 kHz mono via ffmpeg), runs both
engines from engines.py with the same model size, and reports:
  - response shape: every field and type the backend reads
  - word error rate of each engine against the spoken script
  - word timing gap between the engines (start/end, on words both heard the same)
  - real-time factor (processing seconds / audio seconds), model load excluded

Run with the service venv, from transcription-service/:
  venv/bin/python checks/engine_parity.py [--model small] [--runs 1]

Exits non-zero when the shape differs, a WER is above 0.15, or the median
timing gap is above 0.25 s. Does not touch the running service.
"""
import argparse
import difflib
import os
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engines import config_from_env, load_engine  # noqa: E402

SCRIPT = (
    "Welcome back to the show. Today we are talking about recording a podcast at home. "
    "First, pick a quiet room with soft furniture, because bare walls make your voice echo. "
    "Second, keep the microphone about a hand's width from your mouth. "
    "Third, record a short test and listen with headphones before you start. "
    "That is all for now, thanks for listening, and see you next week."
)

MAX_WER = 0.15
MAX_MEDIAN_GAP = 0.25


def norm(text):
    return re.sub(r"[^a-z0-9' ]+", ' ', text.lower().replace('’', "'")).split()


def wer(ref, hyp):
    d = list(range(len(hyp) + 1))
    for i in range(1, len(ref) + 1):
        prev, d[0] = d[0], i
        for j in range(1, len(hyp) + 1):
            cur = min(d[j] + 1, d[j - 1] + 1, prev + (ref[i - 1] != hyp[j - 1]))
            prev, d[j] = d[j], cur
    return d[len(hyp)] / max(1, len(ref))


def make_wav(folder):
    if not shutil.which('say') or not shutil.which('ffmpeg'):
        sys.exit('needs macOS `say` and ffmpeg')
    aiff = os.path.join(folder, 'speech.aiff')
    wav = os.path.join(folder, 'speech.wav')
    subprocess.run(['say', '-v', 'Samantha', '-r', '175', '-o', aiff, SCRIPT], check=True)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', aiff, '-ar', '16000', '-ac', '1', wav], check=True)
    return wav


def shape_errors(t):
    errs = []
    expected = {'language': str, 'words': list, 'fullText': str, 'duration': (int, float)}
    if set(t) != set(expected):
        errs.append(f'transcript keys {sorted(t)} != {sorted(expected)}')
    for key, typ in expected.items():
        if not isinstance(t.get(key), typ):
            errs.append(f'transcript.{key} is {type(t.get(key)).__name__}')
    for i, w in enumerate(t.get('words') or []):
        if set(w) != {'start', 'end', 'text', 'confidence'}:
            errs.append(f'word {i} keys {sorted(w)}')
            break
        if not all(isinstance(w[k], (int, float)) for k in ('start', 'end', 'confidence')) or not isinstance(w['text'], str):
            errs.append(f'word {i} types wrong: {w}')
            break
        if w['end'] < w['start'] or not 0 <= w['confidence'] <= 1:
            errs.append(f'word {i} values out of range: {w}')
            break
    return errs


def word_tokens(t):
    out = []
    for w in t['words']:
        for tok in norm(w['text']):
            out.append((tok, w['start'], w['end']))
    return out


def run(engine_name, model, wav, runs):
    cfg = config_from_env()
    cfg.update(engine=engine_name, model=model)
    t0 = time.perf_counter()
    eng = load_engine(cfg)
    load_s = time.perf_counter() - t0
    times, result = [], None
    for _ in range(runs):
        t0 = time.perf_counter()
        result = eng.transcribe(wav, language='en')
        times.append(time.perf_counter() - t0)
    best = min(times)
    return {
        'name': eng.name, 'device': eng.device, 'compute': eng.compute_type,
        'load_s': load_s, 'proc_s': best, 'rtf': best / result['duration'], 'transcript': result,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--model', default=os.environ.get('WHISPER_MODEL', 'small'))
    ap.add_argument('--runs', type=int, default=1)
    args = ap.parse_args()

    failures = []
    with tempfile.TemporaryDirectory() as folder:
        wav = make_wav(folder)
        results = {name: run(name, args.model, wav, args.runs) for name in ('faster', 'whisper')}

    ref = norm(SCRIPT)
    print(f'model {args.model}, script {len(ref)} words')
    for name, r in results.items():
        t = r['transcript']
        errs = shape_errors(t)
        failures += [f'{name}: {e}' for e in errs]
        w = wer(ref, norm(t['fullText']))
        if w > MAX_WER:
            failures.append(f'{name}: WER {w:.3f} > {MAX_WER}')
        print(f"\n[{name}] {r['name']} on {r['device']} ({r['compute']})")
        print(f"  shape: {'ok' if not errs else errs}")
        print(f"  language {t['language']}, duration {t['duration']} s, {len(t['words'])} words")
        print(f"  WER vs script {w:.3f}")
        print(f"  load {r['load_s']:.2f} s, transcribe {r['proc_s']:.2f} s, RTF {r['rtf']:.3f} ({1 / r['rtf']:.1f}x real time)")
        print(f"  text: {t['fullText']}")

    fa, wh = word_tokens(results['faster']['transcript']), word_tokens(results['whisper']['transcript'])
    sm = difflib.SequenceMatcher(a=[x[0] for x in fa], b=[x[0] for x in wh], autojunk=False)
    gaps_s, gaps_e = [], []
    for block in sm.get_matching_blocks():
        for k in range(block.size):
            a, b = fa[block.a + k], wh[block.b + k]
            gaps_s.append(abs(a[1] - b[1]))
            gaps_e.append(abs(a[2] - b[2]))
    matched = len(gaps_s)
    print(f'\n[timing] {matched} words matched between engines (of {len(fa)} / {len(wh)})')
    if gaps_s:
        med = statistics.median(gaps_s + gaps_e)
        print(f'  start gap: median {statistics.median(gaps_s):.3f} s, max {max(gaps_s):.3f} s')
        print(f'  end gap:   median {statistics.median(gaps_e):.3f} s, max {max(gaps_e):.3f} s')
        within = sum(1 for g in gaps_s if g <= 0.1) / matched
        print(f'  starts within 0.10 s: {within:.0%}')
        if med > MAX_MEDIAN_GAP:
            failures.append(f'median timing gap {med:.3f} s > {MAX_MEDIAN_GAP}')
    else:
        failures.append('no words matched between engines')
    speedup = results['whisper']['proc_s'] / results['faster']['proc_s']
    print(f'\n[speed] faster-whisper is {speedup:.1f}x openai-whisper on this clip')

    if failures:
        print('\nFAIL\n  ' + '\n  '.join(failures))
        sys.exit(1)
    print('\nOK')


if __name__ == '__main__':
    main()
