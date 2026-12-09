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
            Clips from `prepare` carry the Feishu text of their window (`win`): the report lists only each engine's
            substantive differences against it, or one line when there are none. Manual clips (no `win`) are not
            compared: every engine's text is listed. --all lists every engine's text for all clips. A clip with a
            hint gets a 目标词 line: which engines contain the hinted term.
            (2026-12-10: manual clips and --all used to print "各路与飞书一致" without comparing anything.)

Cache (2026-12-09): engine results are kept in <work>/recheck-whisper.json and recheck-paraformer.json keyed by
clip id, with each clip's span and hint. A clip is re-transcribed only when it is new, its span or hint changed, or a
requested variant is missing; everything else is reused. --all only changes the printing. --fresh ignores the cache.
Before this, every run re-transcribed all clips and overwrote the cache (a 139-clip rerun took 7 minutes and dropped
the hinted variants).

Variants: none = no prompt; hint (Whisper only) = --names + "会上提到了<术语>。". A "术语：X" prompt makes
Whisper echo the prompt and a names list makes it hallucinate video outros, so neither is used. A hinted output
that only repeats the prompt (会上提到了X。) or the bare term is an echo: stored as null, never a reading.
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


# ---------- report (pure; covered by selftest.py) ----------
LABEL = {("whisper", "none"): "whisper", ("whisper", "hint"): "whisper+hint", ("paraformer", "none"): "paraformer"}


def terms_of(clip):
    return [t.strip() for t in str(clip.get("hint") or "").replace("；", ";").split(";") if t.strip()]


def is_echo(text, terms):
    """A hinted output that only repeats the prompt (…会上提到了<术语>。) or the bare term carries nothing from the
    audio. 2026-12-10: 「会上提到了上量。」 passed the length test alone and was kept as a reading."""
    k = asr_text.norm(text or "")
    if not k:
        return True
    if "会上提到了" in k:
        return True
    return len(k) <= len(asr_text.norm("".join(terms))) + 2


def gives(text, term):
    """Does an engine text contain the term (comparison forms)? The token gap between two Latin / digit tokens is
    optional (USD Craft = usdcraft); a pure Latin / digit term must not sit inside a longer token (os is not in cross).
    Report aid only: B-level evidence is decided by checkEvidence in scripts/asr-core.mjs."""
    k, w = asr_text.norm(text or ""), asr_text.norm(term).replace(asr_text.TOKEN_GAP, "")
    if not k or not w:
        return False
    body = (r"(?:%s)?" % re.escape(asr_text.TOKEN_GAP)).join(map(re.escape, w))
    if re.fullmatch(r"[a-z0-9]+", w):
        return re.search(r"(?<![a-z0-9])" + body + r"(?![a-z0-9])", k) is not None
    return re.search(body, k) is not None


def render_clip(clip, texts, show_full):
    """Report lines of one clip and its kind: same (one line) / diff / full.
    texts      {(engine, variant): text or None}
    show_full  --all: list every engine's text. A clip without window text (`win`) is never compared, whatever this says."""
    show_full = bool(show_full) or not clip.get("win")
    head = "%s %s %s" % (clip["id"], hms(clip["start"]), clip.get("note") or "")
    feishu = clip.get("win") or clip.get("ctx") or clip.get("feishu") or ""
    terms = terms_of(clip)
    rows, echoes = [], []  # rows: (engine, label, text) that carry something from the audio
    for (eng, var), t in texts.items():
        if t is None:
            continue
        if var == "hint" and is_echo(t, terms):
            echoes.append("- whisper+hint：提示词回声，不计（%s）" % t)
        else:
            rows.append((eng, LABEL[(eng, var)], t))

    def marks(term):
        return "、".join("%s %s" % (label, "✓" if gives(t, term) else "✗") for _eng, label, t in rows)

    diffs = []
    if show_full or not rows:
        kind = "full"
    else:
        for eng, label, t in rows:
            A, spans = asr_text.spans_against(feishu, t, latin_ok=eng != "paraformer")
            if spans:
                diffs.append("- %s：%s" % (label, "；".join(asr_text.fmt_span(x, y, i1, len(A)) for i1, _i2, x, y in spans)))
        if not diffs:
            # 没有实质差异只列一行；带提示词的片段把目标词的核对结果接在后面
            return ["- %s　各路与飞书一致%s" % (head, "".join("；目标词「%s」%s" % (term, marks(term)) for term in terms))], "same"
        kind = "diff"
    lines = ["## %s（%.0f 秒）%s" % (head, float(clip["end"]) - float(clip["start"]), " @%s" % clip["hint"] if clip.get("hint") else ""),
             "- 飞书：%s" % feishu]
    lines += ["- 目标词「%s」：%s" % (term, marks(term)) for term in terms]
    lines.extend(diffs)
    if kind == "full":
        lines.extend("- %s：%s" % (label, t) for _eng, label, t in rows)
    lines.extend(echoes)
    return lines + [""], kind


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
        terms = terms_of(c)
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
            echo = var == "hint" and is_echo(text, terms)
            if HALLU.search(text) or echo:
                print("drop %s/%s: %s" % (c["id"], var, "prompt echo" if echo else "hallucination"), file=sys.stderr)
                texts[var] = None  # 记成已处理：增量缓存不必为被丢弃的变体再转一遍
                continue
            texts[var] = text
        out[c["id"]] = texts
        print("done %s (%.1fs audio)" % (c["id"], len(audio) / RATE), file=sys.stderr, flush=True)
    with open(a.out_json, "w", encoding="utf-8") as fh:
        json.dump({"model": a.model_name, "device": a.device, "compute": a.compute, "secs": round(time.time() - t1, 1), "clips": out}, fh, ensure_ascii=False, indent=1)
    print("whisper done: %d clips in %.1fs -> %s" % (len(out), time.time() - t1, a.out_json), file=sys.stderr, flush=True)


