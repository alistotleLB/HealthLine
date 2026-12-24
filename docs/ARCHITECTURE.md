# HealthLine architecture

The short map is in `CLAUDE.md`; this file holds the detail that changes with the code. Update it in the same
commit as the code it describes.

## Reading a report (import)

```
file -> sniff type -> store the original -> readDocument (scan.ts: PDF text, or straighten + OCR)
  scans/photos, AI on:  AI rows reading (services/airead.ts) -> checks + silent OCR check -> save -> unread lines -> automatic adding
  AI off or failed:     table reader (readReport) -> cross-check -> save -> unread lines -> AI check when a key is set
                        (not when the AI reading itself was paid for and failed: AI check 'failed', Review offers it)
  text PDFs:            table reader (readReport) -> save
```

- `src/main/services/import.ts` runs one batch, one file at a time; a failure never undoes the other files.
- Memory stays bounded (A28): the open-file picker returns names and ids, not bytes (`src/main/picked.ts`); main
  reads each picked file only when the import (or the documents library) reaches it. The import stores each
  original as it registers it and reads the stored copy back when that file's turn comes, so a batch holds one
  file at a time. PNGs larger than 80 million pixels are refused from their header (`pngSize`) before decoding;
  JPEGs are limited by jpeg-js and HEIC by libheif's size before the picture is drawn; libheif's
  pictures and file are freed after each photo (the file's main picture is the one read, A44), and a scan reader that
  fails while loading releases the part it had loaded (A45). Dropped files are handed over by path like picked ones
  (`files.dropped`; one without a path is loaded in the window), and `core/file-limits.ts` checks count (50) and size
  (100 MB) first, with the words for what was left out (A40, A42). `renderer/src/lib/drop.ts` keeps the person and
  the screen of the moment of the drop (A7). In the renderer, report
  PDFs (`lib/pdf.ts`, 4) and page pictures (`SourcePage.tsx`, 24: a whole 20-page report) sit in small LRU caches (`lib/lru.ts`); an
  evicted PDF is destroyed and an evicted picture's object URL revoked.
- Page viewer (`components/SourcePage.tsx`, Review, History's source page, Documents' drawer and full view; the
  visit report preview scrolls the same way with its own small code in `VisitReportScreen.tsx`): every
  page of a report stacked in one scrolling column, like a word processor. Page sizes are read first (pdf.js
  viewports, image natural sizes) so the column has its final height before drawing; an IntersectionObserver
  draws only pages within 1.5 screens of the view and frees a canvas when its page leaves. The counter shows the
  page under a line a third of the way down (first at the top, last at the bottom); arrows and page numbers
  scroll to a page; zoom and resizing keep the same spot in view; a new outline is scrolled to once the pages
  above it have their size. `documentId` opens a Documents original through `lib/docs.ts`; `compact` is the
  drawer's preview (page count only).
- Deleting a confirmed report (A27, `services/delete-report.ts`, Review's "Delete report" in the app's own dialog):
  `store.deleteConfirmedReport` removes the report, its results (corrections, readings, duplicate answers, unread
  lines and pages go with them) and its document links in one transaction, marks AI outputs outdated and brings
  back an earlier report it replaced as an amendment (to the records if it had been confirmed, else to review).
  Its page pictures and stored original (when no other report uses it) are removed after commit, so the same file
  imports again. A pending report is still discarded with "Discard report"; its files go only after the database has
  let the report go, so a refusal leaves everything as it was.
- `src/main/extract/scan.ts` `readDocument(bytes, mime)` turns any supported file into page readings
  (`PageReading`, `src/main/extract/page.ts`): one per page, positioned text items in the page's own units.
  - Text PDFs (`pdf.ts`, pdf.js): the PDF's own text, coordinates in PDF points, no confidence (printed text is certain).
  - PDF pages without usable text are read from a picture of the page (audit A25). A page that is one plain picture
    gives that picture's own pixels; anything more (halves or strips, a one-colour mask, text drawn as shapes, a typed
    line over a scan) is drawn whole by pdf.js at the pictures' sharpness (300 dpi for text and shapes, 3200 px at
    most). It draws with `@napi-rs/canvas`, the ready-made canvas that comes with pdfjs-dist. A page is empty only when nothing
    can be seen on it. A page with typed text is still read as a picture when, beside that text and away from the page's
    head and foot, it shows four or more lines of writing (`pdf.ts` `linesBesideText`): a scanned table under a typed
    heading. When the typed text holds no result at all (`holdsResults`), two lines and a smaller picture are enough, so a
    table of one or two rows is not left out. A letterhead, logo or watermark behind printed text keeps the exact text. A picture page with a picture that cannot be decoded, or with writing in which no word is found, is failed.
  - Scanned PDF pages and photos (JPG, PNG, HEIC via
    jpeg-js, pngjs, libheif-js): straightened, then read by local OCR. Coordinates are pixels of the straightened
    page picture, which is stored as a PNG and shown on Review (boxes are fractions of it).
    libheif-js is loaded as `libheif-js/wasm-bundle.js` with the extension: the built app's dynamic `import()` uses
    Node's ESM rules, which refuse the bare subpath (vitest resolved it, so until 1.3.0 every HEIC failed only in the
    app). Stage 2's e2e imports a HEIC through the built app.

### Straightening (`src/main/extract/image/`)

Pure JS, in the main process, no native module. `decode.ts` decodes the picture; `scan.ts` fits it within 3200 px;
`straighten.ts` turns it the right way up (quarter turns), removes the small skew and, for photos of a sheet,
corrects the perspective from the page's four corners. The paper is told from the darker background by one threshold
(`findPaper`); in colour pictures, dark printed areas whose colour clearly differs from the table's colour measured on
the frame's border (a teal header band, a coloured stripe) are added back to the paper unless they reach the frame's
edge (`addColouredPrint`, 0.5.0; shadows keep the table's colour and stay cut). Each side is fitted to its outline between rough corners. When a fitted side does not follow its outline (a
shadow that cuts off a corner, h11), each side is instead the straight line through most of its outline points
(sides within about 30 degrees of the frame) and the corners are where the sides meet. The sideways test
(`looksSideways`, text lines against columns) can be fooled by a table's columns, so a page it turns is also read by
OCR as it came and the better reading wins (one extra reading, only for such pages). When OCR reads a page poorly it
is tried the other way up and sideways, each orientation once, keeping the one that reads best.

### OCR engines

| Engine | Where | Chosen by |
|---|---|---|
| PaddleOCR PP-OCRv5 mobile (detection + Latin recognition), ONNX models run by onnxruntime-web (WASM, 4 threads) | `extract/paddle.ts`, models in `resources/ocr-models/` | default |
| tesseract.js 7 (eng + fra, language data in `resources/tessdata/`) | `extract/ocr.ts` | `HEALTHLINE_OCR_ENGINE=tesseract` |

Both return words with boxes in the straightened page's pixels and a confidence 0-1; `wordsToItems` (ocr.ts)
turns them into text items whose height comes from the text line, the same for every word of a line.
Arabic pages need tesseract (the Latin recogniser cannot read Arabic script); Arabic reports are out of scope.

PaddleOCR pipeline (`paddle.ts`): detection (DB) gives a probability map, each blob becomes a rotated rectangle,
grown back by the unclip ratio; recognition (CTC) reads each rectangle cut upright at height 48; the line's
characters are grouped into words at spaces, each word's box taken from its ink. The recogniser confuses a
decimal comma and point with high confidence, so a number written with the page's less common mark gets a low
confidence (checked on Review). Model sets: `HEALTHLINE_PADDLE_MODELS=v5` (default), `server` (PP-OCRv5 server
detection, measured only), `server-rec` (server detection and server recognition, measured only), `v6`.

Options, each switchable on its own (off by default; measurements below):

| Option | What it does |
|---|---|
| `HEALTHLINE_OCR_SPLIT=1` | Tighter detection boxes (unclip 1.3) and a word is split where a plain number meets letters or a sign across a blank gap in the ink ("13.2Low", "5,9↑"). Never between digits, at a decimal mark, a dash or a comparison sign. |
| `HEALTHLINE_OCR_REREAD=1` | After the table is found, each value and unit cell is cut to its ink and read again, value cells with the decoding restricted to digits and `, . < > ≤ ≥ -`. Stored on the page (`PageReading.rereads`); where the readings differ the row gets a check ("A second, closer reading of the value gave ..."). The first reading is always the one kept. |
| `HEALTHLINE_OCR_DUAL=1` | Every OCR page is also read by the other engine (tesseract), on the same straightened picture. Both readings go through the table reader and are cross-checked (below), reader `ocr2`. |

### OCR measurements (2026-12-11, `tests/unit/extract-accuracy.test.ts`, non-Arabic samples)

Tune = 14 tune reports (160 rows; tuning allowed). Holdout = the 9 holdout reports where a table is found (86 rows;
measured only). h11 (tests printed across, a layout the reader does not handle) and h12 (no table found) are
imported with their lines to add by hand. Accuracy = rows right; "review" = right rows still sent to review.

| Set-up | Tune: missed / unflagged wrong / accuracy (scan, photo) / review | Holdout: missed / unflagged wrong / accuracy (scan, photo) / review | s/page |
|---|---|---|---|
| tesseract | 0 / 0 / 83.8% (68.8, 51.2) / 13 | 0 / 0 / 77.9% (72.7, 52.4) / 20 | 2.5 |
| paddle mobile (default) | 0 / 0 / 93.8% (93.8, 79.1) / 10 | 0 / 0 / 83.7% (75.8, 71.4) / 18 | 2.3 |
| + dual reading | 0 / 0 / 93.8% / 27 | 0 / 0 / 83.7% / 25 | 4.2 |
| + re-read cells | 0 / 0 / 93.8% / 10 | 0 / 0 / 83.7% / 21 | 2.7 |
| + word split | 0 / 0 / 95.6% (87.5, 88.4) / 5 | 0 / 3* / 83.7% / 22 | 2.5 |
| server detection | 0 / 0 / 95.0% (87.5, 86.0) / 9 | 0 / 1* / 81.4% (66.7, 76.2) / 15 | 16.4 |
| server detection + recognition | 0 / 1 / 91.3% / 21 | 1 / 0 / 69.8% / 12 | 94.7 |
| split + re-read + dual | 0 / 0 / 95.6% / 28 | 0 / 0 / 83.7% / 27 | 4.2 |

\* Printed-text differences only, no wrong number: a flag read "Low" for "▼ Low" (twice), a unit "/ µL" or "mg/ dL" with a space.
The defaults stay plain paddle mobile: no option raised holdout accuracy; word split and server detection bring
unflagged differences on the holdout; re-read caught nothing the other checks missed; dual reading is Ali's choice.

### Table reader (`src/main/extract/index.ts` `readReport`)

Pure, shared by all readers (PDF text, OCR, AI vision). `layout.ts` groups items into lines and phrases; header
lines name the columns (test, result, unit, reference, flag, previous); OCR can miss a light column name, so
columns are also named from what is printed under them. Lines below a header become rows (anchors with a value),
wrapped label and range parts join their row, headings name sections. Values are parsed without changing the
printed text; previous-column values become context rows (never results). On OCR and vision pages every row gets
reader checks: low confidence, decimals that do not match the range, a value far outside its own range, a unit
this test is never reported in, a flag that could not be read, a second reading that differs. A previous value
that a reader read but that does not make a number is kept as an unread previous value, never dropped.

Pages are looked up by their page number, never by position in the list: blank and failed pages are left out of a
reading, so page 3 may be the second entry (audit A3). A value cell holding a range or a second number ("10 - 15",
"10 -15", "10 15") is not one result: it is kept as unread text (value empty, an `unparsed` meaning issue) and
Review asks; a unit that starts with a digit ("10^9/L"), a lone "-" mark and OCR specks are not caught by this
(audit A4). On text pages, other text after the value that is neither a unit nor a flag raises a value check (OCR
and vision pages already ask through the unreadable-flag check).

### A report that imported badly (2026-12-16; invented copy in `tests/support/overprint-lab.ts`)

A Lebanese lab's text PDF showed every fix below; `tests/unit/overprint-lab.test.ts` and
`tests/e2e/overprint-lab.spec.ts` read the invented copy.

