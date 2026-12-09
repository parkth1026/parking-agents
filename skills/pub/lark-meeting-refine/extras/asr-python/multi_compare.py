# -*- coding: utf-8 -*-
"""Run complementary second-opinion ASR engines (Whisper + optional FunASR Paraformer)
from the domain env config and compare them with the Feishu transcript utterance by utterance.

This re-transcribes the WHOLE recording. It is the optional deep pass; for targeted spots use
recheck.py on clips (seconds instead of minutes, a page instead of a scroll).

usage:
  # End-to-end (reads audio + miaoji-transcript.txt from --dir, caches WAV/JSON in --work):
  python -I -X utf8 multi_compare.py --dir <bundle_dir> --out <compare.md>
      [--work <work_dir>] [--env <domain.json>] [--engines whisper,paraformer] [--model large-v3]

  # Merge-only (compare existing second-opinion JSON files against Feishu transcript):
  python -I -X utf8 multi_compare.py --dir <bundle_dir> --out <compare.md>
      --inputs "large-v3=path1.json,paraformer=path2.json"

Output (default, printed to stdout): only substantive differences, one block per utterance.
--all writes the full side-by-side table to --out instead.

Alignment is by text, not by time windows: Feishu paragraph timestamps and engine word timestamps
differ by 1–2 s and speakers overlap, so a time window drags neighbouring utterances into the middle
of the comparison. Each engine's output is one stream; every Feishu utterance gets a start position in
that stream (best character-bigram overlap, positions only move forward), and its engine text runs to
the next utterance's start position.
"""
import argparse
import difflib
import json
import os
import re
import subprocess
import sys
from bisect import bisect_left

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # -I drops the script dir; asr_text.py sits next to this file
import asr_text  # noqa: E402

MIN_LEN = 4  # utterances shorter than this (comparison form) are not compared


