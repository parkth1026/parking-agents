# -*- coding: utf-8 -*-
"""Decode an audio file to 16 kHz mono 16-bit PCM WAV using PyAV.

usage: python -I -X utf8 decode_audio.py <input.audio> <output.wav>
"""
import sys
import wave

import av
import numpy as np

src, dst = sys.argv[1], sys.argv[2]
container = av.open(src)
stream = container.streams.audio[0]
resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
frames = []
with container:
    for frame in container.decode(stream):
        for rf in resampler.resample(frame):
            frames.append(rf.to_ndarray().reshape(-1))
    for rf in resampler.resample(None):
        frames.append(rf.to_ndarray().reshape(-1))
pcm = np.concatenate(frames).astype(np.int16)
with wave.open(dst, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(16000)
    w.writeframes(pcm.tobytes())
print("samples=%d duration=%.3fs sr=%d" % (len(pcm), len(pcm) / 16000.0, stream.rate))
