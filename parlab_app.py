#!/usr/bin/env python3
"""
The ParLab - web app.

Start it (Windows command prompt, in the ParLab folder):
    py -3.12 parlab_app.py

Your browser opens at http://localhost:8765. Everything runs on your own computer: experiments and
results are saved in the "data" folder next to this file. Close the command prompt window to stop it.
"""
import os, sys, json, time, threading, queue, random, re, traceback, webbrowser, uuid, platform
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

VERSION = "2.3.1 (web)"
# Where feedback emails go by default (people can still change it under Settings). Fill in once the domain exists.
DEFAULT_FEEDBACK_EMAIL = "feedback.theparlab@gmail.com"
HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
DATA = os.path.join(HERE, "data")
EXP_DIR = os.path.join(DATA, "experiments")
RUN_DIR = os.path.join(DATA, "runs")
FB_DIR = os.path.join(DATA, "feedback")
SETTINGS = os.path.join(DATA, "settings.json")
FOLDERS = os.path.join(DATA, "folders.json")
EXAMPLES = os.path.join(HERE, "examples")
for d in (DATA, EXP_DIR, RUN_DIR, FB_DIR):
    os.makedirs(d, exist_ok=True)

try:
    sys.stdout.reconfigure(errors="replace")
except Exception:
    pass
sys.path.insert(0, HERE)
import parlab_engine as E

try:
    import endplay  # noqa
    ENDPLAY_OK, ENDPLAY_ERR = True, ""
except Exception as e:     # the app still opens, and tells the user what to install
    ENDPLAY_OK, ENDPLAY_ERR = False, str(e)


# ====================================================================== storage
def slugify(name):
    s = re.sub(r"[^A-Za-z0-9]+", "-", str(name)).strip("-").lower()[:60]
    return s or "experiment"


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default
    except json.JSONDecodeError:
        return default


def write_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


def safe_id(x):
    if not re.fullmatch(r"[A-Za-z0-9_\-]{1,120}", str(x or "")):
        raise E.ParLabError("Bad id.")
    return x


def load_settings():
    s = read_json(SETTINGS, {}) or {}
    if not s.get("ben_folder"):
        old = os.path.join(HERE, "settings.toml")          # from the command-line version
        if os.path.exists(old):
            try:
                import tomllib
                with open(old, "rb") as f:
                    s["ben_folder"] = tomllib.load(f).get("ben_folder", "")
            except Exception:
                pass
    s.setdefault("ben_folder", "")
    s.setdefault("your_name", "")
    if not s.get("feedback_email"):
        s["feedback_email"] = DEFAULT_FEEDBACK_EMAIL
    s.setdefault("github_repo", "prajjwal-mayur/The-ParLab")
    return s


def list_experiments():
    out = []
    runs = list_runs()
    for fn in os.listdir(EXP_DIR):
        if fn.endswith(".json"):
            e = read_json(os.path.join(EXP_DIR, fn))
            if not e:
                continue
            mine = [r for r in runs if r["exp_id"] == e.get("id")]
            out.append({"id": e.get("id"), "name": e.get("name"), "kind": e.get("kind", "duel"),
                        "example": bool(e.get("example")) or e.get("id") in example_ids(),
                        "notes": e.get("notes", ""), "updated": e.get("updated", 0), "tags": e.get("tags", ""),
                        "runs": len(mine), "last_run": mine[0] if mine else None})
    out.sort(key=lambda x: -(x["updated"] or 0))
    return out


def list_runs(exp_id=None):
    out = []
    for fn in os.listdir(RUN_DIR):
        if not fn.endswith(".meta.json"):
            continue
        m = read_json(os.path.join(RUN_DIR, fn))
        if m and (exp_id is None or m.get("exp_id") == exp_id):
            out.append(m)
    out.sort(key=lambda x: -(x.get("started") or 0))
    return out


OBSOLETE_EXAMPLES = ["example-1s-or-2s-overcall"]


def example_ids():
    try:
        return {fn[:-5] for fn in os.listdir(EXAMPLES) if fn.endswith(".json")}
    except FileNotFoundError:
        return set()


