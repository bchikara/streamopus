#!/usr/bin/env python3
"""
Script to identify the actual gender of each VCTK speaker by generating test samples
"""
import os
from TTS.api import TTS

# Output directory
OUTPUT_DIR = "/tmp/tts-outputs/speaker-identification"
os.makedirs(OUTPUT_DIR, exist_ok=True)

# Model
model_name = "tts_models/en/vctk/vits"

# All 20 speakers we're using
speakers = [
    'p225', 'p226', 'p227', 'p228', 'p229', 'p230', 'p231', 'p232',
    'p233', 'p236', 'p237', 'p239', 'p240', 'p243', 'p244', 'p245',
    'p246', 'p247', 'p250', 'p256'
]

print(f"Loading TTS model: {model_name}")
tts = TTS(model_name)

print(f"\nGenerating identification samples for {len(speakers)} speakers...")
print("=" * 80)

for speaker_id in speakers:
    try:
        output_file = os.path.join(OUTPUT_DIR, f"{speaker_id}.wav")

        # Use a text that clearly states the speaker ID
        text = f"This is speaker {speaker_id}. I am reading this text so you can identify my voice."

        print(f"Generating {speaker_id}...", end=" ")
        tts.tts_to_file(
            text=text,
            speaker=speaker_id,
            file_path=output_file
        )

        size = os.path.getsize(output_file)
        print(f"✓ ({size:,} bytes)")

    except Exception as e:
        print(f"✗ Error: {str(e)}")

print("\n" + "=" * 80)
print(f"All identification files saved to: {OUTPUT_DIR}")
print("\nListen to each file and note whether the voice sounds male or female.")
print("\nCurrent mapping in our config:")
print("\nFEMALE speakers: p225, p228, p229, p230, p231, p233, p236, p244, p250, p256")
print("MALE speakers:   p226, p227, p232, p237, p239, p240, p243, p245, p246, p247")
