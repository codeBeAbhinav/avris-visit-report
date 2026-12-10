/**
 * AVRIS Visit Report: numbering, Drive filing and register.
 *
 * What this does
 *   1. Issues the next report number, one shared counter per report type per financial year:
 *      pre-installation Avris/CHUGG/S.A/NNN/FY, post-installation Avris/CHUGG/P.I/NNN/FY,
 *      installation Avris/CHUGG/I.R/NNN/FY.
 *   8. Keeps the testing switch (set by the master login) so every device shows or hides the test buttons together.
 *   2. Files each generated report in Drive: AVRIS Visit Reports / <FY> / <NNN - Customer> /
 *      (PDF, Word, CSV, report data, and a Photos folder).
 *   3. Keeps a register in Google Sheets (one row per report, plus a Numbers log).
 *   4. Emails a report (PDF and Word attached) to the AVRIS team, and logs it in an Emails tab.
 *   5. Logs every post-installation hour metre reading in an "Hour metre readings" tab.
 *   6. Emails the customer that they approved the report (the report attached), with service@avristech.com always in Cc.
 *   7. Master login (protocol 4): checks the admin password and lists the register for the app's admin screen.
 *
 * Set-up (about five minutes, once)
 *   1. Go to script.google.com, choose New project, delete the sample code and paste this whole file.
 *   2. Press Save. Pick the function "setup" in the toolbar and press Run. Approve the permissions.
 *      (Google shows "This app isn't verified": choose Advanced, then Go to project. It is your own script.)
 *   3. Choose Deploy, New deployment, type Web app. Execute as: Me. Who has access: Anyone. Deploy.
 *   4. Copy the Web app URL. In the AVRIS app open Settings, Google Drive, paste the URL and the access key
 *      (the ACCESS_KEY line below), then Save and test.
 *
 * Changing this file later: Deploy, Manage deployments, edit (pencil), Version: New version, Deploy.
 * After adding the email feature, run "setup" once more from the editor so Google asks for the
 * "Send email as you" permission. Without it, Email to AVRIS team fails with a permission error.
 * The web app URL stays the same.
 */

const ACCESS_KEY = 'uY4o6hRcf25Z8S_Wg6mwRcNlW7wEoiaT';   // keep private; the app sends it with every request
const ROOT_NAME = 'AVRIS Visit Reports';
const SHEET_NAME = 'AVRIS Visit Report Register';
const TZ = 'Asia/Kolkata';
const PREFIX = 'Avris/CHUGG/S.A/';      // pre-installation
const PREFIX_PI = 'Avris/CHUGG/P.I/';   // post-installation
const PREFIX_IR = 'Avris/CHUGG/I.R/';   // installation report
const PROTOCOL = 5;   // 5: installation reports (I.R numbers) and the shared testing switch
// Master login in the app. Change it here, then Deploy, Manage deployments, edit, New version, Deploy.
// The app never stores it; it is checked here on every master-login request.
const ADMIN_PASSWORD = '';   // set the real password in the live script only
// Copied (Cc) on every report email, whatever the app sends.
const CRM_EMAIL = 'service@avristech.com';   // the Cc address (named CRM_EMAIL for older copies)

// Email to the AVRIS team. The app can only email these domains, plus the Google account that runs this script.
// This stops the access key being used to send mail outside the company.
const EMAIL_DOMAINS = ['avristech.com'];
const OWNER_EMAIL = 'workinprogresss69@gmail.com';   // the Google account that runs this script (allowed for testing)
// Other addresses outside the domains above that may also receive reports.
const EXTRA_EMAILS = ['abhinavrajakumar@gmail.com'];
// true: reports can be emailed to any address. Set to false to allow only the lists above.
const ALLOW_ANY_RECIPIENT = true;
const EMAIL_FROM_NAME = 'AVRIS Site Visit Reports';
const EMAIL_LOG_COLS = ['Sent at (IST)', 'Report no.', 'Customer', 'To', 'Subject', 'Attachments', 'Sent by'];

