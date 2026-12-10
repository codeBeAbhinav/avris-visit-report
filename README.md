# AVRIS Visit Report: one HTML file

`dist/AVRIS_Visit_Report.html` (copied to `index.html` for hosting) is the whole tool in a single file: the screens, the report engine (`avris_visit_report_v2.py` logic) and the Python runtime (Pyodide). Double-click it to open it in Chrome, Edge, Firefox or Safari. It needs no server or installation. Generate and Email use the internet to reach the AVRIS Google register; everything else works offline.

## Use

1. Open the file. The first start takes a few seconds while the Python engine wakes up.
2. Tap New visit report, choose Pre-installation or Post-installation, and fill in the steps (11 or 9). Everything saves as you type.
3. Generate report, then download: PDF, Word, CSV, or All files (one ZIP with all three). Completed reports can also be downloaded together as one CSV or a ZIP of PDFs.
4. Settings (tap your name on Home): download a backup of every report and photo, and restore it later or on another device.

## Where reports are kept

Open the file in a normal browser window (Chrome, Edge, Firefox, Safari), not inside a preview pane of another app. Some preview panes block the browser storage. The tool still works there, but reports are kept only until the window closes, and it says so.

In the browser on the device that created them. Keep the HTML file in one place and open it from there. Clearing browser data, or opening it in a private window, loses the reports, so download a backup now and then.

## Rebuild the file

```
python3 build.py
```

This reads `src/` and `vendor/pyodide/` and writes `dist/AVRIS_Visit_Report.html`.

- `src/app.js`, `app.css`, `index.template.html`: the screens.
- `src/local.js`: storage in the browser and the Python engine start-up.
- `src/py/avris_core.py`: report rules, layout, PDF, Word and CSV builders (from the desktop tool).
- `src/py/engine.py`: connects the screens to the engine.
- `vendor/pyodide/`: the Python runtime (Pyodide 314.0.7).
- `future-server/`: the earlier shared-server version, not used now.

## Hosting

The same file works on any static host. On Netlify, drag it in renamed to `index.html`.

## Google Drive and Sheets (numbering and filing)

`cloud/Code.gs` is a Google Apps Script. Set it up with `cloud/SETUP.md`, then connect each device in Settings, Google Drive. Generate then issues the next report number from one shared counter, files the PDF, Word, CSV, report data and photos in Drive, and adds a row to the register Sheet. Without a connection the tool numbers reports on the device as before.

Tests: the script was run against an in-memory stand-in for Drive and Sheets (numbering, retries, financial-year rollover, filing, void). Check one real report after setup.

## Letterhead

Every page of the PDF, Word file and preview carries the standard AVRIS letterhead (`assets/letterhead/AVRIS_Letter_Head_with_ISO_LOGO.docx`): ISO 9001 badge on the left, company name, address, mobile and email in the centre, the AVRIS wordmark on the right, a heavy rule below, and the "1 | Page" footer. The text is in `LH_NAME` and `LH_LINES` in `src/py/avris_core.py`; the two images are embedded there as `iso_s122` and `avrislh_s122`.

## Email to AVRIS team

On a generated report, **Email to AVRIS team** sends a ready-made email through the Google script: subject `Site visit report | Customer | Report no. | Date`, a short summary of the visit, an optional note, and the report attached as PDF and Word. It can go to any address (`ALLOW_ANY_RECIPIENT` in `cloud/Code.gs`). The usual recipients are set once per device in Settings. The script needs a one-time update for this: `cloud/SETUP.md`, step 5.

## Motion and pop-ups