- **Doubled text** (`extract/pdf.ts` `dropOverprints`): some labs draw text twice a fraction of a point apart (faux
  bold). A second item with the same text, size and position (within 0.12 of its height, at most 0.75 pt) is dropped
  before anything else reads the page, so a range is never read as "40 - 6540 - 65".
- **No silent missing rows**: on text pages too, a line with a name and a result cell that becomes no row is kept as
  an unread row (`unreadTextLine`), between the first and last row of its page, never a comment or footer.
- **Placeholders**: "." (or "-", "·") in a unit cell means no unit; after a word result it is dropped ("Negative .").
  A word result of up to three result words ("Clear Amber") is a value.
- **Unnamed columns**: a header naming only Test, Result and Range leaves the flag and unit columns unnamed. On text
  pages `completeHeader` now names those two only (from what is printed under them: known units or placeholders,
  H/L flags), clustering only lines that have a name, so a centred section title does not merge columns. A flag
  item caught at the front of a unit cell ("H %") moves to the flag.
- **Flags on text pages**: when a report prints H/L, each row's flag must agree with its value and range; when it
  does not, Review asks (`labFlag` check). Rows on a report with no flag column are not asked.
- **Short names**: printed abbreviations are aliases (`EXTRA_ALIASES`: "Mon.", "Chol. T", "Ep. Cells"…). A joint
  name ("SGOT - AST", "Fe = Iron") is decided when every part names the same test.
- **The same lab's semen analysis** (invented copy `SEMEN_PAGES`): a clock time in the result column ("Examination
  Time 9:20") is a sample detail, never a row or an unread line; a short description with a comma ("White,
  opaque") is a word result on text pages (never a comment line); a unit printed after the value and again in the
  unit column ("3 days" | "Days") is one unit; a flag printed just before a unit ("L ml") does not stop the unit
  column being named. A result printed as a note in the name column ("Progressive Motility: 10%") becomes a row
  (`noteResult`); a note such as "Spermatids: Around 20,000,000" is never a section heading (it is offered as an
  unread line), while "Motility, Third Hour:" is. A count per field in the result cell ("10-12 / HPF") beside a
  per-millilitre unit column and range keeps its own unit; the range is shown as printed but never compared
  (`other_unit` check). A bold copy of a word may end a point later than the plain one; it is still a copy.
- **Dates**: a bare "Date:" and "Print Date:" are report dates; the collection date is then asked, with them offered.
- **One candidate**: when the only test close to a name does not fit its unit, Review says "Probably X, but the
  unit … does not fit it" instead of "could be more than one test". Sperm counts printed in full beside "million"
  ("4,800,000 million") are outside the plausible bounds and asked.

### Ranges printed as levels (`core/tiers.ts`)

Some ranges are a ladder of levels, one per line ("Desirable: < 200", "Borderline: 200 - 239", "High: >= 240").
`levelLines` moves level lines below a row into that row (a level continues the ladder: it starts where the last
ended or one printed step on; a row's own single range line is never taken). The whole list is kept as printed
(`refPrinted`, saved as Review's `printedRef`, shown line by line in Review). The working range is the one healthy
level, chosen by its name (normal, desirable, optimal, sufficiency…; a condition such as "Fasting" only for its own
test; sex or age levels never; with two conditions printed, both must hold), and only when the lab's H/L agrees with it. Otherwise no range is used and Review
asks for the normal range. Every row with levels gets a `levels` check, so Ali sees which level was used.

### Results printed as a range (`core/interval.ts`)

Microscopy counts are often printed as a range per field ("0 - 2" /HPF). Such a result is never one number: it is
saved as its printed text in `qualitative` (value empty), with its per-field unit. Nothing new is stored, so older
builds still open the data. On read (`services/history.ts` `resultInterval`) a text that is two numbers, low below
high, with a per-field unit (/HPF, /LPF, per field), becomes an interval: inside the lab range is "In range", past
it is High or Low, and crossing an end is "Partly high" or "Partly low" (an alarm, as High). The range bar draws a
bracket from end to end (`ruler.ts` `intervalRulerGeometry`). Review accepts a typed range of counts as text. On a
scan, the reading is checked against the page. No trend chart is drawn for intervals: History says so and lists
them. Every screen takes the status from `reportedStatus` and the printed ends from `interval` (`HistoryPointDetail`,
`AllResultsCell`, `CompareSide`, `VisitValue`, `SearchResultLine`), so Latest, History, All results, Compare, search, the visit report and
the AI's input can never disagree; no midpoint is ever made up.

### Dates (`services/import.ts` `resolveDate`, `services/review.ts` `answerDate`)

A printed date is kept as read, settled by the layout's remembered day/month order, or asked as a date question.
A date after today (a misread year) is never kept: it becomes a question with no choices, and of two readings only
those not after today are offered (audit A9). With no collection date printed, the collection date is asked, with
the report date as the first choice; it is never copied silently (audit A19). Until answered, the report holds a
placeholder date and confirming is blocked. In Review the date dialog offers the found dates as choices and a date box; `answerDate` accepts an offered date or any typed real date, and either way only
not after today (a question saved by an older version may still offer a later one; 1.1.1). The answer is compared with
the date each page prints (`recheckPageDates`, see "Pages of one file").

### Unread lines (N-014)

`extract/unread.ts` finds every printed line on an OCR page holding a number that no row covers (report details,
headers, footers, comments and prose left out); `services/unread.ts` stores them, Review outlines them and
confirming waits until each is added as a result or dismissed. When the table reader finds no results table on a
scan or photo, the file is still imported: a report with no rows, its details read from the page, every
number-holding line offered as an unread line, and Review says "HealthLine could not find the results table on
this page. Add each result line below, or dismiss it." A text PDF with no table still fails, as does a picture
with no line holding a number ("No results table was found in this photo.").

The check can fail (a full disk). `setLinesUnchecked` marks the report before the check starts and `refreshUnread`
clears the mark only once the lines are stored, so a failure or a stop halfway leaves it: nothing is added
automatically, Review says "HealthLine couldn't check this report for lines it missed", and the next Retry finishes the
check first, on an added report too. `ReportExtract.uncheckedPages` names the pages a stopped Retry left, so reading
another page never clears the mark without them.

A line Ali adds is matched like a read row (`matchLine`): the nearest heading above it (`core/sample.ts`
`headingSample`), the samples the whole report names and the unit on the line. When the report names urine, semen or
stool and no heading says which sample the line is, a blood test is offered, never decided. Pages of another person or day
are left out (`pagesOfOthers`); a line on such a page goes by that page alone. It also gets its page's
questions (`pageQuestions`).

### Pages of one file (whose they are, and which sample)

- **Two people in one file** (`core/patient.ts`, `extract/index.ts` `readPagePatients`): each page's patient is read
  only from beside a label ("Patient:", "Date of birth:"), so a doctor's name never counts, and kept in
  `ReportExtract.pagePatients`. `services/review.ts` `otherPeople` lists the pages printed for someone who is neither
  page 1's patient nor the profile (different birth dates, or a different name; a scan's one-letter slip counts as the
  same person only when the birth dates agree). Review warns with the page and the name, confirming asks, and nothing is
  added automatically.
- **One name, two people** (`core/patient.ts`): "Jr", "Sr", "II" on one side only is another person (`nameFits`), and a
  name another profile fits at least as well is asked about (`rivalProfile`). A printed birth date that is this
  profile's settles both. A printed initial ("Alex J. Smith") counts for the profile whose name it makes fit better, never
  against a relative's. A middle name or a missing family name nobody else here has asks nothing.
- **What a page prints about itself** is stored (`ReportExtract.pagePatients`, `pageDates`) and turned into questions in
  one place, `services/review.ts` `pageQuestions`: for rows of an import, of a Retry, from the AI check and from unread
  lines. `recheckPageDates` asks again once the collection date is answered or found. The date he was asked about never
  counts against the page that prints it. Reports saved without `pageDates` have them read from their stored pages.
- **Another person's or day's page says nothing about the report** (`import.ts` `lookAt`, `foreignPages`, `ownFacts`): its
  rows are kept and asked about, but the fasting note, decimal style, sample, patient, number, lab and dates come only
  from a reading of the report's own pages, at import and at Retry.
- **Pages read later by Retry** get the facts printed on the whole report (title, sample, fasting note, patient, dates):
  `aiFirstReport(..., whole)`. Page 2 of a urine report is filed the same whether it was read at once or later. When
  the page that names the sample is the one recovered, `rematchSamples` (`services/review.ts`) matches the blood tests
  saved before it again, never one Ali chose or one that prints its own blood sample; a row that changes has to be
  accepted again, and one already in the records leaves them until then (`store.reopenResult`).
- **Stopping halfway:** the batch file's report id and remaining failed pages are saved in the same transaction as the
  report and its pages, so Retry continues instead of taking the file for a copy or adding a page twice.

### Cross-check (`src/main/extract/compare.ts`, `extract/report.ts`)

`crossCheck(shown, second, pages, reader)` pairs rows of two readings of the same pages (by page, current or
previous column, label, then printed order). Fields that differ become `readers_disagree` issues with the second
reading in `otherReading`; rows only one reading found get `read_by_one`. The shown text is always the first
reading's. The second reading is either the AI vision model (`services/aicheck.ts`, reader `vision`, run after
import when a key is set; it replaces any earlier cross-check) or, with `HEALTHLINE_OCR_DUAL=1`, the other local
OCR engine (reader `ocr2`). With no second reading, OCR rows are marked read once.

### AI-first reading of scans and photos (N-018, `services/airead.ts`)

When the AI is on (a key in Settings, or the stand-in in tests), every scanned or photographed page is read by the
AI rows reading below; it is the reading. OCR, already run by readDocument, stays silent: it gives the report
details (lab, patient, dates, accession; `detailsOf`), the patient lines blanked before sending, and the loose
check of each row (`ai/ocr-check.ts` `ocrCheck`: OCR does not show the AI's value, comparator or unit on that line
-> a "check" issue, never named as OCR). When OCR clearly reads (confidence >= `CLEAR`) a different number or
comparator in the value's own box, the row is always doubted, even if the AI's number appears elsewhere on the line
as the previous result or a range bound (audit A2, 2026-12-13). `extract/index.ts` `checkReadRows` gives each AI row the table reader's
checks (test match, unit, range, plausibility, decimals, flag; "?" anywhere is a check). Printed-text pages of a
mixed PDF keep the PDF text reader's rows. Any failure (AI off, offline, bad answer, no rows) returns null and the
import keeps the OCR path exactly as before (`HEALTHLINE_AI_STANDIN_ROWS=off` makes the stand-in refuse, for
tests of that path). AI-first reports store `extract.aiFirst`, AI check state `done` and rows read by `vision`;
"Check with AI" (the old cross-check) never runs on them. The N-014 unread-line check runs on them too (audit A6):
printed lines with a number that no AI row (current or previous) covers are stored and outlined on Review, so a row
or a whole page the model missed is never silently left out.

AI spend is bounded (audit A17): a file of more than `MAX_PAGES` (20, `services/import.ts`) pages is refused
before its first page is read, with a plain per-file message (the reader reports the page count first; import
aborts it there). When the model was asked at least once and its reading still cannot be used (a page failed,
offline, a bad answer, no current rows), `aiFirstReport` reports it through `onMiss`: import keeps the OCR reading
but does not start the paid AI cross-check; it records the AI check as `failed` (`not_run` when the key was turned
off) with a plain sentence, and Review offers "Check with AI". AI off before anything was sent still runs the
cross-check as before (it costs nothing then). `aicheck.ts` `runAiCheck` runs one check per report at a time: a
second request while one runs (Review's "Check with AI" during import's own check) joins the running one.

