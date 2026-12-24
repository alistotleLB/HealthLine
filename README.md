<p align="center">
  <img src="build/icon.png" width="110" alt="HealthLine icon">
</p>

<h1 align="center">HealthLine</h1>

<p align="center"><b>All your blood tests in one place, and how each result changes over time.</b></p>

<p align="center">
  HealthLine is a free Windows app for your own lab reports. Drop in your reports, check what it read, and see every result on one table and one chart per test.<br>
  Your records stay on your computer. Before a doctor's visit, it makes a one-page report with what changed and your questions.
</p>

<p align="center">
  <a href="https://github.com/alistotleLB/HealthLine/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/alistotleLB/HealthLine?color=ffd21f&label=release"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-ffd21f"></a>
  <img alt="Windows 10 and 11" src="https://img.shields.io/badge/runs%20on-Windows%2010%20%7C%2011-151922">
</p>

<p align="center">
  <a href="https://github.com/alistotleLB/HealthLine/releases/latest/download/HealthLine-Setup.exe"><img alt="Download HealthLine for Windows" src="https://img.shields.io/badge/Download%20HealthLine%20for%20Windows-ffd21f?style=for-the-badge&logo=windows&logoColor=151922" height="44"></a>
</p>

<p align="center">
  Free · Windows 10 and 11 (64-bit) · <a href="#download">No-install version</a> · <a href="#questions">Questions</a>
</p>

**How to install it**

