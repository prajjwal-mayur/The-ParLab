"""
The ParLab engine: deals hands that fit an experiment, lets Ben bid them, and scores them double dummy.

The web app (parlab_app.py) drives this module. An EXPERIMENT is a plain dict (saved as JSON):

    name, notes
    kind        "duel" (compare calls), "hunt" (which hands should make a call) or "dd" (what can we make)
    position    1-4: which seat you are in (1 = dealer)
    vul         "none", "we", "they", "both"
    auction     calls made before your turn, starting with the dealer, e.g. ["P", "P"]
    calls       the calls to compare at your turn, e.g. ["3C", "P"]
    ben_choice  also let Ben choose your call
    ben_check   keep only deals where Ben would have made the earlier calls
    players     {"me": {...}, "partner": {...}, "lho": {...}, "rho": {...}}  hand conditions, see Conditions
    sweep       {"positions": [1,2,3,4], "vuls": ["none","both"]} - run every combination
    passed      conditions for players who passed before you in a sweep
    contracts   (dd) e.g. ["4S by me", "3NT by partner"]
    run         {"deals": 500, "seed": 1, "mode": "nn", "samples": 100, "threads": 1, "bba": false}

You (me) are always South. Partner North, LHO West, RHO East.
"""
import os, sys, random, re, time, math

RANKS = "AKQJT98765432"
SEATS = "NESW"
SEAT_NAMES = {"N": "North", "E": "East", "S": "South", "W": "West"}
SUITS = "SHDC"
SUIT_WORDS = ["spades", "hearts", "diamonds", "clubs"]
SUITSYM = "\u2660\u2665\u2666\u2663"
HCPV = {"A": 4, "K": 3, "Q": 2, "J": 1}
ME, PARTNER, LHO, RHO = 2, 0, 3, 1               # seat numbers N=0 E=1 S=2 W=3
ROLE_SEAT = {"me": ME, "partner": PARTNER, "lho": LHO, "rho": RHO}
SEAT_ROLE = {v: k for k, v in ROLE_SEAT.items()}
ROLE_NAME = {"me": "You", "partner": "Partner", "lho": "LHO", "rho": "RHO"}
VUL_NS_EW = {"none": (False, False), "we": (True, False), "they": (False, True), "both": (True, True)}
VUL_TEXT = {"none": "nobody vulnerable", "we": "we are vulnerable", "they": "they are vulnerable",
            "both": "both vulnerable"}
POS_TEXT = {1: "1st seat", 2: "2nd seat", 3: "3rd seat", 4: "4th seat"}


class ParLabError(Exception):
    pass


def fail(msg):
    raise ParLabError(msg)


# ====================================================================== calls and auctions
def norm_call(c):
    c = str(c).strip().upper().replace(" ", "")
    if c in ("P", "PASS", "NB", "-"):
        return "PASS"
    if c in ("X", "D", "DBL", "DOUBLE"):
        return "X"
    if c in ("XX", "R", "RDBL", "REDOUBLE"):
        return "XX"
    if c in ("BEN", "BEN'S CHOICE"):
        return "BEN"
    c = c.replace("NT", "N")
    if len(c) == 2 and c[0] in "1234567" and c[1] in "CDHSN":
        return c
    fail(f"I don't understand the call {c!r}. Use things like Pass, X, XX, 1H, 2S, 3NT.")


def call_text(c):
    if c == "PASS":
        return "Pass"
    if c == "BEN":
        return "Ben's choice"
    if len(c) == 2 and c[1] == "N":
        return c[0] + "NT"
    if len(c) == 2 and c[1] in SUITS:
        return c[0] + SUITSYM[SUITS.index(c[1])]
    return c


def bid_rank(c):
    return (int(c[0]) - 1) * 5 + "CDHSN".index(c[1])


def legal(auction, call):
    last_bid, last_bid_i, dbl, dbl_i = None, -1, None, -1
    for i, c in enumerate(auction):
        if c == "PASS":
            continue
        if c in ("X", "XX"):
            dbl, dbl_i = c, i
        else:
            last_bid, last_bid_i, dbl, dbl_i = c, i, None, -1
    n = len(auction)
    if call == "PASS":
        return True
    if call == "X":
        return last_bid is not None and dbl is None and (n - last_bid_i) % 2 == 1
    if call == "XX":
        return dbl == "X" and (n - dbl_i) % 2 == 1
    return last_bid is None or bid_rank(call) > bid_rank(last_bid)


def bidding_over(au):
    if len(au) >= 4 and au[:4] == ["PASS"] * 4:
        return True
    return len(au) >= 4 and au[-3:] == ["PASS"] * 3 and any(c != "PASS" for c in au)


# ====================================================================== hands
def hand_str(cards):
    return ".".join("".join(r for (_, r) in sorted([c for c in cards if c[0] == s], key=lambda x: RANKS.index(x[1])))
                    for s in range(4))


def hcp(cards):
    return sum(HCPV.get(r, 0) for _, r in cards)


def lens(cards):
    l = [0, 0, 0, 0]
    for s, _ in cards:
        l[s] += 1
    return l


def is_balanced(l):
    return min(l) >= 2 and sum(1 for x in l if x == 2) <= 1


def shape_score(l):
    """Bigger = wilder. 4333 = 43, 4432 = 45, 5332 = 47 ... 13-0-0-0 = 169."""
    return sum(x * x for x in l)


