#!/usr/bin/env python3
"""
Test script to generate voice samples for different VCTK speakers
"""
import os
from TTS.api import TTS

# Output directory
OUTPUT_DIR = "/tmp/tts-outputs/speaker-tests"
os.makedirs(OUTPUT_DIR, exist_ok=True)

# Test text
test_text = "Hello, my name is speaker {speaker}. This is a test of my voice quality and characteristics."

# Model
model_name = "tts_models/en/vctk/vits"

# Speakers to test (based on common knowledge of VCTK corpus)
# Female speakers: p225, p228, p229, p230, p231, p233, p236, p244, p250, p256
# Male speakers: p226, p227, p232, p237, p239, p240, p243, p245, p246, p247

test_speakers = {
    # Female speakers
    'p225': 'female',
    'p228': 'female',
    'p229': 'female',
    'p230': 'female',
    'p231': 'female',
    'p233': 'female',
    'p236': 'female',
    'p244': 'female',
    'p250': 'female',
    'p256': 'female',
    # Male speakers
    'p226': 'male',
    'p227': 'male',
    'p232': 'male',
    'p237': 'male',
    'p239': 'male',
    'p240': 'male',
    'p243': 'male',
    'p245': 'male',
    'p246': 'male',
    'p247': 'male',
}

print(f"Loading TTS model: {model_name}")
tts = TTS(model_name)

print(f"\nGenerating voice samples for {len(test_speakers)} speakers...")
print("=" * 60)

for speaker_id, gender in test_speakers.items():
    try:
        output_file = os.path.join(OUTPUT_DIR, f"test_{speaker_id}_{gender}.wav")
        text = test_text.format(speaker=speaker_id)

        print(f"Generating {speaker_id} ({gender})...", end=" ")
        tts.tts_to_file(
            text=text,
            speaker=speaker_id,
            file_path=output_file
        )

        # Get file size
        size = os.path.getsize(output_file)
        print(f"✓ ({size:,} bytes)")

    except Exception as e:
        print(f"✗ Error: {str(e)}")

print("\n" + "=" * 60)
print(f"All test files saved to: {OUTPUT_DIR}")
print("\nListen to the files and identify which speakers have the most distinct voices!")