def refresh_summaries():
    """Older runs: rewrite their one-line summary in the current wording."""
    for m in list_runs():
        if m.get("sv") == 2:
            continue
        r = read_json(os.path.join(RUN_DIR, m["id"] + ".json"))
        if r:
            m["summary"] = quick_summary(r)
        m["sv"] = 2
        write_json(os.path.join(RUN_DIR, m["id"] + ".meta.json"), m)


def seed_examples():
    """Copy the example experiments in on first start; tidy away examples that were dropped."""
    first = not os.listdir(EXP_DIR)
    runs = {m["exp_id"] for m in list_runs()}
    for eid in OBSOLETE_EXAMPLES:
        p = os.path.join(EXP_DIR, eid + ".json")
        if os.path.exists(p) and eid not in runs:
            os.remove(p)
    if not first or not os.path.isdir(EXAMPLES):
        return
    for fn in sorted(os.listdir(EXAMPLES)):
        if fn.endswith(".json"):
            e = read_json(os.path.join(EXAMPLES, fn))
            if e:
                e["updated"] = time.time()
                e["example"] = True
                write_json(os.path.join(EXP_DIR, e["id"] + ".json"), e)


def load_folders():
    return (read_json(FOLDERS, {}) or {}).get("folders", [])


def save_folders(fs):
    write_json(FOLDERS, {"folders": fs})


# ====================================================================== the worker (runs one job at a time)
JOBS = {}          # id -> state dict
JOB_Q = queue.Queue()
BEN = {"obj": None, "state": "not loaded", "error": ""}
LOCK = threading.Lock()


def ben_key(run):
    s = load_settings()
    folder = E.find_ben_folder(s.get("ben_folder"), HERE)
    if not folder:
        raise E.ParLabError("I can't find Ben. Click the Ben pill at the top right: it explains how to get him "
                            "and where to tell me his folder. Experiments of the type 'How good are these hands?' "
                            "don't need Ben.")
    return (folder, run.get("mode", "nn"), int(run.get("samples", 100)), int(run.get("threads", 1)),
            bool(run.get("bba", False)))


def cores_setting():
    try:
        n = int(load_settings().get("cores") or 0)
    except (TypeError, ValueError):
        n = 0
    return max(1, min(n or default_cores(), os.cpu_count() or 1))


def default_cores():
    return max(1, min((os.cpu_count() or 2) - 1, 4))


STOP = None
POOL = {"pool": None, "n": 0}


def get_pool(n):
    """Worker processes, kept alive between runs so each loads Ben only once."""
    import multiprocessing as mp
    if POOL["pool"] is not None and POOL["n"] == n:
        return POOL["pool"]
    if POOL["pool"] is not None:
        POOL["pool"].terminate()
    ctx = mp.get_context("spawn")
    POOL["pool"] = ctx.Pool(n, initializer=E.worker_init, initargs=(STOP, HERE))
    POOL["n"] = n
    return POOL["pool"]