const REPORT_COLS = ['Report no.', 'Seq', 'FY', 'Customer', 'Visit date', 'Address', 'Site type', 'Contact', 'Phone', 'Email',
  'People served/day', 'Meals per day', 'Waste per day (kg)', 'Recommended plant', 'Plant space (ft)', 'Distance to kitchen (m)',
  'Follow-up', 'Prepared by', 'Generated at (IST)', 'Record status', 'Lead status', 'Photos', 'Drive folder', 'PDF', 'Last updated (IST)',
  // added in protocol 3 (kept at the end so older rows stay in their columns)
  'Type', 'Report date', 'Approved by (customer)', 'Customer mobile', 'Customer email', 'Customer notified'];
const HOUR_SHEET = 'Hour metre readings';
const HOUR_COLS = ['Report no.', 'Customer', 'Plant model', 'Serial number', 'Visit date', 'Meter display', 'Previous meter display',
  'Reading (hrs)', 'Previous reading (hrs)',
  'Previous reading date', 'Meter reset', 'Hours since last reading', 'Average hrs per day', 'Hour metre photo', 'Drive folder',
  'Prepared by', 'Record status', 'Logged at (IST)'];
const HOUR_NUMERIC = ['Reading (hrs)', 'Previous reading (hrs)', 'Hours since last reading', 'Average hrs per day'];
const NUMBER_COLS = ['Report no.', 'Seq', 'FY', 'Draft id', 'Issued at (IST)', 'Issued by', 'Folder id', 'Folder link'];
// Columns stored as numbers in the register; every other column is plain text (keeps dates and phone numbers as typed).
const NUMERIC = ['Seq', 'People served/day', 'Meals per day', 'Waste per day (kg)', 'Distance to kitchen (m)', 'Photos'];

/** Run once from the editor: creates the Drive folder and the register, and asks for permissions. */
function setup() {
  const s = ensure_();
  Logger.log('Drive folder: ' + s.root.getUrl());
  Logger.log('Register: ' + s.ss.getUrl());
  Logger.log('Emails left today: ' + MailApp.getRemainingDailyQuota());   // asks for the Send email permission
}

function doGet() {
  return json_({ ok: true, service: 'AVRIS Visit Report register', protocol: PROTOCOL });
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (String(ACCESS_KEY).length < 16 || ACCESS_KEY.indexOf('__') === 0) throw new Error('The access key has not been set in the script.');
    if (!same_(String(req.key || ''), ACCESS_KEY)) throw new Error('Wrong access key.');
    switch (req.op) {
      case 'ping': return json_(opPing_());
      case 'issue': return json_(opIssue_(req));
      case 'begin': return json_(opBegin_(req));
      case 'files': return json_(opFiles_(req));
      case 'row': return json_(opRow_(req));
      case 'email': return json_(opEmail_(req));
      case 'notify': return json_(opNotify_(req));
      case 'admin': return json_(opAdmin_(req));
      case 'admin_list': return json_(opAdminList_(req));
      case 'set_test': return json_(opSetTest_(req));
      case 'suggest_name': return json_(opSuggestName_(req));
      case 'names': return json_(opNames_(req));
      default: throw new Error('Unknown request.');
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

// ------------------------------------------------------------------ operations
function opPing_() {
  return withLock_(function () {
    const s = ensure_();
    const fy = fyLabel_(new Date());
    let mail = '';
    try { mail = 'ok, ' + MailApp.getRemainingDailyQuota() + ' left today'; } catch (e) { mail = 'no permission: ' + e.message; }
    const hs = hourSheet_(s);
    return { ok: true, protocol: PROTOCOL, folder_url: s.root.getUrl(), sheet_url: s.ss.getUrl(), fy: fy, last_issued: lastSeq_(s, fy, PREFIX),
      last_issued_post: lastSeq_(s, fy, PREFIX_PI), last_issued_inst: lastSeq_(s, fy, PREFIX_IR), test: testState_(), installers: namesGet_('INSTALLERS', DEFAULT_INSTALLERS), hour_sheet_url: s.ss.getUrl() + '#gid=' + hs.getSheetId(),
      email_domains: ALLOW_ANY_RECIPIENT ? [] : EMAIL_DOMAINS, email: mail };
  });
}

/** Issues the next number. Safe to repeat for the same draft id: the same number comes back. */
function opIssue_(req) {
  const draft = String(req.draft || '');
  if (!/^[a-f0-9]{8,64}$/.test(draft)) throw new Error('Bad report id.');
  return withLock_(function () {
    const s = ensure_();
    const rows = s.num.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][3]) === draft) return { ok: true, number: String(rows[i][0]), seq: Number(rows[i][1]), fy: String(rows[i][2]), existing: true };
    }
    const fy = fyLabel_(new Date());
    const post = req.type === 'post', inst = req.type === 'inst';
    const prefix = inst ? PREFIX_IR : post ? PREFIX_PI : PREFIX;
    const ckey = (inst ? 'counter:IR:' : post ? 'counter:PI:' : 'counter:') + fy;
    const props = PropertiesService.getScriptProperties();
    const seq = Math.max(lastSeq_(s, fy, prefix), Number(props.getProperty(ckey) || 0)) + 1;
    const number = prefix + pad_(seq, 3) + '/' + fy;
    s.num.appendRow([number, seq, fy, draft, stamp_(new Date()), clean_(req.by, 60), '', '']);
    props.setProperty(ckey, String(seq));
    return { ok: true, number: number, seq: seq, fy: fy, existing: false };
  });
}

