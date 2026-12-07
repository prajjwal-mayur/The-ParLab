#!/usr/bin/env python3
"""
Bridge Lab - compare bidding choices with Ben (the open-source bridge robot) and double dummy scoring.

You describe a SCENARIO in a small text file (see the scenarios folder):
    * who dealt, the vulnerability, and which seat is yours
    * the calls made so far
    * the calls you want to compare at your turn (e.g. 1S vs 2S)
    * your hand (fixed, or a description such as "12-14 HCP, 5+ hearts")
    * what the other three players can hold, given the auction

For every simulated deal, Ben bids the rest of the auction once for each of your candidate calls
(and once more letting Ben choose for you), on identical cards. Each final contract is scored
double dummy, and the report tells you which call wins on average, in IMPs and points.

Run (Windows command prompt, from the bridge-lab folder):
    py -3.12 bridge_lab.py scenarios\\overcall_1S_vs_2S.toml            full run
    py -3.12 bridge_lab.py scenarios\\overcall_1S_vs_2S.toml --check    quick check: shows example deals, no Ben needed
    py -3.12 bridge_lab.py scenarios\\overcall_1S_vs_2S.toml --deals 50 short test run

Results go in the "results" folder: a report (.txt) and one row per deal (.csv, opens in Excel).
"""
import sys, os, time, csv, argparse, random, tomllib
from collections import Counter

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "3")
os.environ.setdefault("TF_ENABLE_ONEDNN_OPTS", "0")