def pattern(l):
    return "-".join(str(x) for x in sorted(l, reverse=True))


def suit_ranks(cards, s):
    return [r for (ss, r) in cards if ss == s]


def ltc(cards):
    tot = 0
    for s in range(4):
        rs = suit_ranks(cards, s)
        n = len(rs)
        if n == 0:
            continue
        top = "AKQ"[:min(n, 3)]
        tot += min(n, 3) - sum(1 for r in top if r in rs)
    return tot


def controls(cards):
    return sum(2 if r == "A" else 1 if r == "K" else 0 for _, r in cards)


def features(cards):
    """Everything the conditions and the results breakdowns can use about one hand."""
    l = lens(cards)
    h = hcp(cards)
    f = dict(HCP=h, S=l[0], H=l[1], D=l[2], C=l[3], BAL=is_balanced(l),
             LONGEST=max(l), SECOND=sorted(l)[-2], SHORTEST=min(l),
             LTC=ltc(cards), CONTROLS=controls(cards), WILD=shape_score(l))
    for s, L in enumerate(SUITS):
        rs = suit_ranks(cards, s)
        f["HCP_" + L] = sum(HCPV.get(r, 0) for r in rs)
        f["TOP3_" + L] = sum(1 for r in "AKQ" if r in rs)
        f["HON_" + L] = sum(1 for r in "AKQJT" if r in rs)
    # quality of the longest suit (ties: the better one)
    longest = [s for s in range(4) if l[s] == max(l)]
    f["LONG_HON"] = max(f["HON_" + SUITS[s]] for s in longest)
    f["LONG_TOP3"] = max(f["TOP3_" + SUITS[s]] for s in longest)
    f["LONG_SUIT"] = SUITS[max(longest, key=lambda s: (f["HON_" + SUITS[s]], -s))]
    f["PATTERN"] = pattern(l)
    f["OUT_ACES"] = sum(1 for (s, r) in cards if r == "A" and SUITS[s] != f["LONG_SUIT"])
    f["MAJ4"] = int(any(l[s] >= 4 and SUITS[s] != f["LONG_SUIT"] for s in (0, 1)))
    return f


# ====================================================================== conditions
def parse_range(v, what):
    """'12-21' -> (12, 21); '5+' -> (5, 99); '-11' or '0-11' -> (0, 11); 6 -> (6, 6). '' -> None."""
    if v is None:
        return None
    if isinstance(v, bool):
        fail(f"{what}: {v!r} is not a range.")
    if isinstance(v, (int, float)):
        return int(v), int(v)
    s = str(v).replace(" ", "").replace("\u2013", "-")
    if s == "" or s.lower() in ("any", "*"):
        return None
    try:
        if s.endswith("+"):
            return int(s[:-1]), 99
        if s.endswith("-") and s[:-1].isdigit():
            return 0, int(s[:-1])
        if s.startswith("-"):
            return 0, int(s[1:])
        if s.startswith("<="):
            return 0, int(s[2:])
        if "-" in s:
            a, b = s.split("-")
            a, b = int(a), int(b)
            if a > b:
                fail(f"{what}: {v!r} goes from high to low - write the smaller number first.")
            return a, b
        return int(s), int(s)
    except ValueError:
        fail(f"{what}: {v!r} is not a range. Use e.g. 12-21, 5+, 0-2 or a single number.")


PATTERNS = sorted({tuple(sorted((a, b, c, 13 - a - b - c), reverse=True))
                   for a in range(14) for b in range(14) for c in range(14) if a + b + c <= 13},
                  key=lambda p: (sum(x * x for x in p), p))
PATTERNS = ["-".join(map(str, p)) for p in PATTERNS]

RANGE_KEYS = {"hcp": "HCP", "spades": "S", "hearts": "H", "diamonds": "D", "clubs": "C",
              "longest": "LONGEST", "shortest": "SHORTEST", "ltc": "LTC", "controls": "CONTROLS",
              "long_hon": "LONG_HON", "long_top3": "LONG_TOP3"}
RANGE_LABEL = {"hcp": "HCP", "spades": "spades", "hearts": "hearts", "diamonds": "diamonds", "clubs": "clubs",
               "longest": "card longest suit", "shortest": "card shortest suit", "ltc": "losers (LTC)",
               "controls": "controls", "long_hon": "of AKQJT in the long suit", "long_top3": "of AKQ in the long suit"}
RULE_NAMES = ["S", "H", "D", "C", "HCP", "BAL", "LONGEST", "SECOND", "SHORTEST", "LTC", "CONTROLS",
              "LONG_HON", "LONG_TOP3", "OUT_ACES", "MAJ4"] + \
             [p + L for p in ("HCP_", "TOP3_", "HON_") for L in SUITS]
SAFE_RULE = re.compile(r"^[\sA-Za-z0-9_+\-*/%<>=!()]*$")


