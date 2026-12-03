"""Checks for service_guard.py (shared secret and audio path guard). Standard library only.

    run:  python3 transcription-service/checks/guard_check.py

Run by scripts/deploy/__checks__/service-guard.check.mjs (in scripts/run-checks.mjs).
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import service_guard as g  # noqa: E402

passed = 0
failed = 0


def t(name, ok):
    global passed, failed
    if ok:
        passed += 1
    else:
        failed += 1
    print(('ok   ' if ok else 'FAIL ') + name)


# Secret
t('no secret in development: every call passes', g.secret_ok('', None) and g.secret_ok('', 'anything'))
t('secret set: missing header refused', not g.secret_ok('s3cret', None) and not g.secret_ok('s3cret', ''))
t('secret set: wrong header refused', not g.secret_ok('s3cret', 's3cre') and not g.secret_ok('s3cret', 's3cret2'))
t('secret set: right header passes', g.secret_ok('s3cret', 's3cret'))
t('secret set: non-ascii header refused, no crash', not g.secret_ok('s3cret', 'sécret'))
refused = False
try:
    g.service_secret({'NODE_ENV': 'production'})
except SystemExit:
    refused = True
t('production without a secret refuses to start', refused)
refused = False
try:
    g.service_secret({'FLASK_ENV': 'production', 'AI_SERVICE_SECRET': '  '})
except SystemExit:
    refused = True
t('production with a blank secret refuses to start (FLASK_ENV)', refused)
t('production with a secret starts', g.service_secret({'NODE_ENV': 'production', 'AI_SERVICE_SECRET': 'x'}) == 'x')
t('development without a secret starts', g.service_secret({'NODE_ENV': 'development'}) == '')

# Allowed folders
t('production default folder is /work/tmp', g.allowed_dirs({'NODE_ENV': 'production'}) == [os.path.realpath('/work/tmp')])
t('ALLOWED_AUDIO_DIRS wins', g.allowed_dirs({'NODE_ENV': 'production', 'ALLOWED_AUDIO_DIRS': '/a' + os.pathsep + '/b'}) == [os.path.realpath('/a'), os.path.realpath('/b')])
t('development default includes the temp folder', os.path.realpath(tempfile.gettempdir()) in g.allowed_dirs({}))

# Path guard, on a real folder with a real symlink
base = tempfile.mkdtemp(prefix='guard-check-')
allowed = os.path.join(base, 'work')
outside = os.path.join(base, 'secret')
os.makedirs(allowed)
os.makedirs(outside)
inside_file = os.path.join(allowed, 'take.wav')
outside_file = os.path.join(outside, 'passwd')
for p in (inside_file, outside_file):
    with open(p, 'w') as fh:
        fh.write('x')
link = os.path.join(allowed, 'escape.wav')
os.symlink(outside_file, link)
dirs = [os.path.realpath(allowed)]

t('a file inside the folder passes (resolved)', g.safe_path(inside_file, dirs) == os.path.realpath(inside_file))
t('a file outside is refused', g.safe_path(outside_file, dirs) is None)
t('../ out of the folder is refused', g.safe_path(os.path.join(allowed, '..', 'secret', 'passwd'), dirs) is None)
t('a symlink pointing outside is refused', g.safe_path(link, dirs) is None)
t('the folder itself is refused', g.safe_path(allowed, dirs) is None)
t('a sibling with the same prefix is refused', g.safe_path(allowed + '-evil/x.wav', dirs) is None)
t('/etc/passwd is refused', g.safe_path('/etc/passwd', dirs) is None)
t('empty, NUL and non-string are refused', g.safe_path('', dirs) is None and g.safe_path(inside_file + '\x00', dirs) is None and g.safe_path(None, dirs) is None and g.safe_path(['a'], dirs) is None)

os.remove(link)
for p in (inside_file, outside_file):
    os.remove(p)
os.rmdir(allowed)
os.rmdir(outside)
os.rmdir(base)

print(f'\n{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