Report details (0.4.1, `airead.ts` `mergeDetails`): the same AI call also returns `details` (lab name, collected,
reported), each copied exactly as printed; the birth date and name are painted out and never asked for. HealthLine's
own parser (`core/parse` `parseDate`) reads the model's dates; `aiPrintedDate` refuses one that is a birth date, in
the future, before 1950, or a date printed over an earlier-results column, and turns a clear-looking copy of a date
the page prints ambiguously (`ambiguousDatesOn`, "03/09/2025") back into that ambiguous date. `mergeDate`: only one
reader has a date -> that one; both agree on a day -> the OCR reading (so an ambiguous date stays ambiguous and the
lab's remembered format still settles it); they disagree -> a disputed PrintedDate (`disputed`, both readings) that
`resolveDate` always asks about, each option carrying the reading that gives it (`DateQuestion.options[].printed`,
stored in options_json, so older builds still open the file); answering it learns no date format. Lab name: the
model's copy of the heading wins over OCR (OCR garbles letter case on photos) unless it is not sensible ("?", fewer
than 3 letters). When page 1 is printed PDF text, its details are exact and the model only fills gaps. The stand-in
returns no details.

### Automatic adding (N-018, `services/autoadd.ts`)

After an AI-first import, a row is clear when it has a test, a value and no issue of any kind. If the report
itself needs no answer (not someone else's, a patient name or birth date read at all, no unanswered unread lines,
no date to choose, not an amendment, no possible duplicate, no missing pages: `holdReason`; the patient and
unread-line holds came from audit A7 and A6), the report is confirmed with only its clear rows (`store.confirmReportRows`);
flagged rows stay `pending` inside the confirmed report ("waiting"), listed on Latest's waiting list
(`listReportsWithWaitingRows`), and Review adds them once checked ("Add checked rows", `confirmWaitingRows`).
Otherwise the report waits whole with its clear rows already accepted. Every row can be corrected or removed
(`review.removeRow`). Charts and AI still read only confirmed rows of confirmed reports (`confirmedResults`).

### AI rows reading (`src/main/ai/vision-rows.ts`)

`visionReadRows` sends one straightened page, redacted by `vision.ts` `redactPng` and then scaled to the size the
model reads (`sentImageSize`: Claude 4.7+ tier, 2576 px edge, 4784 visual tokens), and asks for one JSON row per
printed value (section, label, value, unit, range, flag, current/previous column with its date, row and value boxes
in pixels of the sent image, stored as 0-1000). `parseRowsJson` is strict (any malformed row fails the page);
`rowsToExtracted` keeps the printed text and parses numbers with `core/parse` (decimal style from the whole report, audit A5). The
opt-in real-API measurement is `tests/unit/ai-rows-real.test.ts` (`HEALTHLINE_REAL_AI=1`, skipped otherwise); it
scores with `tests/unit/accuracy-score.ts`, the scorer shared with `extract-accuracy.test.ts`.

Blanking (`vision.ts` `redactionBoxes`): before any page image goes to the model, every line printing the patient's
name, birth date, a personal label or an international phone number ("+961 3 123 456", 1.1.2) is painted white. OCR words are grouped into phrases (neighbours on one text
line, small gaps), then into lines along the page's text slope (`lineSlope`, +-10 degrees) with a band of half a
line height that never grows, so one line cannot chain down a table. A label may start any phrase of the line
("Dossier n° ... M. Rami HADDAD"). Each painted box is about one text line tall: a tilted line is painted in runs
plus narrow steps that follow the slope, and a box that would still cover a word of an unpainted line is replaced by
the line's own word boxes. A page still sideways (most words taller than wide) is worked with x and y swapped.
Report-date columns (0.4.1, `reportDatePhrase`): on a painted line printing the patient beside the report's dates in
separate columns ("CLIENT Rami Haddad ... OBTAINED Nov 20, 2026 09:12"), a column that prints a date and nothing
personal (no name word, no birth date or birth year, no personal label, not the value of a label just before it) stays
visible, so the model can read the collection and report dates. Only when the patient's birth date is known; with no
birth date to tell it apart, the whole line is painted as before. The rest of the line is painted in runs.
Last guard (`vision.ts` `verifyPngBlanked`, used by both AI readings: `visionReadRows` through `verifyBlanked`, and
"Check with AI" `visionRead` since audit A14): the exact image to send is read again by local OCR; any word still
printing the name, a birth-date line, and (1.1.2, `stillPersonal`) every line the first pass's rules would paint on
this new reading (personal labels, the value under a label, phone numbers) is painted and the image read again (up
to two rounds). It runs even when the profile has no name or birth date. `vision-redaction.test.ts` also checks that
this final pass never makes a result value unreadable that the first pass left readable. If it cannot be
made clean, or OCR cannot read it, the page is not sent (VisionError, "could not be prepared"; the OCR path takes
over, or Check with AI fails with that message). It caught Latin "(Nour Haddad)" on the Arabic photo h05.
Checked on every scanned and photographed sample, h11 sideways and tilted included
(`tests/unit/vision-redaction.test.ts`): OCR of the image actually sent finds no name or birth date, and no truth
value is painted over.

### Numbers, ranges and plausibility: one of each (audit A1, A21, A32; 2026-12-13)

- `core/parse.ts` reads every number and range. Printed text uses the report's own decimal style (`decimalComma`
  true, false or null = unknown). `parseRange` is the only range reader (closed ranges, `<`, `<=`, `=<`, `≤`, `⩽`,
  their `>` twins, "up to", "inf. à", "inférieure ou égal à", "sup. à", "above", Arabic words). A second comparator after the first ("> <40") is refused, never guessed (1.1.1).
- Typed text (Review corrections, hand entry and its live preview, personal targets) goes through
  `readTypedNumber`, `readTypedRange` and `readTypedLimit` (`typed: true`). HealthLine shows numbers with a point,
  so a typed point is always a decimal point. A number that could be read two ways is asked about in a plain
  sentence, never guessed: "1,200" when the report's style is unknown, "1.250" on a decimal-comma report.
- Review: a typed value equal to the value Review shows (`isShownValue`, comparing with `core/format` `fmtValue`),
  or a range equal to the printed range, is "unchanged" and stores no correction, so Enter on the filled box keeps
  the reading (the "keep the shown reading" record still applies where readers disagreed).
- `core/plausibility.ts` is the only plausibility table (import, hand entry and Review's recheck). Unit spellings
  with superscript powers ("10³/µL") read as 10^3. A unit the table does not list gets a listed unit's bounds
  converted by `core/units.ts`. Review rechecks the value as it stands (formatted), not the printed text.
- `core/review-rules.ts` `needsChecking` / `aiTestOpen`: the one "row still needs checking" rule, used by main
  (confirm, counts) and the Review screen's "to accept" count. A check-level issue is cleared only by correcting
  its own field (correcting the flag leaves a check on the value open: audit A18).
- `core/calc.ts` `refStrictness`: range words mean the same as signs ("below / less than / under 5.7" exclude 5.7
  like "< 5.7"; "above / over / more than" like "> 40"); "up to", "max", "at least", "min" include the bound (A20).
  Brackets and colons ("(<5)", "Below: 5") read the same. It is the one place this is decided: statuses, converted
  range texts, `rateConcern` and the words on screen (`format.ts` `limitWords`: "below 5" / "up to 5") all ask it.
- `core/chart.ts` `tickText` labels every chart's gridlines with as many decimals as the step needs, up to 10 (A10).

### What keeps wrong data out (audit of 1.4.0, `tests/unit/audit-import.test.ts`)
- **Units (A4):** `ocr-check.ts` `unitOnLine` compares whole units, so "g/L" is not found inside "mg/L",
  and "/uL" not after "10^3", "10 ^ 3" or "K", joined or a word of its own; the result itself ("103") is never the
  power. The unit must be the one beside the result (`unitOfResult`): with another unit between them, "g/L" farther
  along the line does not vouch for "mg/L" at the result. When a unit stands right after the result, one before it belongs
  to the result before it. A lab flag may stand between a result and its power of ten ("6.1 H 10^3 /uL").
- **Ranges of counts (A28):** `ocrCheck` compares both ends of "4-8" /HPF at the result's own place, and doubts a single
  number the AI gives where a range is printed; the lab range beside
  it proves nothing. The dash and second end may be read as words of their own. Any other number read at the value's place
  is a doubt too.
- **Decimal style (A5):** `core/parse.ts` `decimalStyleOf` decides once per report. A separator before exactly three digits
  is no evidence ("248.000", "1,250"). With no evidence, or with both styles on one report, `unclearPrintedNumber` rows
  wait on Review. "0.125" is always a decimal. Retry weighs the style already settled with what the new pages print
  (`decimalEvidence`): both styles leave none, and saved numbers that can be read two ways wait again. When a recovered
  page settles the style, `import.ts` `rereadDecimals` reads the earlier rows again. A number that means something else
  now waits with the question, also when it was already added (`store.rereadNumbers`); typed values are left alone. Value
  and range are asked about separately (`parse.ts` `rereadAs`), so correcting one never settles the other. In a mixed PDF
  the printed-text pages count for the style too, and their unclear numbers are asked about when it turns out otherwise.
- **Saved by 1.4.0 (`store.recheckSavedRows`, at every start):** a "0.125" stored as 125, or a range read that way
  (`core/parse.ts` `valueMisreadBy140`, `rangeMisreadBy140`: only when the stored number is exactly that misreading and
  was not typed), is read again and waits with a question; so does a result whose sample contradicts its test. A report
  saved without a style whose "0,125" shows it writes commas gets that style, once, and its "1,250" read as 1250 is asked
  about (`recheckSavedStyle`). The same check runs when deleting a report brings a replaced one back.
- **Whose report (A6):** automatic adding needs `core/patient.ts` `printedForPerson` (a birth date
  that can mean only one day, or two whole words of the name; a family name alone is no proof). A
  page naming someone who can't be compared (another alphabet, no birth date) also waits (V3).
- **Accepting (A8, A27, A35):** a row without a value never counts as accepted (`core/review-rules.ts` `hasNoValue`); a
  new warning after a correction cancels the acceptance, and shows on a result already added; left-out duplicates are not
  counted or asked about (`waitingRows`, shared by main and the screen).
- **Corrections (A29, A34):** a number replaces a word and the other way round. Value warnings only the page reader could
  give stay until the value itself is corrected.
- **Retry (A9, A30, A38):** `batch.ts` `stillReading` blocks confirming while pages are read. An added report can still be
  retried (from Review: `retryBatchId`); its new rows wait on it. `withPageChecks` compares each page's own date
  (`ExtractedReport.pageCollected`, on import too) and, on an added report, the page's patient. Its question (issue kind
  `other_page`) is answered only by accepting the row, never by correcting its value. "01/02/2025" on a page is one day once
  an answer, or the lab's earlier reports, say which number is the day (`daysInOrder`). A date only the AI could read on a
  page counts too, and a scan without a results table is compared in the same way (`noTableReport`). Unread lines are looked for on the
  recovered pages of an added report as well (`refreshUnread` `pages`), and such a report is listed as waiting while a line
  is unanswered. "Clear from list" forgets the import but keeps what a report misses (`dismissBatch`, setting
  `import-cleared.<id>`), also when the last Retry was cut off or failed, so Review still offers Retry. A report whose printed
  lines were never checked is checked then. A fasting note found late is filled in.
- **Test changed by a later page (A31):** an accepted row that `rematchSamples` moves to another test asks about it. It
  looks at rows again when the report names a urine, semen or stool sample, and when a row's own heading or sample, read
  now, does ("URINE", "Specimen: Urine").
- **Duplicates (A32, A36):** rows waiting on an added report are compared again. When the first copy is deleted, replaced
  or changed, the row left out because of it waits again and says why (`store.reopenLeftOut`, A11).
- **Reprints (A37):** the lab flag counts when deciding whether a report is the same one again; the list of changes names a
  changed range or flag. A critical mark (`H*`, `HH`) is never a plain H, and a known other method or sample makes it a new
  reading; one that prints neither says nothing. While the saved report's date is open, only the same printed date (or the
  same possible days) makes it a repeat (`identicalReport`).
- **Sample against test (A26):** a row whose own printed sample contradicts its test ("Creatinine", Sample: Urine) is
  matched again as if the sample stood over it, else asked (`extract/index.ts` `matchBySample`, `core/sample.ts`
  `sampleContradicts`); doubts about the printed number itself stay. Typing the sample on Review asks the same and takes an
  added result out of the records. Accepting is not enough for such a row (`ReviewRow.wrongSample`): the test or the
  sample must change ("Keep as its own test" always works). An AI suggestion from another sample is dropped
  (`suggestionFits`), also a urine, semen or stool one under a heading that names blood.