class Conditions:
    """What one player may hold. d is a dict like {"hcp": "11-15", "clubs": "6+", "rule": "..."}."""

    def __init__(self, d, who):
        d = {k: v for k, v in (d or {}).items() if v not in (None, "", [], "any")}
        self.d = d
        self.who = who
        self.ranges = []
        for k, name in RANGE_KEYS.items():
            if k in d:
                r = parse_range(d[k], f"{who}: {k}")
                if r:
                    self.ranges.append((k, name, r))
        b = str(d.get("balanced", "any")).lower()
        self.bal = {"yes": True, "true": True, "no": False, "false": False}.get(b)
        self.nb = []
        for part in str(d.get("nb_hcp", "")).replace(";", ",").split(","):
            if part.strip():
                self.nb.append(parse_range(part, f"{who}: not balanced with"))
        self.wild = None
        if d.get("max_shape"):
            p = str(d["max_shape"]).replace(" ", "")
            if "-" not in p and len(p) == 4:
                p = "-".join(p)
            if p not in PATTERNS:
                fail(f"{who}: wildest shape {d['max_shape']!r} isn't a hand pattern. Use e.g. 6-3-2-2 or 5-4-3-1.")
            self.wild = sum(int(x) ** 2 for x in p.split("-"))
        self.shapes = None
        if d.get("shapes"):
            want = []
            for p in str(d["shapes"]).replace(";", ",").split(","):
                p = p.strip().replace(" ", "")
                if not p:
                    continue
                if "-" not in p and len(p) == 4:
                    p = "-".join(p)
                if p not in PATTERNS:
                    fail(f"{who}: shape {p!r} isn't a hand pattern. Use e.g. 6-3-2-2.")
                want.append(p)
            self.shapes = set(want) or None
        self.expr = str(d.get("rule", "")).strip()
        self.code = None
        if self.expr:
            e = self.expr.replace("&&", " and ").replace("||", " or ")
            e = re.sub(r"(?<![<>=!])=(?!=)", "==", e)
            if not SAFE_RULE.match(e):
                fail(f"{who}: the rule {self.expr!r} has characters I can't use. Stick to letters, numbers, "
                     "brackets and + - < > = signs.")
            for word in re.findall(r"[A-Za-z_][A-Za-z0-9_]*", e):
                if word not in RULE_NAMES and word not in ("and", "or", "not", "True", "False", "max", "min", "abs"):
                    fail(f"{who}: the rule uses {word!r}, which I don't know. "
                         f"You can use: {', '.join(RULE_NAMES)}, and/or/not.")
            try:
                self.code = compile(e, "rule", "eval")
                self.check_rule(features([(0, r) for r in "AKQJ"] + [(1, r) for r in "AKQ"] +
                                         [(2, r) for r in "AKQ"] + [(3, r) for r in "AKQ"]))
            except ParLabError:
                raise
            except Exception as ex:
                fail(f"{who}: the rule {self.expr!r} isn't a valid condition ({ex}). "
                     "Example: H >= 5 and HCP_H >= 4")

    def empty(self):
        return not (self.ranges or self.bal is not None or self.nb or self.wild or self.shapes or self.code)

    def check_rule(self, f):
        names = {k: f[k] for k in RULE_NAMES}
        names.update(max=max, min=min, abs=abs)
        return bool(eval(self.code, {"__builtins__": {}}, names))

    def ok_features(self, f):
        for _, name, (lo, hi) in self.ranges:
            if not lo <= f[name] <= hi:
                return False
        if self.bal is not None and f["BAL"] != self.bal:
            return False
        if f["BAL"] and any(lo <= f["HCP"] <= hi for lo, hi in self.nb):
            return False
        if self.wild is not None and f["WILD"] > self.wild:
            return False
        if self.shapes is not None and f["PATTERN"] not in self.shapes:
            return False
        if self.code is not None and not self.check_rule(f):
            return False
        return True

    QUICK = {"hcp", "spades", "hearts", "diamonds", "clubs", "longest", "shortest"}

    def ok(self, cards):
        if self.empty():
            return True
        # quick checks first (most deals fail on points or a suit length), full features only if needed
        h = None
        l = None
        for k, name, (lo, hi) in self.ranges:
            if k == "hcp":
                h = hcp(cards) if h is None else h
                if not lo <= h <= hi:
                    return False
            elif k in self.QUICK:
                l = lens(cards) if l is None else l
                v = {"spades": l[0], "hearts": l[1], "diamonds": l[2], "clubs": l[3],
                     "longest": max(l), "shortest": min(l)}[k]
                if not lo <= v <= hi:
                    return False
        if self.bal is not None:
            l = lens(cards) if l is None else l
            if is_balanced(l) != self.bal:
                return False
        return self.ok_features(features(cards))

    def describe(self):
        bits = []
        for k, name, (lo, hi) in self.ranges:
            lab = RANGE_LABEL[k]
            if hi >= 40 or (k in ("spades", "hearts", "diamonds", "clubs", "longest") and hi >= 13):
                bits.append(f"{lo}+ {lab}")
            elif lo == 0:
                bits.append(f"0-{hi} {lab}")
            elif lo == hi:
                bits.append(f"{lo} {lab}")
            else:
                bits.append(f"{lo}-{hi} {lab}")
        if self.bal is True:
            bits.append("balanced")
        if self.bal is False:
            bits.append("not balanced")
        for lo, hi in self.nb:
            bits.append(f"not balanced with {lo}-{hi}")
        if self.wild:
            bits.append(f"no wilder than {self.d['max_shape']}")
        if self.shapes:
            bits.append("shape " + " / ".join(sorted(self.shapes)))
        if self.expr:
            bits.append(f"rule: {self.expr}")
        return ", ".join(bits) or "anything"

    def merged(self, other_d, who):
        """These conditions AND another set (used for players who passed in a sweep)."""
        d = dict(self.d)
        for k, v in (other_d or {}).items():
            if v in (None, "", "any"):
                continue
            if k == "rule" and d.get("rule"):
                d["rule"] = f"({d['rule']}) and ({v})"
            elif k == "nb_hcp" and d.get("nb_hcp"):
                d["nb_hcp"] = f"{d['nb_hcp']},{v}"
            elif k in d and k in RANGE_KEYS:
                a = parse_range(d[k], who)
                b = parse_range(v, who)
                lo, hi = max(a[0], b[0]), min(a[1], b[1])
                if lo > hi:
                    fail(f"{who}: the conditions for passing ({k} {v}) clash with {who}'s own ({k} {d[k]}).")
                d[k] = f"{lo}-{hi}"
            else:
                d[k] = v
        return Conditions(d, who)


