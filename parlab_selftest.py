#!/usr/bin/env python3
"""
The ParLab - self-test. Checks that everything The ParLab needs is installed and working.
It changes nothing: it doesn't touch your saved experiments or results.

Run it from Command Prompt:
    cd /d D:\\ParLab
    py -3.12 parlab_selftest.py

If Ben isn't found automatically, give his folder:
    py -3.12 parlab_selftest.py D:\\ben
"""
import os, sys, json, time, random, platform, socket, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
try:
    sys.stdout.reconfigure(errors="replace")
except Exception:
    pass

RESULTS = []


def check(name, fn):
    print(f"  checking: {name} ...", flush=True)
    t = time.time()
    try:
        msg = fn() or ""
        RESULTS.append((name, "PASS", msg))
        print(f"  PASS  {name}: {msg}  ({time.time() - t:.1f}s)")
        return True
    except Warn as w:
        RESULTS.append((name, "WARN", str(w)))
        print(f"  WARN  {name}: {w}")
        return True
    except Exception as e:
        RESULTS.append((name, "FAIL", str(e)))
        print(f"  FAIL  {name}: {e}")
        if os.environ.get("PARLAB_DEBUG"):
            traceback.print_exc()
        return False


class Warn(Exception):
    pass


def t_python():
    v = platform.python_version()
    if not v.startswith("3.12"):
        raise Warn(f"Python {v}: The ParLab is tested on 3.12. It may still work.")
    return f"Python {v}"


def t_files():
    need = ["parlab_app.py", "parlab_engine.py", "parlab_excel.py", "requirements.txt", "web/index.html",
            "web/app.js", "web/style.css", "web/fonts.css", "examples"]
    missing = [n for n in need if not os.path.exists(os.path.join(HERE, n))]
    if missing:
        raise RuntimeError("missing: " + ", ".join(missing) + " - unzip the full ParLab folder again")
    fonts = [f for f in os.listdir(os.path.join(HERE, "web", "fonts")) if f.endswith(".woff2")]
    if len(fonts) < 10:
        raise RuntimeError("the bundled fonts are missing from web/fonts")
    return "all program files present, fonts bundled"


def t_versions():
    import importlib.metadata as md
    want = {}
    for line in open(os.path.join(HERE, "requirements.txt"), encoding="utf-8"):
        line = line.strip()
        if line and not line.startswith("#") and "==" in line:
            k, v = line.split("==")
            want[k.strip()] = v.strip()
    got, problems = [], []
    for k, v in want.items():
        try:
            have = md.version(k)
        except md.PackageNotFoundError:
            raise RuntimeError(f"{k} isn't installed - run:  py -3.12 -m pip install -r requirements.txt")
        got.append(f"{k} {have}")
        if have != v:
            problems.append(f"{k} is {have}, tested with {v}")
    if problems:
        raise Warn("; ".join(problems) + " - to match exactly:  py -3.12 -m pip install -r requirements.txt")
    return ", ".join(got)


def t_dd():
    import parlab_engine as E
    rng = random.Random(1)
    deck = [(s, r) for s in range(4) for r in E.RANKS]
    rng.shuffle(deck)
    hands = [deck[i * 13:(i + 1) * 13] for i in range(4)]
    tricks, tobj = E.dd_table(hands)
    if any(not 0 <= x <= 13 for row in tricks for x in row):
        raise RuntimeError("the double dummy solver gave impossible answers")
    E.par_score_ns(tobj, "none", 0)
    return "double dummy solver works"


EXP = None


def t_ben():
    import parlab_engine as E
    s = {}
    try:
        s = json.load(open(os.path.join(HERE, "data", "settings.json"), encoding="utf-8"))
    except Exception:
        pass
    arg = sys.argv[1] if len(sys.argv) > 1 else s.get("ben_folder")
    folder = E.find_ben_folder(arg, HERE)
    if not folder:
        raise RuntimeError("Ben not found. Run again with his folder, e.g.:  py -3.12 parlab_selftest.py D:\\ben")
    t = time.time()
    ben = E.Ben(folder)
    hands = [[(s_, r) for s_ in range(4) for r in E.RANKS][i::4] for i in range(4)]
    au = ben.bid_auction(hands, "none", 0, [])
    if not au:
        raise RuntimeError("Ben didn't bid")
    E._W["ben"] = ben
    global BEN_KEY
    BEN_KEY = ben.key
    return f"Ben loaded from {folder} in {time.time() - t:.0f}s and bid an auction"


BEN_KEY = None
DUEL = None


def t_duel():
    import parlab_engine as E
    global DUEL
    if BEN_KEY is None:
        raise RuntimeError("skipped because Ben didn't load")
    exp = json.load(open(os.path.join(HERE, "examples", "example-open-3c-in-3rd-seat.json"), encoding="utf-8"))
    exp["run"]["deals"] = 10
    E.worker_init(None, HERE)
    r = E.run_block((exp, 0, 0, 10, BEN_KEY))
    if not r or len(r["deals"]) != 10:
        raise RuntimeError("the call duel didn't produce 10 deals")
    DUEL = {"kind": "duel", "experiment": exp, "exp_name": exp["name"], "name": "self-test",
            "started": time.time(), "runs": [r]}
    return "10-deal call duel ran (Ben bidding + double dummy scoring)"


def t_ddexp():
    import parlab_engine as E
    exp = json.load(open(os.path.join(HERE, "examples", "example-1nt-and-five-spades.json"), encoding="utf-8"))
    exp["run"]["deals"] = 10
    E.worker_init(None, HERE)
    r = E.run_block((exp, 0, 0, 10, None))
    if not r or len(r["deals"]) != 10:
        raise RuntimeError("'How good are these hands?' didn't produce 10 deals")
    return "10-deal 'How good are these hands?' ran"


def t_excel():
    import parlab_excel
    if DUEL is None:
        raise RuntimeError("skipped because the call duel didn't run")
    data = parlab_excel.build(DUEL)
    if len(data) < 5000:
        raise RuntimeError("the Excel report came out empty")
    return f"Excel report built ({len(data) // 1024} KB)"


def t_port():
    with socket.socket() as so:
        if so.connect_ex(("127.0.0.1", 8765)) == 0:
            return "The ParLab is already running at http://localhost:8765"
    return "port 8765 is free, so the app can start"


def main():
    print("=" * 64)
    print("  The ParLab self-test")
    print("=" * 64)
    check("Python version", t_python)
    check("Program files", t_files)
    check("Add-on versions", t_versions)
    check("Double dummy solver", t_dd)
    check("Ben, the bidding robot", t_ben)
    check("A call duel, start to finish", t_duel)
    check("'How good are these hands?'", t_ddexp)
    check("Excel report", t_excel)
    check("Web app port", t_port)
    fails = [r for r in RESULTS if r[1] == "FAIL"]
    warns = [r for r in RESULTS if r[1] == "WARN"]
    print("=" * 64)
    if fails:
        print(f"  {len(fails)} problem(s). Fix the FAIL lines above (each says how), then run me again.")
    elif warns:
        print("  Everything works, with a note or two above (WARN).")
    else:
        print("  ALL GOOD. Start The ParLab with:  py -3.12 parlab_app.py")
    print("=" * 64)
    return 1 if fails else 0


if __name__ == "__main__":
    code = main()
    if os.name == "nt" and sys.stdin and sys.stdin.isatty():
        input("Press Enter to close...")
    sys.exit(code)