1. Click **Download HealthLine for Windows** above. Your browser saves `HealthLine-Setup.exe`.
2. Open the file. If Windows says "Windows protected your PC", click **More info**, then **Run anyway** (see [why](#download)).
3. Click **Next** through the installer, and leave **Open HealthLine** ticked on the last page.
4. HealthLine asks for your name, date of birth and sex, then shows a short tour. Click **Import reports** to add your first lab report.

HealthLine updates itself: when a new version is out, it downloads it in the background and offers **Restart to update**.

<p align="center">
  <img src="docs/img/01-latest-results.png" alt="HealthLine's Latest screen: a lab report from 28 Nov 2026 as one table, with Ferritin selected and its trend chart in the side column">
</p>
<p align="center"><sub>Latest: your newest report as one table. Each row shows where the result sits in the lab range and how it changed. The side column shows the selected test over time.</sub></p>

## Why HealthLine

Lab reports arrive as PDFs, scans and phone photos, from different labs, in different units, years apart. Comparing this year's ferritin with the one from two years ago means digging through folders and squinting at two pages.

HealthLine puts every result into one place. It reads your reports for you, but nothing counts until you have checked it against the original page, and the numbers the lab printed are never changed. Then you can see at a glance what is going up, what is going down, and what is outside the lab range, and take a clear summary to your doctor.

It was made for one person's own records, kept on one computer.

## What you can do

- **Import a report in seconds.** Drag PDF lab reports, scans or phone photos (JPG, PNG, HEIC) onto the window. HealthLine reads them on your computer, several at once. Reports already imported are refused, so nothing is counted twice.
- **Blood, urine, semen and stool tests, kept apart.** Each report is labelled with its type, and a urine result is never mixed up with the blood test of the same name.
- **Check every number against the page.** On **Review**, each result sits beside the original page, with the spot it came from outlined. Correct anything, then confirm. When a unit, number, date or name is unclear, HealthLine asks instead of guessing. Lines it couldn't read are marked, never skipped quietly.
- **See what changed.** **Latest** shows your newest report with a range bar per test, the change since last time and the rate per year. Red always comes with a word and an arrow (▲ High, ▼ Low).
- **Follow one test over the years.** Click a test to see its full history as a chart and a table. Click any point to open the page it came from. Add the target range your doctor gave you.
- **Compare like with like.** HealthLine shows the method and sample printed for a result, and doesn't compare results measured in different ways.
- **Get the corrected version.** When a lab sends an amended report, it replaces the earlier one once you confirm it, and the old one stays viewable.
- **Compare two reports side by side,** or see **All results** as one sheet: tests down the side, dates across.
- **Switch units.** Show a test in mg/dL or mmol/L; values and ranges convert together, using published conversion rules.
- **Know if a change matters.** HealthLine says when a change is bigger than the usual day-to-day variation for that test, using published figures, and works out values like non-HDL cholesterol and eGFR, showing how.
- **Keep the whole story.** The **Timeline** shows lab reports, medicines and supplements (with dose changes), weight and blood pressure, symptoms, illnesses and doctor's notes on one picture of the years.
- **Keep your documents.** Prescriptions, imaging reports and other papers on shelves in **Documents**. HealthLine reads the words in each one, so search finds them.
- **Search everything** from any screen with Ctrl+F: results, reports, medicines and the words inside your documents.
- **Get reminded to retest.** Set a retest reminder for any test; Latest tells you when one is due.
- **Prepare for your visit.** **Prepare visit report** makes a one-page PDF with your key changes, exact results, medicine changes and your questions for the doctor.
- **Never lose it.** **Settings > Backup** saves everything in one file and checks it. Automatic backups can run daily or weekly to a folder you choose. Restore on this computer or a new one.
- **Add old paper reports by hand,** with the same checks as an import.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/img/02-check-a-report.png" alt="Review screen: the original lab report page on the left with the selected value outlined, the results it read on the right with an Accept button on each row"><br><sub><b>Check a report.</b> Each result beside the page it came from. Accept or correct, then confirm.</sub></td>
    <td width="50%"><img src="docs/img/03-test-history.png" alt="Ferritin history: a chart of five results over 29 months with the lab range shaded, and the table of results underneath"><br><sub><b>Test history.</b> Every result for one test, with the lab range on each date.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/img/04-compare-reports.png" alt="Compare two reports: two report dates side by side with the change for each test"><br><sub><b>Compare two reports.</b> What changed between two dates, and what's new or missing.</sub></td>
    <td width="50%"><img src="docs/img/05-timeline.png" alt="Timeline: rows for medicines, lab reports, measurements, symptoms and documents across 2024 to 2026, with the dated list underneath"><br><sub><b>Timeline.</b> Medicines, reports, weight, symptoms and documents on one picture of the years.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/img/07-visit-report.png" alt="Prepare visit report: a checklist of key changes and results on the left, the PDF page preview on the right with a Save as PDF button"><br><sub><b>Visit report.</b> Tick what to include; the page beside the list is the PDF you save.</sub></td>
    <td width="50%"><img src="docs/img/08-documents.png" alt="Documents: shelves of prescriptions, imaging reports and blood tests, each document with its date and who it is from"><br><sub><b>Documents.</b> Your other medical papers, on shelves, searchable by what they say.</sub></td>
  </tr>
</table>

## Ask about your results (optional AI)

HealthLine works fully without AI. If you want, you can connect your own Anthropic account and ask questions about your records in plain words, such as "Which results were outside the range in the last year?" or "Which tests have I had since starting vitamin D?"

<p align="center">
  <img src="docs/img/06-ask-my-records.png" alt="Ask my records: the question &quot;Which tests were flagged more than once?&quot; answered: LDL cholesterol and vitamin D were each outside the lab range 3 times, with the date and value of each result">
</p>

- **Every answer shows its sources:** the exact results and dates behind it, which you can click.
- **It doesn't make up numbers.** Every sentence is checked against your records, and anything with a number that isn't in your results is left out. The AI never does the arithmetic; HealthLine does.
- **It explains, it doesn't diagnose.** Questions about medicines or treatment are added to your list of questions for the doctor instead.
- **It can help reading scans and photos,** and suggest which test a line is when HealthLine isn't sure. You still confirm everything.

**What you need:** an Anthropic API key. Open **Settings** (from your profile name, top right), choose Anthropic Claude, and paste your key. Anthropic charges your account a small amount per request. Your key is kept in Windows Credential Manager, never in a file.

**What is sent:** only your confirmed results, age and sex; Ask my records also sends your timeline entries and document titles. Never your name.

## Download

| File | Who it's for |
| --- | --- |
| [`HealthLine-Setup.exe`](https://github.com/alistotleLB/HealthLine/releases/latest/download/HealthLine-Setup.exe) | **Most people.** Installs HealthLine with a Start menu and desktop shortcut, and keeps it up to date. |
| [`HealthLine-Portable.exe`](https://github.com/alistotleLB/HealthLine/releases/latest/download/HealthLine-Portable.exe) | Runs without installing, for example from a USB stick. Keeps its records in a **HealthLine data** folder next to itself. It does not update itself: download the new one when you want it. |

Needs Windows 10 or 11, 64-bit. All versions are on the [Releases page](https://github.com/alistotleLB/HealthLine/releases).

**Why Windows warns you:** HealthLine isn't code-signed yet (a paid certificate), so Windows SmartScreen may say "Windows protected your PC". Click **More info**, then **Run anyway**.

## Your records stay on your computer

- Everything you add is stored on this computer, in your Windows user folder. HealthLine has no account and no cloud.
- Reports are read on your computer, offline. Only if you turn on AI does anything go to Anthropic, as described above.
- The original files and the numbers the lab printed are kept exactly as they were. Your corrections are stored beside them.
- Records are not encrypted in this version. Anyone who can sign in to your Windows account can open them, so keep your Windows account protected.
- Uninstalling HealthLine keeps your records, so they are still there if you install it again.

## Questions

**Is it free?**
Yes. HealthLine is free and open source (MIT licence). The optional AI uses your own Anthropic account, which Anthropic charges for.

**Does it tell me what's wrong with me?**
No. HealthLine shows your results clearly and says what changed. It does not diagnose or give medical advice. Talk to your doctor about your results.

**Which reports can it read?**
Lab reports in English and French: text PDFs, scanned PDFs and phone photos. It knows about 300 common tests (blood counts, cholesterol, thyroid, vitamins, hormones, urine and semen tests and more). A test it doesn't know is added under the lab's own name, never dropped. Reports written in Arabic can't be read yet; you can add those results by hand.

**What if it reads a number wrong?**
That's what Review is for. Nothing appears in your charts until you have checked it against the page and confirmed it. You can correct a result later too.

**Can I keep records for my family too?**
Yes. Open the profile menu (your name, top right) and choose **New profile…**. Each person's results stay separate, and you switch between them from the same menu.

**How do I remove a profile?**
Open the profile menu and choose **Delete profile…**. HealthLine asks first, then deletes that person's reports, results, timeline and documents. Make a backup in Settings first if you might want them back.

**How do I move to a new computer?**
Make a backup in **Settings > Backup**, copy the file over, install HealthLine on the new computer and choose **Restore from a backup** in Settings > Backup.

**Where are my records stored?**
In your Windows user folder (`%APPDATA%\HealthLine`). The portable version keeps them in **HealthLine data** next to the program.

**How do I see the tour again or check the version?**
Open **About HealthLine** from your profile name, top right. It shows your version, whether an update is ready, **See what's new** and **Take the tour again**.

## Build from source

You need Windows, Node.js and Git. Then:

```powershell
git clone https://github.com/alistotleLB/HealthLine.git
cd HealthLine
npm.cmd install
npm.cmd start
```

Tests, the project layout and how releases are made are in [docs/DEVELOPING.md](docs/DEVELOPING.md).

## Credits and licence

Created by Ali Chehade Farhat. Released under the [MIT licence](LICENSE).

Built with [Electron](https://www.electronjs.org/), [React](https://react.dev/), [PDF.js](https://mozilla.github.io/pdf.js/), [Tesseract.js](https://tesseract.projects.naptha.ai/), [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) models through [ONNX Runtime](https://onnxruntime.ai/), [Lucide](https://lucide.dev/) icons and the [Inter](https://rsms.me/inter/) typeface. All sample reports and names in the screenshots are invented.
