# Campus Autonomous Car Race: race app

Timing, qualifying, Swiss rounds, knockout, timetable and the big screen for the championship.
## ▶ [Open the app in your browser](https://temukamakh.github.io/campus-autonomous-car-race/)

**<https://temukamakh.github.io/campus-autonomous-car-race/>** · nothing to install, no account.

- **[See all the teams](https://temukamakh.github.io/campus-autonomous-car-race/teams.html)**: open to everyone, no PIN.
- **Race Control:** type any name and the PIN **1234**.

![The home page, with Teams, Race Control and the Big Screen](readme-images/home.png)

| Big screen | Teams |
|---|---|
| ![Big screen during the Swiss rounds](readme-images/big-screen.png) | ![The public Teams page](readme-images/teams.png) |

## Which version should I use?

Both versions run the same code and the same rules, and a backup from one can be restored in the other.

| | [Browser version](https://temukamakh.github.io/campus-autonomous-car-race/) | Laptop version |
|---|---|---|
| Best for | Trying the app, practising, planning, small events on one computer | **The real event** |
| Install | Nothing | Node.js, then `START.bat` (Windows) |
| Where the data is | The Teams page is the same for everyone. Race Control and results are only in your own browser, where nobody else can see or change them. | On the organiser laptop |
| Big screen | In another tab or window of the same browser (you can drag it to a projector) | Any computer on the hall's Wi-Fi |
| Several operators, team pages on phones, QR codes | No | Yes |
| Internet | Needed to open the site | Not needed |

**Using the browser version:**

1. Open the [link](https://temukamakh.github.io/campus-autonomous-car-race/) → **Race Control**. Type any name and the PIN **1234**.
2. Your copy starts with the registered teams. To use your own teams instead, go to **Data → Start with an empty event…**, then **Teams → Import CSV**. [samples/demo-teams.csv](samples/demo-teams.csv) has example teams. The public Teams page doesn't change.
3. Follow [Day 1](#day-1-in-the-app) and [Day 2](#day-2-in-the-app-swiss-rounds) below. They are the same in both versions.
4. Open **Big Screen** in a second window of the same browser. It updates live.
5. Use **Data → Download a backup now** to keep your event safe. If you clear this site's data, or use a private window, the event is deleted. To move an event to another computer, or to the laptop version, use **Data → Restore from a file…** there.

**The rest of this guide is for the laptop version**, which runs on **one organiser laptop** without internet. Other laptops, the big screen and phones connect over the hall's Wi-Fi.

Contents: [Install](#install) · [Start](#start) · [Before the event](#before-the-event) · [Day 1](#day-1-in-the-app) · [Day 2: Swiss](#day-2-in-the-app-swiss-rounds) · [Day 2: knockout](#day-2-in-the-app-knockout) · [Timetable and delay](#timetable-and-running-late) · [Big screen](#the-big-screen-in-the-hall) · [Team pages](#team-pages-and-qr-codes) · [Exports and printing](#exports-and-printing) · [Backups](#backups) · [Restore on another laptop](#restore-on-another-laptop) · [If the laptop crashes](#if-the-laptop-crashes) · [Problems](#common-problems)

## Install

1. Install **Node.js LTS** (version 22.13 or newer) from <https://nodejs.org>. Accept the defaults. Nothing else is needed: no internet, no database, no other programs.
2. Download the app: [**Download ZIP**](https://github.com/Temukamakh/campus-autonomous-car-race/archive/refs/heads/main.zip). Right-click the ZIP file → **Extract All…**, for example to the Desktop. Don't run the app from inside the ZIP file.

Do the same on a **second laptop** before the event, so it can take over if the first one fails (see [If the laptop crashes](#if-the-laptop-crashes)). Put the Node.js installer and this folder on a USB stick too.

## Start

1. Double-click **`START.bat`**. A black window opens. **Keep it open for the whole event.** Closing it stops the app.
2. Race Control opens in the browser. Sign in with your name and the PIN. The PIN is **1234** at first.

The black window shows the addresses to use from other devices:

```
  On this laptop:   http://localhost:8080/control
  Big screen:       http://192.168.1.20:8080/screen
  Other laptops:    http://192.168.1.20:8080/control
  Data is saved in: ...\data
  Backups:          ...\data\backups
```

The first time, Windows may ask whether Node.js may use the network. Allow it on **private networks**. Without this, the big screen and phones cannot connect.

Several operators can sign in at once from different laptops with the same PIN. If two people change the same heat at the same moment, the second one is told to reload instead of overwriting the first. Every change is recorded in the **Audit log** with the operator's name.

## Before the event

- [ ] **Settings:** change the PIN, check the event name, start times, lunch time and minutes per heat.
- [ ] **Teams:** enter or import every team (**Import CSV**; `samples/demo-teams.csv` is an example).
- [ ] **Timetable:** check that both days fit. Use the suggested number of Swiss rounds.
- [ ] **Big screen:** open it on the projector laptop and press F11 (see below).
- [ ] **QR codes:** connect to the hall Wi-Fi first, then **Teams → Print QR codes**.
- [ ] **Backups:** have a USB stick ready, and the second laptop set up.

## Day 1 in the app

1. **Teams.** Add teams, or **Import CSV**. Download the template from the same screen.
2. **Inspection.** Mark every item pass or fail (size, battery 2S, autonomous, start method). Only teams that pass every item are drawn into heats.
3. **Qualifying.** Click **Draw round** for round A, check the pairs, then confirm. The heats go into the queue.
4. **Race.** The current heat is shown with the white and black half side by side. Type the time and press **Enter**.

| Key | Does |
|---|---|
| `F` `D` `X` `N` | Finished / DNF / Crossed / No start |
| `+` `−` | Wall touches |
| `B` | Stopped in the box yes/no |
| `[` `]` | Bars passed (for DNF) |
| `R` | Restart used |
| `H` | Hindered: the car gets a rerun at the front of the queue |
| `Tab` | Next field (white time → white note → black time → black note) |
| `Enter` | Confirm the heat |

5. Repeat for round B (and C if the timetable has room), then **Last chance**, then **Publish ranking**.

To correct any result, go to **Qualifying → All heats → Correct**. Everything recalculates, and the **Audit log** records who changed what and when.

## Day 2 in the app (Swiss rounds)

1. **Swiss → Generate round 1.** Check the pairings in the preview, then confirm. Round 1 is top half against bottom half of the qualifying ranking (1 v 9, 2 v 10 … with 16 teams).
2. **Race** as on day 1. The points (3 / 1 / 0, 2 each for equal times, 1 for more progress when both DNF) are calculated automatically.
3. When a round is finished, **Generate** the next one. The app never repeats a pairing, gives the bye to the lowest-ranked team that hasn't had one, and keeps the halves balanced.
4. **Halves.** When both teams have run white equally often, the higher seed chooses. Press **Swap halves** if they want the other half.
5. **Robot not ready?** Press **Repair timeout** on that car (once per day per team). The heat moves to the end of the round. If the robot still isn't ready, choose **No start**: the team gets 0 points and the opponent races alone.
6. **Running late?** Use the **Rounds − / +** control to cut the number of rounds. It always stays even.

To correct a Swiss result, go to **Swiss → Pairings → Correct**. Standings recalculate; pairings already raced stay as they were.

## Day 2 in the app (knockout)

1. After the last Swiss round, go to **Knockout → Generate knockout**. With 12 teams or more the top 8 qualify, otherwise the top 4. Quarter-finals are 1 v 8, 4 v 5, 2 v 7 and 3 v 6.
2. Every match is **two races**. Race 2 swaps the halves automatically. Before race 1 you can **Swap halves**.
3. The semi-finals, then the 3rd-place match and final, are added to the queue automatically once the previous round is finished.
4. The winner:
   - a team that wins both races wins the match;
   - otherwise the lower total time wins (a DNF or crossed race counts as the time limit);
   - still tied: more total progress, then the better Swiss position;
   - a withdrawn team loses by walkover.
5. **Final classification** and **awards** are at the bottom of the Knockout screen:
   - fastest run of the championship;
   - best qualifier;
   - most points in the Swiss rounds.

You can correct a knockout result until the next match involving those teams has been raced. After that the app refuses the change, so the bracket can't silently become inconsistent.

## Timetable and running late

**Race Control → Timetable** plans both days from the number of teams and the times in **Settings** (start of each day, end of the day, lunch, minutes per heat, breaks between rounds, inspection minutes per team and number of desks).

- **Day 1:** inspection, practice, qualifying rounds A and B (and C), last chance.
- **Day 2:** the Swiss rounds, the knockout, the awards.
- Lunch is placed at lunch time. A round that is running when lunch starts continues after lunch.
- If a day does not fit before the end of the day, it says by how many minutes.

**Rounds that fit** suggests the most Swiss rounds (always an even number) that fit day 2, and whether there is time for qualifying round C. One click applies the suggestion. You can type a different team count at the top to plan ahead ("what if 30 teams come?").

**Live delay.** During the event the app compares the next heat with its planned time:
- the header of Race Control shows **+12 min** (late) or **on time**; click it to open the Timetable;
- the big screen shows a small "12 min late" in its header;
- team pages give estimated times that already include the delay.

If you are badly behind on day 2, cut two Swiss rounds (**Swiss → Rounds −**) or take a shorter lunch in **Settings**. The timetable updates at once.

## The big screen in the hall

1. Connect the projector or TV to any laptop on the hall Wi-Fi.
2. Open the **Big screen** address shown in the black server window, for example `http://192.168.1.20:8080/screen`.
3. Press **F11** for full screen. It is designed for 1920×1080.

The screen follows the event on its own:

| Phase | What it rotates through |
|---|---|
| Qualifying | Timing tower and current heat → qualifying table → coming up |
| Swiss rounds | Timing tower → standings → coming up |
| Knockout | Timing tower → bracket → coming up |
| Finished | Final classification and awards → bracket |

Each new result is shown for a few seconds. Banners for **Fastest run**, **Penalty** and **Crossed** appear automatically.

Use **Race Control → Screen** to:
- fix the screen on one view;
- start the **start lights** (five lights, then GO); there is also a button above each heat on the Race screen;
- show your own message, for example "Lunch until 13:00".

If the screen shows **offline**, it reconnects by itself when the Wi-Fi comes back. If it doesn't within a minute, press **F5**.

## Team pages and QR codes

Every team has a public page for phones at `/team/<race number>`. It shows the team's runs, position, points, and its next heat with an estimated time, all updating live. Public pages are read-only: nothing can be changed without the PIN.

In **Teams**, the **QR** button on each row shows that team's code. **Print QR codes** prints a sheet with one card per team, to hand out at check-in. The codes use the laptop's Wi-Fi address, so connect to the hall Wi-Fi before printing.

## Exports and printing

**Race Control → Data**:

| | What it gives you |
|---|---|
| **Every result (CSV)** | One row per car per heat: time, wall touches, penalty, total, bars, rerun, Swiss points, who entered it and when. Opens in Excel. |
| **Qualifying results** | The ranking with best white, best black and total. |
| **Pairings to pin on the wall** | Any qualifying round, Swiss round or the knockout: who races whom, on which half, at about what time. |
| **Swiss standings** | Points, wins, Buchholz, best time, halves. |
| **Final classification** | Final order and the awards. |
| **Timetable** | Both days, block by block. |

The print sheets open in a new tab. Press **Print / Save as PDF**. To get a PDF file, choose **Save as PDF** as the printer.

## Backups

**Every result is saved the moment it is confirmed.** It is written to the `data` folder on the laptop's disk, not kept in memory. On top of that, a complete backup file is written automatically:

- every time the server starts;
- after every qualifying round and when the ranking is published;
- after every Swiss round;
- after every knockout match;
- before any restore (so a restore can be undone).

They are in **`data\backups`**, named by date, time and what had just finished, for example `20261218-143205-swiss-3-complete.json`. The latest 300 are kept. **Race Control → Data → Backups** lists them.

**During every break, copy the newest backup to a USB stick:** **Data → Download a backup now** saves the current state as one file in the browser's Downloads folder. Copy that file to the stick. It is one small file (a few hundred KB) that holds everything: teams, inspection, every run, corrections, settings, the audit log, and the PIN.

## Restore on another laptop

1. On the other laptop, install Node.js and copy this folder (see [Install](#install)), then double-click **`START.bat`**.
2. Sign in with PIN **1234** (a new laptop starts empty with the default PIN).
3. **Data → Restore from a file…**, choose the backup file from the USB stick, and type **RESTORE** to confirm.
4. The app reloads. Sign in again with **the PIN from the backup** (the PIN that was in use at the event).

Everything is back exactly as it was when that backup was made: the queue, the current heat, standings and the bracket. Check the last few heats on the **Race** screen against the paper sheets and re-enter any that were raced after the backup.

To go back to an earlier moment on the same laptop, use **Restore** next to any automatic backup in **Data → Backups**.

## If the laptop crashes

**The app froze, the browser closed, or the black window was closed by mistake:**
Double-click **`START.bat`** again. Nothing is lost: every confirmed result is already on disk. Only a heat that was being typed but not confirmed with **Enter** needs to be entered again.

**Windows restarted or the battery died:**
Plug in, start the laptop, double-click **`START.bat`**. Same as above: all confirmed results are there.

**The laptop is dead or won't start:**
1. Take the second laptop.
2. If you can still get to the first laptop's disk, copy its whole `data` folder into the app folder on the second laptop, and skip to step 4. Otherwise use the newest backup file from the USB stick:
3. Follow [Restore on another laptop](#restore-on-another-laptop).
4. Start **`START.bat`** on the second laptop. Its black window shows **new addresses**. Open the new **Big screen** address on the projector laptop and press F11.
5. The QR codes already handed out point to the old laptop's address. Tell the teams the new address on the big screen (**Screen → Message**), for example "Team pages: http://192.168.1.31:8080/team/<your number>".

**The Wi-Fi went down:**
Keep racing on the organiser laptop: it does not need the network. The big screen and phones show **offline** and catch up by themselves when the Wi-Fi comes back.

## Common problems

| Problem | What to do |
|---|---|
| The black window says *Node.js is not installed* or *too old* | Install the current LTS from <https://nodejs.org> or the USB stick. |
| *Port 8080 is already in use* | The app is already running in another black window. Use that one, or close it first. |
| The big screen or phones can't connect | Both must be on the same Wi-Fi as the organiser laptop. Check that Windows allowed Node.js on private networks (Windows Security → Firewall → Allow an app). |
| Forgot the PIN | On the organiser laptop: close the black window, double-click **`RESET-PIN.bat`**, then start **`START.bat`** again. The PIN is back to **1234** and every device is signed out. This works only at that laptop, never over the network, and it is recorded in the audit log. Change the PIN again in **Settings**. |
| A result was entered wrong | Correct it on the Qualifying, Swiss or Knockout screen (**Correct**). Everything recalculates and the change is logged. |

## For developers

```
npm test                                     # all tests (unit, simulations, end-to-end)
npm run e2e                                  # only the end-to-end tests; saves screenshots/*.png
npm run export:teams                         # update the public team list from data/ (includes members' names)
npm run build:web                            # rebuild the browser version in docs/
node server/index.js --port 8090 --data data-demo
```

The end-to-end test drives the Edge (or Chrome) already installed on the laptop in headless mode, through the DevTools protocol. Nothing extra is installed. It runs a small championship through the operator screens, checks that the big screen and a team page update live, opens the timetable, data tab and every print sheet, and saves screenshots to `screenshots/`. If no Edge or Chrome is found, this test is skipped. The same test also runs on the browser version, with extra checks for saving, two tabs writing at once, full storage and restoring a backup.

**The browser version** is in `docs/`, which GitHub Pages publishes. It runs the server code from `server/` unchanged inside the page. The files in `web/` stand in for the parts of Node.js that a browser doesn't have, and the event is stored in IndexedDB. Don't edit `docs/` by hand: change the app, run `npm run build:web` and commit the result. A test fails if `docs/` is out of date. If you publish your own copy, change the repository address in `scripts/build-web.mjs`.

**To update the teams on the website:** change them in the laptop version, then run `npm run export:teams` and `npm run build:web`, and commit and push. The Teams page then shows the new list to everyone. Copies that visitors have already opened keep the teams they have.

The public list, `web/teams.json`, only has each team's number, name, code, colour, university and members' names. A test fails if another field is added, or if an e-mail address or phone number is in a name. Only publish the names of students who agreed to it. If someone wants their name removed, take it out in **Teams → Edit** and update the website as above. Their name disappears from the Teams page, but it stays in this repository's history and in copies visitors already have. Never commit other team lists, the `data/` folder or backups: they can contain private details. `.gitignore` leaves out `data/`, backups and `registered-*.csv`, but not a team list saved under another name.

Text shown in the app comes from `public/i18n/en.json`. A translation is a copy of that file in another language.

QR codes use the bundled [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) in `public/vendor/`. The browser version also uses the bundled [sql.js](https://github.com/sql-js/sql.js) 1.17.0 (MIT) in `web/vendor/`.

Stack: Node.js built-in `http` and `node:sqlite`, server-sent events, plain HTML/CSS/JS modules. There is no build step and nothing in `node_modules`. Only raw run results are stored. Every ranking is calculated from them.
