# AVRIS Visit Report: change prompts for Antigravity

How to use this file
1. Open the folder `AVRIS_Visit_Report_project` in Antigravity.
2. Paste **Prompt 0** first, then one prompt at a time, in order. Review the diff before accepting each one.
3. After each prompt, run `python3 build.py` and open `dist/AVRIS_Visit_Report.html` to check.
4. A copy of the code before these changes is in `_backup_2026-11-24/`.

Assumptions made (edit the prompt text if any is wrong)
- "AVRIS team / Customer" means two views of the mandatory preview.
- Hour metre readings go into a new tab, `Hour metre readings`, in the existing register Sheet.
- Post-installation reports use the number prefix `Avris/CHUGG/P.I/` [to confirm]. Pre-installation keeps `Avris/CHUGG/S.A/`.
- WhatsApp opens a pre-filled chat (`wa.me` link). A plain web app cannot send WhatsApp messages by itself. Fully automatic sending needs a WhatsApp Business API account.

---

## Prompt 0: project context (paste first)

```
Read README.md, build.py, src/app.js, src/local.js, src/cloud.js, src/py/avris_core.py, src/py/engine.py and cloud/Code.gs before changing anything.

This is a single-file web app. Screens are in src/app.js and src/app.css. The browser storage and fake /api router are in src/local.js. Report rules, steps, required fields, PDF, Word and CSV builders are in src/py/avris_core.py (run in the browser with Pyodide). src/py/engine.py connects the screens to the engine. cloud/Code.gs is the Google Apps Script backend (numbering, Drive filing, register Sheet, email). build.py packs everything into dist/AVRIS_Visit_Report.html.

Rules for every change:
- Never edit dist/ or index.html by hand. Edit src/ and cloud/, then run python3 build.py.
- Keep old saved reports working: any new field must have a default in new_report() and must be tolerated when missing from older report data.
- Keep the existing look: Inter only, Signal Yellow and Engineering Ink, chips, cards. No new fonts or colours.
- In any text shown to users or printed in the report, do not use em-dashes in the middle of a sentence. Use short plain sentences.
- Prefer tappable options (chips, toggles, dropdowns, steppers, date pickers) over typing.
- After each change, run python3 build.py and tell me what you changed, file by file.
Reply only with a short summary of how the step flow, missing(), the preview and sendReport() fit together. Do not change code yet.
```

---

## Prompt 1: two report types, Pre-installation and Post-installation

```
Add a report type to every report: "Pre-installation" or "Post-installation".

1. src/py/avris_core.py
   - Add REPORT_TYPES = ["Pre-installation", "Post-installation"] and a field "report_type" in new_report(), default "".
   - Old reports with no report_type are treated as "Pre-installation".
   - Keep the current STEPS list as PRE_STEPS. Add POST_STEPS:
     1 Visit basics, 2 People met, 3 Installation details, 4 Hour metre, 5 Plant condition, 6 Photos, 7 Training and handover, 8 Follow-up and remarks, 9 Check and send.
   - Add steps_for(r) that returns the right list. Make missing(r) check only the fields of that report's type, with step indexes that match steps_for(r).
   - Report number prefix: "Avris/CHUGG/S.A/" for Pre-installation, "Avris/CHUGG/P.I/" for Post-installation.
   - PDF, Word and CSV: title the report "Pre-installation site visit report" or "Post-installation visit report". The post report has its own sections built from the post fields (leave out waste numbers, space and recommendation).
2. src/py/engine.py: meta() and the report view must return the steps for the current report, not one fixed list.
3. src/app.js
   - "New report" on Home first opens a choice screen with two large chip buttons: Pre-installation and Post-installation. The choice is saved before step 1 opens.
   - Show the type as a chip on Home cards, the lead screen and the step header.
   - renderStep, stepNav, reportOverview and STEP_FN must use the current report's steps. The "Check and send" step is always the last step, not a fixed index 10. Replace every hard-coded 10 or 9 step index with values worked out from the step list length.
   - Home: add a filter row of chips: All, Pre-installation, Post-installation.
4. cloud/Code.gs: opIssue_ accepts a "type" value and keeps a separate counter per type per financial year, with the matching prefix. Add a "Type" column to the register Sheet. Bump PROTOCOL to 3.
5. src/local.js: pass report_type to the cloud issue call and in the CSV and bulk exports.
```

---

## Prompt 2: separate Visit date and Report date