# ====================================================================== fixed hands
class FixedHand:
    """'AJTxxx.xx.AQ.xxx' - each x is a random small card (2-7 if possible, otherwise 8 or 9)."""

    def __init__(self, spec, who):
        self.spec = str(spec).strip()
        s = self.spec.upper().replace("10", "T").replace(" ", "")
        if s.count(".") != 3:
            fail(f"{who}: the hand {spec!r} must look like AJTxxx.xx.AQ.xxx (spades.hearts.diamonds.clubs). "
                 "Write a void as nothing or -, e.g. AKxxx..KQxx.Jxxx")
        self.named, self.xs = [], [0, 0, 0, 0]
        for si, txt in enumerate(s.split(".")):
            for ch in txt.replace("-", ""):
                if ch == "X":
                    self.xs[si] += 1
                elif ch in RANKS:
                    self.named.append((si, ch))
                else:
                    fail(f"{who}: unknown card {ch!r} in {spec!r}.")
        if len(set(self.named)) != len(self.named):
            fail(f"{who}: the hand {spec!r} lists the same card twice.")
        n = len(self.named) + sum(self.xs)
        if n != 13:
            fail(f"{who}: the hand {spec!r} has {n} cards - it needs exactly 13.")


def make_dealer(fixed, conds, rng):
    """Returns a function giving one random deal (list of 4 hands) that fits, plus a tries counter."""
    all_named = set()
    for seat, fh in fixed.items():
        clash = all_named & set(fh.named)
        if clash:
            fail("The same card appears in two fixed hands: " + ", ".join(SUITS[s] + r for s, r in clash))
        all_named |= set(fh.named)
    for si in range(4):
        need = sum(fh.xs[si] for fh in fixed.values())
        free_small = [r for r in "98765432" if (si, r) not in all_named]
        if need > len(free_small):
            fail(f"Too many x's in {SUIT_WORDS[si]} across the fixed hands.")
    deck = [(s, r) for s in range(4) for r in RANKS]
    checks = sorted(conds.items(), key=lambda kv: 0 if kv[1].ranges and kv[1].ranges[0][0] == "hcp" else 1)
    checks = [(seat, c) for seat, c in checks if not c.empty()]
    counter = {"tries": 0}

    def deal_once():
        hands = [None] * 4
        used = set(all_named)
        for seat, fh in fixed.items():
            cards = list(fh.named)
            for si in range(4):
                if fh.xs[si]:
                    small = [r for r in "765432" if (si, r) not in used]
                    if len(small) < fh.xs[si]:
                        small = [r for r in "98765432" if (si, r) not in used]
                    pick = rng.sample(small, fh.xs[si])
                    for r in pick:
                        cards.append((si, r))
                        used.add((si, r))
            hands[seat] = cards
        rest = [c for c in deck if c not in used]
        rng.shuffle(rest)
        i = 0
        for seat in range(4):
            if hands[seat] is None:
                hands[seat] = rest[i:i + 13]
                i += 13
        return hands

    def deal(max_tries=3_000_000, stop=None):
        while True:
            counter["tries"] += 1
            if counter["tries"] > max_tries:
                fail("I couldn't find deals that fit all the conditions (millions of tries). They may be "
                     "impossible together, or extremely rare. Loosen them, and use Check to see example deals.")
            if stop is not None and counter["tries"] % 20000 == 0 and stop():
                return None
            hands = deal_once()
            if all(c.ok(hands[seat]) for seat, c in checks):
                return hands

    return deal, counter


# ====================================================================== scoring
def contract_score(level, strain, doubled, vul, tricks):
    need = level + 6
    tv = 20 if strain in "CD" else 30
    if tricks >= need:
        base = level * tv + (10 if strain == "N" else 0)
        base *= {"": 1, "X": 2, "XX": 4}[doubled]
        sc = base + ((500 if vul else 300) if base >= 100 else 50)
        if doubled == "X":
            sc += 50
        elif doubled == "XX":
            sc += 100
        over = tricks - need
        if doubled:
            sc += over * ((200 if vul else 100) * (2 if doubled == "XX" else 1))
        else:
            sc += over * tv
        if level == 6:
            sc += 750 if vul else 500
        elif level == 7:
            sc += 1500 if vul else 1000
        return sc
    down = need - tricks
    if not doubled:
        return -down * (100 if vul else 50)
    pen = 200 + 300 * (down - 1) if vul else 100 + 200 * min(down - 1, 2) + 300 * max(down - 3, 0)
    return -pen * (2 if doubled == "XX" else 1)


