# -*- coding: utf-8 -*-
"""Homophone sweep: find transcription errors the glossary does not know about, without reading the transcript.

The AI summary (智能纪要 / 妙记总结 / 章节) spells most terms the way they were meant; the transcript is what the
ASR heard. For every term the AI products use (plus the glossary right forms and the roster), look for spans in the
transcript with the same pinyin but different characters. The AI summary also inherits some errors from the
transcript (2026-12-09: 巨神, 四组, 奇遇), so a hit says "these two forms sound alike", not which one is right.

Needs pypinyin and jieba in the domain env's asr.python:
  "<asr.python>" -m pip install pypinyin jieba
usage:
  python -I -X utf8 homophone_sweep.py --dir <bundle> [--env <domain.json>] [--min-freq 5] [--fuzzy]
                                         [--out <md>] [--json <json>]
  (normally through: node asr-fix.mjs sweep --dir <bundle> [--fuzzy] [--min-freq 5])

Reads <bundle>/miaoji-transcript.txt, minutes-doc.md, miaoji-artifacts.json, clips*.json, replacements*.json.
Output: a markdown table on stdout (and to --out). Candidates are leads, not decisions: grade each one with
context / knowledge base / audio (references/fix-asr.md, section 3).

Three groups, in this order:
  high confidence  no function word in the span, and the span is not a piece cut out of correct text
  low confidence   contains a function word, or is such a piece (智嘉 out of 极智嘉, 始尝 out of 开始|尝试)
  handled          covered by a glossary wrong form or by a replacement list entry (its own span, or a longer
                   handled form it is a piece of: 霄手 of 凌霄手)

  --min-freq N  an AI-product term must occur at least N times to be trusted (default 5)
  --fuzzy       also match after dropping a final n / ng (xu ~ xun); more hits, more noise

Limits: per-character default readings, so polyphonic characters can miss; near-homophones (shi ~ zhi, gu ~ bu),
transliterations (周口 ~ MuJoCo) and Latin / digit errors are out of scope (the foreign-token scan and reading
cover those).

Backtest 2026-12-09 (111-minute meeting, 36 confirmed pure-Chinese wrong forms), trusted vocabulary with
min-freq 5: exact pinyin flagged 14 of them among 44 candidates; --fuzzy flagged 16 among 89, including the theme
term 后续链 → 后训练 (6 occurrences) that reading the transcript had missed. A "term in the summary but absent
from the transcript" rule found only 5 of 77 confirmed corrections and was rejected. With the three groups, the
same meeting (bundle copy, replayed 2026-12-10) gives 60 candidates in exact mode (9 unhandled high-confidence, all
normal words; 1 worth a human look: 商量 ~ 上量) and 123 with --fuzzy. All 18 pure-Chinese wrong forms it knows from
the glossary and the replacement list are flagged (17 of them confirmed): 16 in the high-confidence table, 和赛 and
吉之家 with the low-confidence ones (they contain the function-word characters 和 / 之); 后续链 / 后续练 only with
--fuzzy.
"""
import argparse
import json
import os
import re
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

try:
    import jieba
    from pypinyin import Style, lazy_pinyin
except ImportError as e:  # pragma: no cover - environment problem, reported to the caller
    sys.exit("MISSING_DEPENDENCY: %s (run: \"<asr.python>\" -m pip install pypinyin jieba)" % e)

CJK = re.compile(r"[\u4e00-\u9fff]+")
HEAD_RE = re.compile(r"^(.+?)\s(\d{2}):(\d{2}):(\d{2})(?:\.(\d{3}))?\s*$")
# Summary-specific verbs and meeting words: never terms
STOP = set("""我们 你们 他们 这个 那个 就是 因为 所以 但是 而且 如果 需要 可以 一个 一些 进行 通过 对于 目前 已经 不是 没有 什么 怎么 大家 一起 然后 还是 或者 以及 这些 那些 的话 时候 现在 这里 那里 以后 之前 可能 应该 比较 非常 一定 所有 部分 情况 方面 问题 东西 事情 工作 业务 是不是 哪些 每个 别人 咱们 自己 的时候 这种 那种 有一点 很多 真的 其实 后来 当时 里面 外面 上边 下边 前面 后面 同步 梳理 推进 探讨 售卖 指出 表示 认为 提到 说明 强调 补充 回应 建议 讨论 决定 确认 计划 目标 当前 后续 第一 第二 第三 包括 具体 相关 方案 场景 数据 模型 业务 产品 团队 公司 客户 项目 时间 资源 成本 价值 问题 关键 核心 重点 方向 节奏 路径 体系 能力 需求 支持 考虑 关注 跟进 落地 输出 形成 明确 统一 对齐 拉通 复盘 汇报 沟通 协作 配合 安排 组织 参会 讨论""".split())
# A candidate containing one of these is low confidence: a window straddling a function word is usually a correct
# sentence (是一, 是现, 只能). Characters that also form content words are left out on purpose (后 of 后续链, 上/下 of
# 上下位机 were pushed down by an earlier version of this set).
FUNC = set("的是了我不一有在个就也都很着没这那与及对和还把以但而或且如若所于之其等各每某此该它们你么什谁哪又再才只更最太被让")
MAX_LEN = 5


