# -*- coding: utf-8 -*-
"""Text comparison helpers shared by recheck.py and multi_compare.py (stdlib only).

All comparisons run on `norm()` forms; raw engine text is never rewritten for display.
"""
import difflib
import os
import re

PUNCT = r"\s，。、？！,.?!;；:：“”\"'‘’（）()《》〈〉【】\[\]—\-…·~～/|\\<>"
CN_DIGIT = {"零": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
CN_UNIT = {"十": 10, "百": 100, "千": 1000}
# Windows LCMapString leaves these (one simplified char has several traditional forms)
T2S_LEFTOVER = {"後": "后", "麼": "么", "麽": "么", "裡": "里", "裏": "里", "夥": "伙", "藉": "借", "瞭解": "了解"}
FILLER = "嗯啊哎哦诶呀呃唉哈呵嘞啦嘛呗对是好"
# 否定与程度字：涉及它们的单字差异不降级为弱差异（「我不可以」↔「我们可以」是语义反转）
CRITICAL = re.compile(r"[a-z0-9不没别无非莫勿]")


def t2s(text):
    """Traditional → Simplified for comparison only (Windows LCMapStringW; elsewhere only the leftover map)."""
    if os.name == "nt":
        import ctypes
        buf = ctypes.create_unicode_buffer(len(text) + 1)
        n = ctypes.windll.kernel32.LCMapStringW(0x0804, 0x02000000, text, len(text), buf, len(buf))
        if n:
            text = buf.value
    for a, b in T2S_LEFTOVER.items():
        text = text.replace(a, b)
    return text


def cn2int(s):
    """Chinese numerals up to 万 → int: 十→10, 二十四→24, 一百→100, 一万→10000."""
    total, section, num = 0, 0, 0
    for ch in s:
        if ch in CN_DIGIT:
            num = CN_DIGIT[ch]
        elif ch in CN_UNIT:
            section += (num or 1) * CN_UNIT[ch]
            num = 0
        elif ch == "万":
            total += (section + num) * 10000
            section, num = 0, 0
    return total + section + num


STUTTER = re.compile(r"([^\W\d_]{1,3}?)\1+")


def collapse_mapped(s):
    """我就我就我就说 → 我就, with src[k] = index in s of the first source char of t[k]. Repeats created by
    a collapse are collapsed again (我就我就我就 → 我就我就 → 我就)."""
    src = list(range(len(s)))
    while True:
        out, new_src, last = [], [], 0
        for m in STUTTER.finditer(s):
            out.append(s[last:m.start()])
            new_src.extend(range(last, m.start()))
            out.append(m.group(1))
            new_src.extend(range(m.start(), m.start() + len(m.group(1))))
            last = m.end()
        out.append(s[last:])
        new_src.extend(range(last, len(s)))
        if len(new_src) == len(s):
            return "".join(out), [src[k] for k in new_src]
        s, src = "".join(out), [src[k] for k in new_src]


def unstutter(s):
    """我就我就我就说 → 我就（口吃重复；数字与字母不参与）"""
    return collapse_mapped(s)[0]


TOKEN_GAP = "^"  # keeps the boundary between adjacent Latin/digit tokens ("asic sim") through norm();
# not a Unicode space: Python's \s also strips \x1c–\x1f
LATIN_RUN = re.compile(r"[a-z0-9]+(?:%s[a-z0-9]+)*" % re.escape(TOKEN_GAP))


def norm(text):
    """Comparison form: simplified, lower-case, numerals as digits, no punctuation, stutters collapsed.
    Whitespace between two Latin/digit tokens becomes TOKEN_GAP so the boundary survives for display."""
    def num(m):
        digits, run = m.group(1), m.group(2)
        if digits and run in ("万", "千", "百", "十"):
            return str(int(digits) * (10000 if run == "万" else CN_UNIT[run]))
        return (digits or "") + str(cn2int(run))

    s = re.sub(r"(?<=[a-z0-9])[\s\u3000]+(?=[a-z0-9])", TOKEN_GAP, t2s(text).lower())
    s = re.sub(r"(\d*)([零一二两三四五六七八九十百千万]+)", num, s)
    s = re.sub("[" + PUNCT + "]", "", s)
    return re.sub(r"[^\W\d_]+", lambda m: unstutter(m.group(0)), s)


def strip_common_edges(a, b):
    """Cut the common head and tail off both forms; returns the two middle parts (window edges are approximate)."""
    i = 0
    while i < min(len(a), len(b)) and a[i] == b[i]:
        i += 1
    j = 0
    while j < min(len(a), len(b)) - i and a[-1 - j] == b[-1 - j]:
        j += 1
    return a[i:len(a) - j], b[i:len(b) - j]


def diff_ops(a, b):
    """Raw differences between two forms: [(i1, i2, a_sub, b_sub)] in a's coordinates."""
    return [(i1, i2, a[i1:i2], b[j1:j2]) for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes() if tag != "equal"]


def grams(s):
    return {s[i:i + 2] for i in range(len(s) - 1)}


def overlap(x, y):
    """Share of x's character bigrams that also occur in y (0..1)."""
    gx = grams(x)
    return len(gx & grams(y)) / len(gx) if gx else 0.0


def is_filler(s):
    return all(ch in FILLER for ch in s)


def fmt_span(asub, bsub, pos=None, length=None):
    """〔飞书〕→〔第二意见〕; pure insertions/deletions get a position word."""
    if not bsub:
        return "飞书多出〔%s〕" % asub
    if not asub:
        where = "句首" if pos == 0 else ("句尾" if pos == length else "句中")
        return "%s多出〔%s〕" % (where, bsub)
    return "〔%s〕→〔%s〕" % (asub, bsub)


# ---------- evidence filter (shared by recheck.py and multi_compare.py) ----------
# Only function words / discourse markers: differences in them are engine noise.
FUNC = set("的地得他她它哪那啦嘛吧呢啊哦嗯呀么这们了在与和就也都还又再才只太更最很会是而及或等以为对好我你您之其并把被让给从到着过嘞呗个样")
FUNC_WORDS = re.compile(r"^(?:其实|就是|然后|但是|所以|因为|如果|也就是说|就是说|这个|那个|一个|有点|比较|可能|应该|还是|或者|而且|不过|这么|那么|怎么|什么|的话)+$")


def is_func(s):
    return bool(s) and (all(ch in FUNC for ch in s) or bool(FUNC_WORDS.match(s)))


def flips_negation(a, b):
    return bool(re.search(r"[不没]", a)) != bool(re.search(r"[不没]", b))


def pack_latin(strings, table=None):
    """Replace every run of adjacent Latin/digit tokens with one private-use char, so the char-level diff
    treats it as a unit: "varifier"/"verifier" becomes one substitution (not a→e, ier→y), and "asic sim" /
    "ASICSIM" compare equal. Pass the same table to pack several strings consistently. Returns
    (packed strings, table key→char, reverse char→display text)."""
    table = {} if table is None else table
    show = "\0show\0"  # table[show + key] = how the token run is displayed (token gaps as spaces)

    def repl(m):
        key = m.group(0).replace(TOKEN_GAP, "")
        if key not in table:
            table[key] = chr(0xE000 + sum(1 for k in table if not k.startswith(show)))
            table[show + key] = m.group(0).replace(TOKEN_GAP, " ")
        return table[key]

    return [LATIN_RUN.sub(repl, s) for s in strings], table, {v: table[show + k] for k, v in table.items() if not k.startswith(show)}


def unpack(s, rev):
    """Back to display text: placeholders become tokens, a token gap becomes a space again."""
    return "".join(rev.get(ch, ch) for ch in s).replace(TOKEN_GAP, " ")


def evidence(A, raw, prev, nxt, latin_ok):
    """Keep only what argues against Feishu. A is the packed Feishu form the spans index into; raw is
    [(i1, i2, a_sub, b_sub)] with unpacked sides. Drops truncation at the utterance edges, the neighbours'
    text (prev/nxt = neighbouring Feishu forms), filler-only and function-word differences, one-char
    insertions/drops, and (for engines weak at English, latin_ok=False) spans where the engine emits
    Latin letters or digits."""
    n = len(A)
    out = []
    for i1, i2, a, b in raw:
        if not b:  # engine lacks these Feishu chars
            if i1 == 0 or i2 == n or is_filler(a) or is_func(a) or len(a) == 1:
                continue
        elif not a:  # engine heard extra chars
            if is_filler(b) or is_func(b) or (len(b) == 1 and not re.search(r"[不没]", b)):
                continue
            if i1 == 0 and (len(b) <= 3 or overlap(b, prev[-len(b) - 10:]) >= 0.4 or b in prev[-len(b) - 6:]):
                continue
            if i1 == n and (overlap(b, nxt[:len(b) + 10]) >= 0.4 or b in nxt[:len(b) + 6]):
                continue
        else:
            if (is_filler(a + b) or is_func(a + b)) and not flips_negation(a, b):
                continue
            # a "substitution" at the utterance head/tail is usually the neighbour's text matched wrongly
            if (i1 <= 2 and overlap(b, prev[-len(b) - 10:]) >= 0.5) or (i2 >= n - 2 and overlap(b, nxt[:len(b) + 10]) >= 0.5):
                continue
        if not latin_ok and re.search(r"[a-z0-9]", b):
            continue
        out.append((i1, i2, a, b))
    return out


def spans_against(feishu, other, latin_ok=True, prev="", nxt=""):
    """Evidence spans of one engine text against one Feishu text (both raw; normalised and compared here)."""
    (A,), table, _rev = pack_latin([norm(feishu)])
    (B,), _t, rev_b = pack_latin([norm(other)], dict(table))
    raw = [(i1, i2, unpack(a, rev_b), unpack(b, rev_b)) for i1, i2, a, b in diff_ops(A, B)]
    return A, evidence(A, raw, prev, nxt, latin_ok)