def mmss(sec):
    sec = max(0, int(sec))
    return "%d:%02d" % (sec // 60, sec % 60)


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


def parse_feishu(miaoji_path):
    with open(miaoji_path, "r", encoding="utf-8") as fh:
        raw = fh.read()
    pat = re.compile(r"^(.+?)\s+(\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*$", re.M)
    matches = list(pat.finditer(raw))
    utts = []
    for i, m in enumerate(matches):
        h, mn, sc = map(int, m.group(2).split(":"))
        start_idx = m.end()
        end_idx = matches[i + 1].start() if i + 1 < len(matches) else len(raw)
        text = re.sub(r"\s+", " ", raw[start_idx:end_idx]).strip()
        utts.append({"idx": i + 1, "spk": m.group(1).strip(), "ts": m.group(2), "start": h * 3600 + mn * 60 + sc, "text": text})
    for i, u in enumerate(utts):
        u["end"] = utts[i + 1]["start"] if i + 1 < len(utts) else u["start"] + 15
    return utts


def load_words(json_path):
    with open(json_path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    off = float(data.get("offset") or 0.0)
    words = []
    for seg in data.get("segments") or []:
        ws = seg.get("words") or []
        if ws:
            for w in ws:
                words.append((float(w.get("s", w.get("start", 0))) + off, float(w.get("e", w.get("end", 0))) + off, str(w.get("w", w.get("word", "")))))
        else:
            words.append((float(seg.get("start", 0)) + off, float(seg.get("end", 0)) + off, str(seg.get("text", ""))))
    return words


def slice_words(words, a, b, pad=0.8):
    lo, hi = a - pad, b + pad
    return re.sub(r"\s+", " ", "".join(w for s, e, w in words if e >= lo and s <= hi)).strip()


def find_audio(bundle_dir):
    manifest_p = os.path.join(bundle_dir, "manifest.json")
    if os.path.isfile(manifest_p):
        with open(manifest_p, "r", encoding="utf-8") as fh:
            m = json.load(fh)
        for a in m.get("audio") or []:
            p = os.path.join(bundle_dir, a["file"])
            if os.path.isfile(p):
                return p
    adir = os.path.join(bundle_dir, "audio")
    if os.path.isdir(adir):
        for f in sorted(os.listdir(adir)):
            p = os.path.join(adir, f)
            if os.path.isfile(p):
                return p
    return None


NUMWORD = re.compile(r"[\d零一二两三四五六七八九十百千万.,]+")


def engine_stream(words):
    """The engine's whole output as one comparison-form string plus the start time of every char.
    Consecutive numeral words are normalised together (1 + 万 → 10000); a gap is kept between adjacent
    Latin/digit tokens so "scaling law" displays with its space."""
    parts, times = [], []
    pending = []  # [start, text…] of the numeral words seen so far
    gap = False  # a whitespace/punctuation-only word was seen: next token is a new one

    def flush():
        if pending:
            emit(pending[0], "".join(pending[1:]))
            del pending[:]

    def emit(start, text):
        nonlocal gap
        nw = asr_text.norm(text)
        if not nw:
            gap = True
            return
        boundary = gap or text[:1].isspace()  # a separator was seen before this token
        if parts and boundary and re.match(r"[a-z0-9]", nw) and re.search(r"[a-z0-9]$", parts[-1]):
            parts.append(asr_text.TOKEN_GAP)  # boundary between two Latin/digit tokens
            times.append(start)
        parts.append(nw)
        times.extend([start] * len(nw))
        gap = False

    for s, _e, w in words:
        if NUMWORD.fullmatch(w.strip()):
            if not pending:
                pending.append(s)
            pending.append(w)
            continue
        flush()
        emit(s, w)
    flush()
    text, src = asr_text.collapse_mapped("".join(parts))
    return text, [times[k] for k in src]


def starts(utts, forms, E, TE):
    """(p, found): p[i] = position in the engine stream where utterance i starts; found[i] is True when at
    least a quarter of the utterance's chars sit in a matched block, False when its position is only where
    the Feishu start time lands (no counterpart, or too short to compare). Positions are monotone; a
    fallback position still bounds the neighbours' segments.

    The whole Feishu text is aligned to the whole engine stream once (difflib, monotone, exact chars).
    A per-utterance search cannot place a boundary: text the engine heard for a mis-transcribed first or
    last word scores the same on either side of it, and that word is the evidence. With one alignment a
    substitution that starts an utterance ("表格"→"标哥") begins that utterance's segment, and speech Feishu
    lacks before an utterance ("scaning") stays in the previous one's tail.
    """
    n = len(utts)
    F = "".join(forms)
    offs = [0]
    for f in forms:
        offs.append(offs[-1] + len(f))
    ops = difflib.SequenceMatcher(None, F, E, autojunk=False).get_opcodes()
    eq = bytearray(len(F))
    for tag, i1, i2, _j1, _j2 in ops:
        if tag == "equal":
            eq[i1:i2] = b"\x01" * (i2 - i1)
    p = [0] * n
    t = 0
    for k in range(n):
        f = offs[k]
        while t + 1 < len(ops) and ops[t][2] <= f:
            t += 1  # zero-length Feishu side at f = engine-only speech: it stays with the previous utterance
        tag, i1, i2, j1, j2 = ops[t]
        if f <= i1 or tag == "equal":
            p[k] = j1 + max(0, f - i1)
        else:  # the utterance starts inside a replaced stretch: split it in the same proportion
            p[k] = j1 + round((f - i1) * (j2 - j1) / (i2 - i1))
    found = [len(forms[k]) >= MIN_LEN and sum(eq[offs[k]:offs[k + 1]]) >= 0.25 * len(forms[k]) for k in range(n)]
    # fill the gaps between anchors with where the Feishu start time lands, clamped between the anchors
    nxt_anchor = len(E)
    for i in range(len(utts) - 1, -1, -1):
        if found[i]:
            nxt_anchor = p[i]
            continue
        p[i] = max(0, min(bisect_left(TE, utts[i]["start"]), nxt_anchor))
    running = 0
    for i in range(len(utts)):
        running = p[i] = max(running, p[i])
    return p, found


def segments(p, E):
    """Engine text of utterance i: from its start position to the next utterance's start position."""
    return [E[a:b] for a, b in zip(p, p[1:] + [len(E)])]


def neg_flip(a, b):
    """A negation alone flips: a short span (≤ 2 chars a side) or equal once 不/没 are removed."""
    return asr_text.flips_negation(a, b) and ((len(a) <= 2 and len(b) <= 2) or re.sub(r"[不没]", "", a) == re.sub(r"[不没]", "", b))


def hits_term(b, terms):
    """The engine's reading is a known glossary term or roster name (or its one-char abbreviation)."""
    return bool(b) and any(t == b or (len(t) >= 2 and t in b) or (len(b) == 1 and len(t) <= 3 and t.startswith(b)) for t in terms)


def group_spans(per):
    """Merge the engines' spans that overlap (or touch) on the Feishu side into one difference group."""
    items = sorted((s[0], s[1], s[2], s[3], name) for name, spans in per.items() for s in spans)
    groups = []
    for it in items:
        if groups and it[0] <= groups[-1]["i2"] + 1:
            groups[-1]["i2"] = max(groups[-1]["i2"], it[1])
            groups[-1]["items"].append(it)
        else:
            groups.append({"i1": it[0], "i2": it[1], "items": [it]})
    return groups


def agreeing(its):
    """The engines give the same alternative reading (identical, ≥ 50% bigram overlap, or one contains the other)."""
    if len(its) < 2:
        return False
    alts = [it[3] for it in its]
    for x in alts:
        for y in alts:
            same = x == y or asr_text.overlap(x, y) >= 0.5 or (x and y and (x in y or y in x))
            if not same:
                return False
    return True


def latin_words(s):
    return re.findall(r"[a-z0-9]+", s)


def spelled_alike(a, b):
    """Both sides are Latin/digit tokens with a similar but not trivial spelling (varifier / verifier)."""
    wa, wb = latin_words(a), latin_words(b)
    if not (wa and wb):
        return False
    ratio = difflib.SequenceMatcher(None, "".join(wa), "".join(wb), autojunk=False).ratio()
    return 0.5 <= ratio < 0.92


def short(name):
    n = name.lower()
    return "pf" if "paraformer" in n else ("wh" if ("large" in n or "turbo" in n or "whisper" in n) else n[:2])


def classify(A, its, terms):
    """A is the packed Feishu form (span indexes refer to it). → 'agree' (engines agree on another reading),
    'extra' (speech at the utterance head/tail that Feishu lacks), 'neg' (a negation flips), 'latin'
    (Latin/digit spelling), 'term' (an engine's reading hits a glossary term or roster name), 'both'
    (engines reject Feishu's wording but read it differently), or None for weak: one engine only."""
    if agreeing(its):
        return "extra" if any(not it[2] and it[0] in (0, len(A)) for it in its) else "agree"
    for i1, _i2, a, b, name in its:
        if not a and len(b) >= 6 and i1 in (0, len(A)):
            return "extra"
        if neg_flip(a, b):
            return "neg"
        if name != "paraformer" and (spelled_alike(a, b) or (not latin_words(a) and any(len(w) >= 3 for w in latin_words(b)))):
            return "latin"
        if hits_term(b, terms):
            return "term"
    if len(its) < 2:
        return None
    # both engines disagree with Feishu over a long stretch = overlapping/garbled speech, not a finding
    return "both" if max(len(it[2]) for it in its) <= 5 else "drop"


def render(A, rev, g, its, others, compact=False):
    """One difference group as a bullet body; compact drops engine full names and the "agrees with Feishu" note."""
    names = [it[4] for it in its]
    alts = [it[3] for it in its]
    a = its[0][2] if len({it[2] for it in its}) == 1 else asr_text.unpack(A[g["i1"]:g["i2"]], rev)
    if len(its) == 1:
        note = short(names[0]) if compact else names[0] + ("；%s 同飞书" % "、".join(others) if others else "")
        return "%s（%s）" % (asr_text.fmt_span(a, alts[0], g["i1"], len(A)), note)
    if agreeing(its):
        return "%s（%s）" % (asr_text.fmt_span(a, max(alts, key=len), g["i1"], len(A)), "一致" if compact else "%s 一致" % "、".join(names))
    readings = "｜".join("%s %s" % (short(n) if compact else n, x or "∅") for n, x in zip(names, alts))
    if a:
        body = "〔%s〕→〔%s〕" % (a, readings)
    else:
        body = "%s多出〔%s〕" % ("句首" if g["i1"] == 0 else ("句尾" if g["i1"] == len(A) else "句中"), readings)
    return "%s（分歧）" % body


def compare(utts, forms, loaded, latin_ok, terms):
    aligned = {}
    for name, words in loaded:
        E, TE = engine_stream(words)
        p, found_at = starts(utts, forms, E, TE)
        aligned[name] = (segments(p, E), found_at)
    found = {k: [] for k in ("neg", "extra", "latin", "term", "agree", "both", "drop")}
    weak, dropped, missing = [], 0, 0
    for i, u in enumerate(utts):
        A = forms[i]
        if len(A) < MIN_LEN:
            continue
        prev = "".join(forms[max(0, i - 3):i])[-80:]
        nxt = "".join(forms[i + 1:i + 4])[:120]
        per = {}
        (Ap,), table, rev = asr_text.pack_latin([A])
        for name, _ in loaded:
            segs, found_at = aligned[name]
            if not found_at[i]:
                missing += 1
                continue
            seg = segs[i]
            (segp,), _t, rev_e = asr_text.pack_latin([seg], dict(table))
            raw = [(i1, i2, asr_text.unpack(a, rev_e), asr_text.unpack(b, rev_e)) for i1, i2, a, b in asr_text.diff_ops(Ap, segp)]
            per[name] = asr_text.evidence(Ap, raw, prev, nxt, latin_ok[name])
            dropped += len(raw) - len(per[name])
        for g in group_spans(per):
            its = g["items"]
            at = u["start"] + (g["i1"] / max(1, len(Ap))) * (u["end"] - u["start"])
            others = [n for n, _ in loaded if n not in {it[4] for it in its} and n in per]
            item = (u, at, render(Ap, rev, g, its, others), render(Ap, rev, g, its, others, compact=True))
            kind = classify(Ap, its, terms)
            if kind:
                found[kind].append(item)
            else:
                weak.append(item)
    return found, weak, dropped, missing


def blocks(items, printed):
    """One block per utterance: heading, Feishu text (capped, once per report), then bullets."""
    out, last = [], None
    for u, at, body, _short in items:
        if u["idx"] != last:
            out.append("### #%d %s %s" % (u["idx"], u["spk"], u["ts"]))
            if u["idx"] in printed:
                out.append("飞书：见上文 #%d" % u["idx"])
            else:
                text = u["text"]
                out.append("飞书：" + (text if len(text) <= 240 else text[:240] + "…"))
                printed.add(u["idx"])
            last = u["idx"]
        out.append("- %s %s" % (mmss(at), body))
    return out


def compact(items):
    """One line per utterance, differences joined."""
    by_utt = {}
    for u, at, _body, short_body in items:
        by_utt.setdefault(u["idx"], (u, []))[1].append("%s %s" % (mmss(at), short_body))
    return ["- #%d %s %s：%s" % (u["idx"], u["spk"], u["ts"], "｜".join(xs)) for u, xs in by_utt.values()]


def diff_lines(utts, loaded, bundle_dir, latin_ok, terms):
    forms = [asr_text.norm(u["text"]) for u in utts]
    found, weak, dropped, missing = compare(utts, forms, loaded, latin_ok, terms)
    f = found
    lines = ["# Multi-Engine Transcript Comparison（只列实质差异）", "",
             "- Bundle: `%s`；Engines: %s%s" % (bundle_dir, ", ".join(n for n, _ in loaded), "" if terms else "；未找到域文件，跳过词表/名册命中"),
             "- %d 段：否定翻转 %d；句首句尾多出 %d；外文/数字 %d；词表/名册命中 %d；多路一致 %d；多路同报 %d；弱差异 %d。已滤掉边界截断、语气词虚词与串音段差异 %d 处；第二意见无对应 %d 段次。" % (len(utts), len(f["neg"]), len(f["extra"]), len(f["latin"]), len(f["term"]), len(f["agree"]), len(f["both"]), len(weak), dropped + len(f["drop"]), missing),
             "- 读法：〔飞书〕→〔第二意见〕（wh = Whisper 系，pf = Paraformer）。前三节与「词表命中」优先看；「多路一致」可作 B 级证据；「同报」「弱差异」只当线索，定不了记 C 级。",
             "- 括号前的时间是差异在段内的估计时间，可用 `asr-fix.mjs clips --at` 追加切片复核。全量并排加 --all。", ""]
    printed = set()  # utterances whose Feishu text was already printed: later sections only reference them
    for title, key in (("否定翻转（单路也算：语义反转代价最高）", "neg"), ("句首/句尾多出（飞书可能漏转）", "extra"), ("外文/数字（拼写候选；Whisper 的强项）", "latin"), ("词表/名册命中（某路的读法是已知术语或人名）", "term")):
        lines += ["", "## " + title, ""] + (blocks(f[key], printed) or ["无。"])
    for title, key in (("多路一致（各引擎给出相同的另一种读法）", "agree"), ("多路同报（各引擎都不认飞书的写法，但读法不同）", "both"), ("弱差异（单路；只扫一眼，像错字的加切片复核）", "weak")):
        items = f[key] if key != "weak" else weak
        lines += ["", "## " + title, ""] + (compact(items) or ["无。"])
    return "\n".join(lines) + "\n"


def full_lines(utts, loaded, bundle_dir):
    lines = ["# Multi-Engine Transcript Comparison", "", "- Bundle: `%s`" % bundle_dir, "- Engines: %s" % ", ".join(n for n, _ in loaded), ""]
    for u in utts:
        lines.append("## #%d %s %s (%ss–%ss)" % (u["idx"], u["spk"], u["ts"], u["start"], u["end"]))
        lines.append("- **feishu**: %s" % u["text"])
        lines += ["- **%s**: %s" % (name, slice_words(words, u["start"], u["end"])) for name, words in loaded]
        lines.append("")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True, help="bundle directory from asr-fix.mjs fetch/prepare")
    ap.add_argument("--out", required=True, help="output comparison markdown path")
    ap.add_argument("--work", help="cache directory for WAV and engine JSONs (default: <dir>/asr-work)")
    ap.add_argument("--env", help="domain config json path")
    ap.add_argument("--engines", default="whisper,paraformer", help="comma-separated: whisper,paraformer")
    ap.add_argument("--model", help="whisper model subdir override (default: env.asr.model or large-v3)")
    ap.add_argument("--inputs", help="merge-only mode: name1=path1.json,name2=path2.json")
    ap.add_argument("--all", action="store_true", help="write the full side-by-side table to --out instead of differences only")
    ap.add_argument("--paraformer-latin", action="store_true", help="keep differences where Paraformer emits Latin letters or digits (off: weak at English)")
    args = ap.parse_args()

    bundle_dir = os.path.abspath(args.dir)
    miaoji_path = os.path.join(bundle_dir, "miaoji-transcript.txt")
    if not os.path.isfile(miaoji_path):
        sys.exit("missing %s" % miaoji_path)

    named_jsons = []
    env_p = resolve_env_path(args.env)
    domain = {}
    if env_p:
        with open(env_p, "r", encoding="utf-8") as fh:
            domain = json.load(fh) or {}
    # glossary right terms + roster names: an engine reading that hits one of them is worth a look
    terms = [str(g.get("right") or "") for g in domain.get("glossary") or [] if isinstance(g, dict) and g.get("right")]
    terms += [str(r.get("name") if isinstance(r, dict) else r) for r in domain.get("roster") or []]
    if args.inputs:
        for item in args.inputs.split(","):
            item = item.strip()
            if not item or "=" not in item:
                sys.exit("bad --inputs item (need name=path): %s" % item)
            k, v = item.split("=", 1)
            p = os.path.abspath(v.strip())
            if not os.path.isfile(p):
                sys.exit("missing input json: %s" % p)
            named_jsons.append((k.strip(), p))
    else:
        if not env_p:
            sys.exit("no domain env file found; pass --env or --inputs")
        asr_cfg = domain.get("asr") or {}
        work_dir = os.path.abspath(args.work or os.path.join(bundle_dir, "asr-work"))
        os.makedirs(work_dir, exist_ok=True)

        wav_path = os.path.join(work_dir, "audio16k.wav")
        if not os.path.isfile(wav_path):
            src_audio = find_audio(bundle_dir)
            if not src_audio:
                sys.exit("no audio file found in %s; run `asr-fix.mjs prepare --dir <bundle_dir> --audio` first" % bundle_dir)
            py = asr_cfg.get("python") or sys.executable
            subprocess.run([py, "-I", "-X", "utf8", os.path.join(HERE, "decode_audio.py"), src_audio, wav_path], check=True)

        want = [x.strip() for x in args.engines.split(",") if x.strip()]
        if "whisper" in want:
            model_name = args.model or asr_cfg.get("model") or "large-v3"
            models_dir = asr_cfg.get("modelsDir")
            if not models_dir:
                sys.exit("asr.modelsDir missing in domain env")
            out_json = os.path.join(work_dir, "second-%s.json" % model_name)
            if not os.path.isfile(out_json):
                sub_env = os.environ.copy()
                if asr_cfg.get("cudaDllDirs"):
                    sub_env["ASR_DLL_PATH"] = os.pathsep.join(asr_cfg["cudaDllDirs"])
                cmd = [
                    asr_cfg.get("python") or sys.executable, "-I", "-X", "utf8", os.path.join(HERE, "asr_run.py"),
                    wav_path, os.path.join(models_dir, model_name), out_json,
                    "--device", asr_cfg.get("device") or "cpu",
                    "--compute", asr_cfg.get("compute") or "int8",
                    "--label", model_name,
                ]
                subprocess.run(cmd, env=sub_env, check=True)
            named_jsons.append((model_name, out_json))

        if "paraformer" in want:
            fcfg = asr_cfg.get("funasr") or {}
            fpy, fdir = fcfg.get("python"), fcfg.get("modelsDir")
            if fpy and fdir and os.path.isfile(fpy):
                out_json = os.path.join(work_dir, "second-paraformer.json")
                if not os.path.isfile(out_json):
                    subprocess.run([fpy, "-X", "utf8", os.path.join(HERE, "paraformer_vad_run.py"), wav_path, fdir, out_json], check=True)
                named_jsons.append(("paraformer", out_json))
            else:
                print("WARN: funasr not configured in domain env; skipping paraformer", file=sys.stderr)

    if not named_jsons:
        sys.exit("no second-opinion outputs available")

    utts = parse_feishu(miaoji_path)
    loaded = [(name, load_words(p)) for name, p in named_jsons]
    # Paraformer is weak at English: its Latin/digit output is not evidence. Pass --paraformer-latin to keep it.
    latin_ok = {name: "paraformer" not in name.lower() or args.paraformer_latin for name, _ in loaded}
    md = full_lines(utts, loaded, bundle_dir) if args.all else diff_lines(utts, loaded, bundle_dir, latin_ok, terms)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write(md)
    if args.all:
        print("ok: %d utterances × %d engine(s), %d lines -> %s" % (len(utts), len(loaded), md.count("\n"), args.out))
    else:
        print(md, end="")


if __name__ == "__main__":
    main()
