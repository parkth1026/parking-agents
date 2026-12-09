# -*- coding: utf-8 -*-
"""Self-test for the stdlib comparison helpers (asr_text.py, multi_compare.py). No models, no audio, no
network. Run after editing anything in extras/asr-python:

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

if FAILED:
    print("SELFTEST FAILED (%d)" % len(FAILED))
    for f in FAILED:
        print("- " + f)
    sys.exit(1)
print("selftest ok")