# ---------- cache planning (pure; covered by selftest.py) ----------
def _reusable(clip, entry, meta, variants):
    """A cached clip counts as done when its span and hint are unchanged and every requested variant is present.
    A dropped variant (prompt echo / hallucination) is stored as null and counts as present."""
    if not isinstance(entry, dict) or not isinstance(meta, dict):
        return False
    try:
        if abs(float(meta.get("start")) - float(clip["start"])) > 0.01 or abs(float(meta.get("end")) - float(clip["end"])) > 0.01:
            return False
    except (TypeError, ValueError, KeyError):
        return False
    if (meta.get("hint") or "") != (clip.get("hint") or ""):
        return False
    wanted = [v for v in variants if v == "none" or (v == "hint" and clip.get("hint"))]
    return all(v in entry for v in wanted)


def plan_work(clips, cache, variants):
    """Return (todo, done) for the Whisper pass: clips that must be (re)transcribed vs reusable cache entries."""
    cache = cache if isinstance(cache, dict) else {}
    have, meta = cache.get("clips") or {}, cache.get("meta") or {}
    todo = [c for c in clips if not _reusable(c, have.get(str(c["id"])), meta.get(str(c["id"])), variants)]
    done = [c for c in clips if c not in todo]
    return todo, done


def load_json(path):
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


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
    ap.add_argument("--fresh", action="store_true", help="ignore the engine cache and re-transcribe every clip")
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
    variants = [v.strip() for v in args.variants.split(",") if v.strip()]
    wpath, ppath = os.path.join(work, "recheck-whisper.json"), os.path.join(work, "recheck-paraformer.json")

    def wav_of(cid):
        return os.path.join(work, "clips", "%s.wav" % cid)

    cache_stats = {}

    if "whisper" in want:
        model = args.model or asr.get("model") or "large-v3"
        models_dir, py = asr.get("modelsDir"), asr.get("python") or sys.executable
        if not models_dir:
            sys.exit("asr.modelsDir missing in domain env (pass --env)")
        wcache = None if args.fresh or not os.path.isfile(wpath) else load_json(wpath)
        todo, _done = plan_work(clips, wcache, variants)
        # Paraformer reads the clip WAVs the Whisper pass cuts: a cached clip whose WAV is gone must be cut again
        todo_ids = {str(c["id"]) for c in todo}
        if "paraformer" in want:
            for c in clips:
                if str(c["id"]) not in todo_ids and not os.path.isfile(wav_of(c["id"])):
                    todo.append(c)
        todo.sort(key=lambda c: float(c["start"]))
        cache_stats["whisper"] = (len(clips) - len(todo_ids), len(todo))
        if not todo:
            print("whisper: cache hit for all %d clips; nothing to transcribe (--fresh forces a rerun)" % len(clips), file=sys.stderr)
            results["whisper"] = wcache["clips"]
            engines.append("%s（缓存）" % model)
        else:
            todo_path, new_path = os.path.join(work, "clips.todo.json"), os.path.join(work, "recheck-whisper.new.json")
            with open(todo_path, "w", encoding="utf-8") as fh:
                json.dump(todo, fh, ensure_ascii=False)
            sub_env = os.environ.copy()
            if asr.get("cudaDllDirs"):
                sub_env["ASR_DLL_PATH"] = os.pathsep.join(asr["cudaDllDirs"])
            device, compute = asr.get("device") or "cpu", asr.get("compute") or "int8"
            t = time.time()
            rc = run([py, "-I", "-X", "utf8", os.path.abspath(__file__), args.audio, todo_path, "--worker", "whisper",
                      "--work", work, "--model-dir", os.path.join(models_dir, model), "--model-name", model,
                      "--device", device, "--compute", compute, "--variants", args.variants, "--names", args.names,
                      "--beam", str(args.beam), "--out-json", new_path], sub_env)
            if rc == 0 and os.path.isfile(new_path):
                fresh = load_json(new_path)
                merged = dict((wcache or {}).get("clips") or {})
                meta = dict((wcache or {}).get("meta") or {})
                merged.update(fresh["clips"])
                for c in todo:
                    meta[str(c["id"])] = {"start": float(c["start"]), "end": float(c["end"]), "hint": c.get("hint") or ""}
                with open(wpath, "w", encoding="utf-8") as fh:
                    json.dump({"model": fresh.get("model", model), "device": fresh.get("device", device), "compute": fresh.get("compute", compute),
                               "secs": fresh.get("secs"), "clips": merged, "meta": meta}, fh, ensure_ascii=False, indent=1)
                os.remove(new_path)
                results["whisper"] = merged
                timing["whisper"] = round(time.time() - t, 1)
                engines.append("%s（%s/%s）" % (model, device, compute))
            else:
                print("WARN: whisper pass failed (rc=%d)" % rc, file=sys.stderr)

    if "paraformer" in want:
        f = asr.get("funasr") or {}
        if not (f.get("python") and f.get("modelsDir") and os.path.isfile(f["python"])):
            print("WARN: funasr not configured in domain env; paraformer skipped", file=sys.stderr)
        else:
            pc = {} if args.fresh or not os.path.isfile(ppath) else load_json(ppath)
            todo_ids = [str(c["id"]) for c in clips if str(c["id"]) not in pc]
            cache_stats["paraformer"] = (len(clips) - len(todo_ids), len(todo_ids))
            if not todo_ids:
                print("paraformer: cache hit for all %d clips; nothing to transcribe (--fresh forces a rerun)" % len(clips), file=sys.stderr)
                results["paraformer"] = pc
                engines.append("paraformer（缓存）")
            elif any(not os.path.isfile(wav_of(i)) for i in todo_ids):
                print("WARN: clip WAVs missing (whisper pass failed); paraformer skipped", file=sys.stderr)
            else:
                only_path = os.path.join(work, "paraformer.todo.txt")
                with open(only_path, "w", encoding="utf-8") as fh:
                    fh.write("\n".join(todo_ids) + "\n")
                t = time.time()
                rc = run([f["python"], "-X", "utf8", os.path.join(HERE, "recheck_paraformer.py"), os.path.join(work, "clips"), ppath, "--ms-cache", f["modelsDir"], "--only", only_path])
                if rc == 0 and os.path.isfile(ppath):
                    results["paraformer"] = load_json(ppath)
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
             "- 引擎：%s%s" % ("、".join(engines), "；耗时 %s" % "，".join("%s %.1f 秒" % kv for kv in timing.items()) if timing else "（全部来自缓存）"),
             "- 读法：prepare 的片段带窗口原文，只列各路与飞书的实质差异，没有差异只列一行。手工片段没有窗口原文，不做比对，列各路全文（--all 全部列全文）。两路给出相同且不同于飞书的读法 = B 级证据；分歧或单路只当线索，定不了记 C 级。",
             "- 目标词：各路读法里有没有提示词里的那个词（✓ = 有）。whisper 与 paraformer 都 ✓ 才能当 B 级音频证据；只重复了提示词的变体记为回声，不计。判据以 plan 的证据门为准。",
             "- 片段时间是录音时间；hint 变体 = 提示词「%s会上提到了<术语>。」。" % args.names,
             "- 缓存：%s（复用 / 本次重转的片段数；--fresh 全部重转）" % ("；".join("%s %d / %d" % (k, v[0], v[1]) for k, v in cache_stats.items()) or "未使用"), ""]
    same_n = full_n = 0
    for c in clips:
        cid = c["id"]
        texts = {}
        for eng in results:
            for var in ("none", "hint"):
                t = text_of(eng, cid, var)
                if t is not None:
                    texts[(eng, var)] = t
        out, kind = render_clip(c, texts, show_full=bool(args.all))
        same_n += kind == "same"
        full_n += kind == "full"
        lines.extend(out)
    lines.insert(3, "- 与飞书一致 %d 条，有差异 %d 条，列全文 %d 条。" % (same_n, len(clips) - same_n - full_n, full_n))
    md = "\n".join(lines).rstrip() + "\n"
    with open(out_md, "w", encoding="utf-8") as fh:
        fh.write(md)
    print(md, end="")


if __name__ == "__main__":
    main()
