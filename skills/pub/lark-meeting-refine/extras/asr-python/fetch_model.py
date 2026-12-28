# -*- coding: utf-8 -*-
"""Download a faster-whisper CTranslate2 model directory from Hugging Face (multi-connection, resumable).

usage: python -I -X utf8 fetch_model.py <models_root> <large-v3|turbo> [connections]

The hub throttles single-connection downloads here (~0.4 MB/s); N parallel range requests reach 4-6 MB/s.
Standard library only. Each file is fetched as <file>.partN pieces and concatenated when complete.
"""
import os
import sys
import threading
import time
import urllib.request

MODELS = {
    # repo, files (the CTranslate2 conversion needs exactly these)
    "large-v3": ("Systran/faster-whisper-large-v3", ["config.json", "model.bin", "preprocessor_config.json", "tokenizer.json", "vocabulary.json"]),
    "turbo": ("deepdml/faster-whisper-large-v3-turbo-ct2", ["config.json", "model.bin", "preprocessor_config.json", "tokenizer.json", "vocabulary.json"]),
}
FILES_SMALL = {"config.json", "preprocessor_config.json", "tokenizer.json", "vocabulary.json"}


def fetch(url, out, ncon):
    req = urllib.request.Request(url, method="HEAD")
    with urllib.request.urlopen(req, timeout=60) as r:
        total = int(r.headers["Content-Length"])
    if os.path.exists(out) and os.path.getsize(out) == total:
        print("skip %s (complete)" % os.path.basename(out), flush=True)
        return True
    print("size=%d bytes, %d connections" % (total, ncon), flush=True)
    step = (total + ncon - 1) // ncon
    lock = threading.Lock()
    done = [0]

    def worker(i):
        s = i * step
        e = min(total, s + step) - 1
        if s > e:
            return
        part = "%s.part%d" % (out, i)
        have = os.path.getsize(part) if os.path.exists(part) else 0
        while have < e - s + 1:
            try:
                rq = urllib.request.Request(url, headers={"Range": "bytes=%d-%d" % (s + have, e)})
                with urllib.request.urlopen(rq, timeout=120) as r, open(part, "ab") as fh:
                    while True:
                        buf = r.read(1 << 20)
                        if not buf:
                            break
                        fh.write(buf)
                        have += len(buf)
                        with lock:
                            done[0] += len(buf)
            except Exception as ex:  # resume on any error
                print("part%d retry after %s" % (i, type(ex).__name__), flush=True)
                time.sleep(2)
            have = os.path.getsize(part) if os.path.exists(part) else 0

    t0 = time.time()
    threads = [threading.Thread(target=worker, args=(i,), daemon=True) for i in range(ncon)]
    for t in threads:
        t.start()
    while any(t.is_alive() for t in threads):
        time.sleep(10)
        el = time.time() - t0
        print("progress %.1f%% (%.0f MB) avg %.2f MB/s" % (100.0 * done[0] / total, done[0] / 1e6, done[0] / 1e6 / max(el, 1)), flush=True)
    for t in threads:
        t.join()
    size = 0
    with open(out, "wb") as dst:
        for i in range(ncon):
            part = "%s.part%d" % (out, i)
            if not os.path.exists(part):
                continue
            with open(part, "rb") as src:
                while True:
                    buf = src.read(1 << 20)
                    if not buf:
                        break
                    dst.write(buf)
                    size += len(buf)
    if size == total:
        for i in range(ncon):
            part = "%s.part%d" % (out, i)
            if os.path.exists(part):
                os.remove(part)
        print("OK %s %d bytes in %.0fs" % (os.path.basename(out), size, time.time() - t0), flush=True)
        return True
    print("SIZE MISMATCH %s %d != %d (parts kept)" % (os.path.basename(out), size, total), flush=True)
    return False


def main():
    if len(sys.argv) < 3 or sys.argv[2] not in MODELS:
        print(__doc__)
        sys.exit(2)
    root, key = sys.argv[1], sys.argv[2]
    ncon = int(sys.argv[3]) if len(sys.argv) > 3 else 24
    repo, files = MODELS[key]
    dst_dir = os.path.join(root, key)
    os.makedirs(dst_dir, exist_ok=True)
    ok = True
    for f in files:
        url = "https://huggingface.co/%s/resolve/main/%s" % (repo, f)
        print("fetch %s/%s" % (repo, f), flush=True)
        ok = fetch(url, os.path.join(dst_dir, f), 1 if f in FILES_SMALL else ncon) and ok
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