```
In src/py/avris_core.py, src/app.js and the report builders, split the dates:
- "visit_date" stays: DATE OF VISIT *. Chosen with a date picker (input type=date), shown as dd/mm/yyyy.
- New "report_date": REPORT DATE *. Date picker, defaults to today when the report is created, and is set to today again when the report is generated if the user never changed it.
- Validation in missing(): report date cannot be before the visit date. Show "Report date is before the visit date" as the missing item.
- PDF and Word: the header line shows "Visit date" and "Report date" as two separate labelled values. CSV gets a separate "Report date" column. The register Sheet row and the email subject use the report date.
- Old reports without report_date: use the visit date.
- Also switch "PREVIOUS VISIT" to a date picker.
```

---

## Prompt 3: post-installation fields, including hour metre

```
Add the Post-installation steps from Prompt 1. Use tappable inputs wherever possible.

Installation details (step 3):
- Plant model: chips from PLANT_SIZES (CHUGG 75, CHUGG 150). Required.
- Serial number: short text. Required.
- Installation date and commissioning date: date pickers.
- Installed location on site: chips (Kitchen backyard, Basement, Terrace, Service area, Other). If Other, a short text box.

Hour metre (step 4):
- HOUR METRE READING *: numeric input (inputmode="decimal") with the unit "hrs" shown beside it. Accept up to 1 decimal place.
- HOUR METRE PHOTO *: one required photo, taken with the camera (input accept="image/*" capture="environment"). Reuse the photo checks and 4:3 frame from step 8 (Photos). Store it in the report photos with tag "Hour metre" so it prints in the report.
- PREVIOUS READING: filled automatically from the most recent Post-installation report for the same customer, read-only, with its date. Show "Running hours since last visit" (current minus previous) and "Average hours per day" (difference divided by days between the two visit dates). If the new reading is lower than the previous one, show a warning and require a tick "Meter was reset or replaced".
- Add "Hour metre reading", the photo, previous reading and the two calculated values to the PDF, Word and CSV.

Plant condition (step 5): one chip row per item with options OK / Needs attention / Not checked: Power supply, Motor and mixing, Heater, Exhaust and odour, Output compost, Cleanliness. If any item is "Needs attention", show a short note box under it.

Training and handover (step 7): chips Yes / No for "Staff trained", "Operating manual handed over", "Safety briefing given"; a stepper for "Number of staff trained".

Add the AVRIS hour metre spreadsheet:
- cloud/Code.gs: on every generated Post-installation report, append a row to a tab named "Hour metre readings" in the register Sheet (create it with headers if missing): Report no., Customer, Plant model, Serial number, Visit date, Reading (hrs), Previous reading (hrs), Hours since last visit, Average hrs per day, Photo link (the Drive link of the hour metre photo), Prepared by, Logged at.
- Add this to opRow_ or a new op "hourmeter", and call it from saveToDrive() in src/app.js after the files are filed, so the photo link exists.
- Settings screen: add a button "Open hour metre spreadsheet" that opens the Sheet URL returned by the ping op.
```

---

## Prompt 4: replace typing with options

```
Go through every step in src/app.js (step1 to step11 and the new post steps) and replace free text with tappable inputs wherever the answer comes from a small fixed set. Keep a short text box only behind an "Other" chip or for names, addresses and remarks.

Specific changes:
- Designation of people met: chips (Owner, Manager, Chef, Facility manager, Purchase, Admin, Other).
- Existing waste disposal system (existing_system): chips, tap all that apply (Municipal collection, Private vendor, Composting on site, Biogas, Pig farm / animal feed, Open dumping, Other).
- How the waste per day was worked out (waste_how): chips (Weighed today, Client-stated, Bin count estimate, Records / logbook).
- Follow-up WHEN (followup_when): chips (This week, Within 2 weeks, Within a month, Date…). "Date…" opens a date picker.
- What the route is like (route): chips (Level, Ramp, Steps, Lift, Narrow passage), tap all that apply.
- Any yes / no question: a two-chip toggle.
- Any number: numeric keyboard and + / - steppers where the range is small.
- Phone numbers: input type="tel" with +91 prefilled. Emails: input type="email".
- Keep every new option list as a constant in src/py/avris_core.py next to SITE_TYPES, and send them to the screens through meta(), the same way SITE_TYPES is sent today.
- Shorten helper texts and hints to one plain sentence each. Use simple words that are easy to understand for staff whose first language is not English.
- The PDF and Word report must print the chosen option labels exactly.
```

---

## Prompt 5: customer details and customer sign-off

