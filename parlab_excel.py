"""
The ParLab - Excel report for one run (needs openpyxl:  py -3.12 -m pip install openpyxl).

Sheets
  Summary   branded cover: the experiment, who holds what, and the headline numbers per combination.
            The numbers are formulas over the Deals sheet, so they update if you edit or filter deals.
  Deals     one row per deal: the four hands, points, every auction (written out with who bid what),
            the contracts, scores and the IMP swing.
  Auctions  every auction as a bidding table (LHO / Partner / RHO / You), deal by deal.
  Read me   what the columns mean, caveats and credits.
"""
import io, time
import parlab_engine as E

INK, SUN, PINK, LIME, SKY, CREAM, GREY = "1B1030", "FFD23F", "FF4D8D", "B6F26B", "7DD3FC", "FFF6D6", "6B6180"
FONT = "Arial"
SYM = {"S": "♠", "H": "♥", "D": "♦", "C": "♣"}
ROLE_OF_SEAT = {0: "Partner", 1: "RHO", 2: "You", 3: "LHO"}
VUL_TXT = {"none": "Nobody vulnerable", "we": "We are vulnerable", "they": "They are vulnerable", "both": "Both vulnerable"}


def call_txt(c):
    if c == "PASS":
        return "Pass"
    if c == "BEN":
        return "Ben's choice"
    if len(c) == 2 and c[1] == "N":
        return c[0] + "NT"
    if len(c) == 2 and c[1] in SYM:
        return c[0] + SYM[c[1]]
    return c


def hand_txt(h):
    return "  ".join(SYM[s] + (x.replace("T", "10") or "—") for s, x in zip("SHDC", h.split(".")))


def result_txt(res):
    """'4HX by W -1' -> '4♥X by LHO, down 1'"""
    parts = str(res).split(" ")
    if len(parts) != 4 or parts[1] != "by":
        return str(res)
    con, _, seat, r = parts
    con = con.replace("NT", "N")
    con = (call_txt(con[:2]) + con[2:]) if len(con) >= 2 and con[0].isdigit() else con
    who = ROLE_OF_SEAT["NESW".index(seat)]
    rr = "made exactly" if r == "=" else (f"made {r}" if r.startswith("+") else f"down {r[1:]}")
    return f"{con} by {who}, {rr}"


def auction_line(au, dealer):
    """'1♥ (RHO) – X (You) – Pass – 2♣ (Partner) ...' : bids carry who made them, passes stay short."""
    out = []
    for k, c in enumerate(au.split(" ")):
        who = ROLE_OF_SEAT[(dealer + k) % 4]
        out.append("Pass" if c == "PASS" else f"{call_txt(c)} ({who})")
    return " – ".join(out)


