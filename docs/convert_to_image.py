#!/usr/bin/env python3
"""
Convert HTML architecture diagram to PNG image
"""
import subprocess
import os

html_file = "/Users/vipul/Desktop/Project/Opus/architecture_professional.html"
output_file = "/Users/vipul/Desktop/Project/Opus/opus_architecture_professional.png"

print("🎨 Converting HTML to PNG...")
print(f"📄 Source: {html_file}")
print(f"🖼️  Output: {output_file}")

# Use Chrome/Chromium headless mode to capture screenshot
# Try different approaches
commands = [
    # Chrome/Chromium
    f'/Applications/Google\\ Chrome.app/Contents/MacOS/Google\\ Chrome --headless --screenshot={output_file} --window-size=2400,3000 --default-background-color=0 file://{html_file}',
    # Alternative: wkhtmltoimage
    f'wkhtmltoimage --width 2400 --quality 100 {html_file} {output_file}',
]

success = False
for cmd in commands:
    try:
        print(f"\n🔄 Trying: {cmd.split()[0]}...")
        result = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=30)
        if result.returncode == 0 or os.path.exists(output_file):
            print("✅ Screenshot captured successfully!")
            success = True
            break
        else:
            print(f"❌ Failed: {result.stderr}")
    except Exception as e:
        print(f"❌ Error: {e}")
        continue

if success and os.path.exists(output_file):
    file_size = os.path.getsize(output_file)
    print(f"\n✅ SUCCESS! Image created: {output_file}")
    print(f"📦 File size: {file_size / 1024:.1f} KB")
else:
    print("\n⚠️  Automatic conversion failed. Please use one of these methods:")
    print("\n📌 Method 1: Manual Screenshot")
    print("   1. Open: architecture_professional.html in browser")
    print("   2. Press Cmd+Shift+4 (Mac) or Print Screen (Windows)")
    print("   3. Capture the full canvas")
    print("\n📌 Method 2: Browser DevTools")
    print("   1. Open architecture_professional.html in Chrome")
    print("   2. Press Cmd+Option+I (DevTools)")
    print("   3. Press Cmd+Shift+P")
    print("   4. Type 'Capture full size screenshot'")
    print("   5. Press Enter")
    print("\n📌 Method 3: Install wkhtmltoimage")
    print("   brew install wkhtmltopdf")
    print(f"   wkhtmltoimage --width 2400 {html_file} {output_file}")
