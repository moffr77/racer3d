#!/usr/bin/env python3
"""Unpack the CI signing secret into build/ks.jks, build/kspass, build/keypass, build/alias.

The secret is a base64 JSON bundle: keystore_b64, store_pass, key_pass, key_alias.
Exits 1 when the bytes are not that bundle, so build.sh can fall back to a bare
keystore plus KS_PASS / KEY_PASS / KEY_ALIAS.
"""
import base64
import json
import os
import sys

src = sys.argv[1] if len(sys.argv) > 1 else 'build/signing.bin'
try:
    with open(src, 'rb') as f:
        d = json.load(f)
    ks = base64.b64decode(d['keystore_b64'])
except Exception:
    sys.exit(1)
os.makedirs('build', exist_ok=True)
with open('build/ks.jks', 'wb') as f:
    f.write(ks)
for name, key in (('build/kspass', 'store_pass'), ('build/keypass', 'key_pass'), ('build/alias', 'key_alias')):
    with open(name, 'w') as f:
        f.write(d[key])
print('signing key unpacked from the JSON bundle')
