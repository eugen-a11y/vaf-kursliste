'use strict';
/* Kursliste – Anwesenheit, Mitglieder, Kurswechsel, Kündigungen, Auswertung.
   Alle Daten liegen nur im Browser des Geräts (localStorage). Sicherung über "Daten". */

const KEY = 'kursliste.v1';
const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

// ---------- Hilfsfunktionen ----------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return iso(d); };
const weekday = s => new Date(s + 'T12:00').getDay();
const fmt = s => s ? s.split('-').reverse().join('.') : '';
const monthEnd = s => { const d = new Date(s + 'T12:00'); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (a, b) => b ? Math.round(100 * a / b) + ' %' : '–';
const num1 = x => (Math.round(x * 10) / 10).toLocaleString('de-DE');
const $ = sel => document.querySelector(sel);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

// Eigene Rückfragen statt Browser-Dialogen: funktionieren überall und sind am Tablet gut bedienbar.
function ask(msg, { ok = 'OK', cancel = 'Abbrechen', danger = false } = {}) {
  return new Promise(res => {
    const d = $('#ask');
    d.innerHTML = `<form method="dialog"><p style="margin:0;white-space:pre-line">${esc(msg)}</p><div class="acts">${cancel ? `<button class="btn" value="no">${cancel}</button>` : ''}<button class="btn ${danger ? 'bad' : 'pri'}" value="yes">${ok}</button></div></form>`;
    d.onclose = () => res(d.returnValue === 'yes');
    d.returnValue = ''; d.showModal();
  });
}
const say = msg => ask(msg, { cancel: '' });

// ---------- Datenhaltung ----------
const empty = () => ({ version: 1, courses: [], members: [], enrollments: [], sessions: [], lastBackup: null });
function load() {
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.version) return Object.assign(empty(), d); } catch (e) { /* leer */ }
  return empty();
}
let db = load();
function save(opt = {}) {
  if (!opt.noStamp) stamp();
  try { localStorage.setItem(KEY, JSON.stringify(db)); }
  catch (e) { say('Speichern fehlgeschlagen: ' + e.message + '\nBitte sofort unter "Daten" eine Sicherung herunterladen.'); }
  if (!opt.noSync) scheduleSync();
}

// ---------- Synchronisation mit dem Rechner ----------
// Jede Änderung bekommt einen Zeitstempel (_u) und landet in einer Warteschlange.
// Ist der Rechner erreichbar, wird abgeglichen; ohne Verbindung bleibt alles lokal gespeichert.
const COLS = ['courses', 'members', 'enrollments', 'sessions'];
const SKEY = KEY + '.sync';
const syncEmpty = () => ({ on: false, url: '', token: '', seq: 0, dirty: {}, del: {}, last: 0, err: '' });
let sync = (() => { try { return Object.assign(syncEmpty(), JSON.parse(localStorage.getItem(SKEY)) || {}); } catch (e) { return syncEmpty(); } })();
let syncing = false, syncTimer = null, serverHere = false;
function saveSync() { try { localStorage.setItem(SKEY, JSON.stringify(sync)); } catch (e) { /* ignorieren */ } }
const SIGSKIP = new Set(['_u', '_seq', 'att', 'attU']);
const sig = r => JSON.stringify(r, (k, v) => SIGSKIP.has(k) ? undefined : v);
function buildShadow() {
  const sh = {};
  for (const c of COLS) sh[c] = new Map(db[c].map(r => [r.id, { sig: sig(r), att: c === 'sessions' ? { ...r.att } : null }]));
  return sh;
}
let shadow = buildShadow();
function pending() { let n = 0; for (const c of COLS) n += Object.keys(sync.dirty[c] || {}).length + Object.keys(sync.del[c] || {}).length; return n; }
function stamp() {
  const now = Date.now();
  for (const c of COLS) {
    const old = shadow[c], seen = new Set();
    for (const r of db[c]) {
      seen.add(r.id);
      const o = old.get(r.id);
      let ch = !o || o.sig !== sig(r);
      if (c === 'sessions') {
        r.attU = r.attU || {};
        const oa = o ? o.att : {};
        for (const k of new Set([...Object.keys(oa), ...Object.keys(r.att)])) if (oa[k] !== r.att[k]) { r.attU[k] = now; ch = true; }
      }
      if (ch) { r._u = now; if (sync.on) (sync.dirty[c] = sync.dirty[c] || {})[r.id] = 1; }
    }
    if (sync.on) for (const id of old.keys()) if (!seen.has(id)) { (sync.del[c] = sync.del[c] || {})[id] = now; if (sync.dirty[c]) delete sync.dirty[c][id]; }
  }
  shadow = buildShadow();
  saveSync();
}
function mergeSession(a, b) {
  if (a.deleted || b.deleted) return (b._u || 0) >= (a._u || 0) ? b : a;
  const base = (b._u || 0) >= (a._u || 0) ? b : a;
  const au = a.attU || {}, bu = b.attU || {}, aa = a.att || {}, ba = b.att || {};
  const att = {}, attU = {};
  for (const k of new Set([...Object.keys(aa), ...Object.keys(ba), ...Object.keys(au), ...Object.keys(bu)])) {
    const ta = au[k] || 0, tb = bu[k] || 0;
    const src = tb > ta ? ba : ta > tb ? aa : (k in ba ? ba : aa);
    if (Math.max(ta, tb)) attU[k] = Math.max(ta, tb);
    if (k in src) att[k] = src[k];
  }
  return { ...base, att, attU, _u: Math.max(a._u || 0, b._u || 0) };
}
function applyIncoming(ch) {
  let any = false;
  for (const c of COLS) for (const r0 of ch[c] || []) {
    const r = { ...r0 }; delete r._seq;
    const i = db[c].findIndex(x => x.id === r.id), loc = i >= 0 ? db[c][i] : null;
    const dirty = sync.dirty[c] && sync.dirty[c][r.id], gone = sync.del[c] && sync.del[c][r.id];
    if (r.deleted) {
      if (loc && !(dirty && (loc._u || 0) > (r._u || 0))) { db[c].splice(i, 1); any = true; if (sync.dirty[c]) delete sync.dirty[c][r.id]; }
      continue;
    }
    if (gone && gone > (r._u || 0)) continue;
    if (gone) delete sync.del[c][r.id];
    let nr = r;
    if (c === 'sessions' && loc) nr = mergeSession(loc, r);
    else if (loc && dirty && (loc._u || 0) > (r._u || 0)) continue;
    if (loc && JSON.stringify(loc) === JSON.stringify(nr)) continue;
    if (i >= 0) db[c][i] = nr; else db[c].push(nr);
    any = true;
  }
  if (any) { shadow = buildShadow(); save({ noStamp: true, noSync: true }); }
  return any;
}
function api(path, body, cfg = sync) {
  const url = cfg.url.replace(/\/+$/, '') + path;
  const opt = { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.token }, body: JSON.stringify(body) };
  if (location.protocol === 'https:' && url.startsWith('http:')) opt.targetAddressSpace = 'local'; // Chrome: Zugriff aufs lokale Netz
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000); opt.signal = ctl.signal;
  return fetch(url, opt).finally(() => clearTimeout(t)).then(async res => {
    if (res.status === 401) throw new Error('Zugangscode falsch');
    if (!res.ok) throw new Error('Server-Fehler ' + res.status);
    return res.json();
  });
}
const netErr = e => e.name === 'AbortError' || e instanceof TypeError;
function scheduleSync(delay = 2000) { if (!sync.on) return; clearTimeout(syncTimer); syncTimer = setTimeout(doSync, delay); }
async function doSync() {
  if (!sync.on || syncing) return;
  syncing = true; syncStatus();
  const sent = {}, changes = {};
  for (const c of COLS) {
    changes[c] = [];
    for (const id of Object.keys(sync.dirty[c] || {})) { const r = db[c].find(x => x.id === id); if (r) { changes[c].push(r); sent[c + id] = r._u; } }
    for (const [id, u] of Object.entries(sync.del[c] || {})) { changes[c].push({ id, deleted: true, _u: u }); sent['-' + c + id] = u; }
  }
  try {
    const out = await api('/api/sync', { since: sync.seq, changes });
    for (const c of COLS) {
      for (const id of Object.keys(sync.dirty[c] || {})) { const r = db[c].find(x => x.id === id); if (!r || sent[c + id] === r._u) delete sync.dirty[c][id]; }
      for (const [id, u] of Object.entries(sync.del[c] || {})) if (sent['-' + c + id] === u) delete sync.del[c][id];
    }
    const changed = applyIncoming(out.changes);
    sync.seq = out.seq; sync.last = Date.now(); sync.err = '';
    if (changed && !document.querySelector('dialog[open]') && !(document.activeElement && document.activeElement.closest('#view') && document.activeElement.matches('input,select,textarea'))) render();
  } catch (e) {
    sync.err = netErr(e) ? 'Rechner nicht erreichbar' : e.message;
  }
  syncing = false; saveSync(); syncStatus();
  if (!sync.err && pending()) scheduleSync(500);
}
function syncStatus() {
  const el = $('#syncState'); if (!el) return;
  if (!sync.on) { el.hidden = true; return; }
  el.hidden = false;
  const n = pending(), t = sync.last ? new Date(sync.last).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
  el.className = syncing ? 'busy' : sync.err ? 'off' : n ? 'busy' : 'ok';
  el.textContent = syncing ? 'Gleiche ab…' : sync.err ? `${sync.err}${n ? ` · ${n} Änderung${n > 1 ? 'en' : ''} warten` : ''}` : n ? `${n} Änderung${n > 1 ? 'en' : ''} warten` : `Abgeglichen ${t}`;
  el.title = 'Tippen zum Abgleichen';
}
const normToken = t => String(t || '').toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '');
function choose(msg, options) {
  return new Promise(res => {
    const d = $('#ask');
    d.innerHTML = `<form method="dialog"><p style="margin:0;white-space:pre-line">${esc(msg)}</p><div class="acts" style="flex-direction:column;align-items:stretch">${options.map(([v, l], i) => `<button class="btn ${i === 0 ? 'pri' : ''}" value="${v}">${esc(l)}</button>`).join('')}<button class="btn" value="">Abbrechen</button></div></form>`;
    d.onclose = () => res(d.returnValue);
    d.returnValue = ''; d.showModal();
  });
}
async function connect(url, token) {
  url = url.trim().replace(/\/+$/, '');
  if (url && !/^https?:\/\//.test(url)) url = 'http://' + url;
  if (!/:\d+$/.test(url) && url.startsWith('http://') && !url.includes('.ts.net')) url += ':8765';
  const cfg = { url, token: normToken(token) };
  if (!url || cfg.token.length < 12) { say('Bitte Adresse des Rechners und den 12-stelligen Zugangscode eingeben.'); return; }
  let out;
  try { out = await api('/api/sync', { since: 0, changes: {} }, cfg); }
  catch (e) {
    say(netErr(e) ? `Der Rechner unter ${url} ist nicht erreichbar.\n\nPrüfen: Läuft der Server auf dem Rechner? Sind Tablet und Rechner im selben WLAN? Stimmt die Adresse? Hat die Windows-Firewall den Zugriff erlaubt?` : e.message);
    return;
  }
  const n = COLS.reduce((t, c) => t + (out.changes[c] || []).filter(r => !r.deleted).length, 0);
  const localReal = !db.sample && (db.members.length || db.courses.length);
  let mode = !localReal ? 'pull' : !n ? 'push' : await choose(`Auf dem Rechner und auf diesem Gerät sind bereits Daten.`, [['pull', 'Daten vom Rechner übernehmen (dieses Gerät wird ersetzt)'], ['merge', 'Beides zusammenführen (kann Doppelte erzeugen)']]);
  if (!mode) return;
  Object.assign(sync, syncEmpty(), { on: true, url, token: cfg.token });
  if (mode === 'pull') {
    const keep = db.lastBackup;
    db = empty(); db.lastBackup = keep;
    shadow = buildShadow();
    applyIncoming(out.changes);
  } else {
    const now = Date.now();
    for (const c of COLS) for (const r of db[c]) { r._u = r._u || now; (sync.dirty[c] = sync.dirty[c] || {})[r.id] = 1; if (c === 'sessions') { r.attU = r.attU || {}; for (const k of Object.keys(r.att)) r.attU[k] = r.attU[k] || now; } }
    if (mode === 'merge') applyIncoming(out.changes);
  }
  db.sample = false;
  sync.seq = mode === 'push' ? 0 : out.seq;
  shadow = buildShadow(); save({ noStamp: true, noSync: true }); saveSync();
  await doSync();
  ui.tab = 'att'; render(); syncStatus();
  toast('Mit dem Rechner verbunden');
}

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ---------- Abfragen ----------
const course = id => db.courses.find(c => c.id === id);
const member = id => db.members.find(m => m.id === id);
const fullName = m => [m.lastName, m.firstName].filter(Boolean).join(', ');
const byName = (a, b) => fullName(a).localeCompare(fullName(b), 'de');
const memberActive = (m, d) => (!m.joined || m.joined <= d) && (!m.left || d <= m.left);
const enrActive = (e, d) => e.from <= d && (!e.to || d <= e.to);
const inRange = (d, s, e) => !!d && d >= s && d <= e;
const courseLabel = c => c ? c.name : '(gelöschter Kurs)';
const courseSub = c => [c.day !== '' && c.day != null ? DAYS[c.day] : '', c.time, c.trainer].filter(Boolean).join(' · ');
function age(bd, at = today()) {
  if (!bd) return null;
  let a = +at.slice(0, 4) - +bd.slice(0, 4);
  if (at.slice(5) < bd.slice(5)) a--;
  return a;
}
function ageRange(c) {
  const lo = c.ageMin === '' || c.ageMin == null ? null : c.ageMin, hi = c.ageMax === '' || c.ageMax == null ? null : c.ageMax;
  return lo != null && hi != null ? `${lo}–${hi} J.` : lo != null ? `ab ${lo} J.` : hi != null ? `bis ${hi} J.` : '';
}
// Zu alt für den Kurs? (Geburtsdatum bekannt und über der Altersgrenze)
const tooOld = (m, c, at = today()) => { const a = age(m.birthDate, at); return a != null && c && c.ageMax !== '' && c.ageMax != null && a > +c.ageMax; };
const activeCourses = () => db.courses.filter(c => !c.archived).sort((a, b) => ((a.day ?? 9) - (b.day ?? 9)) || (a.time || '').localeCompare(b.time || '') || a.name.localeCompare(b.name, 'de'));

function enrolledIds(courseId, d) {
  return new Set(db.enrollments.filter(e => e.courseId === courseId && enrActive(e, d)).map(e => e.memberId));
}
function roster(courseId, d) {
  const ids = enrolledIds(courseId, d);
  return db.members.filter(m => ids.has(m.id) && memberActive(m, d)).sort(byName);
}
const currentEnrollments = (m, d = today()) => db.enrollments.filter(e => e.memberId === m.id && enrActive(e, d));
const findSession = (courseId, date) => db.sessions.find(s => s.courseId === courseId && s.date === date);
function status(m, d = today()) {
  if (m.guest) return { k: 'gast', html: `<span class="tag">Probetraining ${fmt(m.trialOn)}</span>` };
  if (m.left && m.left < d) return { k: 'aus', html: `<span class="tag bad">ausgetreten ${fmt(m.left)}</span>` };
  if (m.left) return { k: 'gek', html: `<span class="tag warn">gekündigt zum ${fmt(m.left)}</span>` };
  if (m.joined && m.joined > d) return { k: 'neu', html: `<span class="tag ok">ab ${fmt(m.joined)}</span>` };
  return { k: 'akt', html: '<span class="tag ok">aktiv</span>' };
}

// ---------- UI-Zustand ----------
const ui = {
  tab: 'att', attCourse: null, attDate: today(),
  memQ: '', memShow: 'aktiv', memCourse: '',
  repPreset: 'month', repFrom: today().slice(0, 8) + '01', repTo: monthEnd(today()), repCourse: ''
};

function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const v = $('#view');
  v.innerHTML = sampleHint() + backupHint() + ({ att: viewAtt, mem: viewMem, crs: viewCrs, rep: viewRep, dat: viewDat }[ui.tab])();
}
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { ui.tab = b.dataset.tab; render(); window.scrollTo(0, 0); } });

