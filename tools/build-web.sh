#!/bin/sh
# Rebuilds the page and the sound engine from web-src/ and puts them where the Android app picks them up:
#   app/src/main/assets/index.html      the whole page in one file (also holds the WebAssembly engine for the browser)
#   app/src/main/cpp/drift.cpp          the C++ engine that the Android build compiles natively
# Needs clang (with the wasm32 target) and python3. Run from anywhere.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
W="$ROOT/web-src"
cd "$W"
cat head.cpp tail.cpp > drift.cpp
clang --target=wasm32 -O2 -nostdlib -ffast-math -fno-exceptions -fno-rtti -fno-builtin -Wall -Wno-unused-function -Wno-unused-variable -Wno-parentheses -Wno-unused-but-set-variable \
  -Wl,--no-entry -Wl,--export=init -Wl,--export=ev -Wl,--export=render -Wl,--export=hostOutL -Wl,--export=hostOutR -Wl,--export=version -Wl,--export=pid -Wl,--export=setDbg \
  -Wl,--initial-memory=16777216 -Wl,--max-memory=33554432 -o drift.wasm drift.cpp
python3 - "$W" "$ROOT" <<'PY'
import base64, sys
w, root = sys.argv[1], sys.argv[2]
p = open(w + '/page2.html').read()
e = open(w + '/engine2.js').read(); u = open(w + '/ui2.js').read(); c = open(w + '/drift.cpp').read()
b = base64.b64encode(open(w + '/drift.wasm', 'rb').read()).decode()
for s in (e, u, c): assert '</script' not in s
p = p.replace('<!--ENGINE-->', '<script id="wasm-b64" type="text/plain">' + b + '</script>\n<script id="cpp-src" type="text/plain">\n' + c + '</script>\n<script id="engine-src">\n' + e + '</script>').replace('<!--BANK-->', '').replace('<!--UI-->', '<script>\n' + u + '</script>')
open(root + '/app/src/main/assets/index.html', 'w').write(p)
open(root + '/app/src/main/cpp/drift.cpp', 'w').write(c)
print('index.html', len(p), 'bytes')
PY
rm -f drift.cpp drift.wasm