```
On the last step ("Check and send") add a CUSTOMER SIGN-OFF card, after the PREPARED BY signature:
- CUSTOMER NAME *: text, capital initials (use the existing cap_words tidy).
- CUSTOMER DESIGNATION *: chips from the same designation list as Prompt 4, with Other.
- CUSTOMER MOBILE *: input type="tel", +91 prefilled, must be 10 digits after +91.
- CUSTOMER EMAIL: input type="email", optional, but required if no WhatsApp number is valid.
- "Fill from people met": a button that copies name, designation, contact and email of a chosen person from the People met step.
- CUSTOMER SIGNATURE *: reuse signatureField() but make it take a field prefix, so it saves to customer_sig / customer_sig_img instead of prepared_sig / prepared_sig_img. Same box size and photo rules.

src/py/avris_core.py:
- Add customer_name, customer_designation, customer_mobile, customer_email, customer_sig, customer_sig_img to new_report().
- Add them to missing() as required (email only as described above).
- The sign block in the PDF and Word file gets two boxes side by side: PREPARED BY (name, signature) and APPROVED BY CUSTOMER (name, designation, signature, date). Add the customer fields to the CSV.
- Add customer_name to WORD_FIELDS so it gets capital initials.
```

---

## Prompt 6: mandatory preview with AVRIS team and Customer views

```
Make the preview compulsory before a report can be generated.

1. In src/app.js, the "Generate report" button on the last step stays disabled until the user has opened the preview for the current version of the report. Store R.previewed_at and a hash of the report data at that moment. If any field changes afterwards, the preview counts as not seen again.
   Button text while locked: "Preview first". Its tooltip and a notice say: "Open the preview and check every page before you generate."
2. openPreview(): add two tabs at the top as chips: "AVRIS team" and "Customer".
   - AVRIS team view: the full report, as today, plus the internal items (lead status, remarks, follow-up).
   - Customer view: the report as the customer will receive it. Hide internal-only items (lead status, internal remarks). Show the customer sign-off block.
   - Both tabs must be opened at least once before the preview counts as done. Show a small tick on each tab once it has been seen.
3. At the bottom of the preview add two buttons: "Back to edit" and "Looks correct". "Looks correct" records the preview and returns to the last step with Generate unlocked.
4. src/local.js: the /send route must refuse with a clear message if previewed_at is missing or the data changed since the preview, so the rule cannot be skipped.
5. Ask the engine for a customer-view PDF too (a parameter view="customer" in layout() and export() in src/py/engine.py). This is the file sent to the customer in Prompt 7.
```

---

## Prompt 7: tell the customer on WhatsApp, with email as fallback

```
After a report is generated (sendReport() in src/app.js, then saveToDrive()), notify the customer that they approved the report.

WhatsApp (first choice):
- Build a link https://wa.me/<91XXXXXXXXXX>?text=<message> from customer_mobile (digits only, with 91 country code).
- Message (keep it short and simple):
  "Dear <customer name>, thank you. You have approved the AVRIS visit report <report no.> for <site>, visit date <visit date>. Report: <Drive link of the customer PDF>. AVRIS Environment Technologies Private Limited"
- In the "Report generated" pop-up show a big button "Send on WhatsApp" that opens this link, and a "Skip" button.
- After the user comes back to the app, ask in a pop-up: "Was the WhatsApp message sent?" with chips Yes / No.
  Yes: log it in the report history as "Customer notified on WhatsApp".
  No, or no valid mobile number, or the link could not open: send the email below automatically.

Email (fallback, and an optional "Also send email" toggle):
- cloud/Code.gs: add op "notify_customer". It sends with MailApp to customer_email:
  Subject: "AVRIS visit report <report no.> approved"
  Body: same text as the WhatsApp message, plus the customer-view PDF attached.
  Log it in the Emails tab with a "Customer approval" type.
- src/cloud.js and src/local.js: add the call, with the same error handling as the existing email op. Without an internet connection, queue it and retry when the app is next online (the same way pending Drive saves retry).
- On the lead screen show a status line: "Customer notified: WhatsApp, 24 Nov 2026" or "Customer notified: email to name@example.com", or "Customer not notified yet" with buttons "Send on WhatsApp" and "Send email".

Bump PROTOCOL in cloud/Code.gs and add a note to cloud/SETUP.md: after pasting the new Code.gs, choose Deploy, Manage deployments, New version, then run setup once.
```

---

## Prompt 8: check everything

```
Run python3 build.py. Then open dist/AVRIS_Visit_Report.html in a headless browser (Playwright) and test:
1. Create one Pre-installation and one Post-installation report. Fill every step using only taps where options exist.
2. Visit date and report date are separate; a report date before the visit date is refused.
3. Hour metre: reading, required photo, previous reading from an earlier post report, calculated hours. A lower reading needs the reset tick.
4. Generate is locked until both preview tabs are opened. Changing any field locks it again.
5. Customer name, designation, mobile and signature are required. They print in the PDF and Word file.
6. After generate, the WhatsApp link has the right number and message. With no mobile, the email op is called.
7. Old reports saved before these changes still open, preview and export.
8. Search the user-facing text for mid-sentence em-dashes and remove them.
Report any failure and fix it. Then update README.md with a short section on each new feature.
```