function sampleHint() {
  if (!db.sample) return '';
  return `<div class="note" style="background:var(--pri2);border-color:#c9d8fb">Das sind <b>erfundene Beispieldaten</b> zum Ausprobieren.
    <button class="btn sm pri" data-act="startReal">Mit eigenen Daten starten</button></div>`;
}
function backupHint() {
  if (!db.members.length || db.sample || sync.on || ui.tab === 'dat') return '';
  const last = db.lastBackup;
  const age = last ? Math.floor((Date.now() - new Date(last).getTime()) / 864e5) : null;
  if (age !== null && age < 14) return '';
  return `<div class="note">Die Daten liegen nur auf diesem Gerät. ${last ? `Letzte Sicherung vor ${age} Tagen.` : 'Es gibt noch keine Sicherung.'}
    <button class="btn sm" data-act="backup">Jetzt sichern</button></div>`;
}

// ---------- Anwesenheit ----------
function viewAtt() {
  const cs = activeCourses();
  if (!cs.length) return `<h2>Anwesenheit</h2><div class="empty">Noch keine Kurse angelegt.<br><br><button class="btn pri" data-act="go" data-tab="crs">Kurs anlegen</button> oder <button class="btn" data-act="go" data-tab="dat">Excel-Liste importieren</button><br><br><button class="btn" data-act="sample">Beispieldaten zum Ausprobieren laden</button></div>`;
  const wd = weekday(ui.attDate);
  if (!ui.attCourse || !course(ui.attCourse)) ui.attCourse = (cs.find(c => +c.day === wd) || cs[0]).id;
  const c = course(ui.attCourse);
  const ordered = [...cs.filter(x => +x.day === wd), ...cs.filter(x => +x.day !== wd)];
  let h = `<h2>Anwesenheit</h2>
  <div class="bar">
    <button class="btn" data-act="dateStep" data-n="-1" aria-label="früher">‹</button>
    <input type="date" id="attDate" value="${ui.attDate}">
    <button class="btn" data-act="dateStep" data-n="1" aria-label="später">›</button>
    <button class="btn" data-act="dateToday">Heute</button>
    <span class="muted">${DAYS[wd]}</span>
  </div>
  <div class="chips">${ordered.map(x => `<button class="chip ${x.id === c.id ? 'on' : ''} ${+x.day === wd ? 'today' : ''}" data-act="pickCourse" data-id="${x.id}">${esc(x.name)}<small>${esc(courseSub(x))}</small></button>`).join('')}</div>`;

  const s = findSession(c.id, ui.attDate);
  const att = s ? s.att : {};
  const list = roster(c.id, ui.attDate);
  const ids = new Set(list.map(m => m.id));
  const extra = Object.keys(att).map(member).filter(m => m && !ids.has(m.id)).sort(byName);
  if (c.day !== '' && c.day != null && +c.day !== wd) h += `<div class="note">${esc(c.name)} findet normalerweise ${DAYS[c.day]}s statt.</div>`;
  const nA = Object.values(att).filter(v => v === 'a').length, nE = Object.values(att).filter(v => v === 'e').length;
  h += `<div class="bar"><span class="sum grow">Anwesend <b>${nA}</b> von ${list.length}${nE ? ` · entschuldigt <b>${nE}</b>` : ''}${extra.length ? ` · Gäste <b>${extra.length}</b>` : ''}</span>
    <button class="btn" data-act="allPresent">Alle anwesend</button>
    <button class="btn" data-act="addGuest">+ Gast / Probetraining</button>
    ${s ? '<button class="btn bad" data-act="delSession">Termin löschen</button>' : ''}</div>`;
  if (!list.length && !extra.length) h += `<div class="empty">In diesem Kurs ist an diesem Datum niemand eingetragen.</div>`;
  const card = (m, guest) => {
    const v = att[m.id] || '';
    return `<button class="p ${v}" data-act="tick" data-id="${m.id}"><span class="box">${v === 'a' ? '✓' : v === 'e' ? 'E' : ''}</span>
      <span><span class="nm">${esc(fullName(m))}</span><br><span class="sub">${[
        m.birthDate ? (tooOld(m, c, ui.attDate) ? `<b style="color:var(--bad)">${age(m.birthDate, ui.attDate)} J. – über Altersgrenze</b>` : age(m.birthDate, ui.attDate) + ' J.') : '',
        guest ? 'Gast' : v === 'e' ? 'entschuldigt' : v === 'a' ? 'anwesend' : '',
        m.left ? 'gekündigt zum ' + fmt(m.left) : ''].filter(Boolean).join(' · ') || '&nbsp;'}</span></span></button>`;
  };
  h += `<div class="grid">${list.map(m => card(m, false)).join('')}${extra.map(m => card(m, true)).join('')}</div>
  <p class="muted" style="margin-top:16px">Antippen: anwesend ✓ → entschuldigt E → leer. Wird sofort gespeichert.</p>`;
  return h;
}
function stepDate(n) {
  const c = course(ui.attCourse);
  const step = c && c.day !== '' && c.day != null ? 7 : 1;
  ui.attDate = addDays(ui.attDate, n * step);
}
function getSession(create) {
  let s = findSession(ui.attCourse, ui.attDate);
  if (!s && create) { s = { id: ui.attCourse + '_' + ui.attDate, courseId: ui.attCourse, date: ui.attDate, att: {} }; db.sessions.push(s); }
  return s;
}
function tick(id) {
  const s = getSession(true);
  const next = { '': 'a', a: 'e', e: '' }[s.att[id] || ''];
  if (next) s.att[id] = next; else delete s.att[id];
  save(); render();
}