Screens slide forward and back between steps and fade in elsewhere, and their content cascades in. Confirmations, the "Report generated" and "Email sent" messages, and photo previews open as pop-ups. Step 11 and every completed report show a **Report overview**: a completion ring, an 11-section tracker (tap a section to jump to it), metric tiles that count up, a plant-utilisation bar, issue and follow-up tags, and a photo strip that opens a lightbox. Code: `reportOverview`, `modal` and `navDir` in `src/app.js`; styles in the "motion" part of `src/app.css`. While the engine starts, and while a report saves to Google Drive, an animated loading scene plays: food scraps drop into a digester, it fills, a sprout grows, with a progress sweep and rotating status messages (`loaderScene` in `src/app.js`). Everything switches off when the device is set to reduce motion.

## Screen sizes

The tool adapts to the screen, upright or sideways:

- Phone (under 700 px wide): one column, as before. Held sideways, the header and buttons get tighter so more of the form shows.
- Tablet and large phones sideways (700 px and up): wider page, reports as a two-column card grid, footer buttons sized to their text.
- 900 px and up: a completed report splits into two columns, the overview and details on the left and status, downloads and email on the right.
- Laptop (1024 px and up): while filling a report, a side column lists all 11 sections with their state; click one to jump to it. On Check and send, the side column shows the report overview.

The breakpoints are in the "responsive layout" part of `src/app.css`; the side column is `stepNav` in `src/app.js`.

## Built-in Google connection

`src/cloud.js` holds the register's web app URL and access key (`AVRIS_CLOUD_DEFAULT`), so every copy of the tool is connected without set-up. A device can still save its own in Settings. Because the key is readable in the file, share the HTML only inside AVRIS.

## Report inputs (November 2026 update)

- **Example amounts.** A new report starts with example figures in the number fields (site area, people served, kitchen staff, waste per day, peak-day waste, bulk-generator waste, meals, plant space, distance). Each is marked EXAMPLE until someone types over it or taps Keep, and the report cannot be generated while any example is unchecked. Values: `EXAMPLES` in `src/py/avris_core.py`.
- **Tap all that apply.** Multi-choice lists (present issues, busiest days, what the waste includes) show a tick box, a count, Select all and Clear. "What the waste includes" now has 12 options (`INCLUDES`).
- **Waste numbers** (step 5) now holds the average day, busiest days, peak-day waste and bulk generators (with their kg/day), with live calculations. Page 2 of the report has a Waste numbers section and peak-day utilisation and bulk-generator share under Calculated.
- **Space and route** (step 7) explains how to measure, shows the floor area, and adds "What the route is like", printed with the distance in row 11.
- **Recommendation** (step 9): the two standard paragraphs are shown greyed with a lock and "Fixed text, cannot be edited"; only "Your line" is editable.
- **Capital letters.** Names, designations, customer, address and Prepared by get capital initials; notes get sentence capitals; emails go lower case. Applied when you leave a field and again when the report is generated (`cap_words`, `cap_sentences`, `tidy_caps`).
- **Signature** (step 11): draw on screen or upload a photo. Both are stored as one PNG in the exact proportions of the report's signature box (233 × 58 pt), so the preview box is what prints. Uploads: PNG/JPEG/HEIC, up to 10 MB, at least 600 × 150 px; the paper is turned white and the ink dark; the photo is cut to the box from its centre, and it is refused if more than 2% of the signature would be cut off, if it runs off the photo edge, or if no signature is found. It is an image of a signature for an internal report, not a certified digital signature (DSC).
- **Photos** (step 8): each frame on screen has the report's 4:3 proportions and shows exactly what prints. Fill frame crops the edges; Whole photo keeps all of it (chosen automatically for portrait and very wide photos). Photos under 640 × 480 px, over 25 MB or in other formats are refused; dark, blurred and low-resolution photos get a warning. Captions (up to 200 characters) wrap in full on screen and in the report, labelled "Photo 1 (Tag): caption".

## Report types, customer sign-off and hour metre (24 November 2026 update)