- **Tests not settled yet (A55):** `core/review-rules.ts` `possibleTests` decides which calculations a waiting row holds up;
  a test the AI only suggested counts with every other candidate.
- **Method and sample (A26, `core/method.ts`, `extract/row-details.ts`, `tests/unit/row-details.test.ts`):** read from the
  page beside the rows, never from the model: a Method or Sample column (`layout.ts` kinds `method`/`specimen`: whole name
  only, never enough to make a line a header, left out of the layout key), a "Method: ..." / "Specimen: ..." line beside or
  under a row or over a group, or a method in brackets after the name. One line under the last of several rows could stand
  for all of them, so nothing is recorded. A sample printed once for the report goes only to tests measured in it. Saved as
  printed in `results.method`/`specimen`, shown under the test's name on Review and correctable there (fields `method` and
  `specimen` of `review.correct`, history kept); the selected row offers to add them when neither was read. `methodKey`/`specimenKey` decide what is a KNOWN difference
  (spellings, OCR slips, general words such as "Immunoassay" and "Blood" never split a history); every screen and the AI
  input use them.
- **Batches (A39, A41, A80):** an error while closing a batch never leaves the app busy; Retry's outcomes name their file by
  index; the import list shows only the person on screen.

## Tests, units and labs (Stage 3)

### Catalogue (`src/main/db/catalogue.ts`)

About 300 blood and urine tests, one identity each, English and French aliases. Seeded at every start
(`store.seedCatalogue`: tests upserted, aliases only added, never moved or removed, so an alias must never move from
one test to another in the file). A LOINC code is stored only when `tools/catalogue/verify-loinc.mjs` found it in
LOINC (NLM Clinical Table Search Service) with a long common name matching the test; then `loincVerified` is true.

### Matching a printed name (`src/core/match.ts`, `ai/test-match.ts`, `services/import.ts`)

Sample kinds (N-033, `src/core/sample.ts`): every catalogue test has a specimen (serum, plasma, whole blood, urine,
semen, stool, other). Each row's sample comes from, in order: its label ("Protein (urine)", "Sperm concentration"),
its section heading ("Urinalysis", "Spermogramme"; a blood heading such as "Haematology" means no other sample), a
heading for part of an examination ("Microscopic examination": the report's one named non-blood sample, else
"unsure"), then the report itself (`reportSamplesOf`: a title such as "Semen analysis", "ECBU", "Stool examination",
used for unmarked rows only when the report has no blood parts). The reader builds the report text line by line
(its `allText` runs columns together). In a urine, semen or stool row only that sample's tests can be decided; a
blood test is never decided there (asked instead), and a urine or semen test is never decided without its sample.
The report label ("Blood test", "Urine test", "Semen analysis", "Blood and urine tests") is worked out from the
specimens of the report's matched tests (`store.reportSamples`), never stored, so correcting a row's test corrects
the label. Shown on Latest's masthead, Review's caption and the Timeline's report entries.

%/absolute twins (`lymphocytes-pct` / `-abs`…): the unit decides, and only a readable one (`unitKind`: %, a count
per volume, none, or unreadable). An unreadable unit ("H %") offers both; a remembered lab alias that the unit
contradicts is asked again; a corrected unit that does not fit the chosen twin raises a Review check
(`unitContradictsTwin`).

1. `matchTest` decides only when certain (lab alias, exact name, printed qualifier, same words); otherwise it returns
   candidates. Fasting vs random glucose is decided only by the printed qualifier or the report's fasting marker.
2. No candidate at all: the row becomes the lab's **own test** (N-020) at save time (`store.ensureOwnTest`: tests row
   with `origin = 'own'`, category "Other tests", named as printed; one per printed name, case and accents aside, so
   the same name from any lab joins one series). Own-test rows are clear and are added automatically like any other.
3. Candidates, AI on: `withTestSuggestions` sends only the printed names, units and section headings (no values or
   patient details) with the catalogue's ids and names in one call (`suggestTests`). The answer is a suggestion:
   the row is saved with that test pre-selected and an `unknown_test` check ("Probably X (suggested by AI)"), so it
   waits for Ali's accept; accepting and adding it teaches the lab the alias (`learnsAlias`). The model saying no
   test fits makes an own test. Glucose fasting/random is never asked of the model, and a pick of either is dropped.
   The stand-in answers HealthLine's first candidate. AI off or failing: rows wait with HealthLine's candidates.
4. Review's test list: suggestion and candidates, "Keep as its own test" (`OWN_TEST`), then every test by category.
   History of an own test offers "Same as" a known test: `store.mergeOwnTest` moves its results, display unit and
   aliases, retest reminder and personal target, teaches each lab its printed name, and removes the own test. Where
   the known test already has a reminder or target for that profile, the known test's is kept and the moved one
   dropped. The own test stays while another profile still has results, a reminder or a target on it (A26).
   Own tests no result uses are pruned when a row or a report is removed.

### Units (`src/core/units.ts`, `conversion-rules.ts`, `docs/CONVERSIONS.md`)

Rule table version 2: plain scaling, mass-molar rules (PubChem masses), valence rules for mEq/L, the HbA1c
equations, enzyme IU/L = U/L and U/L to ukat/L for the tests in `ENZYME_TESTS` only, and documented refusals
(`NO_RULES`: Lp(a), prolactin, insulin) whose error says why. Every rule cites its source in the rule and in
CONVERSIONS.md.

**High / Low / In range** always comes from the result as reported: `history.reportedStatus(r)` runs `rangeStatus`
on its own value, unit and range, unrounded. Latest, history, All results, Compare, findings (via history), the AI
input and the visit report all use it, never the converted value and range, which are rounded for display (fasting
glucose 101 mg/dL against 70 - 100 is high, yet in mmol/L both round to 5.6). Drawing follows the status:
`core/ruler.ts` `drawnValue` places a value that reaches an edge only by rounding just beyond it (charts:
`EDGE_NUDGE`, 1.5% of the height; ruler: half of `MIN_OUT_SHARE`, the middle of the red zone), or on it for an in-range value rounded past it; the ruler and both trend charts use it
(TrendChart only for points whose range is the one drawn).

### Lab names (N-020, `core/labs.ts`, `services/labs.ts`)

A report is filed under `store.labFor(printed)`: a spelling Ali edited or merged (`lab_names`), else a known lab with
the same key (`labKey`: case, accents, punctuation aside), else the printed name. A new name close to a known lab
(`closeLab`: shares its distinctive words, generic words like "laboratory" or "medical" ignored) stores
`extract.labQuestion`; Review and Latest ask "Is X the same lab as Y?" once (`answerLab`; "different" is kept in
`lab_pairs_distinct`). Editing the name (`renameLab`) renames the lab on every report, its aliases and layouts, keeps
each report's printed name in `extract.printedLabName`, and maps the old spelling to the new name. "Unknown lab" is
never one lab: an edit changes that report only. `listLabAliases` also lists each lab's aliases under its other
printed spellings, so the reader finds them whatever the report prints.

## History, comparison and calculations (Stage 4)

Formulas, sources and rules: `docs/CALCULATIONS.md`.
- `src/core/derived.ts`: calculated values (eGFR, non-HDL, Friedewald LDL, TG/HDL, HOMA-IR, AST/ALT, transferrin
  saturation, corrected calcium, anion gap), pure and unit-tested. `src/main/services/derived.ts` turns them into
  result-shaped records per report (`calc:<testId>:<reportId>`) so Latest, history, All results, Compare and the AI
  input treat them like results. Calculated series are kept apart from lab-printed ones (N-021); their history key
  is `calc:<testId>`.
- `src/core/variation.ts`: EFLM within-person variation and the log-normal change limit; `src/core/unusual.ts`:
  baseline and decimal-slip/outlier checks. `src/main/services/insight.ts` turns them into sentences.
- One answer everywhere (audit A15, A16, A51, A53, A55), in `services/history.ts` and `services/derived.ts`:
  `exactChange`/`shownChange` (percentage and verdict from unrounded values, judged in `variation.ts` `judgeUnit`),
  `segmentsOf` (which results can be compared), `derivedOf` (calculated records; none from a test with a second row
  still to be checked on that report, a row whose test is not settled counting for every test it may be; the inputs'
  methods and samples travel with the value; `store.calculationsMayChange` marks AI wording outdated when such a row
  comes, goes or is answered, A20) and `calcUnit` (saved choice, else the unit of the newest record). Latest,
  History, All results, Compare, findings, the visit report and the AI summary input use these; don't work them out again.
- `renderer/src/lib/latestStale.ts`: History marks Latest stale after a unit change or a joined test; Latest reloads
  when it opens.
- `src/main/services/sheets.ts`: All results (cumulative sheet) and Compare two reports view models.
- `src/main/services/history.ts`: history points carry segment (a known method/specimen change breaks the line),
  change, verdict and unusual; personal target ranges (migration 10, `personal_targets`) via `history.setTarget`. A limit left untouched keeps its stored value; one typed as the same shown number takes it too, so rounding between units never turns the range around.
- e2e: `HEALTHLINE_APP_OUT=<folder>` runs the specs against a build in another folder
  (`npx electron-vite build --outDir out-x`), so parallel work does not share `out/`.

## AI features (Stage 5)

The app computes; the model only words. Every model output is saved in `ai_outputs` with date, model and exact
input, and is marked outdated when confirmed data changes (`store.markAiOutdated`).
- `src/core/findings.ts`: the patterns HealthLine finds itself (repeated out of range, sustained change, shift from
  the first result beyond the EFLM limit, one unusual result), each with result ids, count and months. "In a row"
  counts reports, not rows; the latest result's own status is passed on (`outOfRange.latest`), never assumed.
  Two results of the latest report outside the range are never "one unusual result", here and in the AI input.
  `src/main/services/findings.ts` builds them per test (display units) with HealthLine's own sentence.
