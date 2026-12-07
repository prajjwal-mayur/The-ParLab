# Bridge Lab

**Which call is better?** Bridge Lab answers bidding questions like *"after Pass – Pass – 1♥, should I overcall 1♠ or jump to 2♠?"* by simulation:

1. It deals thousands of random hands that fit the auction so far.
2. On each deal, [Ben](https://github.com/lorserker/ben) (an open-source bridge robot) bids the rest of the auction once for **each** call you want to compare, on identical cards.
3. Every final contract is scored double dummy, and the report tells you which call wins on average, in IMPs and points. It also shows *where* the gain comes from: games bid or missed, partner's strength, fits.

You describe each situation in a short, plain-text **scenario file**. You never need to touch the Python.

---

## 1. One-time setup (Windows)

You need three things: Python 3.12, Ben and Bridge Lab.

### a) Python 3.12
Download **Python 3.12** from <https://www.python.org/downloads/> (scroll to the 3.12 releases and pick the *Windows installer (64-bit)*).
During install, tick **"Add python.exe to PATH"**.

Check it worked by opening **Command Prompt** (Start menu → type `cmd`) and typing:
```
py -3.12 --version
```

### b) Ben (the bidding robot)
1. Go to <https://github.com/lorserker/ben>, click the green **Code** button → **Download ZIP**. It's large (over a gigabyte) because it includes the neural networks.
2. Unzip it somewhere simple, e.g. `C:\ben`. The ZIP unpacks into a folder called `ben-main`, so rename it to `ben`. Inside it you should see `src` and `models` folders.
3. Install Ben's Python packages. In Command Prompt:
   ```
   cd /d C:\ben
   py -3.12 -m pip install -r requirements.txt
   ```
   This takes a few minutes.

### c) Bridge Lab (this project)
1. On this page, click the green **Code** button → **Download ZIP**, and unzip it (e.g. to `C:\bridge-lab`; rename the folder if it ends in `-main`).
2. Install the double dummy solver:
   ```
   cd /d C:\bridge-lab
   py -3.12 -m pip install -r requirements.txt
   ```
3. Open **`settings.toml`** (right-click → Open with → Notepad) and set `ben_folder` to where you put Ben, e.g.
   ```
   ben_folder = 'C:\ben'
   ```

---

## 2. Running a scenario

Open Command Prompt in the Bridge Lab folder:
```
cd /d C:\bridge-lab
```

**Check a scenario first.** This is instant, doesn't use Ben and shows 5 example deals so you can see your conditions are right:
```
py -3.12 bridge_lab.py scenarios\overcall_1S_vs_2S.toml --check
```

**Quick test run** (50 deals, about a minute):
```
py -3.12 bridge_lab.py scenarios\overcall_1S_vs_2S.toml --deals 50
```

**Full run** (uses the number of deals in the file):
```
py -3.12 bridge_lab.py scenarios\overcall_1S_vs_2S.toml
```

Results appear in the **`results`** folder:
- `..._report.txt` has the verdict, EV in IMPs and points, and the breakdown
- `..._deals.csv` has one row per deal: all four hands, every auction, contract and score. It opens in Excel.

> Tip: in Command Prompt, type `py -3.12 bridge_lab.py scenarios\` and press **Tab** to cycle through the scenario files.

---

## 3. Making your own scenarios

Scenarios live in the **`scenarios`** folder. The easiest way to make a new one:

1. Copy an example that's close to what you want, e.g. `overcall_1S_vs_2S.toml` → `my_new_idea.toml`.
2. Open it in Notepad and change the values.
3. Run it with `--check` to see example deals, then run it properly.

`scenarios\TEMPLATE_all_options.toml` lists **every** setting with explanations.

### What a scenario looks like

```toml
title = "1S vs 2S overcall after P - P - 1H"

[table]
dealer        = "W"        # N, E, S or W
vulnerability = "Both"     # None, NS, EW or Both
my_seat       = "S"

[auction]
before  = ["Pass", "Pass", "1H"]   # calls before your turn, starting with the dealer
compare = ["1S", "2S"]             # your options - the first is the baseline
ben_chooses_too = true             # also see what Ben would bid

[my_hand]
cards = "AJTxxx.xx.AQ.xxx"         # spades.hearts.diamonds.clubs, x = any small card

[hands.E]                          # what RHO can hold, given they opened 1H
hcp    = "12-21"
hearts = "5+"
rule   = "H > S and H >= D and H >= C"
not_balanced_with_hcp = ["15-17", "20-21"]

[hands.W]                          # LHO passed
hcp = "0-11"
longest_suit_max = 5

[hands.N]                          # partner passed
hcp = "0-11"
longest_suit_max = 5

[run]
deals = 2000
seed  = 1
mode  = "nn"
```

### Conditions you can put under `[hands.N]`, `[hands.E]`, `[hands.S]`, `[hands.W]`

| Setting | Example | Meaning |
|---|---|---|
| `hcp` | `"12-21"`, `"15+"`, `"-11"` | high-card points |
| `spades`, `hearts`, `diamonds`, `clubs` | `"5+"`, `"0-2"`, `"4"` | suit length |
| `balanced` | `true` / `false` | must / must not be balanced (4333, 4432, 5332) |
| `not_balanced_with_hcp` | `["15-17", "20-21"]` | reject balanced hands in these ranges |
| `longest_suit_max` | `5` | no suit longer than this |
| `longest_suit_min` | `6` | must have a suit at least this long |
| `rule` | `"S + H >= 9"` | anything else, as a condition (see below) |

A seat with no section can hold **anything**.

**`rule`** lets you write any condition using `S H D C` (suit lengths), `HCP`, `BAL` (balanced), `LONGEST`, `SECOND` (second-longest suit), `SHORTEST`, with `and`, `or`, `not`, `<`, `>`, `<=`, `>=`, `==`, `+`, `-`. Examples:

- `"D >= C and D > H and D > S"`: diamonds is the longest suit
- `"S >= 4 and H >= 4"`: both majors
- `"HCP + LONGEST + SECOND >= 20"`: the rule of 20
- `"not (BAL and HCP >= 15 and HCP <= 17)"`: not a 1NT opener

### Your own hand: fixed or described
- **Fixed:** `[my_hand]` with `cards = "AJTxxx.xx.AQ.xxx"`. Each `x` becomes a random small card (2–7) on each deal. Write a void as an empty suit: `"AKxxx..KQxx.Jxxx"`.
- **Described:** leave out `[my_hand]` and put conditions under your own seat, e.g. `[hands.S]` with `hcp = "15-17"`, `hearts = "5"`, `balanced = true`. Every deal then gives you a different hand that fits. See `open_1NT_or_1H_with_5_hearts.toml`.

### Common mistakes
- **"It is East's turn, not yours":** the `before` list must start with the **dealer's** call and contain every call up to your turn, passes included.
- **"Typing mistake":** every text value needs "quotes" at both ends, and lists need commas: `["Pass", "1H"]`.
- **"Couldn't find a deal that fits":** your conditions contradict each other (e.g. two players both with 6+ spades and 15+ HCP). Loosen them.
- Run with `--check` after every edit. It catches almost everything in a second.

---

## 4. Reading the report

- **IMPs per board** is the average swing you'd get in a team match if your table made the second call and the other table made the baseline call. Positive = the second call is better.
- **95% interval**: if it includes zero, the simulation can't tell the calls apart. Run more deals or accept they're close.
- **Where the difference comes from** splits the deals by who can make game (double dummy) and shows how much each type contributes.
- **By what partner holds** shows whether the call does better when partner is weak or strong, or has a fit.

**Caveats.** Everyone else bids like Ben, not like your partnership or real opponents. Double dummy assumes perfect play. Treat results as evidence, not proof.

---

## 5. Sharing scenarios through GitHub

- **Edit online:** open any scenario file on GitHub, click the ✏️ pencil icon, make changes, then **Commit changes**. You need to be added as a collaborator on the repo for this.
- **Add a new scenario online:** open the `scenarios` folder → **Add file** → **Create new file** (or **Upload files** to drag one in from your computer).
- **Get the latest version:** download the ZIP again, or just download the single scenario file you want (open it → **⤓ Download raw file**) into your `scenarios` folder.

---

## Credits
Bidding by [Ben](https://github.com/lorserker/ben) (Lorand Dali and contributors, GPL-3.0). Double dummy analysis by [endplay](https://github.com/dominicprice/endplay).