- **Two report types.** New visit report asks first: **Pre-installation** (the site visit before a plant, 11 steps, as before) or **Post-installation** (9 steps: visit basics, people met, installation details, hour metre, waste numbers, photos, training and handover, follow-up, check and send). The type is fixed once chosen. Home has a filter for each type and every card shows PRE or POST. Numbers: `Avris/CHUGG/S.A/NNN/FY` and `Avris/CHUGG/P.I/NNN/FY`, each with its own counter. Reports made before this update open as pre-installation. Steps per type: `PRE_KEYS`, `POST_KEYS` and `STEP_DEFS` in `src/py/avris_core.py`; the report pages are `build_pages` and `_post_pages`.
- **Visit date and report date** are separate fields, picked from the phone's calendar (with a Today button). A report date before the visit date is refused. Older reports use the visit date as the report date.
- **Tap instead of type.** Designations, how the waste is handled today, how the waste figure was found, what the route is like, when to follow up, where the plant is installed, training Yes/No and the number trained are chips or a + / - counter. Short note boxes stay for anything extra. Option lists are constants next to `SITE_TYPES` in `src/py/avris_core.py`.
- **Hour metre (post-installation).** Reading in hours, a required photo of the meter taken with the camera, and the previous reading and its date (filled in from the last post-installation report for the same customer on this device, when there is one). The screen and report show running hours since the last reading and the average per day. A lower reading than last time needs the "meter reset or replaced" tick. Each generated post-installation report adds a row to the **Hour metre readings** tab of the register Sheet, with a link to the meter photo.
- **Customer sign-off.** The last step has the customer's name, designation, mobile number (for WhatsApp), email and signature, all required. "Fill from people met" copies a person in. The report prints two signature blocks: PREPARED BY (AVRIS) and APPROVED BY CUSTOMER, with designation and report date.
- **Preview is required.** Generate stays locked until the preview has been opened in both views: **AVRIS team** (the full report) and **Customer** (the copy the customer receives, without the team remarks). Any change after that needs a new preview. The rule is also checked when the report is generated (`previewOk` in `src/local.js`).
- **Telling the customer.** After Generate, "Tell customer on WhatsApp" opens WhatsApp with a ready-made approval message to the customer's number; the person taps Send. The app then asks whether it went. If not, or if there is no usable number, the approval goes by email from the Google script with the customer copy of the PDF attached (`opNotify_` in `cloud/Code.gs`). The completed report shows how the customer was told, with buttons to send again. A web page cannot send WhatsApp messages by itself; fully automatic sending would need a WhatsApp Business API account.
- **Google script.** These features need the new `cloud/Code.gs` (protocol 3): `cloud/SETUP.md`, step 6. Until it is updated, the customer email goes through the older script's team email instead, so it still works; post-installation numbers and the hour metre sheet wait for the update.

## Test buttons (25 November 2026)

While testing is on, every step shows a dashed **TESTING** bar:

- **Fill this step** fills the step with sample data. The photo step adds two sample photos; the hour metre step adds a sample meter photo.
- **Fill whole report** fills every step, including both signatures, and opens Check and send.
- **Mark preview as seen** (last step only) counts both preview views as opened. Testing only.

Sample customers start with "TEST". Put your own mobile number and email in **Settings, Testing** to receive the test WhatsApp message and email. Turn the buttons off in Settings before real use. When Google Drive is connected, generating a test report still takes a real number from the register. Code: `testBar`, `testFill` and `testValues` in `src/app.js`.

## Hour metre boxes (26 November 2026)

The post-installation hour metre reading is typed into 7 boxes, like the paper form: 5 for hours, then 2 for seconds (`00339:43`). The boxes stay locked until the meter photo is added. Fill them from left to right: a tap on a later box jumps to the first empty one, each digit moves to the next box, and Backspace goes back. The previous reading uses the same boxes. Seconds above 59 get a warning but are kept, so the meter can be copied exactly. Stored as the 7 digits. The PDF, Word file and preview draw rows 13 and 14 as the same 7 boxes (5 hours : 2 seconds, like the paper form) with "339 hrs 43 sec" under them (`MeterValue` in `src/py/avris_core.py`); the hour metre sheet gets both the meter display and the reading in hours. Code: `otpField` in `src/app.js`; `hour_ok`, `hour_hours`, `hour_text` in `src/py/avris_core.py`.

