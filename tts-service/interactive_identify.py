#!/usr/bin/env python3
"""
Interactive script to identify speaker genders by listening
"""
import os
import subprocess
import json

# Directory with speaker files
AUDIO_DIR = "/tmp/tts-outputs/speaker-identification"

# All 20 speakers
speakers = [
    'p225', 'p226', 'p227', 'p228', 'p229', 'p230', 'p231', 'p232',
    'p233', 'p236', 'p237', 'p239', 'p240', 'p243', 'p244', 'p245',
    'p246', 'p247', 'p250', 'p256'
]

# Store results
results = {}

print("=" * 80)
print("INTERACTIVE SPEAKER GENDER IDENTIFICATION")
print("=" * 80)
print("\nThis script will play each speaker voice.")
print("After listening, type 'f' for female, 'm' for male, or 's' to skip.")
print("Type 'r' to replay the current speaker.")
print("Type 'q' to quit.\n")

for i, speaker_id in enumerate(speakers, 1):
    audio_file = os.path.join(AUDIO_DIR, f"{speaker_id}.wav")

    if not os.path.exists(audio_file):
        print(f"⚠️  File not found: {audio_file}")
        continue

    while True:
        print(f"\n[{i}/{len(speakers)}] Playing speaker {speaker_id}...")
        print("-" * 80)

        # Play audio using afplay (macOS)
        try:
            subprocess.run(['afplay', audio_file], check=True)
        except Exception as e:
            print(f"Error playing audio: {e}")

        # Get user input
        print(f"\nSpeaker {speaker_id} sounds:")
        print("  [f] Female")
        print("  [m] Male")
        print("  [r] Replay")
        print("  [s] Skip")
        print("  [q] Quit")

        choice = input("\nYour choice: ").strip().lower()

        if choice == 'f':
            results[speaker_id] = 'female'
            print(f"✓ Marked {speaker_id} as FEMALE")
            break
        elif choice == 'm':
            results[speaker_id] = 'male'
            print(f"✓ Marked {speaker_id} as MALE")
            break
        elif choice == 's':
            print(f"⊘ Skipped {speaker_id}")
            break
        elif choice == 'r':
            continue  # Replay
        elif choice == 'q':
            print("\nQuitting...")
            break
        else:
            print("Invalid choice. Please enter 'f', 'm', 'r', 's', or 'q'.")

    if choice == 'q':
        break

# Summary
print("\n" + "=" * 80)
print("IDENTIFICATION RESULTS")
print("=" * 80)

female_speakers = [s for s, g in results.items() if g == 'female']
male_speakers = [s for s, g in results.items() if g == 'male']

print(f"\n✓ Identified {len(results)} out of {len(speakers)} speakers\n")

print(f"FEMALE ({len(female_speakers)}):")
if female_speakers:
    print(f"  {', '.join(sorted(female_speakers))}")
else:
    print("  None identified")

print(f"\nMALE ({len(male_speakers)}):")
if male_speakers:
    print(f"  {', '.join(sorted(male_speakers))}")
else:
    print("  None identified")

# Save results to JSON
output_file = "/tmp/tts-outputs/speaker-genders.json"
with open(output_file, 'w') as f:
    json.dump(results, f, indent=2)

print(f"\n✓ Results saved to: {output_file}")
print("\nYou can share these results with me to update the configuration!")
print("=" * 80)