/** Makes (or finds) the report's Drive folder, names it, and clears its Photos folder ready for a fresh upload. */
function opBegin_(req) {
  return withLock_(function () {
    const s = ensure_();
    const hit = findNumber_(s, req.number);
    const fy = String(hit.row[2]), seq = Number(hit.row[1]);
    const want = (String(req.number).indexOf(PREFIX_PI) === 0 ? 'PI ' : String(req.number).indexOf(PREFIX_IR) === 0 ? 'IR ' : '') + pad_(seq, 3) + ' - ' + (clean_(req.customer, 60) || 'Untitled');
    let folder = null;
    const fid = String(hit.row[6] || '');
    if (fid) { try { folder = DriveApp.getFolderById(fid); } catch (e) { folder = null; } }
    if (folder && folder.isTrashed()) folder = null;
    if (!folder) {
      folder = childFolder_(childFolder_(s.root, fy), want);
      s.num.getRange(hit.index + 1, 7, 1, 2).setValues([[folder.getId(), folder.getUrl()]]);
    } else if (folder.getName() !== want) {
      folder.setName(want);
    }
    const photos = childFolder_(folder, 'Photos');
    const old = photos.getFiles();
    while (old.hasNext()) old.next().setTrashed(true);
    return { ok: true, folder_url: folder.getUrl() };
  });
}

/** Saves a batch of files. Each item: { sub: '' | 'Photos', name, mime, b64 }. A file with the same name is replaced. */
function opFiles_(req) {
  const s = ensure_();
  const hit = findNumber_(s, req.number);
  const fid = String(hit.row[6] || '');
  if (!fid) throw new Error('The report folder does not exist yet.');
  const folder = DriveApp.getFolderById(fid);
  const items = req.items || [];
  const saved = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const name = fileName_(it.name);
    const target = it.sub === 'Photos' ? childFolder_(folder, 'Photos') : folder;
    const old = target.getFilesByName(name);
    while (old.hasNext()) old.next().setTrashed(true);
    const blob = Utilities.newBlob(Utilities.base64Decode(String(it.b64 || '')), String(it.mime || 'application/octet-stream'), name);
    const f = target.createFile(blob);
    saved.push({ name: name, url: f.getUrl() });
  }
  return { ok: true, saved: saved };
}