## Post-installation report follows the paper form (26 November 2026)

The post-installation report now follows AVRIS/INST/R03 row for row (28 rows, same wording and order), with "AVRIS/INST/R03  Rev No / Date: 00", S.No, Name (the AVRIS engineer) and Date of Visit at the top. Steps: Visit basics (with an optional last day for visits over several days), Plant and reason for visit (installed on, commissioned on, reason chips, problem, complaint date and by whom), People met, Hour metre, Waste and gas (bins × weight fills the total, flame quality, gas hours per day), Plant checks (rows 15 to 25, one tap each: Working / Not working / Not fitted and similar, with a note box when something is wrong, and an "All working" shortcut), Photos, Root cause and action taken (action chips plus your own lines), Follow-up, Check and send. Plant model and serial number are optional and print under "Additional details" with the report date, running hours and team remarks (left out of the customer copy). Training is now an action-taken option. Definitions: `CHECKS`, `ACTIONS`, `VISIT_REASONS` and `_post_pages` in `src/py/avris_core.py`.

## Field feedback (26 November 2026)

- **Type of site: Other** opens a box to type exactly what the site is; that text prints in the report.
- **Meals served per day** (Waste profile): tap each meal served (Breakfast, Lunch, Snacks, Dinner, Midnight meal, or "+ Other meal" with its own name) and type the packs for each. The report prints each meal with its packs and the total; the total is used for waste per meal. Older reports with a single meals figure still work.
- **What the waste includes** has Banana leaves and an **Others** box to type anything else.
- **Plant size** comes in steps of 75 kg a day: CHUGG 75, 150, 225, 300, 375, 450 or 525 (`PLANT_SIZES`, `recommended_size` in `src/py/avris_core.py`). The next size up from the average waste per day is picked and marked RECOMMENDED (250 kg: CHUGG 300); another size can be tapped, with a warning when it is too small, and a warning above 525 kg to plan more than one plant. Both fixed paragraphs use the size (paragraph 1: size and capacity; paragraph 2: "By installing the CHUGG 300 food waste treatment system..."). Post-installation reports use the same sizes (optional).
- **Gas used per day** (post-installation, step 5): hours with + / -, minutes typed in (0 to 59).

## Sending the report, one preview, customer designation (26 November 2026)

- **One preview** of the full report, still required before Generate. (The separate AVRIS team and Customer views are gone.)
- **Customer designation** in the sign-off is typed in.
- **Send report** (on the completed report, in place of the download buttons; downloads stay on the preview page): **Send both**, **Email only** or **WhatsApp only**. Send both opens WhatsApp with the message ready and sends the email at the same time; the app then asks whether the WhatsApp message went. The screen shows when each was sent and to whom.
- **Sent to** lists the email addresses as tags, each with a × to remove it: the customer's email from the sign-off and CRM@avristech.com are added automatically, and more can be typed in. Everyone gets the same email with the customer copy of the report attached as a PDF. The list is kept per report on the device. (Settings, AVRIS team email: addresses saved there are added too.)
- **The message** says what the customer approved (report type and number, site, visit and report dates, recommended plant or hour metre reading and action taken, who approved it, the AVRIS engineer), that it only confirms their approval, and that if they did not approve it they should contact AVRIS at once on +91 96005 18372 or CRM@avristech.com (`AVRIS_PHONE`, `CRM_EMAIL` in `src/py/avris_core.py`; text in `notice_text` in `src/py/engine.py`).

## Profile, master login, sending and sizing (9 December 2026)

