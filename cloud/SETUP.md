# Connect the AVRIS Visit Report tool to Google Drive and Sheets

Do this once, signed in to the Google account that should own the records (workinprogresss69@gmail.com).
It takes about five minutes. After it, every generated report gets the next number and is filed automatically.

## 1. Add the script

1. Open script.google.com and choose **New project**.
2. Delete the sample code. Open `AVRIS_Register_Code.gs`, copy everything and paste it in.
3. Press **Save** (disk icon). Name the project "AVRIS Register".

## 2. Create the folder and register, and give permission

1. In the toolbar pick the function **setup** and press **Run**.
2. Choose **Review permissions** and pick your account.
3. Google says "Google hasn't verified this app". This is your own script. Choose **Advanced**, then **Go to AVRIS Register (unsafe)**, then **Allow**.
4. Check My Drive: a folder **AVRIS Visit Reports** now exists with a Sheet **AVRIS Visit Report Register** inside it.

## 3. Publish it as a web app

1. Choose **Deploy**, then **New deployment**. Click the gear and pick **Web app**.
2. Set **Execute as: Me** and **Who has access: Anyone**. Choose **Deploy**.
3. Copy the **Web app URL**. It ends in `/exec`.

## 4. Connect the tool (on every phone or computer that creates reports)

The tool now has this register's URL and key built in, so new devices are connected automatically. The steps below are only needed to point a device at a different script.


1. Open `AVRIS_Visit_Report.html`, tap your name on Home to open Settings.
2. Under **Google Drive** paste the Web app URL and the access key. The key is the value of the `ACCESS_KEY` line near the top of the script.
3. Tap **Save and test**. You should see "Connected to Google Drive".

## 5. Turn on Email to AVRIS team (once, after updating the script)

The report screen has an **Email to AVRIS team** button. It sends a ready-made email (subject, summary of the visit, optional note) with the report attached as PDF and Word. The script sends it from this Google account, so it needs the new code and one extra permission.

1. Open the AVRIS Register project on script.google.com. Select all the code, delete it, and paste the whole of `cloud/Code.gs` from this folder. The access key is already filled in. Press **Save**.
2. Pick **setup** in the toolbar and press **Run**. Google asks for permission again, now including **Send email as you**. Choose **Advanced**, **Go to AVRIS Register (unsafe)**, **Allow**.
3. **Deploy**, **Manage deployments**, the pencil, **Version: New version**, **Deploy**. The web app URL stays the same, so the tool keeps working.
4. In the tool, Settings, Google Drive, press **Test connection**. If it warns that the script is an older version, step 3 did not complete.

Emails can go to any address (`ALLOW_ANY_RECIPIENT = true` near the top of the script). Anyone with the tool's HTML file holds the access key and could send mail through this account, so share the file only inside AVRIS. To limit recipients again, set it to `false`: then only `EMAIL_DOMAINS`, this Google account and `EXTRA_EMAILS` are allowed. Deploy a new version after any change. Every email sent is logged in the register's **Emails** tab. A free Gmail account can send to about 100 recipients a day.

## 6. Update for report types, hour metre and customer email (November 2026)

The tool now has pre-installation and post-installation reports, an hour metre spreadsheet, and an email that tells the customer they approved the report. The script needs the new code once.

1. Open the AVRIS Register project. Select all the code, delete it, and paste the whole of `cloud/Code.gs`. Press **Save**.
2. Pick **setup** and press **Run**. Allow it if Google asks again.
3. **Deploy**, **Manage deployments**, the pencil, **Version: New version**, **Deploy**. The URL stays the same.
4. In the tool, Settings, Google Drive, press **Test connection**. It shows links to the register and to **Hour metre readings**.

What changes:
- Post-installation reports are numbered `Avris/CHUGG/P.I/001/26-27`, with their own counter. Pre-installation stays `Avris/CHUGG/S.A/...`. Their Drive folders start with `PI` so the two series never clash.
- The **Reports** tab gets six new columns at the end: Type, Report date, Approved by (customer), Customer mobile, Customer email, Customer notified. Old rows stay as they are.
- A new tab, **Hour metre readings**, gets one row per post-installation report: reading, previous reading, hours since then, average hours per day, and a link to the meter photo.
- The customer email (subject `AVRIS visit report <number> approved`, their copy of the PDF attached) goes to any address and is logged in the **Emails** tab as "Customer approval".

## What happens at Generate

- The report gets the next number from one shared counter, for example `Avris/CHUGG/S.A/014/26-27`. The count restarts at 001 on 1 April.
- Drive: `AVRIS Visit Reports / 26-27 / 014 - Customer Name /` holds the PDF, Word file, CSV, `report data.json` and a `Photos` folder.
- The Sheet **Reports** tab gets one row per report with a link to the folder and the PDF. The **Numbers** tab logs every number issued.
- Deleting a report marks its row **Void**. Its number is never reused.
- Generate needs an internet connection. If the upload fails after the number is issued, the report shows "Not saved to Google Drive yet" with a **Retry** button, and the tool retries by itself when the phone is back online.

## Good to know

- Drafts show `---` as the number until Generate. The number field is read-only once connected.
- Reports generated before you connected are not uploaded and keep their old numbers.
- `report data.json` has the same format as Settings, Download backup. Restore it from Settings to reopen a report on another device.
- Keep the web app URL and the access key private. To change the key, edit `ACCESS_KEY` in the script, then **Deploy, Manage deployments, Edit, New version, Deploy**, and enter the new key in each device's Settings.
- Changing the script later: the same **Manage deployments** steps keep the same URL.
- Open the tool in Chrome, Edge or Safari. Some preview panes block connections to Google.
- Share the Drive folder or the Sheet with colleagues from Drive in the normal way. The script's data stays private to your account until you do.

## 7. Update for the master login and CRM in Cc (December 2026, protocol 4)

1. Open the script, select everything in Code.gs and paste the new `cloud/Code.gs` over it.
2. Check the line `const ADMIN_PASSWORD = '...'`. This is the master login password. Change it to your own if you like (at least 8 characters), and keep it private.
3. Save. Choose Deploy, Manage deployments, the pencil icon, Version: New version, Deploy. The URL stays the same.
4. In the app: Profile, Master login, type the password. The register list should appear.

## 8. Update for installation reports and the shared testing switch (December 2026, protocol 5)

1. Open the script, select everything in Code.gs and paste the new `cloud/Code.gs` over it. Keep your own `ADMIN_PASSWORD` line if you changed it.
2. Save. Choose Deploy, Manage deployments, the pencil icon, Version: New version, Deploy. The URL stays the same.
3. In the app: sign in as Bharath V, open the master tools and press Test connection. It should say script version 5.

What changes:
- Installation reports are numbered `Avris/CHUGG/I.R/001/26-27`, with their own counter. Their Drive folders start with `IR`. Until the script is updated, installation reports can be filled in and previewed but not generated.
- Test data for employees is allowed or blocked in the script. When Bharath V changes it in the master tools, every device follows the next time it opens the tool or the home screen. Until he blocks it, employees may use test data.
