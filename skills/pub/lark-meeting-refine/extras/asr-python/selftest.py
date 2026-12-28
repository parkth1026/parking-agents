# -*- coding: utf-8 -*-
"""Self-test for the stdlib comparison helpers (asr_text.py, multi_compare.py), the recheck cache planning and the
recheck report (echo rule, 目标词 line, what is compared and what is listed in full). No models, no audio, no network.
Run after editing anything in extras/asr-python:

  python -I -X utf8 selftest.py
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import asr_text  # noqa: E402
import multi_compare as mc  # noqa: E402

FAILED = []


def check(name, got, want):
    if got != want:
        FAILED.append("%s\n    got:  %r\n    want: %r" % (name, got, want))


# ---------- norm / collapse ----------
check("norm 一万", asr_text.norm("跑一万次"), "跑10000次")
check("norm 1万", asr_text.norm("跑1万次"), "跑10000次")
check("norm 一百零五十", asr_text.norm("一百零五十"), "150")
check("norm 二十四", asr_text.norm("说二十四小时"), asr_text.norm("说 24 小时"))
check("norm stutter", asr_text.norm("我就我就我就说"), "我就说")
check("norm digits kept", asr_text.norm("成功 100 次"), "成功100次")
check("norm punctuation", asr_text.norm("对，但是。"), "对但是")
check("norm traditional", asr_text.norm("這個東西"), "这个东西")
check("norm keeps token gap", asr_text.norm("按照 ASIC sim 的标准"), "按照asicsim的标准".replace("asicsim", "asic^sim"))
t, src = asr_text.collapse_mapped("a我就我就我就b")
check("collapse text", t, "a我就b")
check("collapse map", ["a我就我就我就b"[k] for k in src], list("a我就b"))

# ---------- pack / unpack ----------
packed, table, rev = asr_text.pack_latin(["varifier 和 verify", "verifier"])
check("pack unit", len(packed[0]), len(" 和 ") + 2)
check("unpack", asr_text.unpack(packed[0], rev), "varifier 和 verify")
packed, table, rev = asr_text.pack_latin([asr_text.norm("scaling law"), asr_text.norm("scalinglaw"), asr_text.norm("asic sim")])
check("pack merges adjacent tokens", [len(x) for x in packed], [1, 1, 1])
check("pack spaced = unspaced", packed[0], packed[1])
check("unpack restores space", asr_text.unpack(packed[0], rev), "scaling law")
check("asic sim no diff", asr_text.spans_against("按照 ASIC sim 的标准", "按照ASICSIM的标准")[1], [])

# ---------- evidence ----------
_A, spans = asr_text.spans_against("没有我就说这个东西就是这样卡错是很难设计", "我就说这个东西control是很难设计的")
check("evidence keeps term", spans, [(9, 15, "就是这样卡错", "control")])
check("evidence drops func-led span never", asr_text.spans_against("就是这样卡错", "control")[1], [(0, 6, "就是这样卡错", "control")])
check("evidence drops func", asr_text.spans_against("然后其实就这样", "然后就这么")[1], [])
check("evidence keeps negation flip", asr_text.spans_against("那我不可以", "那我们可以")[1][0][2:], ("不", "们"))
check("evidence drops filler", asr_text.spans_against("嗯对对对好啊", "对")[1], [])
check("evidence drops edge truncation", asr_text.spans_against("所以我们需要验证", "我们需要")[1], [])
check("evidence drops one-char drop", asr_text.spans_against("这本书很好看", "这本书好看")[1], [])
check("spans tail extra", asr_text.spans_against("还是有机会做到跑量", "还是有机会做到跑量 scaling law")[1][-1][2:], ("", "scaling law"))
check("spells varifier", asr_text.spans_against("为了varifier", "为了verifier")[1][-1][2:], ("varifier", "verifier"))

# ---------- multi_compare alignment + classification ----------
def words(text, t0, t1):
    """One (start, end, word) tuple per character, times spread evenly."""
    n = len(text)
    return [(t0 + (t1 - t0) * k / n, t0 + (t1 - t0) * (k + 1) / n, ch) for k, ch in enumerate(text)]


utts = [
    {"idx": 1, "spk": "甲", "ts": "00:00:01", "start": 1.0, "end": 5.0, "text": "所以我们需要验证。"},
    {"idx": 2, "spk": "乙", "ts": "00:00:05", "start": 5.0, "end": 12.0, "text": "这个是标哥做的，不是彪哥。"},
    {"idx": 3, "spk": "甲", "ts": "00:00:12", "start": 12.0, "end": 20.0, "text": "那我不可以花比如 10 个小时。这样 OK 的。"},
    {"idx": 4, "spk": "乙", "ts": "00:00:20", "start": 20.0, "end": 26.0, "text": "还是有机会做到跑量？"},
    {"idx": 5, "spk": "甲", "ts": "00:00:26", "start": 26.0, "end": 31.0, "text": "跑一万次。"},
]
loaded = [
    ("large-v3", words("所以我们需要验证", 1.2, 4.8) + words("这个是标哥做的不是标哥", 5.2, 11.8)
     + words("那我们可以花10个小时这样OK的", 12.3, 19.8) + words("还是有机会做到跑量scaling law", 20.3, 26.5)
     + words("跑1万次", 26.2, 30.8)),
    ("paraformer", words("所以我们需要验证", 1.1, 4.9) + words("这个是表哥做的不是表哥", 5.1, 11.9)
     + words("那我们可以花十个小时这样OK的", 12.1, 19.9) + words("还是有机会做到跑量", 20.1, 25.9)
     + words("跑一万次", 26.1, 30.9)),
]
latin_ok = {"large-v3": True, "paraformer": False}
forms = [asr_text.norm(u["text"]) for u in utts]
E, TE = mc.engine_stream(loaded[0][1])
p, found_at = mc.starts(utts, forms, E, TE)
check("starts found", found_at, [True] * 5)
check("starts monotone", p, sorted(p))
segs = mc.segments(p, E)
check("segment text", asr_text.norm("这个是标哥做的不是标哥") in segs[1], True)
check("stream numeral words joined", E.endswith("跑10000次"), True)
check("stream token gap", "跑量scaling%slaw跑" % asr_text.TOKEN_GAP in E, True)
found, weak, dropped, missing = mc.compare(utts, forms, loaded, latin_ok, ["标哥"])
by_kind = {k: [(u["idx"], s) for u, _at, s, _c in v] for k, v in found.items()}
check("no missing", missing, 0)
check("彪→标 term", any(idx == 2 and "标" in s and "表" in s for idx, s in by_kind["term"]), True)
check("不→们 agree", any(idx == 3 and "〔不〕→〔们〕（large-v3、paraformer 一致）" in s for idx, s in by_kind["agree"]), True)
check("scaling law extra", any(idx == 4 and "句尾多出〔scaling law〕" in s for idx, s in by_kind["extra"]), True)
check("1万 vs 一万 no diff", [k for k, v in by_kind.items() if any(idx == 5 for idx, _ in v)], [])
check("clean utterance", [k for k, v in by_kind.items() if any(idx == 1 for idx, _ in v)], [])
lines = mc.diff_lines(utts, loaded, "x", latin_ok, ["标哥"])
check("report mentions scaling law", "句尾多出〔scaling law〕" in lines, True)
check("report no private-use char", any(0xE000 <= ord(ch) <= 0xF8FF for ch in lines), False)
check("report no token gap", asr_text.TOKEN_GAP in lines, False)
check("full table has every utterance", mc.full_lines(utts, loaded, "x").count("- **feishu**"), 5)

# ---------- boundary placement (one whole-text alignment) ----------
E = list("都能搞定真的没什么门槛标哥我觉得需要1个数据对吧ok那好像这个是偏程序的话scaning这就是有的肯定啊你要仿真")
TE = [0.25 * k for k in range(len(E))]  # 0.25 s per char
utts = [
    {"idx": 1, "spk": "甲", "ts": "00:00:00", "start": 0.0, "end": 2.5, "text": "都能搞定真的没什么门槛"},
    {"idx": 2, "spk": "乙", "ts": "00:00:02", "start": 2.5, "end": 5.5, "text": "表格我觉得需要1个数据"},
    {"idx": 3, "spk": "甲", "ts": "00:00:05", "start": 5.5, "end": 13.5, "text": "对吧ok那好像这个是偏程序化的话"},
    {"idx": 4, "spk": "乙", "ts": "00:00:13", "start": 13.5, "end": 14.0, "text": "这就是1个"},  # Feishu time lands in #5
    {"idx": 5, "spk": "甲", "ts": "00:00:14", "start": 14.0, "end": 16.0, "text": "肯定呀你要仿真"},
]
p, found_at = mc.starts(utts, [asr_text.norm(u["text"]) for u in utts], "".join(E), TE)
check("boundary found", found_at, [True] * 5)
check("boundary positions", p, [0, 11, 22, 44, 49])
segs = mc.segments(p, "".join(E))
check("mis-read first word stays in its utterance", segs[1], "标哥我觉得需要1个数据")
check("speech Feishu lacks stays in the previous tail", segs[2], "对吧ok那好像这个是偏程序的话scaning")
check("short utterance placed by text, not by time", (segs[3], segs[4]), ("这就是有的", "肯定啊你要仿真"))

# ---------- recheck incremental cache (2026-12-09: a rerun re-transcribed all clips and dropped the hinted variants) ----------
import copy  # noqa: E402
import inspect  # noqa: E402
import recheck  # noqa: E402

clips = [
    {"id": "C01", "start": 1.0, "end": 5.0, "hint": "标哥"},
    {"id": "C02", "start": 6.0, "end": 9.0, "hint": ""},
    {"id": "C03", "start": 6.0, "end": 9.5, "hint": ""},
]
cache = {
    "clips": {"C01": {"none": "这个是标哥", "hint": None}, "C02": {"none": "那我们可以"}},
    "meta": {"C01": {"start": 1.0, "end": 5.0, "hint": "标哥"}, "C02": {"start": 6.0, "end": 9.0, "hint": ""}},
}
ids = lambda cs: [c["id"] for c in cs]  # noqa: E731
todo, done = recheck.plan_work(clips, cache, ["none", "hint"])
check("cache reuse: only the new clip is work", ids(todo), ["C03"])
check("cache reuse: dropped hint variant counts as done", ids(done), ["C01", "C02"])
moved = copy.deepcopy(cache)
moved["meta"]["C02"]["end"] = 8.0
check("cache reuse: changed span is work", ids(recheck.plan_work(clips, moved, ["none", "hint"])[0]), ["C02", "C03"])
rehint = copy.deepcopy(cache)
rehint["meta"]["C01"]["hint"] = "彪哥"
check("cache reuse: changed hint is work", ids(recheck.plan_work(clips, rehint, ["none", "hint"])[0]), ["C01", "C03"])
nohint = copy.deepcopy(cache)
del nohint["clips"]["C01"]["hint"]
check("cache reuse: missing variant is work", ids(recheck.plan_work(clips, nohint, ["none", "hint"])[0]), ["C01", "C03"])
check("cache reuse: legacy cache without meta is all work", ids(recheck.plan_work(clips, {"clips": cache["clips"]}, ["none", "hint"])[0]), ["C01", "C02", "C03"])
check("cache reuse: no cache is all work", ids(recheck.plan_work(clips, None, ["none"])[0]), ["C01", "C02", "C03"])
check("cache reuse: clip without hint needs no hint variant", ids(recheck.plan_work(clips, cache, ["none"])[0]), ["C03"])

# ---------- recheck report (2026-12-10: a manual clip and --all both printed "各路与飞书一致" without comparing anything;
# a hinted output that only repeated the prompt was kept as a reading) ----------
check("echo: prompt sentence", recheck.is_echo("会上提到了上量。", ["上量"]), True)
check("echo: prompt sentence with names", recheck.is_echo("会议录音。会上提到了上量。", ["上量"]), True)
check("echo: bare term", recheck.is_echo("动捕", ["动捕"]), True)
check("echo: empty", recheck.is_echo("", ["动捕"]), True)
check("echo: real sentence with the term", recheck.is_echo("相当于把动捕和编排动作类似的这种事做成技术设施了。", ["动捕"]), False)
check("gives: term present", recheck.gives("你可以聊嘛这东西我觉得可以上量", "上量"), True)
check("gives: near homophone is not the term", recheck.gives("这段我可以上来吗", "上量"), False)
check("gives: latin term needs token boundaries", [recheck.gives("this is cross", "os"), recheck.gives("这个 map", "map"), recheck.gives("USC Crab", "usdcraft"), recheck.gives("用 USD Craft 做", "usdcraft"), recheck.gives("按照 asic sim 的标准", "sim")], [False, True, False, True, True])
W = {"id": "C11", "start": 10.0, "end": 18.0, "win": "这个是彪哥做的", "hint": "标哥"}
same = {("whisper", "none"): "这个是彪哥做的", ("whisper", "hint"): None, ("paraformer", "none"): "这个是彪哥做的"}
lines, kind = recheck.render_clip(W, same, False)
check("report: no difference → one line", (kind, len(lines), lines[0].startswith("- C11 0:10 ")), ("same", 1, True))
check("report: one line carries the term verdict", "目标词「标哥」whisper ✗、paraformer ✗" in lines[0], True)
lines, kind = recheck.render_clip(W, {**same, ("whisper", "none"): "这个是标哥做的", ("paraformer", "none"): "这个是标哥做的"}, False)
check("report: term difference → diff block", (kind, "〔彪〕→〔标〕" in "\n".join(lines)), ("diff", True))
check("report: both engines marked", "目标词「标哥」：whisper ✓、paraformer ✓" in "\n".join(lines), True)
lines, kind = recheck.render_clip(W, same, True)
check("report: --all lists every engine's text", (kind, "whisper：这个是彪哥做的" in "\n".join(lines), "paraformer：这个是彪哥做的" in "\n".join(lines)), ("full", True, True))
M = {"id": "L1", "start": 3577.5, "end": 3584.5, "feishu": "这东西我觉得可以商量。", "hint": "上量"}
lines, kind = recheck.render_clip(M, {("whisper", "none"): "你可以聊嘛这段我可以上来吗", ("whisper", "hint"): None, ("paraformer", "none"): "这等五五个月以上"}, False)
check("report: manual clip is listed in full, never called consistent", (kind, any("各路与飞书一致" in x for x in lines), "whisper：你可以聊嘛这段我可以上来吗" in "\n".join(lines)), ("full", False, True))
check("report: manual clip says no engine gives the term", "目标词「上量」：whisper ✗、paraformer ✗" in "\n".join(lines), True)
lines, kind = recheck.render_clip(M, {("whisper", "none"): "所以说收费贵是吧", ("whisper", "hint"): "会上提到了上量。", ("paraformer", "none"): "API费不贵"}, False)
check("report: prompt echo is listed and not counted", (kind, "提示词回声，不计（会上提到了上量。）" in "\n".join(lines), any("✓" in x for x in lines)), ("full", True, False))
lines, kind = recheck.render_clip(W, {}, False)
check("report: no engine text → header, no verdict", (kind, lines[0].startswith("## C11"), "✓" in "".join(lines)), ("full", True, False))
check("worker: drops prompt echoes through is_echo", "is_echo(text, terms)" in inspect.getsource(recheck.whisper_worker), True)

if FAILED:
    print("SELFTEST FAILED (%d)" % len(FAILED))
    for f in FAILED:
        print("- " + f)
    sys.exit(1)
print("selftest ok")
