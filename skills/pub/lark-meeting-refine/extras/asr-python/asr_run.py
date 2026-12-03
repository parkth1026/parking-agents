# -*- coding: utf-8 -*-
"""Transcribe audio with faster-whisper and dump word-level timestamps as JSON.

usage:
  python -I -X utf8 asr_run.py <audio16k.wav|any audio> <model_dir> <out.json>
      [--device cpu|cuda] [--compute int8|int8_float16|float16]
      [--beam N] [--prompt TEXT|@file] [--start SEC] [--end SEC] [--no-cond] [--vad] [--label TEXT]

The JSON is the "second opinion" consumed by `asr-fix.mjs align`:
  { offset, segments:[{ start, end, text, words:[{ w, s, e, p }] }] }  (seconds; w=word, s/e=start/end, p=probability)

Runs under -I (isolated mode); PyYAML lives in the user site, so re-enable that path only.
Set ASR_DLL_PATH (os.pathsep-separated dirs) to add CUDA runtime DLL dirs on Windows.
"""
import argparse
import json
import os
import site
import sys
import time
import wave

site.addsitedir(site.getusersitepackages())

import numpy as np  # noqa: E402

if os.environ.get("ASR_DLL_PATH"):
    for d in os.environ["ASR_DLL_PATH"].split(os.pathsep):
        if os.path.isdir(d):
            os.add_dll_directory(d)
            os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]

from faster_whisper import WhisperModel  # noqa: E402


def read_text_arg(v):
    if v is None:
        return None
    if v.startswith("@"):
        with open(v[1:], "r", encoding="utf-8") as fh:
            return fh.read().strip()
    return v


ap = argparse.ArgumentParser()
ap.add_argument("audio")
ap.add_argument("model")
ap.add_argument("out")
ap.add_argument("--device", default="cpu")
ap.add_argument("--compute", default="int8")
ap.add_argument("--beam", type=int, default=5)
ap.add_argument("--language", default="zh")
ap.add_argument("--prompt", help="initial prompt; a short neutral meeting note only (names/term lists cause hallucinated endings)")
ap.add_argument("--start", type=float, default=None, help="clip start (s); WAV input only")
ap.add_argument("--end", type=float, default=None, help="clip end (s); WAV input only")
ap.add_argument("--no-cond", action="store_true", help="do not condition on previous text")
ap.add_argument("--vad", action="store_true")
ap.add_argument("--label", default="")
args = ap.parse_args()

prompt = read_text_arg(args.prompt)

t0 = time.time()
audio = args.audio
if args.start is not None or args.end is not None:
    with wave.open(args.audio, "rb") as w:
        sr = w.getframerate()
        n = w.getnframes()
        s = int((args.start or 0.0) * sr)
        e = int((args.end if args.end is not None else n / sr) * sr)
        w.setpos(s)
        raw = w.readframes(e - s)
    audio = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    print("clip %.2f-%.2f (%.2fs)" % (s / sr, e / sr, len(audio) / sr), flush=True)

model = WhisperModel(args.model, device=args.device, compute_type=args.compute)
print("model loaded in %.1fs (%s, %s, %s)" % (time.time() - t0, args.model, args.device, args.compute), flush=True)

t1 = time.time()
segments, info = model.transcribe(
    audio,
    language=args.language,
    beam_size=args.beam,
    word_timestamps=True,
    vad_filter=args.vad,
    condition_on_previous_text=not args.no_cond,
    **({"initial_prompt": prompt} if prompt else {}),
)
print("language=%s prob=%.2f duration=%.1fs" % (info.language, info.language_probability, info.duration), flush=True)

out_segments = []
for seg in segments:
    words = [
        {"w": w.word, "s": round(w.start, 3), "e": round(w.end, 3), "p": round(w.probability, 3)}
        for w in (seg.words or [])
    ]
    out_segments.append(
        {"id": seg.id, "start": round(seg.start, 3), "end": round(seg.end, 3), "text": seg.text, "words": words}
    )
    print("[%7.2f -> %7.2f] %s" % (seg.start, seg.end, seg.text), flush=True)

with open(args.out, "w", encoding="utf-8") as fh:
    json.dump(
        {
            "label": args.label,
            "model": args.model,
            "device": args.device,
            "compute": args.compute,
            "language": info.language,
            "offset": args.start or 0.0,
            "prompt": prompt,
            "segments": out_segments,
        },
        fh,
        ensure_ascii=False,
        indent=1,
    )
print("done: %d segments, asr %.1fs, total %.1fs -> %s" % (len(out_segments), time.time() - t1, time.time() - t0, args.out), flush=True)