- **Profile** (tap your name on Home) has two options. **Employee login**: your name, filled in as Prepared by, plus backup and restore. **Master login**: for AVRIS admins, with a password that the Google script checks on every request (`ADMIN_PASSWORD` in `cloud/Code.gs`). The password is kept only in this browser tab and is removed when you log out or close the tab.
- **Master login screen** (`#/admin`): every report in the register spreadsheet (search, PDF and folder links), links to the register, Drive folder and hour metre sheet, the test buttons switch and test contacts, extra addresses for report emails, and a connection check. Only the master login can reopen or delete a completed report. Employees fill in reports and generate them.
- **No connection settings on screen.** The web app URL and access key are built in (`src/cloud.js`) and cannot be seen or changed in the app. URLs saved on a device by older versions are removed.
- **Test buttons** show only in the master login, and only after they are switched on. They fill **empty fields only** and never replace anything typed. There are no made-up contacts: the sign-off copies the customer details (people met), and only if those are empty does a test use the admin's own test number and email. "Mark preview as seen" is gone, so the preview is always required.
- **Sign-off** copies the customer's name, designation (typed), mobile and email from the people met wherever the sign-off is still empty. WhatsApp and email go to the mobile and email shown there.
- **Email**: To is the customer's email from the sign-off plus any extra addresses; **CRM@avristech.com is always in Cc** and cannot be removed. The script also adds CRM to Cc on every email it sends.
- **One document.** There is one report: the preview, the PDF, the Word file and the email attachment are the same pages. Remarks are printed in it (the field says so).
- **Steps menu on phones and tablets**: the ☰ Steps button next to Saved lists every step with its state; tap one to jump to it. Laptops keep the side column.
- **Gas used per day** (post-installation): hours and minutes are both typed number fields (digits only; hours 0 to 24, minutes 0 to 59).
- **Plant size** follows the load: the next size up in steps of 75 kg a day (200 kg: CHUGG 225, 250 kg: CHUGG 300), up to CHUGG 525. The size keeps following the waste figure until someone taps a size. Above 525 kg a day, the app and the report recommend a custom AVRIS solution and give the AVRIS phone and CRM email (`custom_note` in `src/py/avris_core.py`).
- **Google script (protocol 4)**: update it from `cloud/Code.gs` (`cloud/SETUP.md`, step 7). Until then, CRM goes in To instead of Cc, and the master login says the script needs updating.

## Sign in (9 December 2026, later)

- The first screen is **Sign in**: **Bharath V** or **Employee**. Bharath V is the only master login and signs in with the password (checked by the Google script). Employees type their name; nobody else can use the name Bharath V.
- Bharath V's sign-in lasts until the tab is closed or he signs out; the next visit asks for the password again. Employees stay signed in on their device.
- Profile: employees see their name, backup and **Sign out**. Bharath V goes straight to the master tools, with **Sign out** at the top.
- Code: `showLogin`, `MASTER_NAME` and `signOut` in `src/app.js`.

## Changes, 9 December 2026 (evening)

**Sending**
- WhatsApp and email are both required. After Generate, the only choice is **Send both**. The report screen shows "Still to send" until both have gone, and Home shows "NOT SENT" on the card.
- The first person met must have an email (the report is emailed there), as well as the sign-off.
- Cc is now **service@avristech.com** on every report email (the Google script adds it too). The "contact AVRIS" line in messages still gives CRM@avristech.com.
- Email and WhatsApp carry the same message: no hour metre reading, no action taken, "Prepared by" (was "AVRIS engineer") before "Approved by". The email says the report is attached; WhatsApp says a copy was sent to the customer's email id and shows it.
- Generate no longer waits for Google Drive: the number is issued, the send page opens at once, and the files upload in the background ("Saving to Google Drive in the background").