def imp(diff):
    t = [10, 40, 80, 120, 160, 210, 260, 310, 360, 420, 490, 590, 740, 890, 1090, 1190, 1490, 1740, 1990,
         2240, 2490, 2990, 3490, 3990]
    n = sum(1 for x in t if abs(diff) > x)
    return n if diff >= 0 else -n


STRAINS = "CDHSN"     # dd table rows


def final_contract(auction):
    last, dbl = None, ""
    for i, b in enumerate(auction):
        if b == "PASS":
            continue
        if b in ("X", "XX"):
            dbl = b
        else:
            last, dbl = (i, b), ""
    if last is None:
        return None
    i, b = last
    level, strain, side = int(b[0]), b[1], i % 2
    for j, bb in enumerate(auction):
        if bb not in ("PASS", "X", "XX") and j % 2 == side and bb[1] == strain:
            return level, strain, dbl, j
    return None


def is_game(level, strain):
    return (level >= 3 and strain == "N") or (level >= 4 and strain in "HS") or (level >= 5 and strain in "CD")


def dd_table(hands):
    """5x4 list: tricks[strain C D H S N][seat N E S W]."""
    from endplay.types import Deal, Denom, Player
    from endplay.dds import calc_dd_table
    t = calc_dd_table(Deal("N:" + " ".join(hand_str(h) for h in hands)))
    dn = [Denom.clubs, Denom.diamonds, Denom.hearts, Denom.spades, Denom.nt]
    pl = [Player.north, Player.east, Player.south, Player.west]
    return [[t[d, p] for p in pl] for d in dn], t


def par_score_ns(table_obj, vul, dealer):
    from endplay.types import Vul, Player
    from endplay.dds import par
    v = {"none": Vul.none, "we": Vul.ns, "they": Vul.ew, "both": Vul.both}[vul]
    p = par(table_obj, v, [Player.north, Player.east, Player.south, Player.west][dealer])
    try:
        cs = [str(c) for c in p]
    except Exception:
        cs = []
    return p.score, " / ".join(cs)


def outcome(auction, dealer, vul, tricks):
    """-> dict(score_ns, text, contract, decl, side, made, game)"""
    fc = final_contract(auction)
    if fc is None:
        return dict(ns=0, text="Passed out", contract="Pass", decl=None, side=None, made=False, game=False, tricks=None)
    level, strain, dbl, decl_i = fc
    decl = (dealer + decl_i) % 4
    tk = tricks[STRAINS.index(strain)][decl]
    ns_decl = decl in (0, 2)
    v = VUL_NS_EW[vul][0] if ns_decl else VUL_NS_EW[vul][1]
    s = contract_score(level, strain, dbl, v, tk)
    con = f"{level}{'NT' if strain == 'N' else strain}{dbl}"
    res = tk - (level + 6)
    rtxt = "=" if res == 0 else (f"+{res}" if res > 0 else str(res))
    return dict(ns=s if ns_decl else -s, text=f"{con} by {SEATS[decl]} {rtxt}", contract=con, decl=SEATS[decl],
                side="NS" if ns_decl else "EW", made=res >= 0, game=is_game(level, strain), tricks=tk)


def best_game(tricks, seats):
    """What our side can make: 'slam'/'game'/'part', best strain."""
    best = {}
    for si, st in enumerate(STRAINS):
        best[st] = max(tricks[si][s] for s in seats)
    if any(v >= 12 for v in best.values()):
        lvl = "slam"
    elif best["N"] >= 9 or best["H"] >= 10 or best["S"] >= 10 or best["C"] >= 11 or best["D"] >= 11:
        lvl = "game"
    else:
        lvl = "part"
    return lvl, best


# ====================================================================== Ben
def find_ben_folder(setting=None, here=None):
    cands = []
    if setting:
        cands.append(setting)
    here = here or os.path.dirname(os.path.abspath(__file__))
    cands += [os.path.join(here, "ben"), os.path.join(os.path.dirname(here), "ben"), r"D:\ben", r"C:\ben",
              os.path.expanduser("~/ben")]
    for c in cands:
        if c and os.path.isdir(os.path.join(c, "src")) and os.path.isdir(os.path.join(c, "models")):
            return os.path.abspath(c)
    return None


