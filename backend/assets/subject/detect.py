"""
Where the person is in a camera, a few times a second (Keep in frame; backend/src/services/subject/detect.ts).

Reads raw BGR frames (width x height, `fps` per second, from t = 0) on stdin, as ffmpeg writes them,
and prints one JSON line per frame:
  {"t": seconds, "f": [[cx, cy, w, h], ...], "m": [x, y] or null}
`f`: faces found by YuNet (OpenCV's DNN face detector, MIT licence, see SOURCE.txt), 0..1 of the
frame, most confident first. `m`: the middle of what moves against the background (a running
background model), a stand-in when faces are hardly ever found; its height is taken near the top of
what moves, where a head would be.

Usage: python3 detect.py WIDTH HEIGHT FPS MODEL_PATH
Needs: python3, numpy and opencv-python(-headless) 4.8 or newer.
"""

import json
import sys

import cv2
import numpy as np

SCORE = 0.6
NMS = 0.3
MAX_FACES = 6
MOTION_MIN_SHARE = 0.004


def main() -> int:
    width, height, fps, model = int(sys.argv[1]), int(sys.argv[2]), float(sys.argv[3]), sys.argv[4]
    detector = cv2.FaceDetectorYN.create(model, "", (width, height), SCORE, NMS, 50)
    background = cv2.createBackgroundSubtractorMOG2(history=60, varThreshold=24, detectShadows=False)
    frame_bytes = width * height * 3
    stdin = sys.stdin.buffer
    out = sys.stdout
    index = 0
    while True:
        raw = stdin.read(frame_bytes)
        if len(raw) < frame_bytes:
            break
        frame = np.frombuffer(raw, dtype=np.uint8).reshape((height, width, 3))
        found = detector.detect(frame)[1]
        faces = []
        if found is not None:
            for row in sorted(found.tolist(), key=lambda r: -r[14])[:MAX_FACES]:
                x, y, w, h = row[0], row[1], row[2], row[3]
                faces.append([round((x + w / 2) / width, 4), round((y + h / 2) / height, 4), round(w / width, 4), round(h / height, 4)])
        small = cv2.resize(frame, (160, max(2, round(160 * height / width))), interpolation=cv2.INTER_AREA)
        mask = background.apply(small)
        motion = None
        ys, xs = np.nonzero(mask > 0)
        if index > 2 and len(xs) > MOTION_MIN_SHARE * mask.size:
            top = np.percentile(ys, 10)
            bottom = np.percentile(ys, 90)
            motion = [round(float(np.median(xs)) / mask.shape[1], 4), round(float(top + 0.25 * (bottom - top)) / mask.shape[0], 4)]
        out.write(json.dumps({"t": round(index / fps, 3), "f": faces, "m": motion}, separators=(",", ":")) + "\n")
        index += 1
    out.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
