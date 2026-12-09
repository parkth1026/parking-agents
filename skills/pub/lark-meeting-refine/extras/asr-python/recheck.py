# -*- coding: utf-8 -*-
"""Re-transcribe short clips with two complementary engines: Whisper (strong on English terms) and
optional FunASR Paraformer (strong on short Chinese words). Second opinion on specific spots only —
no whole-file re-transcription.

usage (any Python >= 3.8; the orchestrator itself needs only the stdlib):
  python -I -X utf8 recheck.py <audio> <clips.json> [--out <md>] [--work <dir>] [--env <domain.json>]
      [--model large-v3] [--engines whisper,paraformer] [--variants none,hint] [--names "会议录音。"] [--beam 5] [--all]

<audio>     recording in any container PyAV can open (m4a, wav, …). Clips are decoded by seeking, not by
            decoding the whole file.
clips.json  [{"id","start","end","win"|"ctx"|"feishu","hint","note"}, …] in recording seconds.
            `asr-fix.mjs prepare` builds it; `asr-fix.mjs clips --at "HH:MM:SS[@术语];…" --append` extends it.
domain env  asr node of the domain file: python (Whisper env), modelsDir, model, device, compute,
            cudaDllDirs, funasr{python, modelsDir}. Without funasr only Whisper runs.
output      markdown on stdout and to <out> (default recheck.md next to clips.json). Progress goes to stderr.
            Default prints only the differences against Feishu; --all prints every engine's full text.

Variants: none = no prompt; hint (Whisper only) = --names + "会上提到了<术语>。". A "术语：X" prompt makes
Whisper echo the prompt and a names list makes it hallucinate video outros, so neither is used.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir; asr_text.py sits next to this file
import asr_text  # noqa: E402

RATE = 16000
HALLU = re.compile(r"请不吝点赞|點贊|点赞|订阅|訂閱|打赏|打賞|字幕|amara\.org|谢谢观看|謝謝觀看|中文字幕|Thank you for watching", re.I)


def hms(sec):
    sec = max(0, int(sec))
    return "%d:%02d" % (sec // 60, sec % 60)


# ---------- Whisper pass (runs in the Whisper env, launched by the orchestrator) ----------
def decode(src, a, b, av, np):
    """Seek to a, decode until b (seconds); returns (int16 mono 16 kHz pcm, time of pcm[0])."""
    with av.open(src) as c:
        st = c.streams.audio[0]
        c.seek(int(a / st.time_base), stream=st, backward=True)
        rs = av.AudioResampler(format="s16", layout="mono", rate=RATE)
        chunks, t0 = [], None
        for fr in c.decode(st):
            t = None if fr.pts is None else float(fr.pts * fr.time_base)
            if t0 is None:
                t0 = t if t is not None else a
            if t is not None and t >= b:
                break
            chunks.extend(rf.to_ndarray().reshape(-1) for rf in rs.resample(fr))
        chunks.extend(rf.to_ndarray().reshape(-1) for rf in rs.resample(None))
    return (np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.int16)), t0


def read_clip(src, start, end, av, np, pad=0.5):
    """Audio of [start, end] seconds as float32 mono 16 kHz. Seeks; full decode only as a fallback."""
    end = max(end, start + 0.5)
    if av is not None:
        try:
            pcm, t0 = decode(src, max(0.0, start - pad), end + pad, av, np)
        except Exception as e:  # container does not support seek: decode everything once
            print("seek failed (%s); full decode" % e, file=sys.stderr)
            pcm, t0 = decode(src, 0.0, float("inf"), av, np)
    else:
        import wave
        with wave.open(src, "rb") as w:
            if w.getframerate() != RATE:
                sys.exit("WAV input must be 16 kHz when PyAV is unavailable: %s" % src)
            pcm, t0 = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16), 0.0
    i0 = max(0, int(round((start - t0) * RATE)))
    i1 = min(len(pcm), max(i0 + RATE // 4, int(round((end - t0) * RATE))))
    return pcm[i0:i1].astype(np.float32) / 32768.0


def whisper_worker(a):
    import site
    import wave
    site.addsitedir(site.getusersitepackages())
    import numpy as np
    # CUDA runtime DLL dirs (Windows): add before ctranslate2 loads them
    for d in os.environ.get("ASR_DLL_PATH", "").split(os.pathsep):
        if os.path.isdir(d):
            os.add_dll_directory(d)
            os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
    from faster_whisper import WhisperModel
    try:
        import av
    except ImportError:
        av = None

    with open(a.clips, "r", encoding="utf-8") as fh:
        clips = json.load(fh)
    wav_dir = os.path.join(a.work, "clips")
    os.makedirs(wav_dir, exist_ok=True)

    t0 = time.time()
    model = WhisperModel(a.model_dir, device=a.device, compute_type=a.compute)
    print("whisper model loaded in %.1fs (%s, %s, %s)" % (time.time() - t0, a.model_dir, a.device, a.compute), file=sys.stderr, flush=True)

    variants = [v.strip() for v in a.variants.split(",") if v.strip()]
    out, t1 = {}, time.time()
    for c in clips:
        audio = read_clip(a.audio, float(c["start"]), float(c["end"]), av, np)
        with wave.open(os.path.join(wav_dir, "%s.wav" % c["id"]), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes((audio * 32768.0).astype(np.int16).tobytes())
        terms = [t.strip() for t in str(c.get("hint") or "").replace("；", ";").split(";") if t.strip()]
        texts = {}
        for var in variants:
            prompt = None
            if var == "hint":
                if not terms:
                    continue
                prompt = a.names + "会上提到了" + "、".join(terms) + "。"
            segs, _ = model.transcribe(
                audio, language="zh", beam_size=a.beam, word_timestamps=False,
                initial_prompt=prompt, condition_on_previous_text=False, vad_filter=False,
            )
            text = "".join(s.text for s in segs).strip()
            echo = var == "hint" and len(asr_text.norm(text)) <= len(asr_text.norm("".join(terms))) + 2
            if HALLU.search(text) or echo:
                print("drop %s/%s: %s" % (c["id"], var, "prompt echo" if echo else "hallucination"), file=sys.stderr)
                continue
            texts[var] = text
        out[c["id"]] = texts
        print("done %s (%.1fs audio)" % (c["id"], len(audio) / RATE), file=sys.stderr, flush=True)
    with open(a.out_json, "w", encoding="utf-8") as fh:
        json.dump({"model": a.model_name, "device": a.device, "compute": a.compute, "secs": round(time.time() - t1, 1), "clips": out}, fh, ensure_ascii=False, indent=1)
    print("whisper done: %d clips in %.1fs -> %s" % (len(out), time.time() - t1, a.out_json), file=sys.stderr, flush=True)


# ---------- orchestrator ----------
def resolve_env_path(explicit):
    candidates = []
    if explicit:
        candidates.append(os.path.abspath(explicit))
    elif os.environ.get("SKILL_ENV"):
        se = os.environ["SKILL_ENV"]
        candidates.append(os.path.join(se, "lark-meeting-refine.json") if os.path.isdir(se) else se)
    candidates.append(os.path.join(os.path.expanduser("~"), ".config", "parking-agents", "lark-meeting-refine.json"))
    for p in candidates:
        if os.path.isfile(p):
            return p
    return None


def run(cmd, sub_env=None):
    # child stdout → our stderr, so the markdown on stdout stays clean; progress stays live
    return subprocess.run(cmd, env=sub_env, stdout=sys.stderr).returncode


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("clips")
    ap.add_argument("--out")
    ap.add_argument("--work", help="cache dir for clip WAVs and engine JSONs (default: recheck-work/ next to clips.json)")
    ap.add_argument("--env", help="domain config json path")
    ap.add_argument("--model", help="whisper model subdir (default: env asr.model or large-v3)")
    ap.add_argument("--engines", default="whisper,paraformer", help="comma-separated: whisper,paraformer")
    ap.add_argument("--variants", default="none,hint", help="whisper prompt variants; paraformer takes no prompt")
    ap.add_argument("--names", default="会议录音。", help="leading sentence of the hint prompt")
    ap.add_argument("--beam", type=int, default=5)
    ap.add_argument("--all", action="store_true", help="print every engine's full text instead of differences only")
    # internal: the orchestrator re-launches itself in the Whisper env
    ap.add_argument("--worker", help=argparse.SUPPRESS)
    ap.add_argument("--model-dir", help=argparse.SUPPRESS)
    ap.add_argument("--model-name", help=argparse.SUPPRESS)
    ap.add_argument("--device", help=argparse.SUPPRESS)
    ap.add_argument("--compute", help=argparse.SUPPRESS)
    ap.add_argument("--out-json", help=argparse.SUPPRESS)
    args = ap.parse_args()
    if args.worker == "whisper":
        whisper_worker(args)
        return

    if not os.path.isfile(args.audio):
        sys.exit("audio not found: %s (asr-fix.mjs prepare/fetch --audio downloads it)" % args.audio)
    with open(args.clips, "r", encoding="utf-8") as fh:
        clips = json.load(fh)
    if not clips:
        sys.exit("no clips in %s" % args.clips)
    clips_dir = os.path.dirname(os.path.abspath(args.clips))
    out_md = os.path.abspath(args.out or os.path.join(clips_dir, "recheck.md"))
    work = os.path.abspath(args.work or os.path.join(clips_dir, "recheck-work"))
    os.makedirs(os.path.join(work, "clips"), exist_ok=True)

    env_p = resolve_env_path(args.env)
    asr = {}
    if env_p:
        with open(env_p, "r", encoding="utf-8") as fh:
            asr = (json.load(fh) or {}).get("asr") or {}
    want = [x.strip() for x in args.engines.split(",") if x.strip()]
    results, timing, engines = {}, {}, []

    if "whisper" in want:
        model = args.model or asr.get("model") or "large-v3"
        models_dir, py = asr.get("modelsDir"), asr.get("python") or sys.executable
        if not models_dir:
            sys.exit("asr.modelsDir missing in domain env (pass --env)")
        out_json = os.path.join(work, "recheck-whisper.json")
        sub_env = os.environ.copy()
        if asr.get("cudaDllDirs"):
            sub_env["ASR_DLL_PATH"] = os.pathsep.join(asr["cudaDllDirs"])
        device, compute = asr.get("device") or "cpu", asr.get("compute") or "int8"
        t = time.time()
        rc = run([py, "-I", "-X", "utf8", os.path.abspath(__file__), args.audio, args.clips, "--worker", "whisper",
                  "--work", work, "--model-dir", os.path.join(models_dir, model), "--model-name", model,
                  "--device", device, "--compute", compute, "--variants", args.variants, "--names", args.names,
                  "--beam", str(args.beam), "--out-json", out_json], sub_env)
        if rc == 0 and os.path.isfile(out_json):
            with open(out_json, "r", encoding="utf-8") as fh:
                results["whisper"] = json.load(fh)["clips"]
            timing["whisper"] = round(time.time() - t, 1)
            engines.append("%s（%s/%s）" % (model, device, compute))
        else:
            print("WARN: whisper pass failed (rc=%d)" % rc, file=sys.stderr)

    if "paraformer" in want:
        f = asr.get("funasr") or {}
        if not (f.get("python") and f.get("modelsDir") and os.path.isfile(f["python"])):
            print("WARN: funasr not configured in domain env; paraformer skipped", file=sys.stderr)
        elif "whisper" not in results:
            print("WARN: no clip WAVs (whisper pass failed); paraformer skipped", file=sys.stderr)
        else:
            out_json = os.path.join(work, "recheck-paraformer.json")
            t = time.time()
            rc = run([f["python"], "-X", "utf8", os.path.join(HERE, "recheck_paraformer.py"), os.path.join(work, "clips"), out_json, "--ms-cache", f["modelsDir"]])
            if rc == 0 and os.path.isfile(out_json):
                with open(out_json, "r", encoding="utf-8") as fh:
                    results["paraformer"] = json.load(fh)
                timing["paraformer"] = round(time.time() - t, 1)
                engines.append("paraformer")
            else:
                print("WARN: paraformer pass failed (rc=%d)" % rc, file=sys.stderr)

    if not results:
        sys.exit("no engine produced output")

    def text_of(engine, cid, var):
        v = results[engine].get(cid)
        if engine != "whisper":
            return v if var == "none" and isinstance(v, str) else None
        return v.get(var) if isinstance(v, dict) else None

    total = sum(float(c["end"]) - float(c["start"]) for c in clips)
    lines = ["# recheck（%d 条片段，合计 %.0f 秒）" % (len(clips), total),
             "- 引擎：%s；耗时 %s" % ("、".join(engines), "，".join("%s %.1f 秒" % kv for kv in timing.items())),
             "- 读法：各路与飞书一致只列一行。「一致」= 各路替代文本相同，可作 B 级证据；分歧或单路只当线索，定不了记 C 级。",
             "- 片段时间是录音时间；hint 变体 = 提示词「%s会上提到了<术语>。」。" % args.names, ""]
    same_n = 0
    for c in clips:
        cid = c["id"]
        feishu = c.get("win") or c.get("ctx") or c.get("feishu") or ""
        head = "%s %s %s" % (cid, hms(c["start"]), c.get("note") or "")
        outs = [(eng, var, text_of(eng, cid, var)) for eng in results for var in ("none", "hint") if text_of(eng, cid, var) is not None]
        # prepare 生成的片段带 win（窗口内的飞书原文）：只列各路与飞书的实质差异；手工片段（无 win）列全文
        diffs = []
        if c.get("win") and not args.all:
            for eng, var, t in outs:
                A, spans = asr_text.spans_against(feishu, t, latin_ok="paraformer" not in eng.lower())
                if spans:
                    diffs.append("- %s%s：%s" % (eng, "+hint" if var == "hint" else "", "；".join(asr_text.fmt_span(x, y, i1, len(A)) for i1, _i2, x, y in spans)))
        if outs and not diffs:
            same_n += 1
            lines.append("- %s　各路与飞书一致" % head)
            continue
        lines.append("## %s（%.0f 秒）%s" % (head, float(c["end"]) - float(c["start"]), " @%s" % c["hint"] if c.get("hint") else ""))
        lines.append("- 飞书：%s" % feishu)
        lines.extend(diffs)
        if not diffs:
            for eng, var, t in outs:
                lines.append("- %s%s：%s" % (eng, "+hint" if var == "hint" else "", t))
        lines.append("")
    lines.insert(3, "- 与飞书一致的片段 %d 条，有差异 %d 条。" % (same_n, len(clips) - same_n))
    md = "\n".join(lines).rstrip() + "\n"
    with open(out_md, "w", encoding="utf-8") as fh:
        fh.write(md)
    print(md, end="")


if __name__ == "__main__":
    main()