class Ben:
    def __init__(self, folder, mode="nn", samples=100, threads=1, bba=False):
        self.key = (folder, mode, samples, threads, bba)
        src = os.path.join(folder, "src")
        old = os.getcwd()
        os.chdir(src)
        if src not in sys.path:
            sys.path.insert(0, src)
        os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
        os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")
        try:
            import conf, util
            from sample import Sample
            from bidding import bidding
            from nn.models_tf2 import Models
            from ddsolver.ddsolver import DDSolver
            import botbidder
        except ImportError as e:
            os.chdir(old)
            fail(f"Ben is in {folder} but couldn't start ({e}). Install its requirements: open a command prompt "
                 f"in {folder} and run   py -3.12 -m pip install -r requirements.txt")
        self.bidding = bidding
        c = conf.load(os.path.join("config", "onnx.conf"))
        if not bba:
            for k in ("use_bba", "consult_bba", "use_bba_rollout", "use_bba_to_count_aces"):
                if k in c["models"]:
                    c["models"][k] = "False"
        if mode == "nn":
            c["bidding"]["search_threshold"] = "-1"
            c["bidding"]["check_final_contract"] = "False"
            c["bidding"]["eval_opening_bid"] = "False"
        else:
            c["sampling"]["sample_hands_auction"] = str(samples)
        c["dds"]["dds_max_threads"] = str(threads)
        self.models = Models.from_conf(c, util.ben_home(os.getcwd()))
        self.sampler = Sample.from_conf(c, False)
        self.dds = DDSolver(max_threads=threads)
        self.botbidder = botbidder

    def bots(self, hands, vul, dealer):
        hs = [hand_str(h) for h in hands]
        v = list(VUL_NS_EW[vul])
        return [self.botbidder.BotBid(v, hs[i], self.models, self.sampler, i, dealer, self.dds, False, False)
                for i in range(4)]

    @staticmethod
    def _norm(b):
        b = str(b).upper()
        return "PASS" if b in ("PASS", "P") else b.replace("NT", "N")

    def agrees(self, hands, vul, dealer, before, check_seats):
        """Would Ben have made the calls in `before` (for the seats in check_seats)?"""
        if not before or not check_seats:
            return True
        bots = self.bots(hands, vul, dealer)
        auction = ["PAD_START"] * dealer
        for i, call in enumerate(before):
            seat = (dealer + i) % 4
            if seat in check_seats:
                if self._norm(bots[seat].bid(auction).bid) != call:
                    return False
            auction.append(call)
        return True

    def bid_auction(self, hands, vul, dealer, forced):
        bots = self.bots(hands, vul, dealer)
        auction = ["PAD_START"] * dealer
        player, n = dealer, 0
        while not self.bidding.auction_over(auction) and n <= 60:
            bid = forced[n] if n < len(forced) else self._norm(bots[player].bid(auction).bid)
            auction.append(bid)
            player = (player + 1) % 4
            n += 1
        return auction[dealer:]


# ====================================================================== experiments
DEFAULT_PASSED = {"hcp": "0-11", "rule": "not (LONGEST >= 6 and HCP >= 5)"}


def run_label(position, vul):
    return f"{POS_TEXT[position]}, {VUL_TEXT[vul]}"


class Plan:
    """One concrete run: a position, a vulnerability, an auction so far and conditions for every seat."""

    def __init__(self, exp, position, vul, before, sweeping):
        self.exp = exp
        self.position = position
        self.vul = vul
        self.dealer = (ME - (position - 1)) % 4
        self.before = before
        self.label = run_label(position, vul)
        kind = exp.get("kind", "duel")
        players = exp.get("players", {})
        self.fixed, self.conds = {}, {}
        for role, seat in ROLE_SEAT.items():
            p = players.get(role, {}) or {}
            who = ROLE_NAME[role]
            if str(p.get("fixed", "")).strip() and p.get("use_fixed", True):
                self.fixed[seat] = FixedHand(p["fixed"], who)
            c = Conditions(p.get("cond", {}), who)
            if sweeping and any(((self.dealer + i) % 4) == seat for i in range(len(before))) and seat not in self.fixed:
                c = c.merged(exp.get("passed", DEFAULT_PASSED), who)
            if seat in self.fixed and not c.empty():
                c = c       # extra conditions on a fixed hand are allowed (e.g. with x's) but rarely matter
            self.conds[seat] = c
        if kind != "dd":
            self.calls = [norm_call(c) for c in exp.get("calls", [])]
            if exp.get("ben_choice", True) and "BEN" not in self.calls:
                self.lines = self.calls + ["BEN"]
            else:
                self.lines = list(self.calls)
            for c in self.calls:
                if c != "BEN" and not legal(before, c):
                    fail(f"{call_text(c)} is not a legal call after {' '.join(call_text(x) for x in before)}.")
            if len([c for c in self.lines]) < 2:
                fail("Pick at least two calls to compare (or one call plus Ben's choice).")
        else:
            self.calls, self.lines = [], []
        self.check_seats = set()
        if exp.get("ben_check") and kind != "dd":
            for i in range(len(before)):
                seat = (self.dealer + i) % 4
                if seat == ME and ME in self.fixed:
                    continue
                self.check_seats.add(seat)

    def describe_players(self):
        out = {}
        for role, seat in ROLE_SEAT.items():
            if seat in self.fixed:
                t = self.fixed[seat].spec
                if not self.conds[seat].empty():
                    t += " (and " + self.conds[seat].describe() + ")"
            else:
                t = self.conds[seat].describe()
            out[role] = t
        return out


