# -*- coding: utf-8 -*-
"""Transcribe clip WAVs with FunASR Paraformer: the second engine of recheck.py.

Must run inside a Python environment with funasr installed (domain env asr.funasr.python).
usage:
  python -X utf8 recheck_paraformer.py <clips_dir> <out.json> --ms-cache <modelscope_cache_dir> [--device cpu]

Reads every *.wav in <clips_dir> (16 kHz mono, written by recheck.py's Whisper pass) and writes
{id: text} keyed by file stem (clip id).

Cache (2026-12-09): with --only <file> (one clip id per line) it transcribes just those ids and merges the
results into the existing <out>, so a rerun only covers new or changed clips.
"""
import argparse
import json
import os
import re
import wave

import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument("clips_dir")
ap.add_argument("out")
ap.add_argument("--ms-cache", required=True)
ap.add_argument("--device", default="cpu")
ap.add_argument("--only", help="file with one clip id per line; default: every wav (overwrites <out>)")
args = ap.parse_args()

os.environ.setdefault("MODELSCOPE_CACHE", args.ms_cache)
os.makedirs(args.ms_cache, exist_ok=True)
os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)

from funasr import AutoModel  # noqa: E402

PARAFORMER = "iic/speech_paraformer-large-vad-punc_asr_nat-zh-cn-16k-common-vocab8404-pytorch"

files = sorted(f for f in os.listdir(args.clips_dir) if f.lower().endswith(".wav"))
out = {}
if args.only:
    with open(args.only, "r", encoding="utf-8") as fh:
        ids = {ln.strip() for ln in fh if ln.strip()}
    files = [f for f in files if os.path.splitext(f)[0] in ids]
    if os.path.isfile(args.out):  # merge into the existing results
        with open(args.out, "r", encoding="utf-8") as fh:
            out = json.load(fh)
if not files:
    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    raise SystemExit("no clip ids to transcribe (%d cached)" % len(out))

audios, sr = [], 16000
for f in files:
    with wave.open(os.path.join(args.clips_dir, f), "rb") as w:
        sr, pcm = w.getframerate(), w.readframes(w.getnframes())
    audios.append(np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0)

asr = AutoModel(model=PARAFORMER, device=args.device, disable_update=True)
res = asr.generate(input=audios, fs=sr, batch_size_s=60)
out.update({os.path.splitext(f)[0]: re.sub(r"\s+", "", r.get("text") or "") for f, r in zip(files, res)})
with open(args.out, "w", encoding="utf-8") as fh:
    json.dump(out, fh, ensure_ascii=False, indent=1)
print("done paraformer clips: %d -> %s" % (len(out), args.out), flush=True)