/** Adds or updates the register row for a report. Row values come from the app; links and counters come from here. */
function opRow_(req) {
  return withLock_(function () {
    const s = ensure_();
    const hit = findNumber_(s, req.number);
    const seq = Number(hit.row[1]), fy = String(hit.row[2]);
    const folderUrl = String(hit.row[7] || '');
    let pdfUrl = '';
    const fid = String(hit.row[6] || '');
    if (fid) {
      try {
        const it = DriveApp.getFolderById(fid).getFiles();
        while (it.hasNext()) { const f = it.next(); if (/\.pdf$/i.test(f.getName())) { pdfUrl = f.getUrl(); break; } }
      } catch (e) { /* folder gone: leave the link blank */ }
    }
    const rows = s.rep.getDataRange().getValues();
    let at = -1;
    for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(req.number)) { at = i; break; }
    const prev = at >= 0 ? rows[at] : [];
    const src = req.row || {};
    const now = stamp_(new Date());
    const out = REPORT_COLS.map(function (c, k) {
      let v;
      if (c === 'Report no.') v = req.number;
      else if (c === 'Seq') v = seq;
      else if (c === 'FY') v = fy;
      else if (c === 'Generated at (IST)') v = (prev[k] && String(prev[k])) || (req.generated ? now : '');
      else if (c === 'Record status') v = req.void ? 'Void' : 'Active';
      else if (c === 'Drive folder') v = folderUrl;
      else if (c === 'PDF') v = pdfUrl;
      else if (c === 'Last updated (IST)') v = now;
      else v = src[c] === undefined || src[c] === null ? '' : src[c];
      if (NUMERIC.indexOf(c) >= 0) { const n = Number(String(v).replace(/,/g, '')); v = String(v) !== '' && isFinite(n) ? n : String(v); }
      else v = String(v);
      return v;
    });
    const r = at >= 0 ? at + 1 : s.rep.getLastRow() + 1;
    s.rep.getRange(r, 1, 1, out.length).setValues([out]);
    if (req.hour) hourRow_(s, req, folderUrl, fid);
    return { ok: true, sheet_url: s.ss.getUrl(), row: r };
  });
}

/** Emails the report (PDF and Word attached) to the AVRIS team. Subject and body are built by the app. */
function opEmail_(req) {
  const owner = OWNER_EMAIL.toLowerCase();
  const to = [];
  (req.to || []).forEach(function (a) {
    a = String(a || '').trim().toLowerCase();
    if (!a) return;
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(a)) throw new Error('"' + a + '" is not an email address.');
    const dom = a.split('@')[1];
    if (!ALLOW_ANY_RECIPIENT && a !== owner && EXTRA_EMAILS.indexOf(a) < 0 && EMAIL_DOMAINS.indexOf(dom) < 0) {
      throw new Error(a + ' is outside AVRIS. Reports can be emailed to @' + EMAIL_DOMAINS.join(', @') + ' addresses only.');
    }
    if (to.indexOf(a) < 0) to.push(a);
  });
  if (!to.length) throw new Error('Add at least one email address.');
  if (to.length > 20) throw new Error('Send to 20 people or fewer at a time.');
  const subject = clean_(req.subject, 200) || 'AVRIS site visit report';
  let total = 0;
  const blobs = (req.attachments || []).map(function (f) {
    const bytes = Utilities.base64Decode(String(f.b64 || ''));
    total += bytes.length;
    return Utilities.newBlob(bytes, String(f.mime || 'application/octet-stream'), fileName_(f.name));
  });
  if (total > 20 * 1024 * 1024) throw new Error('The attachments are larger than 20 MB, which Gmail cannot send. Use the Drive folder link instead.');
  const left = MailApp.getRemainingDailyQuota();
  if (left < to.length) throw new Error('The daily email limit of this Google account has been reached. Try again tomorrow.');
  const cc = ccList_(req.cc, to);
  MailApp.sendEmail({
    to: to.join(','), cc: cc.join(','), subject: subject, body: String(req.text || ''), htmlBody: String(req.html || ''),
    attachments: blobs, name: EMAIL_FROM_NAME, replyTo: clean_(req.reply_to, 120).indexOf('@') > 0 ? String(req.reply_to).trim() : undefined,
  });
  try {
    withLock_(function () {
      const s = ensure_();
      let log = s.ss.getSheetByName('Emails');
      if (!log) { log = s.ss.insertSheet('Emails'); header_(log, EMAIL_LOG_COLS, []); }
      log.appendRow([stamp_(new Date()), String(req.number || ''), clean_(req.customer, 80), to.join(', '), subject,
        blobs.map(function (b) { return b.getName(); }).join(', '), clean_(req.by, 60)]);
    });
  } catch (e) { /* the email went; a log failure must not report it as failed */ }
  return { ok: true, sent_to: to, cc: cc, remaining: left - to.length };
}