def worker():
    while True:
        jid = JOB_Q.get()
        job = JOBS.get(jid)
        if not job or job["status"] == "stopped":
            continue
        exp = job["exp"]
        job["status"] = "running"
        job["started"] = time.time()
        STOP.clear()
        key = None
        result = {"id": jid, "exp_id": exp["id"], "name": job["name"], "exp_name": exp["name"], "kind": exp.get("kind"),
                  "experiment": exp, "started": job["started"], "app_version": VERSION, "runs": []}
        try:
            if not ENDPLAY_OK:
                raise E.ParLabError("The double dummy solver (endplay) isn't installed. In a command prompt run: "
                                    "py -3.12 -m pip install endplay")
            plans = E.validate(exp)
            key = ben_key(exp.get("run", {})) if exp.get("kind") != "dd" else None
            n = int(exp.get("run", {}).get("deals", 200))
            cores = cores_setting()
            job["cores"] = cores
            if key and BEN["state"] != "ready":
                BEN["state"] = "loading"
                job["phase"] = "Waking Ben up (the first run takes 10-60 seconds)..."
            for i, pl in enumerate(plans):
                if job["stop"]:
                    break
                job["phase"] = (job["phase"] if BEN["state"] == "loading" else "") or f"{pl.label} ({i + 1} of {len(plans)})"
                job["current"] = {"index": i, "label": pl.label, "done": 0, "of": n}
                blocks = E.blocks_for(exp, i, key)
                if cores > 1 and len(blocks) > 1:
                    it = get_pool(cores).imap(E.run_block, blocks)
                else:
                    E.worker_init(STOP, HERE)
                    it = (E.run_block(b) for b in blocks)
                parts, t0 = [], time.time()
                for part in it:
                    if part:
                        parts.append(part)
                    if key:
                        BEN["state"], BEN["error"] = "ready", ""
                    job["phase"] = f"{pl.label} ({i + 1} of {len(plans)})"
                    done = sum(len(p["deals"]) for p in parts)
                    merged_deals = [d for p in parts for d in p["deals"]]
                    job["current"] = {"index": i, "label": pl.label, "done": done, "of": n,
                                      "tries": sum(p["tries"] * len(p["deals"]) for p in parts) / max(1, done),
                                      "ben_rejected": sum(p["ben_rejected"] for p in parts),
                                      "elapsed": time.time() - t0,
                                      "live": E.summarise_live(merged_deals, pl.lines) if pl.lines else {}}
                    job["done_total"] = i * n + done
                r = E.merge_blocks(parts)
                if r:
                    r["elapsed"] = round(time.time() - t0, 1)
                    r["cores"] = cores
                    result["runs"].append(r)
            job["status"] = "stopped" if job["stop"] else "done"
        except E.ParLabError as e:
            job["status"], job["error"] = "error", str(e)
            if key and "Ben" in str(e):
                BEN["state"], BEN["error"] = "error", str(e)
        except Exception as e:
            job["status"], job["error"] = "error", f"Something went wrong: {e}"
            job["trace"] = traceback.format_exc()
            print(job["trace"], flush=True)
        if BEN["state"] == "loading":
            BEN["state"] = "not loaded"
        result["finished"] = time.time()
        result["status"] = job["status"]
        result["error"] = job.get("error", "")
        if any(r["deals"] for r in result["runs"]):
            write_json(os.path.join(RUN_DIR, jid + ".json"), result)
            meta = {k: result[k] for k in ("id", "exp_id", "name", "exp_name", "kind", "started", "finished", "status")}
            meta["deals"] = sum(len(r["deals"]) for r in result["runs"])
            meta["runs"] = [r["label"] for r in result["runs"]]
            meta["summary"] = quick_summary(result)
            meta["sv"] = 2
            write_json(os.path.join(RUN_DIR, jid + ".meta.json"), meta)
            job["saved"] = True
        job["finished"] = time.time()


def quick_summary(result):
    """One line for lists: first run, first comparison."""
    try:
        r = result["runs"][0]
        if result.get("kind") == "dd":
            g = sum(1 for d in r["deals"] if d["we"] in ("game", "slam")) / len(r["deals"])
            return f"We can make game on {100 * g:.0f}% of deals"
        a, b = r["lines"][0], r["lines"][1]
        xs = [E.imp(d["lines"][b]["us"] - d["lines"][a]["us"]) for d in r["deals"]]
        m = sum(xs) / len(xs)
        word = "gains" if m >= 0 else "loses"
        return f"{E.call_text(b)} {word} {abs(m):.2f} IMPs/board against {E.call_text(a)} (baseline)"
    except Exception:
        return ""


def job_public(job):
    return {k: job.get(k) for k in ("id", "name", "exp_id", "exp_name", "status", "phase", "current", "done_total",
                                    "total", "error", "queued", "started", "finished", "saved")}


# ====================================================================== HTTP
MIME = {".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json"}


