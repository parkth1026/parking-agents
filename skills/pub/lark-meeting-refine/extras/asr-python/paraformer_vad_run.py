# -*- coding: utf-8 -*-
"""Run FunASR Paraformer with fsmn-vad segmentation and output second-opinion JSON.

Must run inside a Python environment with funasr + modelscope + torch installed.
Segments audio with fsmn-vad first to avoid whole-file repetition / high RAM usage.

usage:
  python -X utf8 paraformer_vad_run.py <audio16k.wav> <modelscope_cache_dir> <out.json>
"""
import argparse
import json
import os
import re
import time
import wave

ap = argparse.ArgumentParser()
ap.add_argument("audio")
ap.add_argument("ms_cache")
ap.add_argument("out")
ap.add_argument("--device", default="cpu")
args = ap.parse_args()

os.environ.setdefault("MODELSCOPE_CACHE", args.ms_cache)
os.makedirs(args.ms_cache, exist_ok=True)
os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)

import numpy as np  # noqa: E402
from funasr import AutoModel  # noqa: E402

PUNC_TOKEN = re.compile(r"^[，。、？！,.?!;；:：“”\"'‘’（）()《》〈〉【】\[\]—\-…·~～/|\\<>]+$")
PARAFORMER = "iic/speech_paraformer-large-vad-punc_asr_nat-zh-cn-16k-common-vocab8404-pytorch"
VAD = "iic/speech_fsmn_vad_zh-cn-16k-common-pytorch"


def para_tokens(res0):
    toks = (res0.get("text") or "").split()
    ts = res0.get("timestamp") or []
    if len(ts) == len(toks):
        return [(t, (float(s) / 1000.0, float(e) / 1000.0)) for t, (s, e) in zip(toks, ts)]
    nonp = [(i, t) for i, t in enumerate(toks) if not PUNC_TOKEN.match(t)]
    if len(ts) == len(nonp):
        by_idx = dict(zip((i for i, _ in nonp), ts))
        return [(t, (float(by_idx[i][0]) / 1000.0, float(by_idx[i][1]) / 1000.0) if i in by_idx else None) for i, t in enumerate(toks)]
    return [(t, None) for t in toks]


with wave.open(args.audio, "rb") as w:
    sr, pcm = w.getframerate(), w.readframes(w.getnframes())
audio = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0

t0 = time.time()
vad = AutoModel(model=VAD, device=args.device, disable_update=True, max_single_segment_time=30000, max_end_silence_time=800)
segs = vad.generate(input=args.audio)[0]["value"]
t_vad = time.time() - t0

t1 = time.time()
asr = AutoModel(model=PARAFORMER, device=args.device, disable_update=True)
res = asr.generate(input=[audio[int(s / 1000 * sr): int(e / 1000 * sr)] for s, e in segs], fs=sr, batch_size_s=60)
t_asr = time.time() - t1

out_segs = []
for (s_ms, _e_ms), r in zip(segs, res):
    off = s_ms / 1000.0
    words, last_end = [], off
    for tok, se in para_tokens(r):
        if se:
            words.append({"w": tok, "s": round(off + se[0], 3), "e": round(off + se[1], 3), "p": 1.0})
            last_end = off + se[1]
        else:
            words.append({"w": tok, "s": round(last_end, 3), "e": round(last_end + 0.2, 3), "p": 0.0})
            last_end += 0.2
    if not words:
        continue
    cur = []
    for wd in words:
        cur.append(wd)
        if wd["w"] in "。！？!?；;" or len(cur) >= 60:
            out_segs.append({"start": cur[0]["s"], "end": cur[-1]["e"], "text": "".join(x["w"] for x in cur), "words": cur})
            cur = []
    if cur:
        out_segs.append({"start": cur[0]["s"], "end": cur[-1]["e"], "text": "".join(x["w"] for x in cur), "words": cur})

out = {
    "label": "paraformer-vad",
    "offset": 0.0,
    "timing": {"vad_s": round(t_vad, 1), "asr_s": round(t_asr, 1), "vad_segments": len(segs)},
    "segments": out_segs,
}
with open(args.out, "w", encoding="utf-8") as fh:
    json.dump(out, fh, ensure_ascii=False, indent=1)
print("done paraformer-vad: %d segments, vad %.1fs, asr %.1fs -> %s" % (len(out_segs), t_vad, t_asr, args.out), flush=True)