/** Adds or updates the report's row in the Hour metre readings tab (post-installation reports). */
function hourRow_(s, req, folderUrl, fid) {
  const sh = hourSheet_(s);
  let photoUrl = '';
  if (fid) {
    try {
      const it = childFolder_(DriveApp.getFolderById(fid), 'Photos').getFiles();
      while (it.hasNext()) { const f = it.next(); if (/^Hour metre photo\./i.test(f.getName())) { photoUrl = f.getUrl(); break; } }
    } catch (e) { /* folder gone: leave the link blank */ }
  }
  const src = req.hour || {};
  const out = HOUR_COLS.map(function (c) {
    let v;
    if (c === 'Report no.') v = req.number;
    else if (c === 'Hour metre photo') v = photoUrl;
    else if (c === 'Drive folder') v = folderUrl;
    else if (c === 'Record status') v = req.void ? 'Void' : 'Active';
    else if (c === 'Logged at (IST)') v = stamp_(new Date());
    else v = src[c] === undefined || src[c] === null ? '' : src[c];
    if (HOUR_NUMERIC.indexOf(c) >= 0) { const n = Number(String(v).replace(/,/g, '')); v = String(v) !== '' && isFinite(n) ? n : String(v); }
    else v = String(v);
    return v;
  });
  const rows = sh.getDataRange().getValues();
  let at = -1;
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(req.number)) { at = i; break; }
  sh.getRange(at >= 0 ? at + 1 : sh.getLastRow() + 1, 1, 1, out.length).setValues([out]);
}

/** Emails the approval notice (customer copy attached) to everyone in Sent to: the customer, CRM and any others. */
function opNotify_(req) {
  const list = (Array.isArray(req.to) ? req.to : String(req.to || '').split(/[,;\s]+/))
    .map(function (a) { return String(a || '').trim().toLowerCase(); }).filter(function (a) { return a; });
  if (!list.length) throw new Error('No email address to send to.');
  if (list.length > 15) throw new Error('Too many addresses.');
  list.forEach(function (a) { if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(a)) throw new Error('"' + a + '" is not an email address.'); });
  const to = list.join(',');
  const subject = clean_(req.subject, 200) || 'AVRIS visit report approved';
  let total = 0;
  const blobs = (req.attachments || []).map(function (f) {
    const bytes = Utilities.base64Decode(String(f.b64 || ''));
    total += bytes.length;
    return Utilities.newBlob(bytes, String(f.mime || 'application/pdf'), fileName_(f.name));
  });
  if (total > 20 * 1024 * 1024) throw new Error('The report is larger than 20 MB, which Gmail cannot send.');
  const left = MailApp.getRemainingDailyQuota();
  if (left < 1) throw new Error('The daily email limit of this Google account has been reached. Try again tomorrow.');
  const cc = ccList_(req.cc, list);
  MailApp.sendEmail({ to: to, cc: cc.join(','), subject: subject, body: String(req.text || ''), htmlBody: String(req.html || ''), attachments: blobs, name: EMAIL_FROM_NAME });
  try {
    withLock_(function () {
      const s = ensure_();
      let log = s.ss.getSheetByName('Emails');
      if (!log) { log = s.ss.insertSheet('Emails'); header_(log, EMAIL_LOG_COLS, []); }
      log.appendRow([stamp_(new Date()), String(req.number || ''), clean_(req.customer, 80), to + (cc.length ? ' (cc ' + cc.join(', ') + ')' : ''), 'Customer approval: ' + subject,
        blobs.map(function (b) { return b.getName(); }).join(', '), clean_(req.by, 60)]);
    });
  } catch (e) { /* the email went; a log failure must not report it as failed */ }
  return { ok: true, sent_to: list, cc: cc, remaining: left - 1 };
}

/** Cc: service@avristech.com always, plus any valid addresses the app asked for that are not already in To. */
function ccList_(want, to) {
  const out = [];
  [CRM_EMAIL].concat(Array.isArray(want) ? want : []).forEach(function (a) {
    a = String(a || '').trim().toLowerCase();
    if (a && /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/.test(a) && to.indexOf(a) < 0 && out.indexOf(a) < 0) out.push(a);
  });
  return out.slice(0, 10);
}