// ---------- Mitglieder ----------
function viewMem() {
  const d = today();
  const q = ui.memQ.trim().toLowerCase();
  let ms = db.members.filter(m => {
    const k = status(m, d).k;
    if (ui.memShow === 'aktiv' && k === 'aus') return false;
    if (ui.memShow === 'gek' && k !== 'gek') return false;
    if (ui.memShow === 'gast' && k !== 'gast') return false;
    if (ui.memShow === 'aus' && k !== 'aus') return false;
    if (q && !(fullName(m) + ' ' + (m.phone || '') + ' ' + (m.email || '')).toLowerCase().includes(q)) return false;
    if (ui.memCourse && !currentEnrollments(m, d).some(e => e.courseId === ui.memCourse)) return false;
    return true;
  }).sort(byName);
  let h = `<h2>Mitglieder</h2><div class="bar">
    <input id="memQ" class="grow" placeholder="Suchen…" value="${esc(ui.memQ)}">
    <select id="memShow">${[['aktiv', 'Aktive + Gekündigte'], ['gek', 'Nur Gekündigte'], ['gast', 'Probetraining'], ['aus', 'Ausgetreten'], ['alle', 'Alle']].map(([k, l]) => `<option value="${k}" ${ui.memShow === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="memCourse"><option value="">Alle Kurse</option>${activeCourses().map(c => `<option value="${c.id}" ${ui.memCourse === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <button class="btn pri" data-act="memNew">+ Mitglied</button></div>`;
  if (!ms.length) return h + `<div class="empty">Keine Einträge.</div>`;
  h += `<div class="tw"><table><thead><tr><th>Name</th><th>Alter</th><th>Kurs(e)</th><th>Eintritt</th><th>Status</th><th class="noprint"></th></tr></thead><tbody>`;
  for (const m of ms) {
    const cs = currentEnrollments(m, d).map(e => { const c = course(e.courseId); return `<span class="tag ${tooOld(m, c) ? 'bad' : ''}" ${tooOld(m, c) ? 'title="über der Altersgrenze des Kurses"' : ''}>${esc(courseLabel(c))}</span>`; }).join('') || '<span class="muted">–</span>';
    const st = status(m, d);
    h += `<tr><td><b>${esc(fullName(m))}</b>${m.phone ? `<br><span class="muted">${esc(m.phone)}</span>` : ''}</td><td>${m.birthDate ? `${age(m.birthDate)} J.<br><span class="muted">${fmt(m.birthDate)}</span>` : ''}</td><td>${cs}</td><td>${fmt(m.joined)}</td><td>${st.html}</td>
      <td class="noprint" style="white-space:nowrap">
        <button class="btn sm" data-act="memEdit" data-id="${m.id}">Bearbeiten</button>
        ${st.k === 'gast' ? `<button class="btn sm pri" data-act="memMove" data-id="${m.id}">Anmelden</button>` : ''}
        ${st.k !== 'aus' && st.k !== 'gast' ? `<button class="btn sm" data-act="memMove" data-id="${m.id}">Kurswechsel</button>
        <button class="btn sm ${m.left ? '' : 'bad'}" data-act="memCancel" data-id="${m.id}">${m.left ? 'Kündigung…' : 'Kündigen'}</button>` : ''}
      </td></tr>`;
  }
  return h + `</tbody></table></div><p class="muted">${ms.length} Einträge</p>`;
}

function courseOptions(sel, withNone) {
  return (withNone ? `<option value="">– kein Kurs –</option>` : '') + activeCourses().map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}${c.day !== '' && c.day != null ? ' (' + DAYS[c.day].slice(0, 2) + ')' : ''}</option>`).join('');
}

function openDialog(html, onSubmit) {
  const dlg = $('#dlg'), f = $('#dlgForm');
  f.innerHTML = html;
  f.onsubmit = async ev => {
    const btn = ev.submitter;
    if (btn && btn.value === 'cancel') return;
    ev.preventDefault();
    const data = Object.fromEntries(new FormData(f).entries());
    const res = await onSubmit(data, btn ? btn.value : 'ok');
    if (res === false) return;
    dlg.close(); save(); render();
  };
  dlg.showModal();
  const first = f.querySelector('input,select'); if (first) first.focus();
}

function memDialog(id) {
  const m = id ? member(id) : { firstName: '', lastName: '', phone: '', email: '', birthDate: '', joined: today(), note: '' };
  const hist = id ? db.enrollments.filter(e => e.memberId === id).sort((a, b) => a.from.localeCompare(b.from)) : [];
  openDialog(`<h2>${id ? 'Mitglied bearbeiten' : 'Neues Mitglied'}</h2>
    <div class="row"><label class="f">Vorname<input name="firstName" value="${esc(m.firstName)}"></label>
    <label class="f">Nachname<input name="lastName" value="${esc(m.lastName)}" required></label></div>
    <div class="row"><label class="f">Telefon<input name="phone" type="tel" value="${esc(m.phone)}"></label>
    <label class="f">E-Mail<input name="email" type="email" value="${esc(m.email)}"></label></div>
    <div class="row"><label class="f">Geburtsdatum<input name="birthDate" type="date" value="${m.birthDate || ''}"></label>
    <label class="f">Eintritt<input name="joined" type="date" value="${m.joined || ''}"></label></div>
    ${id ? '' : `<label class="f">Kurs<select name="courseId">${courseOptions('', true)}</select></label>`}
    <label class="f">Notiz<textarea name="note" rows="2">${esc(m.note)}</textarea></label>
    ${hist.length ? `<div><b>Kurs-Verlauf</b><br>${hist.map(e => `<span class="tag">${esc(courseLabel(course(e.courseId)))}: ${fmt(e.from)} – ${e.to ? fmt(e.to) : 'heute'}</span>`).join(' ')}</div>` : ''}
    <div class="acts">${id ? '<button class="btn bad" value="delete" formnovalidate>Löschen</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  async (d, act) => {
    if (act === 'delete') {
      if (!(await ask(`${fullName(m)} endgültig löschen? Die Anwesenheiten dieser Person verschwinden auch aus den Auswertungen.\n\nFür normale Austritte stattdessen „Kündigen“ verwenden.`, { ok: 'Endgültig löschen', danger: true }))) return false;
      db.members = db.members.filter(x => x.id !== id);
      db.enrollments = db.enrollments.filter(e => e.memberId !== id);
      db.sessions.forEach(s => delete s.att[id]);
      toast('Gelöscht'); return;
    }
    const fields = { firstName: d.firstName.trim(), lastName: d.lastName.trim(), phone: d.phone.trim(), email: d.email.trim(), birthDate: d.birthDate, joined: d.joined, note: d.note.trim() };
    if (id) { Object.assign(m, fields); toast('Gespeichert'); return; }
    const nm = { id: uid(), ...fields, left: null, cancelledOn: null, cancelReason: '' };
    db.members.push(nm);
    if (d.courseId) db.enrollments.push({ id: uid(), memberId: nm.id, courseId: d.courseId, from: d.joined || today(), to: null, reason: 'neu' });
    toast('Angelegt');
  });
}

function moveDialog(id) {
  const m = member(id);
  const cur = currentEnrollments(m);
  openDialog(`<h2>Kurswechsel – ${esc(fullName(m))}</h2>
    <label class="f">Aktion<select name="mode" id="mvMode">
      ${cur.length ? '<option value="wechsel">Kurs wechseln</option>' : ''}
      <option value="zusatz">${cur.length ? 'Zusätzlichen Kurs belegen' : 'In Kurs eintragen'}</option>
      ${cur.length ? '<option value="ende">Aus Kurs austragen (bleibt Mitglied)</option>' : ''}</select></label>
    ${cur.length ? `<label class="f">Bisheriger Kurs<select name="fromEnr">${cur.map(e => `<option value="${e.id}">${esc(courseLabel(course(e.courseId)))} (seit ${fmt(e.from)})</option>`).join('')}</select></label>` : ''}
    <label class="f" id="mvTo">Neuer Kurs<select name="courseId">${courseOptions(cur[0] ? '' : '', false)}</select></label>
    <label class="f">Gültig ab<input type="date" name="date" value="${today()}" required></label>
    <div class="acts"><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Übernehmen</button></div>`,
  async d => {
    const date = d.date;
    if (d.mode !== 'ende' && !d.courseId) { say('Bitte einen Kurs wählen.'); return false; }
    if (d.mode !== 'ende' && currentEnrollments(m, date).some(e => e.courseId === d.courseId && e.id !== d.fromEnr)) { say('Bereits in diesem Kurs eingetragen.'); return false; }
    if (d.mode === 'wechsel' || d.mode === 'ende') {
      const e = db.enrollments.find(x => x.id === d.fromEnr);
      if (date <= e.from) { if (!(await ask('Das Datum liegt am oder vor dem Kursbeginn. Kurszuordnung komplett entfernen?', { ok: 'Entfernen', danger: true }))) return false; db.enrollments = db.enrollments.filter(x => x !== e); }
      else e.to = addDays(date, -1);
    }
    const wasGuest = d.mode !== 'ende' && m.guest;
    if (wasGuest) { m.guest = false; m.joined = date; }
    if (d.mode !== 'ende') db.enrollments.push({ id: uid(), memberId: id, courseId: d.courseId, from: date, to: m.left && m.left >= date ? m.left : null, reason: wasGuest || !db.enrollments.some(x => x.memberId === id) ? 'neu' : d.mode === 'wechsel' ? 'wechsel' : 'zusatz' });
    toast(d.mode === 'wechsel' ? 'Kurswechsel gespeichert' : d.mode === 'ende' ? 'Aus Kurs ausgetragen' : 'Kurs hinzugefügt');
  });
  const sync = () => { $('#mvTo').style.display = $('#mvMode').value === 'ende' ? 'none' : ''; };
  $('#mvMode').onchange = sync; sync();
}

function cancelDialog(id) {
  const m = member(id);
  openDialog(`<h2>Kündigung – ${esc(fullName(m))}</h2>
    <div class="row"><label class="f">Kündigung eingegangen am<input type="date" name="cancelledOn" value="${m.cancelledOn || today()}" required></label>
    <label class="f">Austritt zum<input type="date" name="left" value="${m.left || monthEnd(today())}" required></label></div>
    <label class="f">Grund (optional)<select name="cancelReason">${['', 'Umzug', 'Zeitmangel', 'Gesundheit', 'Kosten', 'Unzufrieden', 'Wechsel in anderen Verein', 'Sonstiges'].map(r => `<option ${r === (m.cancelReason || '') ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    <p class="muted" style="margin:0">Bis zum Austrittsdatum bleibt die Person auf der Anwesenheitsliste.</p>
    <div class="acts">${m.left ? '<button class="btn bad" value="undo" formnovalidate>Kündigung zurücknehmen</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  async (d, act) => {
    if (act === 'undo') {
      db.enrollments.filter(e => e.memberId === id && e.to === m.left).forEach(e => { e.to = null; });
      m.left = null; m.cancelledOn = null; m.cancelReason = '';
      toast('Kündigung zurückgenommen'); return;
    }
    if (d.left < d.cancelledOn && !(await ask('Austritt liegt vor dem Eingang der Kündigung. Trotzdem speichern?', { ok: 'Speichern' }))) return false;
    const old = m.left;
    db.enrollments.filter(e => e.memberId === id && (!e.to || e.to > d.left || (old && e.to === old))).forEach(e => { e.to = d.left; });
    db.enrollments = db.enrollments.filter(e => !(e.memberId === id && e.from > d.left));
    Object.assign(m, { left: d.left, cancelledOn: d.cancelledOn, cancelReason: d.cancelReason });
    toast('Kündigung gespeichert');
  });
}

// ---------- Kurse ----------
function viewCrs() {
  const d = today();
  const cs = [...activeCourses(), ...db.courses.filter(c => c.archived)];
  let h = `<h2>Kurse</h2><div class="bar"><span class="grow"></span><button class="btn pri" data-act="crsNew">+ Kurs</button></div>`;
  if (!cs.length) return h + `<div class="empty">Noch keine Kurse.</div>`;
  h += `<div class="tw"><table><thead><tr><th>Kurs</th><th>Tag / Zeit</th><th>Alter</th><th>Trainer/in</th><th class="n">Teilnehmer</th><th></th></tr></thead><tbody>`;
  for (const c of cs) h += `<tr><td><b>${esc(c.name)}</b>${c.archived ? ' <span class="tag">archiviert</span>' : ''}</td><td>${c.day !== '' && c.day != null ? DAYS[c.day] : '–'} ${esc(c.time || '')}</td><td>${esc(ageRange(c))}</td><td>${esc(c.trainer || '')}</td><td class="n">${roster(c.id, d).length}${(() => { const n = roster(c.id, d).filter(m => tooOld(m, c)).length; return n ? `<br><span class="tag bad">${n} über Altersgrenze</span>` : ''; })()}</td>
    <td><button class="btn sm" data-act="crsEdit" data-id="${c.id}">Bearbeiten</button></td></tr>`;
  return h + `</tbody></table></div>`;
}
function crsDialog(id) {
  const c = id ? course(id) : { name: '', day: '', time: '', trainer: '', archived: false };
  const used = id && (db.enrollments.some(e => e.courseId === id) || db.sessions.some(s => s.courseId === id));
  openDialog(`<h2>${id ? 'Kurs bearbeiten' : 'Neuer Kurs'}</h2>
    <label class="f">Name<input name="name" value="${esc(c.name)}" required></label>
    <div class="row"><label class="f">Wochentag<select name="day"><option value="">unregelmäßig</option>${[1, 2, 3, 4, 5, 6, 0].map(i => `<option value="${i}" ${String(c.day) === String(i) ? 'selected' : ''}>${DAYS[i]}</option>`).join('')}</select></label>
    <label class="f">Uhrzeit<input name="time" type="time" value="${esc(c.time)}"></label></div>
    <label class="f">Trainer/in<input name="trainer" value="${esc(c.trainer)}"></label>
    <div class="row"><label class="f">Alter von (Jahre, optional)<input name="ageMin" type="number" min="0" max="120" inputmode="numeric" value="${c.ageMin ?? ''}"></label>
    <label class="f">Alter bis (Jahre, optional)<input name="ageMax" type="number" min="0" max="120" inputmode="numeric" value="${c.ageMax ?? ''}"></label></div>
    ${id ? `<label><input type="checkbox" name="archived" ${c.archived ? 'checked' : ''} style="min-height:auto"> Archiviert (Kurs läuft nicht mehr)</label>` : ''}
    <div class="acts">${id && !used ? '<button class="btn bad" value="delete" formnovalidate>Löschen</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  (d, act) => {
    if (act === 'delete') { db.courses = db.courses.filter(x => x.id !== id); return; }
    const f = { name: d.name.trim(), day: d.day === '' ? '' : +d.day, time: d.time, trainer: d.trainer.trim(), ageMin: d.ageMin === '' ? '' : +d.ageMin, ageMax: d.ageMax === '' ? '' : +d.ageMax, archived: !!d.archived };
    if (id) Object.assign(c, f); else db.courses.push({ id: uid(), ...f });
    toast('Gespeichert');
  });
}

// ---------- Auswertung ----------
function setPreset(p) {
  const t = today(), y = +t.slice(0, 4), mo = +t.slice(5, 7);
  ui.repPreset = p;
  if (p === 'month') { ui.repFrom = t.slice(0, 8) + '01'; ui.repTo = monthEnd(t); }
  if (p === 'lastmonth') { const d = iso(new Date(y, mo - 2, 1)); ui.repFrom = d; ui.repTo = monthEnd(d); }
  if (p === 'year') { ui.repFrom = `${y}-01-01`; ui.repTo = `${y}-12-31`; }
  if (p === 'lastyear') { ui.repFrom = `${y - 1}-01-01`; ui.repTo = `${y - 1}-12-31`; }
}

function computeReport(s, e, courseId) {
  const cs = courseId ? [course(courseId)] : db.courses.filter(c => !c.archived || db.sessions.some(x => x.courseId === c.id && inRange(x.date, s, e)) || db.enrollments.some(x => x.courseId === c.id && x.from <= e && (!x.to || x.to >= s)));
  const cids = new Set(cs.map(c => c.id));
  const inScope = m => !courseId || db.enrollments.some(x => x.memberId === m.id && x.courseId === courseId && x.from <= e && (!x.to || x.to >= s));
  const activeAt = d => db.members.filter(m => !m.guest && memberActive(m, d) && (!courseId || enrolledIds(courseId, d).has(m.id))).length;
  const joins = db.members.filter(m => !m.guest && inRange(m.joined, s, e) && inScope(m)).sort((a, b) => a.joined.localeCompare(b.joined));
  const cancels = db.members.filter(m => inRange(m.cancelledOn, s, e) && inScope(m)).sort((a, b) => a.cancelledOn.localeCompare(b.cancelledOn));
  const leaves = db.members.filter(m => inRange(m.left, s, e) && inScope(m));
  const trials = db.members.filter(m => inRange(m.trialOn, s, e) && (!courseId || db.sessions.some(x => x.courseId === courseId && x.att[m.id])));
  const moves = db.enrollments.filter(x => x.reason === 'wechsel' && inRange(x.from, s, e)).map(x => {
    const prev = db.enrollments.filter(p => p.memberId === x.memberId && p.to === addDays(x.from, -1) && p.id !== x.id)[0];
    return { m: member(x.memberId), date: x.from, from: prev ? course(prev.courseId) : null, to: course(x.courseId) };
  }).filter(x => x.m && (!courseId || x.to?.id === courseId || x.from?.id === courseId)).sort((a, b) => a.date.localeCompare(b.date));

  const sess = db.sessions.filter(x => cids.has(x.courseId) && inRange(x.date, s, e));
  const perCourse = cs.map(c => {
    const ss = sess.filter(x => x.courseId === c.id);
    let present = 0, expected = 0;
    for (const x of ss) {
      const ids = enrolledIds(c.id, x.date);
      present += Object.values(x.att).filter(v => v === 'a').length;
      expected += db.members.filter(m => ids.has(m.id) && memberActive(m, x.date)).length;
    }
    const enrIn = db.enrollments.filter(x => x.courseId === c.id && inRange(x.from, s, e)).length;
    const enrOut = db.enrollments.filter(x => x.courseId === c.id && inRange(x.to, s, e)).length;
    return { c, n: ss.length, present, expected, avg: ss.length ? present / ss.length : 0, start: roster(c.id, s).length, end: roster(c.id, e).length, enrIn, enrOut };
  });

  const rows = [];
  for (const c of cs) {
    const ss = sess.filter(x => x.courseId === c.id);
    const mids = new Set(db.enrollments.filter(x => x.courseId === c.id && x.from <= e && (!x.to || x.to >= s)).map(x => x.memberId));
    ss.forEach(x => Object.keys(x.att).forEach(id => mids.add(id)));
    for (const id of mids) {
      const m = member(id); if (!m) continue;
      let a = 0, ex = 0, exp = 0;
      for (const x of ss) {
        const enrolled = db.enrollments.some(y => y.memberId === id && y.courseId === c.id && enrActive(y, x.date)) && memberActive(m, x.date);
        const v = x.att[id];
        if (enrolled || v) exp++;
        if (v === 'a') a++; else if (v === 'e') ex++;
      }
      if (exp) rows.push({ m, c, exp, a, ex, f: exp - a - ex });
    }
  }
  rows.sort((x, y) => byName(x.m, y.m) || x.c.name.localeCompare(y.c.name, 'de'));

  const months = [];
  if (s.slice(0, 7) !== e.slice(0, 7)) {
    for (let d = s.slice(0, 8) + '01'; d <= e; d = addDays(monthEnd(d), 1)) {
      const ym = d.slice(0, 7);
      months.push({ ym, label: MONTHS[+ym.slice(5) - 1] + ' ' + ym.slice(0, 4), cells: cs.map(c => { const ss = sess.filter(x => x.courseId === c.id && x.date.startsWith(ym)); const p = ss.reduce((t, x) => t + Object.values(x.att).filter(v => v === 'a').length, 0); return { n: ss.length, avg: ss.length ? p / ss.length : 0 }; }),
        joins: joins.filter(m => m.joined.startsWith(ym)).length, cancels: cancels.filter(m => m.cancelledOn.startsWith(ym)).length });
    }
  }
  return { cs, start: activeAt(s), end: activeAt(e), trials, joins, cancels, leaves, moves, perCourse, rows, months };
}

let lastReport = null;
function viewRep() {
  const r = lastReport = computeReport(ui.repFrom, ui.repTo, ui.repCourse);
  const P = [['month', 'Dieser Monat'], ['lastmonth', 'Letzter Monat'], ['year', 'Dieses Jahr'], ['lastyear', 'Letztes Jahr']];
  let h = `<h2>Auswertung ${fmt(ui.repFrom)} – ${fmt(ui.repTo)}${ui.repCourse ? ' · ' + esc(course(ui.repCourse).name) : ''}</h2>
  <div class="bar">${P.map(([k, l]) => `<button class="chip ${ui.repPreset === k ? 'on' : ''}" data-act="preset" data-p="${k}">${l}</button>`).join('')}
    <input type="date" id="repFrom" value="${ui.repFrom}"> – <input type="date" id="repTo" value="${ui.repTo}">
    <select id="repCourse"><option value="">Alle Kurse</option>${db.courses.map(c => `<option value="${c.id}" ${ui.repCourse === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <button class="btn" data-act="print">Drucken / PDF</button></div>
  <div class="tiles">
    <div class="tile"><b>${r.start}</b><span>Teilnehmer am ${fmt(ui.repFrom)}</span></div>
    <div class="tile"><b>${r.end}</b><span>Teilnehmer am ${fmt(ui.repTo)}</span></div>
    <div class="tile"><b>${r.joins.length}</b><span>Neuzugänge</span></div>
    <div class="tile"><b>${r.cancels.length}</b><span>Kündigungen eingegangen</span></div>
    <div class="tile"><b>${r.leaves.length}</b><span>Austritte</span></div>
    <div class="tile"><b>${r.moves.length}</b><span>Kurswechsel</span></div>
    <div class="tile"><b>${r.trials.length}</b><span>Probetrainings, davon ${r.trials.filter(m => !m.guest).length} angemeldet</span></div>
  </div>
  <h3>Kurse <button class="btn sm noprint" data-act="csv" data-t="courses">CSV</button></h3>
  <div class="tw"><table><thead><tr><th>Kurs</th><th class="n">Teiln. Beginn</th><th class="n">Teiln. Ende</th><th class="n">Zugänge</th><th class="n">Abgänge</th><th class="n">Termine</th><th class="n">Ø anwesend</th><th class="n">Quote</th></tr></thead><tbody>
  ${r.perCourse.map(p => `<tr><td>${esc(p.c.name)}</td><td class="n">${p.start}</td><td class="n">${p.end}</td><td class="n">${p.enrIn}</td><td class="n">${p.enrOut}</td><td class="n">${p.n}</td><td class="n">${p.n ? num1(p.avg) : '–'}</td><td class="n">${pct(p.present, p.expected)}</td></tr>`).join('')}
  </tbody></table></div>`;
  if (r.months.length) h += `<h3>Monatsverlauf (Ø Anwesende je Termin) <button class="btn sm noprint" data-act="csv" data-t="months">CSV</button></h3>
  <div class="tw"><table><thead><tr><th>Monat</th>${r.cs.map(c => `<th class="n">${esc(c.name)}</th>`).join('')}<th class="n">Zugänge</th><th class="n">Kündigungen</th></tr></thead><tbody>
  ${r.months.map(m => `<tr><td>${m.label}</td>${m.cells.map(x => `<td class="n">${x.n ? num1(x.avg) + ` <span class="muted">(${x.n})</span>` : '–'}</td>`).join('')}<td class="n">${m.joins}</td><td class="n">${m.cancels}</td></tr>`).join('')}
  </tbody></table></div>`;
  h += `<h3>Neuzugänge (${r.joins.length})</h3>${r.joins.length ? `<div class="tw"><table><thead><tr><th>Name</th><th>Eintritt</th><th>Kurs</th></tr></thead><tbody>${r.joins.map(m => `<tr><td>${esc(fullName(m))}</td><td>${fmt(m.joined)}</td><td>${db.enrollments.filter(e => e.memberId === m.id && e.reason === 'neu').map(e => esc(courseLabel(course(e.courseId)))).join(', ')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Keine.</p>'}
  <h3>Kündigungen (${r.cancels.length}) <button class="btn sm noprint" data-act="csv" data-t="cancels">CSV</button></h3>${r.cancels.length ? `<div class="tw"><table><thead><tr><th>Name</th><th>Eingegangen</th><th>Austritt zum</th><th>Grund</th></tr></thead><tbody>${r.cancels.map(m => `<tr><td>${esc(fullName(m))}</td><td>${fmt(m.cancelledOn)}</td><td>${fmt(m.left)}</td><td>${esc(m.cancelReason || '')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Keine.</p>'}
  <h3>Kurswechsel (${r.moves.length})</h3>${r.moves.length ? `<div class="tw"><table><thead><tr><th>Name</th><th>Ab</th><th>Von</th><th>Nach</th></tr></thead><tbody>${r.moves.map(x => `<tr><td>${esc(fullName(x.m))}</td><td>${fmt(x.date)}</td><td>${esc(x.from ? x.from.name : '–')}</td><td>${esc(courseLabel(x.to))}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Keine.</p>'}
  <h3>Teilnahme je Person <button class="btn sm noprint" data-act="csv" data-t="people">CSV</button></h3>
  ${r.rows.length ? `<div class="tw"><table><thead><tr><th>Name</th><th>Kurs</th><th class="n">Termine</th><th class="n">anwesend</th><th class="n">entschuldigt</th><th class="n">gefehlt</th><th class="n">Quote</th></tr></thead><tbody>
  ${r.rows.map(x => `<tr class="${x.a / x.exp < .5 && x.exp >= 3 ? 'low' : ''}"><td>${esc(fullName(x.m))}</td><td>${esc(x.c.name)}</td><td class="n">${x.exp}</td><td class="n">${x.a}</td><td class="n">${x.ex}</td><td class="n">${x.f}</td><td class="n">${pct(x.a, x.exp)}</td></tr>`).join('')}
  </tbody></table></div><p class="muted">Rot hinterlegt: unter 50 % Anwesenheit (ab 3 Terminen).</p>` : '<p class="muted">Im Zeitraum wurden keine Termine erfasst.</p>'}`;
  return h;
}

// ---------- CSV / Dateien ----------
function csvCell(v) { v = String(v ?? ''); return /[";\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
function toCsv(rows) { return '\ufeff' + rows.map(r => r.map(csvCell).join(';')).join('\r\n'); }
function download(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function reportCsv(t) {
  const r = lastReport, tag = `${ui.repFrom}_${ui.repTo}`;
  const n1 = x => String(Math.round(x * 10) / 10).replace('.', ',');
  if (t === 'courses') download(`kurse_${tag}.csv`, toCsv([['Kurs', 'Teilnehmer Beginn', 'Teilnehmer Ende', 'Zugänge', 'Abgänge', 'Termine', 'Ø anwesend', 'Quote %'], ...r.perCourse.map(p => [p.c.name, p.start, p.end, p.enrIn, p.enrOut, p.n, n1(p.avg), p.expected ? Math.round(100 * p.present / p.expected) : ''])]), 'text/csv');
  if (t === 'people') download(`teilnahme_${tag}.csv`, toCsv([['Nachname', 'Vorname', 'Kurs', 'Termine', 'anwesend', 'entschuldigt', 'gefehlt', 'Quote %'], ...r.rows.map(x => [x.m.lastName, x.m.firstName, x.c.name, x.exp, x.a, x.ex, x.f, Math.round(100 * x.a / x.exp)])]), 'text/csv');
  if (t === 'cancels') download(`kuendigungen_${tag}.csv`, toCsv([['Nachname', 'Vorname', 'Eingegangen', 'Austritt zum', 'Grund'], ...r.cancels.map(m => [m.lastName, m.firstName, fmt(m.cancelledOn), fmt(m.left), m.cancelReason || ''])]), 'text/csv');
  if (t === 'months') download(`monate_${tag}.csv`, toCsv([['Monat', ...r.cs.map(c => c.name + ' Ø'), ...r.cs.map(c => c.name + ' Termine'), 'Zugänge', 'Kündigungen'], ...r.months.map(m => [m.label, ...m.cells.map(x => x.n ? n1(x.avg) : ''), ...m.cells.map(x => x.n), m.joins, m.cancels])]), 'text/csv');
}

function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const firstLine = text.split(/\r?\n/)[0];
  const delim = [';', ',', '\t'].sort((a, b) => firstLine.split(b).length - firstLine.split(a).length)[0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}
function parseDate(v) {
  v = String(v || '').trim(); if (!v) return '';
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  m = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (m) { let y = +m[3]; if (y < 100) y += y > 50 ? 1900 : 2000; return `${y}-${pad(m[2])}-${pad(m[1])}`; }
  if (/^\d{5}$/.test(v)) { const d = new Date(Date.UTC(1899, 11, 30) + (+v) * 864e5); return d.toISOString().slice(0, 10); }
  return '';
}
const normHead = h => String(h).trim().toLowerCase().replace(/[^a-zäöüß]/g, '');
const H = {
  first: ['vorname', 'rufname'], last: ['nachname', 'name', 'familienname', 'zuname'], course: ['kurs', 'gruppe', 'kurse'],
  joined: ['eintritt', 'eintrittsdatum', 'seit', 'beginn', 'mitgliedseit'], left: ['austritt', 'austrittsdatum', 'kündigungzum', 'kuendigungzum'],
  phone: ['telefon', 'tel', 'handy', 'mobil', 'telefonnummer', 'handynummer', 'mobilnummer'], email: ['email', 'mail', 'emailadresse'],
  birth: ['geburtsdatum', 'gebdatum', 'geboren', 'geburtstag', 'gebdat'], note: ['notiz', 'notizen', 'bemerkung', 'bemerkungen', 'hinweis']
};
// Liest eine Excel-CSV: Kopfzeile darf weiter unten stehen, darüber ggf. der Kursname.
function sheetFromRows(rows, label, fallbackTitle) {
  const hi = rows.slice(0, 15).findIndex(r => r.some(c => H.last.includes(normHead(c))));
  if (hi < 0) return { label, error: 'keine Spalte „Name“ oder „Nachname“ gefunden', people: [] };
  const head = rows[hi].map(normHead);
  const ci = {}; for (const [k, names] of Object.entries(H)) ci[k] = head.findIndex(h => names.includes(h));
  const title = rows.slice(0, hi).map(r => r.find(c => c.trim())).filter(Boolean).join(' ').trim() || fallbackTitle;
  const get = (r, i) => i >= 0 ? (r[i] || '').trim() : '';
  const width = Math.max(head.length, ...rows.slice(hi + 1).map(r => r.length));
  const loose = Array.from({ length: width }, (_, i) => i).filter(i => !head[i]); // Spalten ohne Überschrift, z. B. Randnotizen
  const people = [], skipped = [];
  for (const r of rows.slice(hi + 1)) {
    let first = get(r, ci.first), last = get(r, ci.last);
    if (ci.first < 0 && last.includes(',')) [last, first] = last.split(',').map(x => x.trim());
    if (!last) { if (r.some(c => c.trim())) skipped.push(r.filter(c => c.trim()).join(' ')); continue; }
    let phone = get(r, ci.phone);
    if (/^[1-9]\d{8,12}$/.test(phone)) phone = '0' + phone; // Excel hat die führende 0 als Zahl verschluckt
    people.push({ first, last, course: get(r, ci.course), joined: parseDate(get(r, ci.joined)), left: parseDate(get(r, ci.left)),
      phone, email: get(r, ci.email), birthDate: parseDate(get(r, ci.birth)), note: [get(r, ci.note), ...loose.map(i => get(r, i))].filter(Boolean).join(' · ') });
  }
  return { label, title, people, skipped, hasCourse: ci.course >= 0 };
}
// ---------- Excel (.xlsx) direkt lesen, ohne Bibliothek ----------
// Eine .xlsx-Datei ist ein ZIP-Archiv mit XML-Dateien; entpackt wird mit der eingebauten DecompressionStream.
async function openZip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), td = new TextDecoder();
  let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('keine gültige .xlsx-Datei');
  const files = {};
  for (let i = 0, p = dv.getUint32(e + 16, true), n = dv.getUint16(e + 10, true); i < n; i++) {
    const nl = dv.getUint16(p + 28, true);
    files[td.decode(u8.subarray(p + 46, p + 46 + nl))] = { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) };
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return async name => {
    const f = files[name.replace(/^\//, '')]; if (!f) return null;
    const start = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
    const data = u8.subarray(start, start + f.size);
    if (f.method === 0) return td.decode(data);
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
}
async function readXlsx(file) {
  const get = await openZip(await file.arrayBuffer());
  const xml = async n => { const t = await get(n); return t ? new DOMParser().parseFromString(t, 'application/xml') : null; };
  const tags = (node, name) => [...node.getElementsByTagName(name)];
  const wb = await xml('xl/workbook.xml');
  if (!wb) throw new Error('keine gültige .xlsx-Datei');
  const rels = {}; tags(await xml('xl/_rels/workbook.xml.rels'), 'Relationship').forEach(r => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
  const sst = await xml('xl/sharedStrings.xml');
  const strings = sst ? tags(sst, 'si').map(si => tags(si, 't').filter(t => t.parentNode.nodeName !== 'rPh').map(t => t.textContent).join('')) : [];
  const colIdx = ref => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const out = [];
  for (const sh of tags(wb, 'sheet')) {
    if (sh.getAttribute('state') === 'hidden' || sh.getAttribute('state') === 'veryHidden') continue;
    const target = rels[sh.getAttribute('r:id')] || '';
    const doc = await xml(target.startsWith('/') ? target : 'xl/' + target);
    if (!doc) continue;
    const rows = [];
    for (const row of tags(doc, 'row')) {
      const r = [];
      for (const c of tags(row, 'c')) {
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        const val = t === 's' ? strings[+(v && v.textContent)] : t === 'inlineStr' ? tags(c, 't').map(x => x.textContent).join('') : v ? v.textContent : '';
        r[colIdx(c.getAttribute('r'))] = val ?? '';
      }
      rows[+row.getAttribute('r') - 1] = Array.from(r, x => x ?? '');
    }
    out.push({ name: sh.getAttribute('name'), rows: Array.from(rows, x => x || []) });
  }
  return out;
}
// Ein Dialog für alle gefundenen Kurse: Haken setzen, Kursnamen prüfen.
function askSheets(list) {
  return new Promise(res => {
    const d = $('#ask');
    d.style.width = 'min(760px,94vw)';
    d.innerHTML = `<form method="dialog"><h2>${list.length} Tabellenblätter gefunden</h2>
      <p class="muted" style="margin:0">Haken = übernehmen. Den Kursnamen kannst du hier anpassen; gleicher Name = gleicher Kurs.</p>
      <div style="display:flex;flex-direction:column;gap:8px;max-height:55vh;overflow:auto">
      ${list.map((x, i) => `<div class="card" style="margin:0;padding:10px 12px;display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center">
        <input type="checkbox" id="use${i}" ${x.error || !x.people.length ? 'disabled' : 'checked'} style="min-height:auto;width:22px;height:22px">
        <span><b>${esc(x.label)}</b> · ${x.error ? `<span style="color:var(--bad)">${esc(x.error)}</span>` : `${x.people.length} Personen`}</span>
        ${x.error || !x.people.length || x.hasCourse ? (x.hasCourse ? '<span></span><span class="muted">Kurs aus der Spalte „Kurs“</span>' : '') : `<span></span><input id="name${i}" list="askCourses" value="${esc(x.title)}" aria-label="Kursname">`}
      </div>`).join('')}</div>
      <datalist id="askCourses">${db.courses.map(c => `<option value="${esc(c.name)}">`).join('')}</datalist>
      <div class="acts"><button class="btn pri" value="yes" style="order:2">Importieren</button><button class="btn" value="no">Abbrechen</button></div></form>`;
    d.onclose = () => {
      const r = d.returnValue === 'yes' ? list.map((x, i) => ({ ...x, use: $('#use' + i).checked, course: $('#name' + i) ? $('#name' + i).value.trim() : null })) : null;
      d.style.width = ''; res(r);
    };
    d.returnValue = ''; d.showModal();
  });
}
// Wochentag, Uhrzeit und Mindestalter aus einem Kurstitel wie „Mini KiSS 1 ab 2j Mittwoch 16:00“
function courseFromTitle(name) {
  const t = name.toLowerCase();
  const day = DAYS.findIndex(d => t.includes(d.toLowerCase()));
  const time = (name.match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/) || []);
  const range = t.match(/(\d{1,2})\s*[-–]\s*(\d{1,2})\s*j/), ab = t.match(/ab\s*(\d{1,2})\s*j/);
  return { id: uid(), name, day: day >= 0 ? day : '', time: time[0] ? `${pad(time[1])}:${time[2]}` : '', trainer: '',
    ageMin: range ? +range[1] : ab ? +ab[1] : '', ageMax: range ? +range[2] : '', archived: false };
}
async function importFiles(files) {
  const sheets = [];
  for (const f of files) {
    try {
      if (/\.xlsx$/i.test(f.name)) for (const sh of await readXlsx(f)) sheets.push(sheetFromRows(sh.rows, sh.name, sh.name));
      else if (/\.xls$/i.test(f.name)) sheets.push({ label: f.name, error: 'altes Excel-Format: in Excel als .xlsx speichern', people: [] });
      else sheets.push(sheetFromRows(parseCsv(await f.text()), f.name, f.name.replace(/\.[^.]+$/, '')));
    } catch (e) { sheets.push({ label: f.name, error: 'konnte nicht gelesen werden (' + e.message + ')', people: [] }); }
  }
  const pick = await askSheets(sheets.filter(x => x.error || x.people.length || x.title));
  if (!pick) return;
  const chosen = pick.filter(x => x.use && !x.error && x.people.length);
  if (!chosen.length) return;
  if (chosen.some(x => !x.hasCourse && !x.course)) { say('Bitte für jeden ausgewählten Kurs einen Namen angeben.'); return; }
  if (db.sample) {
    if (!(await ask('Gerade sind Beispieldaten geladen. Diese werden vor dem Import entfernt.', { ok: 'Entfernen und importieren' }))) return;
    db = empty();
  }
  const lines = []; let nNew = 0, nEnr = 0, nCrs = 0;
  for (const sh of chosen) {
    let a = 0, e = 0;
    for (const p of sh.people) {
      let m = db.members.find(x => x.lastName.toLowerCase() === p.last.toLowerCase() && (x.firstName || '').toLowerCase() === p.first.toLowerCase());
      if (!m) {
        m = { id: uid(), firstName: p.first, lastName: p.last, phone: p.phone, email: p.email, birthDate: p.birthDate, joined: p.joined, note: p.note, left: p.left || null, cancelledOn: null, cancelReason: '' };
        db.members.push(m); nNew++; a++;
      } else {
        for (const [k, v] of [['phone', p.phone], ['email', p.email], ['birthDate', p.birthDate], ['note', p.note]]) if (v && !m[k]) m[k] = v;
      }
      for (const cname of (sh.hasCourse ? p.course.split(/[,/+]/) : [sh.course]).map(x => x.trim()).filter(Boolean)) {
        let c = db.courses.find(x => x.name.toLowerCase() === cname.toLowerCase());
        if (!c) { c = courseFromTitle(cname); db.courses.push(c); nCrs++; }
        if (!db.enrollments.some(x => x.memberId === m.id && x.courseId === c.id && !x.to)) {
          db.enrollments.push({ id: uid(), memberId: m.id, courseId: c.id, from: m.joined || p.joined || '2000-01-01', to: m.left || null, reason: 'neu' }); nEnr++; e++;
        }
      }
    }
    lines.push(`✓ ${sh.course || sh.label}: ${sh.people.length} Personen (${a} neu)`);
  }
  save(); render();
  say(`Import fertig\n\n${lines.join('\n')}\n\nGesamt: ${nNew} neue Personen, ${nEnr} Kurszuordnungen, ${nCrs} neue Kurse.${nCrs ? '\n\nBitte unter „Kurse“ Uhrzeit und „Alter bis“ ergänzen.' : ''}`);
}

// ---------- Daten ----------
function syncCard() {
  if (sync.on) return `<div class="card"><h3 style="margin-top:0">Abgleich mit dem Rechner</h3>
    <p>Verbunden mit <b>${esc(sync.url)}</b>. Abgeglichen wird automatisch, sobald der Rechner erreichbar ist. Ohne Verbindung wird alles auf diesem Gerät zwischengespeichert.</p>
    <p class="muted">Letzter Abgleich: <b>${sync.last ? new Date(sync.last).toLocaleString('de-DE') : 'noch nie'}</b> · Wartende Änderungen: <b>${pending()}</b>${sync.err ? ` · <span style="color:var(--bad)">${esc(sync.err)}</span>` : ''}</p>
    <div class="bar"><button class="btn pri" data-act="syncNow">Jetzt abgleichen</button><button class="btn" data-act="syncOff">Verbindung trennen</button></div></div>`;
  return `<div class="card"><h3 style="margin-top:0">Abgleich mit dem Rechner</h3>
    <p>Läuft auf dem Rechner der Kursliste-Server, liegen die Daten dort und alle Geräte gleichen sich damit ab. Adresse und Zugangscode zeigt das Server-Fenster beim Start an.</p>
    <div class="row"><label class="f">Adresse des Rechners<input id="syncUrl" placeholder="http://192.168.178.20:8765" value="${esc(serverHere ? location.origin : (sync.url || ''))}" autocapitalize="off" autocorrect="off" spellcheck="false" inputmode="url"></label>
    <label class="f">Zugangscode<input id="syncToken" placeholder="ABCD-EFGH-JKLM" autocapitalize="characters" autocorrect="off" spellcheck="false"></label></div>
    <div class="bar" style="margin-top:10px"><button class="btn pri" data-act="syncConnect">Verbinden</button></div></div>`;
}
function viewDat() {
  const kb = Math.round(JSON.stringify(db).length / 1024);
  return `<h2>Daten</h2>${syncCard()}
  <div class="card"><h3 style="margin-top:0">Sicherung</h3>
    <p>Alle Daten liegen ausschließlich auf diesem Gerät im Browser. Werden die Browserdaten gelöscht oder geht das Tablet verloren, sind sie weg – deshalb regelmäßig sichern (z. B. in Google Drive oder per Mail an dich).</p>
    <p class="muted">Letzte Sicherung: <b>${db.lastBackup ? new Date(db.lastBackup).toLocaleString('de-DE') : 'noch nie'}</b> · ${db.members.length} Mitglieder · ${db.courses.length} Kurse · ${db.sessions.length} Termine · ${kb} KB</p>
    <div class="bar"><button class="btn pri" data-act="backup">Sicherung herunterladen</button>
    ${navigator.canShare ? '<button class="btn" data-act="share">Sicherung teilen (Drive, Mail…)</button>' : ''}
    <label class="btn">Sicherung wiederherstellen<input type="file" accept=".json,application/json" id="restoreFile" hidden></label></div></div>
  <div class="card"><h3 style="margin-top:0">Aus Excel übernehmen</h3>
    <p>Einfach die <b>Excel-Datei (.xlsx)</b> auswählen. Jedes Tabellenblatt wird als ein Kurs erkannt. CSV-Dateien gehen auch.</p>
    <p class="muted">Erkannt werden <b>Name/Nachname</b> (Pflicht), Vorname, E-Mail, Telefon, Geburtsdatum, Eintritt, Austritt, Notizen und optional Kurs. Die Kopfzeile darf weiter unten stehen; der Text darüber (z. B. „Mini KiSS 1 ab 2j Mittwoch“) wird als Kursname vorgeschlagen, Wochentag und Mindestalter werden daraus übernommen. Spalten wie Alter oder Datumsspalten werden ignoriert. Vorhandene Namen werden nicht doppelt angelegt.</p>
    <div class="bar"><label class="btn pri">Excel-Datei wählen<input type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" id="csvFile" multiple hidden></label>
    <button class="btn" data-act="csvTemplate">Vorlage herunterladen</button></div></div>
  <div class="card"><h3 style="margin-top:0">Export</h3>
    <div class="bar"><button class="btn" data-act="exportMembers">Mitgliederliste als CSV</button></div></div>
  <div class="card"><h3 style="margin-top:0">Zum Ausprobieren</h3>
    <p>Lädt erfundene Beispieldaten: 6 Kurse, rund 60 Personen, Anwesenheiten seit Januar 2026, Kündigungen, Kurswechsel und Probetrainings. Ersetzt die aktuellen Daten.</p>
    <div class="bar"><button class="btn" data-act="sample">Beispieldaten laden</button></div></div>
  <div class="card"><h3 style="margin-top:0">Alles löschen</h3>
    <div class="bar"><button class="btn bad" data-act="wipe">Alle Daten auf diesem Gerät löschen</button></div></div>`;
}
function backupBlob() { return new Blob([JSON.stringify(db, null, 1)], { type: 'application/json' }); }
const backupName = () => `kursliste-sicherung-${today()}.json`;
function markBackup() { db.lastBackup = new Date().toISOString(); save(); render(); }


// ---------- Beispieldaten ----------
function sampleData() {
  let seed = 20260101;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const randDate = (s, e) => { const a = new Date(s + 'T12:00').getTime(), b = new Date(e + 'T12:00').getTime(); return iso(new Date(a + rnd() * (b - a))); };
  const nextWeekday = (d, wd) => { while (weekday(d) !== wd) d = addDays(d, 1); return d; };
  const end = addDays(today(), -1); // heute bleibt leer zum Ausprobieren
  const d0 = empty();
  db = d0;
  const C = [
    ['Seniorengymnastik', 1, '10:00', 'Helga', 60, ''], ['Kinderturnen 4–6 J.', 1, '15:30', 'Jana', 4, 6], ['Eltern-Kind-Turnen', 2, '10:00', 'Jana', 1, 3],
    ['Yoga', 3, '19:00', 'Mira', 16, ''], ['Rückenfit', 4, '18:00', 'Tobias', 18, ''], ['Zumba', 5, '18:30', 'Lea', 14, '']
  ].map(([name, day, time, trainer, ageMin, ageMax]) => ({ id: uid(), name, day, time, trainer, ageMin, ageMax, archived: false }));
  const BIRTH = [['1944-01-01', '1962-12-31'], ['2019-06-01', '2022-12-31'], ['2022-06-01', '2025-06-30'], ['1965-01-01', '2002-12-31'], ['1955-01-01', '1995-12-31'], ['1975-01-01', '2008-12-31']];
  d0.courses = C;
  const FIRST = ['Anna', 'Ben', 'Clara', 'David', 'Emma', 'Felix', 'Greta', 'Hannah', 'Ida', 'Jonas', 'Karla', 'Leon', 'Mia', 'Noah', 'Olivia', 'Paul', 'Rosa', 'Samuel', 'Tilda', 'Uwe', 'Vera', 'Wilhelm', 'Yara', 'Zoe', 'Brigitte', 'Dieter', 'Elke', 'Gerd', 'Heike', 'Karin', 'Monika', 'Petra', 'Renate', 'Sabine', 'Thomas', 'Ursula', 'Lina', 'Mats', 'Nele', 'Ole', 'Pia', 'Theo', 'Ella', 'Finn', 'Luisa', 'Milan', 'Sophie', 'Erik'];
  const LAST = ['Becker', 'Schulz', 'Hoffmann', 'Koch', 'Richter', 'Klein', 'Wolf', 'Neumann', 'Schwarz', 'Zimmermann', 'Braun', 'Krüger', 'Hartmann', 'Lange', 'Werner', 'Krause', 'Lehmann', 'Köhler', 'Maier', 'Huber', 'Kaiser', 'Fuchs', 'Peters', 'Lang', 'Scholz', 'Möller', 'Weiß', 'Jung', 'Hahn', 'Vogel', 'Friedrich', 'Keller', 'Günther', 'Frank', 'Berger', 'Winkler', 'Roth', 'Beck', 'Lorenz', 'Baumann', 'Albrecht', 'Simon', 'Ludwig', 'Böhm', 'Winter', 'Kraus', 'Martin', 'Schuster'];
  const want = [9, 10, 8, 9, 10, 8]; // Teilnehmer je Kurs
  const rel = {};
  let n = 0;
  const newMember = (joined, extra = {}) => {
    const m = { id: uid(), firstName: FIRST[n % FIRST.length], lastName: LAST[(n * 7 + Math.floor(n / FIRST.length) * 5) % LAST.length], phone: rnd() < .6 ? '0170 ' + String(1000000 + Math.floor(rnd() * 8999999)) : '', email: '', joined, note: '', left: null, cancelledOn: null, cancelReason: '', ...extra };
    n++; d0.members.push(m); rel[m.id] = .45 + rnd() * .5; return m;
  };
  const enrol = (m, c, from, reason) => d0.enrollments.push({ id: uid(), memberId: m.id, courseId: c.id, from, to: null, reason });
  C.forEach((c, i) => {
    for (let k = 0; k < want[i]; k++) {
      const joined = rnd() < .65 ? randDate('2022-01-01', '2025-12-31') : randDate('2026-01-05', addDays(end, -10));
      enrol(newMember(joined, { birthDate: randDate(...BIRTH[i]) }), c, joined, 'neu');
    }
  });
  // Zusatzkurse
  d0.members.slice(0).filter(() => rnd() < .1).forEach(m => {
    const c = pick(C.filter(c => !d0.enrollments.some(e => e.memberId === m.id && e.courseId === c.id)));
    enrol(m, c, randDate(m.joined > '2026-01-01' ? m.joined : '2026-01-01', addDays(end, -5)), 'zusatz');
  });
  const actives = () => d0.members.filter(m => !m.left && !m.guest);
  // Kurswechsel
  for (let k = 0; k < 5; k++) {
    const m = pick(actives());
    const e = d0.enrollments.find(x => x.memberId === m.id && !x.to);
    const date = randDate(e.from > '2026-02-01' ? addDays(e.from, 14) : '2026-02-01', addDays(end, -7));
    if (date <= e.from) continue;
    const c = pick(C.filter(c => c.id !== e.courseId && !d0.enrollments.some(x => x.memberId === m.id && x.courseId === c.id && !x.to)));
    e.to = addDays(date, -1); enrol(m, c, date, 'wechsel');
  }
  // Kündigungen
  const REASONS = ['Umzug', 'Zeitmangel', 'Gesundheit', 'Kosten', 'Wechsel in anderen Verein', 'Zeitmangel', 'Sonstiges'];
  for (let k = 0; k < 8; k++) {
    const m = pick(actives());
    const cancelledOn = randDate(m.joined > '2026-01-15' ? addDays(m.joined, 20) : '2026-01-15', end);
    if (cancelledOn >= end) continue;
    m.cancelledOn = cancelledOn; m.left = monthEnd(addDays(cancelledOn, 28)); m.cancelReason = pick(REASONS);
    d0.enrollments.filter(e => e.memberId === m.id && (!e.to || e.to > m.left)).forEach(e => { e.to = m.left; });
    d0.enrollments = d0.enrollments.filter(e => !(e.memberId === m.id && e.from > m.left));
  }
  // Termine mit Anwesenheit (Ferien: Ostern, Sommer, Weihnachten fallen aus)
  const off = d => (d >= '2026-03-30' && d <= '2026-04-10') || (d >= '2026-07-20' && d <= '2026-08-28') || d >= '2026-12-21' || d <= '2026-01-04';
  for (const c of C) {
    for (let d = nextWeekday('2026-01-05', c.day); d <= end; d = addDays(d, 7)) {
      if (off(d) || rnd() < .04) continue;
      const att = {};
      for (const m of roster(c.id, d)) { const r = rnd(); if (r < rel[m.id]) att[m.id] = 'a'; else if (r < rel[m.id] + .07) att[m.id] = 'e'; }
      d0.sessions.push({ id: c.id + '_' + d, courseId: c.id, date: d, att });
    }
  }
  // Probetrainings: einige melden sich danach an
  for (let k = 0; k < 7; k++) {
    const s = pick(d0.sessions.filter(x => x.date >= '2026-02-01'));
    const m = newMember('', { guest: true, trialOn: s.date });
    s.att[m.id] = 'a';
    if (k % 2 === 0) {
      const from = addDays(s.date, 7);
      if (from <= end) { m.guest = false; m.joined = from; enrol(m, course(s.courseId), from, 'neu');
        d0.sessions.filter(x => x.courseId === s.courseId && x.date >= from).forEach(x => { const r = rnd(); if (r < rel[m.id]) x.att[m.id] = 'a'; }); }
    }
  }
  return d0;
}
async function loadSample() {
  if (sync.on) { say('Beispieldaten gehen nur ohne Verbindung zum Rechner. Sonst würden sie auf den Rechner übertragen.'); return; }
  if (db.members.length && !(await ask('Beispieldaten laden? Die aktuellen Daten auf diesem Gerät werden ERSETZT.', { ok: 'Ersetzen', danger: true }))) return;
  const old = db;
  try { db = sampleData(); } catch (e) { db = old; say('Fehler beim Erzeugen: ' + e.message); return; }
  db.sample = true;
  save(); ui.tab = 'att'; ui.attDate = today(); ui.attCourse = null; render();
  toast(`Beispieldaten geladen: ${db.members.length} Personen, ${db.sessions.length} Termine`);
}

// ---------- Ereignisse ----------
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const id = b.dataset.id;
  switch (b.dataset.act) {
    case 'go': ui.tab = b.dataset.tab; render(); break;
    case 'syncNow': doSync(); break;
    case 'syncConnect': connect($('#syncUrl').value, $('#syncToken').value); break;
    case 'syncOff': if (await ask('Verbindung zum Rechner trennen? Die Daten bleiben auf diesem Gerät, werden aber nicht mehr abgeglichen.' + (pending() ? `\n\nAchtung: ${pending()} Änderungen wurden noch nicht übertragen.` : ''), { ok: 'Trennen', danger: true })) { sync = syncEmpty(); saveSync(); render(); syncStatus(); } break;
    case 'sample': loadSample(); break;
    case 'pickCourse': ui.attCourse = id; render(); break;
    case 'dateStep': stepDate(+b.dataset.n); render(); break;
    case 'dateToday': ui.attDate = today(); render(); break;
    case 'tick': tick(id); break;
    case 'allPresent': { const s = getSession(true); roster(ui.attCourse, ui.attDate).forEach(m => { if (!s.att[m.id]) s.att[m.id] = 'a'; }); save(); render(); break; }
    case 'delSession': if (await ask('Erfassung für diesen Termin löschen (z. B. weil er ausgefallen ist)?', { ok: 'Termin löschen', danger: true })) { db.sessions = db.sessions.filter(s => s !== findSession(ui.attCourse, ui.attDate)); save(); render(); } break;
    case 'addGuest': guestDialog(); break;
    case 'memNew': memDialog(); break;
    case 'memEdit': memDialog(id); break;
    case 'memMove': moveDialog(id); break;
    case 'memCancel': cancelDialog(id); break;
    case 'crsNew': crsDialog(); break;
    case 'crsEdit': crsDialog(id); break;
    case 'preset': setPreset(b.dataset.p); render(); break;
    case 'print': window.print(); break;
    case 'csv': reportCsv(b.dataset.t); break;
    case 'backup': download(backupName(), backupBlob()); markBackup(); toast('Sicherung gespeichert (Ordner „Downloads“)'); break;
    case 'share': {
      const file = new File([backupBlob()], backupName(), { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Kursliste Sicherung' }); markBackup(); } catch (err) { /* abgebrochen */ } }
      else say('Teilen wird hier nicht unterstützt. Bitte „Sicherung herunterladen“ verwenden.');
      break;
    }
    case 'csvTemplate': download('kursliste-vorlage.csv', toCsv([['Kinderturnen ab 2j Mittwoch'], ['Vorname', 'Name', 'E-Mail', 'Telefon', 'Geb. Datum', 'Notizen'], ['Anna', 'Muster', 'eltern@example.org', '0171 1234567', '01.03.2023', '']]), 'text/csv'); break;
    case 'exportMembers': download(`mitglieder_${today()}.csv`, toCsv([['Nachname', 'Vorname', 'Geburtsdatum', 'Alter', 'Kurse', 'Eintritt', 'Kündigung eingegangen', 'Austritt', 'Grund', 'Telefon', 'E-Mail', 'Notiz'],
      ...[...db.members].sort(byName).map(m => [m.lastName, m.firstName, fmt(m.birthDate), age(m.birthDate) ?? '', currentEnrollments(m).map(x => courseLabel(course(x.courseId))).join(', '), fmt(m.joined), fmt(m.cancelledOn), fmt(m.left), m.cancelReason || '', m.phone, m.email, m.note])]), 'text/csv'); break;
    case 'startReal': if (await ask('Alle Beispieldaten löschen und mit einer leeren Liste beginnen?', { ok: 'Beispieldaten löschen', danger: true })) { db = empty(); save(); ui.tab = 'dat'; render(); toast('Leer – jetzt Kurse anlegen oder Excel-Liste importieren'); } break;
    case 'wipe': if (sync.on) {
        if (await ask('Dieses Gerät vom Rechner trennen und alle Daten auf diesem Gerät löschen?\n\nAuf dem Rechner bleibt alles erhalten.', { ok: 'Trennen und löschen', danger: true })) { sync = syncEmpty(); saveSync(); db = empty(); shadow = buildShadow(); save({ noStamp: true, noSync: true }); render(); syncStatus(); toast('Gerät zurückgesetzt'); }
        break;
      }
      if (await ask('Wirklich ALLE Daten auf diesem Gerät löschen?', { ok: 'Weiter', danger: true }) && await ask('Letzte Rückfrage: Alle Mitglieder, Kurse und Anwesenheiten werden gelöscht. Das kann nicht rückgängig gemacht werden.', { ok: 'Alles löschen', danger: true })) { db = empty(); save(); render(); toast('Alles gelöscht'); } break;
  }
});
function guestDialog() {
  const s = findSession(ui.attCourse, ui.attDate);
  const onList = new Set([...roster(ui.attCourse, ui.attDate).map(m => m.id), ...Object.keys(s ? s.att : {})]);
  const others = db.members.filter(m => !onList.has(m.id) && memberActive(m, ui.attDate)).sort(byName);
  openDialog(`<h2>Gast / Probetraining</h2>
    ${others.length ? `<label class="f">Vorhandenes Mitglied (z. B. aus anderem Kurs)<select name="mid"><option value="">– neue Person –</option>${others.map(m => `<option value="${m.id}">${esc(fullName(m))}</option>`).join('')}</select></label>` : ''}
    <div class="row"><label class="f">Vorname (neu)<input name="firstName"></label><label class="f">Nachname (neu)<input name="lastName"></label></div>
    <p class="muted" style="margin:0">Neue Personen erscheinen unter „Mitglieder“ als Probetraining und zählen nicht als Neuzugang. Meldet sich die Person an: dort „Kurswechsel → In Kurs eintragen“.</p>
    <div class="acts"><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Als anwesend eintragen</button></div>`,
  d => {
    let mid = d.mid;
    if (!mid) {
      if (!d.lastName.trim()) { say('Bitte Nachname angeben oder Mitglied wählen.'); return false; }
      mid = uid(); db.members.push({ id: mid, firstName: d.firstName.trim(), lastName: d.lastName.trim(), phone: '', email: '', joined: '', guest: true, trialOn: ui.attDate, note: '', left: null, cancelledOn: null, cancelReason: '' });
    }
    getSession(true).att[mid] = 'a';
  });
}
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'attDate' && t.value) { ui.attDate = t.value; render(); }
  if (t.id === 'memShow') { ui.memShow = t.value; render(); }
  if (t.id === 'memCourse') { ui.memCourse = t.value; render(); }
  if (t.id === 'repFrom' || t.id === 'repTo') { if (t.value) { ui[t.id] = t.value; ui.repPreset = ''; render(); } }
  if (t.id === 'repCourse') { ui.repCourse = t.value; render(); }
  if (t.id === 'csvFile' && t.files.length) { importFiles([...t.files]); t.value = ''; }
  if (t.id === 'restoreFile' && t.files[0]) {
    t.files[0].text().then(async txt => {
      let d; try { d = JSON.parse(txt); } catch (err) { say('Keine gültige Sicherungsdatei.'); return; }
      if (!d || !Array.isArray(d.members) || !Array.isArray(d.sessions)) { say('Keine gültige Sicherungsdatei.'); return; }
      if (!(await ask(`Sicherung mit ${d.members.length} Mitgliedern und ${d.sessions.length} Terminen laden?\nDie aktuellen Daten auf diesem Gerät werden ERSETZT.${sync.on ? '\n\nAchtung: Das wird auch auf den Rechner und alle verbundenen Geräte übertragen.' : ''}`, { ok: 'Wiederherstellen', danger: true }))) return;
      const keepSample = d.sample && !sync.on; db = Object.assign(empty(), d); db.sample = keepSample; save(); render(); toast('Sicherung wiederhergestellt');
    });
    t.value = '';
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'memQ') {
    ui.memQ = e.target.value; const pos = e.target.selectionStart; render();
    const i = $('#memQ'); i.focus(); i.setSelectionRange(pos, pos);
  }
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
// Beim allerersten Start Beispieldaten zeigen, damit man sofort ausprobieren kann.
try {
  if (!db.members.length && !db.courses.length && !localStorage.getItem(KEY + '.init')) {
    db = sampleData(); db.sample = true; save();
  }
  localStorage.setItem(KEY + '.init', '1');
} catch (e) { if (!db.members.length) { db = sampleData(); db.sample = true; } }
ui.attDate = today(); ui.attCourse = null;
render(); syncStatus();
(async () => {
  const m = location.hash.match(/^#sync=([A-Za-z0-9-]+)/);
  if (m) history.replaceState(null, '', location.pathname);
  if (location.protocol.startsWith('http')) {
    try { const r = await fetch('api/ping', { cache: 'no-store' }); serverHere = r.ok && (await r.json()).app === 'kursliste'; } catch (e) { serverHere = false; }
  }
  if (m && serverHere && !sync.on) await connect(location.origin, m[1]);
  else if (ui.tab === 'dat') render();
  doSync();
})();
setInterval(doSync, 60000);
addEventListener('online', () => doSync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') doSync(); });
