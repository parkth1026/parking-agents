# -*- coding: utf-8 -*-
"""Re-transcribe short clips with one or more models and prompt variants (second opinion on specific spots).

usage:
  python -I -X utf8 recheck.py <audio16k.wav> <models_root> <clips.json> <out.md>
      [--models large,turbo] [--device cpu] [--compute int8] [--beam 5] [--variants none,hint] [--names "参会人：…"]

clips.json: [{"id","start","end","feishu","hint","note"}, ...]  (seconds of the recording) — `asr-fix.mjs clips` builds it.
Variants: none = no prompt; hint = --names + "术语：" + clip hint.
A names-only prompt is deliberately absent: on short clips it produced hallucinated video outros.
"""
import argparse
import json
import os
import site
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

ap = argparse.ArgumentParser()
ap.add_argument("audio")
ap.add_argument("models_root")
ap.add_argument("clips")
ap.add_argument("out")
ap.add_argument("--models", default="large")
ap.add_argument("--device", default="cpu")
ap.add_argument("--compute", default="int8")
ap.add_argument("--beam", type=int, default=5)
ap.add_argument("--variants", default="none,hint")
ap.add_argument("--names", default="会议录音。")
args = ap.parse_args()

with wave.open(args.audio, "rb") as w:
    sr = w.getframerate()
    pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0

with open(args.clips, "r", encoding="utf-8") as fh:
    clips = json.load(fh)

models = {}
t0 = time.time()
for key in args.models.split(","):
    path = os.path.join(args.models_root, key)
    models[key] = WhisperModel(path, device=args.device, compute_type=args.compute)
    print("loaded %s in %.1fs" % (key, time.time() - t0), flush=True)

out = ["# recheck clips\n"]
for c in clips:
    a, b = float(c["start"]), float(c["end"])
    clip = pcm[int(a * sr):int(b * sr)]
    out.append("\n## %s  %.2f-%.2fs\n" % (c["id"], a, b))
    out.append("- FEISHU: %s\n" % c.get("feishu", ""))
    if c.get("note"):
        out.append("- NOTE: %s\n" % c["note"])
    for key, model in models.items():
        for var in args.variants.split(","):
            if var == "none":
                prompt = None
            elif var == "hint":
                if not c.get("hint"):
                    continue
                prompt = args.names + "术语：" + c["hint"]
            else:
                continue
            segs, _ = model.transcribe(
                clip, language="zh", beam_size=args.beam, word_timestamps=False,
                initial_prompt=prompt, condition_on_previous_text=False, vad_filter=False,
            )
            text = "".join(s.text for s in segs).strip()
            out.append("- %s/%s: %s\n" % (key, var, text))
    print("done %s" % c["id"], flush=True)

with open(args.out, "w", encoding="utf-8") as fh:
    fh.write("".join(out))
print("all done in %.0fs -> %s" % (time.time() - t0, args.out), flush=True)
