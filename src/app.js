'use strict';
/* AVRIS Visit Report: web client.
   Reports are kept in this browser and every edit is saved as you type. Files are built by the
   Python report engine running in the page (see local.js). No server is involved. */
(() => {
  const GROUND = '#ffde58', INK = '#111827';
  const PW = 595, PH = 842;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ---------------------------------------------------------------- tiny helpers
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
    keys() { try { return Object.keys(localStorage); } catch { return []; } },
  };
  const $ = (s) => document.querySelector(s);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k === 'value') el.value = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  const uid = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function fmtDate(s) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((s || '').trim());
    return m ? `${m[1].padStart(2, '0')} ${MON[+m[2] - 1] || m[2]} ${m[3]}` : (s || '—');
  }
  function ago(iso) {
    const d = (Date.now() - new Date(iso).getTime()) / 1000;
    if (!(d >= 0)) return '';
    if (d < 60) return 'just now';
    if (d < 3600) return Math.floor(d / 60) + ' min ago';
    if (d < 86400) return Math.floor(d / 3600) + ' h ago';
    return new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
  }
  let toastTimer;
  function toast(msg, kind) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'show ' + (kind || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.className = ''; }, kind === 'err' ? 6000 : 3500);
  }

  // ---------------------------------------------------------------- identity and API
  const ID = { cid: LS.get('avris.cid') || (() => { const v = uid(); LS.set('avris.cid', v); return v; })(), name: LS.get('avris.name') || '' };

  class ApiError extends Error {
    constructor(msg, status, data) { super(msg); this.status = status; this.data = data || {}; }
  }
  async function rawFetch(method, path, body) {
    try { return await window.AvrisLocal.request(method, path, body, ID.name); }
    catch { throw new ApiError('The report engine could not run in this browser.', 0); }
  }
  async function api(method, path, body, keepalive) {
    const res = await rawFetch(method, path, body, keepalive);
    let data = {};
    try { data = await res.json(); } catch { /* not json */ }
    if (!res.ok) {
      throw new ApiError(data.error || `Something went wrong (${res.status}).`, res.status, data);
    }
    return data;
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
  async function fetchBlob(path) {
    const res = await rawFetch('GET', path);
    if (!res.ok) {
      let msg = 'Download failed.';
      try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
      throw new ApiError(msg, res.status);
    }
    const cd = res.headers.get('Content-Disposition') || '';
    const m = /filename="([^"]+)"/.exec(cd);
    return { blob: await res.blob(), name: m ? m[1] : 'download' };
  }
  async function download(path, label) {
    try {
      toast('Preparing ' + (label || 'file') + '…');
      const { blob, name } = await fetchBlob(path);
      saveBlob(blob, name);
      toast('Downloaded ' + name, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  }
  const blobCache = new Map();
  function blobUrl(path) {
    if (!blobCache.has(path)) {
      const p = fetchBlob(path).then((r) => URL.createObjectURL(r.blob));
      p.catch(() => blobCache.delete(path));
      blobCache.set(path, p);
    }
    return blobCache.get(path);
  }
  const photoPath = (rid, file) => `/api/reports/${rid}/photos/${file}`;

  // ---------------------------------------------------------------- state
  const S = { meta: null, nav: 0, screen: '', step: 0, tab: 'drafts', q: '', list: null, poll: null, kind: '', onDerived: null, dirtyRender: false, justSent: false };
  let R = null;                          // the report being edited or viewed
  const SV = { rid: null, pending: {}, sending: null, timer: null, inflight: null, retry: null, after: null };
  const fieldRegs = new Map();           // report key -> {el, sync}
  const PH_DIRTY = new Map();            // photo file -> timer for caption/tag saves

  // ---------------------------------------------------------------- autosave
  function setSaveState(st) {
    const el = $('#saved');
    if (el) el.textContent = { saved: 'Saved', saving: 'Saving…', error: 'Not saved, retrying…' }[st] || '';
  }
  function stash() {
    if (!SV.rid) return;
    if (Object.keys(SV.pending).length) LS.set('avris.out.' + SV.rid, JSON.stringify(SV.pending));
    else LS.del('avris.out.' + SV.rid);
  }
  function setField(key, value) {
    R[key] = value;
    SV.rid = R.id;
    SV.pending[key] = value;
    stash();
    setSaveState('saving');
    clearTimeout(SV.timer);
    SV.timer = setTimeout(() => flush().catch(() => {}), 450);
  }
  async function flush(keep) {
    clearTimeout(SV.timer);
    await flushPhotoMeta();
    if (SV.inflight) { try { await SV.inflight; } catch { /* handled by its own caller */ } }
    if (!Object.keys(SV.pending).length) return;
    const rid = SV.rid;
    const fields = SV.pending;
    SV.pending = {};
    SV.sending = fields;
    const base = R && R.id === rid ? R.version : undefined;
    const p = api('PUT', `/api/reports/${rid}`, { fields, base_version: base }, keep);
    SV.inflight = p;
    try {
      const res = await p;
      SV.sending = null;
      if (R && R.id === rid) {
        R.missing_count = res.missing_count; R.size = res.size; R.editors = res.editors || [];
        if (res.stale) { const keys = await pullRemote(); applyRemote(keys, ''); } else R.version = res.version;
      }
      if (!Object.keys(SV.pending).length) { LS.del('avris.out.' + rid); setSaveState('saved'); }
      if (SV.after) SV.after();
    } catch (e) {
      SV.sending = null;
      if (e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) {
        // the server refused these edits (locked, duplicate number, invalid): drop them and show the truth
        LS.del('avris.out.' + rid);
        toast(e.message, 'err');
        setSaveState('saved');
        if (R && R.id === rid) { try { const keys = await pullRemote(true); applyRemote(keys, ''); } catch { /* offline */ } }
      } else {
        SV.pending = { ...fields, ...SV.pending };
        stash();
        setSaveState('error');
        clearTimeout(SV.retry);
        SV.retry = setTimeout(() => flush().catch(() => {}), 5000);
      }
      throw e;
    } finally { SV.inflight = null; }
  }
  async function flushPhotoMeta() {
    const files = [...PH_DIRTY.keys()];
    for (const f of files) { clearTimeout(PH_DIRTY.get(f)); PH_DIRTY.delete(f); await savePhotoMeta(f); }
  }
  async function savePhotoMeta(file) {
    const rid = R && R.id;
    const p = R && R.photos.find((x) => x.file === file);
    if (!p) return;
    try { await api('PUT', `/api/reports/${rid}/photos/${file}`, { caption: p.caption, tag: p.tag, fit: p.fit || 'fill' }); }
    catch (e) { toast(e.message, 'err'); }
  }
  function queuePhotoMeta(file) {
    clearTimeout(PH_DIRTY.get(file));
    PH_DIRTY.set(file, setTimeout(() => { PH_DIRTY.delete(file); savePhotoMeta(file); }, 600));
  }
  function recoverOutbox(id) {
    const raw = LS.get('avris.out.' + id);
    if (!raw) return;
    try {
      const fields = JSON.parse(raw);
      for (const k of Object.keys(fields)) { R[k] = fields[k]; SV.pending[k] = fields[k]; }
      SV.rid = id;
      setSaveState('saving');
      flush().catch(() => {});
    } catch { LS.del('avris.out.' + id); }
  }
  async function flushOutboxes() {   // edits that could not be sent earlier (offline, tab closed)
    for (const key of LS.keys().filter((k) => k.startsWith('avris.out.'))) {
      const id = key.slice('avris.out.'.length);
      if (R && R.id === id) continue;
      try {
        const fields = JSON.parse(LS.get(key));
        await api('PUT', `/api/reports/${id}`, { fields });
        LS.del(key);
      } catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 401) LS.del(key); }
    }
  }

  // ---------------------------------------------------------------- sync with teammates
  async function pullRemote(force) {
    const rid = R.id;
    const { report } = await api('GET', `/api/reports/${rid}`);
    if (!R || R.id !== rid) return [];
    const keys = [];
    for (const k of Object.keys(report)) {
      if (!force && (k in SV.pending || (SV.sending && k in SV.sending))) continue;   // my unsent edits win
      if (k === 'photos') {
        report.photos.forEach((sp) => { const lp = R.photos.find((x) => x.file === sp.file); if (lp && PH_DIRTY.has(sp.file)) { sp.caption = lp.caption; sp.tag = lp.tag; sp.fit = lp.fit; } });
      }
      if (JSON.stringify(R[k]) !== JSON.stringify(report[k])) { R[k] = report[k]; keys.push(k); }
    }
    R.version = report.version;
    return keys;
  }
  function typing() {
    const a = document.activeElement;
    return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
  }
  function applyRemote(keys, who) {
    updatePresence();
    if (!R) return;
    if (S.screen === 'step' && !R.can_edit) {
      toast(`${who || 'Someone'} ${R.deleted ? 'deleted' : 'sent'} this report.`);
      location.replace(R.deleted ? '#/' : '#/lead/' + R.id);
      return;
    }
    if (!keys.length) return;
    if (who && who !== ID.name) toast(`${who} updated this report`);
    if (S.screen === 'step') {
      const simple = keys.every((k) => fieldRegs.has(k) || ['missing', 'recommendation', 'summary_rows', 'lead_rows', 'followup_open', 'size', 'missing_count', 'updated', 'updated_by', 'history', 'editors', 'version', 'email_status', 'sent_at', 'lead_status', 'status', 'can_edit', 'deleted', 'preview_views', 'preview_ok', 'wa_number', 'wa_text', 'hour_since', 'hour_avg', 'steps', 'report_type', 'notice', 'email_subject'].includes(k));
      if (simple) keys.forEach((k) => { const reg = fieldRegs.get(k); if (reg && reg.el !== document.activeElement) reg.sync(); });
      else if (!typing()) renderStep(true);
      else S.dirtyRender = true;
      if (S.onDerived) S.onDerived();
      refreshSide();
    } else if (S.screen === 'lead' && !typing()) renderLead(true);
  }
  function updatePresence() {
    const el = $('#presence');
    if (!el) return;
    const names = (R && R.editors) || [];
    el.textContent = names.length ? `${names.join(', ')} ${names.length > 1 ? 'are' : 'is'} also on this report` : '';
    el.classList.toggle('on', names.length > 0);
  }
  function stopPolling() { clearInterval(S.poll); S.poll = null; }
  function startPolling(kind) {
    stopPolling();
    S.kind = kind;
    S.poll = setInterval(pollTick, kind === 'home' ? 8000 : 4000);
  }
  async function pollTick() {
    if (document.hidden) return;
    try {
      if (S.kind === 'home') { await loadList(true); return; }
      if (!R) return;
      const rid = R.id;
      const sy = await api('GET', `/api/reports/${rid}/sync?v=${R.version}`);
      if (!R || R.id !== rid) return;
      R.editors = sy.editors;
      updatePresence();
      if (sy.changed) { const keys = await pullRemote(); applyRemote(keys, sy.updated_by); }
    } catch { /* offline: try again next tick */ }
  }

  // ---------------------------------------------------------------- layout pieces
  function screen(o, keep) {
    const y = keep ? window.scrollY : 0;
    document.body.classList.toggle('dark', !!o.dark);
    $('#theme').setAttribute('content', o.dark ? INK : GROUND);
    const anim = !keep && !REDUCED() ? ' enter enter-' + NAV.dir : '';
    const cls = 'screen' + (o.wide ? ' wide' : '') + (o.size ? ' s-' + o.size : '') + (o.aside ? ' has-aside' : '') + anim;
    const main = o.aside ? h('div', { class: 'cols2' }, h('div', { class: 'col-main' }, o.body), h('aside', { class: 'col-side', id: 'side' }, o.aside)) : o.body;
    $('#app').replaceChildren(h('div', { class: cls },
      h('header', null, o.header), h('main', null, main), o.footer ? h('footer', null, o.footer) : null));
    window.scrollTo(0, y);
  }
  const tag = (...parts) => h('div', { class: 'tag' }, parts.map(([t, strong], i) => [i ? h('span', { class: 'sep' }, '/') : null, h('span', { class: strong ? '' : 'soft' }, t)]));
  const title = (t, hint) => [h('h1', null, t), hint ? h('p', { class: 'hint' }, hint) : null];
  const btn = (text, kind, onclick, o = {}) => h('button', { type: 'button', class: ['btn', kind, o.fixed && 'fixed', o.small && 'small'].filter(Boolean).join(' '), style: o.w ? `width:${o.w}px` : null, onclick, disabled: o.disabled, title: o.title }, text);
  const dangerChip = (text, onclick) => h('button', { type: 'button', class: 'chip danger', onclick }, text);
  const goHome = () => { location.hash = '#/'; };
  const ord = (n, el) => { if (el) el.style.order = n; return el; };   // phone order inside a two-column layout
  // Each report type has its own list of steps: [title, hint, key]. The last step is always Check and send.
  const STEPS = () => (R && R.steps) || S.meta.steps;
  const LAST = () => STEPS().length - 1;
  const KEY = (n) => (STEPS()[n] || [])[2];
  const POST = 'Post-installation', INST = 'Installation';
  const isPostR = () => !!R && R.report_type === POST;
  const isInstR = () => !!R && R.report_type === INST;
  const typeShort = (t) => (t === POST ? 'Post-installation' : t === INST ? 'Installation' : 'Pre-installation');
  const TYPE_TAG = (t) => (t === POST ? 'POST' : t === INST ? 'INSTALL' : 'PRE');

  // ---------------------------------------------------------------- motion, pop-ups and the report overview
  const REDUCED = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const NAV = { dir: 'fade', last: null };
  function navDir(hash) {
    const rank = (x) => {
      let m;
      if (x == null) return null;
      if ((m = /^\/r\/[a-f0-9]+\/(\d+)$/.exec(x))) return [2, +m[1]];
      if (/\/preview$/.test(x)) return [3, 0];
      if (/^\/lead\//.test(x)) return [4, 0];
      if (x === '/me') return [1, 0];
      return [0, 0];
    };
    const a = rank(NAV.last), b = rank(hash);
    NAV.last = hash;
    if (!a || (a[0] === b[0] && a[1] === b[1])) return 'fade';
    if (a[0] === b[0]) return b[1] > a[1] ? 'fwd' : 'back';
    return b[0] > a[0] ? 'fwd' : 'back';
  }
  const svgEl = (markup) => { const t = document.createElement('span'); t.innerHTML = markup.trim(); return t.firstChild; };
  const ICONS = {
    check: '<svg viewBox="0 0 52 52" class="ico ico-check"><circle cx="26" cy="26" r="23"/><path d="M15 27l7 7 15-16"/></svg>',
    warn: '<svg viewBox="0 0 52 52" class="ico ico-warn"><path d="M26 6l22 40H4z"/><path d="M26 21v12M26 38v1"/></svg>',
    q: '<svg viewBox="0 0 52 52" class="ico ico-q"><circle cx="26" cy="26" r="23"/><path d="M20 20a6 6 0 1 1 9 5c-2 1-3 2-3 5M26 37v1"/></svg>',
  };
  function modal({ title, body, actions = [{ label: 'OK', kind: 'primary', value: true }], tone = '', icon = '', wide = false }) {
    return new Promise((resolve) => {
      const prev = document.activeElement;
      let done = false;
      const onKey = (e) => { if (e.key === 'Escape') close(false); };
      const close = (v) => {
        if (done) return;
        done = true;
        wrap.classList.add('out');
        document.removeEventListener('keydown', onKey);
        setTimeout(() => { wrap.remove(); if (prev && prev.focus) { try { prev.focus(); } catch { /* gone */ } } }, REDUCED() ? 0 : 200);
        resolve(v);
      };
      // an action with href is a real link (opens WhatsApp and the like without being blocked as a pop-up)
      const btns = actions.map((a) => (a.href ? h('a', { class: 'btn ' + (a.kind || ''), href: a.href, target: '_blank', rel: 'noopener', onclick: () => close(a.value) }, a.label)
        : btn(a.label, a.kind || '', () => close(a.value))));
      const box = h('div', { class: 'modal ' + tone + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog', tabindex: '-1' },
        h('button', { type: 'button', class: 'modal-x', 'aria-label': 'Close', onclick: () => close(false) }, '×'),
        icon && ICONS[icon] ? h('div', { class: 'modal-icon' }, svgEl(ICONS[icon])) : null,
        title ? h('h2', null, title) : null,
        body ? (typeof body === 'string' ? h('p', null, body) : body) : null,
        btns.length ? h('div', { class: 'modal-actions' }, btns) : null);
      const wrap = h('div', { class: 'modal-wrap', onclick: (e) => { if (e.target === wrap) close(false); } }, box);
      clearTimeout(toastTimer); $('#toast').className = '';   // the pop-up replaces any message in progress
      document.body.append(wrap);
      document.addEventListener('keydown', onKey);
      setTimeout(() => (btns[btns.length - 1] || box).focus(), 40);
    });
  }
  const ask = (title, body, yes = 'Continue', tone = '') => modal({
    title, body, tone, icon: tone === 'danger' ? 'warn' : 'q',
    actions: [{ label: 'Cancel', value: false }, { label: yes, kind: tone === 'danger' ? 'danger' : 'primary', value: true }],
  });
  function countUp(el, to, { dec = 0, ms = 900 } = {}) {
    if (!(to > 0) || REDUCED()) { el.textContent = to > 0 ? to.toFixed(dec) : '0'; return; }
    const t0 = performance.now();
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3);
      el.textContent = (to * e).toFixed(dec);
      if (k < 1) requestAnimationFrame(tick);
    };
    el.textContent = (0).toFixed(dec);
    requestAnimationFrame(tick);
  }
  // Loading scene: food scraps drop into a CHUGG-style digester, it fills, a sprout grows, and the cycle repeats.
  const LOADER_SVG = `<svg viewBox="0 0 240 150" class="ld-scene" aria-hidden="true">
    <line x1="20" y1="132" x2="220" y2="132" class="ld-ground"/>
    <g class="ld-drop ld-d1"><rect x="104" y="-14" width="12" height="12"/></g>
    <g class="ld-drop ld-d2"><circle cx="128" cy="-8" r="7"/></g>
    <g class="ld-drop ld-d3"><rect x="114" y="-14" width="14" height="10" rx="3"/></g>
    <clipPath id="ld-clip"><rect x="84" y="62" width="72" height="68"/></clipPath>
    <g clip-path="url(#ld-clip)"><rect x="84" y="62" width="72" height="68" class="ld-fill"/>
      <path d="M84 70 q9 -6 18 0 t18 0 t18 0 t18 0 t18 0 t18 0 v60 h-108z" class="ld-wave"/></g>
    <rect x="82" y="60" width="76" height="72" class="ld-bin"/>
    <rect x="76" y="52" width="88" height="10" class="ld-lid"/>
    <g class="ld-sprout"><path d="M120 52 v-20"/><path d="M120 40 q-14 -2 -16 -14 q14 0 16 14z" class="ld-leaf"/><path d="M120 34 q12 -3 15 -14 q-13 1 -15 14z" class="ld-leaf ld-leaf2"/></g>
    <g class="ld-gear"><circle cx="196" cy="22" r="9"/><path d="M196 7v6M196 31v6M181 22h6M205 22h6M185 11l4 4M203 29l4 4M185 33l4-4M203 15l4-4"/></g>
  </svg>`;
  function loaderScene(messages) {
    const msg = h('div', { class: 'ld-msg', 'aria-live': 'polite' }, messages[0]);
    const el = h('div', { class: 'ld' }, svgEl(LOADER_SVG), h('div', { class: 'ld-bar' }, h('i')), msg, h('div', { class: 'ld-dots' }, h('i'), h('i'), h('i')));
    let i = 0;
    const timer = setInterval(() => {
      if (!el.isConnected) { clearInterval(timer); return; }
      if (i >= messages.length - 1) return;   // stay on the last message
      i += 1;
      msg.classList.remove('swap'); void msg.offsetWidth; msg.classList.add('swap');
      msg.textContent = messages[i];
    }, 1700);
    return el;
  }
  // Side column on wide screens while filling a report: every section, its state, and a jump link.
  function stepNav() {
    const steps = STEPS();
    const miss = new Set((R.missing || []).map(([, st]) => st));
    const done = steps.length - miss.size;
    const size = R.size || effSize(R);
    return h('nav', { class: 'snav', 'aria-label': 'Report sections' },
      h('div', { class: 'snav-cust' }, h('span', { class: 'tl' }, 'REPORT'), h('b', null, R.customer || 'Untitled visit'),
        h('small', null, [R.report_no, R.waste_kg ? R.waste_kg + ' kg/day' : '', size].filter((x) => x && x !== '---').join(' · '))),
      h('div', { class: 'snav-head' }, h('span', { class: 'tl' }, 'SECTIONS'), h('b', null, `${done} of ${steps.length} complete`)),
      h('div', { class: 'bar' }, h('i', { class: 'bar-fill', style: `width:${Math.round((done / steps.length) * 100)}%` })),
      h('ol', null, steps.map(([name], i) => h('li', null, h('button', {
        type: 'button', class: 'snav-i' + (i === S.step ? ' cur' : '') + (miss.has(i) ? ' todo' : ' done'),
        'aria-current': i === S.step ? 'step' : null, onclick: () => { if (i !== S.step) goStep(i); },
      }, h('span', { class: 'n' }, miss.has(i) ? String(i + 1) : '✓'), h('span', { class: 't' }, name),
        miss.has(i) ? h('span', { class: 'flag' }, 'to fill') : null)))));
  }
  function refreshSide() {
    const el = $('#side');
    if (!el || S.screen !== 'step') return;
    el.replaceChildren(S.step === LAST() ? reportOverview({ dark: true }) : stepNav());
  }
  function lightbox(photos, start) {
    let i = start;
    const img = h('img', { alt: '' }), cap = h('p', { class: 'lb-cap' }), count = h('span', { class: 'muted' });
    const show = async () => {
      const p = photos[i];
      cap.textContent = (p.caption || '').trim() || p.tag || 'Photo';
      count.textContent = `Photo ${i + 1} of ${photos.length}`;
      img.classList.remove('in');
      try { img.src = await blobUrl(photoPath(R.id, p.file)); } catch { img.removeAttribute('src'); }
      requestAnimationFrame(() => img.classList.add('in'));
    };
    const nav = photos.length > 1 ? h('div', { class: 'row between', style: 'margin-top:12px' },
      h('button', { type: 'button', class: 'chip', onclick: () => { i = (i - 1 + photos.length) % photos.length; show(); } }, '‹ Prev'), count,
      h('button', { type: 'button', class: 'chip', onclick: () => { i = (i + 1) % photos.length; show(); } }, 'Next ›')) : count;
    show();
    modal({ title: '', body: h('div', { class: 'lb' }, h('div', { class: 'lb-frame' }, img), cap, nav), actions: [], wide: true });
  }
  function reportOverview(o = {}) {
    const steps = STEPS();
    const missSteps = new Set((R.missing || []).map(([, st]) => st));
    const done = steps.length - missSteps.size;
    const pct = Math.round((done / steps.length) * 100);
    const size = R.size || effSize(R), cap = sizeCap(size);
    const kg = num(R.waste_kg), meals = num(R.meals);
    const util = kg && cap ? Math.round((kg / cap) * 100) : 0;
    const people = (R.people || []).filter((p) => (p.name || '').trim()).length;
    const photos = R.photos || [];

    const C = 2 * Math.PI * 34;
    const ring = svgEl(`<svg viewBox="0 0 80 80" class="ring"><circle cx="40" cy="40" r="34" class="ring-bg"/><circle cx="40" cy="40" r="34" class="ring-fg" stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${C.toFixed(1)}" transform="rotate(-90 40 40)"/></svg>`);
    const pctEl = h('b', null, '0');
    const head = h('div', { class: 'ov-head' },
      h('div', { class: 'ring-wrap' }, ring, h('div', { class: 'ring-num' }, pctEl, h('small', null, '%'))),
      h('div', { class: 'grow' },
        h('div', { class: 'ov-kicker' }, (R.status === 'sent' ? 'COMPLETED · ' : 'OVERVIEW · ') + typeShort(R.report_type).toUpperCase()),
        h('div', { class: 'ov-title' }, R.customer || 'Untitled visit'),
        h('div', { class: 'ov-sub' }, [R.report_no, fmtDate(R.visit_date), R.site_type].filter((x) => x && x !== '---' && x !== '—').join(' · ')),
        h('div', { class: 'ov-sub' }, missSteps.size ? `${done} of ${steps.length} sections complete · ${R.missing.length} to fill` : `All ${steps.length} sections complete`)));

    const track = h('div', { class: 'track', role: 'list', 'aria-label': 'Sections of the report' }, steps.map(([name], i) => {
      const st = missSteps.has(i) ? 'todo' : 'done';
      const cur = S.screen === 'step' && S.step === i;
      return h(R.can_edit ? 'button' : 'span', {
        type: R.can_edit ? 'button' : null, role: 'listitem', class: `seg ${st}${cur ? ' cur' : ''}`, style: `--i:${i}`,
        title: `${i + 1}. ${name}${st === 'todo' ? ' (still to fill)' : ''}`,
        onclick: R.can_edit ? () => { location.hash = `#/r/${R.id}/${i + 1}`; } : null,
      }, h('i', null), h('span', null, String(i + 1)));
    }));

    const tile = (label, value, unit, opts = {}) => {
      const v = h('b', null, '—');
      const el = h('div', { class: 'tile' + (opts.accent ? ' accent' : ''), style: `--i:${opts.i || 0}` },
        h('span', { class: 'tl' }, label), h('div', { class: 'tv' }, v, unit ? h('small', null, ' ' + unit) : null));
      if (typeof value === 'number') { if (value > 0) countUp(v, value, { dec: opts.dec || 0 }); else v.textContent = '—'; }
      else v.textContent = value || '—';
      return el;
    };
    const hr = hourShow(R.hour_reading), since = R.hour_since, avg = R.hour_avg;
    const instDone = isInstR() ? [...(S.meta.inst_checks || []).filter(([k, n, , kind]) => !icMiss(k, n, kind).length), ...(S.meta.inst_stickers || []).filter(([k, n]) => !stMiss(k, n).length)].length : 0;
    const instTotal = (S.meta.inst_checks || []).length + (S.meta.inst_stickers || []).length;
    const instYes = isInstR() ? (S.meta.inst_checks || []).filter(([k, , , kind]) => (kind === 'reading' ? String(R[`ic_${k}_val`] || '').trim() : R[`ic_${k}`] === 'Yes')).length : 0;
    const tiles = isInstR() ? h('div', { class: 'tiles' },
      tile('PLANT', R.plant_model || '—', '', { i: 0, accent: !!R.plant_model }),
      tile('PLANT NO', R.plant_no || '—', '', { i: 1 }),
      tile('INSTALLED', R.install_date || '—', '', { i: 2 }),
      tile('HARDNESS', num(R.ic_hardness_val), R.ic_hardness_val ? 'ppm' : '', { i: 3 }),
      tile('CHECKLIST', `${instDone}/${instTotal}`, '', { i: 4, accent: true }),
      tile('STICKERS', `${(S.meta.inst_stickers || []).filter(([k]) => R[`st_${k}`] === 'Yes').length}/4`, '', { i: 5 }),
      tile('PEOPLE', people, '', { i: 6 }),
      tile('PHOTOS', photos.length, '', { i: 7 })) : isPostR() ? h('div', { class: 'tiles' },
      tile('GAS', R.gas_flame || '—', '', { i: 0, accent: !!R.gas_flame }),
      tile('HOUR METRE', hr || '—', '', { i: 1, accent: true }),
      tile('SINCE LAST', since > 0 ? since : 0, since > 0 ? 'hrs' : '', { i: 2, dec: since % 1 ? 1 : 0 }),
      tile('HRS / DAY', avg > 0 ? avg : 0, '', { i: 3, dec: avg % 1 ? 1 : 0 }),
      tile('WASTE / DAY', kg, kg ? 'kg' : '', { i: 4, dec: kg % 1 ? 1 : 0 }),
      tile('CHECKS', `${(S.meta.checks || []).filter(([k]) => R[k]).length}/${(S.meta.checks || []).length}`, '', { i: 5 }),
      tile('PEOPLE MET', people, '', { i: 6 }),
      tile('PHOTOS', photos.length, '', { i: 7 })) : h('div', { class: 'tiles' },
      tile('WASTE / DAY', kg, kg ? 'kg' : '', { i: 0, dec: kg % 1 ? 1 : 0, accent: true }),
      tile('MEALS / DAY', meals, '', { i: 1 }),
      tile('WASTE / MEAL', kg && meals ? Math.round((kg * 1000) / meals) : 0, kg && meals ? 'g' : '', { i: 2 }),
      tile('RECOMMENDED', size || '—', '', { i: 3, accent: !!size }),
      tile('PLANT SPACE', R.plant_l && R.plant_w ? `${R.plant_l} × ${R.plant_w}` : '—', R.plant_l && R.plant_w ? 'ft' : '', { i: 4 }),
      tile('TO KITCHEN', num(R.dist), num(R.dist) ? 'm' : '', { i: 5 }),
      tile('PEOPLE MET', people, '', { i: 6 }),
      tile('PHOTOS', photos.length, '', { i: 7 }));

    const fill = h('i', { class: 'bar-fill' + (util > 100 ? ' over' : '') });
    const instPct = Math.round((100 * instYes) / Math.max(1, (S.meta.inst_checks || []).length));
    const gauge = isInstR() ? h('div', { class: 'gauge' },
      h('div', { class: 'row between' }, h('span', { class: 'tl' }, 'INSTALLED ON THIS VISIT (ROWS 10 TO 21)'), h('b', null, `${instPct}%`)),
      h('div', { class: 'bar' }, fill),
      h('div', { class: 'gsub' }, instPct === 100 ? 'Every installation row was done on this visit.' : `${instYes} of ${(S.meta.inst_checks || []).length} rows done. The others are pending or not in scope.`)) : h('div', { class: 'gauge' },
      h('div', { class: 'row between' }, h('span', { class: 'tl' }, 'PLANT UTILISATION'), h('b', null, util ? `${util}%` : '—')),
      h('div', { class: 'bar' }, fill),
      h('div', { class: 'gsub' }, util ? `${kg} of ${cap} kg/day on ${size}${util > 100 ? '. Over capacity: consider a larger plant or more units.' : util < 40 ? '. Plenty of headroom.' : '.'}` : 'Fill in waste per day and the plant size to see this.'));

    const tagsList = [...(isPostR() || isInstR() ? [] : R.issues || []).map((x) => ['issue', x]),
      ...(isInstR() ? (S.meta.inst_checks || []).filter(([k, , , kind]) => kind !== 'reading' && R[`ic_${k}`] && R[`ic_${k}`] !== 'Yes').map(([k, n]) => ['issue', `Row ${n}: ${R[`ic_${k}_reason`] || R[`ic_${k}`]}`]) : []),
      R.cust_name ? ['', 'Approved by: ' + R.cust_name] : null,
      R.followup ? ['follow', 'Follow-up: ' + R.followup + (R.followup !== 'No' && (R.followup_when || '').trim() ? ', ' + R.followup_when.trim() : '')] : null,
      !isPostR() && !isInstR() && R.segregated ? ['', 'Segregated: ' + R.segregated] : null].filter(Boolean);
    const tagRow = tagsList.length ? h('div', { class: 'chips ov-tags' }, tagsList.map(([k, t], i) => h('span', { class: 'chip ' + (k === 'issue' ? 'issue' : k === 'follow' ? 'on' : 'plain'), style: `--i:${i}` }, t))) : null;

    const strip = photos.length ? h('div', { class: 'pstrip' }, photos.slice(0, 8).map((p, i) => {
      const im = h('img', { alt: p.caption || p.tag || 'Photo' });
      blobUrl(photoPath(R.id, p.file)).then((u) => { im.src = u; }).catch(() => {});
      return h('button', { type: 'button', class: 'pthumb', style: `--i:${i}`, title: (p.caption || p.tag || 'Photo') + ' (tap to enlarge)', onclick: () => lightbox(photos, i) }, im);
    })) : null;

    const el = h('section', { class: 'overview' + (o.dark ? ' on-dark' : '') }, head, track, tiles, gauge, tagRow, strip);
    const go = () => {
      const fg = ring.querySelector('.ring-fg');
      if (fg) fg.style.strokeDashoffset = (C * (1 - pct / 100)).toFixed(1);
      fill.style.width = (isInstR() ? instPct : Math.min(util, 100)) + '%';
      countUp(pctEl, pct);
    };
    requestAnimationFrame(() => requestAnimationFrame(go));
    return el;
  }

  // capital letters: the same rules the engine applies when a report is generated
  const SMALL_WORDS = new Set(['of', 'and', 'the', 'for', 'at', 'in', 'on', 'by', 'to', 'a', 'an', '&']);
  function capWords(s) {
    let first = true;
    return String(s || '').split(/(\s+)/).map((tok) => {
      if (!tok || /^\s+$/.test(tok)) return tok;
      const m = /^([^A-Za-z0-9]*)([a-z][a-z'\u2019.-]*)(.*)$/.exec(tok);
      const wasFirst = first; first = false;
      if (m && tok === tok.toLowerCase() && !tok.includes('@') && !(!wasFirst && SMALL_WORDS.has(m[2]))) return m[1] + m[2][0].toUpperCase() + m[2].slice(1) + m[3];
      return tok;
    }).join('');
  }
  const capSentences = (s) => String(s || '').replace(/(^|[.!?]\s+|\n\s*)([a-z])/g, (_, a, b) => a + b.toUpperCase()).replace(/\bi\b(?=[\s'\u2019,.!?]|$)/g, 'I');
  const CAPS = { words: capWords, sentences: capSentences, lower: (s) => String(s || '').trim().toLowerCase(), upper: (s) => String(s || '').trim().toUpperCase() };
  const CAP_OF = { customer: 'words', address: 'words', prepared_by: 'words', cust_name: 'words', cust_email: 'lower', includes_other: 'sentences', serial_no: 'upper', issues_text: 'sentences', existing_system: 'sentences', waste_how: 'sentences',
    peak: 'sentences', bulk: 'sentences', route: 'sentences', rec_extra: 'sentences', followup_when: 'sentences', remarks: 'sentences' };

  function fieldEl(label, o) {
    const input = h(o.multi ? 'textarea' : 'input', { rows: o.multi ? 3 : null, type: o.multi ? null : (o.type || 'text'), inputmode: o.inputmode, placeholder: o.ph, autocomplete: 'off', spellcheck: o.spell ? 'true' : null, maxlength: o.max || 4000, readonly: o.readonly ? 'readonly' : null,
      autocapitalize: o.cap === 'words' ? 'words' : o.cap === 'sentences' ? 'sentences' : o.cap === 'upper' ? 'characters' : o.cap === 'lower' ? 'off' : null });
    input.value = o.get() || '';
    input.addEventListener('input', () => { o.set(input.value); if (o.onInput) o.onInput(); });
    if (o.cap && CAPS[o.cap]) {   // tidy capital letters when the person leaves the field
      input.addEventListener('change', () => {
        const v = CAPS[o.cap](input.value);
        if (v !== input.value) { input.value = v; o.set(v); if (o.onInput) o.onInput(); }
      });
    }
    return { el: h('label', { class: 'field' }, h('span', { class: 'label' }, label), h('div', { class: 'box' }, input)), input };
  }
  // example amounts: pre-filled on a new report and marked until someone types over them or keeps them
  const isEx = (key) => !!(R && (R.examples || []).includes(key));
  function keepExamples(keys) {
    R.examples = (R.examples || []).filter((k) => !keys.includes(k));
    setField('examples', R.examples);
    fieldRegs.forEach((reg) => { if (reg.paintEx) reg.paintEx(); });
    if (S.onExamples) S.onExamples();
    refreshSide();
  }
  function F(key, label, o = {}) {
    const exRow = h('div', { class: 'exrow' });
    let wrapEl = null;
    const paintEx = () => {
      const on = isEx(key);
      if (wrapEl) wrapEl.classList.toggle('is-example', on);
      exRow.replaceChildren(...(on ? [h('span', { class: 'extag' }, 'EXAMPLE'),
        h('span', { class: 'extxt' }, 'Type the real figure, or keep it if it is right.'),
        h('button', { type: 'button', class: 'chip tiny', onclick: () => keepExamples([key]) }, 'Keep')] : []));
    };
    const { el, input } = fieldEl(label, { cap: CAP_OF[key], ...o, get: () => R[key], set: (v) => {
      if (isEx(key)) { R.examples = R.examples.filter((k) => k !== key); paintEx(); if (S.onExamples) S.onExamples(); }   // the engine drops it too
      setField(key, v);
    } });
    wrapEl = h('div', { class: 'fwrap' }, el, exRow);
    paintEx();
    fieldRegs.set(key, { el: input, sync: () => { input.value = R[key] || ''; paintEx(); }, paintEx });
    return wrapEl;
  }
  function exampleBar(stepKey) {
    const keys = () => Object.entries(S.meta.examples || {}).filter(([k, v]) => v[2] === stepKey && isEx(k)).map(([k]) => k);
    const box = h('div');
    const paint = () => {
      const k = keys();
      box.replaceChildren(...(k.length ? [h('div', { class: 'notice exbar', style: 'margin:0' },
        h('div', null, `${k.length} example amount${k.length === 1 ? '' : 's'} on this step, marked EXAMPLE. Replace ${k.length === 1 ? 'it' : 'them'} with the real figure${k.length === 1 ? '' : 's'} from the site, or keep any that are right. The report cannot be generated until each one is checked.`),
        h('div', { style: 'margin-top:8px' }, h('button', { type: 'button', class: 'chip tiny', onclick: () => keepExamples(k) }, `Keep all ${k.length} as they are`)))] : []));
    };
    S.onExamples = paint;
    paint();
    return box;
  }
  function PF(i, key, label, ph, o = {}) {
    const cap = o.cap || (key === 'name' || key === 'designation' ? 'words' : key === 'email' ? 'lower' : null);
    return fieldEl(label, { ph, cap, ...o, get: () => R.people[i][key], set: (v) => { R.people[i][key] = v; setField('people', R.people); } }).el;
  }
  function chips(opts, key, o = {}) {
    const wrap = h('div', { class: 'chips' + (o.small ? ' small' : '') + (o.multi ? ' multi' : ''), role: 'group' });
    const btns = new Map();
    const count = o.multi ? h('span', { class: 'mcount' }) : null;
    const on = (v) => (o.multi ? (R[key] || []).includes(v) : R[key] === v);
    const paint = () => {
      btns.forEach((b, v) => { b.classList.toggle('on', on(v)); b.setAttribute('aria-pressed', on(v)); });
      if (count) { const n = (R[key] || []).length; count.textContent = n ? `${n} of ${opts.length} selected` : `None selected yet · ${opts.length} options`; }
    };
    const put = (nv) => { setField(key, nv); paint(); if (o.onChange) o.onChange(); };
    opts.forEach((v) => {
      const b = h('button', { type: 'button', class: 'chip', 'data-v': v, onclick: () => {
        put(o.multi ? (on(v) ? R[key].filter((x) => x !== v) : [...(R[key] || []), v]).sort((a, c) => opts.indexOf(a) - opts.indexOf(c)) : (R[key] === v ? '' : v));
      } }, o.multi ? h('span', { class: 'tick', 'aria-hidden': 'true' }) : null, v);
      btns.set(v, b); wrap.append(b);
    });
    fieldRegs.set(key, { el: wrap, sync: () => { paint(); if (o.onChange) o.onChange(true); } });
    paint();
    if (!o.multi) return wrap;
    const bar = h('div', { class: 'mbar' }, count,
      h('button', { type: 'button', class: 'linkbtn', onclick: () => put([...opts]) }, 'Select all'),
      h('button', { type: 'button', class: 'linkbtn', onclick: () => put([]) }, 'Clear'));
    return h('div', { class: 'multiwrap' }, bar, wrap);
  }
  const group = (label, node) => h('div', { class: 'group' }, h('span', { class: 'label' }, label), node);
  const cols = (...c) => h('div', { class: 'cols' }, c);
  const sumRows = (rows) => h('div', { class: 'sum' }, rows.map(([k, v]) => h('div', { class: 'r' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v))));

  // ---------------------------------------------------------------- tap-first inputs
  // Dates are stored as dd/mm/yyyy (as printed) and picked with the phone's own calendar.
  const toIso = (v) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec((v || '').trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
  const fromIso = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const todayDmy = () => { const d = new Date(); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
  function DF(key, label, o = {}) {
    const input = h('input', { type: 'date', class: 'datein', 'aria-label': label, max: o.max || null });
    input.value = toIso(R[key]);
    const put = (v) => { input.value = toIso(v); setField(key, v); if (o.onChange) o.onChange(); };
    input.addEventListener('change', () => put(fromIso(input.value)));
    const quick = h('div', { class: 'chips small', style: 'margin-top:6px' },
      h('button', { type: 'button', class: 'chip tiny', onclick: () => put(todayDmy()) }, 'Today'),
      o.clear ? h('button', { type: 'button', class: 'chip tiny outline', onclick: () => put('') }, 'Clear') : null);
    fieldRegs.set(key, { el: input, sync: () => { input.value = toIso(R[key]); } });
    return h('label', { class: 'field' }, h('span', { class: 'label' }, label), h('div', { class: 'box' }, input), quick);
  }
  // One answer from a list, with Other for anything not on it. The tapped label is what prints.
  function pickOne(opts, get, set, o = {}) {
    const wrap = h('div', { class: 'stack', style: 'gap:6px' });
    const row = h('div', { class: 'chips' + (o.small ? ' small' : ''), role: 'radiogroup' });
    const other = h('input', { type: 'text', placeholder: o.ph || 'Type it here', maxlength: 120, autocapitalize: o.cap === 'words' ? 'words' : 'sentences', 'aria-label': (o.label || '') + ' (other)' });
    const otherBox = h('div', { class: 'field' }, h('div', { class: 'box' }, other));
    let mode = '';
    const match = (v) => opts.find((o) => o.toLowerCase() === String(v || '').trim().toLowerCase());
    const paint = () => {
      let v = get() || '';
      if (match(v) && match(v) !== v) { v = match(v); set(v); }   // same word, other capitals: use the listed one
      if (mode !== 'other') mode = v && !opts.includes(v) ? 'other' : '';
      [...row.children].forEach((b) => { const on = b.dataset.v === '\u0000other' ? mode === 'other' : mode !== 'other' && b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      otherBox.style.display = mode === 'other' ? '' : 'none';
      if (mode === 'other' && document.activeElement !== other) other.value = opts.includes(v) ? '' : v;
    };
    opts.forEach((v) => row.append(h('button', { type: 'button', class: 'chip', 'data-v': v, onclick: () => { mode = ''; set(get() === v ? '' : v); paint(); } }, v)));
    if (o.other !== false) row.append(h('button', { type: 'button', class: 'chip', 'data-v': '\u0000other', onclick: () => {
      if (mode === 'other') { mode = ''; if (!opts.includes(get())) set(''); } else { mode = 'other'; if (opts.includes(get())) set(''); setTimeout(() => other.focus(), 30); }
      paint();
    } }, o.otherLabel || 'Other'));
    other.addEventListener('input', () => set(other.value));
    other.addEventListener('change', () => { const v = o.cap === 'words' ? capWords(other.value.trim()) : capSentences(other.value.trim()); other.value = v; set(v); });
    wrap.append(row, otherBox);
    paint();
    wrap.repaint = paint;
    return wrap;
  }
  function P1(key, opts, o = {}) {
    const el = pickOne(opts, () => R[key], (v) => { setField(key, v); if (o.onChange) o.onChange(); }, o);
    fieldRegs.set(key, { el, sync: () => el.repaint() });
    return el;
  }
  // Two-chip Yes / No toggle
  const YN = (key, o = {}) => chips(S.meta.yes_no, key, o);
  // CHUGG size: tap one of 75, 150, 225 ... 525. With a waste figure, the recommended size is marked.
  function sizePicker(key, label, o = {}) {
    const note = h('div');
    const paint = () => {
      const rec = o.recommend ? recSize(R.waste_kg) : '';
      [...row.children].forEach((b) => { b.classList.toggle('rec', b.dataset.v === rec); });
      const kg = num(R.waste_kg), cap = sizeCap(R[key]);
      const lines = [];
      if (rec) lines.push(['', `Waste ${kg} kg a day: recommended ${rec}.`]);
      if (o.recommend && kg > (S.meta.size_max || 525)) lines.push(['big', `${kg} kg a day is more than our largest standard plant (CHUGG ${S.meta.size_max || 525}). AVRIS builds custom solutions for larger sites: ask the customer to talk to the AVRIS team on ${S.meta.avris_phone} or ${S.meta.crm_email}. The report says this too.`]);
      else if (R[key] && kg && cap < kg) lines.push(['warn', `${R[key]} takes up to ${cap} kg a day, less than the ${kg} kg of waste.`]);
      note.replaceChildren(...lines.map(([k, t]) => (k === 'big' ? h('div', { class: 'notice ok', style: 'margin:6px 0 0' }, t) : h('p', { class: 'hint' + (k ? ' warntxt' : ''), style: 'margin:4px 0 0' }, t))));
    };
    const row = chips(S.meta.plant_sizes, key, { onChange: () => { if (o.recommend) LS.del('avris.autosize.' + R.id); paint(); if (o.onChange) o.onChange(); } });   // a tap is a deliberate pick
    row.classList.add('sizes');
    setTimeout(paint, 0);
    return group(label, h('div', null, row, note));
  }
  // + / - for a small whole number
  function stepper(key, label, o = {}) {
    const val = h('input', { type: 'text', inputmode: 'numeric', class: 'stepval', 'aria-label': label, maxlength: 4 });
    const put = (v) => { const n = Math.max(0, Math.min(o.max || 999, parseInt(String(v).replace(/\D/g, ''), 10) || 0)); val.value = n ? String(n) : ''; setField(key, n ? String(n) : ''); };
    val.value = R[key] || '';
    val.addEventListener('change', () => put(val.value));
    const minus = h('button', { type: 'button', class: 'chip stepbtn', 'aria-label': 'Less', onclick: () => put((parseInt(R[key], 10) || 0) - 1) }, '−');
    const plus = h('button', { type: 'button', class: 'chip stepbtn', 'aria-label': 'More', onclick: () => put((parseInt(R[key], 10) || 0) + 1) }, '+');
    fieldRegs.set(key, { el: val, sync: () => { val.value = R[key] || ''; } });
    return group(label, h('div', { class: 'stepper' }, minus, val, plus));
  }

  // ---------------------------------------------------------------- numbers shared with the server
  const num = (s) => parseFloat(String(s || '').replace(/[^\d.]/g, '')) || 0;
  const sizeCap = (size) => parseInt((String(size || '').match(/\d+/) || ['0'])[0], 10);
  // CHUGG sizes go up in steps of 75 kg/day, to 525. The next size up from the waste per day is recommended (250 kg: CHUGG 300).
  const recSize = (kg) => { kg = num(kg); if (!(kg > 0)) return ''; const st = S.meta.size_step || 75, mx = S.meta.size_max || 525; return 'CHUGG ' + Math.max(st, Math.min(Math.ceil(kg / st) * st, mx)); };
  const effSize = (r) => (r.report_type === POST || r.report_type === INST ? r.plant_model || '' : r.plant_size || recSize(r.waste_kg));
  function recParas(r) {
    const size = effSize(r) || 'CHUGG ___';
    const out = [S.meta.rec_p1.replace('{size}', size).replace('{cap}', sizeCap(size) || '___')];
    if ((r.rec_extra || '').trim()) out.push(r.rec_extra.trim());
    out.push(S.meta.rec_p2.replace('{size}', size));
    const kg = num(r.waste_kg), mx = S.meta.size_max || 525;
    if (r.report_type !== POST && kg > mx) out.push(`At ${r.waste_kg} kg of waste a day, this site needs more than the largest standard plant (CHUGG ${mx}). AVRIS designs custom solutions for larger sites. Please contact the AVRIS team on ${S.meta.avris_phone} or ${S.meta.crm_email.replace(/^crm@/, 'CRM@')} to plan a system built for this site.`);
    return out;
  }

  // ---------------------------------------------------------------- startup screens
  function showLoading() {
    S.screen = 'loading';
    screen({ header: [tag(['AVRIS', true], ['Visit report', false]), ...title('Getting ready', 'Loading the report engine. This takes a few seconds the first time and is quick after that.')], body: loaderScene(['Waking up the report engine', 'Loading the PDF and Word builders', 'Opening your saved reports', 'Almost ready']) });
  }
  function showError(msg, retry) {
    screen({ header: [tag(['AVRIS', true], ['Visit report', false]), ...title('Something went wrong', msg)], body: h('div'), footer: [btn('Try again', 'primary', retry)] });
  }
  // The first screen: sign in as Bharath V (the only master login, with the password) or as an employee (a name).
  const MASTER_NAME = 'Bharath V';
  const isMasterName = (v) => /^bharath(\s+v\.?)?$/i.test(String(v || '').trim());
  function showLogin(after) {
    S.screen = 'login';
    const tab = S.loginTab || (LS.get('avris.role') === 'master' ? 'master' : 'employee');
    const pick = h('div', { class: 'roleseg', role: 'tablist', 'aria-label': 'Who is signing in' }, [['master', MASTER_NAME], ['employee', 'Employee']].map(([k, t]) =>
      h('button', { type: 'button', role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', class: 'seg-b' + (tab === k ? ' on' : ''),
        onclick: () => { if (k !== tab) { S.loginTab = k; showLogin(after); } } }, t)));
    let body, go, focus;
    if (tab === 'master') {
      let pw = '';
      const f = fieldEl('PASSWORD', { type: 'password', get: () => pw, set: (v) => { pw = v; } });
      f.input.setAttribute('autocomplete', 'current-password');
      go = async () => {
        if (!pw.trim()) { toast('Type the password.', 'err'); return; }
        if (navigator.onLine === false) { toast('Signing in as ' + MASTER_NAME + ' needs internet.', 'err'); return; }
        AUTH.pw = pw.trim();
        toast('Checking…');
        try {
          const r = await adminCall('admin');
          S.adminLinks = r; ID.name = MASTER_NAME; LS.set('avris.name', MASTER_NAME); LS.set('avris.role', 'master'); S.loginTab = null;
          toast('Signed in as ' + MASTER_NAME, 'ok'); after();
        } catch (err) { AUTH.pw = ''; toast(err.message, 'err'); }
      };
      body = h('div', { class: 'card' }, h('div', { class: 'pad stack' }, h('span', { class: 'tl' }, 'MASTER LOGIN'), h('b', { style: 'font-size:20px' }, MASTER_NAME),
        h('p', { class: 'hint', style: 'margin:0' }, 'Full register, editing completed reports, test buttons and the Google connection. The password is checked by the AVRIS Google script.'), f.el));
      focus = f.input;
    } else {
      let val = isMasterName(ID.name) ? '' : ID.name;
      const f = fieldEl('YOUR NAME', { ph: 'e.g. Priya Nair', cap: 'words', get: () => val, set: (v) => { val = v; } });
      go = () => {
        const v = val.trim();
        if (!v) { toast('Please enter your name.', 'err'); return; }
        if (isMasterName(v)) { toast(MASTER_NAME + ' signs in with the ' + MASTER_NAME + ' option and the password.', 'err'); return; }
        AUTH.pw = ''; ID.name = capWords(v).slice(0, 60); LS.set('avris.name', ID.name); LS.set('avris.role', 'employee'); S.loginTab = null; after();
      };
      body = h('div', { class: 'card' }, h('div', { class: 'pad stack' }, h('span', { class: 'tl' }, 'EMPLOYEE LOGIN'),
        h('p', { class: 'hint', style: 'margin:0' }, 'Your name is filled in as Prepared by on new reports. You only set it once on this device.'), f.el));
      focus = f.input;
    }
    focus.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
    screen({
      header: [tag(['AVRIS', true], ['Visit report', false]), ...title('Sign in', 'Who is using the tool on this device?'), pick],
      body: h('div', { class: 'stack' }, body),
      footer: [btn(tab === 'master' ? 'Sign in' : 'Continue', 'primary', go)],
    });
    setTimeout(() => focus.focus(), 50);
  }
  // ---------------------------------------------------------------- profile: employee login and master login
  // Employee login: a name on this device, filled in as Prepared by. Master login: a password checked by the
  // Google script on every request (never stored in the browser beyond this tab). Only the master login sees
  // the register, test buttons, Google connection status, usual recipients, and can reopen or delete completed reports.
  const AUTH = {
    get pw() { try { return sessionStorage.getItem('avris.admin.pw') || ''; } catch { return S.adminPw || ''; } },
    set pw(v) { try { if (v) sessionStorage.setItem('avris.admin.pw', v); else sessionStorage.removeItem('avris.admin.pw'); } catch { /* blocked */ } S.adminPw = v; },
  };
  const isAdmin = () => !!AUTH.pw;
  window.AvrisAuth = { isAdmin };
  async function adminCall(op, extra = {}) {
    const C = window.AvrisCloud;
    if (!C.enabled()) throw new Error('The Google register is not connected in this copy of the tool.');
    try { return await C.call(op, { password: AUTH.pw, ...extra }, 60000); }
    catch (e) {
      if (/unknown request/i.test(e.message || '')) throw new Error('The Google script is an older version without the master login. Update it from cloud/Code.gs (cloud/SETUP.md, step 7).');
      if (/wrong master password/i.test(e.message || '')) { AUTH.pw = ''; throw new Error('Wrong password for ' + MASTER_NAME + '.'); }
      throw e;
    }
  }
  function backupGroup() {
    const pick = h('input', { type: 'file', accept: 'application/json,.json', class: 'hidden', onchange: async () => {
      const file = pick.files && pick.files[0];
      if (!file) return;
      try {
        const res = await api('POST', '/api/restore', JSON.parse(await file.text()));
        toast(`Restored ${res.restored} report${res.restored === 1 ? '' : 's'}`, 'ok');
      } catch (e) { toast(e instanceof SyntaxError ? 'That file is not an AVRIS backup.' : e.message, 'err'); }
      pick.value = '';
    } });
    return group('BACKUP', h('div', { class: 'stack' },
      h('p', { class: 'hint' }, 'Reports are stored only in this browser on this device. Clearing browser data or switching phones loses them, so download a backup now and then. A backup holds every report and photo.'),
      btn('Download backup', '', () => download('/api/backup', 'backup')),
      h('label', { class: 'btn', style: 'cursor:pointer' }, 'Restore from backup', pick)));
  }
  function employeePane() {
    let val = ID.name;
    const f = fieldEl('YOUR NAME', { cap: 'words', get: () => val, set: (v) => { val = v; } });
    return [
      h('div', { class: 'card' }, h('div', { class: 'pad stack' },
        h('span', { class: 'tl' }, 'YOUR NAME ON REPORTS'),
        h('b', { style: 'font-size:20px' }, ID.name),
        h('p', { class: 'hint', style: 'margin:0' }, 'Your name is filled in as Prepared by on new reports and shown in the change history.'),
        f.el,
        btn('Save name', 'primary', () => { const v = val.trim(); if (!v) { toast('Please enter your name.', 'err'); return; } if (isMasterName(v)) { toast(MASTER_NAME + ' is the master login. Sign out and choose ' + MASTER_NAME + '.', 'err'); return; } ID.name = capWords(v).slice(0, 60); LS.set('avris.name', ID.name); toast('Saved', 'ok'); showMe(); }))),
      backupGroup(),
    ];
  }
  const signOut = () => { AUTH.pw = ''; S.adminLinks = null; LS.del('avris.role'); S.loginTab = null; toast('Signed out', 'ok'); if (location.hash === '#/' || !location.hash) route(); else location.hash = '#/'; };
  // Who can do what. Shown on both profiles so the split is the same everywhere.
  const ACCESS_EMP = [
    ['Start any of the three reports', 'Pre-installation, Installation and Post-installation.'],
    ['Fill in, preview and generate', 'Generate issues the report number and saves it to Google Drive.'],
    ['Send the report', 'WhatsApp and email to the customer, with the AVRIS service address in Cc.'],
    ['Download files', 'PDF, Word, CSV or all files, from the report preview.'],
    ['Back up and restore', 'Every report and photo on this device.'],
    ['Use test data, while Bharath V allows it', 'Tap Test data On or Off on Home. Fill buttons then fill practice reports.'],
  ];
  const ACCESS_MASTER = [
    ['Reopen or delete a completed report', 'Employees cannot change a report once it is generated.'],
    ['Allow or block test data for employees', 'Employees then see, or lose, the Test data switch and the Fill buttons.'],
    ['The register and Drive folder', 'Every report in the spreadsheet, with PDF and folder links.'],
    ['Extra report email addresses', 'Added to Sent to on reports sent from the master device.'],
    ['Installer name buttons', 'Turn names typed by the team into buttons for everyone, or remove them.'],
  ];
  const accessList = (rows, cls) => h('ul', { class: 'acl ' + (cls || '') }, rows.map(([a, b]) => h('li', null, h('b', null, a), h('span', null, b))));
  function testStatusLine() {
    if (!canTest()) return h('div', { class: 'notice', style: 'margin:0' }, h('b', null, 'Test data is not allowed for employees.'),
      h('div', { style: 'margin-top:4px;font-weight:400' }, `${MASTER_NAME} has turned it off. Fill reports in by hand, or ask ${MASTER_NAME} to allow it.`));
    return h('div', { class: 'stack' },
      h('div', { class: 'row between', style: 'flex-wrap:nowrap' }, h('div', null, h('b', null, testOn() ? 'Test data is ON on this device.' : 'Test data is OFF on this device.'),
        h('p', { class: 'hint', style: 'margin:4px 0 0' }, 'When it is on, every step shows Fill this step, Fill whole section and Fill whole report. They fill empty fields only. Use test data only for practice reports, never for a real customer.')), testToggle()));
  }
  function myReportsGroup() {
    const box = h('div', { class: 'stack' }, h('p', { class: 'empty spin' }, 'Counting…'));
    api('GET', '/api/reports?tab=all&q=').then(({ reports }) => {
      const types = [['Pre-installation', 'Pre-installation'], [INST, 'Installation'], [POST, 'Post-installation']];
      const cnt = (ty, st) => reports.filter((r) => (r.report_type || 'Pre-installation') === ty && r.status === st).length;
      box.replaceChildren(h('table', { class: 'mycount' }, h('thead', null, h('tr', null, h('th', null, 'Report'), h('th', null, 'In progress'), h('th', null, 'Completed'))),
        h('tbody', null, types.map(([ty, lab]) => h('tr', null, h('td', null, lab),
          h('td', null, h('button', { type: 'button', class: 'linkbtn', onclick: () => { S.tab = 'drafts'; S.ftype = ty; location.hash = '#/'; } }, String(cnt(ty, 'draft')))),
          h('td', null, h('button', { type: 'button', class: 'linkbtn', onclick: () => { S.tab = 'sent'; S.ftype = ty; location.hash = '#/'; } }, String(cnt(ty, 'sent')))))))),
        h('p', { class: 'hint', style: 'margin:0' }, 'Tap a number to open that list.'));
    }).catch((e) => box.replaceChildren(h('p', { class: 'hint' }, e.message)));
    return box;
  }
  function showMe() {
    S.screen = 'me';
    if (isAdmin()) { location.replace('#/admin'); return; }
    refreshTestState(true).then(() => { if (S.screen === 'me') { const el = $('#teststate'); if (el) el.replaceChildren(testStatusLine()); } });
    screen({
      header: [h('div', { class: 'row between' }, tag(['Profile', true], ['Employee access', false]), h('button', { type: 'button', class: 'chip outline tiny', onclick: signOut }, 'Sign out')),
        ...title(ID.name || 'Employee', 'You are signed in as an employee on this device.'),
        h('div', { class: 'rolebar' }, h('span', { class: 'rolechip emp' }, 'EMPLOYEE'), h('span', { class: 'hint', style: 'margin:0' }, `Master login: ${MASTER_NAME} only.`))],
      body: h('div', { class: 'stack' },
        group('WHAT YOU CAN DO', h('div', { class: 'stack' }, accessList(ACCESS_EMP, 'yes'),
          h('div', { class: 'row', style: 'flex-wrap:wrap' }, btn('Start a report', 'primary', newReport, { small: true }),
            btn('Reports in progress', '', () => { S.tab = 'drafts'; S.ftype = ''; location.hash = '#/'; }, { small: true }),
            btn('Completed reports', '', () => { S.tab = 'sent'; S.ftype = ''; location.hash = '#/'; }, { small: true })))),
        group(`NEEDS ${MASTER_NAME.toUpperCase()} (MASTER LOGIN)`, h('div', { class: 'stack' }, accessList(ACCESS_MASTER, 'no'),
          h('p', { class: 'hint', style: 'margin:0' }, `Need one of these? Ask ${MASTER_NAME}. To sign in as ${MASTER_NAME} on this device, sign out first.`))),
        group('TEST DATA', h('div', { id: 'teststate' }, testStatusLine())),
        group('YOUR REPORTS ON THIS DEVICE', myReportsGroup()),
        ...employeePane()),
      footer: [btn('Home', 'primary', goHome)],
    });
  }
  // ---------------------------------------------------------------- master login: admin panel
  function connGroup() {
    const out = h('div', { class: 'stack' });
    const L = S.adminLinks || {};
    const link = (href, text) => (href ? h('a', { href, target: '_blank', rel: 'noopener', class: 'btn small' }, text) : null);
    const paint = (msg, ok) => out.replaceChildren(h('div', { class: 'notice ' + (ok ? 'ok' : ok === false ? 'warn' : ''), style: 'margin:0' }, msg),
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, link(L.sheet_url, 'Open register (Sheet)'), link(L.folder_url, 'Open Drive folder'), link(L.hour_sheet_url, 'Hour metre readings'),
        btn('Test connection', '', test, { small: true })));
    const test = async () => {
      paint('Testing…');
      try { const p = await window.AvrisCloud.ping(); paint(`Connected. Script version ${p.protocol}. Email: ${p.email || 'unknown'}.` + (p.protocol >= 4 ? '' : ' This script is older than this app: update it from cloud/Code.gs.'), p.protocol >= 4); }
      catch (e) { paint(e.message, false); }
    };
    paint(window.AvrisCloud.enabled() ? 'Built-in connection to the AVRIS register. It cannot be changed from the screens.' : 'Not connected.');
    return out;
  }
  function registerGroup() {
    const box = h('div', { class: 'stack' });
    let rows = null, q = '';
    const COLS = ['Report no.', 'Type', 'Customer', 'Visit date', 'Prepared by', 'Approved by (customer)', 'Record status', 'Customer notified'];
    const search = h('input', { type: 'search', placeholder: 'Search the register', 'aria-label': 'Search the register', class: 'reg-search' });
    search.addEventListener('input', () => { q = search.value.trim().toLowerCase(); paint(); });
    const table = h('div', { class: 'reg-wrap' });
    const paint = () => {
      if (!rows) { table.replaceChildren(h('p', { class: 'empty spin' }, 'Loading the register…')); return; }
      const list = q ? rows.filter((r) => Object.values(r).join(' ').toLowerCase().includes(q)) : rows;
      if (!list.length) { table.replaceChildren(h('p', { class: 'empty' }, rows.length ? 'No rows match.' : 'The register is empty.')); return; }
      const a = (href, t) => (href ? h('a', { href, target: '_blank', rel: 'noopener' }, t) : '');
      table.replaceChildren(h('p', { class: 'hint', style: 'margin:0 0 6px' }, `${list.length} of ${rows.length} reports`),
        h('table', { class: 'reg' }, h('thead', null, h('tr', null, COLS.map((k) => h('th', null, k)), h('th', null, 'Files'))),
          h('tbody', null, list.map((r) => h('tr', { class: r['Record status'] === 'Void' ? 'void' : '' },
            COLS.map((k) => h('td', { 'data-k': k }, r[k] || (k === 'Type' ? 'Pre-installation' : '—'))),
            h('td', { 'data-k': 'Files' }, a(r.PDF, 'PDF'), ' ', a(r['Drive folder'], 'Folder')))))));
    };
    const load = async () => {
      rows = null; paint();
      try { const r = await adminCall('admin_list'); rows = r.rows || []; paint(); }
      catch (e) { table.replaceChildren(h('div', { class: 'notice warn', style: 'margin:0' }, e.message)); }
    };
    box.append(h('div', { class: 'row', style: 'flex-wrap:wrap' }, search, btn('Reload', '', load, { small: true })), table);
    load();
    return box;
  }
  function teamGroup() {
    let v = LS.get('avris.recipients') || '';
    const f = fieldEl('ALSO EMAIL THESE ADDRESSES', { ph: 'name@avristech.com, other@avristech.com', type: 'email', inputmode: 'email', get: () => v, set: (x) => { v = x; } });
    f.input.setAttribute('multiple', '');
    return h('div', { class: 'stack' },
      h('p', { class: 'hint' }, `Added to Sent to on every report sent from this device, next to the customer. ${S.meta.cc_email} is always copied (Cc) and does not need to be here.`),
      f.el, btn('Save addresses', '', () => {
        const list = v.split(/[,;\s]+/).map((a) => a.trim().toLowerCase()).filter(Boolean).filter((a) => a !== S.meta.cc_email);
        const bad = list.find((a) => !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(a));
        if (bad) { toast(`"${bad}" is not an email address.`, 'err'); return; }
        LS.set('avris.recipients', list.join(', ')); toast('Saved', 'ok');
      }));
  }
  function testGroup() {
    let mob = LS.get('avris.test.all.mobile') || '', em = LS.get('avris.test.all.email') || '';
    const allowed = () => LS.get('avris.test.allowed') !== '0';
    const save = async (allow) => {
      const d = mob.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
      if (mob.trim() && !/^[6-9]\d{9}$/.test(d)) { toast('The test mobile must be a 10-digit number.', 'err'); return; }
      if (em.trim() && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(em.trim())) { toast(`"${em}" is not an email address.`, 'err'); return; }
      try {
        const r = await adminCall('set_test', { on: allow, mobile: mob.trim() ? d : '', email: em.trim().toLowerCase() });
        applyTestState(r.test); paint();
        toast(allow ? 'Employees can use test data' : 'Test data is blocked for employees', 'ok');
      } catch (e) {
        toast(/unknown request/i.test(e.message) || /older version/i.test(e.message) ? 'The Google script needs its December update (cloud/SETUP.md, step 8) before this can be changed.' : e.message, 'err');
      }
    };
    const allowRow = h('div', { class: 'roleseg' });
    const mine = h('div');
    const paint = () => {
      allowRow.replaceChildren(...[[true, 'Allowed'], [false, 'Not allowed']].map(([v, tx]) => h('button', { type: 'button', class: 'seg-b' + (allowed() === v ? ' on' : ''), 'aria-pressed': String(allowed() === v), onclick: () => { if (allowed() !== v) save(v); } }, tx)));
      mine.replaceChildren(h('div', { class: 'row between', style: 'flex-wrap:nowrap' }, h('b', null, testOn() ? 'Test data is ON on this device.' : 'Test data is OFF on this device.'), testToggle()));
    };
    paint();
    const mf = fieldEl('TEST MOBILE (FOR WHATSAPP)', { ph: 'Your own 10-digit number', type: 'tel', inputmode: 'tel', get: () => mob, set: (x) => { mob = x; } });
    const ef = fieldEl('TEST EMAIL', { ph: 'Your own email', type: 'email', inputmode: 'email', get: () => em, set: (x) => { em = x; } });
    return h('div', { class: 'stack' },
      h('span', { class: 'tl' }, 'CAN EMPLOYEES USE TEST DATA?'),
      allowRow,
      h('p', { class: 'hint', style: 'margin:0' }, 'Allowed: every employee sees a Test data On / Off switch on Home and in their profile, and can fill reports with test data. Not allowed: employees see no test buttons at all. The change reaches every device the next time it opens the tool or the home screen.'),
      h('span', { class: 'tl', style: 'margin-top:8px' }, 'YOUR OWN DEVICE'),
      mine,
      h('p', { class: 'hint', style: 'margin:0' }, 'Test contacts: used only when a test report has no customer contact yet, so test messages reach you. Shared with every device.'),
      mf.el, ef.el,
      btn('Save test contacts', '', () => save(allowed())));
  }
  function namesGroup() {
    const box = h('div', { class: 'stack' }, h('p', { class: 'empty spin' }, 'Loading names…'));
    const paint = (r) => {
      LS.set('avris.installers.shared', JSON.stringify(r.installers || []));
      let typed = '';
      const f = fieldEl('ADD A NAME YOURSELF', { ph: 'Full name', cap: 'words', get: () => typed, set: (v) => { typed = v; } });
      const sug = r.suggestions || [];
      box.replaceChildren(
        h('span', { class: 'tl' }, `BUTTONS EVERYONE SEES (${(r.installers || []).length})`),
        h('div', { class: 'chips' }, (r.installers || []).map((n) => h('span', { class: 'chip namechip' }, n,
          h('button', { type: 'button', class: 'namex', 'aria-label': `Remove ${n}`, onclick: async () => { if (await ask(`Remove ${n}?`, 'The button goes from the installation report on every device. Reports already made keep the name.', 'Remove', 'danger')) run({ remove: n }); } }, '×')))),
        h('span', { class: 'tl', style: 'margin-top:8px' }, sug.length ? `NEW NAMES TYPED BY THE TEAM (${sug.length})` : 'NEW NAMES TYPED BY THE TEAM'),
        sug.length ? h('div', { class: 'stack' }, sug.map((x) => h('div', { class: 'sugrow' },
          h('div', { class: 'grow' }, h('b', null, x.name), h('span', null, [x.by ? `Typed by ${x.by}` : '', x.at].filter(Boolean).join(', '))),
          btn('Add as button', 'primary', () => run({ add: x.name }), { small: true }), btn('Dismiss', '', () => run({ dismiss: x.name }), { small: true }))))
          : h('p', { class: 'hint', style: 'margin:0' }, 'None yet. When someone types a new installer name, it appears here for you to add as a button or dismiss.'),
        f.el, btn('Add as button', '', () => { const v = capWords(typed.trim()); if (v) run({ add: v }); }, { small: true }));
    };
    const run = async (extra) => {
      try { paint(await adminCall('names', extra)); toast('Saved for every device', 'ok'); }
      catch (e) { toast(/unknown request/i.test(e.message || '') ? 'The Google script needs its December update (cloud/SETUP.md, step 8).' : e.message, 'err'); }
    };
    adminCall('names').then(paint).catch((e) => box.replaceChildren(h('div', { class: 'notice warn', style: 'margin:0' },
      /unknown request/i.test(e.message || '') ? 'The Google script needs its December update (cloud/SETUP.md, step 8) before installer names can be managed here.' : e.message)));
    return box;
  }
  function showAdmin() {
    if (!isAdmin()) { location.replace('#/'); return; }
    S.screen = 'admin';
    const logout = signOut;
    if (!S.adminLinks) adminCall('admin').then((r) => { S.adminLinks = r; if (S.screen === 'admin') showAdmin(); }).catch((e) => { toast(e.message, 'err'); if (!isAdmin()) route(); });
    screen({
      header: [h('div', { class: 'row between' }, tag(['Profile', true], ['Master login', false]), h('button', { type: 'button', class: 'chip outline tiny', onclick: logout }, 'Sign out')),
        ...title(MASTER_NAME, 'Master login. Employees do not see these tools. Sign out when you are done.'),
        h('div', { class: 'rolebar' }, h('span', { class: 'rolechip master' }, '★ MASTER'), h('span', { class: 'hint', style: 'margin:0' }, 'Everything an employee can do, plus the tools below.'))],
      body: h('div', { class: 'stack' },
        group('ACCESS AT A GLANCE', h('div', { class: 'acgrid' },
          h('div', null, h('span', { class: 'tl' }, 'EMPLOYEES AND YOU'), accessList(ACCESS_EMP, 'yes')),
          h('div', null, h('span', { class: 'tl' }, 'ONLY YOU (MASTER)'), accessList(ACCESS_MASTER, 'no')))),
        group('TEST DATA', testGroup()),
        group('INSTALLER NAMES (INSTALLATION REPORT)', namesGroup()),
        group('ALL REPORTS IN THE REGISTER (SPREADSHEET)', registerGroup()),
        group('EDITING REPORTS', h('div', { class: 'stack' },
          h('p', { class: 'hint', style: 'margin:0' }, 'While you are in the master login, completed reports on this device show Reopen to edit, and can be moved to the trash. Employees can only fill in and generate.'),
          btn('Open completed reports', '', () => { S.tab = 'sent'; location.hash = '#/'; }, { small: true }))),
        group('REPORT EMAIL', teamGroup()),
        group('GOOGLE REGISTER CONNECTION', connGroup())),
      footer: [btn('Home', 'primary', goHome)],
      size: 'full',
    });
  }

  // ---------------------------------------------------------------- home
  async function loadList(quiet) {
    try {
      const { reports } = await api('GET', `/api/reports?tab=${S.tab}&q=${encodeURIComponent(S.q)}`);
      const same = S.list && JSON.stringify(S.list) === JSON.stringify(reports);
      S.list = reports;
      if (!same && S.screen === 'home') renderList();
    } catch (e) { if (!quiet) toast(e.message, 'err'); }
  }
  function showHome() {
    S.screen = 'home'; R = null; S.list = null; SV.pending = {}; SV.rid = null; fieldRegs.clear();
    const tabs = h('div', { class: 'chips', style: 'margin-top:10px' }, [['drafts', 'In progress'], ['sent', 'Completed'], ['trash', 'Trash']].map(([k, t]) =>
      h('button', { type: 'button', class: 'chip' + (S.tab === k ? ' on' : ''), onclick: () => { S.tab = k; S.list = null; showHome(); } }, t)));
    const FT = [['', 'All types'], ['Pre-installation', 'Pre-installation'], [INST, 'Installation'], [POST, 'Post-installation']];
    const ftypes = h('div', { class: 'chips small', style: 'margin-top:8px' }, FT.map(([k, t]) =>
      h('button', { type: 'button', class: 'chip' + ((S.ftype || '') === k ? ' on' : ''), onclick: () => { S.ftype = k; [...ftypes.children].forEach((b, i) => b.classList.toggle('on', FT[i][0] === k)); renderList(); } }, t)));
    const search = h('input', { type: 'search', placeholder: 'Search customer, number or author', value: S.q, 'aria-label': 'Search reports', style: 'width:100%;border:2px solid var(--ink);padding:10px 12px;font-size:15px;background:#fff;margin-top:10px;border-radius:0' });
    let st;
    search.addEventListener('input', () => { clearTimeout(st); st = setTimeout(() => { S.q = search.value.trim(); loadList(); }, 250); });
    const bulk = S.tab === 'sent' ? h('div', { class: 'row', style: 'margin-top:6px' },
      btn('All reports (CSV)', '', () => download('/api/export/all.csv?tab=sent', 'CSV'), { small: true }),
      btn('All PDFs (ZIP)', '', () => download('/api/export/all.zip?tab=sent', 'PDFs'), { small: true })) : null;
    screen({
      header: [h('div', { class: 'row between' }, tag(['AVRIS', true], ['Reports', false]),
        h('button', { type: 'button', class: 'chip outline tiny profchip', 'aria-label': 'Profile and access', onclick: () => { location.hash = isAdmin() ? '#/admin' : '#/me'; } }, isAdmin() ? '★ ' + MASTER_NAME + ' · MASTER' : (ID.name || 'Employee') + ' · EMPLOYEE')),
      ...title('AVRIS reports', 'Tap a report to start it. Everything saves on this device as you type.'), testPill(), startCards(),
      h('span', { class: 'tl', style: 'display:block;margin-top:22px' }, 'YOUR REPORTS'), h('div', { class: 'home-tools' }, tabs, ftypes, search)],
      body: h('div', null, bulk, h('div', { id: 'list', class: 'list-grid', style: 'margin-top:12px' })),
      size: 'full',
    });
    renderList();
    loadList();
    startPolling('home');
    refreshTestState(true).then(() => { const b = $('#testpill'); if (b) b.replaceWith(testPill()); });
  }
  function testToggle() {
    const on = testOn();
    return h('div', { class: 'testtoggle', role: 'group', 'aria-label': 'Test data' },
      h('button', { type: 'button', class: 'seg-b' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick: () => { if (!on) setMyTest(true); } }, 'On'),
      h('button', { type: 'button', class: 'seg-b' + (!on ? ' on' : ''), 'aria-pressed': String(!on), onclick: () => { if (on) setMyTest(false); } }, 'Off'));
  }
  const testPill = () => (canTest() ? h('div', { id: 'testpill', class: 'testpill' + (testOn() ? ' is-on' : '') },
    h('div', { class: 'grow' }, h('b', null, 'TEST DATA'), h('span', null, testOn() ? 'On: every step has Fill buttons that fill in test data.' : 'Off: fill reports in by hand.')),
    testToggle()) : h('i', { id: 'testpill', class: 'hidden' }));
  function renderList() {
    const box = $('#list');
    if (!box) return;
    if (!S.list) { box.replaceChildren(h('p', { class: 'empty spin' }, 'Loading…')); return; }
    const list = S.ftype ? S.list.filter((r) => (r.report_type || 'Pre-installation') === S.ftype) : S.list;
    if (!list.length) {
      box.replaceChildren(h('p', { class: 'empty' }, S.q || S.ftype ? 'No reports match.' : ({ drafts: 'No reports in progress. Tap one of the three reports above to start.', sent: 'No reports have been sent yet.', trash: 'The trash is empty.' })[S.tab]));
      return;
    }
    box.replaceChildren(...list.map(reportCard));
  }
  function resumeStep(id) { const n = parseInt(LS.get('avris.step.' + id) || '0', 10); return Number.isFinite(n) ? Math.min(Math.max(n, 0), 20) : 0; }
  function reportCard(r) {
    const sent = r.status === 'sent';
    const sub = r.deleted ? `Deleted · ${r.report_no}` : sent
      ? [fmtDate(r.visit_date), r.waste_kg ? `${r.waste_kg} kg/day` : null, r.size || null, `by ${r.author}`, r.cloud && r.cloud.pending ? 'not on Drive yet' : null,
        !r.notice_wa || !r.notice_email ? 'NOT SENT: ' + [!r.notice_wa ? 'WhatsApp' : '', !r.notice_email ? 'email' : ''].filter(Boolean).join(' and ') : null].filter(Boolean).join(' · ')
      : `${fmtDate(r.visit_date)} · ${r.missing_count} to do · edited ${ago(r.updated)} by ${r.updated_by}`;
    const open = r.deleted ? null : () => { location.hash = sent ? '#/lead/' + r.id : `#/r/${r.id}/${resumeStep(r.id) + 1}`; };
    const chipText = r.deleted ? 'Deleted' : sent ? r.lead_status : 'Open';
    const main = h('button', { type: 'button', class: 'main', onclick: open, disabled: !open },
      h('div', { class: 'grow' }, h('span', { class: 'typetag' + (r.report_type === POST ? ' post' : r.report_type === INST ? ' inst' : '') }, TYPE_TAG(r.report_type)),
        h('div', { class: 'name' }, r.customer || 'Untitled visit'), h('div', { class: 'sub' }, sub)),
      h('span', { class: 'chip' + (chipText === 'New' ? ' on' : ' outline') + ' tiny', style: 'background:' + (chipText === 'New' ? 'var(--green)' : '#fff') }, chipText));
    const tools = h('div', { class: 'tools' },
      r.deleted ? h('button', { type: 'button', class: 'chip outline tiny', style: 'background:#fff', onclick: () => restoreReport(r) }, 'Restore')
        : [h('button', { type: 'button', class: 'chip outline tiny', style: 'background:#fff', onclick: () => download(`/api/reports/${r.id}/export/pdf`, 'PDF') }, 'PDF'),
          sent && !isAdmin() ? null : dangerChip('Delete', () => deleteReport(r))]);
    return h('div', { class: 'card item' }, main, tools);
  }
  // The three report types, started with one tap from Home
  const NEW_TYPES = [
    ['Pre-installation', 'Pre-installation', 'Before the plant', 'Site visit: waste, space and plant size.'],
    [INST, 'Installation', 'Installation day', 'Checklist with photos, stickers and handover.'],
    [POST, 'Post-installation', 'After the plant', 'Service visit: hour metre, checks and action.'],
  ];
  function startCards() {
    return h('section', { class: 'startbox', id: 'start', 'aria-label': 'Start a new report' },
      h('span', { class: 'tl' }, 'START A NEW REPORT'),
      h('div', { class: 'startgrid' }, NEW_TYPES.map(([type, name, when, what], i) => h('button', { type: 'button', class: 'startcard', 'data-type': type, onclick: () => createReport(type) },
        h('span', { class: 'sc-n' }, String(i + 1)),
        h('span', { class: 'sc-t' }, h('small', null, when.toUpperCase()), h('b', null, name), h('span', null, what)),
        h('span', { class: 'sc-go', 'aria-hidden': 'true' }, '+')))));
  }
  async function createReport(type) {
    if (S.creating) return;
    S.creating = true;
    try { const { report } = await api('POST', '/api/reports', { report_type: type }); location.hash = `#/r/${report.id}/1`; }
    catch (e) { toast(e.message, 'err'); }
    finally { S.creating = false; }
  }
  // Older entry points (profile, empty list): go to Home, where the three cards are
  function newReport() {
    const go = () => { const el = document.getElementById('start'); if (el) el.scrollIntoView({ behavior: REDUCED() ? 'auto' : 'smooth', block: 'start' }); };
    if (S.screen === 'home') go(); else { location.hash = '#/'; setTimeout(go, 400); }
  }
  async function deleteReport(r) {
    if (!(await ask('Move to trash?', `The report for ${r.customer || 'this visit'} moves to the Trash tab. You can restore it from there.`, 'Move to trash', 'danger'))) return;
    try { await api('DELETE', `/api/reports/${r.id}`); toast('Moved to trash'); S.list = S.list.filter((x) => x.id !== r.id); renderList(); }
    catch (e) { toast(e.message, 'err'); }
  }
  async function restoreReport(r) {
    try { await api('POST', `/api/reports/${r.id}/restore`); toast('Restored', 'ok'); S.list = S.list.filter((x) => x.id !== r.id); renderList(); }
    catch (e) { toast(e.message, 'err'); }
  }

  // ---------------------------------------------------------------- opening a report
  async function loadReport(id) {
    const { report } = await api('GET', `/api/reports/${id}`);
    return report;
  }
  async function ensureReport(id) {
    if (R && R.id === id) { try { await pullRemote(); } catch { /* use what we have */ } return true; }
    SV.pending = {}; SV.rid = null; SV.sending = null;
    try { R = await loadReport(id); } catch (e) {
      R = null;
      toast(e.status === 404 ? 'That report was not found.' : e.message, 'err');
      if (e.code !== 'key') location.replace('#/');
      return false;
    }
    return true;
  }
  async function openStep(id, n) {
    const nav = S.nav;
    if (!(await ensureReport(id)) || nav !== S.nav) return;
    recoverOutbox(id);
    if (!R.can_edit) { location.replace('#/lead/' + id); return; }
    S.screen = 'step'; S.step = Math.min(Math.max(n, 0), LAST());
    if (isInstR() && instSec(S.step) > 1) {   // a link straight into a later section: back to the first thing still missing
      const block = instBlocking(instSec(S.step));
      if (block.length) { toast(`Finish ${INST_SEC_NAMES[instSec(block[0][1])]} first.`, 'err'); location.replace(`#/r/${id}/${block[0][1] + 1}`); return; }
    }
    LS.set('avris.step.' + id, String(S.step));
    renderStep();
    if (isInstR()) scrollRow();
    startPolling('report');
  }

  // ---------------------------------------------------------------- photos: camera or gallery (all report types)
  // Two buttons everywhere a photo is added. "Take photo" opens the rear camera; "Gallery" opens the photo library.
  // Both work on iPhone and Android. On a laptop both open the file picker.
  const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
  const CAM_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h4l2-3h6l2 3h4v11H3z"/><circle cx="12" cy="13" r="3.5"/></svg>';
  const GAL_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16"/><path d="M3 16l5-5 4 4 3-3 6 6"/><circle cx="16" cy="9" r="1.6"/></svg>';
  function photoButtons(onFiles, o = {}) {
    const mk = (cam) => {
      const inp = h('input', { type: 'file', accept: PHOTO_ACCEPT, class: 'hidden', capture: cam ? 'environment' : null, multiple: !cam && o.multiple ? true : null });
      inp.addEventListener('change', () => { const f = [...(inp.files || [])]; inp.value = ''; if (f.length) onFiles(o.max ? f.slice(0, o.max) : f, f.length); });
      return inp;
    };
    const lab = (svg, text, cam) => { const l = h('label', { class: 'btn small shotbtn' + (o.primary && cam ? ' primary' : '') }, mk(cam)); l.insertAdjacentHTML('afterbegin', svg + `<span>${text}</span>`); return l; };
    return h('div', { class: 'shotbtns' }, lab(CAM_SVG, o.camLabel || 'Take photo', true), lab(GAL_SVG, o.galLabel || 'Gallery', false));
  }

  // ---------------------------------------------------------------- installation report (form AVRIS/INST/R01)
  // Three sections: 1. CHUGG details (steps 1 to 3), 2. Checklist (step 4, one page), 3. Sign-off (step 5).
  // A section opens only when the sections before it are complete.
  const instSec = (n) => (n <= 2 ? 1 : n === 3 ? 2 : 3);
  const INST_SEC_NAMES = { 1: 'CHUGG details', 2: 'Checklist', 3: 'Sign-off' };
  const INST_SEC_SUB = { 1: 'Plant, customer, site', 2: 'Questions with photos', 3: 'Signatures, then generate' };
  const notPreview = ([l]) => !/^Preview the report/.test(l);
  const instBlocking = (sec) => (R.missing || []).filter((x) => notPreview(x) && instSec(x[1]) < sec);
  const instSecDone = (sec) => !(R.missing || []).some((x) => notPreview(x) && instSec(x[1]) === sec);
  const rowOf = (label) => { const m = /^Row (\d+)/.exec(label || ''); return m ? +m[1] : 0; };
  async function freshMissing() {
    try { await flush(); const fresh = await loadReport(R.id); R.missing = fresh.missing; R.version = fresh.version; R.photos = fresh.photos; } catch { /* offline: use what we have */ }
  }
  // Open step n, unless an earlier section is still incomplete. Returns false when it stopped.
  async function instGate(n) {
    if (!isInstR() || instSec(n) === 1) return true;
    await freshMissing();
    const block = instBlocking(instSec(n));
    if (!block.length) return true;
    const first = Math.min(...block.map(([, st]) => instSec(st)));
    const name = INST_SEC_NAMES[first];
    let close;
    const p = modal({ title: `Finish ${name} first`, icon: 'warn', tone: 'warn',
      body: h('div', null, h('p', null, `${INST_SEC_NAMES[instSec(n)]} opens when ${name} is finished. These are still missing. Tap one to go to it.`),
        h('ul', { class: 'mlist' }, block.slice(0, 10).map(([l, st]) => h('li', null, h('button', { type: 'button', class: 'linkbtn', style: 'text-align:left', onclick: () => { if (close) close(); jumpTo(st, l); } }, l)))),
        block.length > 10 ? h('p', { class: 'hint' }, `and ${block.length - 10} more.`) : null),
      actions: [{ label: 'OK', kind: 'primary', value: false }] });
    close = () => { const x = document.querySelector('.modal-wrap .modal-x'); if (x) x.click(); };
    await p;
    return false;
  }
  function jumpTo(st, label) {
    const row = rowOf(label);
    if (row) { S.iopen = S.iopen || {}; S.iopen[row] = true; S.scrollRow = row; }
    if (st === S.step && S.screen === 'step') { renderStep(true); scrollRow(); } else location.hash = `#/r/${R.id}/${st + 1}`;
  }
  function scrollRow() {
    const n = S.scrollRow; if (!n) return;
    S.scrollRow = 0;
    setTimeout(() => { const el = document.getElementById('irow-' + n); if (el) el.scrollIntoView({ behavior: REDUCED() ? 'auto' : 'smooth', block: 'start' }); }, 120);
  }
  function instTabs(n) {
    return h('div', { class: 'isecs', role: 'tablist', 'aria-label': 'Sections of the installation report' }, [1, 2, 3].map((sec) => {
      const cur = instSec(n) === sec, done = instSecDone(sec), lock = !cur && sec > 1 && instBlocking(sec).length > 0;
      const first = sec === 1 ? 0 : sec === 2 ? 3 : 4;
      const b = h('button', { type: 'button', role: 'tab', 'aria-selected': String(cur), class: 'isec' + (cur ? ' on' : '') + (done ? ' ok' : '') + (lock ? ' lock' : ''),
        onclick: () => { if (!cur || first !== n) goStep(first); } },
        h('span', { class: 'isec-n' }), h('span', { class: 'isec-t' }, h('b', null, INST_SEC_NAMES[sec]), h('small', null, INST_SEC_SUB[sec])));
      b.firstChild.innerHTML = done ? '✓' : lock ? LOCK_SVG : String(sec);
      return b;
    }));
  }
  // Client-side copy of the row rules (the engine has the same rules and decides at Generate)
  const hasTag = (t) => (R.photos || []).some((p) => p.tag === t);
  const EMAIL_OK_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i;
  function icMiss(k, n, kind) {
    if (kind === 'reading') return [!String(R[`ic_${k}_val`] || '').trim() ? 'reading' : '', !hasTag(`Row ${n}`) ? 'photo' : ''].filter(Boolean);
    const a = R[`ic_${k}`];
    if (!a) return ['answer'];
    if (a === 'Yes') return [!hasTag(`Row ${n}`) ? 'photo' : '', k === 'iot' && !EMAIL_OK_RE.test(String(R.ic_iot_mail || '').trim()) ? 'mail' : ''].filter(Boolean);
    return R[`ic_${k}_reason`] ? [] : ['reason'];
  }
  function stMiss(k, n) {
    const a = R[`st_${k}`];
    if (!a) return ['answer'];
    if (a === 'Yes') return [!hasTag(`Row ${n}`) ? 'photo' : '', !R[`st_${k}_spot`] ? 'spot' : '', (k === 'contact' || k === 'qr') && !R[`st_${k}_ok`] ? 'check' : ''].filter(Boolean);
    return R[`st_${k}_reason`] ? [] : ['reason'];
  }
  function hoMiss(n) {
    if (n === 26) return !R.sop_ans || (R.sop_ans === 'Yes' && !String(R.sop_to || '').trim()) ? ['x'] : [];
    if (n === 27) return !R.followup || (R.followup === 'Yes' && !(R.pending_pick || []).length && !String(R.pending_text || '').trim()) ? ['x'] : [];
    const any = (R.mat_pick || []).length || String(R.mat_other || '').trim();
    return !any ? ['x'] : !hasTag('Row 28') ? ['photo'] : [];
  }
  const rowState = (miss, started) => (!miss.length ? h('span', { class: 'state ok' }, 'Done') : !started ? null
    : h('span', { class: 'state need' }, miss.includes('photo') ? 'Add photo' : 'Not finished'));
  // Photos for one row (or one item): thumbnails, remove, and the camera / gallery buttons
  function rowPhotos(tag, tip, required, title) {
    const max = S.meta.inst_photo_max || 2;
    const list = (R.photos || []).map((p, i) => [p, i]).filter(([p]) => p.tag === tag);
    const room = max - list.length;
    const thumbs = h('div', { class: 'ithumbs' }, list.map(([p, i]) => {
      const img = h('img', { alt: tag });
      blobUrl(photoPath(R.id, p.file)).then((u) => { img.src = u; }).catch(() => {});
      return h('div', { class: 'ithumb' },
        h('button', { type: 'button', class: 'iview', 'aria-label': 'View photo', onclick: () => lightbox(R.photos, i) }, img),
        h('button', { type: 'button', class: 'idel', 'aria-label': 'Remove photo', onclick: async () => {
          if (!(await ask('Remove this photo?', 'It is taken off this row. Your phone keeps its own copy.', 'Remove', 'danger'))) return;
          try { await api('DELETE', `/api/reports/${R.id}/photos/${p.file}`); const rep = await loadReport(R.id); R.photos = rep.photos; R.missing = rep.missing; R.version = rep.version; renderStep(true); }
          catch (e) { toast(e.message, 'err'); }
        } }, '×'));
    }));
    const need = required && !list.length;
    return h('div', { class: 'ishot' + (list.length ? ' has' : need ? ' need' : '') },
      h('div', { class: 'ishot-head' }, h('b', null, title || 'PHOTO'), h('small', null, list.length ? `${list.length} of ${max} added` : required ? 'Needed' : 'Optional')),
      tip ? h('div', { class: 'ishot-tip' }, tip) : null,
      list.length ? thumbs : null,
      room > 0 ? photoButtons((files, total) => { if (total > room) toast(`Only ${room} more photo${room > 1 ? 's' : ''} fit on this row. Kept the first.`); uploadPhotos(files, tag); }, { multiple: room > 1, max: room })
        : h('p', { class: 'hint', style: 'margin:0' }, `That is the most for this question (${max}). Remove one to change it.`),
      h('p', { class: 'hint photonote', style: 'margin:6px 0 0' }));
  }
  const reRender = (fromSync) => { if (!fromSync) renderStep(true); };
  function icard(n, title, sub, miss, started, kids) {
    S.iopen = S.iopen || {};
    const open = S.iopen[n] !== false;
    return h('div', { class: 'ick' + (miss.length ? '' : ' done') + (open ? '' : ' shut'), id: 'irow-' + n },
      h('button', { type: 'button', class: 'ick-head', 'aria-expanded': String(open), onclick: () => { S.iopen[n] = !open; renderStep(true); } },
        h('span', { class: 'rno' }, String(n)), h('span', { class: 'ick-t' }, h('b', null, title), sub && open ? h('small', null, sub) : null),
        rowState(miss, started), h('span', { class: 'chev' + (open ? ' up' : ''), 'aria-hidden': 'true' })),
      open ? h('div', { class: 'ick-body stack' }, kids) : null);
  }
  const shortLab = (l) => l.split(' (')[0].split('. If')[0];
  // Each row asked as a plain question. The printed report keeps the paper form's wording (AVRIS/INST/R01).
  const IQ = {
    hardness: ['How hard is the raw water?', 'Test the water that will be used to mix cow dung and to crush food waste. Type the reading in ppm.'],
    chlorine: ['How much chlorine is in the raw water?', 'Test the same water. If the test shows no chlorine, type 0.'],
    valve: ['Is the valve fixed on the gas holder?', ''],
    flexi: ['Is the flexible hose connected from the gas holder to the gas balloon?', ''],
    pvc: ['Is the PVC gas pipe laid from the gas balloon to the burner, with a water trap?', 'The water trap stops water from reaching the burner.'],
    burner: ['Is the burner installed in the kitchen?', ''],
    booster: ['Are the booster pump, controller and sensor installed?', ''],
    cowdung: ['Has the first load of cow dung been put into the plant?', ''],
    jacket: ['Is the water jacket filled with water?', ''],
    crusher: ['Is the food waste crusher installed?', ''],
    slurry: ['Is the slurry pump installed?', ''],
    iot: ['Is the IoT device installed?', 'If yes, type the email ID that will get its alerts.'],
  };
  function checkRow([k, n, lab, kind, shot]) {
    const miss = icMiss(k, n, kind), a = R[`ic_${k}`];
    const started = !!(a || String(R[`ic_${k}_val`] || '').trim() || hasTag(`Row ${n}`));
    const kids = [];
    if (kind === 'reading') {
      kids.push(F(`ic_${k}_val`, 'READING, IN PPM *', { ph: k === 'chlorine' ? 'For example 0' : 'For example 225', inputmode: 'decimal' }));
      if (k === 'hardness') kids.push(group('WHERE DOES THE WATER COME FROM?', chips(S.meta.inst_sources, 'ic_hardness_source', { small: true })));
      kids.push(group('HOW DID YOU TEST IT?', chips(S.meta.inst_methods, `ic_${k}_method`, { small: true })));
      kids.push(rowPhotos(`Row ${n}`, shot, true));
    } else {
      kids.push(group('YOUR ANSWER *', chips(S.meta.inst_answers, `ic_${k}`, { onChange: reRender })));
      if (a === 'Yes') {
        if (k === 'pvc') kids.push(cols(F('ic_pvc_length', 'HOW LONG IS THE PIPE? (METRES)', { ph: 'For example 12', inputmode: 'decimal' }), group('IS THE WATER TRAP FITTED?', chips(S.meta.yes_no, 'ic_pvc_trap', { small: true }))));
        if (k === 'cowdung') kids.push(F('ic_cowdung_qty', 'HOW MUCH COW DUNG? (KG)', { ph: 'For example 200', inputmode: 'decimal' }));
        if (k === 'iot') kids.push(F('ic_iot_mail', 'EMAIL ID FOR THE IOT ALERTS *', { ph: 'name@company.com', type: 'email', inputmode: 'email', cap: 'lower' }), F('ic_iot_devid', 'DEVICE NUMBER (IF IT SHOWS ONE)', { cap: 'upper' }));
        kids.push(rowPhotos(`Row ${n}`, shot, true));
      } else if (a) {
        kids.push(group('WHY NOT? *', chips(S.meta.inst_reasons, `ic_${k}_reason`, { small: true, onChange: reRender })));
        kids.push(rowPhotos(`Row ${n}`, 'If it helps, show what is still to be done.', false, 'PHOTO (OPTIONAL)'));
      }
    }
    kids.push(F(`ic_${k}_note`, 'ANYTHING TO ADD? (OPTIONAL)', { ph: 'A short note for the customer or the office', cap: 'sentences' }));
    return icard(n, (IQ[k] || [shortLab(lab)])[0], (IQ[k] || [])[1] || '', miss, started, kids);
  }
  const STICK_Q = { chugg: 'Is the CHUGG logo sticker stuck on the plant?', avris: 'Is the AVRIS logo sticker stuck on the plant?', contact: 'Is the "Contact us" sticker stuck on the plant?', qr: 'Is the QR code sticker for complaints stuck on the plant?' };
  const STICK_HINT = { chugg: '', avris: '', contact: 'It has the AVRIS phone number and email.', qr: 'Customers scan it to report a problem.' };
  const STICK_ASK = { contact: 'Can you read the phone number and email on it?', qr: 'Scan it with your phone. Does the complaint page open?' };
  function stickerRow([k, n, lab, shot]) {
    const miss = stMiss(k, n), a = R[`st_${k}`];
    const kids = [group('YOUR ANSWER *', chips(S.meta.yes_no, `st_${k}`, { onChange: reRender }))];
    if (a === 'Yes') {
      kids.push(rowPhotos(`Row ${n}`, shot, true));
      kids.push(group('WHERE IS IT STUCK? *', chips(S.meta.sticker_spots, `st_${k}_spot`, { small: true, onChange: reRender })));
      if (STICK_ASK[k]) {
        kids.push(group(STICK_ASK[k] + ' *', chips(S.meta.yes_no, `st_${k}_ok`, { onChange: reRender })));
        if (R[`st_${k}_ok`] === 'No') kids.push(h('div', { class: 'notice warn', style: 'margin:0' }, k === 'qr' ? 'Tell the office that the QR code does not open the complaint page, and write it in the note below.' : 'Put on a new sticker if you can. If not, write it in the note below.'));
      }
    } else if (a === 'No') kids.push(group('WHY NOT? *', chips(S.meta.sticker_reasons, `st_${k}_reason`, { small: true, onChange: reRender })));
    kids.push(F(`st_${k}_note`, 'ANYTHING TO ADD? (OPTIONAL)', { cap: 'sentences' }));
    return icard(n, STICK_Q[k], STICK_HINT[k], miss, !!(a || hasTag(`Row ${n}`)), kids);
  }
  function materialsList() {
    const pick = () => R.mat_pick || [];
    return h('div', { class: 'stack' }, (S.meta.inst_materials || []).map(([k, lab, unit]) => {
      const on = pick().includes(k);
      return h('div', { class: 'matrow' },
        h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick: () => {
          const order = S.meta.inst_materials.map((x) => x[0]);
          setField('mat_pick', (on ? pick().filter((x) => x !== k) : [...pick(), k]).sort((a, b) => order.indexOf(a) - order.indexOf(b)));
          renderStep(true);
        } }, (on ? '✓ ' : '') + lab),
        on ? h('div', { class: 'matqty' }, F(`mat_${k}`, unit === 'kg' ? 'HOW MANY KG?' : unit === 'pack' ? 'HOW MANY PACKS?' : unit === 'copy' ? 'HOW MANY COPIES?' : 'HOW MANY?', { ph: unit === 'kg' ? 'For example 40' : '1', inputmode: 'decimal' })) : null);
    }));
  }
  function handoverRows() {
    const out = [];
    out.push(icard(26, 'Did you explain to the site team how to run the plant?', 'This is the SOP, the standard way to feed and look after the plant.', hoMiss(26), !!R.sop_ans, [
      group('YOUR ANSWER *', chips(S.meta.yes_no, 'sop_ans', { onChange: reRender })),
      R.sop_ans === 'Yes' ? cols(F('sop_to', 'WHO DID YOU EXPLAIN IT TO? *', { ph: 'Name', cap: 'words' }), F('sop_desig', 'THEIR JOB', { ph: 'For example kitchen supervisor', cap: 'words' })) : null,
      R.sop_ans === 'Yes' ? group('DID YOU LEAVE A COPY OF THE SOP?', chips(S.meta.sop_copy, 'sop_copy', { small: true })) : null,
      R.sop_ans === 'No' ? h('div', { class: 'notice warn', style: 'margin:0' }, 'The site team must be shown how to run the plant before it starts. Add it as pending work in the next question.') : null]));
    out.push(icard(27, 'Is another visit needed?', 'Say if any work is still pending, and when you will come back.', hoMiss(27), !!R.followup, [
      group('YOUR ANSWER *', chips(S.meta.followup, 'followup', { onChange: reRender })),
      R.followup === 'No' ? h('div', { class: 'notice ok', style: 'margin:0' }, 'All the work is done. Nothing is pending.') : null,
      R.followup === 'Yes' ? DF('followup_date', 'DATE OF THE NEXT VISIT (IF FIXED)', { clear: true }) : null,
      R.followup === 'Yes' ? group('WHAT WORK IS STILL PENDING? *', chips(S.meta.inst_pending, 'pending_pick', { multi: true, onChange: reRender })) : null,
      R.followup === 'Yes' ? F('pending_text', 'MORE DETAIL (OPTIONAL)', { multi: true, ph: 'What is left, and who will do it', cap: 'sentences' }) : null]));
    const anyMat = (R.mat_pick || []).length || String(R.mat_other || '').trim();
    out.push(icard(28, 'What did you hand over to the customer?', 'Tap each item you gave them, then type how many.', hoMiss(28), !!(anyMat || hasTag('Row 28')), [
      materialsList(),
      F('mat_other', 'ANYTHING ELSE YOU GAVE THEM', { ph: 'Item and how many', cap: 'sentences' }),
      rowPhotos('Row 28', 'All the items together, in one photo.', !!anyMat, 'PHOTO OF THE ITEMS')]));
    return out;
  }
  function stepIChecklist() {
    const M = S.meta;
    const ck = (from, to) => (M.inst_checks || []).filter(([, n]) => n >= from && n <= to);
    const done = (list, fn) => list.filter((x) => !fn(x).length).length;
    const groups = [
      { id: 'water', label: 'Water', title: 'Water tests', rows: 'Form rows 10 to 11', nos: [10, 11], items: ck(10, 11), fn: ([k, n, , kind]) => icMiss(k, n, kind), card: checkRow },
      { id: 'gas', label: 'Gas line', title: 'Gas line', rows: 'Form rows 12 to 15', nos: [12, 13, 14, 15], items: ck(12, 15), fn: ([k, n, , kind]) => icMiss(k, n, kind), card: checkRow, yesAll: true },
      { id: 'equip', label: 'Equipment', title: 'Plant equipment', rows: 'Form rows 16 to 21', nos: [16, 17, 18, 19, 20, 21], items: ck(16, 21), fn: ([k, n, , kind]) => icMiss(k, n, kind), card: checkRow, yesAll: true },
      { id: 'stickers', label: 'Stickers', title: 'The four stickers', rows: 'Form rows 22 to 25', nos: [22, 23, 24, 25], items: M.inst_stickers || [], fn: ([k, n]) => stMiss(k, n), card: stickerRow },
      { id: 'handover', label: 'Handover', title: 'Handing over', rows: 'Form rows 26 to 28', nos: [26, 27, 28], items: [26, 27, 28], fn: (n) => hoMiss(n), card: null },
    ].map((g) => ({ ...g, done: done(g.items, g.fn), total: g.items.length }));
    const dn = groups.reduce((a, g) => a + g.done, 0), tot = groups.reduce((a, g) => a + g.total, 0);
    const setAll = (v) => { S.iopen = S.iopen || {}; groups.forEach((g) => g.nos.forEach((n) => { S.iopen[n] = v; })); renderStep(true); };
    const closeDone = () => { S.iopen = S.iopen || {}; groups.forEach((g) => g.items.forEach((it, i) => { if (!g.fn(it).length) S.iopen[g.nos[i]] = false; })); renderStep(true); };
    const jump = h('div', { class: 'ijump' },
      h('div', { class: 'ijump-bar' }, h('i', { style: `width:${Math.round((100 * dn) / tot)}%` })),
      h('div', { class: 'ijump-row' }, groups.map((g) => h('button', { type: 'button', class: 'jchip' + (g.done === g.total ? ' on' : ''), onclick: () => { const el = document.getElementById('igrp-' + g.id); if (el) el.scrollIntoView({ behavior: REDUCED() ? 'auto' : 'smooth', block: 'start' }); } },
        h('b', null, g.label), h('span', null, `${g.done}/${g.total}`)))));
    const strip = () => h('div', { class: 'istrip' }, (M.inst_stickers || []).map(([k, n, lab]) => {
      const ph = (R.photos || []).find((p) => p.tag === `Row ${n}`), ok = !stMiss(k, n).length;
      const box = h('span', { class: 'istrip-img' }, ph ? null : String(n));
      if (ph) blobUrl(photoPath(R.id, ph.file)).then((u) => { box.style.backgroundImage = `url(${u})`; }).catch(() => {});
      return h('button', { type: 'button', class: 'istrip-i' + (ok ? ' ok' : R[`st_${k}`] ? ' todo' : ''), onclick: () => { S.iopen = S.iopen || {}; S.iopen[n] = true; S.scrollRow = n; renderStep(true); scrollRow(); } },
        box, h('small', null, ({ chugg: 'CHUGG logo', avris: 'AVRIS logo', contact: 'Contact us', qr: 'QR code' })[k]));
    }));
    const sections = groups.map((g) => h('section', { class: 'igrp', id: 'igrp-' + g.id },
      h('div', { class: 'igrp-head' }, h('div', { class: 'grow' }, h('span', { class: 'tl' }, g.rows.toUpperCase()), h('h2', null, g.title)), h('span', { class: 'state ' + (g.done === g.total ? 'ok' : 'count') }, `${g.done} of ${g.total}`)),
      g.yesAll ? h('div', { class: 'chips small' }, h('button', { type: 'button', class: 'chip outline', onclick: async () => {
        if (!(await ask(`Answer Yes to every ${g.title.toLowerCase()} question?`, 'Only if all of it was done on this visit. Each one still needs its photo.', 'Answer Yes'))) return;
        g.items.forEach(([k, n]) => { if (!R[`ic_${k}`]) setField(`ic_${k}`, 'Yes'); S.iopen = S.iopen || {}; S.iopen[n] = true; });
        renderStep(true);
      } }, 'All of these done? Answer Yes to all')) : null,
      g.id === 'stickers' ? strip() : null,
      h('div', { class: 'stack' }, g.card ? g.items.map(g.card) : handoverRows())));
    setTimeout(scrollRow, 0);
    return [jump,
      h('div', { class: 'notice' + (dn === tot ? ' ok' : ''), style: 'margin:0' }, `${dn} of ${tot} questions answered with their photos.` + (dn === tot ? ' You can now go to Sign-off.' : ' Sign-off opens when all of them are done.')),
      h('div', { class: 'chips small' }, h('button', { type: 'button', class: 'chip outline', onclick: () => setAll(true) }, 'Open all'),
        h('button', { type: 'button', class: 'chip outline', onclick: () => setAll(false) }, 'Close all'),
        h('button', { type: 'button', class: 'chip outline', onclick: closeDone }, 'Close the finished ones')),
      sections];
  }
  // Installer names: the buttons come from the Google register (set by the master login), with the built-in list
  // as a fallback. A name typed here is kept on this device and sent to the register as a suggestion for the master.
  const sharedNames = () => { try { const v = JSON.parse(LS.get('avris.installers.shared') || 'null'); return Array.isArray(v) && v.length ? v : (S.meta.inst_installers || []); } catch { return S.meta.inst_installers || []; } };
  function queueName(name) {
    let q = []; try { q = JSON.parse(LS.get('avris.names.queue') || '[]'); } catch { q = []; }
    if (!q.includes(name)) q.push(name);
    LS.set('avris.names.queue', JSON.stringify(q.slice(-30)));
    flushNames();
  }
  async function flushNames() {
    if (!window.AvrisCloud || !window.AvrisCloud.enabled() || S.namesBusy) return;
    let q = []; try { q = JSON.parse(LS.get('avris.names.queue') || '[]'); } catch { q = []; }
    if (!q.length) return;
    S.namesBusy = true;
    try {
      for (const name of [...q]) {
        try { await window.AvrisCloud.call('suggest_name', { name, by: ID.name || '' }, 20000); q = q.filter((x) => x !== name); }
        catch (e) { if (window.AvrisCloud.isNetwork(e)) break; if (/unknown request/i.test(e.message || '')) break; q = q.filter((x) => x !== name); }
      }
      LS.set('avris.names.queue', JSON.stringify(q));
    } finally { S.namesBusy = false; }
  }
  function installersField() {
    const list = () => R.installers || [];
    let saved = []; try { saved = JSON.parse(LS.get('avris.installers') || '[]'); } catch { saved = []; }
    const names = [...new Set([...sharedNames(), ...saved, ...list()])];
    const add = h('input', { type: 'text', placeholder: 'Add another name', autocapitalize: 'words', maxlength: 60, 'aria-label': 'Add an installer' });
    const put = (arr) => { setField('installers', arr); renderStep(true); };
    const addName = () => {
      const v = capWords(add.value.trim()); if (!v) return;
      const known = names.some((x) => x.toLowerCase() === v.toLowerCase());
      if (!list().includes(v)) {
        LS.set('avris.installers', JSON.stringify([...new Set([...saved, v])].slice(-30)));
        if (!known) { queueName(v); toast(`${v} added. The name is also sent to ${MASTER_NAME} to add as a button for everyone.`, 'ok'); }
        put([...list(), v]);
      }
      add.value = '';
    };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addName(); } });
    fieldRegs.set('installers', { el: add, sync() { /* structural */ } });
    return group('WHO INSTALLED THE PLANT? * (TAP EVERYONE WHO WAS THERE)', h('div', { class: 'stack', style: 'gap:8px' },
      h('div', { class: 'chips' }, names.map((nm) => { const on = list().includes(nm); return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick: () => put(on ? list().filter((x) => x !== nm) : [...list(), nm]) }, nm); })),
      h('div', { class: 'field' }, h('div', { class: 'box row', style: 'flex-wrap:nowrap;gap:0' }, add, h('button', { type: 'button', class: 'btn small fixed', style: 'border:0;border-left:2px solid var(--ink)', onclick: addName }, 'Add'))),
      h('p', { class: 'hint', style: 'margin:0' }, `Someone missing? Type their name and tap Add. It is saved on this device and sent to ${MASTER_NAME}, who can add it as a button for everyone.`)));
  }
  const stepIPlant = () => {
    const warn = h('div');
    const check = () => { const a = toIso(R.unload_date), b = toIso(R.install_date); warn.replaceChildren(...(a && b && b < a ? [h('div', { class: 'notice warn', style: 'margin:0' }, 'The install date is before the date the plant arrived. Check both dates.')] : [])); };
    setTimeout(check, 0);
    return [
      F('plant_no', 'PLANT NUMBER (ON THE NAMEPLATE) *', { ph: 'For example ABT-C-75-028', cap: 'upper' }),
      sizePicker('plant_model', 'WHICH CHUGG SIZE? *'),
      cols(DF('unload_date', 'DATE THE PLANT ARRIVED AT SITE *', { onChange: check }), DF('install_date', 'DATE IT WAS INSTALLED *', { onChange: check })),
      warn,
      rowPhotos('Plant', 'Take the whole plant so the plant number can be read. You can add a close-up of the number as a second photo.', true, 'PHOTO OF THE PLANT'),
      rowPhotos('Plant location', 'Step back and take where the plant stands, with the way in.', true, 'PHOTO OF WHERE IT STANDS'),
    ];
  };

  // ---------------------------------------------------------------- the 11 steps
  const STEP_FN = () => ({ basics: step1, people: step2, site: step3, situation: step4, waste: step5, profile: step6, space: step7,
    photos: step8, rec: step9, followup: step10, check: step11, install: stepInstall, hour: stepHour, training: stepTraining,
    complaint: stepComplaint, wastegas: stepWasteGas, checks: stepChecks, action: stepAction, iplant: stepIPlant, ichecklist: stepIChecklist });
  function renderStep(keep) {
    const n = S.step, last = LAST(), dark = n === last;
    fieldRegs.clear(); S.onDerived = null; SV.after = null; S.dirtyRender = false; S.onName = null; S.onCustName = null;
    const [stepTitle, hint, key] = STEPS()[n];
    const prog = h('div', { class: 'progress', 'aria-hidden': 'true' }, STEPS().map((_, i) => h('i', { class: i <= n ? 'on' : '' })));
    const inst = isInstR();
    const where = `Step ${n + 1} of ${STEPS().length}`;   // the same header for all three report types
    const header = [
      h('div', { class: 'row between' }, tag([typeShort(R.report_type), true], [where, false]),
        h('div', { class: 'row', style: 'gap:8px' }, h('span', { id: 'saved', class: 'muted', style: 'font-size:11px' }, 'Saved'),
          h('button', { type: 'button', class: 'chip outline tiny stepsbtn', 'aria-haspopup': 'dialog', onclick: openStepsMenu }, '☰ Steps')), prog),
      ...title(stepTitle, hint),
      inst ? instTabs(n) : null,
      h('div', { id: 'presence', class: 'presence' }),
    ];
    S.onExamples = null;
    const body = h('div', { class: 'stack' }, testBar(key), exampleBar(key), STEP_FN()[key]());
    fieldRegs.set('examples', { el: document.createElement('i'), sync() { fieldRegs.forEach((reg) => { if (reg.paintEx) reg.paintEx(); }); if (S.onExamples) S.onExamples(); } });
    const footer = [btn('Home', '', goHome, { fixed: true, w: 84 })];
    if (n) footer.push(btn('Back', '', () => goStep(n - 1), { fixed: true, w: 84 }));
    if (n === last) footer.push(sendButton());
    else footer.push(btn(inst ? (instSec(n + 1) !== instSec(n) ? `Next: ${INST_SEC_NAMES[instSec(n + 1)]}` : 'Next') : n === last - 1 ? 'Check' : 'Next', 'primary', tryNext));
    screen({ dark, header, body, footer, size: 'full', aside: n === last ? reportOverview({ dark: true }) : stepNav() }, keep);
    updatePresence();
    setSaveState(Object.keys(SV.pending).length ? 'saving' : 'saved');
  }
  // Phones and tablets: every step in a pop-up, to jump straight to one (laptops have the side column).
  async function openStepsMenu() {
    const miss = new Set((R.missing || []).map(([, st]) => st));
    let close;
    const list = h('ol', { class: 'snav stepsmenu' }, STEPS().map(([name], i) => h('li', null, h('button', {
      type: 'button', class: 'snav-i' + (i === S.step ? ' cur' : '') + (miss.has(i) ? ' todo' : ' done'), 'aria-current': i === S.step ? 'step' : null,
      onclick: () => { if (close) close(); if (i !== S.step) goStep(i); },
    }, h('span', { class: 'n' }, miss.has(i) ? String(i + 1) : '✓'), h('span', { class: 't' }, name), miss.has(i) ? h('span', { class: 'flag' }, 'to fill') : null))));
    const p = modal({ title: 'Jump to a step', body: list, actions: [{ label: 'Close', value: false }] });
    close = () => { const x = document.querySelector('.modal-wrap .modal-x') || document.querySelector('.modal-wrap button'); if (x) x.click(); };
    await p;
  }
  async function goStep(n) { await flush().catch(() => {}); if (!(await instGate(n))) return; location.hash = `#/r/${R.id}/${n + 1}`; }
  async function tryNext() {
    try { await flush(); await pullRemote(); } catch { /* offline: continue with local view */ }
    if (isInstR()) {   // installation: within a section, carry on; into the next section, everything before must be complete
      if (instSec(S.step + 1) !== instSec(S.step)) { if (await instGate(S.step + 1)) location.hash = `#/r/${R.id}/${S.step + 2}`; return; }
    }
    const here = R.missing.filter(([, st]) => st === S.step);
    if (here.length && !(await modal({
      title: 'Some required fields are empty', icon: 'warn', tone: 'warn',
      body: h('div', null, h('p', null, 'You can come back to them later. Still to fill on this step:'), h('ul', { class: 'mlist' }, here.map(([l]) => h('li', null, l)))),
      actions: [{ label: 'Fill them now', value: false }, { label: 'Continue anyway', kind: 'primary', value: true }],
    }))) return;
    location.hash = `#/r/${R.id}/${S.step + 2}`;
  }
  // Generate, or Preview first when the preview is the only thing left
  function sendButton() {
    const onlyPreview = R.missing.length > 0 && R.missing.every(([l]) => /^Preview the report/.test(l));
    return onlyPreview ? btn('Preview first', 'send', () => { location.hash = `#/r/${R.id}/preview`; })
      : btn('Generate report', 'send', sendReport, { disabled: R.missing.length > 0, title: missingTitle() });
  }
  const missingTitle = () => (R.missing.length ? 'Still to fill:\n' + R.missing.slice(0, 8).map(([l]) => '• ' + l).join('\n') + (R.missing.length > 8 ? `\n+ ${R.missing.length - 8} more` : '') : '');

  function step1() {
    const warn = h('div');
    const check = () => {
      const a = toIso(R.visit_date), b = toIso(R.report_date);
      warn.replaceChildren(...(a && b && b < a ? [h('div', { class: 'notice warn', style: 'margin:0' }, 'The report date is before the visit date.')] : []));
    };
    setTimeout(check, 0);
    return [
      h('div', { class: 'typebadge' }, h('span', { class: 'tl' }, 'REPORT TYPE'), h('b', null, typeShort(R.report_type))),
      F('report_no', 'REPORT NO. *', { ph: (S.meta.prefixes || {})[R.report_type] + '001/26-27', readonly: !!S.meta.cloud }),
      S.meta.cloud ? h('p', { class: 'hint', style: 'margin:-6px 0 0' }, 'The number comes when you generate the report. Until then it shows ---.') : null,
      F('customer', 'CUSTOMER NAME *', { ph: 'Customer or site name', spell: true }),
      cols(DF('visit_date', 'DATE OF VISIT *', { onChange: check }), DF('report_date', 'REPORT DATE *', { onChange: check })),
      warn,
      isPostR() ? DF('end_date', 'LAST DAY OF VISIT (ONLY IF MORE THAN ONE DAY)', { clear: true }) : null,
      isInstR() ? installersField() : DF('prev_visit', 'PREVIOUS VISIT (IF ANY)', { clear: true }),
      F('address', 'ADDRESS *', { ph: 'Street, area, city', multi: true, spell: true }),
      isInstR() ? F('site_code', "CUSTOMER'S SITE CODE (ONLY IF THEY HAVE ONE)", { ph: 'For example BG065', cap: 'upper' }) : null,
    ];
  }
  function step2() {
    const lead = isInstR() ? h('div', { class: 'notice', style: 'margin:0' }, 'Person 1 is the main contact at the site. The report is emailed to them. Add anyone else who looks after the plant.') : null;
    const out = R.people.map((p, i) => h('div', { class: 'card' }, h('div', { class: 'pad stack' },
      h('div', { class: 'row between' }, h('span', { class: 'muted', style: 'font-size:11px;font-weight:700;letter-spacing:.04em' }, isInstR() && !i ? 'PERSON 1 · MAIN CONTACT AT THE SITE' : `PERSON ${i + 1}`),
        i ? dangerChip('Remove', () => { R.people.splice(i, 1); setField('people', R.people); renderStep(true); }) : null),
      PF(i, 'name', 'NAME *', 'Full name'),
      group('DESIGNATION', pickOne(S.meta.designations, () => R.people[i].designation, (v) => { R.people[i].designation = v; setField('people', R.people); }, { small: true, cap: 'words', ph: 'Type the designation', label: 'Designation' })),
      PF(i, 'contact', 'CONTACT NUMBER *', '10-digit mobile', { inputmode: 'tel', type: 'tel' }), PF(i, 'email', i ? 'EMAIL' : 'EMAIL * (THE REPORT IS EMAILED HERE)', 'name@company.com', { type: 'email', inputmode: 'email' }))));
    if (lead) out.unshift(lead);
    out.push(btn('+ Add another person', '', () => { if (R.people.length >= 10) return; R.people.push({ name: '', designation: '', contact: '', email: '' }); setField('people', R.people); renderStep(true); }));
    fieldRegs.set('people', { el: document.createElement('i'), sync() { /* structural: re-rendered */ } });
    return out;
  }
  const step3 = () => [
    group('TYPE OF SITE *', P1('site_type', S.meta.site_types.filter((t) => t !== 'Other'), { cap: 'sentences', ph: 'Type exactly what the site is', label: 'Type of site' })),
    F('site_area', 'SITE AREA (SQ FT)', { ph: 'e.g. 250000', inputmode: 'numeric' }),
    cols(F('served', 'PEOPLE SERVED PER DAY *', { ph: 'e.g. 800', inputmode: 'numeric' }), F('kitchen_staff', 'KITCHEN STAFF', { ph: 'e.g. 45', inputmode: 'numeric' })),
    group('OPERATING DAYS PER WEEK *', chips(S.meta.op_days, 'op_days')),
  ];
  const step4 = () => [
    group('PRESENT ISSUES (TAP ALL THAT APPLY)', chips(S.meta.issues, 'issues', { multi: true })),
    F('issues_text', 'MORE ABOUT THE ISSUES (OPTIONAL)', { ph: 'Short note', multi: true, spell: true }),
    group('HOW IS THE WASTE HANDLED TODAY? * (TAP ALL THAT APPLY)', chips(S.meta.existing_opts, 'existing_pick', { multi: true })),
    F('existing_system', 'OTHER DETAILS (OPTIONAL)', { ph: 'e.g. Collected daily by the city', multi: true, spell: true }),
  ];
  function step5() {
    const calc = h('div', { class: 'calc' });
    const refresh = () => {
      const kg = num(R.waste_kg), pk = num(R.peak_kg), bk = num(R.bulk_kg), size = effSize(R), cap = sizeCap(size);
      const lines = [];
      if (kg && pk) lines.push(pk < kg ? ['warn', `Peak-day waste (${pk} kg) is lower than the average day (${kg} kg). Check both figures.`] : ['', `A peak day is ${Math.round((pk / kg) * 100)}% of an average day.`]);
      if (pk && cap) lines.push([pk > cap ? 'warn' : '', `On a peak day ${size} runs at ${Math.round((pk / cap) * 100)}% of its ${cap} kg/day capacity.${pk > cap ? ' That is over capacity.' : ''}`]);
      if (kg && bk) lines.push(bk > kg ? ['warn', `Bulk generators (${bk} kg) cannot be more than the whole day's waste (${kg} kg).`] : ['', `Bulk generators make up ${Math.round((bk / kg) * 100)}% of the daily waste.`]);
      calc.replaceChildren(...(lines.length ? [h('span', { class: 'tl' }, 'CALCULATED'), ...lines.map(([k, t]) => h('div', { class: 'calc-l' + (k ? ' ' + k : '') }, t))] : []));
      calc.classList.toggle('on', lines.length > 0);
    };
    S.onDerived = refresh;
    setTimeout(refresh, 0);
    const sub = (t) => h('div', { class: 'subhead' }, t);
    return [
      sub('AVERAGE DAY'),
      F('waste_kg', 'WASTE PER DAY, AVERAGE (KG) *', { ph: 'e.g. 120', inputmode: 'decimal', onInput: refresh }),
      group(S.meta.waste_how_label.toUpperCase() + ' *', chips(S.meta.waste_how_opts, 'waste_how_pick')),
      F('waste_how', 'NOTE (OPTIONAL)', { ph: 'e.g. 3 days of bins: 110, 118, 132 kg', multi: true, spell: true }),
      sub('PEAK DAYS AND TIMES'),
      group('BUSIEST DAYS (TAP ALL THAT APPLY)', chips(S.meta.peak_days, 'peak_days', { multi: true })),
      F('peak_kg', 'WASTE ON A PEAK DAY (KG)', { ph: 'e.g. 160', inputmode: 'decimal', onInput: refresh }),
      F('peak', 'PEAK TIMES OR NOTES', { ph: 'e.g. Lunch, 12 to 2 pm. Wedding season roughly doubles the waste.', multi: true, spell: true }),
      sub('BULK GENERATORS'),
      F('bulk', 'BULK GENERATORS ON SITE', { ph: 'e.g. Banquet hall and hostel mess', multi: true, spell: true }),
      F('bulk_kg', 'OF THE DAILY WASTE, FROM BULK GENERATORS (KG)', { ph: 'e.g. 40', inputmode: 'decimal', onInput: refresh }),
      calc,
      h('p', { class: 'hint' }, 'Add pictures of the waste in the Photos step.'),
    ];
  }
  // Meals: tap each meal served and type the packs (plates) for it; the total feeds "waste per meal".
  function mealsField() {
    const wrap = h('div', { class: 'stack', style: 'gap:8px' });
    const total = h('p', { class: 'hint', style: 'margin:0' });
    const rows = () => (R.meal_rows || []).map((m) => ({ meal: m.meal || '', count: m.count || '' }));
    const save = (list) => {
      setField('meal_rows', list);
      const t = list.reduce((a, m) => a + (parseInt(m.count, 10) || 0), 0);
      setField('meals', t ? String(t) : '');
      paintTotal();
    };
    const paintTotal = () => { const t = rows().reduce((a, m) => a + (parseInt(m.count, 10) || 0), 0); total.textContent = t ? `Total: ${t.toLocaleString('en-IN')} packs a day` : 'Tap each meal served, then type how many packs (plates) for it.'; };
    const build = () => {
      const list = rows();
      const known = S.meta.meal_times;
      const chipsRow = h('div', { class: 'chips multi' }, known.map((m) => {
        const on = list.some((x) => x.meal === m);
        return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': on, onclick: () => {
          const l = rows();
          save(on ? l.filter((x) => x.meal !== m) : [...l, { meal: m, count: '' }].sort((a, b) => (known.indexOf(a.meal) + 99 * (known.indexOf(a.meal) < 0)) - (known.indexOf(b.meal) + 99 * (known.indexOf(b.meal) < 0))));
          build();
          if (!on) setTimeout(() => { const ins = wrap.querySelectorAll('.mealrow input.cnt'); const i = rows().findIndex((x) => x.meal === m); if (ins[i]) ins[i].focus(); }, 30);
        } }, h('span', { class: 'tick', 'aria-hidden': 'true' }), m);
      }), h('button', { type: 'button', class: 'chip outline', onclick: () => { save([...rows(), { meal: '', count: '' }]); build(); setTimeout(() => { const ns = wrap.querySelectorAll('.mealrow input.nm'); if (ns.length) ns[ns.length - 1].focus(); }, 30); } }, '+ Other meal'));
      const lines = list.map((m, i) => {
        const custom = !known.includes(m.meal);
        const cnt = h('input', { type: 'text', inputmode: 'numeric', class: 'cnt', maxlength: 6, placeholder: 'Packs', 'aria-label': `${m.meal || 'Meal'}: number of packs`, value: m.count });
        cnt.addEventListener('input', () => { cnt.value = cnt.value.replace(/\D/g, ''); const l = rows(); l[i].count = cnt.value; save(l); });
        const name = custom ? h('input', { type: 'text', class: 'nm', maxlength: 40, placeholder: 'Meal name, e.g. Evening tea', value: m.meal, 'aria-label': 'Meal name' }) : h('b', { class: 'nmb' }, m.meal);
        if (custom) name.addEventListener('input', () => { const l = rows(); l[i].meal = name.value; save(l); });
        if (custom) name.addEventListener('change', () => { const l = rows(); l[i].meal = capSentences(name.value.trim()); name.value = l[i].meal; save(l); });
        return h('div', { class: 'mealrow' }, name, cnt, h('span', { class: 'unit' }, 'packs'),
          h('button', { type: 'button', class: 'chip tiny outline', 'aria-label': 'Remove ' + (m.meal || 'meal'), onclick: () => { save(rows().filter((_, k) => k !== i)); build(); } }, '×'));
      });
      wrap.replaceChildren(chipsRow, ...lines, total);
      paintTotal();
    };
    fieldRegs.set('meal_rows', { el: wrap, sync: build });
    build();
    return wrap;
  }
  const step6 = () => [
    group('MEALS SERVED PER DAY * (TAP EACH MEAL, THEN TYPE THE PACKS)', mealsField()),
    group('NON-VEG SHARE OF WASTE *', chips(S.meta.nonveg, 'nonveg')),
    group('WHAT THE WASTE INCLUDES * (TAP ALL THAT APPLY)', chips(S.meta.includes, 'includes', { multi: true })),
    F('includes_other', 'OTHERS (TYPE WHAT ELSE IS IN THE WASTE)', { ph: 'e.g. Coconut shells, paper cups', multi: true, spell: true }),
    group('SEGREGATED AT SOURCE? *', chips(S.meta.segregated, 'segregated')),
  ];
  function step7() {
    const calc = h('div', { class: 'calc' });
    const refresh = () => {
      const l = num(R.plant_l), w = num(R.plant_w), d = num(R.dist);
      const lines = [];
      if (l && w) lines.push(`Clear floor area: ${l} × ${w} ft = ${Math.round(l * w)} sq ft (about ${(l * w * 0.0929).toFixed(1)} m²).`);
      if (d) lines.push(`Bins travel ${d} m each way from the kitchen to the plant spot.`);
      calc.replaceChildren(...(lines.length ? [h('span', { class: 'tl' }, 'CALCULATED'), ...lines.map((t) => h('div', { class: 'calc-l' }, t))] : []));
      calc.classList.toggle('on', lines.length > 0);
    };
    setTimeout(refresh, 0);
    const sub = (t) => h('div', { class: 'subhead' }, t);
    return [
      sub('PLANT SPACE'),
      h('p', { class: 'hint', style: 'margin:0' }, 'Measure the clear, level floor where the plant would stand, in feet, with a tape. Leave out drains, pillars and doors that swing into the space. Example: an open paved area beside the service gate, 20 ft long and 12 ft wide.'),
      cols(F('plant_l', 'PLANT SPACE LENGTH (FT) *', { ph: 'e.g. 20', inputmode: 'decimal', onInput: refresh }), F('plant_w', 'PLANT SPACE WIDTH (FT) *', { ph: 'e.g. 12', inputmode: 'decimal', onInput: refresh })),
      sub('ROUTE FROM THE KITCHEN'),
      h('p', { class: 'hint', style: 'margin:0' }, 'Walk the route the waste bins would take, from the kitchen door to the plant spot, and count it in metres. Example: 35 m along the service corridor, through one door and down a ramp.'),
      F('dist', 'WALKING DISTANCE, KITCHEN TO PLANT SPOT (M) *', { ph: 'e.g. 35', inputmode: 'decimal', onInput: refresh }),
      group('WHAT THE ROUTE IS LIKE (TAP ALL THAT APPLY)', chips(S.meta.route_opts, 'route_pick', { multi: true })),
      F('route', 'NOTE (OPTIONAL)', { ph: 'e.g. One door on the way', multi: true, spell: true }),
      calc,
    ];
  }

  // photos
  // Limits, so every photo prints legibly in its frame on the report.
  const PHOTO_RULES = { maxBytes: 25 * 1024 * 1024, minLong: 640, minShort: 480, goodLong: 1200 };
  const PHOTO_TYPES = /^image\/(jpeg|png|webp|heic|heif)$/i;
  // Fill the frame unless that would cut off more than a quarter of the photo (portrait, panorama).
  // Upright photos (taller than wide) get an upright 3:4 frame on the report; the rest a landscape 4:3 frame.
  const isTall = (w, h) => h > w * 1.05;
  const boxFor = (w, h) => (isTall(w, h) ? S.meta.photo_box_tall : S.meta.photo_box);
  function sizeFrame(frame, img) {   // once the photo has loaded, give its frame the shape it prints in
    const set = () => { if (img.naturalWidth) { const [bw, bh] = boxFor(img.naturalWidth, img.naturalHeight); frame.style.aspectRatio = `${bw} / ${bh}`; frame.classList.toggle('tall', isTall(img.naturalWidth, img.naturalHeight)); } };
    if (img.complete) set(); img.addEventListener('load', set);
  }
  function defaultFit(w, h) {
    const [bw, bh] = boxFor(w, h), r = w / h, R0 = bw / bh;
    const kept = r > R0 ? R0 / r : r / R0;
    return kept >= 0.75 ? 'fill' : 'whole';
  }
  async function checkPhoto(file) {
    const name = file.name || 'photo';
    if (file.type && !PHOTO_TYPES.test(file.type)) return { err: `${name}: use a JPEG, PNG, WebP or iPhone (HEIC) photo.` };
    if (file.size > PHOTO_RULES.maxBytes) return { err: `${name}: larger than 25 MB.` };
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return { err: `${name}: this image could not be opened. Use a JPEG or PNG photo.` }; }
    const long = Math.max(bmp.width, bmp.height), short = Math.min(bmp.width, bmp.height);
    if (long < PHOTO_RULES.minLong || short < PHOTO_RULES.minShort) return { err: `${name}: only ${bmp.width} × ${bmp.height} pixels. Photos need at least 640 × 480 (landscape) or 480 × 640 (upright) so they are legible in print.` };
    return { bmp, fit: defaultFit(bmp.width, bmp.height) };
  }
  async function shrink(file, bmp) {   // phone photos are large: resize before saving
    try {
      bmp = bmp || await createImageBitmap(file, { imageOrientation: 'from-image' });
      const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // transparent PNGs print on white
      g.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
      if (blob) return new File([blob], (file.name || 'photo').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch { /* send the original */ }
    return file;
  }
  async function uploadPhotos(files, tag) {
    const list = [...files];
    const note = $('#photonote');
    const rejected = [];
    for (let i = 0; i < list.length; i++) {
      if (note) note.textContent = `Checking and adding photo ${i + 1} of ${list.length}…`;
      const chk = await checkPhoto(list[i]);
      if (chk.err) { rejected.push(chk.err); continue; }
      try {
        const fd = new FormData();
        fd.append('photos', await shrink(list[i], chk.bmp));
        fd.append('fit', chk.fit);
        if (tag) fd.append('tag', tag);
        const { report } = await api('POST', `/api/reports/${R.id}/photos`, fd);
        R.photos = report.photos; R.version = report.version; R.missing = report.missing; R.history = report.history;
        renderStep(true);
      } catch (e) { toast(e.message, 'err'); if (e.status === 409) break; }
    }
    if ($('#photonote')) $('#photonote').textContent = '';
    if (rejected.length) modal({ title: rejected.length === 1 ? 'This photo was not added' : `${rejected.length} photos were not added`, icon: 'warn', tone: 'warn',
      body: h('div', null, h('ul', { class: 'mlist' }, rejected.map((t) => h('li', null, t))), h('p', null, 'Take the photo again, or pick a larger copy from your gallery.')) });
  }
  // Quick look at a photo on screen: too dark or blurred to read in print?
  const PH_CHECK = new Map();
  function photoWarnings(img, file) {
    if (PH_CHECK.has(file)) return PH_CHECK.get(file);
    const out = [];
    try {
      const w = 400, hh = Math.max(3, Math.round((400 * img.naturalHeight) / img.naturalWidth));
      const c = document.createElement('canvas'); c.width = w; c.height = hh;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, hh);
      const d = g.getImageData(0, 0, w, hh).data;
      const L = new Float32Array(w * hh);
      let sum = 0;
      for (let i = 0; i < L.length; i++) { L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; sum += L[i]; }
      const mean = sum / L.length;
      let lap = 0, n = 0;
      for (let y = 1; y < hh - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; const v = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]; lap += v * v; n++; }
      if (mean < 55) out.push('Very dark. It may not be readable in print; retake it with more light if you can.');
      if (n && lap / n < 8) out.push('Looks blurred. Hold the phone still and retake it if the detail matters.');
      if (Math.max(img.naturalWidth, img.naturalHeight) < PHOTO_RULES.goodLong) out.push('Low resolution. It will print, but small details may be soft.');
    } catch { /* not checkable */ }
    PH_CHECK.set(file, out);
    return out;
  }
  function photoCell(p, idx) {
    const [bw, bh] = S.meta.photo_box;
    const img = h('img', { alt: p.caption || 'Site photo' });
    const warn = h('div', { class: 'phwarn' });
    img.addEventListener('load', () => { const w = photoWarnings(img, p.file); warn.replaceChildren(...w.map((t) => h('div', null, t))); });
    blobUrl(photoPath(R.id, p.file)).then((u) => { img.src = u; }).catch(() => { img.replaceWith(h('span', { class: 'muted' }, 'Photo unavailable')); });
    const frame = h('button', { type: 'button', class: 'frame fit-' + (p.fit || 'fill'), style: `aspect-ratio:${bw} / ${bh}`, title: 'Exactly as it prints. Tap to enlarge.', onclick: () => lightbox(R.photos, idx) }, img);
    sizeFrame(frame, img);
    const fits = h('div', { class: 'chips small fitchips', role: 'radiogroup', 'aria-label': 'How the photo sits in its frame' });
    const paintFit = () => { frame.classList.remove('fit-fill', 'fit-whole'); frame.classList.add('fit-' + (p.fit || 'fill')); [...fits.children].forEach((b) => { const on = b.dataset.fit === (p.fit || 'fill'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); };
    [['fill', 'Fill frame'], ['whole', 'Whole photo']].forEach(([k, t]) => fits.append(h('button', { type: 'button', class: 'chip', 'data-fit': k, onclick: () => { p.fit = k; paintFit(); queuePhotoMeta(p.file); } }, t)));
    paintFit();
    const MAXC = 200;
    const count = h('span', { class: 'capcount' });
    const cap = h('textarea', { rows: 1, placeholder: 'Short caption, e.g. Open area behind the kitchen for the plant', maxlength: MAXC, 'aria-label': 'Photo caption', autocapitalize: 'sentences', class: 'capta' });
    cap.value = p.caption || '';
    const grow = () => { cap.style.height = 'auto'; cap.style.height = cap.scrollHeight + 'px'; count.textContent = `${cap.value.length}/${MAXC}`; };
    cap.addEventListener('input', () => { p.caption = cap.value.replace(/\n+/g, ' '); grow(); queuePhotoMeta(p.file); });
    cap.addEventListener('change', () => { const v = capSentences(cap.value.trim()); if (v !== cap.value) { cap.value = v; p.caption = v; grow(); queuePhotoMeta(p.file); } });
    cap.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });   // one line in the report, wrapped as needed
    requestAnimationFrame(grow);
    const tags = h('div', { class: 'chips small', role: 'radiogroup', 'aria-label': 'Photo tag' });
    const paint = () => [...tags.children].forEach((b) => { const on = b.dataset.tag === p.tag; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    S.meta.photo_tags.filter((t) => t !== S.meta.hour_tag).forEach((t) => tags.append(h('button', { type: 'button', class: 'chip', 'data-tag': t, onclick: () => { p.tag = p.tag === t ? '' : t; paint(); queuePhotoMeta(p.file); } }, t)));
    paint();
    return h('div', { class: 'photo' },
      h('div', { class: 'row between phhead' }, h('span', { class: 'tl' }, `PHOTO ${idx + 1} · AS PRINTED`), dangerChip('Remove', async () => {
        try { await api('DELETE', `/api/reports/${R.id}/photos/${p.file}`); R.photos = R.photos.filter((x) => x.file !== p.file); const report = await loadReport(R.id); R.missing = report.missing; R.version = report.version; renderStep(true); }
        catch (e) { toast(e.message, 'err'); }
      })),
      frame, fits, warn,
      h('div', { class: 'card cap' }, cap, count),
      h('span', { class: 'tl', style: 'display:block;margin:8px 0 4px' }, 'TAG (PICK ONE)'), tags);
  }
  function step8() {
    const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif', multiple: true, class: 'hidden', onchange: () => { const f = input.files; if (f && f.length) uploadPhotos(f).then(() => { input.value = ''; }); } });
    const [bw, bh] = S.meta.photo_box;
    const tile = h('div', { class: 'addphoto', style: `aspect-ratio:${bw} / ${bh}` }, h('b', null, '+'), 'Add photos', photoButtons((f) => uploadPhotos(f), { multiple: true }));
    // the hour metre photo is managed on its own step
    const shown = R.photos.map((p, i) => [p, i]).filter(([p]) => p.tag !== S.meta.hour_tag);
    const grid = h('div', { class: 'photos' }, shown.map(([p, i]) => photoCell(p, i)), tile);
    fieldRegs.set('photos', { el: document.createElement('i'), sync() { /* structural */ } });
    const n = shown.length;
    return [grid,
      h('p', { class: 'hint' }, `${n} photo${n === 1 ? '' : 's'}. Each frame shows what prints. Fill frame cuts the edges. Whole photo keeps all of it.`),
      h('p', { class: 'hint' }, 'Landscape and upright photos both work: an upright photo prints in an upright frame. Accepted: JPEG, PNG, WebP or iPhone photos, up to 25 MB, at least 640 × 480 (or 480 × 640 upright).'),
      h('p', { id: 'photonote', class: 'hint' })];
  }

  const LOCK_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2.5" y="7" width="11" height="8" fill="currentColor"/><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  function step9() {
    // The size follows the load (next size up in steps of 75, up to 525) until someone taps a size themselves.
    const want = recSize(R.waste_kg), auto = LS.get('avris.autosize.' + R.id);
    if (want && R.plant_size !== want && (!R.plant_size || R.plant_size === auto)) { setField('plant_size', want); LS.set('avris.autosize.' + R.id, want); }
    const p1 = h('p', { class: 'lockp' }), p2 = h('p', { class: 'lockp' });
    const refresh = () => {
      const size = effSize(R) || 'CHUGG ___';
      p1.textContent = S.meta.rec_p1.replace('{size}', size).replace('{cap}', sizeCap(size) || '___');
      p2.textContent = S.meta.rec_p2.replace('{size}', size);
    };
    S.onDerived = refresh;
    refresh();
    const locked = (n, para) => h('div', { class: 'lockcard', 'aria-readonly': 'true', 'aria-label': `Standard paragraph ${n}, fixed text` },
      h('div', { class: 'lockhead' }, h('span', { class: 'lockchip' }, svgEl(LOCK_SVG), 'FIXED TEXT · CANNOT BE EDITED'), h('span', { class: 'locknum' }, `Standard paragraph ${n}`)), para);
    return [
      sizePicker('plant_size', 'PLANT SIZE *', { recommend: true, onChange: refresh }),
      h('p', { class: 'hint', style: 'margin:2px 0 0' }, 'Sizes go up in steps of 75 kg a day. Both grey paragraphs change to match the size. Only the white box is yours to write in.'),
      locked(1, p1),
      h('div', { class: 'yourline' }, F('rec_extra', 'YOUR LINE ABOUT THIS SITE (OPTIONAL, EDITABLE)', { ph: 'e.g. The plant fits in the open area behind the kitchen, next to the service gate.', multi: true, spell: true })),
      locked(2, p2),
    ];
  }
  function step10() {
    const extra = h('div', { class: 'stack' });
    const build = () => {
      extra.replaceChildren();
      if (R.followup === 'Yes') extra.append(group('WHEN *', chips(S.meta.when_opts, 'followup_when')),
        F('remarks', 'REMARKS (PRINTED IN THE REPORT)', { ph: 'Anything else the team should know', multi: true, spell: true }));
    };
    S.onDerived = build;
    build();
    return [group('FOLLOW-UP VISIT NEEDED? *', chips(S.meta.followup, 'followup', { onChange: build })), extra];
  }

  // ---------------------------------------------------------------- testing: fill a step (or the whole report) with sample data
  // Shown while testing is on (Settings, Testing). Sample customers start with "TEST" so they are easy to spot.
  // The testing switch is set by Bharath V (master login) and kept in the Google script, so it applies to every device:
  // employees see the test buttons exactly when the master has turned testing on. Each device keeps the last known state.
  // canTest: Bharath V always; employees only while he allows it (kept in the Google script, default allowed).
  // testOn: test data is switched on for this device (each person taps On or Off; it starts on).
  const canTest = () => isAdmin() || LS.get('avris.test.allowed') !== '0';
  const testOn = () => canTest() && LS.get('avris.testmode.me') !== '0';
  function setMyTest(on) {
    LS.set('avris.testmode.me', on ? '1' : '0');
    toast(on ? 'Test data is on. Fill buttons show on every step.' : 'Test data is off on this device.', 'ok');
    const pill = $('#testpill'); if (pill) pill.replaceWith(testPill());
    const st = $('#teststate'); if (st) st.replaceChildren(testStatusLine());
    if (S.screen === 'step' && R) renderStep(true);
  }
  // No made-up contacts: tests use the test number and email set in the master login (shared), or your own.
  const testMobile = () => LS.get('avris.test.mobile') || LS.get('avris.test.all.mobile') || '';
  const testEmail = () => LS.get('avris.test.email') || LS.get('avris.test.all.email') || '';
  function applyTestState(st) {
    if (!st) return;
    const was = testOn();
    LS.set('avris.test.allowed', st.on ? '1' : '0');
    LS.set('avris.test.all.mobile', st.mobile || ''); LS.set('avris.test.all.email', st.email || '');
    LS.set('avris.test.all.info', JSON.stringify({ by: st.by || '', at: st.at || '' }));
    if (was !== testOn() && S.screen === 'step' && R) renderStep(true);
  }
  // Ask the register for the testing switch (once per session, and again on Home)
  async function refreshTestState(force) {
    if (!window.AvrisCloud || !window.AvrisCloud.enabled()) return;
    if (S.testChecked && !force) return;
    S.testChecked = true;
    try {
      const p = await window.AvrisCloud.ping(); S.scriptProto = Number(p.protocol) || 1;
      if (p.test) applyTestState(p.test);
      if (Array.isArray(p.installers)) LS.set('avris.installers.shared', JSON.stringify(p.installers));
      flushNames();
    } catch { /* offline: keep the last known state */ }
  }
  // The first person met with a name: the customer contact that the sign-off and messages use.
  const firstContact = () => (R.people || []).find((x) => String(x.name || '').trim()) || null;
  // Sign-off details taken from the customer details (people met); test values only where those are empty.
  const custFromPeople = () => {
    const p = firstContact() || {};
    return { cust_name: capWords(String(p.name || '').trim()) || 'TEST Contact', cust_designation: capWords(String(p.designation || '').trim()) || pick0(S.meta.designations, 3),
      cust_mobile: String(p.contact || '').trim() || testMobile(), cust_email: String(p.email || '').trim().toLowerCase() || testEmail() };
  };
  const pick0 = (a, i = 0) => (a && a.length ? a[Math.min(i, a.length - 1)] : '');
  const daysAgo = (n) => { const d = new Date(Date.now() - n * 86400000); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
  function testSig(name) {   // a scribble in the signature box's exact proportions, white paper, dark ink
    const [bw, bh] = S.meta.sig_box, W = bw * SIG_PX, H = bh * SIG_PX;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.strokeStyle = INK; g.lineWidth = 1.1 * SIG_PX; g.lineCap = 'round'; g.lineJoin = 'round';
    let seed = [...name].reduce((a, ch) => a + ch.charCodeAt(0), 7);
    const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
    g.beginPath(); g.moveTo(W * 0.12, H * 0.62);
    for (let i = 1; i <= 14; i++) g.quadraticCurveTo(W * (0.12 + i * 0.05 - 0.025), H * (0.2 + rnd() * 0.6), W * (0.12 + i * 0.05), H * (0.35 + rnd() * 0.4));
    g.stroke();
    g.beginPath(); g.moveTo(W * 0.15, H * 0.8); g.lineTo(W * 0.82, H * 0.74); g.stroke();
    return c.toDataURL('image/png');
  }
  function testPhoto(label, hue) {   // a 4:3 sample photo with a label, large enough to pass the photo checks
    const c = document.createElement('canvas'); c.width = 1280; c.height = 960;
    const g = c.getContext('2d');
    g.fillStyle = `hsl(${hue} 35% 55%)`; g.fillRect(0, 0, 1280, 960);
    g.strokeStyle = `hsl(${hue} 40% 30%)`; g.lineWidth = 6;
    for (let x = -960; x < 1280; x += 60) { g.beginPath(); g.moveTo(x, 960); g.lineTo(x + 960, 0); g.stroke(); }
    g.fillStyle = '#fff'; g.fillRect(240, 330, 800, 300);
    g.fillStyle = INK; g.font = 'bold 72px Inter, Arial, sans-serif'; g.textAlign = 'center';
    g.fillText(label, 640, 470); g.font = '40px Inter, Arial, sans-serif'; g.fillText('TEST PHOTO', 640, 560);
    return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.85));
  }
  async function testUpload(label, hue, tag, caption) {
    const fd = new FormData();
    fd.append('photos', await testPhoto(label, hue), 'test.jpg');
    fd.append('fit', 'fill');
    if (tag) fd.append('tag', tag);
    const { report } = await api('POST', `/api/reports/${R.id}/photos`, fd);
    R.photos = report.photos; R.version = report.version; R.missing = report.missing;
    const ph = R.photos[R.photos.length - 1];
    if (ph && caption && ph.caption !== caption) { ph.caption = caption; await savePhotoMeta(ph.file); }
  }
  function testValues(key) {
    const M = S.meta, pick = (a, i = 0) => (a && a.length ? a[Math.min(i, a.length - 1)] : '');
    const T = {
      basics: { customer: 'TEST Taj Coromandel', address: '37 Mahatma Gandhi Road, Nungambakkam, Chennai 600034',
        visit_date: todayDmy(), report_date: todayDmy(), prev_visit: isPostR() ? daysAgo(30) : '' },
      people: { people: [{ name: 'TEST Contact', designation: pick(M.designations, 3), contact: testMobile(), email: testEmail() }] },
      site: { site_type: pick(M.site_types), site_area: '25000', served: '800', kitchen_staff: '25', op_days: pick(M.op_days, 2) },
      situation: { issues: (M.issues || []).slice(0, 2), issues_text: 'Bins overflow on weekends.', existing_pick: (M.existing_opts || []).slice(0, 2), existing_system: 'Picked up once a day.' },
      waste: { waste_kg: '120', waste_how_pick: pick(M.waste_how_opts), waste_how: 'Three days of bins weighed.', peak_days: (M.peak_days || []).slice(1, 2),
        peak: 'Lunch, 12 to 2 pm.', peak_kg: '160', bulk: 'Banquet hall', bulk_kg: '40' },
      profile: { meal_rows: [{ meal: 'Breakfast', count: '300' }, { meal: 'Lunch', count: '700' }, { meal: 'Snacks', count: '200' }, { meal: 'Dinner', count: '400' }], meals: '1600',
        nonveg: pick(M.nonveg, 1), includes: (M.includes || []).slice(0, 3), includes_other: 'Banana leaves from lunch service.', segregated: pick(M.segregated) },
      space: { plant_l: '20', plant_w: '12', dist: '35', route_pick: (M.route_opts || []).slice(0, 2), route: 'One door on the way.' },
      rec: { plant_size: recSize(R.waste_kg), rec_extra: 'Test line: install near the service entrance.' },   // from the load, like a real report
      install: { plant_model: 'CHUGG 150', serial_no: 'CH150-TEST-0042', install_date: daysAgo(45), commission_date: daysAgo(40), install_location: pick(M.install_locations, 1) },
      hour: { hour_reading: '0125030', prev_reading: '0101015', prev_reading_date: daysAgo(30), meter_reset: '' },
      complaint: { install_date: daysAgo(240), commission_date: daysAgo(210), visit_reason: pick(M.visit_reasons, 1), problem: 'Low gas production reported by the kitchen team.',
        complaint_date: daysAgo(3), complaint_by: (firstContact() || {}).name || 'TEST Contact', complaint_mobile: (firstContact() || {}).contact || testMobile(), plant_model: 'CHUGG 150', serial_no: 'CH150-TEST-0042' },
      wastegas: { bins_count: '4', bin_kg: '10', waste_kg: '40', gas_flame: pick(M.gas_flame, 1), gas_note: 'Flame is yellow at the edges.', gas_hrs: '1', gas_min: '30' },
      checks: { ...Object.fromEntries((M.checks || []).flatMap(([k, , opts]) => (k === 'chk_crusher' ? [[k, 'Not working'], [k + '_note', 'Blade jammed with bones.']] : [[k, k === 'chk_leak' ? 'No' : opts[0]]]))), ph_paper: '7', ph_iot: '7.2' },
      action: { root_cause: 'Bones in the feed jammed the crusher.', action_pick: (M.actions || []).slice(0, 2), action_text: 'Advised staff to keep bones out of the feed.' },
      training: { staff_trained: 'Yes', trained_count: '4', manual_handed: 'Yes', safety_brief: 'Yes' },
      followup: { followup: 'Yes', followup_when: pick(M.when_opts, 1), remarks: 'Test remark for the AVRIS team.' },
      check: { prepared_by: R.prepared_by || ID.name || 'Test User', prepared_sig: [], prepared_sig_img: testSig(R.prepared_by || ID.name || 'AVRIS'),
        ...custFromPeople(), cust_sig: [], cust_sig_img: testSig((firstContact() || {}).name || 'TEST Contact') },
    };
    if (isInstR()) {
      const ic = {};
      (M.inst_checks || []).forEach(([k, , , kind]) => { if (kind !== 'reading') ic[`ic_${k}`] = 'Yes'; });
      (M.inst_stickers || []).forEach(([k]) => { ic[`st_${k}`] = 'Yes'; ic[`st_${k}_spot`] = k === 'qr' || k === 'contact' ? 'Control panel' : 'Digester tank'; });
      Object.assign(T, {
        basics: { customer: 'TEST Victory Sports Foundation', address: 'Chennai Higher Secondary School, Raja Lakshmi Nagar, Velachery, Chennai 600042',
          visit_date: todayDmy(), report_date: todayDmy(), installers: [ID.name && !isMasterName(ID.name) ? capWords(ID.name) : pick(M.inst_installers), pick(M.inst_installers, 2)].filter((v, i, a) => v && a.indexOf(v) === i) },
        iplant: { plant_no: 'ABT-C-75-TEST', plant_model: 'CHUGG 75', unload_date: daysAgo(5), install_date: todayDmy() },
        people: { people: [{ name: 'TEST Contact', designation: 'Head Master', contact: testMobile(), email: testEmail() }] },
        ichecklist: { ...ic, ic_hardness_val: '225', ic_hardness_source: 'Borewell', ic_hardness_method: 'Test strip', ic_chlorine_val: '0', ic_chlorine_method: 'Test strip',
          ic_cowdung_qty: '200', ic_iot_mail: testEmail() || 'test@avristech.com', st_contact_ok: 'Yes', st_qr_ok: 'Yes',
          sop_ans: 'Yes', sop_to: (firstContact() || {}).name || 'TEST Contact', sop_desig: 'Head Master', sop_copy: 'Printed copy given',
          followup: 'No', mat_pick: ['lime', 'bpump', 'sensor', 'controller', 'logbook', 'indicator'], mat_lime: '40', mat_bpump: '1', mat_sensor: '1', mat_controller: '1', mat_logbook: '1', mat_indicator: '1' },
      });
    }
    return T[key] || {};
  }
  async function testContacts() {   // once: where the test WhatsApp message and email should go
    if ((LS.get('avris.test.mobile') && LS.get('avris.test.email')) || S.testAsked) return;
    S.testAsked = true;
    let mob = LS.get('avris.test.mobile') || '', em = LS.get('avris.test.email') || '';
    const mf = fieldEl('YOUR MOBILE (WHATSAPP)', { ph: '98765 43210', type: 'tel', inputmode: 'tel', get: () => mob, set: (x) => { mob = x; } });
    const ef = fieldEl('YOUR EMAIL', { ph: 'you@example.com', type: 'email', inputmode: 'email', get: () => em, set: (x) => { em = x; } });
    const ok = await modal({ title: 'Where should test messages go?', icon: 'q',
      body: h('div', { class: 'stack' }, h('p', null, 'The test contact gets your own number and email, so the WhatsApp message and email reach you and nobody else. You can change them in the master login, Testing.'), mf.el, ef.el),
      actions: [{ label: 'Skip, I will type them', value: false }, { label: 'Save', kind: 'primary', value: true }] });
    if (!ok) return;
    const d = mob.replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    if (/^[6-9]\d{9}$/.test(d)) LS.set('avris.test.mobile', d); else if (mob.trim()) toast('That mobile number is not 10 digits, so it was not saved.', 'err');
    if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(em.trim())) LS.set('avris.test.email', em.trim().toLowerCase());
  }
  // Empty means nothing typed yet. Example amounts count as empty, because they are placeholders.
  const isBlank = (k, v) => (R.examples || []).includes(k) || v == null || v === '' || (Array.isArray(v) && (!v.length || (k === 'people' && !v.some((x) => String(x.name || '').trim()))));
  async function testFill(key) {
    if (key === 'people' && isBlank('people', R.people)) await testContacts();
    // Only empty fields are filled. Anything already typed stays as it is.
    let touched = false;
    for (const [k, v] of Object.entries(testValues(key))) {
      if (k.endsWith('_sig') || !isBlank(k, R[k])) continue;
      if (k.endsWith('_sig_img') && !isBlank(k.replace('_img', ''), R[k.replace('_img', '')]) ) continue;
      if (v === '' || (Array.isArray(v) && !v.length)) continue;
      setField(k, v); touched = true;
    }
    const ex = (R.examples || []).filter((k) => ((S.meta.examples || {})[k] || [])[2] !== key);
    if (ex.length !== (R.examples || []).length) setField('examples', ex);
    if (!touched && key !== 'photos' && key !== 'hour' && key !== 'iplant' && key !== 'ichecklist') toast('Nothing to fill on this step: every field already has a value.');
    await flush();
    if (key === 'photos' && !R.photos.some((x) => x.tag !== S.meta.hour_tag)) {
      await testUpload('PLANT SPOT', 95, 'Plant spot', 'Proposed plant spot near the service entrance');
      await testUpload('KITCHEN', 30, 'Kitchen', 'Main kitchen wash area');
    }
    if (key === 'hour' && !R.photos.some((x) => x.tag === S.meta.hour_tag)) await testUpload('1250.5 HRS', 210, S.meta.hour_tag, 'Hour metre reading');
    if (isInstR() && key === 'iplant') {
      if (!hasTag('Plant')) await testUpload('PLANT ABT-C-75', 95, 'Plant');
      if (!hasTag('Plant location')) await testUpload('PLANT LOCATION', 40, 'Plant location');
    }
    if (isInstR() && key === 'ichecklist') {   // one photo for every row that needs one, if it has none yet
      for (const [k, n, , kind] of S.meta.inst_checks || []) if ((kind === 'reading' || R[`ic_${k}`] === 'Yes') && !hasTag(`Row ${n}`)) await testUpload(`ROW ${n}`, 20 + n * 9, `Row ${n}`);
      for (const [k, n] of S.meta.inst_stickers || []) if (R[`st_${k}`] === 'Yes' && !hasTag(`Row ${n}`)) await testUpload(`STICKER ${n}`, 110, `Row ${n}`);
      if (!hasTag('Row 28')) await testUpload('MATERIALS', 300, 'Row 28');
    }
  }
  async function runTest(job, done) {
    if (S.testBusy) return;
    S.testBusy = true;
    const note = toast('Filling with test data…');
    try {
      await job();
      await flush();
      const fresh = await loadReport(R.id);
      Object.assign(R, fresh);
      done();
    } catch (e) { toast(e.message, 'err'); }
    finally { S.testBusy = false; if (note && note.remove) note.remove(); }
  }
  function testBar(key) {
    if (!testOn() || !R.can_edit) return null;
    const last = KEY(LAST()) === key;
    return h('div', { class: 'testbar' },
      h('span', { class: 'tl' }, 'TESTING'),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
        h('button', { type: 'button', class: 'chip', onclick: () => runTest(() => testFill(key), () => { renderStep(true); toast('Step filled with test data', 'ok'); }) }, isInstR() && instSec(S.step) > 1 ? 'Fill this section' : 'Fill this step'),
        isInstR() && instSec(S.step) === 1 ? h('button', { type: 'button', class: 'chip', onclick: () => runTest(async () => { for (const k of ['basics', 'iplant', 'people']) await testFill(k); }, () => { renderStep(true); toast('Section 1 filled with test data', 'ok'); }) }, 'Fill whole section') : null,
        h('button', { type: 'button', class: 'chip', onclick: () => runTest(async () => { for (const [, , k] of STEPS()) await testFill(k); },
          () => { if (last) renderStep(true); else location.hash = `#/r/${R.id}/${LAST() + 1}`; toast('Whole report filled. Now preview it.', 'ok'); }) }, 'Fill whole report'),
        h('span', { class: 'hint', style: 'margin:0' }, 'Fills empty fields only. The preview is still required. Turn test data off on Home or in your profile.')));
  }

  // ---------------------------------------------------------------- post-installation steps
  const stepInstall = () => [
    sizePicker('plant_model', 'CHUGG PLANT SIZE'),
    F('serial_no', 'SERIAL NUMBER *', { ph: 'On the plate on the plant', cap: 'upper' }),
    cols(DF('install_date', 'INSTALLATION DATE *'), DF('commission_date', 'COMMISSIONING DATE', { clear: true })),
    group('WHERE IS IT INSTALLED?', P1('install_location', S.meta.install_locations, { cap: 'words', ph: 'Type the place' })),
  ];
  // ---------------------------------------------------------------- hour metre: 7 boxes, 5 for hours and 2 for seconds (00000:00)
  const HR_N = 7, HR_SPLIT = 5;
  const hourOk = (v) => /^\d{7}$/.test(v || '');
  const hourHours = (v) => { const t = String(v || '').trim(); if (hourOk(t)) return +t.slice(0, HR_SPLIT) + +t.slice(HR_SPLIT) / 3600; return /^\d+(\.\d+)?$/.test(t) && t.length !== HR_N ? +t : null; };
  const hourShow = (v) => { const t = String(v || '').trim(); return hourOk(t) ? `${t.slice(0, HR_SPLIT)}:${t.slice(HR_SPLIT)}` : t ? t + ' hrs' : ''; };
  // One digit per box, filled left to right: a tap on a later box goes to the first empty one.
  function otpField(key, label, o = {}) {
    const val = () => String(R[key] || '').replace(/\D/g, '').slice(0, HR_N);
    const boxes = [];
    const msg = h('p', { class: 'otp-msg' });
    const legacy = String(R[key] || '').trim() && !/^\d{0,7}$/.test(String(R[key]).trim());
    const save = () => {
      const digits = boxes.map((b) => b.value).join('');
      const v = /^\d*$/.test(digits) ? digits : '';
      setField(key, v);
      paint();
      if (o.onChange) o.onChange();
    };
    const paint = () => {
      const v = val();
      boxes.forEach((b, i) => { if (document.activeElement !== b || b.value !== (v[i] || '')) b.value = v[i] || ''; b.classList.toggle('filled', !!v[i]); });
      const ss = v.length === HR_N ? +v.slice(HR_SPLIT) : 0;
      const bad = v.length === HR_N && ss > 59;
      boxes.slice(HR_SPLIT).forEach((b) => b.classList.toggle('warn', bad));
      msg.className = 'otp-msg' + (bad ? ' warn' : '');
      msg.textContent = o.disabled ? 'Upload the photo of the meter first.'
        : bad ? `${+v.slice(0, HR_SPLIT)} hours ${ss}. Seconds usually stop at 59: check the meter. If it shows ${v.slice(HR_SPLIT)}, keep it.`
        : v.length === HR_N ? `${+v.slice(0, HR_SPLIT)} hours ${ss} seconds`
        : v.length ? `${HR_N - v.length} more digit${HR_N - v.length === 1 ? '' : 's'}. Keep going left to right.`
        : 'Start with the first box on the left. Type every digit, zeros too.';
    };
    const firstEmpty = () => Math.min(val().length, HR_N - 1);
    for (let i = 0; i < HR_N; i++) {
      const b = h('input', { type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 1, autocomplete: 'off', class: 'otp-box' + (i >= HR_SPLIT ? ' sec' : ''),
        'aria-label': `${label}, digit ${i + 1} of ${HR_N}${i >= HR_SPLIT ? ' (seconds)' : ' (hours)'}`, disabled: o.disabled ? '' : null });
      b.addEventListener('focus', () => { const f = firstEmpty(); if (i > f) boxes[f].focus(); else b.select(); });
      b.addEventListener('input', () => {
        const d = b.value.replace(/\D/g, '');
        if (d.length > 1) {   // pasted or typed fast: spread the digits to the right
          const cur = val().slice(0, i) + d;
          boxes.forEach((x, k) => { x.value = cur[k] || ''; });
        } else b.value = d;
        // keep only an unbroken run from the left
        let run = ''; for (const x of boxes) { if (!x.value) break; run += x.value; }
        boxes.forEach((x, k) => { x.value = run[k] || ''; });
        save();
        const next = Math.min(run.length, HR_N - 1);
        if (d && run.length < HR_N) boxes[next].focus(); else if (run.length === HR_N) b.blur();
      });
      b.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !b.value && i > 0) { e.preventDefault(); boxes[i - 1].value = ''; let run = ''; for (const x of boxes) { if (!x.value) break; run += x.value; } boxes.forEach((x, k) => { x.value = run[k] || ''; }); save(); boxes[i - 1].focus(); }
        else if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); boxes[i - 1].focus(); }
        else if (e.key === 'ArrowRight' && i < HR_N - 1 && b.value) { e.preventDefault(); boxes[i + 1].focus(); }
      });
      boxes.push(b);
    }
    const row = h('div', { class: 'otp' + (o.disabled ? ' off' : '') },
      h('div', { class: 'otp-grp' }, h('div', { class: 'otp-row' }, ...boxes.slice(0, HR_SPLIT)), h('span', { class: 'otp-unit' }, 'HOURS')),
      h('span', { class: 'otp-colon' }, ':'),
      h('div', { class: 'otp-grp' }, h('div', { class: 'otp-row' }, ...boxes.slice(HR_SPLIT)), h('span', { class: 'otp-unit' }, 'SEC')));
    const clear = h('button', { type: 'button', class: 'chip tiny outline otp-clear', disabled: o.disabled ? '' : null, onclick: () => { boxes.forEach((x) => { x.value = ''; }); save(); boxes[0].focus(); } }, 'Clear');
    fieldRegs.set(key, { el: boxes[0], sync: paint });
    paint();
    return h('div', { class: 'field' }, h('span', { class: 'label' }, label), row, msg, clear,
      legacy ? h('p', { class: 'hint', style: 'margin:4px 0 0' }, `Saved earlier as ${R[key]}. Type it again in the boxes.`) : null);
  }
  // When photographs are not allowed on site: an image of the reading as typed, saying plainly that it is
  // not a photograph. It takes the place of the meter photo in the report.
  const HOUR_GEN = 'as entered: photographs of the hour metre were not permitted on site';
  async function makeHourImage() {
    const W = 1600, H = 1200, c2 = document.createElement('canvas'); c2.width = W; c2.height = H;
    const g = c2.getContext('2d'), F0 = 'Inter, "Helvetica Neue", Helvetica, Arial, sans-serif';
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#111827'; g.lineWidth = 10; g.strokeRect(5, 5, W - 10, H - 10);
    // notice band
    g.fillStyle = '#FFDE58'; g.fillRect(60, 60, W - 120, 210); g.strokeStyle = '#111827'; g.lineWidth = 6; g.strokeRect(60, 60, W - 120, 210);
    g.fillStyle = '#111827'; g.textBaseline = 'top';
    g.font = `700 50px ${F0}`; g.fillText('Photographs of the hour metre', 100, 92);
    g.fillText('were not permitted on site.', 100, 152);
    g.font = `400 32px ${F0}`; g.fillText('This image shows the reading as entered in the report.', 100, 216);
    // the meter display: 5 hour digits : 2 digits, in boxes
    g.font = `700 34px ${F0}`; g.fillStyle = '#374151'; g.fillText('HOUR METRE READING', 100, 340);
    const t = String(R.hour_reading || '');
    const bwd = 150, bht = 230, gap = 18, colon = 60, x0 = (W - (7 * bwd + 6 * gap + colon)) / 2, y0 = 400;
    for (let i = 0, x = x0; i < 7; i++) {
      if (i === HR_SPLIT) { g.fillStyle = '#111827'; g.beginPath(); g.arc(x + colon / 2 - gap / 2, y0 + 75, 12, 0, 7); g.arc(x + colon / 2 - gap / 2, y0 + 155, 12, 0, 7); g.fill(); x += colon; }
      g.fillStyle = '#111827'; g.fillRect(x, y0, bwd, bht);
      g.fillStyle = '#FFFFFF'; g.font = `700 170px ${F0}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t[i] || '', x + bwd / 2, y0 + bht / 2 + 8);
      g.textAlign = 'left'; g.textBaseline = 'top';
      x += bwd + gap;
    }
    g.fillStyle = '#111827'; g.font = `700 44px ${F0}`; g.textAlign = 'center';
    g.fillText(`Reading: ${hourShow(t)}`, W / 2, y0 + bht + 36); g.textAlign = 'left';
    // details
    g.font = `400 32px ${F0}`; g.fillStyle = '#111827';
    const lines = [
      hourOk(R.prev_reading) ? `Previous reading: ${hourShow(R.prev_reading)}${R.prev_reading_date ? ' on ' + fmtDate(R.prev_reading_date) : ''}` : '',
      `Site: ${R.customer || '—'}     Visit date: ${R.visit_date ? fmtDate(R.visit_date) : '—'}`,
      `Entered by: ${R.prepared_by || ID.name || '—'}`,
    ].filter(Boolean);
    lines.forEach((l, i) => g.fillText(l, 100, 960 + i * 48));
    const blob = await new Promise((r) => c2.toBlob(r, 'image/jpeg', 0.92));
    return new File([blob], 'Hour metre reading (entered).jpg', { type: 'image/jpeg' });
  }
  async function useHourImage() {
    if (!hourOk(R.hour_reading)) { toast('Type all 7 digits of the reading first.', 'err'); return; }
    await flush();
    await uploadPhotos([await makeHourImage()], S.meta.hour_tag);
    const hp = (R.photos || []).find((x) => x.tag === S.meta.hour_tag);
    if (hp) {
      hp.caption = `Hour metre reading ${hourShow(R.hour_reading)}, ${HOUR_GEN}`;
      try { await api('PUT', `/api/reports/${R.id}/photos/${hp.file}`, { caption: hp.caption, tag: hp.tag, fit: 'whole' }); hp.fit = 'whole'; } catch (e) { toast(e.message, 'err'); }
      renderStep(true); toast('Image of the reading added', 'ok');
    }
  }
  function stepHour() {
    const calc = h('div', { class: 'calc' });
    const resetBox = h('div');
    const refresh = () => {
      const cur = hourHours(R.hour_reading), prev = hourHours(R.prev_reading);
      const hasCur = hourOk(R.hour_reading) && cur !== null, hasPrev = prev !== null;
      const lines = [];
      if (hasCur && hasPrev && cur < prev) lines.push(['warn', `This reading (${hourShow(R.hour_reading)}) is lower than the last one (${hourShow(R.prev_reading)}).`]);
      else if (hasCur && hasPrev) {
        const since = Math.round((cur - prev) * 10) / 10;
        lines.push(['', `Running hours since last reading: ${since} hrs.`]);
        const a = toIso(R.prev_reading_date), b = toIso(R.visit_date);
        const days = a && b ? Math.round((new Date(b) - new Date(a)) / 86400000) : 0;
        if (days > 0) lines.push([since / days > 24 ? 'warn' : '', `About ${Math.round((since / days) * 10) / 10} hrs per day over ${days} days.${since / days > 24 ? ' That is more than 24 hours a day: check both readings.' : ''}`]);
      }
      calc.replaceChildren(...(lines.length ? [h('span', { class: 'tl' }, 'CALCULATED'), ...lines.map(([k, t]) => h('div', { class: 'calc-l' + (k ? ' ' + k : '') }, t))] : []));
      calc.classList.toggle('on', lines.length > 0);
      const low = hasCur && hasPrev && cur < prev;
      if (low && !resetBox.childElementCount) resetBox.append(group('WAS THE METER RESET OR REPLACED? *', chips(['Yes'], 'meter_reset', { onChange: () => {} })));
      if (!low && resetBox.childElementCount) { resetBox.replaceChildren(); if (R.meter_reset) setField('meter_reset', ''); }
    };
    S.onDerived = refresh;
    setTimeout(refresh, 0);
    // the previous reading, from the last post-installation report for this customer on this device
    const found = h('p', { class: 'hint', style: 'margin:0' });
    if (!String(R.prev_reading || '').trim()) {
      api('GET', `/api/reports/${R.id}/prevhour`).then(({ found: f }) => {
        if (!f || String(R.prev_reading || '').trim() || S.screen !== 'step' || KEY(S.step) !== 'hour') return;
        setField('prev_reading', f.reading); setField('prev_reading_date', f.date);
        found.textContent = `Filled from report ${f.report_no}. Change it if it is wrong.`;
        const r1 = fieldRegs.get('prev_reading'), r2 = fieldRegs.get('prev_reading_date');
        if (r1) r1.sync(); if (r2) r2.sync(); refresh();
      }).catch(() => {});
    }
    const hp = (R.photos || []).find((x) => x.tag === S.meta.hour_tag);
    const generated = !!(hp && String(hp.caption || '').includes(HOUR_GEN));
    // No "capture": iPhone and Android then offer the photo library (gallery) as well as the camera.
    const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/heic,image/heif', class: 'hidden', onchange: () => { const f = input.files; if (f && f.length) uploadPhotos([f[0]], S.meta.hour_tag).then(() => { input.value = ''; }); } });
    const [bw, bh] = S.meta.photo_box;
    let photoEl;
    if (hp) {
      const img = h('img', { alt: 'Hour metre photo' });
      blobUrl(photoPath(R.id, hp.file)).then((u) => { img.src = u; }).catch(() => {});
      const hf = h('button', { type: 'button', class: 'frame fit-' + (hp.fit || 'fill'), style: `aspect-ratio:${bw} / ${bh}`, onclick: () => lightbox([hp], 0) }, img);
      sizeFrame(hf, img);
      photoEl = h('div', { class: 'photo' },
        hf,
        h('span', { class: 'tl', style: 'display:block;margin-top:8px' }, 'CHANGE PHOTO'),
        photoButtons((f) => uploadPhotos([f[0]], S.meta.hour_tag)),
        h('div', { class: 'row', style: 'margin-top:8px;flex-wrap:wrap' },
          dangerChip('Remove', async () => {
            try { await api('DELETE', `/api/reports/${R.id}/photos/${hp.file}`); const report = await loadReport(R.id); R.photos = report.photos; R.missing = report.missing; R.version = report.version; renderStep(true); }
            catch (e) { toast(e.message, 'err'); }
          })));
    } else photoEl = h('div', { class: 'addphoto', style: `aspect-ratio:${bw} / ${bh}` }, h('b', null, '+'), 'Add a photo of the meter', photoButtons((f) => uploadPhotos([f[0]], S.meta.hour_tag), { primary: true }));
    // Photos not allowed on site: make an image of the typed reading instead (needs all 7 digits).
    const noPhoto = h('div', { class: 'nophoto' });
    const paintNoPhoto = () => {
      const ready = hourOk(R.hour_reading);
      const stale = generated && !String(hp.caption || '').includes(hourShow(R.hour_reading));
      noPhoto.replaceChildren(
        stale ? h('div', { class: 'notice warn', style: 'margin:0 0 8px' }, 'The reading has changed since the image was made. Update the image so they match.') : null,
        generated && !stale ? h('p', { class: 'hint', style: 'margin:0 0 8px' }, 'This is an image of the entered reading, not a photograph. It says so on the image and in the report.') : null,
        btn(generated ? 'Update the image of the reading' : 'Photos not allowed on site? Create an image of the reading', generated && !stale ? '' : 'primary', useHourImage, { disabled: !ready }),
        ready ? null : h('p', { class: 'hint', style: 'margin:6px 0 0' }, 'Type all 7 digits of the reading above first.'));
    };
    paintNoPhoto();
    fieldRegs.set('photos', { el: document.createElement('i'), sync() { /* structural */ } });
    return [
      h('div', { class: 'subhead' }, '1. READING'),
      otpField('hour_reading', 'HOUR METRE READING *', { onChange: () => { refresh(); paintNoPhoto(); } }),
      h('div', { class: 'subhead' }, '2. LAST READING'),
      found,
      otpField('prev_reading', 'PREVIOUS READING', { onChange: refresh }),
      DF('prev_reading_date', 'DATE OF PREVIOUS READING', { clear: true, onChange: refresh }),
      resetBox, calc,
      h('div', { class: 'subhead' }, '3. PHOTO OF THE HOUR METRE'),
      group('PHOTO OF THE HOUR METRE *', photoEl),
      h('p', { class: 'hint', style: 'margin:0' }, 'Take it close, so all 7 digits are clear.'),
      h('p', { id: 'photonote', class: 'hint' }),
      noPhoto,
    ];
  }
  // ---------------------------------------------------------------- post-installation, as on the paper form AVRIS/INST/R03
  const stepComplaint = () => [
    cols(DF('install_date', 'INSTALLED ON', { clear: true }), DF('commission_date', 'COMMISSIONED ON', { clear: true })),
    group('WHY ARE YOU VISITING? *', P1('visit_reason', S.meta.visit_reasons, { cap: 'sentences', ph: 'Type the reason', label: 'Reason' })),
    F('problem', 'PROBLEM IN PLANT (IF ANY)', { ph: 'e.g. Low gas production', multi: true, spell: true }),
    h('div', { class: 'subhead' }, 'COMPLAINT (IF ANY)'),
    DF('complaint_date', 'COMPLAINT RECEIVED ON', { clear: true }),
    cols(F('complaint_by', 'COMPLAINT BY (NAME)', { ph: 'Full name', cap: 'words' }), F('complaint_mobile', 'MOBILE', { ph: '10-digit mobile', type: 'tel', inputmode: 'tel' })),
    sizePicker('plant_model', 'PLANT SIZE (OPTIONAL)'),
    F('serial_no', 'SERIAL NUMBER (OPTIONAL)', { ph: 'On the plate on the plant', cap: 'upper' }),
  ];
  // Digits only, with a top limit; anything else is stopped before it is saved.
  function numberField(key, label, maxVal, msgText) {
    const f = F(key, label, { ph: '0', inputmode: 'numeric', max: 2 });
    const msg = h('p', { class: 'hint warntxt', style: 'margin:4px 0 0' });
    const inp = f.querySelector('input');
    inp.setAttribute('pattern', '[0-9]*');
    inp.addEventListener('keydown', (e) => { if (e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault(); });
    inp.addEventListener('input', (e) => {
      let d = inp.value.replace(/\D/g, '').slice(0, 2);
      msg.textContent = '';
      if (d && +d > maxVal) { msg.textContent = msgText; d = ''; }
      inp.value = d;
    }, true);   // capture: runs before the field saves
    return h('div', null, f, msg);
  }
  const hoursField = () => numberField('gas_hrs', 'HOURS (0 TO 24)', 24, 'Hours go from 0 to 24.');
  const minutesField = () => numberField('gas_min', 'MINUTES (0 TO 59)', 59, 'Minutes go from 0 to 59. For 60 or more, add an hour.');
  function stepWasteGas() {
    // Running time only makes sense when the plant makes gas. With No gas it is hidden and cleared.
    const gasTime = h('div', { class: 'stack' });
    function paintGas() {
      const none = R.gas_flame === S.meta.no_gas;
      if (none) {
        ['gas_hrs', 'gas_min'].forEach((k) => { if (String(R[k] || '').trim()) setField(k, ''); });
        gasTime.replaceChildren(h('div', { class: 'notice', style: 'margin:0' }, 'No gas: the running time is not asked for. The report says "Not used (no gas)".'));
      } else if (!gasTime.querySelector('input')) {
        gasTime.replaceChildren(h('div', { class: 'subhead' }, 'GAS USED PER DAY (RUNNING TIME)'), cols(hoursField(), minutesField()),
          h('p', { class: 'hint', style: 'margin:0' }, 'Numbers only. For example 1 hour 30 minutes: type 1 and 30.'));
      }
    }
    paintGas();
    const total = () => {   // bins × weight fills the total; it can still be typed over
      const n = num(R.bins_count), kg = num(R.bin_kg);
      if (n && kg) { const t = String(Math.round(n * kg * 10) / 10); if (t !== R.waste_kg) { setField('waste_kg', t); const r = fieldRegs.get('waste_kg'); if (r) r.sync(); } }
    };
    return [
      h('div', { class: 'subhead' }, 'WASTE GENERATED PER DAY'),
      cols(stepper('bins_count', 'A. NUMBER OF BINS', { max: 99 }), F('bin_kg', 'B. WEIGHT IN EACH BIN (KG)', { ph: 'e.g. 10', inputmode: 'decimal', onInput: total })),
      F('waste_kg', 'C. TOTAL (KG PER DAY) *', { ph: 'e.g. 40', inputmode: 'decimal' }),
      h('p', { class: 'hint', style: 'margin:0' }, 'Bins × weight fills the total. You can change it.'),
      h('div', { class: 'subhead' }, 'GAS'),
      group('GAS PRODUCTION (FLAME QUALITY) *', chips(S.meta.gas_flame, 'gas_flame', { onChange: paintGas })),
      F('gas_note', 'NOTE ON GAS (OPTIONAL)', { ph: 'e.g. Blue flame, steady', spell: true }),
      gasTime,
    ];
  }
  function stepChecks() {
    const out = [h('div', { class: 'allwork' }, btn('All working', 'primary', () => {
      S.meta.checks.forEach(([key, , opts]) => { if (!R[key]) setField(key, key === 'chk_leak' ? 'No' : opts[0]); });
      renderStep(true); toast('Every empty check is set to working. Change any that are not.', 'ok');
    }), h('p', { class: 'hint', style: 'margin:0' }, 'Fills only the checks still empty. Then change any part that is not working.')),
    h('p', { class: 'hint', style: 'margin:0' }, 'Rows 15 to 26 of the form. Not fitted: the plant does not have that part.')];
    S.meta.checks.forEach(([key, label, opts, bad], i) => {
      const note = h('div');
      const paint = () => {
        const want = bad.includes(R[key]) || String(R[key + '_note'] || '').trim();
        if (want && !note.childElementCount) note.append(F(key + '_note', 'WHAT IS WRONG?', { ph: 'Short note', spell: true }));
        if (!want && note.childElementCount) note.replaceChildren();
      };
      const row = group(`${15 + i}. ${label.toUpperCase()} *`, h('div', { class: 'stack', style: 'gap:6px' }, chips(opts, key, { onChange: paint }), note));
      row.classList.add('chkrow');
      setTimeout(paint, 0);
      out.push(row);
    });
    out.push(phRow(15 + S.meta.checks.length));
    return out;
  }
  // Row 26: pH from test paper (whole number) and from the IoT device (decimal), both 0 to 14.
  function phRow(n) {
    const paper = F('ph_paper', 'PAPER VALUE *', { ph: '0 to 14', inputmode: 'numeric', max: 2 });
    const iot = F('ph_iot', 'IOT DEVICE VALUE' + (['Not fitted', 'Not working'].includes(R.chk_iot) ? '' : ' *'), { ph: 'e.g. 7.25', inputmode: 'decimal', max: 5 });
    const msg = h('p', { class: 'hint warntxt', style: 'margin:4px 0 0' });
    const pi = paper.querySelector('input'), ii = iot.querySelector('input');
    pi.setAttribute('pattern', '[0-9]*');
    pi.addEventListener('keydown', (e) => { if (e.key.length === 1 && !/\d/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault(); });
    pi.addEventListener('input', () => {
      let d = pi.value.replace(/\D/g, '').slice(0, 2); msg.textContent = '';
      if (d && +d > 14) { msg.textContent = 'Paper value: a whole number from 0 to 14.'; d = ''; }
      pi.value = d;
    }, true);
    ii.addEventListener('keydown', (e) => { if (e.key.length === 1 && !/[\d.,]/.test(e.key) && !e.ctrlKey && !e.metaKey) e.preventDefault(); });
    ii.addEventListener('input', () => {
      let v = ii.value.replace(',', '.').replace(/[^\d.]/g, '');
      const parts = v.split('.'); v = parts[0].slice(0, 2) + (parts.length > 1 ? '.' + parts.slice(1).join('').slice(0, 2) : '');
      msg.textContent = '';
      if (v && parseFloat(v) > 14) { msg.textContent = 'IoT device value: from 0 to 14, up to two decimals (e.g. 7.25).'; v = ''; }
      ii.value = v;
    }, true);
    const row = group(`${n}. PH VALUE *`, h('div', { class: 'stack', style: 'gap:6px' }, cols(paper, iot), msg,
      h('p', { class: 'hint', style: 'margin:0' }, 'Paper: whole number from the test strip. IoT device: the reading on the device, with decimals. Both 0 to 14.')));
    row.classList.add('chkrow');
    return row;
  }
  function stepAction() {
    // Part repaired / Part replaced need the part named, printed with the action.
    const parts = h('div', { class: 'stack' });
    const paintParts = () => {
      const picks = R.action_pick || [];
      const want = [['Part repaired', 'parts_repaired', 'WHICH PART WAS REPAIRED? *', 'e.g. Crusher blade, feed pump seal'],
        ['Part replaced', 'parts_replaced', 'WHICH PART WAS REPLACED? *', 'e.g. Float switch replaced with a new one']].filter(([a]) => picks.includes(a));
      const have = [...parts.children].map((x) => x.dataset.k).join(',');
      if (have === want.map(([, k]) => k).join(',')) return;
      parts.replaceChildren(...want.map(([, k, lab, ph]) => { const el = F(k, lab, { ph, multi: true, spell: true }); el.dataset.k = k; return el; }));
    };
    paintParts();
    return [
      F('root_cause', 'ROOT CAUSE', { ph: 'e.g. Crusher blade jammed', multi: true, spell: true }),
      group('ACTION TAKEN * (TAP ALL THAT APPLY)', chips(S.meta.actions, 'action_pick', { multi: true, onChange: paintParts })),
      parts,
      F('action_text', 'OTHER ACTION, FOR THE CUSTOMER (PRINTED IN THE REPORT, ONE PER LINE)', { ph: 'e.g. Advised daily feeding as per SOP', multi: true, spell: true }),
      F('action_internal', 'OTHER ACTION, INTERNAL (AVRIS ONLY, NOT IN THE REPORT)', { ph: 'e.g. Spare blade to be ordered from the supplier', multi: true, spell: true }),
      h('p', { class: 'hint', style: 'margin:0' }, 'The internal note stays with AVRIS: it is saved in the register files (CSV and report data) and never printed or sent to the customer.'),
    ];
  }
  const stepTraining = () => [
    group('STAFF TRAINED? *', YN('staff_trained')),
    stepper('trained_count', 'HOW MANY STAFF WERE TRAINED?', { max: 200 }),
    group('OPERATING MANUAL HANDED OVER? *', YN('manual_handed')),
    group('SAFETY BRIEFING GIVEN? *', YN('safety_brief')),
  ];

  // step 11: check and send (dark)
  function step11() {
    const warn = h('div', { id: 'warn' });
    const sig = signatureField();
    const csig = signatureField('cust');
    const pv = h('div');
    const PV = /^Preview the report/;
    const refresh = () => {
      const w = $('#warn'); if (!w) return;
      const fill = R.missing.filter(([l]) => !PV.test(l));
      if (fill.length) w.replaceChildren(h('div', { class: 'notice', style: 'margin:0' }, `Still needed (${fill.length})`,
        fill.map(([label, st]) => h('div', { style: 'margin-top:8px' }, h('a', { href: `#/r/${R.id}/${st + 1}`, style: 'color:inherit;text-decoration:underline' }, label)))));
      else w.replaceChildren(h('div', { class: 'notice ok', style: 'margin:0' }, 'Everything is filled in.'));
      pv.replaceChildren(h('div', { class: 'notice ' + (R.preview_ok ? 'ok' : 'warn'), style: 'margin:0' },
        h('b', null, R.preview_ok ? 'Preview checked.' : 'Preview is required before Generate.'),
        R.preview_ok ? null : h('div', { style: 'margin-top:6px' }, 'Open the preview and check every page. Any change after that needs a new preview.')),
        btn(R.preview_ok ? 'Preview again' : 'Open preview', R.preview_ok ? '' : 'primary', () => { location.hash = `#/r/${R.id}/preview`; }));
      const sb = $('footer .btn.send');
      if (sb) sb.replaceWith(sendButton());
    };
    S.onDerived = refresh;
    SV.after = () => { if (S.screen === 'step' && S.step === LAST()) pullRemote().then((k) => { refresh(); applyRemote(k, ''); }).catch(() => {}); };
    setTimeout(refresh, 0);
    // The sign-off takes the customer's contact details from the people met, wherever the sign-off is still empty.
    // Messages go to the mobile and email shown here; anything typed here is kept.
    const fc = firstContact();
    if (fc) {
      const from = { cust_name: capWords(String(fc.name || '').trim()), cust_designation: capWords(String(fc.designation || '').trim()),
        cust_mobile: String(fc.contact || '').trim(), cust_email: String(fc.email || '').trim().toLowerCase() };
      Object.entries(from).forEach(([k, v]) => { if (v && !String(R[k] || '').trim()) setField(k, v); });
    }
    const people = (R.people || []).filter((x) => (x.name || '').trim());
    const fillFrom = people.length ? h('div', { class: 'chips small' }, h('span', { class: 'tl', style: 'width:100%' }, 'FILL FROM PEOPLE MET'),
      people.map((x) => h('button', { type: 'button', class: 'chip', onclick: () => {
        setField('cust_name', capWords(x.name.trim())); setField('cust_designation', capWords((x.designation || '').trim()));
        if (x.contact) setField('cust_mobile', x.contact.trim()); if (x.email) setField('cust_email', x.email.trim().toLowerCase());
        renderStep(true);
      } }, x.name.trim()))) : null;
    const mobileHint = h('p', { class: 'hint', style: 'margin:-6px 0 0' });
    const paintMobile = () => {
      const d = String(R.cust_mobile || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
      mobileHint.textContent = !R.cust_mobile ? 'The approval message goes to this number on WhatsApp.' : /^[6-9]\d{9}$/.test(d) ? `WhatsApp: +91 ${d.slice(0, 5)} ${d.slice(5)}` : 'Type a 10-digit mobile number.';
    };
    paintMobile();
    const role = () => (R.cust_role === 'User' ? 'User' : 'Customer');
    const roleChips = group('WHO IS SIGNING FOR THE SITE? *', chips(S.meta.cust_roles || ['Customer', 'User'], 'cust_role', { onChange: (s) => { if (!s) renderStep(true); } }));
    if (!R.cust_role) setField('cust_role', 'Customer');
    const cust = h('div', { class: 'card custcard' }, h('div', { class: 'pad stack' },
      h('span', { class: 'tl' }, `${role().toUpperCase()} SIGN-OFF`),
      roleChips,
      h('p', { class: 'hint', style: 'margin:0' }, role() === 'User' ? 'User: the person who runs the plant every day, for example the head master, kitchen supervisor or watchman. The report prints USER above their signature.' : 'Customer: the person who approves for the customer, for example the owner or manager. The report prints CUSTOMER above their signature.'),
      h('p', { class: 'hint', style: 'margin:0' }, 'Filled in from the customer details (people met). The customer checks the report and signs. The WhatsApp message and the email go to the mobile and email below.'),
      fillFrom,
      F('cust_name', `APPROVED BY: ${role().toUpperCase()} NAME *`, { ph: 'Full name of the person approving', onInput: () => { if (S.onCustName) S.onCustName(); } }),
      F('cust_designation', 'DESIGNATION * (TYPE IT IN)', { ph: 'e.g. Facility manager', cap: 'words' }),
      F('cust_mobile', 'MOBILE NUMBER (WHATSAPP) *', { ph: '+91 98765 43210', type: 'tel', inputmode: 'tel', onInput: paintMobile }), mobileHint,
      F('cust_email', 'EMAIL *', { ph: 'name@company.com', type: 'email', inputmode: 'email' }),
      h('p', { class: 'hint', style: 'margin:-6px 0 0' }, `The report is emailed here, with ${S.meta.cc_email} always in Cc.`),
      group(`${role().toUpperCase()} SIGNATURE *`, csig)));
    const exports = h('div', { class: 'row' }, ['pdf', 'docx', 'csv', 'zip'].map((k) => btn({ pdf: 'PDF', docx: 'Word', csv: 'CSV', zip: 'All files' }[k], '', () => download(`/api/reports/${R.id}/export/${k}`, k.toUpperCase()), { small: true })));
    return [warn, h('div', { class: 'only-narrow' }, reportOverview({ dark: true })),
      h('div', { class: 'subhead' }, 'AVRIS'),
      isInstR() ? h('div', { class: 'notice', style: 'margin:0' }, 'Section 3 of 3: Sign-off. You sign for AVRIS. Someone from the site signs. Then check the preview and generate the report.') : null,
      F('prepared_by', isInstR() ? 'YOUR NAME (YOU SIGN FOR AVRIS) *' : 'PREPARED BY *', { ph: 'Your name', onInput: () => { if (S.onName) S.onName(); } }), group('SIGNATURE *', sig),
      h('div', { class: 'subhead' }, role() === 'User' ? 'USER' : 'CUSTOMER'),
      cust,
      h('div', { class: 'subhead' }, 'PREVIEW'),
      pv,
      h('p', { class: 'hint' }, 'Generate locks the report. Then send it to the customer on WhatsApp and email.' + (S.meta.cloud ? ' Generate needs internet.' : '')),
      exports];
  }
  // Signature: drawn on screen or a photo of a signed paper. Both are stored as one PNG with the exact
  // proportions of the signature box on the report, so the box on screen is exactly what prints.
  const SIG_PX = 4;                       // stored image pixels per point (about 290 dpi)
  const SIG_RULES = { maxBytes: 10 * 1024 * 1024, minW: 600, minH: 150, maxCut: 0.02 };
  function sigCanvas() {
    const [bw, bh] = S.meta.sig_box;
    const c = h('canvas', { class: 'sigbox', width: bw * SIG_PX, height: bh * SIG_PX, style: `aspect-ratio:${bw} / ${bh}` });
    return c;
  }
  // Smooth ink: quadratic curves through the midpoints, so fast strokes do not look jagged.
  function inkStroke(g, pts, width) {
    if (!pts.length) return;
    g.strokeStyle = INK; g.fillStyle = INK; g.lineWidth = width; g.lineCap = 'round'; g.lineJoin = 'round';
    if (pts.length < 3) { g.beginPath(); g.arc(pts[0][0], pts[0][1], width / 2, 0, Math.PI * 2); g.fill(); if (pts.length < 2) return; }
    g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) { const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2; g.quadraticCurveTo(pts[i][0], pts[i][1], mx, my); }
    const l = pts[pts.length - 1]; g.lineTo(l[0], l[1]); g.stroke();
  }
  // Full screen: the whole phone becomes the signing area. On Done the ink is trimmed and fitted into the
  // signature box (about 4 to 1), so it prints exactly like a signature drawn in the small box.
  function sigFullscreen(who) {
    return new Promise((resolve) => {
      const [bw, bh] = S.meta.sig_box;
      const W = bw * SIG_PX, H = bh * SIG_PX;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cv = h('canvas', { class: 'sigfs-canvas', 'aria-label': 'Signing area. Sign with your finger or a stylus.' });
      const g = cv.getContext('2d');
      let strokes = [], cur = null;
      const LW = 3.2;   // CSS pixels
      const redraw = () => {
        const r = cv.getBoundingClientRect();
        cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.fillStyle = '#fff'; g.fillRect(0, 0, r.width, r.height);
        strokes.forEach((s) => inkStroke(g, s, LW));
        paintBtns();
      };
      const pt = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      cv.addEventListener('pointerdown', (e) => { e.preventDefault(); cv.setPointerCapture(e.pointerId); cur = [pt(e)]; strokes.push(cur); inkStroke(g, cur, LW); paintBtns(); });
      cv.addEventListener('pointermove', (e) => {
        if (!cur) return;
        const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
        evs.forEach((ev) => cur.push(pt(ev)));
        const tail = cur.slice(-4); inkStroke(g, tail, LW);
      });
      const end = () => { if (!cur) return; cur = null; redraw(); };
      cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
      const undoB = h('button', { type: 'button', class: 'btn', onclick: () => { strokes.pop(); redraw(); } }, 'Undo');
      const clearB = h('button', { type: 'button', class: 'btn', onclick: () => { strokes = []; redraw(); } }, 'Clear');
      const doneB = h('button', { type: 'button', class: 'btn primary', onclick: () => finish(true) }, 'Done');
      function paintBtns() { const any = strokes.some((s) => s.length); undoB.disabled = !any; clearB.disabled = !any; doneB.disabled = !any; }
      const wrap = h('div', { class: 'sigfs', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Sign full screen' },
        h('div', { class: 'sigfs-top' }, h('div', null, h('b', null, 'Sign here'), h('span', null, ' · ' + (who || ''))),
          h('button', { type: 'button', class: 'chip outline tiny', onclick: () => finish(false) }, 'Cancel')),
        h('div', { class: 'sigfs-area' }, cv, h('div', { class: 'sigfs-line', 'aria-hidden': 'true' }, h('span', null, '✕')),
          h('div', { class: 'sigfs-tip', 'aria-hidden': 'true' }, 'Sign above the line. Turn the phone sideways for more room.')),
        h('div', { class: 'sigfs-bar' }, undoB, clearB, doneB));
      const onResize = () => redraw();
      const onKey = (e) => { if (e.key === 'Escape') finish(false); };
      function finish(ok) {
        window.removeEventListener('resize', onResize); document.removeEventListener('keydown', onKey);
        document.documentElement.classList.remove('sigfs-open');
        wrap.remove();
        if (!ok) { resolve(null); return; }
        // trim to the ink, then fit into the print-size box with a little margin
        const pts = strokes.flat(); const pad = LW;
        const x0 = Math.min(...pts.map((q) => q[0])) - pad, x1 = Math.max(...pts.map((q) => q[0])) + pad;
        const y0 = Math.min(...pts.map((q) => q[1])) - pad, y1 = Math.max(...pts.map((q) => q[1])) + pad;
        const sw = Math.max(1, x1 - x0), sh = Math.max(1, y1 - y0);
        const out = document.createElement('canvas'); out.width = W; out.height = H;
        const o = out.getContext('2d');
        o.fillStyle = '#fff'; o.fillRect(0, 0, W, H);
        const m = 0.06 * H, k = Math.min((W - 2 * m) / sw, (H - 2 * m) / sh);
        o.drawImage(cv, x0 * dpr, y0 * dpr, sw * dpr, sh * dpr, (W - sw * k) / 2, (H - sh * k) / 2, sw * k, sh * k);
        resolve(out.toDataURL('image/png'));
      }
      document.body.append(wrap);
      document.documentElement.classList.add('sigfs-open');
      window.addEventListener('resize', onResize); document.addEventListener('keydown', onKey);
      requestAnimationFrame(redraw);
      
    });
  }
  const loadDataImg = (url) => new Promise((res) => { if (!url) { res(null); return; } const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
  async function processSignature(file) {
    const [bw, bh] = S.meta.sig_box;
    const W = bw * SIG_PX, H = bh * SIG_PX, ratio = bw / bh;
    if (file.type && !/^image\/(png|jpeg|webp|heic|heif)$/i.test(file.type)) return { errs: ['Use a PNG or JPEG image of your signature.'] };
    if (file.size > SIG_RULES.maxBytes) return { errs: ['That image is larger than 10 MB. Use a smaller photo.'] };
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { return { errs: ['That image could not be opened. Use a PNG or JPEG.'] }; }
    if (bmp.width < SIG_RULES.minW || bmp.height < SIG_RULES.minH) return { errs: [`The image is ${bmp.width} × ${bmp.height} pixels. It needs at least ${SIG_RULES.minW} × ${SIG_RULES.minH} pixels so the signature prints sharply.`] };
    const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const ww = Math.round(bmp.width * k), wh = Math.round(bmp.height * k);
    const c = document.createElement('canvas'); c.width = ww; c.height = wh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, ww, wh); g.drawImage(bmp, 0, 0, ww, wh);   // transparent PNG: on white
    const d = g.getImageData(0, 0, ww, wh).data, N = ww * wh;
    const L = new Uint8Array(N), hist = new Uint32Array(256);
    for (let i = 0; i < N; i++) { const v = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) | 0; L[i] = v; hist[v]++; }
    const pct = (q) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= q * N) return v; } return 255; };
    const paper = pct(0.6), dark = pct(0.002);
    if (paper - dark < 60) return { errs: ['No clear signature was found. Sign in dark ink on plain white paper and take the photo in good light.'] };
    const thr = dark + (paper - dark) * 0.5;
    // the box: centred, the widest strip of the photo with the box's proportions
    let cx = 0, cy = 0, cw = ww, ch = wh;
    if (ww / wh > ratio) { cw = wh * ratio; cx = (ww - cw) / 2; } else { ch = ww / ratio; cy = (wh - ch) / 2; }
    let ink = 0, out = 0, edge = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    const em = Math.max(2, Math.round(Math.min(ww, wh) * 0.01));
    for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) {
      if (L[y * ww + x] >= thr) continue;
      ink++;
      if (x < em || y < em || x >= ww - em || y >= wh - em) edge++;
      if (x < cx || x >= cx + cw || y < cy || y >= cy + ch) out++;
      else { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (ink < N * 0.0015) return { errs: ['No signature was found in this image. Sign in dark ink on plain white paper, then upload the photo.'] };
    if (ink > N * 0.35) return { errs: ['Most of this image is dark, so it does not look like a signature on paper. Photograph the signature on plain white paper.'] };
    const errs = [], warns = [];
    const cut = out / ink;
    if (edge > Math.max(15, ink * 0.0015)) errs.push('The signature runs off the edge of the photo, so part of it is missing. Take the photo again with some white paper showing all round the signature.');
    else if (cut > SIG_RULES.maxCut) errs.push(`About ${Math.max(3, Math.round(cut * 100))}% of the signature falls outside the box and is cut off, as the preview shows. Crop the photo closer around the signature, keep it in the middle, and upload it again.`);
    else if (x1 >= 0 && (x1 - x0) < cw * 0.35 && (y1 - y0) < ch * 0.45) warns.push('The signature is small in the box. It will print, but cropping the photo closer makes it clearer.');
    // clean copy: paper to white, ink to Engineering Ink, at the exact box size
    const o = document.createElement('canvas'); o.width = W; o.height = H;
    const og = o.getContext('2d', { willReadFrequently: true });
    og.drawImage(c, cx, cy, cw, ch, 0, 0, W, H);
    const od = og.getImageData(0, 0, W, H), px = od.data;
    for (let i = 0; i < W * H; i++) {
      const v = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
      const a = Math.max(0, Math.min(1, ((paper - v) / Math.max(1, paper - dark)) * 1.6 - 0.2));
      px[i * 4] = 255 - (255 - 17) * a; px[i * 4 + 1] = 255 - (255 - 24) * a; px[i * 4 + 2] = 255 - (255 - 39) * a; px[i * 4 + 3] = 255;
    }
    og.putImageData(od, 0, 0);
    return { png: o.toDataURL('image/png'), errs, warns };
  }
  function signatureField(pre = 'prepared') {
    const K = pre + '_sig', KI = pre + '_sig_img';
    const nameOf = () => (pre === 'cust' ? R.cust_name : R.prepared_by) || '';
    const [bw, bh] = S.meta.sig_box;
    const W = bw * SIG_PX, H = bh * SIG_PX;
    const hasLegacy = () => (R[K] || []).length > 0 && !R[KI];
    let mode = 'draw';   // always open ready to sign; a saved signature still shows in the box
    let pending = null;      // an uploaded image waiting for "Use this signature"
    let drawnHere = false;   // strokes drawn in this box during this visit (can be undone)
    const box = sigCanvas();
    const g = box.getContext('2d');
    const nameEl = h('div', { class: 'sp-name' });
    const paintName = () => { nameEl.textContent = nameOf().trim() || (pre === 'cust' ? 'Customer name prints here' : 'Your name prints here'); nameEl.classList.toggle('empty', !nameOf().trim()); };
    const note = h('div', { class: 'sp-note' });
    const controls = h('div', { class: 'sp-controls' });
    const tabs = h('div', { class: 'chips', role: 'tablist', 'aria-label': 'How to sign' });

    async function paint() {
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
      const src = pending ? pending.png : R[KI];
      if (!pending && drawnHere && (R[K] || []).length) { R[K].forEach((st) => inkStroke(g, st, 1.4 * SIG_PX)); }   // drawn here: redraw the strokes (Undo works)
      else if (src) { const im = await loadDataImg(src); if (im) g.drawImage(im, 0, 0, W, H); }
      else if (hasLegacy()) {   // signature from an earlier version: fitted into the box like the old report
        const pts = R[K].flat(); const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        const x0 = Math.min(...xs), y0 = Math.min(...ys), sw = Math.max(1, Math.max(...xs) - x0), sh = Math.max(1, Math.max(...ys) - y0);
        const k = Math.min((W - 16) / sw, (H - 16) / sh, 0.6 * SIG_PX);
        g.strokeStyle = INK; g.lineWidth = 1.1 * SIG_PX; g.lineCap = 'round'; g.lineJoin = 'round';
        R[K].forEach((st) => { if (st.length < 2) return; g.beginPath(); st.forEach(([x, y], i) => { const X = 8 + (x - x0) * k, Y = (H - sh * k) / 2 + (y - y0) * k; if (i) g.lineTo(X, Y); else g.moveTo(X, Y); }); g.stroke(); });
      }
      paintName();
    }
    function saveDrawn() {
      const png = box.toDataURL('image/png');
      R[KI] = png;
      setField(K, R[K]);
      setField(KI, png);
    }
    function clearAll() {
      pending = null;
      R[K] = []; R[KI] = '';
      setField(K, []); setField(KI, '');
      build();
    }
    // drawing straight into the print-size box
    let cur = null;
    const pt = (e) => { const r = box.getBoundingClientRect(); return [Math.round(((e.clientX - r.left) * W) / r.width * 10) / 10, Math.round(((e.clientY - r.top) * H) / r.height * 10) / 10]; };
    box.addEventListener('pointerdown', (e) => {
      if (mode !== 'draw') return;
      if (hasLegacy() || (R[KI] && !(R[K] || []).length)) { R[K] = []; R[KI] = ''; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); }
      e.preventDefault(); box.setPointerCapture(e.pointerId); cur = [pt(e)]; drawnHere = true;
      inkStroke(g, cur, 1.4 * SIG_PX);
    });
    box.addEventListener('pointermove', (e) => {
      if (!cur) return;
      (e.getCoalescedEvents ? e.getCoalescedEvents() : [e]).forEach((ev) => cur.push(pt(ev)));
      inkStroke(g, cur.slice(-4), 1.4 * SIG_PX);
    });
    const end = () => { if (!cur) return; R[K] = [...(R[K] || []), cur]; cur = null; paint().then(() => { saveDrawn(); build(true); }); };
    box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);

    const pick = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/heic,image/heif', class: 'hidden', onchange: async () => {
      const f = pick.files && pick.files[0]; pick.value = '';
      if (!f) return;
      note.replaceChildren(h('div', { class: 'sp-msg' }, 'Checking the image…'));
      const res = await processSignature(f);
      if (!res.png) { pending = null; build(); note.replaceChildren(h('div', { class: 'sp-msg err' }, res.errs[0])); return; }
      pending = res;
      build();
    } });
    function build(quiet) {
      tabs.replaceChildren(...[['draw', 'Draw on screen'], ['upload', 'Upload a photo']].map(([k, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': mode === k, class: 'chip' + (mode === k ? ' on' : ''), onclick: () => { if (mode === k) return; mode = k; pending = null; build(); } }, t)));
      box.classList.toggle('drawing', mode === 'draw');
      box.setAttribute('aria-label', mode === 'draw' ? 'Signature box. Sign here with your finger or mouse.' : 'Signature preview');
      const ctl = [], msgs = [];
      if (mode === 'draw') {
        msgs.push(h('div', { class: 'sp-msg' }, hasLegacy() ? 'This signature was made in an earlier version of the tool. Sign again to replace it.'
          : R[KI] || (R[K] || []).length ? 'Saved. This is exactly how the signature prints. To change it, tap Full screen or Clear and sign again.'
          : 'Tap Full screen to sign on the whole phone screen, or sign inside the small box. The box is the exact shape of the signature space on the report.'));
        ctl.push(h('button', { type: 'button', class: 'btn primary sp-fs', onclick: async () => {
          const png = await sigFullscreen(nameOf().trim() || (pre === 'cust' ? 'Customer' : 'Prepared by'));
          if (!png) return;
          drawnHere = false; R[K] = []; R[KI] = png;
          setField(K, []); setField(KI, png); build(); toast('Signature saved', 'ok');
        } }, h('span', { 'aria-hidden': 'true', class: 'fsic' }, '⤢'), ' Full screen'));
        if (drawnHere && (R[K] || []).length) ctl.push(h('button', { type: 'button', class: 'chip outline', onclick: () => { R[K] = R[K].slice(0, -1); paint().then(() => { if (R[K].length) saveDrawn(); else { R[KI] = ''; setField(K, []); setField(KI, ''); } build(true); }); } }, 'Undo'));
        ctl.push(h('button', { type: 'button', class: 'chip outline', onclick: () => { drawnHere = false; clearAll(); } }, 'Clear'));
      } else if (pending) {
        pending.errs.forEach((t) => msgs.push(h('div', { class: 'sp-msg err' }, t)));
        pending.warns.forEach((t) => msgs.push(h('div', { class: 'sp-msg warn' }, t)));
        if (!pending.errs.length) msgs.push(h('div', { class: 'sp-msg' }, 'This preview is exactly what prints. Anything outside the box has been cut off.'));
        ctl.push(btn('Use this signature', 'send', () => {
          R[K] = []; R[KI] = pending.png;
          setField(K, []); setField(KI, pending.png);
          pending = null; build(); toast('Signature saved', 'ok');
        }, { small: true, disabled: pending.errs.length > 0 }));
        ctl.push(h('label', { class: 'chip outline', style: 'cursor:pointer' }, 'Choose another photo', pick));
      } else {
        msgs.push(h('div', { class: 'sp-msg' }, R[KI] && !(R[K] || []).length ? 'Saved. This is exactly how your signature prints.' : 'Photograph your signature on plain white paper in dark ink, close up, so it fills a wide strip about 4 times wider than it is tall.'));
        ctl.push(h('label', { class: 'chip' + (R[KI] ? ' outline' : ' on'), style: 'cursor:pointer' }, R[KI] && !(R[K] || []).length ? 'Replace photo' : 'Choose photo', pick));
        if (R[KI]) ctl.push(h('button', { type: 'button', class: 'chip outline', onclick: clearAll }, 'Remove'));
      }
      controls.replaceChildren(...ctl);
      if (!quiet || mode !== 'draw') note.replaceChildren(...msgs);
      paint();
    }
    fieldRegs.set(K, { el: box, sync: () => { if (!cur) build(true); } });
    fieldRegs.set(KI, { el: box, sync: () => { if (!cur) build(true); } });
    if (pre === 'cust') S.onCustName = paintName; else S.onName = paintName;
    build();
    const rules = h('details', { class: 'sp-rules' }, h('summary', null, 'Photo rules and what this signature is'),
      h('ul', null,
        h('li', null, 'PNG, JPEG or iPhone photo, up to 10 MB, at least 600 × 150 pixels.'),
        h('li', null, 'Dark ink on plain white paper, in good light, with no shadow across it.'),
        h('li', null, `The box is ${bw} × ${bh} pt on the report (about 4 to 1). The photo is cut to this shape from its centre. If any part of the signature would be cut off, the image is refused so you can upload a better one.`),
        h('li', null, 'The paper is turned white and the ink dark, so the signature prints cleanly.'),
        h('li', null, 'This places an image of the signature on the report. It is not a certified digital signature (DSC) under the IT Act, so do not use it for contracts or filings.')));
    return h('div', { class: 'sigfield' }, tabs,
      h('div', { class: 'sigprev' }, h('span', { class: 'sp-lab' }, pre === 'cust' ? 'APPROVED BY CUSTOMER' : 'PREPARED BY (AVRIS)'), box, h('div', { class: 'sp-line' }), nameEl),
      note, controls, rules);
  }
  // Generate issues the number (quick), then the PDF, Word file, photos and register row upload in the
  // background, so the send page opens at once. The report can be sent while Drive is still saving.
  if (!S.driveSaving) S.driveSaving = {};
  function saveInBackground(id) {
    if (S.driveSaving[id]) return S.driveSaving[id];
    const p = api('POST', `/api/reports/${id}/cloudsave`)
      .then(() => { toast('Saved to Google Drive', 'ok'); return ''; })
      .catch((e) => { toast('Not saved to Google Drive yet. Use Retry on the report.', 'err'); return e.message || 'error'; })
      .finally(async () => {
        delete S.driveSaving[id];
        if (S.screen === 'lead' && R && R.id === id) { try { R = await loadReport(id); } catch { /* keep */ } renderLead(true); }
      });
    S.driveSaving[id] = p;
    return p;
  }
  async function sendReport() {
    try {
      await flush();
      if (S.meta.cloud && navigator.onLine === false) { toast('No internet connection. Generate needs one so the report gets its number and is saved to Google Drive. Your answers are safe.', 'err'); return; }
      const sb = $('footer .btn.send'); if (sb) { sb.disabled = true; sb.textContent = 'Generating…'; }
      const { report } = await api('POST', `/api/reports/${R.id}/send`);
      R = report; S.justSent = true;
      if (S.meta.cloud) saveInBackground(R.id);
      toast('Report generated', 'ok');
      location.hash = '#/lead/' + R.id;
    } catch (e) {
      if (e.data && e.data.missing) { R.missing = e.data.missing; renderStep(true); }
      toast(e.message, 'err');
      if (e.data && e.data.preview) location.hash = `#/r/${R.id}/preview`;
      else { const sb = $('footer .btn.send'); if (sb) sb.replaceWith(sendButton()); }
    }
  }

  // ---------------------------------------------------------------- lead (a sent report)
  async function openLead(id) {
    const nav = S.nav;
    if (!(await ensureReport(id)) || nav !== S.nav) return;
    if (R.can_edit) { location.replace(`#/r/${id}/${resumeStep(id) + 1}`); return; }
    S.screen = 'lead'; fieldRegs.clear();
    renderLead();
    startPolling('report');
  }
  function driveLine() {
    const c = R.cloud;
    if (!c) return null;
    if (S.driveSaving && S.driveSaving[R.id]) return h('div', { class: 'notice' }, h('b', null, 'Saving to Google Drive in the background…'),
      h('div', { style: 'margin-top:4px' }, 'You can send the report now. Keep the tool open until this says Saved.'));
    const link = (href, text) => (href ? h('a', { href, target: '_blank', rel: 'noopener', style: 'color:inherit;font-weight:700;margin-right:14px' }, text) : null);
    if (c.pending && !(R.status !== 'sent' && c.pending === 'full')) {
      return h('div', { class: 'notice warn' }, `Not saved to Google Drive yet${c.error ? ': ' + c.error : '.'} `,
        h('div', { style: 'margin-top:8px' }, h('button', { type: 'button', class: 'chip', onclick: async () => {
          toast('Saving to Google Drive…');
          try { const r = await api('POST', `/api/reports/${R.id}/cloudsave`); R = r.report; toast('Saved to Google Drive', 'ok'); }
          catch (e) { toast(e.message, 'err'); }
          renderLead();
        } }, 'Retry')));
    }
    if (!c.saved) return null;
    return h('div', { class: 'notice ok' }, `Saved to Google Drive as ${c.number}. `,
      h('div', { style: 'margin-top:8px' }, link(c.folder_url, 'Open folder'), link(c.sheet_url, 'Open register')));
  }
  function emailStatusLine() {
    const s = R.email_status || '';
    if (!s) return null;
    if (s === 'queued') return h('div', { class: 'notice' }, 'Emailing the report to the AVRIS team…');
    if (s.startsWith('sent to')) return h('div', { class: 'notice ok' }, 'Emailed to the AVRIS team: ' + s.slice(8));
    if (s.startsWith('failed')) return h('div', { class: 'notice warn' }, 'The email did not go through. ' + s.slice(8), ' Press Email to AVRIS team again, or Share or Download the files.');
    return h('div', { class: 'notice' }, s.charAt(0).toUpperCase() + s.slice(1) + '. You can still Share or Download the PDF.');
  }
  // ---------------------------------------------------------------- sending the report: WhatsApp and email
  // WhatsApp opens with a ready message (a web page cannot press Send itself). Email goes through the Google script
  // to everyone in Sent to: the customer's address from the sign-off and CRM, each removable, others can be added.
  const waLink = () => (R.wa_number ? `https://wa.me/${R.wa_number}?text=${encodeURIComponent(R.wa_text || '')}` : '');
  const waShow = () => (R.wa_number ? '+' + R.wa_number.slice(0, 2) + ' ' + R.wa_number.slice(2, 7) + ' ' + R.wa_number.slice(7) : '');
  const EMAIL_OK = (a) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[a-z]{2,}$/i.test(a);
  // Sent to: the customer's email from the sign-off (always the current one) plus any extra addresses.
  // CRM is always copied (Cc) and cannot be removed.
  const custMail = () => String(R.cust_email || '').trim().toLowerCase();
  function extraTo() {
    if (!S.sendTo) S.sendTo = {};
    if (!S.sendTo[R.id]) {
      let saved = null;
      try { saved = JSON.parse(LS.get('avris.toextra.' + R.id) || 'null'); } catch { saved = null; }
      const usual = (LS.get('avris.recipients') || '').split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(EMAIL_OK);
      S.sendTo[R.id] = Array.isArray(saved) ? saved : usual;
    }
    return S.sendTo[R.id].filter((a) => a !== custMail() && a !== S.meta.cc_email);
  }
  const sendTo = () => [...new Set([custMail(), ...extraTo()].filter(EMAIL_OK))];
  const keepTo = (list) => { S.sendTo[R.id] = list; LS.set('avris.toextra.' + R.id, JSON.stringify(list)); };
  function toField(onChange) {   // customer and CRM fixed; extra addresses as tags with a × each
    const wrap = h('div', { class: 'totags' });
    const input = h('input', { type: 'email', inputmode: 'email', placeholder: 'Add another email address', 'aria-label': 'Add an email address', autocomplete: 'off' });
    const add = () => {
      const bits = input.value.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (!bits.length) return;
      const bad = bits.find((x) => !EMAIL_OK(x));
      if (bad) { toast(`"${bad}" is not an email address.`, 'err'); return; }
      keepTo([...new Set([...extraTo(), ...bits])]); input.value = ''; paint(); input.focus();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } });
    const paint = () => {
      const fixed = (kind, a) => h('span', { class: 'totag fixed' }, h('i', null, kind), a);
      const tags = extraTo().map((a) => h('span', { class: 'totag' }, a,
        h('button', { type: 'button', class: 'totag-x', 'aria-label': 'Remove ' + a, title: 'Remove', onclick: () => { keepTo(extraTo().filter((x) => x !== a)); paint(); } }, '×')));
      wrap.replaceChildren(
        h('div', { class: 'totag-row' }, h('span', { class: 'tl', style: 'width:100%' }, 'TO'),
          EMAIL_OK(custMail()) ? fixed('Customer', custMail()) : h('span', { class: 'warntxt hint', style: 'margin:0' }, 'No customer email in the sign-off.'), ...tags),
        h('div', { class: 'totag-row' }, h('span', { class: 'tl', style: 'width:100%' }, 'CC (ALWAYS)'), fixed('Service', S.meta.cc_email)),
        h('div', { class: 'totag-add' }, input, btn('Add', '', add, { small: true })));
      if (onChange) onChange();
    };
    paint();
    return wrap;
  }
  function waitBack() {   // resolves when the person comes back from WhatsApp (or after a short wait)
    return new Promise((res) => {
      let left = false;
      const onVis = () => { if (document.hidden) left = true; else if (left) finish(); };
      const finish = () => { document.removeEventListener('visibilitychange', onVis); clearTimeout(t); setTimeout(res, 400); };
      document.addEventListener('visibilitychange', onVis);
      const t = setTimeout(finish, 6000);
    });
  }
  async function emailNow() {
    const list = sendTo();
    if (!S.meta.email_enabled) { toast('Email needs the Google Drive connection. Connect it in Settings.', 'err'); return false; }
    if (!list.length) { toast('Add at least one email address to Sent to.', 'err'); return false; }
    toast('Sending the email…');
    try {
      const { report } = await api('POST', `/api/reports/${R.id}/notify`, { to: list });
      R = report;
      modal({ icon: 'check', tone: 'ok', title: 'Email sent', body: h('div', null, h('p', null, 'Sent to: ' + list.join(', ') + '.'), h('p', null, 'Cc: ' + S.meta.cc_email + '.'), h('p', { class: 'muted' }, 'The report is attached as a PDF.')) });
      return true;
    } catch (e) { toast(e.message, 'err'); return false; }
    finally { if (S.screen === 'lead') renderLead(true); }
  }
  async function afterWhatsApp(alsoEmailing) {
    await waitBack();
    const v = await modal({
      title: 'Did the WhatsApp message go?', icon: 'q',
      body: h('p', null, `To ${R.cust_name || 'the customer'}, ${waShow()}.`),
      actions: [{ label: 'No, not yet', value: 'no' }, { label: 'Yes, it went', kind: 'primary', value: 'yes' }],
    });
    if (v === 'yes') {
      try { const { report } = await api('POST', `/api/reports/${R.id}/notice`, { via: 'whatsapp', to: '+' + R.wa_number }); R = report; toast('Saved: sent on WhatsApp', 'ok'); }
      catch (e) { toast(e.message, 'err'); }
    } else if (v === 'no') toast('WhatsApp is still required. Tap Send on WhatsApp to try again.', 'err');
    if (S.screen === 'lead') renderLead(true);
  }
  // Send both: the WhatsApp link opens from the tap itself (never blocked), the email goes at the same time.
  const sendBoth = () => { const mail = emailNow(); afterWhatsApp(true); return mail; };
  function sentLines() {
    const fmt = (n) => { const d = new Date(n.at); return `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
    const wa = R.notice_wa, em = R.notice_email;
    return h('div', { class: 'stack', style: 'gap:6px' },
      h('div', { class: 'notice ' + (wa ? 'ok' : ''), style: 'margin:0' }, wa ? `WhatsApp sent to ${wa.to || waShow()}, ${fmt(wa)}.` : 'WhatsApp: not sent yet.'),
      h('div', { class: 'notice ' + (em ? 'ok' : ''), style: 'margin:0' }, em ? `Email sent to ${em.to}${em.cc ? ' (cc ' + em.cc + ')' : ''}, ${fmt(em)}.` : 'Email: not sent yet.'));
  }
  // Both channels are required: every report goes to the customer on WhatsApp and by email (CRM in Cc).
  const waDone = () => !!R.notice_wa, mailDone = () => !!R.notice_email;
  const sendLeft = () => [waDone() ? null : 'WhatsApp', mailDone() ? null : 'email'].filter(Boolean);
  function sendBox() {
    if (R.status !== 'sent' || R.deleted) return null;
    const canMail = !!S.meta.email_enabled, canWa = !!R.wa_number;
    const msg = h('details', { class: 'msgpeek' }, h('summary', null, 'See the message'), h('div', { class: 'wa-msg' }, R.wa_text || ''));
    const waA = (label, kind, fn) => h('a', { class: 'btn ' + kind, href: waLink(), target: '_blank', rel: 'noopener', onclick: () => { fn(); } }, label);
    const left = sendLeft();
    const problems = [!canWa ? 'There is no WhatsApp number in the customer sign-off. Reopen the report (master login) to add it.' : '',
      !canMail ? 'Email needs the Google register connection, which this copy of the tool cannot reach.' : ''].filter(Boolean);
    let buttons = null;
    if (left.length === 2 && canWa && canMail) buttons = waA('Send both', 'primary', sendBoth);
    else if (left.length) buttons = h('div', { class: 'row', style: 'flex-wrap:wrap' },
      !waDone() && canWa ? waA('Send on WhatsApp', 'primary', () => afterWhatsApp(false)) : null,
      !mailDone() && canMail ? btn('Send the email', 'primary', emailNow) : null);
    return group('SEND REPORT (WHATSAPP AND EMAIL, BOTH REQUIRED)', h('div', { class: 'stack' },
      left.length ? h('div', { class: 'notice warn', style: 'margin:0' }, h('b', null, 'Still to send: ' + left.join(' and ') + '.'), h('div', { style: 'margin-top:4px' }, 'Every report goes to the customer on WhatsApp and by email.')) : h('div', { class: 'notice ok', style: 'margin:0' }, h('b', null, 'Sent on WhatsApp and by email.')),
      ...problems.map((t) => h('div', { class: 'notice warn', style: 'margin:0' }, t)),
      sentLines(),
      h('p', { class: 'hint', style: 'margin:0' }, canWa ? `WhatsApp to ${R.cust_name || 'customer'}, ${waShow()}.` : 'No WhatsApp number in the customer sign-off.'),
      h('span', { class: 'tl' }, 'EMAIL'),
      canMail ? toField() : null,
      msg, buttons,
      h('p', { class: 'hint', style: 'margin:0' }, 'The email carries the report as a PDF (the same document as the preview). In WhatsApp, tap Send, then come back here and confirm.')));
  }
  function renderLead(keep) {
    const m = S.meta;
    const justSent = S.justSent; S.justSent = false;
    const status = h('div', { class: 'chips' });
    m.lead_status.forEach((s) => status.append(h('button', { type: 'button', class: 'chip' + (R.lead_status === s ? ' on' : ''), onclick: async () => {
      try { await api('PUT', `/api/reports/${R.id}/lead`, { lead_status: s }); R.lead_status = s; [...status.children].forEach((b) => b.classList.toggle('on', b.textContent === s)); }
      catch (e) { toast(e.message, 'err'); }
    } }, s)));
    const hist = h('div', { class: 'hist' }, h('ul', null, (R.history || []).map((e) => h('li', null, h('b', null, e.who || 'Someone'), ' ', e.action, e.detail ? ` (${e.detail})` : '', ' · ', ago(e.ts)))));
    const canReopen = R.status === 'sent' && !R.deleted && isAdmin();   // master login only
    screen({
      header: [tag(['Lead', true]), ...title(R.customer || 'Untitled visit', R.deleted ? 'This report is in the trash.' : 'Set where this lead is in the pipeline.'), h('div', { id: 'presence', class: 'presence' })],
      body: h('div', { class: 'lead-grid' },
        h('div', { class: 'lg-main' },
          ord(2, reportOverview()),
          ord(7, group('ALL DETAILS', sumRows(R.lead_rows))),
          ord(8, group('HISTORY', hist))),
        h('div', { class: 'lg-side' },
          ord(1, h('div', { class: 'stack' },
            justSent ? h('div', { class: 'notice ok' }, 'Report generated. Send it to the customer below, on WhatsApp and by email.') : null,
            emailStatusLine(),
            driveLine(),
            R.deleted ? btn('Restore from trash', 'primary', async () => { try { await api('POST', `/api/reports/${R.id}/restore`); const k = await pullRemote(); applyRemote(k, ''); toast('Restored', 'ok'); location.replace('#/lead/' + R.id); } catch (e) { toast(e.message, 'err'); } }) : null)),
          ord(3, R.status === 'sent' ? group('LEAD STATUS', status) : null),
          ord(2, sendBox()),
          ord(6, h('div', { class: 'row', style: 'flex-wrap:wrap' },
            btn('Preview report', '', () => { location.hash = `#/r/${R.id}/preview`; }),
            navigator.share && R.status === 'sent' ? btn('Share…', '', sharePdf) : null,
            canReopen ? btn('Reopen to edit', '', async () => {
              if (!(await ask('Reopen this report?', 'It moves back to In progress so it can be edited, until you generate it again.', 'Reopen to edit'))) return;
              try { const { report } = await api('POST', `/api/reports/${R.id}/reopen`); R = report; location.hash = `#/r/${R.id}/1`; } catch (e) { toast(e.message, 'err'); }
            }) : null)))),
      size: 'full',
      footer: [btn('Home', 'primary', goHome)],
    }, keep);
    updatePresence();
    if (justSent) {
      setTimeout(async () => {
        const c = R.cloud;
        const v = await modal({
          icon: 'check', tone: 'ok', title: 'Report generated',
          body: h('div', null, h('p', { class: 'big-no' }, R.report_no || ''), h('p', null, (R.customer || 'This visit') + ' is now in Completed. Send it to the customer now, on WhatsApp and by email. Both are required.'),
            h('p', { class: 'muted' }, [R.wa_number ? `WhatsApp: ${R.cust_name || 'customer'}, ${waShow()}` : 'No WhatsApp number', m.email_enabled ? `Email: ${sendTo().join(', ') || 'nobody yet'}, cc ${m.cc_email}` : ''].filter(Boolean).join('. ') + '.'),
            S.driveSaving && S.driveSaving[R.id] ? h('p', { class: 'muted' }, 'Saving to Google Drive in the background. You can send now.')
              : c && c.saved ? h('p', { class: 'muted' }, 'Saved to Google Drive and the register.') : c && c.pending ? h('p', { class: 'muted' }, 'Not on Google Drive yet. Use Retry on this screen.') : null),
          actions: R.wa_number && m.email_enabled && sendTo().length ? [{ label: 'Send both', kind: 'primary', value: 'both', href: waLink() }]
            : [{ label: 'OK', kind: 'primary', value: false }],
        });
        if (v === 'both') sendBoth();
        else toast('Sending is still required: WhatsApp and email. Use Send report on this screen.', 'err');
      }, REDUCED() ? 0 : 450);
    }
  }
  async function sharePdf() {
    try {
      toast('Preparing PDF…');
      const { blob, name } = await fetchBlob(`/api/reports/${R.id}/export/pdf`);
      const file = new File([blob], name, { type: 'application/pdf' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: `Site visit report: ${R.customer}`, text: `${R.report_no}` });
      else { saveBlob(blob, name); toast('Sharing files is not supported here, so the PDF was downloaded.'); }
    } catch (e) { if (e.name !== 'AbortError') toast(e.message || 'Could not share.', 'err'); }
  }

  // ---------------------------------------------------------------- preview (A4 pages)
  const fit = (iw, ih, x, y, w, hh, pad = 3) => { const s = Math.min((w - 2 * pad) / iw, (hh - 2 * pad) / ih); return [x + (w - iw * s) / 2, y + (hh - ih * s) / 2, iw * s, ih * s]; };
  const loadImg = (url) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
  function drawPage(cv, prims, s, imgs) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(PW * s * dpr); cv.height = Math.round(PH * s * dpr);
    cv.style.width = PW * s + 'px'; cv.style.height = PH * s + 'px';
    const g = cv.getContext('2d');
    g.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
    g.fillStyle = '#fff'; g.fillRect(0, 0, PW, PH);
    const minLw = 1 / (s * dpr);
    for (const p of prims) {
      const k = p[0];
      if (k === 'rect') {
        const [, x, y, w, hh, fill, stroke, lw] = p;
        if (fill) { g.fillStyle = fill; g.fillRect(x, y, w, hh); }
        if (stroke) { g.strokeStyle = stroke; g.lineWidth = Math.max(lw, minLw); g.strokeRect(x, y, w, hh); }
      } else if (k === 'text') {
        const [, x, y, t, size, bold, color, al] = p;
        g.font = `${bold ? 'bold ' : ''}${size}px Helvetica, Arial, "Liberation Sans", sans-serif`;
        g.fillStyle = color; g.textBaseline = 'alphabetic'; g.textAlign = { l: 'left', c: 'center', r: 'right' }[al] || 'left';
        g.fillText(t, x, y + size * 0.9);
      } else if (k === 'line') {
        const [, x1, y1, x2, y2, color, lw] = p;
        g.strokeStyle = color; g.lineWidth = Math.max(lw, minLw); g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      } else if (k === 'logo') {
        const [, x, y, w, hh, key] = p; const im = imgs['logo:' + key];
        if (im) { let [bx, by, bw, bh] = fit(im.width, im.height, x, y, w, hh, 0); if (key === 'chugg') bx = x + w - bw; g.drawImage(im, bx, by, bw, bh); }
      } else if (k === 'photo') {
        const [, x, y, w, hh, file, mode] = p; const im = file && imgs['photo:' + file];
        if (im && mode !== 'whole') {   // fill: cover the frame, clip what falls outside
          const sc = Math.max(w / im.width, hh / im.height), bw = im.width * sc, bh = im.height * sc;
          g.save(); g.beginPath(); g.rect(x, y, w, hh); g.clip(); g.drawImage(im, x + (w - bw) / 2, y + (hh - bh) / 2, bw, bh); g.restore();
        } else if (im) { const [bx, by, bw, bh] = fit(im.width, im.height, x, y, w, hh); g.drawImage(im, bx, by, bw, bh); }
        else { g.fillStyle = '#3a4152'; g.font = 'bold 8px Helvetica, Arial, sans-serif'; g.textAlign = 'center'; g.fillText('PHOTO', x + w / 2, y + hh / 2 + 3); }
      } else if (k === 'sigimg') {
        const [, x, y, w, hh, who] = p; const im = imgs['sig:' + (who || 'prepared')]; if (im) g.drawImage(im, x, y, w, hh);
      } else if (k === 'sig') {
        g.strokeStyle = INK; g.lineWidth = 1.1; g.lineCap = 'round'; g.lineJoin = 'round';
        p[1].forEach((st) => { if (st.length < 2) return; g.beginPath(); g.moveTo(st[0][0], st[0][1]); st.slice(1).forEach(([x, y]) => g.lineTo(x, y)); g.stroke(); });
      }
    }
  }
  async function openPreview(id) {
    const nav = S.nav;
    if (!(await ensureReport(id)) || nav !== S.nav) return;
    S.screen = 'preview';
    let wide = false, lay = null, imgs = {};
    const editing = R.can_edit;
    const back = () => { location.hash = editing ? `#/r/${R.id}/${LAST() + 1}` : '#/lead/' + R.id; };
    const pages = h('div', { class: 'pages' }, h('p', { class: 'empty spin' }, 'Building preview…'));
    const render = () => {
      if (!lay) return;
      const s = wide ? 1 : Math.max(0.4, (Math.min(document.documentElement.clientWidth, 880) - 40) / PW);
      pages.replaceChildren(...lay.pages.map((pg) => { const cv = h('canvas'); drawPage(cv, pg, s, imgs); return cv; }));
    };
    const zoom = h('div', { class: 'chips', style: 'margin-bottom:10px' }, [['FIT', false], ['100%', true]].map(([t, w]) => h('button', { type: 'button', class: 'chip' + (wide === w ? ' on' : ''), onclick: (ev) => { wide = w; [...ev.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === ev.target)); render(); } }, t)));
    // one preview: the full report
    const seen = new Set(R.preview_views || []);
    const done = h('div', { class: 'row', style: 'margin-top:12px;flex-wrap:wrap' });
    const paintDone = () => done.replaceChildren(...(editing ? [btn('Back to edit', '', back), btn('Looks correct: go to Generate', 'primary', back)] : []));
    const mark = async () => {
      if (!editing || seen.has('team')) return;
      try { const r = await api('POST', `/api/reports/${R.id}/previewed`, { view: 'team' }); r.views.forEach((v) => seen.add(v)); R.preview_views = r.views; R.preview_ok = r.preview_ok; }
      catch (e) { toast(e.message, 'err'); }
    };
    async function show() {
      pages.replaceChildren(h('p', { class: 'empty spin' }, 'Building preview…'));
      lay = await api('GET', `/api/reports/${id}/layout?view=team`);
      if (nav !== S.nav) return;
      render();
      mark();
    }
    screen({
      wide: true, size: 'full',
      header: [tag(['Preview', true], [typeShort(R.report_type), false]), ...title('Report preview', editing ? 'Check every page before you generate.' : 'This is what the PDF and Word file contain.')],
      body: h('div', null, zoom, pages, done,
        h('div', { class: 'row', style: 'margin-top:12px' }, ['pdf', 'docx', 'csv', 'zip'].map((k) => btn({ pdf: 'PDF', docx: 'Word', csv: 'CSV', zip: 'All files' }[k], '', () => download(`/api/reports/${R.id}/export/${k}`, k.toUpperCase()), { small: true })))),
      footer: [btn('Home', '', goHome, { fixed: true, w: 84 }), btn('Back', 'primary', back)],
    });
    paintDone();
    try {
      const wanted = [['logo:iso', '/api/logo/iso'], ['logo:avrislh', '/api/logo/avrislh']];
      (R.photos || []).forEach((ph) => wanted.push(['photo:' + ph.file, photoPath(id, ph.file)]));
      await Promise.all([...new Map(wanted).entries()].map(async ([k, path]) => { try { imgs[k] = await loadImg(await blobUrl(path)); } catch { imgs[k] = null; } }));
      if (R.prepared_sig_img) imgs['sig:prepared'] = await loadImg(R.prepared_sig_img);
      if (R.cust_sig_img) imgs['sig:cust'] = await loadImg(R.cust_sig_img);
      if (nav === S.nav) await show();
    } catch (e) { pages.replaceChildren(h('p', { class: 'empty' }, e.message)); }
  }

  // ---------------------------------------------------------------- router
  async function route() {
    await flush().catch(() => {});
    stopPolling();
    const nav = ++S.nav;
    const hash = location.hash.replace(/^#/, '') || '/';
    NAV.dir = navDir(hash);
    const role = LS.get('avris.role');
    if (!ID.name || !role || (role === 'master' && !isAdmin())) { showLogin(route); return; }
    if (!S.meta) {
      showLoading();
      try { S.meta = (await api('GET', '/api/meta')).meta; } catch (e) {
        S.screen = 'error'; showError(e.message, () => { S.screen = ''; route(); }); return;
      }
      setTimeout(() => window.AvrisLocal.syncPending(), 2500);
    }
    if (nav !== S.nav) return;
    let m;
    if ((m = /^\/r\/([a-f0-9]+)\/(\d+)$/.exec(hash))) return openStep(m[1], parseInt(m[2], 10) - 1);
    if ((m = /^\/r\/([a-f0-9]+)\/preview$/.exec(hash))) return openPreview(m[1]);
    if ((m = /^\/lead\/([a-f0-9]+)$/.exec(hash))) return openLead(m[1]);
    if (hash === '/me') return showMe();
    if (hash === '/admin') return showAdmin();
    return showHome();
  }

  window.addEventListener('hashchange', route);
  window.addEventListener('avris-memory', () => toast('This window cannot keep reports for later. Download your files before you close it, or open the file in Chrome or Edge.', 'err'));
  window.addEventListener('online', () => { flush().catch(() => {}); flushOutboxes(); window.AvrisLocal.syncPending(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) flush(true).catch(() => {}); else pollTick(); });
  window.addEventListener('beforeunload', (e) => { if (Object.keys(SV.pending).length || SV.sending) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('focusout', () => setTimeout(() => { if (S.dirtyRender && !typing() && S.screen === 'step') { S.dirtyRender = false; renderStep(true); } }, 80));
  window.addEventListener('unhandledrejection', (e) => { if (e.reason instanceof ApiError) { e.preventDefault(); } });
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch { /* optional */ }
  window.AvrisLocal.warm().catch(() => {});
  window.AvrisLocal.purgeTrash().catch(() => {});
  window.__avrisState = () => ({ R, S });   // read-only look at the current screen state, for automated tests
  route();
  flushOutboxes();
})();
