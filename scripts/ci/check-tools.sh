#!/usr/bin/env bash
# Fails when a tool the checks or the backend's media work need is missing, so
# CI never passes because a check quietly skipped its real part. Prints one
# line per tool. Locally it is a quick "is this machine ready" list.
#
#   bash scripts/ci/check-tools.sh            everything (CI)
#   CUE_TOOLS_OPTIONAL=python,poppler bash scripts/ci/check-tools.sh
#                                             report those, do not fail on them
set -uo pipefail
PY="${SUBJECT_PYTHON:-python3}"
optional=",${CUE_TOOLS_OPTIONAL:-},"
failed=0

say() { printf '%-5s %s\n' "$1" "$2"; }
need() { # need <group> <label> <command...>
  local group="$1" label="$2"; shift 2
  if "$@" >/dev/null 2>&1; then say ok "$label"; return; fi
  if [[ "$optional" == *",$group,"* ]]; then say skip "$label (optional here)"; return; fi
  say MISS "$label"; failed=1
}

need ffmpeg  'ffmpeg'                          ffmpeg -hide_banner -version
need ffmpeg  'ffprobe'                         ffprobe -hide_banner -version
need ffmpeg  'ffmpeg with libass (subtitles)'  bash -c "ffmpeg -hide_banner -filters 2>/dev/null | grep -qE '^ [^ ]+ +subtitles '"
need ffmpeg  'ffmpeg with libass (ass)'        bash -c "ffmpeg -hide_banner -filters 2>/dev/null | grep -qE '^ [^ ]+ +ass '"
need fonts   'font Inter'                      bash -c "fc-list : family | grep -qi '^Inter'"
need fonts   'font DejaVu Sans'                bash -c "fc-list : family | grep -qi 'DejaVu Sans'"
need poppler 'pdftoppm (slides)'               pdftoppm -v
need poppler 'pdftotext (slide notes)'         pdftotext -v
need redis   'redis-server (checks start their own)'  redis-server --version
need magick  'ImageMagick (magick or convert)'  bash -c "magick -version || convert -version"
need python  "python3 with OpenCV + numpy ($PY)" "$PY" -c 'import cv2, numpy; cv2.FaceDetectorYN'
need python  'python3 on PATH with OpenCV'     python3 -c 'import cv2'

exit "$failed"
