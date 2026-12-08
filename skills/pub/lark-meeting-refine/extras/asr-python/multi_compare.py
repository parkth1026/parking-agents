# -*- coding: utf-8 -*-
"""Run complementary second-opinion ASR engines (Whisper + optional FunASR Paraformer)
from the domain env config and build a side-by-side utterance comparison markdown against Feishu transcript.

usage:
  # End-to-end (reads audio + miaoji-transcript.txt from --dir, caches WAV/JSON in --work):
  python -I -X utf8 multi_compare.py --dir <bundle_dir> --out <compare.md>
      [--work <work_dir>] [--env <domain.json>] [--engines whisper,paraformer] [--model large-v3]

  # Merge-only (compare existing second-opinion JSON files against Feishu transcript):
  python -I -X utf8 multi_compare.py --dir <bundle_dir> --out <compare.md>
      --inputs "large-v3=path1.json,paraformer=path2.json"
"""
import argparse
import json
import os
import re
import subprocess
import sys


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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True, help="bundle directory from asr-fix.mjs fetch")
    ap.add_argument("--out", required=True, help="output comparison markdown path")
    ap.add_argument("--work", help="cache directory for WAV and engine JSONs (default: <dir>/asr-work)")
    ap.add_argument("--env", help="domain config json path")
    ap.add_argument("--engines", default="whisper,paraformer", help="comma-separated: whisper,paraformer")
    ap.add_argument("--model", help="whisper model subdir override (default: env.asr.model or large-v3)")
    ap.add_argument("--inputs", help="merge-only mode: name1=path1.json,name2=path2.json")
    args = ap.parse_args()

    bundle_dir = os.path.abspath(args.dir)
    miaoji_path = os.path.join(bundle_dir, "miaoji-transcript.txt")
    if not os.path.isfile(miaoji_path):
        sys.exit(f"missing {miaoji_path}")

    named_jsons = []
    if args.inputs:
        for item in args.inputs.split(","):
            item = item.strip()
            if not item or "=" not in item:
                sys.exit(f"bad --inputs item (need name=path): {item}")
            k, v = item.split("=", 1)
            p = os.path.abspath(v.strip())
            if not os.path.isfile(p):
                sys.exit(f"missing input json: {p}")
            named_jsons.append((k.strip(), p))
    else:
        env_p = resolve_env_path(args.env)
        if not env_p:
            sys.exit("no domain env file found; pass --env or --inputs")
        with open(env_p, "r", encoding="utf-8") as fh:
            asr_cfg = (json.load(fh) or {}).get("asr") or {}
        work_dir = os.path.abspath(args.work or os.path.join(bundle_dir, "asr-work"))
        os.makedirs(work_dir, exist_ok=True)
        here = os.path.dirname(os.path.abspath(__file__))

        wav_path = os.path.join(work_dir, "audio16k.wav")
        if not os.path.isfile(wav_path):
            src_audio = find_audio(bundle_dir)
            if not src_audio:
                sys.exit(f"no audio file found in {bundle_dir}; run asr-fix.mjs fetch --audio first")
            py = asr_cfg.get("python") or sys.executable
            subprocess.run([py, "-I", "-X", "utf8", os.path.join(here, "decode_audio.py"), src_audio, wav_path], check=True)

        want = [x.strip() for x in args.engines.split(",") if x.strip()]
        if "whisper" in want:
            model_name = args.model or asr_cfg.get("model") or "large-v3"
            models_dir = asr_cfg.get("modelsDir")
            if not models_dir:
                sys.exit("asr.modelsDir missing in domain env")
            out_json = os.path.join(work_dir, f"second-{model_name}.json")
            if not os.path.isfile(out_json):
                sub_env = os.environ.copy()
                dll_dirs = asr_cfg.get("cudaDllDirs") or []
                if dll_dirs:
                    sub_env["ASR_DLL_PATH"] = os.pathsep.join(dll_dirs)
                py = asr_cfg.get("python") or sys.executable
                cmd = [
                    py, "-I", "-X", "utf8", os.path.join(here, "asr_run.py"),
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
                    cmd = [fpy, "-X", "utf8", os.path.join(here, "paraformer_vad_run.py"), wav_path, fdir, out_json]
                    subprocess.run(cmd, check=True)
                named_jsons.append(("paraformer", out_json))
            else:
                print("WARN: funasr not configured in domain env; skipping paraformer", file=sys.stderr)

    if not named_jsons:
        sys.exit("no second-opinion outputs available")

    utts = parse_feishu(miaoji_path)
    loaded = [(name, load_words(p)) for name, p in named_jsons]
    lines = ["# Multi-Engine Transcript Comparison", "", f"- Bundle: `{bundle_dir}`", f"- Engines: {', '.join(n for n, _ in loaded)}", ""]
    for u in utts:
        lines.append(f"## #{u['idx']} {u['spk']} {u['ts']} ({u['start']}s–{u['end']}s)")
        lines.append(f"- **feishu**: {u['text']}")
        for name, words in loaded:
            lines.append(f"- **{name}**: {slice_words(words, u['start'], u['end'])}")
        lines.append("")

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))
    print(f"ok: {len(utts)} utterances × {len(loaded)} engine(s) -> {args.out}")


if __name__ == "__main__":
    main()