// ------------------------------------------------------------------ master login
function adminOk_(req) {
  if (!ADMIN_PASSWORD || String(ADMIN_PASSWORD).length < 8) throw new Error('The master password has not been set in the script.');
  if (!same_(String(req.password || ''), String(ADMIN_PASSWORD))) {
    Utilities.sleep(1200);   // slows down guessing
    throw new Error('Wrong master password.');
  }
}
function opAdmin_(req) {
  adminOk_(req);
  const s = ensure_();
  return { ok: true, sheet_url: s.ss.getUrl(), folder_url: s.root.getUrl(), hour_sheet_url: s.ss.getUrl() + '#gid=' + hourSheet_(s).getSheetId() };
}
/** Installer names: the tap buttons every device shows on the installation report. Names typed on a device
 *  arrive as suggestions; only the master login turns a suggestion into a button. */
const DEFAULT_INSTALLERS = ['Deepak Marimuthu', 'Deepak Kumar T', 'Gonesh', 'Devendran', 'Nor Bahadur'];
function namesGet_(key, dflt) {
  const v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v) return dflt ? dflt.slice() : [];
  try { return JSON.parse(v); } catch (e) { return dflt ? dflt.slice() : []; }
}
function namesSet_(key, list) { PropertiesService.getScriptProperties().setProperty(key, JSON.stringify(list)); }
const nameKey_ = function (s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase(); };
function opSuggestName_(req) {
  const name = clean_(req.name, 60);
  if (!name) throw new Error('No name.');
  return withLock_(function () {
    const have = namesGet_('INSTALLERS', DEFAULT_INSTALLERS).map(nameKey_);
    const sug = namesGet_('NAME_SUGGESTIONS');
    if (have.indexOf(nameKey_(name)) < 0 && !sug.some(function (x) { return nameKey_(x.name) === nameKey_(name); })) {
      sug.push({ name: name, by: clean_(req.by, 60), at: stamp_(new Date()) });
      namesSet_('NAME_SUGGESTIONS', sug.slice(-200));
    }
    return { ok: true };
  });
}
/** Master only: list names and suggestions, add a button, remove one, or dismiss a suggestion. */
function opNames_(req) {
  adminOk_(req);
  return withLock_(function () {
    let list = namesGet_('INSTALLERS', DEFAULT_INSTALLERS), sug = namesGet_('NAME_SUGGESTIONS');
    const drop = function (n) { sug = sug.filter(function (x) { return nameKey_(x.name) !== nameKey_(n); }); };
    if (req.add) { const n = clean_(req.add, 60); if (n && list.map(nameKey_).indexOf(nameKey_(n)) < 0) list.push(n); drop(n); }
    if (req.remove) list = list.filter(function (x) { return nameKey_(x) !== nameKey_(req.remove); });
    if (req.dismiss) drop(req.dismiss);
    if (req.add || req.remove || req.dismiss) { namesSet_('INSTALLERS', list); namesSet_('NAME_SUGGESTIONS', sug); }
    return { ok: true, installers: list, suggestions: sug };
  });
}

/** The testing switch, shared by every device. Employees read it with ping; only the master login can change it. */
function testState_() {
  const p = PropertiesService.getScriptProperties();
  return { on: p.getProperty('TEST_MODE') !== '0', mobile:   // on = employees may use test data (allowed until the master blocks it)
    p.getProperty('TEST_MOBILE') || '', email: p.getProperty('TEST_EMAIL') || '',
    by: p.getProperty('TEST_BY') || '', at: p.getProperty('TEST_AT') || '' };
}
function opSetTest_(req) {
  adminOk_(req);
  const p = PropertiesService.getScriptProperties();
  p.setProperty('TEST_MODE', req.on ? '1' : '0');
  if (req.mobile !== undefined) p.setProperty('TEST_MOBILE', String(req.mobile || '').replace(/\D/g, '').slice(-10));
  if (req.email !== undefined) p.setProperty('TEST_EMAIL', clean_(String(req.email || '').toLowerCase(), 120));
  p.setProperty('TEST_BY', 'Bharath V'); p.setProperty('TEST_AT', stamp_(new Date()));
  return { ok: true, test: testState_() };
}