def validate(exp):
    """Checks an experiment. Returns the list of Plans (one per sweep combination). Raises ParLabError."""
    if not str(exp.get("name", "")).strip():
        fail("Give the experiment a name.")
    kind = exp.get("kind", "duel")
    if kind not in ("duel", "hunt", "dd"):
        fail("Unknown experiment type.")
    sw = exp.get("sweep") or {}
    positions = sorted({int(p) for p in sw.get("positions", [])}) or [int(exp.get("position", 1))]
    vuls = [v for v in ("none", "we", "they", "both") if v in (sw.get("vuls") or [])] or [exp.get("vul", "none")]
    for p in positions:
        if p not in (1, 2, 3, 4):
            fail("Position must be 1st, 2nd, 3rd or 4th seat.")
    for v in vuls:
        if v not in VUL_NS_EW:
            fail("Unknown vulnerability.")
    sweeping_pos = len(sw.get("positions", []) or []) > 0
    base = [norm_call(c) for c in exp.get("auction", [])]
    plans = []
    for p in positions:
        if sweeping_pos:
            before = ["PASS"] * (p - 1)
        else:
            before = base
            if len(before) % 4 != (p - 1):
                need = p - 1
                fail(f"In {POS_TEXT[p]} there should be {need} call{'s' if need != 1 else ''} before your turn "
                     f"(or {need + 4}, {need + 8}... in a longer auction), but the auction has {len(before)}.")
        for i, c in enumerate(before):
            if not legal(before[:i], c):
                fail(f"Call {i + 1} of the auction ({call_text(c)}) is not legal there.")
        if bidding_over(before):
            fail("The auction is already over before your turn (four passes, or three passes after a bid).")
        for v in vuls:
            plans.append(Plan(exp, p, v, before, sweeping_pos))
    if kind != "dd" and len(plans) > 16:
        fail("Too many combinations in the sweep (max 16).")
    r = exp.get("run", {})
    n = int(r.get("deals", 200))
    if not 1 <= n <= 20000:
        fail("Number of deals must be between 1 and 20,000.")
    if r.get("mode", "nn") not in ("nn", "full"):
        fail("Ben mode must be fast (nn) or full.")
    for txt in exp.get("contracts", []) if kind == "dd" else []:
        parse_contract(txt)
    return plans


def parse_contract(txt):
    """'4S by me' -> (4, 'S', seat). 'by' part optional (defaults to the best declarer on our side)."""
    s = str(txt).strip().upper().replace("NT", "N")
    m = re.match(r"^([1-7])\s*([CDHSN])\s*(X{0,2})\s*(?:BY\s+)?(ME|YOU|PARTNER|PARD|LHO|RHO|N|E|S|W|US|THEM)?$", s)
    if not m:
        fail(f"I can't read the contract {txt!r}. Write e.g. 4S by me, 3NT by partner, 5Cx by LHO.")
    lvl, st, dbl, who = int(m.group(1)), m.group(2), m.group(3), m.group(4) or "US"
    seat = {"ME": [ME], "YOU": [ME], "PARTNER": [PARTNER], "PARD": [PARTNER], "LHO": [LHO], "RHO": [RHO],
            "N": [0], "E": [1], "S": [2], "W": [3], "US": [ME, PARTNER], "THEM": [LHO, RHO]}[who]
    return lvl, st, dbl, seat


def example_deals(exp, n=6, seed=None):
    """Quick check without Ben: example deals for the first plan, and how rare the conditions are."""
    plans = validate(exp)
    pl = plans[0]
    rng = random.Random(seed if seed is not None else int(exp.get("run", {}).get("seed", 1)))
    deal, counter = make_dealer(pl.fixed, pl.conds, rng)
    out = []
    t0 = time.time()
    for _ in range(n):
        h = deal(max_tries=1_500_000)
        out.append({"hands": [hand_str(x) for x in h], "hcp": [hcp(x) for x in h]})
        if time.time() - t0 > 20:
            break
    tries = counter["tries"] / max(1, len(out))
    warn = []
    if pl.check_seats:
        warn.append("Ben's check of the earlier calls is not applied here, so some example deals may still be "
                    "thrown away in the real run.")
    if tries > 20000:
        warn.append(f"These conditions are rare: about 1 in {tries:,.0f} random deals fits. Runs will be slow.")
    return {"plans": [p.label for p in plans], "first": pl.label, "dealer": SEATS[pl.dealer],
            "before": pl.before, "deals": out, "tries": tries, "players": pl.describe_players(), "warnings": warn}


def summarise_live(deals, lines):
    """Small running summary for the progress view: average IMPs of each line against the first call."""
    if not deals or not lines:
        return {}
    a = lines[0]
    out = {}
    for b in lines[1:]:
        xs = [imp(d["lines"][b]["us"] - d["lines"][a]["us"]) for d in deals]
        m = sum(xs) / len(xs)
        sd = math.sqrt(sum((x - m) ** 2 for x in xs) / max(1, len(xs) - 1))
        out[f"{call_text(b)} against {call_text(a)} (baseline)"] = [round(m, 2), round(1.96 * sd / math.sqrt(len(xs)), 2)]
    return out