def build(result):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
    from openpyxl.utils import get_column_letter as L

    wb = Workbook()
    f = lambda **k: Font(name=FONT, **k)
    fill = lambda c: PatternFill("solid", start_color=c, end_color=c)
    thin = Side(style="thin", color="C9BFD8")
    box = Border(left=thin, right=thin, top=thin, bottom=thin)
    kind = result.get("kind", "duel")
    exp = result.get("experiment", {})
    runs = result["runs"]
    signed = '+#,##0;−#,##0;0'
    signed2 = '+0.00;−0.00;0.00'

    def band(ws, row, text, sub="", width=10):
        for c in range(1, width + 1):
            ws.cell(row=row, column=c).fill = fill(INK)
            ws.cell(row=row + 1, column=c).fill = fill(INK)
        ws.cell(row=row, column=1, value="♠ The ParLab").font = f(bold=True, size=18, color=SUN)
        ws.cell(row=row + 1, column=1, value=text).font = f(bold=True, size=12, color="FFFFFF")
        if sub:
            ws.cell(row=row + 1, column=width, value=sub).font = f(size=9, color=SUN)
            ws.cell(row=row + 1, column=width).alignment = Alignment(horizontal="right")
        ws.row_dimensions[row].height = 30
        ws.row_dimensions[row + 1].height = 20

    def header(ws, row, labels, col=1, color=SUN):
        for i, t in enumerate(labels):
            c = ws.cell(row=row, column=col + i, value=t)
            c.font = f(bold=True, color=INK)
            c.fill = fill(color)
            c.alignment = Alignment(wrap_text=True, vertical="center")
            c.border = box

    stamp = time.strftime("%d %b %Y %H:%M", time.localtime(result.get("started", time.time())))

    # ------------------------------------------------------------------ Deals sheet (built first: Summary refers to it)
    ws = wb.active
    ws.title = "Summary"
    wd = wb.create_sheet("Deals")
    band(wd, 1, f"{result.get('exp_name', '')}: every deal", stamp, width=14)
    lines = runs[0].get("lines", [])
    cols = ["Combination", "Deal", "Dealer", "Vulnerability", "You (South)", "Partner (North)", "LHO (West)", "RHO (East)",
            "Your HCP", "Partner HCP", "LHO HCP", "RHO HCP", "We can make", "They can make", "Par for us"]
    if kind == "dd":
        cnames = list(runs[0]["deals"][0].get("contracts", {}).keys()) if runs[0]["deals"] else []
        for st in ("♠", "♥", "♦", "♣", "NT"):
            cols.append(f"Our tricks in {st}")
        for c in cnames:
            cols += [f"{c}: tricks", f"{c}: score for us"]
    else:
        for ln in lines:
            cols += [f"Auction after {call_txt(ln)}", f"Contract after {call_txt(ln)}", f"Score for us after {call_txt(ln)}"]
        for ln in lines[1:]:
            cols.append(f"IMPs: {call_txt(ln)} minus {call_txt(lines[0])}")
    HR = 4
    header(wd, HR, cols)
    wd.row_dimensions[HR].height = 42
    r = HR + 1
    col_of = {c: i + 1 for i, c in enumerate(cols)}
    for run in runs:
        dealer = "NESW".index(run["dealer"])
        for i, d in enumerate(run["deals"]):
            hs = d["hands"]
            vals = [run["label"], i + 1, ROLE_OF_SEAT[dealer], VUL_TXT[run["vul"]],
                    hand_txt(hs[2]), hand_txt(hs[0]), hand_txt(hs[3]), hand_txt(hs[1]),
                    d["f"]["me"]["HCP"], d["f"]["partner"]["HCP"], d["f"]["lho"]["HCP"], d["f"]["rho"]["HCP"],
                    d["we"], d["they"], d["par"]]
            if kind == "dd":
                for si in (3, 2, 1, 0, 4):
                    vals.append(max(d["dd"][si][0], d["dd"][si][2]))
                for c in cnames:
                    vals += [d["contracts"][c]["tricks"], d["contracts"][c]["us"]]
            else:
                for ln in lines:
                    x = d["lines"][ln]
                    vals += [auction_line(x["au"], dealer), result_txt(x["res"]), x["us"]]
                for j, ln in enumerate(lines[1:]):
                    a = L(col_of[f"Score for us after {call_txt(lines[0])}"])
                    b = L(col_of[f"Score for us after {call_txt(ln)}"])
                    # IMP conversion of (tested - baseline) as a formula, so it stays right if scores are edited
                    vals.append(f"=SIGN({b}{r}-{a}{r})*SUMPRODUCT(--(ABS({b}{r}-{a}{r})>{{10,40,80,120,160,210,260,310,360,420,490,590,740,890,1090,1190,1490,1740,1990,2240,2490,2990,3490,3990}}))")
            for c, v in enumerate(vals, 1):
                cell = wd.cell(row=r, column=c, value=v)
                cell.font = f(size=10)
                cell.border = box
                if isinstance(v, (int, float)) and c >= col_of["Par for us"]:
                    cell.number_format = signed
                if isinstance(v, str) and v.startswith("=SIGN"):
                    cell.number_format = signed
                    cell.font = f(size=10, bold=True)
            if (r - HR) % 2 == 0:
                for c in range(1, len(vals) + 1):
                    wd.cell(row=r, column=c).fill = fill(CREAM)
            r += 1
    last = r - 1
    widths = {"Combination": 30, "Deal": 6, "Dealer": 9, "Vulnerability": 18}
    for name, i in col_of.items():
        w = widths.get(name, 30 if name.startswith(("You", "Partner (", "LHO (", "RHO (")) else
                       60 if name.startswith("Auction") else 26 if name.startswith("Contract") else 12)
        wd.column_dimensions[L(i)].width = w
    wd.freeze_panes = wd.cell(row=HR + 1, column=3)
    wd.auto_filter.ref = f"A{HR}:{L(len(cols))}{last}"

    # ------------------------------------------------------------------ Summary sheet
    band(ws, 1, result.get("exp_name", ""), stamp, width=8)
    ws.cell(row=4, column=1, value="Run").font = f(bold=True)
    ws.cell(row=4, column=2, value=result.get("name", "")).font = f()
    ws.cell(row=5, column=1, value="Type").font = f(bold=True)
    ws.cell(row=5, column=2, value={"dd": "How good are these hands?", "duel": "Which call is better?",
                                     "hunt": "Which hands should make a call?"}.get(kind, kind)).font = f()
    ws.cell(row=6, column=1, value="Deals").font = f(bold=True)
    ws.cell(row=6, column=2, value=f"=COUNTA(Deals!B{HR + 1}:B{last})").font = f()
    ws.cell(row=7, column=1, value="Seed").font = f(bold=True)
    ws.cell(row=7, column=2, value=exp.get("run", {}).get("seed", "")).font = f()
    if exp.get("notes"):
        ws.cell(row=8, column=1, value="Notes").font = f(bold=True)
        ws.cell(row=8, column=2, value=exp["notes"]).font = f(italic=True)
    row = 10
    ws.cell(row=row, column=1, value="Who holds what").font = f(bold=True, size=13)
    row += 1
    p0 = runs[0]["players"]
    for role, name in (("me", "You (South)"), ("partner", "Partner (North)"), ("lho", "LHO (West)"), ("rho", "RHO (East)")):
        ws.cell(row=row, column=1, value=name).font = f(bold=True)
        ws.cell(row=row, column=2, value=p0.get(role, "")).font = f()
        row += 1
    if runs[0].get("before"):
        ws.cell(row=row, column=1, value="Auction so far").font = f(bold=True)
        ws.cell(row=row, column=2, value=" – ".join(call_txt(c) for c in runs[0]["before"]) + " – ?").font = f()
        row += 1
    row += 1
    rng = lambda name: f"Deals!${L(col_of[name])}${HR + 1}:${L(col_of[name])}${last}"
    comb = f"Deals!$A${HR + 1}:$A${last}"
    if kind == "dd":
        ws.cell(row=row, column=1, value="Results").font = f(bold=True, size=13)
        row += 1
        heads = ["Combination", "Deals", "We can make game", "We can make slam", "They can make game", "Average par for us"]
        header(ws, row, heads)
        row += 1
        for run in runs:
            lab = run["label"]
            ws.cell(row=row, column=1, value=lab)
            ws.cell(row=row, column=2, value=f'=COUNTIF({comb},A{row})')
            ws.cell(row=row, column=3, value=f'=(COUNTIFS({comb},A{row},{rng("We can make")},"game")+COUNTIFS({comb},A{row},{rng("We can make")},"slam"))/B{row}')
            ws.cell(row=row, column=4, value=f'=COUNTIFS({comb},A{row},{rng("We can make")},"slam")/B{row}')
            ws.cell(row=row, column=5, value=f'=(COUNTIFS({comb},A{row},{rng("They can make")},"game")+COUNTIFS({comb},A{row},{rng("They can make")},"slam"))/B{row}')
            ws.cell(row=row, column=6, value=f'=AVERAGEIF({comb},A{row},{rng("Par for us")})')
            for c in range(1, 7):
                ws.cell(row=row, column=c).font = f()
                ws.cell(row=row, column=c).border = box
            for c in (3, 4, 5):
                ws.cell(row=row, column=c).number_format = "0%"
            ws.cell(row=row, column=6).number_format = signed
            row += 1
    else:
        base = lines[0]
        for ln in lines[1:]:
            ws.cell(row=row, column=1, value=f"{call_txt(ln)} tested against {call_txt(base)} (baseline)").font = f(bold=True, size=13)
            row += 1
            heads = ["Combination", "Deals", f"IMPs a board for {call_txt(ln)}", "95% range: low", "95% range: high",
                     f"Deals where {call_txt(ln)} does better", "Deals where it does worse", "Verdict"]
            header(ws, row, heads)
            ws.row_dimensions[row].height = 32
            row += 1
            imp_col = rng(f"IMPs: {call_txt(ln)} minus {call_txt(base)}")
            for run in runs:
                ws.cell(row=row, column=1, value=run["label"])
                ws.cell(row=row, column=2, value=f"=COUNTIF({comb},A{row})")
                ws.cell(row=row, column=3, value=f"=AVERAGEIF({comb},A{row},{imp_col})")
                sd = f"SQRT(SUMPRODUCT(({comb}=A{row})*({imp_col}-C{row})^2)/MAX(1,B{row}-1))"
                ws.cell(row=row, column=4, value=f"=C{row}-1.96*{sd}/SQRT(B{row})")
                ws.cell(row=row, column=5, value=f"=C{row}+1.96*{sd}/SQRT(B{row})")
                ws.cell(row=row, column=6, value=f'=COUNTIFS({comb},A{row},{imp_col},">0")/B{row}')
                ws.cell(row=row, column=7, value=f'=COUNTIFS({comb},A{row},{imp_col},"<0")/B{row}')
                ws.cell(row=row, column=8, value=f'=IF(D{row}>0,"{call_txt(ln)} better",IF(E{row}<0,"{call_txt(base)} better","Too close to call"))')
                for c in range(1, 9):
                    ws.cell(row=row, column=c).font = f(bold=(c in (3, 8)))
                    ws.cell(row=row, column=c).border = box
                for c in (3, 4, 5):
                    ws.cell(row=row, column=c).number_format = signed2
                for c in (6, 7):
                    ws.cell(row=row, column=c).number_format = "0%"
                row += 1
            row += 1
        ws.cell(row=row, column=1, value="Positive IMPs favour the tested call; negative favour the baseline. If the 95% range includes 0, the simulation can't tell them apart yet.").font = f(italic=True, color=GREY, size=9)
    for rr_ in range(4, row + 1):
        v = ws.cell(row=rr_, column=2).value
        if v is not None and ws.cell(row=rr_, column=3).value is None and ws.cell(row=rr_, column=1).font.bold:
            ws.cell(row=rr_, column=2).alignment = Alignment(horizontal="left", wrap_text=True, vertical="top")
            ws.merge_cells(start_row=rr_, start_column=2, end_row=rr_, end_column=8)
            if isinstance(v, str) and len(v) > 90:
                ws.row_dimensions[rr_].height = 15 * (1 + len(v) // 90)
    ws.column_dimensions["A"].width = 40
    ws.column_dimensions["B"].width = 16
    for c in "CDEFG":
        ws.column_dimensions[c].width = 17
    ws.column_dimensions["H"].width = 24
    ws.sheet_view.showGridLines = False

    # ------------------------------------------------------------------ Auctions sheet (bidding tables)
    if kind != "dd":
        wa = wb.create_sheet("Auctions")
        width = 5 * len(lines)
        band(wa, 1, "Every auction as a bidding table", stamp, width=max(8, width))
        rr = 4
        for run in runs:
            dealer = "NESW".index(run["dealer"])
            order = [3, 0, 1, 2]
            for i, d in enumerate(run["deals"]):
                t = wa.cell(row=rr, column=1, value=f"{run['label']} · Deal {i + 1} · You: {hand_txt(d['hands'][2])}")
                t.font = f(bold=True, color=INK)
                for c in range(1, width):
                    wa.cell(row=rr, column=c).fill = fill(SUN)
                rr += 1
                height = 0
                for li, ln in enumerate(lines):
                    c0 = 1 + li * 5
                    cap = wa.cell(row=rr, column=c0, value=("Ben chooses" if ln == "BEN" else f"After {call_txt(ln)}") + (" (baseline)" if li == 0 else ""))
                    cap.font = f(bold=True)
                    for k, s in enumerate(order):
                        h = wa.cell(row=rr + 1, column=c0 + k, value=ROLE_OF_SEAT[s] + (" (D)" if s == dealer else ""))
                        h.font = f(bold=True, size=9, color="FFFFFF" if s != 2 else INK)
                        h.fill = fill(INK if s != 2 else PINK)
                        h.alignment = Alignment(horizontal="center")
                    calls = d["lines"][ln]["au"].split(" ")
                    pos = order.index(dealer)
                    k0 = len(run["before"])
                    for k, c in enumerate(calls):
                        slot = pos + k
                        cell = wa.cell(row=rr + 2 + slot // 4, column=c0 + slot % 4, value=call_txt(c))
                        cell.alignment = Alignment(horizontal="center")
                        cell.font = f(size=10, color="9A90AE" if c == "PASS" else ("C0392B" if c in ("X", "XX") else INK), bold=c != "PASS")
                        cell.border = box
                        if k == k0:
                            cell.fill = fill(PINK)
                            cell.font = f(size=10, bold=True, color="FFFFFF")
                    nrows = (pos + len(calls) + 3) // 4
                    res = wa.cell(row=rr + 2 + nrows, column=c0, value=f"{result_txt(d['lines'][ln]['res'])}  ·  {d['lines'][ln]['us']:+d} for us")
                    res.font = f(size=10, italic=True)
                    height = max(height, nrows + 3)
                rr += height + 1
        for c in range(1, 5 * len(lines) + 1):
            wa.column_dimensions[L(c)].width = 4 if c % 5 == 0 else 10
        wa.column_dimensions["A"].width = 12
        wa.sheet_view.showGridLines = False

    # ------------------------------------------------------------------ Read me
    wr = wb.create_sheet("Read me")
    band(wr, 1, "How to read this workbook", "", width=4)
    notes = [
        ("Summary", "The headline numbers for each seat/vulnerability combination. They are formulas over the Deals sheet."),
        ("Deals", "One row per deal. Filter it (the arrows in the header row) to look at a subset; the Summary does not filter with it."),
        ("Auctions", "Each auction laid out as a bidding table. Your call at the point being tested is pink; passes are grey."),
        ("IMPs", "The swing on the team-match scale between your side's score after the tested call and after the baseline, on the same cards."),
        ("95% range", "How precise the average is. If it includes 0, the simulation can't separate the calls yet: run more deals."),
        ("We / they can make", "Best result for each side with all cards visible (double dummy): part score, game or slam."),
        ("Par", "The score if both sides bid perfectly with all cards visible."),
        ("Caveats", "Partner and the opponents bid like Ben (GIB's 2/1 system), not like your partnership. Play is double dummy."),
        ("Credits", "Bidding: Ben (github.com/lorserker/ben). Double dummy: DDS via endplay. Made with The ParLab."),
        ("Feedback", "feedback.theparlab@gmail.com  \u00b7  github.com/prajjwal-mayur/The-ParLab"),
    ]
    for i, (k, v) in enumerate(notes):
        wr.cell(row=4 + i, column=1, value=k).font = f(bold=True)
        c = wr.cell(row=4 + i, column=2, value=v)
        c.font = f()
        c.alignment = Alignment(wrap_text=True, vertical="top")
        wr.row_dimensions[4 + i].height = 32
    wr.column_dimensions["A"].width = 22
    wr.column_dimensions["B"].width = 100
    wr.sheet_view.showGridLines = False

    for sh in wb.worksheets:
        sh.page_setup.orientation = "landscape"
        sh.page_setup.fitToWidth = 1
        sh.page_setup.fitToHeight = 0
        sh.sheet_properties.pageSetUpPr.fitToPage = True
        sh.sheet_properties.tabColor = {"Summary": SUN, "Deals": PINK, "Auctions": SKY}.get(sh.title, LIME)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