- `src/main/ai/result-tokens.ts` (audit A18): the model never types a result's value, unit, lab range, status or
  change. It writes a placeholder with the result's id (`[value:ID]`, `[status:ID]`, `[range:ID]`, `[date:ID]`,
  `[change:ID]`; Ask also `[change_from_first:ID]`, the report summary `[rate:ID]`) and `fillAndCheck` writes it from
  the exact input. The answer schemas are unchanged: placeholders sit inside the sentence text. The rules for the
  model are `PLACEHOLDER_RULES`, part of every prompt. A sentence is dropped when:
  - a placeholder is unknown, has nothing to fill in, stands beside another test's name, or is followed by another unit;
  - a typed number is not a date HealthLine gave, a count of the test it is said of, the person's age, or a dose or
    measurement of a cited timeline entry with its own unit;
  - its parts do not belong together (`claim-binding.ts`, second round of A18). The sentence is cut into clauses, each
    about one result: value, status, range and date must be that result's, in placeholders and in words. A range is
    never the result; "latest", "now" and a present-tense "is" need the test's newest result by full collection time
    (`Records.latestTime`; `newerResultExists` and `latestResultAt` say when the input does not hold it), "first",
    "previous" and "highest" theirs. "Rose", "a fall", "higher than" and `[change:ID]` must fit the two results
    compared (`FactChange.from`), and those must be in one comparison group (`Fact.group`, from History's segments);
  - any word in it is not known (third round, 24 Dec 2026). The rule is turned round: it is not a list of forbidden
    wording. `Binding` recognises each claim (status, direction, size, how often, count, date, comparison, "always",
    "still", "both"), proves it from the records and ticks off its words (`used`). Every word left over must be in
    `PLAIN`, words that claim nothing (`PLAIN_ENTRY` in a sentence about a timeline entry, `ASKING` inside "worth
    asking your doctor about...", `QUESTION` in a doctor question ending in "?"). So "doubled", "slightly", "stable",
    a test that is not in the input, a second unit or a diagnosis drops the sentence, and HealthLine's own wording is
    used. To let a new wording through, add its check there; never add a claim word to `PLAIN`. Counts belong to the
    test they are said of (`Records.counts`, `streaks`, `stretches`: "over 5 results and 29 months"), "always" and
    "never" need every result (`Records.partial`: not all are here). `tests/unit/ai-claims.test.ts` puts the same
    sentences through Ask, a summary, a review and a question: add a "dropped" and a "kept" case with each change.
    Wordings that say which results are meant are proven too (after the real run of 24 Dec 2026;
    `tests/unit/ai-claims-pairs.test.ts`). `settle` proves a phrase and takes it out before the rest is checked as if it
    stood alone: "between your last two reports" (the newest result and the one just before it, nothing left out; with no
    test named also the last two of all reports, `Records.reportDays`, known only in Ask) and "in 2025, the year before
    your latest ferritin result" (that result cited). "Since your first LDL result on <date>" needs the very first
    result, not the first comparable one (`firstOn`). "3 reports in a row over 12 months" is one run, with the months of
    that run (`Records.runSpans`). "A question for your doctor could be: what might explain ..." may be followed only by
    a list of proven changes and statuses, so nothing is given as a cause. "Next" and "between those two results" point
    to another sentence, which may have been dropped, so they are not let through;
    After the fourth review (24 Dec 2026, `tests/unit/ai-claims-round5.test.ts`: each fault in several wordings):
    - "Is", "shows" or no verb at all is said of today, so of the newest result, unless the clause gives its day or role
      (`ofItsTime`). "Since", "compared with" and "higher than" run up to the newest result, unless the sentence gives the
      later date or value (`upToNow`). "Between your last two" checks every "rose" and "fell" against those two only.
    - "First and latest were X and Y" needs one of each, in the order named (`firstAndLatest`).
    - The lab's flag must be on every result the sentence gives (`flags`).
    - Reports and results are counted apart (`countsOf`): two results of one report are one report. "In a row" takes no
      total ("3 of 5 in a row" is dropped).
    - "Before" and "after" a day leave out the day itself; "since" takes it in (`inOrder`).
    - "Calculated" is said only of a value HealthLine worked out; "using" and "based on" another test are dropped, and
      "blood" needs a blood test (`provenance`).
    - A dose belongs to the entry named beside it and must be the one taken then (`doseOf`, `EntryFacts.spans`); "you take"
      needs every medicine it names to be taken now (`timeline`).
    - A short form that is another catalogue test's name is not learnt ("TSH" from "TSH receptor antibodies", `addName`).
    - A dash before a number drops the sentence. The age may be said only as "you are 42", never of an earlier day; in a
      report summary only of that report's day.
  - it gives medical advice (`advice.ts` `givesAdvice`, audit A58), sentence by sentence, also softened ("you may want
    to stop", "it might help to") and also when it cites a result. "Ask your doctor about..." is let through. In a
    doctor question only a statement counts (`statesAdvice`): the question itself may be about stopping something.
  A doctor's note is not a claim about results: its words prove nothing (`addEntry` gets no detail for it). "A note from
  <who wrote it> on <its day> says ..." is let through when the rest gives whole sentences of the note, and HealthLine then
  shows the whole note word for word instead of the model's report (`quoteNote`). A note that itself advises on
  treatment or gives a cause is dropped (`checkAnswer`).
  The real model's 34 sentences of that run are kept as fixtures in `tests/unit/ai-replay.test.ts`: it shows, without a
  paid call, which of them the checks still keep (32).
  Used by Explain this report (`service.ts summaryRecords`, `checkClaims`), Review my history and Questions for my
  doctor (`stage5.ts findingRecords`: only that finding's evidence and counts; HealthLine's own wording repeated word
  for word passes) and Ask my records (`askRecords`). A result a placeholder points to is added to the evidence.
  A calculated value in a summary (`[value:egfr]`) cites the results it rests on.
- `src/main/ai/guard.ts`: the older number guard, still used for the visit report's AI wording. Digits inside ids and keys never count (audit A57).
- A change smaller than the shown values can tell (5.6 and 5.6 mmol/L, exactly 1% apart) has amount 0 and its exact
  percentage: `[change:ID]` then says "rose by 1%", never "did not change" (audit A16).
- In a report summary each history names its own result (`currentResultId`), and only that one gets its change and rate:
  a report can hold a test more than once (audit A16, A51).
- Saved wording and versions (`saved.ts`): the saved input holds a schema and version. An output with another version
  than this HealthLine's was checked by older rules, so it counts as outdated everywhere, and the doctor's report uses
  HealthLine's own sentence, and Latest says so too. Raise `SUMMARY_INPUT_VERSION`, `STAGE5_PROMPT_VERSION` and `ASK_PROMPT_VERSION` whenever
  the checks get stricter.
- The lab's critical flags always open a report summary in HealthLine's own words (audit A56).
- Stale data: doctor questions are not added when results changed while the model was writing (A59). Deleting a report
  deletes every saved AI output whose input, evidence or text holds one of its ids, and an answer being written
  meanwhile is not saved (`store.reportDeletions`, A60). Doctor questions the AI drafted from the deleted report or
  result go too (`deleteAiDraftsUsing`), each matched to its own finding (the key names its results), whatever the
  row's status is now; questions the person wrote or edited stay. When a shared output is deleted, the part of the
  draft questions that stay is kept (`partOf`), without anything of the deleted report.
- Untouched AI draft questions (`services/questions.ts listQuestions`, read by the list and the doctor's report): the
  draft is shown only while its output has this HealthLine's version and its finding still says what it said then
  (`findingsNow`). Otherwise HealthLine's own question without values stands in its place, not marked as AI. The
  stored draft is not changed, so it comes back if the results do. The AI gets the same list as `existingQuestions`.
- After a failed call `ai.status()` keeps reporting it, but no screen blocks on it: `canTryAi`, `failureToShow` (A23).
- The API key (`credentials.ts`): stored in Windows Credential Manager through a PowerShell call. The AI service
  wraps that store in `CachedCredentialStore` (audit A16): the first status check or call reads it once, and the
  answer (key or no key) is kept in the main process's memory only, never written, logged or sent to the renderer.
  Saving or removing the key in Settings updates it; a failed read is not kept (the next check asks again); a key
  changed outside HealthLine is seen after a restart. `ai.status()` went from about 330-370 ms per call (a PowerShell
  start and C# compile each time) to about 0 ms after the first, measured with no key stored.
- `src/main/ai/stage5.ts`: prompts, output schemas, input builders and checkers for Review my history, Questions for
  my doctor and Ask my records. `stage5-service.ts` calls the model through the one interface and saves outputs.
- Ask my records: input is every confirmed result grouped by test (display units, counts) plus findings; a
  follow-up adds up to 3 `earlier` exchanges (the renderer sends their answer ids; only the profile's own `ask`
  outputs are used). Numbers in `earlier` are not allowed by the guard. The exact-value table under an answer is
  built by HealthLine from the cited ids (`tableFor`), never typed by the model.
- Ask my records and the timeline (0.11.0, input/prompt version `ASK_PROMPT_VERSION` 3): the input also holds
  `timeline` = every Timeline entry except lab reports (their results are already given by test), oldest first, with
  the Timeline's own entry keys as `entryId`, plus each medicine's doses and the entry ids of its start/dose/stop.
  Document titles and kinds only, never their text. A sentence may cite result ids and entry ids; `checkAnswer`
  splits them into `resultIds` and `entryKeys` and drops a sentence citing an unknown id. The answer carries the
  cited entries (`AskAnswer.entries`), shown as chips that open `#/timeline/<key>`. The prompt allows timing
  ("after you started") but never a cause. Any change to the timeline or documents marks only `ask` outputs outdated
  (`AI_KINDS_USING_TIMELINE` in services/timeline.ts, checked against `ASK_KIND` by a unit test); Explain this report,
  Review my history and Questions do not use the timeline yet. Answers saved before 0.11.0 load with no entries.
- HealthLine's own changes in Ask my records (1.2.0, `ASK_PROMPT_VERSION` 4): every result row carries
  `changeFromPrevious` (the history screen's own `change`, from the previous point of the same segment) and, from the
  second exact result on, `changeFromFirst` (`insight.ts baselineChange` within the segment) with `firstComparable`
  (its result id, date, results and months). Each change object holds only `by` (signed, display unit, rounded like
  the screens) and `percent` (from exact values, rounded as `fmtPct` shows it: whole number, halves away from zero,
  one decimal below 1%; `changeInput`), which `[change:ID]` and `[change_from_first:ID]` write out. No change across a known change of method or sample type, and none for a bounded
  value ("<0.01"): the prompt then says HealthLine gives no change. Why: real-API run 2026-12-14, "how much has my LDL
  gone up?" got no number because the model rightly refuses to subtract.
- "Can't answer" (`checkAnswer`): always one fixed sentence of HealthLine, never the model's, which has no result to be
  checked against: `CANT_ADVISE` when the question or the model's sentence is about advice, a medicine or a diagnosis,
  else `CANT_ANSWER`. Cited sentences that pass the checks may follow it.
- Comparison groups and times in the Ask input (`ASK_PROMPT_VERSION` 7): `comparisonGroup` on each result when a test has
  more than one (a known change of sample type or method), `collectedAt` when two results of a test share a day.
- `src/main/services/questions.ts` + migration 11 `doctor_questions`: the ordered questions list; an AI draft
  becomes the person's text once edited.
- Screens: `AskScreen.tsx` (`#/ask`, chat, conversation kept per profile while the app is open) and
  `VisitScreen.tsx` (`#/visit`, findings + questions). Styles in `styles/ask.css`.
- The stand-in model (`providers.ts standInStage5`) answers all three deterministically for tests.

- Ask input size (audit A64): one build reads the database once per test (`readOnce`); a request over
  `MAX_ASK_CHARS` drops the oldest results and entries first (`olderResultsLeftOut`, `AskAnswer.olderLeftOut`, said
  under the answer). "Today" is the computer's own day (A63). The table under an answer has no row limit (A62).
- Late answers: conversations live in `lib/conversations.ts`, outside the screen (A61); the summary panel's state
  carries its report's key and ignores answers for another (`lib/summaryPanel.ts`, A24).

## Loading a screen (audit V4, `renderer/src/lib/turns.ts`)
Latest, History, Compare and All results load through `useTurns().run`: when a newer load starts (another person, test or
report), the answer of the older one is dropped, however late it comes. `lib/loadActive.ts` holds the first screen's load.
A new screen that isn't remounted by a `key` with the profile id must load the same way.

## Timeline (Stage 6, direction B "Lanes")

- Dates are whole days (`yyyy-mm-dd`) in the person's own calendar; `src/core/days.ts` does all day arithmetic in
  UTC on the strings, so no time zone can move a day. Lab reports join the timeline on the day part of
  `collected_at` as written.
- Medicines and supplements (`medicines` + `medicine_spans`): one span per dose. A dose change ends the open span
  the day before and opens a new one; `ends_on` is the last day taken, NULL = still taking. Spans never overlap
  (checked in `services/timeline.ts`, never trusted from the renderer).
- Typed measurements (`measurements`, N-024): weight kg, blood pressure mmHg (two values), pulse beats/min,
  temperature °C. One fixed unit each, so nothing is converted. `src/core/measurements.ts` parses what was typed
  (decimal comma allowed) and refuses values outside wide typing-slip bounds; they are not clinical ranges and
  never flag anything.
- Symptoms, illnesses and doctor's notes use `timeline_events` (migration 1); a note has no end date.
- `services/timeline.ts buildTimeline` makes the whole `TimelineView` (entries newest first, lanes data, axis
  range); every change returns it again. Lab report counts use confirmed results only, with `rangeStatus`.
- Screens: `TimelineScreen.tsx` (`#/timeline`: lanes SVG with a yellow cursor + list; selecting in either moves
  both), `MeasurementScreen.tsx` via `MeasurementPage` (`#/measurement/<kind>`), dialogs in
  `components/TimelineDialogs.tsx`. Test history charts can show medicine and illness events
  (`HistoryChart` `events`, choice kept in localStorage `healthline.chartEvents`).
- Demo profile (tests only): `tests/support/demo.ts addDemoTimeline` adds the invented timeline entries.
- Documents join the timeline as their own kind (`doc:<id>` entries and a Documents lane, shown only when there are
  documents). A linked document shows on the entry it is linked to (`TimelineEntry.docs`); for a medicine, on its
  row (start, dose change or stop) nearest the document's date.
- Not yet: timeline events in the AI input (done 0.11.0); reminders are on Latest (see Retest reminders).

## Documents library (Stage 6 part 2, direction B "Shelves")

- `documents` (migration 13) is apart from `source_files`, so one file can be both a lab report and a document. A
  document is unique per profile by SHA-256; the original is written byte-for-byte to `<dataDir>/files/` (same
  `writeOriginal` as imports). Kinds (blood_test, prescription, imaging, visit_note, other; blood_test added in
  0.14.0) are checked in `services/documents.ts`, not by the schema, so more can be added without a migration. A
  blood test kept here is the paper only; its results come in through Import.
- Suggested date (0.14.0, Ali: "Suggest a date"): the Add dialog calls `documents.suggestDate(file)` for each file;
  main reads the text with the same reader and `src/core/docdate.ts` picks the date: a date after a word such as
  Date/Dated/Le first, otherwise the first one; birthdays, expiry and next-appointment dates, future dates and
  either-way dates (04/05/2025) are skipped unless another date on the page shows the order. The reading is kept
  (by SHA-256, newest 50) so a file is read once, whether it is suggested or added first; suggestions and documents
  share one queue, suggestions first (A43). A date the person chose is never replaced.
- Text for search only (BUILD.md s2: no structured rows): `readDocumentText` runs the import's `readDocument`
  (pdf.js text for text pages, straightening + PaddleOCR for scans and photos) and joins each page's lines into
  `document_pages` (one row per page, source 'text' or 'ocr'). The first 100 pages are read; later ones are listed as
  not read (A42). Reading runs in the background, one document at a
  time (a promise queue); `text_state` is reading / read / no_text / failed, with failed pages kept.
  `saveDocumentText` writes nothing for a document removed meanwhile. Documents still 'reading' when the app
  closed are read again at start (`recoverDocuments`). If saving the text fails, the document is marked failed (and if
  even that fails it stays 'reading' for the next start); a queued reading never ends as an unhandled rejection. The
  renderer hears `documents:changed` when one finishes.
- Links (`document_links`) point at a confirmed lab report, a medicine, a measurement or a symptom/illness/note
  of the same profile (`linkTargetProfile`). Removing that item removes its links (store delete methods);
  listing skips any link whose item is gone.
- Removing a document, discarding or deleting a report (with its page pictures) and clearing an import all go through
  `documents.ts` `deleteWithFiles` (audit A68): inside the transaction that deletes its row (cascading its text and links) the
  stored files are only renamed to `<name>.deleting`; they are deleted after the commit. A file Windows refuses to move
  keeps everything; a failed commit puts the files back; a deletion cut off in between is settled at the next start
  (`recoverDocuments`): a file the database still names comes back, any other goes. Deleting a profile
  commits first and deletes its files afterwards.
- Whose item it is (audit V1): every documents, timeline and doctor-question call that names only an item goes
  through `requireActiveItem` (`profile-check.ts`) and is refused when the item is not the active profile's, as
  Review's are. The screens are keyed by profile; a link to an item the person doesn't have says so (`notHereText`).
- Search (`src/core/search.ts`, pure): case and accents ignored, every word typed must appear across the title,
  kind, from, note, file name and text; a text match returns the page and a short excerpt in the original text.
  The same functions serve the search across everything (below).
- HEIC photos are converted to PNG on the fly for viewing (`documentOriginal` `view`); the stored file stays HEIC.
- Screen: `DocumentsScreen.tsx` (`#/documents`, `#/documents/<id>` selects one): shelves of cards with real
  first-page thumbnails (`lib/docs.ts`, pdf.js in the renderer), a drawer with the pages (scrolling preview), details, text state,
  links and actions; dialogs in `components/DocumentDialogs.tsx`. While it is open, files dropped on the window are
  added as documents, with the kind of the shelf they were dropped on (App's drop handler reads `data-doc-kind`).
- Demo profile (tests only): `tests/support/demo-documents.ts` writes four invented text PDFs (its own small PDF
  writer `textPdf`), with their text stored as read and links to the demo timeline.

## Search across everything (Stage 6 part 3; Ali 2026-12-13 "Both")

- `services/search.ts` `searchEverything(profileId, query)` builds a `SearchView` of three groups (results, timeline,
  documents), each at most `SEARCH_GROUP_LIMIT` (50) hits with its true `total`. Nothing is indexed: every search
  reads the store (confirmed results, confirmed reports, `buildTimeline`, document text) and runs the pure functions
  in `src/core/search.ts`. No new table, so removing an item removes it from search at once (BUILD.md s6).
- Matching rules (`core/search.ts`): case and accents ignored; every word must appear in one item; figures stay
  whole at a word's edges ("160" and "160mg" never find 1160mg, "20/80" never finds 120/80, "16" never finds 16.0;
  "4,1" is one number and finds 4.1). `foldText` folds the whole string at once (fast; ~8 ms for 3 MB of document
  text); the per-character map (`fold`) is built only for excerpts and marks. `markWords` marks a word where it
  starts a word, and inside other words only when it never starts one. `dayWords` lives here too.
- Results: only `store.confirmedResults` (confirmed results on confirmed reports). One hit per test (or per
  unmatched printed name), listing up to 3 matching results newest first, in their own stored unit (corrections
  included) with their range status. A result matches when every word is in it or its report AND at least one word
  is its own (test name, aliases, category, printed name, value as stored and, only while it still says the same
  number, as printed, unit, note, specimen, method, "high"/"low"/"in range"); so a lab name or a date alone lists lab
  reports, never every test on them, and a corrected 400 -> 140 is found by 140 only.
  Lab reports match on lab name, place, "lab report", "added by hand" and their dates. Calculated series
  (`calc:`) are not searched.
- Dates are searchable as typed in several ways (`dayWords`: 2025-05-12, 12 May 2025, 12 December 2025,
  12/05/2025, 12.05.2025).
- Timeline: one hit per medicine, only when one of its rows (start, dose change or stop) with the medicine's note
  holds every word, so a dose and a year never match from two rows; it opens the oldest such row; a measurement kind whose every measurement matches ("weight") is one hit that opens its chart, otherwise
  one hit per measurement; one hit per symptom, illness and doctor's note, with an excerpt of the details.
- Documents: `searchDocuments` (its details now include the document's date in the `dayWords` forms), with page
  and excerpt; `documentsReading` counts documents whose
  text is still being read.
- Where a hit opens (`SearchOpen`): `#/history/<testId>`, `#/review/<reportId>` (also for a test outside the
  catalogue), `#/timeline/<entry key>` (TimelineScreen `focusKey` selects, scrolls to and focuses that row),
  `#/measurement/<kind>`, `#/documents/<id>`. A timeline entry that has gone since says so ("That entry is no
  longer on your timeline.") instead of passing the first row off as it.
- Screen: `SearchScreen.tsx` (`#/search`, `#/search/<words>`), styles in `search.css`. The list fills in 120 ms
  after typing stops; an older answer never replaces a newer one. The address is kept with `replaceState` (no
  history entry per letter), so Back from an opened item returns to the same list. Arrow keys move between the box
  and the rows, Enter opens the first row only of a list made for the words now typed, Escape clears. It re-runs when a document finishes reading.
- Header (`Header.tsx` `HeaderSearch`): a 200 px box at 1600 px and wider, a magnifier button below that (the
  header must stay one row at 1440; nav items went from 14 to 12 px padding for it). The first letter typed in the
  box opens the Search page; later letters typed before it has opened replace the address (`location.replace`)
  and the page adopts them, so no keystroke is lost. Hidden on the Search page. Ctrl+F (App) opens Search from any
  screen, or returns to its box; it does nothing while a dialog is open.
  Alt+Left / Alt+Right (App, 1.3.0) are history back/forward over the hash routes, with the same exceptions, and
  not when a screen already used the key (`defaultPrevented`, e.g. Review's field keys). Leaving Review by any route
  reloads the other screens' data, because Remove on an automatically added report changes confirmed results.
  Leaving Add by hand (audit A22): App's `leave` (`lib/leaving.ts`) wraps every way out (top bar links, search, Ctrl+F,
  switching, New or Delete profile, Settings, Alt+Left/Right, the mouse's back and forward buttons, the screen's own
  Back) and shows "Leave without saving?" while the screen's `registerUnsavedWork` check says something is typed.
  Closing the window (X, Alt+F4) goes through it too: `main/close-guard.ts` holds the close, asks the page
  (`app:closeAsked`) and closes on its answer. The page also tells main whenever something typed starts or stops being unsaved (`watchUnsavedWork`,
  `app:unsavedWork`). No answer within 3 s with nothing typed, a crashed page, quitting ("Restart to
  update") and a Windows shutdown close without asking. With something typed a slow page is waited for; if it has not
  answered 30 s after the first try, closing the window again closes it; a page loaded again is asked afresh. The Alt menu (`setMenu` in `main/index.ts`) holds text size and
  full screen only: Electron's default one could reload or quit past the question.
  Review's "Is this report yours?" shows the printed birth date as a date when it was read unambiguously
  (`dobIso`), otherwise exactly as printed (it used to format the printed text as if it were ISO: "1 Jan 0").

## Visit report (Stage 6 part 5; Ali N-028, direction A "Checklist beside page")

- Screen `#/visit/report` (`renderer/src/screens/VisitReportScreen.tsx`), opened by "Prepare visit report" on Before your
  visit. Left: date range (presets "Since last visit", "12 months", "All", or two dates) and a checklist of key changes,
  results by test, medicine changes and questions. Right: the PDF itself, drawn with pdf.js, every page in one scrolling
  column (the column scrolls in wide windows, the window in narrow ones, where the page counter and arrows stay pinned
  above the pages); the counter follows the page a third of the way down the visible part.
- Data (`main/services/visit.ts` `buildVisitData`): every confirmed result per series exactly as All results shows it
  (`sheets.ts` `seriesOf`/`shown`: display unit by verified rule, else its own unit; calculated series `calc:<test>`
  marked); findings from `historyReview` (the AI wording only while current, else HealthLine's own sentence; AI lines
  get a `*` and a note in the PDF); medicine and supplement starts, dose changes and stops from the Timeline; the
  questions list. "Since last visit" = the newest doctor's note or visit-note document dated before today.
- Accuracy rules (from the Codex review): a value's High/Low flag is worked out from the result as reported
  (`reportedStatus`, as on every screen; see Units); with no range in the value's unit the printed range and the lab's own flag ("Lab: H") are shown;
  a critical lab mark is always printed, on older values too, and ticks the test by default; the AI
  wording of a finding is used only if every number in it belongs to that finding (`aiWordingFits`), because the
  Stage 5 review guard pools numbers across findings; untouched AI-drafted questions get a `*` and "Drafted by AI";
  two reports on one day show their collection times in the column heading.
- Picking (`core/visit.ts`, pure, unit-tested): items whose day is inside the range (a finding by its newest result);
  tests in a key change or outside the lab range listed first and ticked by default (every test when none is); one
  column per confirmed report, at most 4 per table, newest table first ("Earlier results" after); a test printed twice
  on one report shows both values; each row's range and flag are its newest value's in that table. Changing the range
  resets the ticks for that range; question ticks are kept.
- Values never come from the renderer: it sends only the range and the ticked ids (`visit.preview` / `visit.save`);
  main rebuilds the data, picks and renders `services/visit-html.ts` (escaped text, CSP with no script), prints it in a
  hidden sandboxed window with no preload (`main/visit-pdf.ts`, `printToPDF` A4, one print at a time, window destroyed
  after each), with Inter embedded from `@fontsource/inter` and the footer "Values as reported by the lab. Calculated
  values marked. This report does not diagnose." plus "Page x of y". Save goes through the native save dialog
  (`showOverwriteConfirmation`); the screen then says what was saved and offers "Show in folder" (the last saved file
  only). Nothing ticked: Save is off. Save writes the previewed PDF itself, byte for byte (`previewVisitPdf` keeps the
  newest one), and is off until the preview was made from the ticks on screen (`lib/visitPreview.ts` `visitCanSave`).
  A preview that a newer one replaced before its turn is not printed; `PdfSlot` closes every PDF no longer shown.
- Shared formatting (`fmtValue`, `unitLabel`, `rangeText`) moved to `core/format.ts` so the PDF prints values exactly
  like the screens; `renderer/src/lib/format.ts` re-exports them.
- Tests: `tests/unit/visit.test.ts`; `tests/e2e/stage6-visit-report.spec.ts` saves two PDFs (the save dialog is answered
  by replacing `dialog.showSaveDialog` in the test) and reads their text back with pdf.js.

## Retest reminders (Stage 6 part 6; Ali N-024 "Inside the app only", N-028 direction A "Strip on Latest")

- One reminder per test per profile (`retest_reminders`, migration 14): either every N months (1-60) or on one date.
  Nothing about the due date or state is stored: `services/reminders.ts listReminders` works them out each time from
  the rule and the confirmed results (`store.confirmedResults`, so pending reports and hand results waiting for
  review don't count; hand-entered confirmed results do). Removing or discarding a result moves a reminder back.
- Rules and words in `core/reminders.ts` (pure, unit-tested, also used by the renderer for the live "Next due"):
  every N months = newest confirmed result's day + N months (a missing day becomes the month's last: 31 Aug + 6 =
  28/29 Feb); with no result yet, from the day it was set (`set_on`). A dated reminder is done once a confirmed result
  was collected after `since_day` = the later of the newest result known and the day it was saved (so a result already
  known, or one drawn the same day, doesn't count). States: overdue (due before today), soon (today to +30 days),
  later, done. Today is `services/timeline.ts today()` (`HEALTHLINE_TODAY` in tests); the view carries it.
- Checks in main (`checkRule`): whole months 1-60, a real date from today up to 10 years ahead, a catalogue or own
  test (never `calc:` series or unmatched rows), an existing profile.
- Screens (`components/Reminders.tsx`, `styles/reminders.css`): the strip above the Latest table ("2 tests due: ...",
  overdue first, at most 3 named, hidden when nothing is due) with See reminders; a tag under the test's name in the
  table ("Retest overdue" / "Retest due soon", clock icon, amber `--due`), never in the lab-flag column (N-028); in
  the side column a "Retest reminder" row that opens the editor below it (Every N months / On a date, Next due as you
  type, Save, Cancel, Remove reminder; Escape cancels); "Next retest: ..." at the foot of the side column; the "Retest
  reminders" dialog lists every reminder (due first) with Change in place. Every change reloads Latest, and so does
  using the window again on a new day (or a 5-minute check), so "due tomorrow" can't go stale overnight. Focus stays
  in the list when an editor closes; if the link that opened the list is gone, `Dialog` `fallbackFocus` puts focus on
  the side column's reminder row.
- Changing only the months of a repeating reminder keeps its `set_on` (the base when the test has no result), so
  re-saving can't clear an overdue reminder; a new reminder or a change of kind starts from the day it is saved.
- `LatestView.reminders` replaced `nextRetest`. Joining an own test keeps one reminder (the joined test's wins).
- Tests: `tests/unit/reminders.test.ts`, `tests/e2e/stage6-reminders.spec.ts` (demo profile, today 10 Feb 2027).

## Possible duplicates and amendments (services/duplicates.ts, amend.ts)

- **Duplicate answers follow the row:** a "keep both" / "skip new" answer (`duplicate_answers`) is about the row as it was then. While the report waits for review, `store.correctResult` forgets the row's answer when its value, comparator, unit, qualitative text or test changes, and `setReportDate` / `updateReportHeader` forget every answer of the report when its collection date changes (`forgetPendingDuplicateAnswers`). The question is asked again if it still applies, so a "skip new" can never leave a corrected row out of the record without a question on screen. The same happens when the *existing* result an answer was about is corrected, or its report's collection date changes (1.1.1, Codex review). Answers on confirmed reports are kept as the record.
- **Two amendments of one report:** both imported before either is confirmed point at the same original. Confirming one (`confirmReport` / `confirmReportRows`, `applyAmendment`, inside the transaction) supersedes the original and keeps only one confirmed amendment: the later-issued one by printed report date; with no dates to tell them apart, the one confirmed now. The other stays viewable, superseded. Rows of another amendment of the same original are not asked about as possible duplicates.
- **Choosing the version that stays (audit of 1.4.0, A1):** `applyAmendment` picks the winner across the whole family
  before it changes any status. A report counts as an amendment by its own "amended" mark (`extract.amended`) or its
  link, because one imported without its original has no link. A later-issued amendment still waiting for review is
  never retired by an older one; on one day the printed time decides. Every replaced report goes through `store.supersede`, which also forgets the
  duplicate answers other waiting reports gave about its rows (A11).
- **The report number alone replaces nothing (A2):** labs reuse numbers, so `planAmendment` links two reports only when
  both name the same lab and both have one and the same settled collection day (`settledDay`: none while its question is
  open). Two fitting reports the person called different leave it to them as well. An unread lab or an open date only asks: `ReportExtract.amendQuestion` is saved and Review asks "Same report /
  Different reports" (`answerAmendQuestion`); it blocks confirming and automatic adding until answered.
  `store.openAmendQuestion` is the one test of whether it is still open, for Review and the waiting list.
- **An answer holds for good:** it is kept in `ReportExtract.amendAnswers` and read from either report. "Different reports"
  covers the other versions of both (`store.keptApart`) and passes to the heir when a report is deleted; the app never
  links them. `planAgain` is the one way a saved report is planned again (a date answered, Retry, a dropped link).
- **Links from 1.4.0:** that version linked by number and lab alone. `dropWrongLinks` runs before Review, confirming,
  answering, discarding and deleting: a waiting amendment linked to a report of another or an open day, or of a lab that
  is another or was not read, is unlinked and asked about, unless the person said they are one report.
- **Retry plans amendments again (A10):** `mergeHeader` runs `planAgain` whenever recovered pages change the
  report's facts, also when the number was already known, and stores an original superseded when its amendment is confirmed. On a
  report already added it does the same (`store.settleAmendment` keeps one version), unless the recovered page is someone
  else's or another day's.
- **Deleting or discarding a report in the middle (A3):** `keepFamilyLinked` links the reports that amended it to what
  it amended (or to the first of them), so the family still keeps exactly one confirmed report. A question still open about
  the deleted report goes on about the one that takes its place. An
  original imported after its amendments goes under the first of them, so deleting them all brings it back.
  `restoreAfterDelete` serves deleting and discarding, and never leaves a family with replaced versions only.
- **Amendment families (1.1.1, Codex review):** an amendment imported after another was confirmed points at that amendment, so links can chain (original <- A, original <- B, B <- C). `store.amendmentFamily` follows the links both ways; `applyAmendment` keeps one confirmed report per family (an amendment beats the original; then the later report date; with no dates, the one confirmed now), and `findDuplicates` leaves the whole family out. `deleteConfirmedReport` (`restoreAfterDelete`) brings back the best report that had been confirmed: another amendment first (later report date, then last confirmed), else the original; with none, the replaced report waits for review again. Deleting a report also deletes its saved AI explanations (`ai_outputs.report_id`), so later backups don't carry its values.
- **Identical report:** same lab, accession, collection day, amended flag and the same printed rows, paired one to one: name, value, unit, reference range, flag, and method and sample where both print them (`identicalReport`; a date the lab's remembered format settles counts as settled; units and ranges compared ignoring spacing, case and dash style, so a scan of a PDF still matches). A reprint that corrects only units or ranges is imported, not refused.

## Backup and restore (Stage 7 part 1)

- **Files:** `services/backup.ts` does the work with every path passed in (unit-tested in plain Node, `tests/unit/backup.test.ts`); `backup-main.ts` is the Electron side (native save/open/folder dialogs, File Explorer, the hourly timer, restart); `ipc.ts` registers `backup:*`; UI in `renderer/src/screens/BackupSettings.tsx` (Settings > Backup).
- **Format** (`.hlbackup`, format 1): gzip (node:zlib, streamed) of `HLBACKUP` + format (uint32 LE) + manifest length (uint32 LE) + manifest JSON + entry bytes in manifest order. Manifest: app version, schema version, created at, profiles with confirmed-result and document counts, the row count of every table, entries `{name, size, sha256}`, `missingFiles` (names of stored files that were missing: an incomplete backup) and, for automatic ones, `copyId`; the last two are absent in backups made by 1.4.0 or earlier, and older versions ignore them. Entries: `healthline.db` (a `VACUUM INTO` copy, never the live file) then the files under `files/` as `files/<relative path>`, except ones HealthLine named itself that nothing in the database refers to (left over from a deletion Windows refused, audit A71; a finished import whose report was deleted doesn't count, and deleting the original clears the import's path) and `.hlbackup` files. Nothing else: the AI key stays in Credential Manager and is not backed up (the screen says so). A newer format number is refused.
- **Checked before success:** written to `<name>.part`, read back from disk (every entry's size and sha256, `PRAGMA integrity_check` on the database copy opened read-only, schema version and every table's row count against the manifest), then renamed. Any failure deletes the part file and the screen says what went wrong. Stored files the database points at (originals in `source_files` and `documents`, page pictures in `report_pages`) that are missing from `files/` (looked for by their exact place in it, not by name in some other folder) don't stop the backup: their names come back as `missingFiles` and Settings says which ones are not in it (`shared/backup-words.ts`; the automatic backup line says the same).
- **Restore:** the chosen file is checked the same way while it is unpacked into `<dataDir>/restore-incoming` (same drive, so the swap is a rename). Each unpacked file is read back from disk and must match its checksum; a failed write stops the restore with nothing changed (audit A20). The counts and the missing originals shown before restoring come from the unpacked database, not from the manifest (audit A70); only confirmed results of confirmed reports count. Entry names are limited to `healthline.db` and `files/...` with no `..`. A schema newer than this build knows (`latestSchemaVersion()`: the migrations applied to an in-memory database) is refused; an older one is migrated by the normal open. The renderer gets a token and a summary for the app's own confirm dialog; on "Replace and restore" a "Before restore …" backup of the current data is saved in `<dataDir> safety backups` beside the data folder (newest 5 kept), the store is closed, the current database (+ -wal/-shm) and `files/` move to `<dataDir>/restore-previous`, the backup's move in, a `swap-done` marker is written, and the old copies are deleted. A failure midway moves everything back (the marker is removed first: one that could not be flushed must not make the roll back take the swap for finished; if it cannot be removed the swap is complete, and stands); a crash midway is undone by `recoverInterruptedRestore` before the store opens on the next start (`getStore` in ipc.ts). From the moment the store closes until the restart (about 1.5 s) every IPC handler is refused with `HealthLine is restarting...` (`restart-guard.ts`, applied by the `handle` wrapper in `ipc.ts`), so the screen never shows a closed-database error. Then `app.relaunch()` + `app.exit(0)` (tests set `HEALTHLINE_TEST_NO_RELAUNCH=1` to exit without restarting). Chromium's own files in userData are never touched.
- **Safety rules (review fixes):** the staged database is opened and migrated (`migrateStaged`, journal mode DELETE, integrity check) before the swap, so a backup that can't be brought up to date is refused with nothing changed. The `.part` file, the staged database and files and the `swap-done` marker are fsynced before they are read back or renamed. Unpacking is refused when the manifest's total is over 100x the file size (floor 64 MB; originals barely compress, the database about 3-10x) or over the data drive's free space less 200 MB. Rollback moves the backup's items to `restore-discard` before moving the kept ones back and deletes them last. If `restore-previous` (without `swap-done`) is still there after recovery, `recoverInterruptedRestore` throws `RestoreRecoveryError`: index.ts shows the app's own message window (`startup-problem.ts`) and opens no database and no automatic backups. The same window reports a portable data folder that can't be written. The restart after a restore uses `PORTABLE_EXECUTABLE_FILE` as execPath in the portable build.
- **Automatic backups:** settings keys `backup.frequency` (off/daily/weekly), `backup.folder` (null = `Documents\HealthLine backups`, created when first used), `backup.lastAuto` (JSON: at, ok, fileName, message) and `backup.lastAutoSavedAt`. Due after 23 hours (daily) or 7 days less an hour (weekly) since the last saved one; checked 15 s after start, every hour, and straight away when turned on or the folder changes. A chosen folder that is missing (an unplugged drive) is never created: Settings shows "Last automatic backup: couldn't save, the folder isn't there". After choosing another folder the first backup there is due at once (`backup.newFolder`, audit A72). A folder inside the data folder is refused, for backups by hand too (audit A69); one chosen earlier still works, with a warning. After each saved one, `pruneBackups` deletes this copy's own files named `HealthLine automatic backup YYYY-MM-DD HHMM[ (n)].hlbackup` beyond the newest 5, but always keeps its last complete one (audit A21). A backup is only deleted when a newer one was read back whole and found good (and one that may be complete only when that newer one is complete): the backup just written counts, as `writeBackup` has just checked it; any other is read in full first, so a damaged body or a missing `missingFiles` (1.4.0 or earlier) is never taken for complete. "Its own" means the manifest's `copyId` equals `<dataDir>/backup-copy-id`, a random mark kept outside the database so a restore can't hand it over (audit A67); automatic backups without a mark (1.4.0 or earlier) or not readable are never deleted. Nothing else in the folder is touched. One backup or restore runs at a time.
- **Restore waits for background work:** choosing a backup to restore, starting the restore, and an automatic backup are refused while an import (or Retry) or document reading is running (`services/busy.ts`: `anyImportRunning` in batch.ts, `documentsBeingRead` in documents.ts). Settings shows "Wait for the import to finish, then restore." The restore checks again after saving the safety copy, right before the database is closed, so an import started meanwhile can't fall between the safety copy and the swap. Work that started *and finished* while the copy was being saved is caught by `databaseWrites` (SQLite `total_changes()`, compared before and after the copy): the restore stops with "Choose Restore again" and nothing changed (1.1.1, Codex review). An automatic backup that finds work running tries again at the next hourly check.

## Updates, About, What's new and the tour (0.15.0; Ali 2026-12-13: About direction C "Header status", tour direction A "Spotlight")

- **Updates** (`src/main/updater.ts`): electron-updater against GitHub Releases of alistotleLB/HealthLine
  (`electron-builder.yml` `publish`; the installed app reads `app-update.yml`). Checks 4 s after start, downloads in
  the background (`autoDownload`), installs on "Restart to update" (`quitAndInstall(true, true)`: silent, then opens
  again) or when HealthLine is closed with an update downloaded. Every state change is sent on `updates:changed`;
  states are in `UpdateState` (shared/types.ts). Any failure reads "Couldn't check for updates..." with Try again; a
  failure after the download keeps the ready update. The portable exe (`PORTABLE_EXECUTABLE_DIR`) and an unpackaged
  copy report 'unsupported' and never contact GitHub. Release notes arrive as HTML or markdown and become plain items
  (`core/release.ts` `releaseNoteItems`). `HEALTHLINE_UPDATE_STANDIN=up-to-date|ready|downloading|error|portable`
  plays a fixed sequence for tests (ignored when packaged); its Restart sets `globalThis.healthlineRestartRequested`
  instead of quitting. `HEALTHLINE_UPDATE_DEV_CONFIG=<app-update.yml>` runs the real electron-updater unpackaged
  against that feed (e2e serves one on localhost). electron-updater must be imported statically: its `autoUpdater` is
  a lazy getter that a dynamic `import()` returns as undefined. A restore holds a downloaded update
  (`holdUpdateInstall`) so it doesn't install on the restore's exit. Restart is one press at a time (a second
  `quitAndInstall` would start a second installer); an error re-allows it. "Restart to update" asks first while Add
  by hand holds unsaved typing (`registerUnsavedWork` in lib/updates.ts).
- **Version and changelog** (`src/main/intro.ts`): the version comes from package.json; when not packaged it is read
  from the project folder, because `electron out/main/index.js` (the e2e tests) makes Electron report its own
  version. `CHANGELOG.md` ships inside the app (`files`) and is parsed by `core/release.ts` `parseChangelog`.
- **What opens on start** (`core/release.ts` `introToShow`, `intro.ts` `decideIntro`, settings `app.lastSeenVersion`
  and `app.tourDone`): no version recorded and no profile = fresh install = the tour; no version but a profile = data
  from before 0.15.0 = What's new for this version only; an older recorded version = What's new for every version
  since (up to 3). The version is recorded when the renderer asks, so each shows once; closing early never brings it
  back. `HEALTHLINE_SKIP_INTRO=1` (set by tests/e2e/helpers.ts unless a test passes '0') shows and records nothing.
- **Screens** (`components/Release.tsx`, `Tour.tsx`, `styles/release.css`): About is a two-column dialog from the
  profile menu (icon `build/icon.png`, version, credit, GitHub via `shell.openExternal`; status and Check for updates,
  See what's new, Take the tour again). Settings > Updates shows the same `UpdateStatus`. The header pill shows only
  while an update is ready: a 32 px round button below 1540 px wide (the header row is full at 1440), words from
  there; while it shows, nav items lose 4 px a side below 1540 px and the search box gives way to the magnifier up to
  1720 px, so the header stays one row. Its popover is placed in JS inside the window. The tour rings controls marked
  `data-tour` (import, latest, all-results + timeline, ask, profile), sets `inert` on `.app` while open, keeps focus
  in its card, Escape or Skip ends it; a missing target gets a centred card.
- **Profiles and the welcome step (1.3.0, Ali 2026-12-14)**: `decideIntro` adds `welcome: true` while no profile
  exists (every start until one does); the renderer then opens `NewProfileDialog` in `welcome` mode ("Not now" or
  Create profile) and shows the tour or What's new after it closes (`App.tsx` `afterWelcome`). The profile menu's
  "New profile…" opens the same form in `new` mode; creating switches to the new profile and opens nothing else
  (`then: 'stay'`). The import/hand-entry path keeps `import` mode ("Create a profile first").
- **No demo profile in the app (1.4.0, Ali 2026-12-16)**: the invented demo ("Karim H.") lives only in
  `tests/support/demo.ts` and `demo-documents.ts`. Unit tests call `ensureDemoProfile(store)`; the e2e helper
  `openDemo(page)` writes it straight into the running app's data folder (`seedDemo`: SQLite WAL + busy timeout takes
  the second writer), makes it active and reloads. The app has no demo IPC, switch or start-up clean-up (1.3.0's
  `removeUntouchedDemo` is gone). `profiles.is_demo` stays in the schema: a demo left by an older version still shows
  "(demo)" in the profile menu, and the person removes it with Delete profile. The style tile (`#/style-tile`) and its
  sample data load only in development (`import.meta.env.DEV` + lazy import), so no invented names ship.
- **Delete profile (1.4.0)**: profile menu "Delete profile…" (active profile) -> App.tsx confirm ("Delete <name>?",
  Cancel focused, danger button) -> `profiles.delete` -> `services/delete-profile.ts`: refused while an import or
  document reading runs; `Store.deleteProfile` (one transaction; every profile table cascades; settings ending
  `:<id>` go; the active profile moves to the first other one), `pruneOwnTests`, then stored files removed one by one
  (a locked file is logged, never stops the rest). After the last profile, the welcome step opens.
- **Tour behind the welcome step**: while there is no profile and the tour is due, `decideIntro` does not record the
  version, so closing HealthLine at the welcome step still gives the tour next time; `introToShow` treats "profile,
  no version, tour done" as a fresh install (nothing to show), not as data from before 0.15.0.

## Database migrations (`src/main/db/database.ts`)

`openDatabase` refuses a database whose stored schema version is newer than this build's last migration (for example the portable exe opened on data saved by a newer install): it throws `NewerDataError` before any pragma or migration runs, so nothing is written, and index.ts shows the app's own start-up window ("This data was saved by a newer HealthLine. Update HealthLine to open it.").

| Version | What it adds |
|---|---|
| 1-2 | Stage 0-1 schema: profiles, catalogue, reports, results, corrections, lab layouts and aliases. |
| 3 | `report_pages`: per page, how it was read, the stored straightened picture and the reading itself (JSON), so a report can be read again without the original. |
| 4 | AI check state on `reports`; `result_readings`: which readers found each row, read once, the other reading, OCR confidence. |
| 5 | `duplicate_answers` (keep both / skip new, never merged automatically); accession index for amendment checks. |
| 6 | `import_batches` and `import_batch_files`: batches with each original stored at the start, so Retry and interrupted batches can read files again. |
| 7 | None (manual entry saves a confirmed report with source kind `manual`); kept so versions stay in order. |
| 8 | `report_unread_lines`: printed lines not read, with Ali's answer (dismissed or added, and the row made from it). |
| 9 | `tests.origin` ('catalogue' or 'own'), `lab_names` (printed spelling -> lab), `lab_pairs_distinct` (labs Ali said differ). |
| 10 | `personal_targets`: one target range per profile and test (or `calc:<testId>`), in its own unit, with an optional note; `calc_display_units`: unit choices for calculated series. |
| 11 | `doctor_questions`: Questions for my doctor, per profile, ordered, with source (ai draft or person), the finding it came from and the AI output that drafted it. |
| 12 | Timeline: `medicines`, `medicine_spans` (one row per dose, `ends_on` = last day taken), `measurements` (fixed unit per kind); index on `timeline_events`. |
| 13 | Documents: `documents` (original's SHA-256, stored name, details, text state), `document_pages` (text read, per page), `document_links` (to a timeline item). |
| 14 | Retest reminders rebuilt: one per profile and test, `every_months` or `due_on`, `since_day`, `set_on`, `updated_at`. Open Stage 0 rows keep their date (earliest per test); done rows are dropped. |

## Packaging

`electron-builder.yml` ships `out/` and `package.json`, the production node_modules, the tesseract language
data and the PaddleOCR mobile models (`extraResources`). From onnxruntime-web only the Node entry, the threaded
SIMD WASM and its loader script ship; tesseract.js and the WASM files are unpacked from app.asar because worker
threads cannot load scripts from inside it.

The packaged app ignores every test-only `HEALTHLINE_*` switch (stand-in AI, fixed today, update stand-in, OCR tuning,
no relaunch...): `main/packaged-env.ts`, imported first by index.ts, removes them when `app.isPackaged`; only
`HEALTHLINE_DATA_DIR` (where the data lives) is kept; `ELECTRON_RENDERER_URL` (the development server's page) is removed too (audit A75). The main window runs sandboxed (`sandbox: true`,
context isolation, no Node): the preload is one bundled CommonJS file that needs only `electron`'s contextBridge,
ipcRenderer and webUtils. The renderer's development fixture (`renderer/src/dev/DEV_ONLY_fixtureApi.ts`) is used only in a
development build and is not in a release build; a release build without `window.healthline` shows a plain
"HealthLine couldn't start" screen (`main.tsx`).

### Installer and portable (Stage 7 part 2)

`npm run dist` builds the app and runs `electron-builder --win nsis portable`; both files land in `dist/`
(gitignored): `HealthLine-Setup.exe` and `HealthLine-Portable.exe`, with no version in the name so the README's
`releases/latest/download/<file>` links never go stale (1.0.0). `publish` points at GitHub Releases of
alistotleLB/HealthLine (see Updates below); releases are uploaded with `gh release create` (docs/DEVELOPING.md).

- **Installer:** assisted NSIS (not one-click), per-user (`build/installer.nsh` `customInstallMode` skips the
  "for me / all users" page), install folder can be changed, desktop and Start-menu shortcuts, finish page with
  "Open HealthLine". Skinned in the app's ink and signal yellow: `MUI_BGCOLOR` 151922 / `MUI_TEXTCOLOR` F3F4F0,
  welcome/finish sidebar art and header image. Uninstalling keeps the records (`deleteAppDataOnUninstall: false`).
- **Icon and art:** `build/icon.svg` is the source (yellow pulse line and reading dot on an ink tile).
  `npm run icons` (`tools/installer-art.mjs`, offscreen Electron, Inter from @fontsource) redraws `icon.png`
  (512), `icon.ico` (16 to 256, PNG entries, a bolder cut at 32 px and below) and the three BMPs. The window icon is
  `build/icon.png`, shipped as `resources/icon.png`.
- **Where data lives** (`src/main/index.ts`, set before anything reads userData): `HEALTHLINE_DATA_DIR` if set
  (tests); else the portable exe's `HealthLine data` folder next to the .exe (`PORTABLE_EXECUTABLE_DIR`, set by
  electron-builder's portable launcher); else the normal userData folder (`%APPDATA%\HealthLine`).
- **One window per data folder:** `app.requestSingleInstanceLock()` runs after userData is set. Electron keys the
  lock on the userData folder, so parallel test runs with different data folders start side by side, while a second
  launch on the same folder focuses and restores the first window and quits.