class H(BaseHTTPRequestHandler):
    server_version = "ParLab"

    def log_message(self, fmt, *args):
        pass

    # ---- helpers
    def send_json(self, obj, code=200):
        b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 50_000_000:
            raise E.ParLabError("Request too large.")
        raw = self.rfile.read(n) if n else b"{}"
        return json.loads(raw.decode("utf-8") or "{}")

    def local_only(self):
        host = (self.headers.get("Host") or "").split(":")[0]
        if host not in ("localhost", "127.0.0.1", "[::1]"):
            self.send_json({"error": "The ParLab only answers on localhost."}, 403)
            return False
        return True

    # ---- routing
    def do_GET(self):
        if not self.local_only():
            return
        u = urlparse(self.path)
        p = u.path
        q = parse_qs(u.query)
        try:
            if p.startswith("/api/"):
                return self.api_get(p[5:], q)
            if p in ("/", ""):
                p = "/index.html"
            path = os.path.normpath(os.path.join(WEB, p.lstrip("/")))
            if not path.startswith(WEB) or not os.path.isfile(path):
                path = os.path.join(WEB, "index.html")
            with open(path, "rb") as f:
                b = f.read()
            self.send_response(200)
            self.send_header("Content-Type", MIME.get(os.path.splitext(path)[1], "application/octet-stream"))
            self.send_header("Content-Length", str(len(b)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(b)
        except E.ParLabError as e:
            self.send_json({"error": str(e)}, 400)
        except Exception as e:
            traceback.print_exc()
            self.send_json({"error": f"Server error: {e}"}, 500)

    def do_POST(self):
        if not self.local_only():
            return
        try:
            return self.api_post(urlparse(self.path).path[5:], self.body())
        except E.ParLabError as e:
            self.send_json({"error": str(e)}, 400)
        except Exception as e:
            traceback.print_exc()
            self.send_json({"error": f"Server error: {e}"}, 500)

    def do_DELETE(self):
        if not self.local_only():
            return
        try:
            p = urlparse(self.path).path[5:]
            parts = p.strip("/").split("/")
            if parts[0] == "experiments" and len(parts) == 2:
                os.remove(os.path.join(EXP_DIR, safe_id(parts[1]) + ".json"))
                return self.send_json({"ok": True})
            if parts[0] == "folders" and len(parts) == 2:
                fid = parts[1]
                save_folders([f for f in load_folders() if f["id"] != fid])
                for m in list_runs():
                    if m.get("folder") == fid:
                        m["folder"] = ""
                        write_json(os.path.join(RUN_DIR, m["id"] + ".meta.json"), m)
                return self.send_json({"ok": True})
            if parts[0] == "runs" and len(parts) == 2:
                rid = safe_id(parts[1])
                for ext in (".json", ".meta.json"):
                    try:
                        os.remove(os.path.join(RUN_DIR, rid + ext))
                    except FileNotFoundError:
                        pass
                return self.send_json({"ok": True})
            self.send_json({"error": "Unknown request"}, 404)
        except FileNotFoundError:
            self.send_json({"ok": True})
        except E.ParLabError as e:
            self.send_json({"error": str(e)}, 400)

    def api_get(self, p, q):
        parts = p.strip("/").split("/")
        if parts[0] == "status":
            s = load_settings()
            folder = E.find_ben_folder(s.get("ben_folder"), HERE)
            busy = [job_public(j) for j in JOBS.values() if j["status"] in ("queued", "running")]
            return self.send_json({"version": VERSION, "endplay": ENDPLAY_OK, "endplay_error": ENDPLAY_ERR,
                                   "ben_folder": folder, "ben_state": BEN["state"], "ben_error": BEN["error"],
                                   "busy": busy, "python": platform.python_version()})
        if parts[0] == "settings":
            st = load_settings()
            st["cpu_count"] = os.cpu_count() or 1
            st["cores_default"] = default_cores()
            st["cores_now"] = cores_setting()
            return self.send_json(st)
        if parts[0] == "folders":
            return self.send_json(load_folders())
        if parts[0] == "patterns":
            return self.send_json({"patterns": E.PATTERNS, "rule_names": E.RULE_NAMES,
                                   "default_passed": E.DEFAULT_PASSED})
        if parts[0] == "experiments":
            if len(parts) == 1:
                return self.send_json(list_experiments())
            e = read_json(os.path.join(EXP_DIR, safe_id(parts[1]) + ".json"))
            return self.send_json(e if e else {"error": "Not found"}, 200 if e else 404)
        if parts[0] == "runs" and len(parts) == 3 and parts[2] == "xlsx":
            r = read_json(os.path.join(RUN_DIR, safe_id(parts[1]) + ".json"))
            if not r:
                return self.send_json({"error": "Not found"}, 404)
            try:
                import parlab_excel
                data = parlab_excel.build(r)
            except ImportError:
                raise E.ParLabError("Excel export needs one extra piece. Open Command Prompt and type:  "
                                    "py -3.12 -m pip install openpyxl   then restart The ParLab.")
            m = read_json(os.path.join(RUN_DIR, parts[1] + ".meta.json"), {}) or {}
            raw = f"{r.get('exp_name', 'ParLab')} {m.get('name', '')}"
            for a_, b_ in (("\u2660", "S"), ("\u2665", "H"), ("\u2666", "D"), ("\u2663", "C")):
                raw = raw.replace(a_, b_)
            name = re.sub(r"[^A-Za-z0-9 _-]+", "", raw).strip()
            name = re.sub(r"\s+", "_", name)[:80] or "ParLab"
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            self.send_header("Content-Disposition", f'attachment; filename="{name}.xlsx"')
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if parts[0] == "runs":
            if len(parts) == 1:
                return self.send_json(list_runs(q.get("exp", [None])[0]))
            r = read_json(os.path.join(RUN_DIR, safe_id(parts[1]) + ".json"))
            return self.send_json(r if r else {"error": "Not found"}, 200 if r else 404)
        if parts[0] == "jobs":
            if len(parts) == 1:
                return self.send_json([job_public(j) for j in sorted(JOBS.values(), key=lambda j: -j["queued"])])
            j = JOBS.get(parts[1])
            return self.send_json(job_public(j) if j else {"error": "Not found"}, 200 if j else 404)
        self.send_json({"error": "Unknown request"}, 404)

    def api_post(self, p, b):
        parts = p.strip("/").split("/")
        if parts[0] == "settings":
            s = load_settings()
            for k in ("ben_folder", "your_name", "feedback_email", "github_repo", "cores"):
                if k in b:
                    s[k] = str(b[k]).strip()
            write_json(SETTINGS, s)
            folder = E.find_ben_folder(s.get("ben_folder"), HERE)
            return self.send_json({"ok": True, "ben_folder": folder, "settings": s})
        if parts[0] == "experiments":
            e = self.save_experiment(b)
            return self.send_json(e)
        if parts[0] == "check":
            return self.send_json(E.example_deals(b, n=int(b.get("_n", 6))))
        if parts[0] == "validate":
            plans = E.validate(b)
            return self.send_json({"ok": True, "plans": [pl.label for pl in plans]})
        if parts[0] == "run":
            e = self.save_experiment(b)
            plans = E.validate(e)
            if e.get("kind") != "dd" and not E.find_ben_folder(load_settings().get("ben_folder"), HERE):
                raise E.ParLabError("I can't find Ben, so I can't run a bidding experiment. Open Settings and tell "
                                    "me where Ben is (the folder with 'src' and 'models' in it).")
            jid = f"{e['id']}--{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
            label = str(b.get("_run_name") or "").strip() or time.strftime("Run %d %b %H:%M")
            n = int(e.get("run", {}).get("deals", 200))
            JOBS[jid] = {"id": jid, "name": label, "exp_id": e["id"], "exp_name": e["name"], "exp": e,
                         "status": "queued", "stop": False, "queued": time.time(), "done_total": 0,
                         "total": n * len(plans), "phase": "Waiting in the queue"}
            JOB_Q.put(jid)
            return self.send_json(job_public(JOBS[jid]))
        if parts[0] == "jobs" and len(parts) == 3 and parts[2] == "stop":
            j = JOBS.get(parts[1])
            if j:
                j["stop"] = True
                if j["status"] == "running" and STOP is not None:
                    STOP.set()
                if j["status"] == "queued":
                    j["status"] = "stopped"
            return self.send_json({"ok": True})
        if parts[0] == "runs" and len(parts) == 3 and parts[2] == "rename":
            rid = safe_id(parts[1])
            mp = os.path.join(RUN_DIR, rid + ".meta.json")
            m = read_json(mp)
            if m:
                m["name"] = (str(b.get("name", m["name"])).strip() or m["name"])[:120]
                m["note"] = str(b.get("note", m.get("note", "")))[:2000]
                if "folder" in b:
                    m["folder"] = str(b["folder"] or "")
                write_json(mp, m)
            return self.send_json({"ok": True})
        if parts[0] == "folders":
            fs = load_folders()
            if len(parts) == 1:
                name = str(b.get("name", "")).strip()[:80]
                if not name:
                    raise E.ParLabError("Give the folder a name.")
                f = {"id": uuid.uuid4().hex[:10], "name": name}
                fs.append(f)
                save_folders(fs)
                return self.send_json(f)
            if len(parts) == 3 and parts[2] == "rename":
                for f in fs:
                    if f["id"] == parts[1]:
                        f["name"] = str(b.get("name", f["name"])).strip()[:80] or f["name"]
                save_folders(fs)
                return self.send_json({"ok": True})
        if parts[0] == "feedback":
            fb = {"when": time.strftime("%Y-%m-%d %H:%M"), "app_version": VERSION, **b}
            fn = os.path.join(FB_DIR, time.strftime("%Y%m%d-%H%M%S") + ".json")
            write_json(fn, fb)
            return self.send_json({"ok": True, "saved_to": fn})
        if parts[0] == "import":
            e = b.get("experiment") or b
            e.pop("id", None)
            e.pop("example", None)
            return self.send_json(self.save_experiment(e))
        self.send_json({"error": "Unknown request"}, 404)

    def save_experiment(self, b):
        e = {k: v for k, v in b.items() if not k.startswith("_")}
        if not str(e.get("name", "")).strip():
            raise E.ParLabError("Give the experiment a name first.")
        if not e.get("id"):
            base = slugify(e["name"])
            eid, k = base, 2
            while os.path.exists(os.path.join(EXP_DIR, eid + ".json")):
                eid, k = f"{base}-{k}", k + 1
            e["id"] = eid
            e["created"] = time.time()
        safe_id(e["id"])
        e["updated"] = time.time()
        write_json(os.path.join(EXP_DIR, e["id"] + ".json"), e)
        return e


def main():
    global STOP
    import multiprocessing as mp
    STOP = mp.get_context("spawn").Event()
    seed_examples()
    try:
        refresh_summaries()
    except Exception:
        traceback.print_exc()
    threading.Thread(target=worker, daemon=True).start()
    port = int(os.environ.get("PARLAB_PORT", "8765"))
    srv = None
    for p in range(port, port + 20):
        try:
            srv = ThreadingHTTPServer(("127.0.0.1", p), H)
            port = p
            break
        except OSError:
            continue
    if srv is None:
        sys.exit("Couldn't find a free port to start The ParLab.")
    url = f"http://localhost:{port}"
    print("=" * 60)
    print(f"  The ParLab {VERSION} is running at  {url}")
    print("  Your browser should open by itself. If not, copy the address into it.")
    print("  Keep this window open while you use it. Close it (or press Ctrl+C) to stop.")
    print("=" * 60, flush=True)
    if not ENDPLAY_OK:
        print("\n  NOTE: endplay isn't installed - run:  py -3.12 -m pip install endplay\n", flush=True)
    if "--no-browser" not in sys.argv:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")
    finally:
        if POOL["pool"] is not None:
            POOL["pool"].terminate()


if __name__ == "__main__":
    main()