def run_plan(plan, exp, ben, rng, progress, stop):
    """Runs one plan. progress(done, info) is called as it goes; stop() returns True to stop early."""
    r = exp.get("run", {})
    n = int(r.get("deals", 200))
    kind = exp.get("kind", "duel")
    deal, counter = make_dealer(plan.fixed, plan.conds, rng)
    deals = []
    rejected_by_ben = 0
    t0 = time.time()
    contracts = [(t, parse_contract(t)) for t in exp.get("contracts", [])] if kind == "dd" else []
    while len(deals) < n:
        if stop():
            break
        hands = deal(stop=stop)
        if hands is None:
            break
        if plan.check_seats and ben is not None:
            if not ben.agrees(hands, plan.vul, plan.dealer, plan.before, plan.check_seats):
                rejected_by_ben += 1
                if rejected_by_ben > 200 and rejected_by_ben > 50 * (len(deals) + 1):
                    fail("Ben almost never makes the earlier calls with hands that fit your conditions "
                         f"({rejected_by_ben} rejected, {len(deals)} kept). Tighten the conditions so they "
                         "describe those calls, or switch off 'Ben must agree with the earlier calls'.")
                continue
        tricks, tobj = dd_table(hands)
        par_ns, par_txt = par_score_ns(tobj, plan.vul, plan.dealer)
        we, wbest = best_game(tricks, (0, 2))
        they, tbest = best_game(tricks, (1, 3))
        d = {"hands": [hand_str(h) for h in hands], "dd": tricks, "par": par_ns, "par_c": par_txt,
             "we": we, "they": they,
             "f": {role: _slim(features(hands[seat])) for role, seat in ROLE_SEAT.items()}}
        if kind == "dd":
            cs = {}
            for txt, (lvl, st, dbl, seats) in contracts:
                si = STRAINS.index(st)
                decl = max(seats, key=lambda s: tricks[si][s])
                tk = tricks[si][decl]
                ns = decl in (0, 2)
                v = VUL_NS_EW[plan.vul][0] if ns else VUL_NS_EW[plan.vul][1]
                sc = contract_score(lvl, st, dbl, v, tk)
                cs[txt] = {"tricks": tk, "made": tk >= lvl + 6, "us": sc if ns else -sc}
            d["contracts"] = cs
        else:
            d["lines"] = {}
            for line in plan.lines:
                forced = plan.before + ([] if line == "BEN" else [line])
                au = ben.bid_auction(hands, plan.vul, plan.dealer, forced)
                o = outcome(au, plan.dealer, plan.vul, tricks)
                us = o["ns"]
                d["lines"][line] = {"au": " ".join(au), "res": o["text"], "us": us,
                                    "side": None if o["side"] is None else ("we" if o["side"] == "NS" else "they"),
                                    "made": o["made"], "game": o["game"], "con": o["contract"]}
        deals.append(d)
        k = len(deals)
        if k % 5 == 0 or k == n:
            progress(k, {"tries": counter["tries"] / k, "ben_rejected": rejected_by_ben,
                         "elapsed": time.time() - t0,
                         "live": summarise_live(deals, plan.lines) if kind != "dd" else {}})
    return {"label": plan.label, "position": plan.position, "vul": plan.vul, "dealer": SEATS[plan.dealer],
            "before": plan.before, "lines": plan.lines, "players": plan.describe_players(),
            "fixed": {SEAT_ROLE[s]: f.spec for s, f in plan.fixed.items()},
            "tries": counter["tries"] / max(1, len(deals)), "ben_rejected": rejected_by_ben,
            "ben_checked": [SEAT_ROLE[s] for s in sorted(plan.check_seats)],
            "elapsed": round(time.time() - t0, 1), "deals": deals}


SLIM_KEYS = ["HCP", "S", "H", "D", "C", "BAL", "LONGEST", "SECOND", "SHORTEST", "LTC", "CONTROLS",
             "LONG_HON", "LONG_TOP3", "LONG_SUIT", "PATTERN", "OUT_ACES", "MAJ4", "WILD"]


def _slim(f):
    return {k: f[k] for k in SLIM_KEYS}


# ====================================================================== parallel blocks
# A run is cut into fixed blocks of BLOCK deals. Each block has its own seed, so a run gives exactly the same
# deals whether it uses one processor core or eight. Blocks can run in worker processes (see parlab_app.py).
BLOCK = 25
_W = {"ben": None, "stop": None}


def worker_init(stop_event, path):
    if path not in sys.path:
        sys.path.insert(0, path)
    _W["stop"] = stop_event


def _worker_ben(key):
    if key is None:
        return None
    if _W["ben"] is None or _W["ben"].key != key:
        _W["ben"] = None
        _W["ben"] = Ben(*key)
    return _W["ben"]


def blocks_for(exp, plan_i, ben_key):
    n = int(exp.get("run", {}).get("deals", 200))
    return [(exp, plan_i, j, min(BLOCK, n - j * BLOCK), ben_key) for j in range((n + BLOCK - 1) // BLOCK)]


def run_block(args):
    exp, plan_i, block_j, n, ben_key = args
    stop = _W["stop"]
    stopped = (lambda: stop.is_set()) if stop is not None else (lambda: False)
    if stopped():
        return None
    plan = validate(exp)[plan_i]
    ben = _worker_ben(ben_key)
    seed = int(exp.get("run", {}).get("seed", 1))
    rng = random.Random(f"parlab-{seed}-{plan_i}-{block_j}")
    e2 = dict(exp)
    e2["run"] = dict(exp.get("run", {}), deals=n)
    return run_plan(plan, e2, ben, rng, lambda k, i: None, stopped)


def merge_blocks(parts):
    parts = [p for p in parts if p]
    if not parts:
        return None
    out = dict(parts[0])
    out["deals"] = [d for p in parts for d in p["deals"]]
    k = max(1, len(out["deals"]))
    out["tries"] = sum(p["tries"] * len(p["deals"]) for p in parts) / k
    out["ben_rejected"] = sum(p["ben_rejected"] for p in parts)
    out["elapsed"] = round(sum(p["elapsed"] for p in parts), 1)
    return out