/** Every row of the register (Reports tab), newest first, for the app's admin screen. */
function opAdminList_(req) {
  adminOk_(req);
  const s = ensure_();
  const vals = s.rep.getDataRange().getDisplayValues();
  const head = vals[0] || [];
  const rows = vals.slice(1).filter(function (r) { return String(r[0] || '').trim(); }).map(function (r) {
    const o = {};
    head.forEach(function (k, i) { o[k] = r[i]; });
    return o;
  });
  rows.reverse();
  return { ok: true, columns: head, rows: rows.slice(0, 2000), sheet_url: s.ss.getUrl() };
}

// ------------------------------------------------------------------ helpers
function hourSheet_(s) {
  let sh = s.ss.getSheetByName(HOUR_SHEET);
  if (!sh) { sh = s.ss.insertSheet(HOUR_SHEET); header_(sh, HOUR_COLS, HOUR_NUMERIC); }
  return sh;
}

function ensure_() {
  const props = PropertiesService.getScriptProperties();
  let root = null, ss = null;
  const rid = props.getProperty('ROOT_ID'), sid = props.getProperty('SHEET_ID');
  if (rid) { try { root = DriveApp.getFolderById(rid); if (root.isTrashed()) root = null; } catch (e) { root = null; } }
  if (!root) { root = DriveApp.createFolder(ROOT_NAME); props.setProperty('ROOT_ID', root.getId()); }
  if (sid) { try { ss = SpreadsheetApp.openById(sid); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create(SHEET_NAME);
    props.setProperty('SHEET_ID', ss.getId());
    DriveApp.getFileById(ss.getId()).moveTo(root);
    const rep = ss.getSheets()[0];
    rep.setName('Reports');
    header_(rep, REPORT_COLS, NUMERIC);
    header_(ss.insertSheet('Numbers'), NUMBER_COLS, ['Seq']);
  }
  const rep = ss.getSheetByName('Reports'), num = ss.getSheetByName('Numbers');
  if (!rep || !num) throw new Error('The register is missing its Reports or Numbers sheet.');
  if (rep.getLastColumn() < REPORT_COLS.length) {   // a register from an older version: add the new column names
    const add = REPORT_COLS.slice(rep.getLastColumn());
    rep.getRange(1, rep.getLastColumn() + 1, 1, add.length).setValues([add]).setFontWeight('bold').setNumberFormat('@');
    rep.getRange(1, REPORT_COLS.length - add.length + 1, rep.getMaxRows(), add.length).setNumberFormat('@');
  }
  return { root: root, ss: ss, rep: rep, num: num };
}

function header_(sheet, cols, numeric) {
  sheet.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  cols.forEach(function (c, i) {
    if (numeric.indexOf(c) < 0) sheet.getRange(1, i + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
  sheet.getRange(1, 1, 1, cols.length).setNumberFormat('@');
}

function lastSeq_(s, fy, prefix) {
  const rows = s.num.getDataRange().getValues();
  let max = 0;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][2]) === fy && String(rows[i][0]).indexOf(prefix) === 0) max = Math.max(max, Number(rows[i][1]) || 0);
  }
  return max;
}

function findNumber_(s, number) {
  const rows = s.num.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(number)) return { index: i, row: rows[i] };
  throw new Error('That report number was not issued by this register.');
}

function childFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) return f; }
  return parent.createFolder(name);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function fyLabel_(d) {
  const ym = Utilities.formatDate(d, TZ, 'yyyy-MM').split('-');
  const y = Number(ym[0]), m = Number(ym[1]);
  const start = m >= 4 ? y : y - 1;
  return pad_(start % 100, 2) + '-' + pad_((start + 1) % 100, 2);
}

const pad_ = function (n, w) { let s = String(n); while (s.length < w) s = '0' + s; return s; };
const stamp_ = function (d) { return Utilities.formatDate(d, TZ, 'dd/MM/yyyy HH:mm'); };
const clean_ = function (v, max) { return String(v || '').replace(/[\\\/:*?"<>|#%\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); };
const fileName_ = function (v) { return clean_(v, 120) || 'file'; };
const json_ = function (o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); };
const same_ = function (a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