try:
    sys.stdout.reconfigure(errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
RANKS = "AKQJT98765432"
SEATS = "NESW"                      # Ben's seat numbers: N=0 E=1 S=2 W=3
SEAT_NAMES = {"N": "North", "E": "East", "S": "South", "W": "West"}
SUITS = "SHDC"
SUIT_WORDS = {"spades": 0, "hearts": 1, "diamonds": 2, "clubs": 3}
HCPV = {"A": 4, "K": 3, "Q": 2, "J": 1}
VULS = {"None": (False, False), "NS": (True, False), "EW": (False, True), "Both": (True, True)}
SUITSYM = "\u2660\u2665\u2666\u2663"


def fail(msg):
    sys.exit("\nPROBLEM: " + msg + "\n")


# ====================================================================== reading the scenario
def norm_call(c):
    c = str(c).strip().upper().replace(" ", "")
    if c in ("P", "PASS", "NB"):
        return "PASS"
    if c in ("X", "D", "DBL", "DOUBLE"):
        return "X"
    if c in ("XX", "R", "RDBL", "REDOUBLE"):
        return "XX"
    c = c.replace("NT", "N")
    if len(c) == 2 and c[0] in "1234567" and c[1] in "CDHSN":
        return c
    fail(f"I don't understand the call {c!r}. Use things like Pass, X, XX, 1H, 2S, 3NT.")


def parse_range(v, what):
    """'12-21' -> (12, 21); '5+' -> (5, 99); '-11' -> (0, 11); 6 -> (6, 6)."""
    if isinstance(v, int):
        return v, v
    s = str(v).replace(" ", "")
    try:
        if s.endswith("+"):
            return int(s[:-1]), 99
        if s.startswith("-"):
            return 0, int(s[1:])
        if "-" in s:
            a, b = s.split("-")
            return int(a), int(b)
        return int(s), int(s)
    except ValueError:
        fail(f"{what}: {v!r} is not a range. Use e.g. \"12-21\", \"5+\", \"0-2\" or a single number.")


def seat_of(v, what):
    s = str(v).strip().upper()[:1]
    if s not in SEATS:
        fail(f"{what} must be N, E, S or W (got {v!r}).")
    return s


class Rule:
    """What one player may hold. Built from a [hands.X] table in the scenario file."""
    KEYS = {"hcp", "spades", "hearts", "diamonds", "clubs", "balanced", "not_balanced_with_hcp",
            "longest_suit_max", "longest_suit_min", "rule", "note"}

    def __init__(self, seat, d):
        self.seat = seat
        self.d = d
        bad = set(d) - self.KEYS
        if bad:
            fail(f"[hands.{seat}] has unknown setting(s) {sorted(bad)}. Allowed: {sorted(self.KEYS)}")
        self.hcp = parse_range(d["hcp"], f"[hands.{seat}] hcp") if "hcp" in d else None
        self.lens = {SUIT_WORDS[k]: parse_range(d[k], f"[hands.{seat}] {k}") for k in SUIT_WORDS if k in d}
        self.bal = d.get("balanced")
        self.nb = [parse_range(x, f"[hands.{seat}] not_balanced_with_hcp") for x in d.get("not_balanced_with_hcp", [])]
        self.lmax = d.get("longest_suit_max")
        self.lmin = d.get("longest_suit_min")
        self.expr = d.get("rule")
        if self.expr:
            try:
                self.code = compile(self.expr, "rule", "eval")
            except SyntaxError:
                fail(f"[hands.{seat}] rule = {self.expr!r} is not a valid condition. "
                     "Example: rule = \"H > S and H >= D and H >= C\"")
            try:
                self._eval([4, 3, 3, 3], 10)
            except Exception as e:
                fail(f"[hands.{seat}] rule = {self.expr!r} could not be checked ({e}). "
                     "You can use S H D C (suit lengths), HCP, BAL, LONGEST, SECOND, SHORTEST, and/or/not, < > <= >= ==.")

    def _eval(self, l, h):
        names = dict(S=l[0], H=l[1], D=l[2], C=l[3], HCP=h, BAL=is_balanced(l),
                     LONGEST=max(l), SECOND=sorted(l)[-2], SHORTEST=min(l), max=max, min=min, abs=abs)
        return bool(eval(self.code, {"__builtins__": {}}, names))

    def ok(self, cards):
        h = hcp(cards)
        if self.hcp and not self.hcp[0] <= h <= self.hcp[1]:
            return False
        l = lens(cards)
        for s, (lo, hi) in self.lens.items():
            if not lo <= l[s] <= hi:
                return False
        if self.lmax is not None and max(l) > self.lmax:
            return False
        if self.lmin is not None and max(l) < self.lmin:
            return False
        b = is_balanced(l)
        if self.bal is not None and b != bool(self.bal):
            return False
        if b and any(lo <= h <= hi for lo, hi in self.nb):
            return False
        if self.expr and not self._eval(l, h):
            return False
        return True

    def describe(self):
        bits = []
        if self.hcp:
            bits.append(f"{self.hcp[0]}-{self.hcp[1]} HCP" if self.hcp[1] < 40 else f"{self.hcp[0]}+ HCP")
        for s, (lo, hi) in self.lens.items():
            name = list(SUIT_WORDS)[s]
            bits.append(f"{lo}+ {name}" if hi >= 13 else (f"{lo}-{hi} {name}" if lo != hi else f"exactly {lo} {name}"))
        if self.lmax is not None:
            bits.append(f"no suit longer than {self.lmax}")
        if self.lmin is not None:
            bits.append(f"a {self.lmin}+ card suit")
        if self.bal is True:
            bits.append("balanced")
        if self.bal is False:
            bits.append("not balanced")
        for lo, hi in self.nb:
            bits.append(f"not balanced with {lo}-{hi}")
        if self.expr:
            bits.append(f"rule: {self.expr}")
        return ", ".join(bits) or "anything"


class Scenario:
    def __init__(self, path):
        self.path = path
        try:
            with open(path, "rb") as f:
                d = tomllib.load(f)
        except FileNotFoundError:
            fail(f"Can't find the scenario file {path}")
        except tomllib.TOMLDecodeError as e:
            fail(f"The scenario file has a typing mistake: {e}\n"
                 "Check quotes \" \", square brackets [ ] and commas on that line.")
        self.title = d.get("title", os.path.splitext(os.path.basename(path))[0])
        self.notes = d.get("notes", "")
        t = d.get("table", {})
        self.dealer = SEATS.index(seat_of(t.get("dealer", "N"), "[table] dealer"))
        self.vul = str(t.get("vulnerability", "None"))
        vfix = {"NONE": "None", "LOVE": "None", "NIL": "None", "NS": "NS", "EW": "EW", "BOTH": "Both", "ALL": "Both"}
        if self.vul.upper().replace("-", "").replace("/", "") not in vfix:
            fail("[table] vulnerability must be None, NS, EW or Both.")
        self.vul = vfix[self.vul.upper().replace("-", "").replace("/", "")]
        self.me = SEATS.index(seat_of(t.get("my_seat", "S"), "[table] my_seat"))
        self.partner = (self.me + 2) % 4
        self.my_side_ns = self.me in (0, 2)

        a = d.get("auction", {})
        self.before = [norm_call(c) for c in a.get("before", [])]
        self.compare = [norm_call(c) for c in a.get("compare", [])]
        if len(self.compare) < 2:
            fail("[auction] compare needs at least two calls, e.g. compare = [\"1S\", \"2S\"]")
        if len(set(self.compare)) != len(self.compare):
            fail("[auction] compare lists the same call twice.")
        self.ben_too = bool(a.get("ben_chooses_too", True))
        turn = (self.dealer + len(self.before)) % 4
        if turn != self.me:
            fail(f"After the calls in [auction] before ({', '.join(self.before) or 'none'}), it is "
                 f"{SEAT_NAMES[SEATS[turn]]}'s turn, not yours ({SEAT_NAMES[SEATS[self.me]]}). "
                 "Check the dealer, my_seat and the number of calls in 'before' (start with the dealer's call).")
        if bidding_over(self.before):
            fail("The auction in [auction] before is already finished.")
        for c in self.compare:
            if not legal(self.before, c):
                fail(f"{c} is not a legal call after {' '.join(self.before) or 'the start'}.")

        mh = d.get("my_hand", {})
        self.my_cards = mh.get("cards")
        if self.my_cards:
            parse_hand(self.my_cards, random.Random(0))     # check it now
        hands = d.get("hands", {})
        self.rules = {}
        for k, v in hands.items():
            s = seat_of(k, "[hands.?]")
            self.rules[SEATS.index(s)] = Rule(s, v)
        if self.my_cards and self.me in self.rules:
            fail(f"You gave both a fixed hand ([my_hand] cards) and a description ([hands.{SEATS[self.me]}]) "
                 "for your own seat. Use one or the other.")
        if not self.my_cards and self.me not in self.rules:
            fail(f"Give your hand: either [my_hand] cards = \"AJTxxx.xx.AQ.xxx\" or a description "
                 f"under [hands.{SEATS[self.me]}].")

        r = d.get("run", {})
        self.deals = int(r.get("deals", 1000))
        self.seed = int(r.get("seed", 1))
        self.mode = r.get("mode", "nn")
        if self.mode not in ("nn", "full"):
            fail("[run] mode must be \"nn\" (fast) or \"full\" (slow, stronger).")
        self.samples = int(r.get("samples", 100))
        self.threads = int(r.get("threads", 1))
        self.bba = bool(r.get("bba", False))

    # names for each seat from your point of view
    def role(self, seat):
        rel = (seat - self.me) % 4
        return ["you", "LHO", "partner", "RHO"][rel]

    def label(self, seat):
        return f"{SEAT_NAMES[SEATS[seat]]} ({self.role(seat)})"


# ====================================================================== auction helpers
def bid_rank(c):
    return (int(c[0]) - 1) * 5 + "CDHSN".index(c[1])


def legal(auction, call):
    """Simple legality check (enough for scenario files)."""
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
    if au[:4] == ["PASS"] * 4:
        return True
    return len(au) >= 4 and au[-3:] == ["PASS"] * 3 and any(c != "PASS" for c in au)


# ====================================================================== hands and dealing
def hand_str(cards):
    return ".".join("".join(r for (ss, r) in sorted([c for c in cards if c[0] == s], key=lambda x: RANKS.index(x[1])))
                    for s in range(4))


def hcp(cards):
    return sum(HCPV.get(r, 0) for _, r in cards)


def lens(cards):
    return [sum(1 for c in cards if c[0] == s) for s in range(4)]       # S H D C


def is_balanced(l):
    return min(l) >= 2 and sum(1 for x in l if x == 2) <= 1


def parse_hand(spec, rng):
    """'AJTxxx.xx.AQ.xxx' -> 13 (suit, rank) cards; each x becomes a different random small card (2-7)."""
    suits = str(spec).strip().upper().replace("10", "T").split(".")
    if len(suits) != 4:
        fail(f"My hand {spec!r} must look like AJTxxx.xx.AQ.xxx (spades.hearts.diamonds.clubs, use - or nothing for a void).")
    cards = []
    for s, txt in enumerate(suits):
        pool = list("765432")
        rng.shuffle(pool)
        for ch in txt.replace("-", ""):
            if ch == "X":
                if not pool:
                    fail(f"Too many x's in one suit of {spec!r} (max 6).")
                cards.append((s, pool.pop()))
            elif ch in RANKS:
                cards.append((s, ch))
            else:
                fail(f"Unknown card {ch!r} in my hand {spec!r}")
    if len(cards) != 13 or len(set(cards)) != 13:
        fail(f"My hand {spec!r} has {len(cards)} cards - it needs exactly 13, no repeats "
             "(watch out for x's clashing with named small cards in the same suit).")
    return cards


MAX_TRIES = 2_000_000


def deal_one(rng, sc):
    """Random deal that fits the scenario. Returns hands indexed N E S W, and the number of tries."""
    deck = [(s, r) for s in range(4) for r in RANKS]
    tries = 0
    while True:
        tries += 1
        if tries > MAX_TRIES:
            fail("Couldn't find a deal that fits all the conditions after 2 million attempts. "
                 "The [hands] conditions are probably impossible together, or extremely rare - loosen them.")
        hands = [None] * 4
        if sc.my_cards:
            mine = parse_hand(sc.my_cards, rng)
            hands[sc.me] = mine
            rest = [c for c in deck if c not in set(mine)]
        else:
            rest = deck[:]
        rng.shuffle(rest)
        i = 0
        for seat in range(4):
            if hands[seat] is None:
                hands[seat] = rest[i:i + 13]
                i += 13
        if all(rule.ok(hands[seat]) for seat, rule in sc.rules.items()):
            return hands, tries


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


def tricks_for(table, strain, seat):
    from endplay.types import Denom, Player
    d = {"C": Denom.clubs, "D": Denom.diamonds, "H": Denom.hearts, "S": Denom.spades, "N": Denom.nt}[strain]
    p = [Player.north, Player.east, Player.south, Player.west][seat]
    return table[d, p]


def outcome(auction, sc, table):
    """-> (NS score, text, declaring side 'NS'/'EW'/None, made a game?)."""
    fc = final_contract(auction)
    if fc is None:
        return 0, "Passed out", None, False
    level, strain, dbl, decl_i = fc
    decl = (sc.dealer + decl_i) % 4
    tricks = tricks_for(table, strain, decl)
    ns_decl = decl in (0, 2)
    vul = VULS[sc.vul][0] if ns_decl else VULS[sc.vul][1]
    s = contract_score(level, strain, dbl, vul, tricks)
    game = (level >= 3 and strain == "N") or (level >= 4 and strain in "HS") or (level >= 5 and strain in "CD")
    st = "NT" if strain == "N" else strain
    return (s if ns_decl else -s), f"{level}{st}{dbl} by {SEATS[decl]} ({tricks} tricks)", \
        ("NS" if ns_decl else "EW"), game and tricks >= level + 6


def can_make_game(table, ns):
    seats = (0, 2) if ns else (1, 3)
    t = lambda s: max(tricks_for(table, s, x) for x in seats)
    return t("N") >= 9 or t("H") >= 10 or t("S") >= 10 or t("C") >= 11 or t("D") >= 11


# ====================================================================== Ben
def find_ben_folder(cli):
    cands = []
    if cli:
        cands.append(cli)
    sp = os.path.join(HERE, "settings.toml")
    if os.path.exists(sp):
        with open(sp, "rb") as f:
            try:
                s = tomllib.load(f)
            except tomllib.TOMLDecodeError as e:
                fail(f"settings.toml has a typing mistake: {e}")
        if s.get("ben_folder"):
            cands.append(s["ben_folder"])
    cands += [os.path.join(HERE, "ben"), os.path.join(os.path.dirname(HERE), "ben"), r"D:\ben", r"C:\ben"]
    for c in cands:
        if os.path.isdir(os.path.join(c, "src")):
            return c
    fail("Can't find Ben. Open settings.toml and set ben_folder to the folder where you put Ben "
         "(the one containing 'src' and 'models'), e.g.  ben_folder = 'C:\\ben'")


class Ben:
    def __init__(self, folder, sc):
        src = os.path.join(folder, "src")
        os.chdir(src)
        sys.path.insert(0, src)
        try:
            import conf, util
            from sample import Sample
            from bidding import bidding
            from nn.models_tf2 import Models
            from ddsolver.ddsolver import DDSolver
            import botbidder
        except ImportError as e:
            fail(f"Ben is there but couldn't start ({e}). Install its requirements: open a command prompt in "
                 f"{folder} and run   py -3.12 -m pip install -r requirements.txt")
        self.bidding = bidding
        c = conf.load(os.path.join("config", "onnx.conf"))
        if not sc.bba:
            for k in ("use_bba", "consult_bba", "use_bba_rollout", "use_bba_to_count_aces"):
                c["models"][k] = "False"
        if sc.mode == "nn":
            c["bidding"]["search_threshold"] = "-1"
            c["bidding"]["check_final_contract"] = "False"
            c["bidding"]["eval_opening_bid"] = "False"
        else:
            c["sampling"]["sample_hands_auction"] = str(sc.samples)
        c["dds"]["dds_max_threads"] = str(sc.threads)
        self.models = Models.from_conf(c, util.ben_home(os.getcwd()))
        self.sampler = Sample.from_conf(c, False)
        self.dds = DDSolver(max_threads=sc.threads)
        self.botbidder = botbidder

    def bid_auction(self, hands, sc, forced):
        hs = [hand_str(h) for h in hands]
        vul = list(VULS[sc.vul])
        bots = [self.botbidder.BotBid(vul, hs[i], self.models, self.sampler, i, sc.dealer, self.dds, False, False)
                for i in range(4)]
        auction = ["PAD_START"] * sc.dealer
        player, n = sc.dealer, 0
        while not self.bidding.auction_over(auction) and n <= 60:
            if n < len(forced):
                bid = forced[n]
            else:
                bid = bots[player].bid(auction).bid
            auction.append(bid)
            player = (player + 1) % 4
            n += 1
        return auction[sc.dealer:]


# ====================================================================== statistics
def mean(x):
    x = list(x)
    return sum(x) / len(x) if x else 0.0


def ci(x, reps=2000):
    """95% bootstrap interval for the mean."""
    if not x:
        return 0.0, 0.0
    r = random.Random(1)
    n = len(x)
    ms = sorted(sum(x[r.randrange(n)] for _ in range(n)) / n for _ in range(reps))
    return ms[int(0.025 * reps)], ms[int(0.975 * reps) - 1]


def pct(x):
    return f"{100*mean(x):.0f}%"


def swing(r, a, b):
    return imp(r[f"my_{b}"] - r[f"my_{a}"])


def line_stats(rows, a, b):
    sw = [swing(r, a, b) for r in rows]
    pts = [r[f"my_{b}"] - r[f"my_{a}"] for r in rows]
    lo, hi = ci(sw)
    return dict(n=len(rows), imp=mean(sw), lo=lo, hi=hi, pts=mean(pts),
                better=mean([x > 0 for x in sw]), worse=mean([x < 0 for x in sw]))


def verdict(st, a, b):
    d, lo, hi = st["imp"], st["lo"], st["hi"]
    if lo > 0:
        return f"{b} IS BETTER than {a}: it gains {d:+.2f} IMPs per board (95% interval {lo:+.2f} to {hi:+.2f})."
    if hi < 0:
        return f"{a} IS BETTER than {b}: {b} loses {abs(d):.2f} IMPs per board (95% interval {lo:+.2f} to {hi:+.2f})."
    lean = b if d > 0 else a
    return (f"NO CLEAR DIFFERENCE between {a} and {b}: {b} is worth {d:+.2f} IMPs per board "
            f"(95% interval {lo:+.2f} to {hi:+.2f}, which includes zero). Marginal lean: {lean}.")


# ====================================================================== report
def build_report(rows, sc, ben_free, started):
    L = []
    w = L.append
    A = sc.compare[0]
    before = " - ".join("Pass" if c == "PASS" else c for c in sc.before)
    before = f"after {before}" if before else "with the first call of the auction"
    w("=" * 78)
    w(f"BRIDGE LAB REPORT - {sc.title}")
    w("=" * 78)
    w("")
    w("HEADLINE")
    w("--------")
    hand_txt = sc.my_cards or sc.rules[sc.me].describe()
    w(f"Your hand {hand_txt}, {sc.vul} vulnerable, {before}:")
    for B in sc.compare[1:]:
        st = line_stats(rows, A, B)
        w("  * " + verdict(st, A, B))
        w(f"    {B} came out better on {100*st['better']:.0f}% of boards, worse on {100*st['worse']:.0f}% "
          f"({100*(1-st['better']-st['worse']):.0f}% identical). Average {st['pts']:+.0f} points per board.")
    w("")
    w("SET-UP")
    w("------")
    w(f"Scenario file: {os.path.basename(sc.path)}.  Run: {started}.  Deals: {len(rows)}.  "
      f"Ben mode: {sc.mode}.  Seed: {sc.seed}.")
    w(f"Dealer {SEAT_NAMES[SEATS[sc.dealer]]}. You are {SEAT_NAMES[SEATS[sc.me]]}.")
    if sc.notes:
        for line in str(sc.notes).strip().splitlines():
            w("  " + line)
    w("What each player was allowed to hold:")
    for seat in range(4):
        if seat == sc.me and sc.my_cards:
            w(f"  {sc.label(seat):<20} {sc.my_cards}  (x = random small card, 2-7)")
        else:
            w(f"  {sc.label(seat):<20} {sc.rules[seat].describe() if seat in sc.rules else 'anything'}")
    w("Ben bids the rest of every auction (partner and both opponents) once for each of your calls"
      + (", and once letting Ben choose." if sc.ben_too else "."))
    w("Positive numbers = better for YOU and partner.")
    w("")
    w("AVERAGE SCORE FOR YOUR SIDE")
    w("---------------------------")
    for c in sc.compare:
        w(f"  after {c:<5}: {mean(r[f'my_{c}'] for r in rows):+.0f}")
    if sc.ben_too:
        w(f"  Ben's choice: {mean(r['my_FREE'] for r in rows):+.0f}")
    w(f"  (par for these deals averages {mean(r['par_me'] for r in rows):+.0f})")
    w("")

    cats = [("Only we can make a game", lambda r: r["we_game"] and not r["they_game"]),
            ("Only they can make a game", lambda r: r["they_game"] and not r["we_game"]),
            ("Both sides can make a game", lambda r: r["we_game"] and r["they_game"]),
            ("Neither side has a game", lambda r: not r["we_game"] and not r["they_game"])]
    for B in sc.compare[1:]:
        st = line_stats(rows, A, B)
        w("=" * 78)
        w(f"{B} COMPARED WITH {A}")
        w("=" * 78)
        w(f"  IMPs per board  : {st['imp']:+.2f}   95% interval [{st['lo']:+.2f}, {st['hi']:+.2f}]")
        lo_p, hi_p = ci([r[f'my_{B}'] - r[f'my_{A}'] for r in rows])
        w(f"  Points per board: {st['pts']:+.0f}   95% interval [{lo_p:+.0f}, {hi_p:+.0f}]")
        w("  (IMPs are taken on the points gap between the two auctions of the same deal, as in a team")
        w(f"   match where the other table chose the other call.)")
        w("")
        w("  WHERE THE DIFFERENCE COMES FROM (pieces add up to the total)")
        w(f"  {'Who can make a game (double dummy)':<36}{'share':>7}{'IMPs/bd':>10}{'contribution':>14}")
        tot = 0.0
        for name, f in cats:
            sub = [r for r in rows if f(r)]
            if not sub:
                continue
            m = mean(swing(r, A, B) for r in sub)
            share = len(sub) / len(rows)
            tot += share * m
            w(f"  {name:<36}{100*share:>6.0f}%{m:>10.2f}{share*m:>14.2f}")
        w(f"  {'TOTAL':<36}{'':>7}{'':>10}{tot:>14.2f}")
        w("")
        w("  GAMES BID AND MADE")
        tg = [r for r in rows if r["they_game"]]
        if tg:
            w(f"  When THEY can make a game ({len(tg)} deals): they bid and make it  "
              f"after {A} {pct([r[f'theygame_{A}'] for r in tg])}   after {B} {pct([r[f'theygame_{B}'] for r in tg])}")
        wg = [r for r in rows if r["we_game"]]
        if wg:
            w(f"  When WE can make a game ({len(wg)} deals):")
            for c in (A, B):
                got = mean(r[f"wegame_{c}"] for r in wg)
                they = mean(r[f"side_{c}"] == "THEY" for r in wg)
                w(f"      after {c:<4}: we bid and make game {100*got:.0f}%   they play the hand {100*they:.0f}%   "
                  f"we stop low or go down {100*(1-got-they):.0f}%")
        k = len(sc.before) + 2           # partner's first call after yours
        for c in (A, B):
            au = [r[f"auction_{c}"].split() for r in rows]
            p = [x[k] == "PASS" for x in au if len(x) > k]
            if p:
                w(f"  Partner passes straight away after {c}: {100*mean(p):.0f}% of auctions")
        w("")
        w("  BY WHAT PARTNER HOLDS")
        w(f"  {'Partner':<26}{'deals':>6}{'IMPs/bd':>10}{'95% interval':>20}")
        groups = [("0-5 HCP", lambda r: r["p_hcp"] <= 5), ("6-8 HCP", lambda r: 6 <= r["p_hcp"] <= 8),
                  ("9-11 HCP", lambda r: 9 <= r["p_hcp"] <= 11), ("12+ HCP", lambda r: r["p_hcp"] >= 12)]
        fit_suit = B[1] if B[1] in SUITS else (A[1] if A[1] in SUITS else None)
        if fit_suit:
            si = SUITS.index(fit_suit)
            nm = list(SUIT_WORDS)[si]
            groups += [(f"3+ {nm} (a fit)", lambda r, si=si: r["p_lens"][si] >= 3),
                       (f"0-2 {nm}", lambda r, si=si: r["p_lens"][si] <= 2)]
        for name, f in groups:
            sub = [r for r in rows if f(r)]
            if len(sub) >= 5:
                s2 = line_stats(sub, A, B)
                w(f"  {name:<26}{s2['n']:>6}{s2['imp']:>10.2f}{'[%+.2f, %+.2f]' % (s2['lo'], s2['hi']):>20}")
        w("")
    if sc.ben_too:
        w("BEN'S OWN CHOICE")
        w("----------------")
        c = Counter(ben_free)
        w("  Left to choose, Ben bids: " + ", ".join(f"{k} {100*v/len(ben_free):.0f}%" for k, v in c.most_common()))
        w("")
    w("HOW FAR TO TRUST THIS")
    w("---------------------")
    w("  * Partner and the opponents bid the way Ben's neural net learned to bid, not the way your partnership")
    w("    or real opponents would. Different agreements would change the answer.")
    w("  * Double dummy scoring assumes perfect play and defence, which flatters declarers.")
    w("  * A 95% interval that includes zero means the simulation can't tell the calls apart - run more deals.")
    w("  * Small changes to the hand (one small card) can change the answer - run your exact hand.")
    return "\n".join(L)


def pretty_hand(cards):
    return " ".join(f"{SUITSYM[s]}" + ("".join(r for (ss, r) in sorted([c for c in cards if c[0] == s],
                                                                         key=lambda x: RANKS.index(x[1]))) or "-")
                    for s in range(4))


def pretty_auction(au, sc):
    return " | ".join(f"{SEATS[(sc.dealer + i) % 4]} {'P' if b == 'PASS' else b}" for i, b in enumerate(au))


def deal_type(r):
    if r["we_game"] and r["they_game"]:
        return "Both sides have a game"
    if r["we_game"]:
        return "Only we have a game"
    if r["they_game"]:
        return "Only they have a game"
    return "Neither side has a game"


def write_csv(rows, sc, path):
    A = sc.compare[0]
    cols = ["Deal", "Deal type"] + [sc.label(s) for s in range(4)] + [f"{SEATS[s]} HCP" for s in range(4)]
    for c in sc.compare:
        cols += [f"Auction after {c}", f"Contract after {c}", f"Our score after {c}"]
    for B in sc.compare[1:]:
        cols += [f"{B} minus {A} (points)", f"{B} minus {A} (IMPs)"]
    cols += ["Our par score"]
    if sc.ben_too:
        cols += ["Ben's own call", "Auction when Ben chooses", "Contract when Ben chooses", "Our score when Ben chooses"]
    with open(path, "w", newline="", encoding="utf-8-sig") as f:       # BOM so Excel shows suit symbols
        wr = csv.writer(f)
        wr.writerow(cols)
        for i, r in enumerate(rows, 1):
            row = [i, deal_type(r)] + [pretty_hand(h) for h in r["hands"]] + [hcp(h) for h in r["hands"]]
            for c in sc.compare:
                row += [pretty_auction(r[f"auction_{c}"].split(), sc), r[f"result_{c}"], f"{r[f'my_{c}']:+d}"]
            for B in sc.compare[1:]:
                d = r[f"my_{B}"] - r[f"my_{A}"]
                row += [f"{d:+d}", f"{imp(d):+d}"]
            row += [f"{r['par_me']:+d}"]
            if sc.ben_too:
                au = r["auction_FREE"].split()
                k = len(sc.before)
                row += [au[k] if len(au) > k else "?", pretty_auction(au, sc), r["result_FREE"], f"{r['my_FREE']:+d}"]
            wr.writerow(row)


# ====================================================================== main
def check_only(sc, n=5):
    rng = random.Random(sc.seed)
    print(f"\nScenario OK: {sc.title}")
    print(f"Dealer {SEAT_NAMES[SEATS[sc.dealer]]}, {sc.vul} vulnerable, you are {SEAT_NAMES[SEATS[sc.me]]}.")
    print(f"Auction so far: {' '.join(sc.before) or '(none)'}   comparing: {' vs '.join(sc.compare)}")
    total = 0
    for k in range(n):
        hands, tries = deal_one(rng, sc)
        total += tries
        print(f"\nExample deal {k+1}:")
        for s in range(4):
            print(f"  {sc.label(s):<20} {pretty_hand(hands[s])}   ({hcp(hands[s])} HCP)")
    print(f"\nOn average {total/n:,.0f} random deals were tried to find one that fits the conditions.")
    print("If these look right, run it for real without --check.\n")


def main():
    ap = argparse.ArgumentParser(description="Bridge Lab: compare bidding choices with Ben + double dummy")
    ap.add_argument("scenario", help=r"scenario file, e.g. scenarios\overcall_1S_vs_2S.toml")
    ap.add_argument("--check", action="store_true", help="just check the scenario and show example deals (no Ben)")
    ap.add_argument("--deals", type=int, help="override the number of deals (handy for a quick test)")
    ap.add_argument("--ben", help="Ben folder (otherwise taken from settings.toml)")
    a = ap.parse_args()

    path = a.scenario if os.path.isabs(a.scenario) else os.path.join(os.getcwd(), a.scenario)
    if not os.path.exists(path) and os.path.exists(os.path.join(HERE, a.scenario)):
        path = os.path.join(HERE, a.scenario)
    sc = Scenario(path)
    if a.deals:
        sc.deals = a.deals
    if a.check:
        check_only(sc)
        return

    started = time.strftime("%Y-%m-%d %H:%M")
    outdir = os.path.join(HERE, "results")
    os.makedirs(outdir, exist_ok=True)
    stem = os.path.splitext(os.path.basename(path))[0]
    base = os.path.join(outdir, f"{stem}_{time.strftime('%Y%m%d_%H%M%S')}")

    folder = find_ben_folder(a.ben)
    print(f"Loading Ben from {folder} ...", flush=True)
    ben = Ben(folder, sc)
    from endplay.types import Deal, Vul, Player
    from endplay.dds import calc_dd_table, par
    vul_enum = {"None": Vul.none, "NS": Vul.ns, "EW": Vul.ew, "Both": Vul.both}[sc.vul]

    rng = random.Random(sc.seed)
    lines = {c: sc.before + [c] for c in sc.compare}
    if sc.ben_too:
        lines["FREE"] = list(sc.before)
    sign = 1 if sc.my_side_ns else -1
    rows, ben_free, t0 = [], [], time.time()
    print(f"Running {sc.deals} deals: {sc.title}", flush=True)
    for k in range(sc.deals):
        hands, _ = deal_one(rng, sc)
        table = calc_dd_table(Deal("N:" + " ".join(hand_str(h) for h in hands)))
        ns_par = par(table, vul_enum, Player.north).score
        we_ns = can_make_game(table, True)
        ew = can_make_game(table, False)
        row = dict(hands=hands, par_me=sign * ns_par,
                   we_game=we_ns if sc.my_side_ns else ew, they_game=ew if sc.my_side_ns else we_ns,
                   p_hcp=hcp(hands[sc.partner]), p_lens=lens(hands[sc.partner]))
        for name, forced in lines.items():
            au = ben.bid_auction(hands, sc, forced)
            s, txt, side, made = outcome(au, sc, table)
            mine = side == ("NS" if sc.my_side_ns else "EW")
            row[f"auction_{name}"] = " ".join(au)
            row[f"my_{name}"] = sign * s
            row[f"result_{name}"] = f"{txt}  =  us {sign*s:+d}"
            row[f"side_{name}"] = None if side is None else ("WE" if mine else "THEY")
            row[f"wegame_{name}"] = bool(made and mine)
            row[f"theygame_{name}"] = bool(made and side is not None and not mine)
            if name == "FREE":
                ben_free.append(au[len(sc.before)] if len(au) > len(sc.before) else "?")
        rows.append(row)
        if (k + 1) % 25 == 0 or k + 1 == sc.deals:
            print(f"  {k+1}/{sc.deals} deals done ({time.time()-t0:.0f}s)", flush=True)

    csv_path, txt_path = base + "_deals.csv", base + "_report.txt"
    write_csv(rows, sc, csv_path)
    report = build_report(rows, sc, ben_free, started)
    with open(txt_path, "w", encoding="utf-8") as f:
        f.write(report + "\n")
    print("\n" + report)
    print(f"\nFiles written:\n  {txt_path}\n  {csv_path}")


if __name__ == "__main__":
    main()
