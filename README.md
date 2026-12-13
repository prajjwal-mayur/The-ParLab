# The ParLab

**Settle bidding arguments with simulation.** The ParLab is a small website that runs on your own computer. You describe a bridge situation (your seat, the vulnerability, the auction so far, your hand and what the other calls tell you) and it:

1. deals hundreds or thousands of random hands that fit;
2. lets [Ben](https://github.com/lorserker/ben), an open-source bridge robot, bid the rest of every auction once for each call you want to compare, on identical cards;
3. scores every contract double dummy and tells you which call wins, in IMPs, points and matchpoints, and *when* it wins.

It answers three kinds of question:

| | Question | Example | Needs Ben? |
|---|---|---|---|
| **What can we make** | How good are these hands? | Partner opens 1NT, I have 8 HCP with five spades: how often is game on? | No |
| **Call duel** | Which call is better? | 3rd seat, Pass–Pass: open 3♣ or pass? | Yes |
| **Hand hunt** | Which hands should make a call? | Which 7-card club hands should open 3♣, by seat and vulnerability? | Yes |

---

## 1. One-time setup (Windows)

### a) Python 3.12
Download **Python 3.12** from <https://www.python.org/downloads/> (pick the *Windows installer (64-bit)* of a 3.12 release). During install, tick **"Add python.exe to PATH"**.

### b) Ben (the bidding robot) – only needed for bidding questions
1. Go to <https://github.com/lorserker/ben>, click **Code → Download ZIP** (it's over a gigabyte).
2. Unzip it somewhere simple, e.g. `D:\ben` (rename `ben-main` to `ben`). Inside you should see `src` and `models`.
3. In Command Prompt:
   ```
   cd /d D:\ben
   py -3.12 -m pip install -r requirements.txt
   ```

### c) The ParLab
1. Download this project (**Code → Download ZIP**) and unzip it, e.g. to `D:\ParLab`.
2. Install the double dummy solver and the Excel exporter:
   ```
   cd /d D:\ParLab
   py -3.12 -m pip install -r requirements.txt
   ```

### d) Check it all works (optional, about a minute)
```
cd /d D:\ParLab
py -3.12 parlab_selftest.py
```
Every line should say PASS. Each FAIL line says how to fix it.

## 2. Start it

Double-click **`Start ParLab.bat`**, or in Command Prompt:
```
cd /d D:\ParLab
py -3.12 parlab_app.py
```
Your browser opens at <http://localhost:8765>. Keep the black window open while you use it; close it to stop.

The first time, if the pill in the top corner says **Ben is offline**, click it: it explains how to get Ben and lets you type where he is (e.g. `D:\ben`).

## 3. Using it

Everything is explained inside the app under **How it works**, including a step-by-step example. In short:

- Pick a question on the home page.
- **The table:** your seat (1st–4th) and vulnerability. Tick several under **Sweep** to run every combination side by side.
- "+ another round" adds a round for longer auctions. Each player's description is filled in with a typical meaning of their call, which you can edit.
- **The auction so far:** for each call, the first box is the level (or Pass, X, XX) and the second the suit.
- **Your options:** click calls in the bid box. The first is the **baseline**; every other call is tested against it. On the results page you can swap them.
- **What everyone holds:** exact cards (`KQJxxxx.x.xx.xxx`, x = any small card) or a description: points, suit lengths, balanced, losing trick count, controls, suit quality, wildest shape allowed, exact shapes, or any rule (`TOP3_C >= 2 and MAJ4 == 0`).
- **Ben must agree with the earlier calls:** keeps only deals where Ben would really have made those calls.
- **Check deals** shows example deals in a second. **Run** does the real thing, with a live estimate and a Stop button.

Results show the verdict with a 95% range (sections fold open and closed, and each deal is one line you click to expand), where the difference comes from, a **Slice the deals** table (by your HCP, suit quality, losers, shape, partner's points or fit, seat, vulnerability...) and every deal with its auctions.

Hover over any **(?)** on a results page for what a number means and where it comes from. The guide has a **How Ben bids** section: the system partner and the opponents play. On the **Results** page, sort runs into folders, rename them or delete them.

**Excel report:** on any results page, *Download Excel report* gives a branded workbook with a summary (live formulas), every deal with its auctions written out, and every auction as a bidding table.

**Speed:** most of the time goes on the double dummy solver. Under *Settings → Speed*, choose how many processor cores to use (each uses about 0.8 GB of memory). The same seed gives the same deals whatever you choose.

Experiments and results are saved under the names you give them in the `data` folder. **Export** an experiment to send it to a friend; they **Import** it on the home page and, with the same seed, get exactly the same deals.

## 4. Feedback

Email **feedback.theparlab@gmail.com**, or use **Send feedback** at the bottom of any page (it opens the About page). It can attach the experiment you last opened so the problem can be reproduced, and sends it as a GitHub issue (free account needed) or lets you copy the text.

## 5. Updating

Close the old ParLab window, download the new ZIP and unzip it over the old folder. If it's a new version, also run `py -3.12 -m pip install -r requirements.txt` once. Your `data` folder (experiments, results, settings) is kept.

## Command-line version

The older command-line tool still works with the TOML files in `scenarios`:
```
py -3.12 parlab.py scenarios\overcall_1S_vs_2S.toml --check
```

## Running it for good, offline

Everything runs on your own computer: no account, subscription or internet connection is needed once Python, Ben and the requirements are installed. The fonts are bundled, and `requirements.txt` pins the exact versions The ParLab was tested with, so future updates elsewhere can't break it. Keep a backup of your Ben folder and your ParLab folder (including `data`).

## Caveats

Partner and the opponents bid like Ben, not like your partnership. Double dummy assumes perfect play. A 95% range that includes zero means "can't tell", not "equal". Treat results as evidence, not proof.

## Licence
The ParLab is free software, released under the **GNU General Public License v3.0** (see `LICENSE`). You may use, share and change it; if you distribute a changed version, it must stay under the same licence with its source code available.

## Credits
Bidding by [Ben](https://github.com/lorserker/ben) (Lorand Dali and contributors, GPL-3.0). Double dummy analysis by [endplay](https://github.com/dominicprice/endplay).