**Post-installation**
- Hour metre: the reading and previous reading come first, then the photo. The photo button offers the gallery as well as the camera (no forced camera on iPhone). If photos are not allowed on site, **Create an image of the reading** makes an image of the typed reading that says photographs were not permitted; the report row says so too. If the reading changes, the screen asks to update the image.
- Gas: with **No gas**, the running time is hidden and cleared; the report says "Not used (no gas)".
- Plant checks: **All working** is at the top. New row 26 **pH value**: paper value (whole number 0 to 14) and IoT device value (0 to 14, up to two decimals). The IoT value is optional when the IoT device is Not fitted or Not working. Rows after it move down one (29 rows).
- Action taken: "Neutralisation done" is now **Imbalance corrected** (old reports convert); **Probe cleaned** added. Part repaired / Part replaced each ask which part (required) and print it. Other action is split: **for the customer** (printed) and **internal** (AVRIS only: CSV and report data, never printed or sent).
- Follow-up: Yes or No (no Maybe); When: This week, Within 2 weeks, Within a month.

**Photos and signatures**
- Upright photos print in an upright 3:4 frame (244 × 325 pt); landscape photos keep the 4:3 frame.
- Signatures: **Full screen** turns the whole phone into the signing area (Undo, Clear, Done; sign above the line). The ink is trimmed and fitted into the signature box. The small box draws smoother lines and has Undo.

## Installation report, camera and gallery, access (10 December 2026)

**Three report types.** New report asks: **Pre-installation**, **Installation** or **Post-installation**. Anyone signed in can start any of them. Home filters by type; cards show PRE, INSTALL or POST.

**Installation report** (form AVRIS/INST/R01, numbered `Avris/CHUGG/I.R/NNN/FY` with its own counter) has three sections, shown as tabs at the top of every step:
1. **CHUGG details**: Visit and team (who installed it, customer, address, site code), The plant (plant number, CHUGG size, date it arrived, date installed, photo of the plant and of where it stands), People at the site.
2. **Checklist**: one page with rows 10 to 28, each asked as a plain question. Every row opens and closes (Open all, Close all, Close the finished ones); a bar at the top jumps to Water, Gas line, Equipment, Stickers and Handing over. Rows 10 to 21 and the four stickers (rows 22 to 25: CHUGG logo, AVRIS logo, Contact us, QR code for complaints) need photo proof: one or two photos each. Row 28 (materials) needs a photo of the items.
3. **Sign-off**: you sign for AVRIS; someone from the site signs as **Customer** or **User** (the person who runs the plant). Then preview and generate.

A section opens only when every section before it is complete; trying earlier shows what is still missing, with a link to each item. The printed report keeps the paper form's wording row for row, then a Photo record with every photo numbered and captioned, then the signatures. Preview, PDF, Word, CSV and All files work as for the other types, page by page on A4. Code: `INST_*`, `inst_missing` and `_inst_pages` in `src/py/avris_core.py`; `stepIPlant`, `stepIChecklist`, `instGate` and `instTabs` in `src/app.js`.

**Camera and gallery everywhere.** Every place a photo is added (pre-installation photos, the hour metre, every installation row) has two buttons: **Take photo** opens the rear camera, **Gallery** opens the photo library (several at once where allowed). Both work on iPhone and Android (`photoButtons` in `src/app.js`).

**Customer or User.** The sign-off on all three report types asks who is signing for the site. The report prints CUSTOMER or USER above that signature (`cust_role`).

**Access.**
- Sign in as **Bharath V** (master, with the password) or as an **Employee** (a name). The profile button on Home says which: "Name · EMPLOYEE" or "★ Bharath V · MASTER".
- **Employee profile** lists what an employee can do (start any report, fill in, preview, generate, send, download, back up), what needs Bharath V (reopen or delete completed reports, the testing switch, the register and Drive folder, extra email addresses), whether testing is on, and a count of the employee's reports by type with links to each list.
- **Master tools** start with Access at a glance (the same two lists), then **Testing (for every device)**: one switch kept in the Google script, so every device, employees included, shows or hides the test buttons. Test contacts are shared the same way.

**Google script, protocol 5.** Needed for installation numbers and the shared testing switch: `cloud/SETUP.md`, step 8. Until it is updated, installation reports can be filled in and previewed but not generated, and the testing switch cannot be changed.