def read(path):
    with open(path, "r", encoding="utf-8") as fh:
        return fh.read()


def load_json(path, default):
    if not os.path.isfile(path):
        return default
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


def strip_md(s):
    s = re.sub(r"^---.*?^---\s*$", "", s, flags=re.S | re.M)
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", s)
    s = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", s)
    return re.sub(r"[#*>`|~\-_]+", " ", s)


def paras_of(raw):
    """Transcript paragraphs: header line (speaker + clock) followed by the text line."""
    lines = raw.split("\n")
    out, i = [], 0
    while i < len(lines):
        m = HEAD_RE.match(lines[i].strip())
        if m:
            sec = int(m.group(2)) * 3600 + int(m.group(3)) * 60 + int(m.group(4))
            out.append({"speaker": m.group(1), "sec": sec, "text": (lines[i + 1] if i + 1 < len(lines) else "").strip()})
            i += 2
        else:
            i += 1
    return out


def hms(sec):
    return "%02d:%02d:%02d" % (sec // 3600, sec // 60 % 60, sec % 60)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True, help="bundle directory (asr-fix.mjs prepare)")
    ap.add_argument("--env", help="domain config json path")
    ap.add_argument("--min-freq", type=int, default=5)
    ap.add_argument("--fuzzy", action="store_true")
    ap.add_argument("--out")
    ap.add_argument("--json")
    args = ap.parse_args()

    d = args.dir
    transcript = paras_of(read(os.path.join(d, "miaoji-transcript.txt")))
    ai_text = ""
    if os.path.isfile(os.path.join(d, "minutes-doc.md")):
        ai_text += strip_md(read(os.path.join(d, "minutes-doc.md"))) + "\n"
    arts = ((load_json(os.path.join(d, "miaoji-artifacts.json"), {}) or {}).get("data") or {}).get("minutes", [{}])
    arts = arts[0].get("artifacts", {}) if arts else {}
    ai_text += (arts.get("summary") or "") + "\n"
    for c in arts.get("chapters", []) or []:
        ai_text += (c.get("title") or "") + "\n" + (c.get("summary_content") or "") + "\n"
    for t in arts.get("todos", []) or []:
        ai_text += (t.get("content") or "") + "\n"
    env = load_json(args.env, {}) if args.env else {}
    glossary = env.get("glossary") or []
    roster = env.get("roster") or []

    # 1) trusted vocabulary: pure-CJK terms of the AI products (freq >= min-freq) + glossary right forms + roster.
    # Glossary right forms and roster names are registered as jieba words first, so that the AI text is cut at
    # their edges (后训练 stays one term instead of 后|训练).
    names = {"".join(CJK.findall(str(g.get("right") or ""))) for g in glossary}
    names |= {"".join(CJK.findall(str(n))) for n in roster}
    names = {n for n in names if len(n) >= 2}
    for n in names:
        jieba.add_word(n)
    freq = defaultdict(int)
    for run in CJK.findall(ai_text):
        for tok in jieba.cut(run):
            if 2 <= len(tok) <= MAX_LEN and tok not in STOP:
                freq[tok] += 1
    for n in names:
        if 2 <= len(n) <= MAX_LEN:
            freq[n] += 1000
    vocab = {t: n for t, n in freq.items() if n >= args.min_freq}
    # Pieces of a correct term are looked up in a wider set: every AI-product term seen at least twice
    pieces = {t for t, n in freq.items() if n >= 2}

    py_of = {}

    def py(ch):
        if ch not in py_of:
            r = lazy_pinyin(ch, style=Style.NORMAL, errors="ignore")
            py_of[ch] = r[0] if r else ""
        return py_of[ch]

    def norm(syl):
        return re.sub(r"(ng|n)$", "", syl) if args.fuzzy else syl

    by_key = defaultdict(set)
    for t in vocab:
        by_key[" ".join(norm(py(c)) for c in t)].add(t)
    lens = sorted({len(t) for t in vocab})

    # 2) slide over CJK runs of the transcript; same pinyin, different characters -> candidate
    known = {str(g.get("wrong") or "") for g in glossary}
    for f in sorted(os.listdir(d)):
        if re.match(r"^replacements.*\.json$", f):
            for it in load_json(os.path.join(d, f), []) or []:
                if isinstance(it, dict) and it.get("old"):
                    known.add(str(it["old"]))
    known = sorted(k for k in known if k)

    def handled_at(text, a, w):
        """A form already in the glossary or in a replacement list covers this occurrence: the form itself, or a
        longer handled form it is a piece of (霄手 of 凌霄手)."""
        for s in known:
            if w in s:
                j = text.find(s, max(0, a - len(s) + 1))
                if j != -1 and j <= a and a + len(w) <= j + len(s):
                    return True
        return False

    def fragment(run, i, k):
        """The span is a piece cut out of correct text, in one of two shapes:
        1. a longer string around it that is an AI-product term, a glossary right form or a roster name (智嘉 out of
           极智嘉). Raw substring counts in the AI text are not used: the summary inherits errors (巨神公司, 四组巡检).
        2. a word on each side: jieba puts the first char with the left neighbour and the last char with the right
           neighbour (始尝 out of 开始|尝试, 实已 out of 其实|已知, 体公 out of 本体|公司)."""
        for L in (2, 1, 0):
            for R in (2, 1, 0):
                if L == R == 0:
                    continue
                b, e = i - L, i + k + R
                if b < 0 or e > len(run):
                    continue
                s = run[b:e]
                if s in pieces or s in names:
                    return s
        cross = crossings(run)
        if i in cross and (i + k) in cross:
            return "跨词"
        return ""

    tok_of = {}

    def crossings(run):
        """Character positions that a jieba token crosses (a position inside a token, not at its edge)."""
        if run not in tok_of:
            inside = set()
            for _w, a, b in jieba.tokenize(run):
                inside.update(range(a + 1, b))
            tok_of[run] = inside
        return tok_of[run]

    cands = {}
    for pi, p in enumerate(transcript):
        for m in CJK.finditer(p["text"]):
            run = m.group()
            if len(run) < lens[0]:
                continue
            pys = [norm(py(c)) for c in run]
            covered = set()  # inside a matched longer window: its shorter windows are not reported again
            for k in sorted(lens, reverse=True):  # longest windows first
                if k > len(run):
                    continue
                for i in range(len(run) - k + 1):
                    if covered and all(x in covered for x in range(i, i + k)):
                        continue
                    key = " ".join(pys[i:i + k])
                    if key not in by_key:
                        continue
                    w = run[i:i + k]
                    if w in by_key[key]:
                        continue
                    covered.update(range(i, i + k))
                    a = m.start() + i
                    c = cands.setdefault(w, {"form": w, "n": 0, "done": 0, "terms": set(), "ctx": "", "where": "", "frag": ""})
                    c["n"] += 1
                    c["terms"] |= by_key[key]
                    if handled_at(p["text"], a, w):
                        c["done"] += 1
                    if not c["frag"]:
                        c["frag"] = fragment(run, i, k)
                    if not c["ctx"]:
                        c["ctx"] = p["text"][max(0, a - 14):a + k + 14].replace("\n", " ")
                        c["where"] = "%s %s P%d" % (hms(p["sec"]), p["speaker"], pi)
    for c in cands.values():
        c["handled"] = c["done"] >= c["n"]

    def low(c):
        return bool(FUNC & set(c["form"])) or bool(c["frag"])

    rows = sorted(cands.values(), key=lambda c: (c["handled"], low(c), -c["n"], c["form"]))
    hi = [c for c in rows if not low(c)]
    lo = [c for c in rows if low(c)]
    n_done = sum(1 for c in rows if c["handled"])
    n_hi = len(hi) - sum(1 for c in hi if c["handled"])
    n_lo = len(lo) - sum(1 for c in lo if c["handled"])

    def note(c):
        if c["handled"]:
            return "已处理"
        parts = ["已处理 %d/%d 处" % (c["done"], c["n"])] if c["done"] else []
        parts += ["碎片：" + c["frag"] if c["frag"] else ""]
        return "、".join(p for p in parts if p)

    L = ["# 同音扫描（%s；词表 %d 个 AI 产物词 / 词表正字 / 名册，min-freq %d）" % ("n/ng 模糊" if args.fuzzy else "精确拼音", len(vocab), args.min_freq), "",
         "- 候选 %d 个：未处理的高置信 %d、未处理的低置信 %d、已处理 %d（在词表或替换清单里，或是其中一段；排在各表末尾）。" % (len(rows), n_hi, n_lo, n_done),
         "- 高置信 = 不含虚词、不是正常词组被切碎的一段。低置信多是正常句子，先看高置信。",
         "- 方向要人判：AI 总结会把逐字稿里的错字带进去（2026-12-09 实测：巨神、四组、奇遇 都出现在智能纪要里），所以「对应词」不一定是对的形。",
         "- 读法：同音 ≠ 错字。逐条读上下文定级（A 外部事实 / B 双路音频或语义唯一 / C 多解），再查知识库或切片；定级规则见 fix-asr.md 第 3 节。", ""]
    for title, group in (("高置信候选", hi), ("低置信候选（含虚词、切词碎片）", lo)):
        L += ["## %s（%d）" % (title, len(group)), "", "| 形 | 次数 | 对应词 | 首次出现 | 上下文 | 备注 |", "| --- | --- | --- | --- | --- | --- |"]
        for c in group:
            L.append("| %s | %d | %s | %s | %s | %s |" % (c["form"], c["n"], "、".join(sorted(c["terms"]))[:40].replace("|", "/"), c["where"], c["ctx"][:60].replace("|", "/"), note(c)))
        L.append("")
    md = "\n".join(L).rstrip() + "\n"
    if args.out:
        with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(md)
    if args.json:
        with open(args.json, "w", encoding="utf-8", newline="\n") as fh:
            json.dump([{**c, "terms": sorted(c["terms"]), "low_confidence": low(c)} for c in rows], fh, ensure_ascii=False, indent=1)
    sys.stdout.write(md)


if __name__ == "__main__":
    main()
