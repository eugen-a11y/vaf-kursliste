'use strict';
/* Kursliste – Anwesenheit, Mitglieder, Kurswechsel, Kündigungen, Auswertung.
   Alle Daten liegen nur im Browser des Geräts (localStorage). Sicherung über "Daten". */

const KEY = 'kursliste.v1';
const APP_VERSION = 'kursliste-v39'; // gleiche Nummer wie CACHE in sw.js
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
const empty = () => ({ version: 1, courses: [], members: [], enrollments: [], sessions: [], waitlist: [], exams: [], examentries: [], docs: [], settings: [], lastBackup: null });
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
// Nur Kleinbuchstaben: Der Server speichert nur Datenarten, deren Name aus a–z besteht (sonst wird still verworfen).
const COLS = ['courses', 'members', 'enrollments', 'sessions', 'waitlist', 'exams', 'examentries', 'docs', 'settings'];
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
  // Chrome: Eine HTTPS-Seite darf http-Adressen im lokalen Netz nur mit diesem Hinweis ansprechen.
  // „localhost“ (dieser Rechner) ist davon ausgenommen und bekommt keinen Hinweis, sonst blockiert Chrome.
  if (location.protocol === 'https:' && url.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(url)) opt.targetAddressSpace = 'local';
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
    const known = (out.version || 1) >= 2 ? COLS : COLS.filter(c => !['waitlist', 'exams', 'examentries', 'docs', 'settings'].includes(c)); // alter Server speichert nur die Grunddaten
    for (const c of known) {
      for (const id of Object.keys(sync.dirty[c] || {})) { const r = db[c].find(x => x.id === id); if (!r || sent[c + id] === r._u) delete sync.dirty[c][id]; }
      for (const [id, u] of Object.entries(sync.del[c] || {})) if (sent['-' + c + id] === u) delete sync.del[c][id];
    }
    const changed = applyIncoming(out.changes);
    sync.seq = out.seq; sync.last = Date.now();
    sync.err = known.length < COLS.length && pending() ? 'Server auf dem Rechner aktualisieren' : '';
    if (changed && !document.querySelector('dialog[open]') && !(document.activeElement && document.activeElement.closest('#view') && document.activeElement.matches('input,select,textarea'))) render();
  } catch (e) {
    sync.err = netErr(e) ? 'Rechner nicht erreichbar' : e.message;
  }
  syncing = false; saveSync(); syncStatus();
  if (!sync.err && pending()) scheduleSync(500);
  if (!syncing && !document.querySelector('dialog[open]')) remindIfDue();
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
// Neue Adresse für denselben Server (z. B. Rechnername statt IP); wird vor dem Übernehmen geprüft
function addrDialog() {
  openDialog(`<h2>Adresse des Rechners ändern</h2>
    <label class="f">Neue Adresse<input name="url" value="${esc(sync.url)}" autocapitalize="off" autocorrect="off" spellcheck="false" inputmode="url" required></label>
    <p class="muted" style="margin:0">Zum Beispiel <b>http://MEINPC:8765</b> (Rechnername) oder <b>http://192.168.178.20:8765</b>. Die Daten bleiben unverändert.</p>
    <div class="acts"><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Prüfen und übernehmen</button></div>`,
  async d => {
    let url = d.url.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//.test(url)) url = 'http://' + url;
    if (!/:\d+$/.test(url) && url.startsWith('http://') && !url.includes('.ts.net')) url += ':8765';
    try { await api('/api/sync', { since: sync.seq, changes: {} }, { url, token: sync.token }); }
    catch (e) { say(netErr(e) ? `Unter ${url} ist der Rechner nicht erreichbar. Die alte Adresse bleibt.` : e.message); return false; }
    sync.url = url; sync.err = ''; saveSync(); syncStatus(); toast('Neue Adresse funktioniert'); doSync();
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
// Kurzes letztes Wort (z. B. „J.“, „Mo“) nicht allein in die nächste Zeile rutschen lassen
const nbTail = t => { const e = esc(t); const m = e.match(/^(.*?)(\S+ \S{1,3})$/); return m ? `${m[1]}<span style="white-space:nowrap">${m[2]}</span>` : e; };
// Anwesenheitsliste: „Vorname Nachname“, sortiert nach Vorname
const firstLast = m => [m.firstName, m.lastName].filter(Boolean).join(' ');
const byFirst = (a, b) => firstLast(a).localeCompare(firstLast(b), 'de');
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
const tooYoung = (m, c, at = today()) => { const a = age(m.birthDate, at); return a != null && c && c.ageMin !== '' && c.ageMin != null && a < +c.ageMin; };
// Kurzer Alters-Hinweis für eine Person (oder Wartelisten-Eintrag) in einem Kurs
function ageNote(p, c, at = today()) {
  const a = age(p.birthDate, at);
  if (a == null) return '';
  if (tooOld(p, c, at)) return `<b style="color:var(--bad)">${a} J. – über Altersgrenze</b>`;
  if (tooYoung(p, c, at)) return `<b style="color:var(--warn)">${a} J. – unter Mindestalter</b>`;
  return a + ' J.';
}
const ageTagCls = (m, c) => tooOld(m, c) ? 'bad' : tooYoung(m, c) ? 'warn' : '';

// ---------- Plätze und Warteliste ----------
const hasPlaces = c => c && c.places !== '' && c.places != null;
const waitName = w => { const m = w.memberId && member(w.memberId); return m ? fullName(m) : [w.lastName, w.firstName].filter(Boolean).join(', '); };
const waitPerson = w => (w.memberId && member(w.memberId)) || w;
function waiting(cid) {
  return db.waitlist.filter(w => w.status === 'wartet' && (!cid || w.courseId === cid)).sort((a, b) => (a.addedOn || '').localeCompare(b.addedOn || '') || (a.id < b.id ? -1 : 1));
}
// Belegt = wer an dem Tag im Kurs ist + wer schon fest für später zugesagt ist
function taken(c, d) {
  const later = db.enrollments.filter(e => e.courseId === c.id && e.from > d && (!e.to || e.to >= e.from) && member(e.memberId)).length;
  return roster(c.id, d).length + later;
}
const freeAt = (c, d) => hasPlaces(c) ? +c.places - taken(c, d) : null;
function firstFree(c, horizon = 60) {
  const t = today(), end = addDays(t, horizon);
  const dates = [t, ...db.enrollments.filter(e => e.courseId === c.id && e.to && e.to >= t && e.to < end).map(e => addDays(e.to, 1))].sort();
  return dates.find(d => freeAt(c, d) > 0) || null;
}
// Kurse mit freiem Platz (jetzt oder in den nächsten 60 Tagen) und jemandem auf der Warteliste
function waitAlerts() {
  return activeCourses().filter(hasPlaces).map(c => {
    const w = waiting(c.id); if (!w.length) return null;
    const d = firstFree(c); return d ? { c, d, free: freeAt(c, d), w } : null;
  }).filter(Boolean);
}
const alertKeys = () => new Map(waitAlerts().map(a => [a.c.id, a]));
// Neu ist ein Hinweis nur, wenn ein Kurs zusätzlich oder früher einen Platz frei bekommt
const isFresh = (a, before) => { const b = before.get(a.c.id); return !b || a.d < b.d || a.free > b.free; };
const REMIND = KEY + '.erinnert';
function remindIfDue() {
  const al = waitAlerts();
  let last = ''; try { last = localStorage.getItem(REMIND) || ''; } catch (e) { /* egal */ }
  if (al.length && last !== today()) remindPopup(al);
}
function remindPopup(al, sofort = false) {
  try { localStorage.setItem(REMIND, today()); } catch (e) { /* egal */ }
  const d = $('#ask');
  d.style.width = 'min(640px,94vw)';
  d.innerHTML = `<form method="dialog"><h2>${sofort ? 'Ein Platz wird frei' : 'Freie Plätze nachbesetzen'}</h2>
    ${al.map(a => `<div class="card" style="margin:0;padding:12px 14px">
      <b>${esc(a.c.name)}</b>: ${a.free} ${a.free > 1 ? 'Plätze' : 'Platz'} frei ${a.d === today() ? 'ab sofort' : 'ab ' + fmt(a.d)} · ${a.w.length} auf der Warteliste<br>
      <span class="muted">Als Nächstes: <b>${esc(waitName(a.w[0]))}</b>${a.w[0].addedOn ? `, wartet seit ${fmt(a.w[0].addedOn)}` : ''}${a.w[0].phone ? ` · ${esc(a.w[0].phone)}` : ''}</span>
      <div class="bar" style="margin:8px 0 0"><button class="btn pri sm" value="fill:${a.w[0].id}:${a.d}">Nachrücken lassen</button><button class="btn sm" value="list:${a.c.id}">Warteliste ansehen</button></div></div>`).join('')}
    <div class="acts"><button class="btn" value="">${sofort ? 'Später' : 'Morgen wieder erinnern'}</button></div></form>`;
  d.onclose = () => {
    d.style.width = '';
    const [act, id, date] = (d.returnValue || '').split(':');
    if (act === 'fill') fillDialog(id, date);
    if (act === 'list') { ui.tab = 'wait'; ui.waitCourse = id; render(); }
  };
  d.returnValue = ''; d.showModal();
}
function alertHint() {
  const al = waitAlerts();
  if (!al.length || ui.tab === 'wait') return '';
  return `<div class="note">${al.map(a => `Freier Platz in <b>${esc(a.c.name)}</b> ${a.d === today() ? 'ab sofort' : 'ab ' + fmt(a.d)}, ${a.w.length} warten.`).join('<br>')}
    <button class="btn sm pri" data-act="go" data-tab="wait">Zur Warteliste</button></div>`;
}
// Fragt nach, wenn ein Kurs voll ist. Ergebnis: 'ok' (eintragen), 'wait' (Warteliste) oder '' (abbrechen)
async function capacityCheck(c, d) {
  if (!hasPlaces(c) || freeAt(c, d) > 0) return 'ok';
  return choose(`${c.name} ist ${d === today() ? '' : 'am ' + fmt(d) + ' '}voll (${taken(c, d)} von ${c.places} Plätzen belegt).`, [['wait', 'Auf die Warteliste setzen'], ['ok', 'Trotzdem eintragen']]);
}
// Findet der Kurs an diesem Wochentag statt? (Kurse ohne festen Tag nie)
const onDay = (c, wd) => c.day !== '' && c.day != null && +c.day === wd;
// Sortierung: Gruppe (Kurse ohne Gruppe zuletzt), dann Name mit Zahlen in richtiger Reihenfolge, dann Tag/Uhrzeit
const dayNum = c => c.day === '' || c.day == null ? 9 : (+c.day + 6) % 7; // Montag zuerst
const courseSort = (a, b) => (!a.group - !b.group) || (a.group || '').localeCompare(b.group || '', 'de', { numeric: true, sensitivity: 'base' })
  || a.name.localeCompare(b.name, 'de', { numeric: true, sensitivity: 'base' }) || dayNum(a) - dayNum(b) || (a.time || '').localeCompare(b.time || '');
const activeCourses = () => db.courses.filter(c => !c.archived).sort(courseSort);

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
  if (m.guest) return { k: 'gast', html: m.trialEnd ? `<span class="tag">Probetraining ${fmt(m.trialOn)} – kein Interesse</span>` : `<span class="tag warn">Probetraining ${fmt(m.trialOn)} – noch kein Mitglied</span>` };
  if (m.left && m.left < d) return { k: 'aus', html: `<span class="tag bad">ausgetreten ${fmt(m.left)}</span>` };
  if (m.left) return { k: 'gek', html: `<span class="tag warn">gekündigt zum ${fmt(m.left)}</span>` };
  if (m.joined && m.joined > d) return { k: 'neu', html: `<span class="tag ok">ab ${fmt(m.joined)}</span>` };
  return { k: 'akt', html: '<span class="tag ok">aktiv</span>' };
}

// ---------- UI-Zustand ----------
const ui = {
  tab: 'att', attCourse: null, attDate: today(), holidayOk: {}, waitCourse: '', examCourse: '', examFilter: '', examId: '',
  memQ: '', memShow: 'aktiv', memCourse: '',
  repPreset: 'month', repFrom: today().slice(0, 8) + '01', repTo: monthEnd(today()), repCourse: ''
};

function render() {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === ui.tab));
  const v = $('#view');
  const n = waiting().length;
  $('#tabs [data-tab=wait]').innerHTML = 'Warteliste' + (n ? ` <span class="cnt">${n}</span>` : '');
  $('#gear').classList.toggle('on', ui.tab === 'dat');
  v.innerHTML = sampleHint() + alertHint() + backupHint() + ({ att: viewAtt, mem: viewMem, crs: viewCrs, wait: viewWait, exam: viewExam, rep: viewRep, dat: viewDat }[ui.tab])();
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
  if (!cs.length) return `<h2>Anwesenheit</h2><div class="empty">Noch keine Kurse angelegt.<br><br><button class="btn pri" data-act="go" data-tab="crs">Kurs anlegen</button> oder <button class="btn" data-act="go" data-tab="dat">Excel-Liste importieren</button></div>`;
  const wd = weekday(ui.attDate);
  if (!ui.attCourse || !course(ui.attCourse)) ui.attCourse = (cs.find(x => onDay(x, wd)) || cs[0]).id;
  const c = course(ui.attCourse);
  const dayCs = cs.filter(x => onDay(x, wd)), otherCs = cs.filter(x => !onDay(x, wd));
  const chip = (x, cls) => `<button class="chip ${cls} ${x.id === c.id ? 'on' : ''}" data-act="pickCourse" data-id="${x.id}">${esc(x.name)}<small>${esc(courseSub(x))}</small></button>`;
  const long = new Date(ui.attDate + 'T12:00').toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  let h = `<h2>Anwesenheit</h2>
  <div class="bar datebar">
    <button class="btn" data-act="dateStep" data-n="-1" aria-label="einen Tag zurück">‹</button>
    <input type="date" id="attDate" value="${ui.attDate}" aria-label="Datum">
    <button class="btn" data-act="dateStep" data-n="1" aria-label="einen Tag vor">›</button>
    ${ui.attDate === today() ? '<span class="tag ok">heute</span>' : '<button class="btn" data-act="dateToday">Heute</button>'}
    <b class="dlong">${long}</b>
  </div>
  <div class="daylbl">Kurse am ${DAYS[wd]}${holidayOn(ui.attDate) ? ` · <span style="color:var(--warn)">${esc(holidayOn(ui.attDate))}</span>` : ''}</div>
  ${dayCs.length ? `<div class="chips">${dayCs.map(x => chip(x, 'today')).join('')}</div>` : `<p class="muted" style="margin:0 0 12px">Am ${DAYS[wd]} finden keine regelmäßigen Kurse statt.</p>`}
  ${otherCs.length ? `<div class="chips other"><span class="daylbl" style="margin:0;align-self:center">Andere Tage</span>${otherCs.map(x => chip(x, '')).join('')}</div>` : ''}`;

  const s = findSession(c.id, ui.attDate);
  const hol = holidayOn(ui.attDate);
  if (hol && !s && !ui.holidayOk[ui.attDate]) return h + `<div class="empty" style="background:var(--warn2);border-color:#f5d2a8;color:var(--ink)"><b>${esc(hol)}</b><br>An Ferien- und Feiertagen finden keine Kurse statt. Sie zählen auch nicht in der Auswertung.<br><br>
    <button class="btn" data-act="holidayOk">Trotzdem Anwesenheit erfassen (z. B. Ferienkurs)</button></div>`;
  const att = s ? s.att : {};
  const list = roster(c.id, ui.attDate).sort(byFirst);
  const ids = new Set(list.map(m => m.id));
  const extra = Object.keys(att).map(member).filter(m => m && !ids.has(m.id)).sort(byFirst);
  if (c.day !== '' && c.day != null && +c.day !== wd) h += `<div class="note">${esc(c.name)} findet normalerweise ${DAYS[c.day]}s statt.</div>`;
  const nA = Object.values(att).filter(v => v === 'a').length, nE = Object.values(att).filter(v => v === 'e').length;
  h += `<div class="bar"><span class="sum grow" id="attSum">${attSumHtml(att, list.length, extra.length)}</span>
    <button class="btn" data-act="allPresent">Alle anwesend</button>
    <button class="btn" data-act="addGuest">+ Gast / Probetraining</button>
    <button class="btn bad" data-act="delSession" id="delSessionBtn" style="${s ? '' : 'visibility:hidden'}">Termin löschen</button></div>`;
  if (!list.length && !extra.length) h += `<div class="empty">In diesem Kurs ist an diesem Datum niemand eingetragen.</div>`;
  const card = (m, guest) => {
    const v = att[m.id] || '';
    return `<button class="p ${v}${m.note ? ' hasnote' : ''}${guest ? ' guest' : ''}" data-act="tick" data-id="${m.id}"><span class="box">${v === 'a' ? '✓' : v === 'e' ? 'E' : ''}</span>
      <span class="pbody">${c.exams && gradeOf(m) ? beltHtml(gradeOf(m)) : ''}<span class="nm">${esc(firstLast(m))}</span><br><span class="sub">${[
        ageNote(m, c, ui.attDate),
        // Status (anwesend/entschuldigt) zeigen Kästchen und Farbe – kein Text, damit sich die Kachelhöhe beim Antippen nicht ändert
        guest ? (db.enrollments.some(x => x.memberId === m.id && x.courseId === c.id) ? '<b style="color:var(--warn)">nicht mehr im Kurs</b>' : 'Gast') : '',
        (() => { if (guest || m.left) return ''; const e = db.enrollments.find(x => x.memberId === m.id && x.courseId === c.id && enrActive(x, ui.attDate)); return e && e.to && !e.cancelledOn ? 'im Kurs bis ' + fmt(e.to) : ''; })(),
        m.left ? 'gekündigt zum ' + fmt(m.left) : (() => { const e = db.enrollments.find(x => x.memberId === m.id && x.courseId === c.id && x.cancelledOn && enrActive(x, ui.attDate)); return e ? 'Kurs gekündigt zum ' + fmt(e.to) : ''; })()].filter(Boolean).join(' · ') || '&nbsp;'}</span>${m.note ? `<span class="pnote"><span>${esc(m.note)}</span></span>` : ''}</span></button>`;
  };
  h += `<div class="grid">${list.map(m => card(m, false)).join('')}${extra.map(m => card(m, true)).join('')}</div>
  <p class="muted" style="margin-top:16px">Antippen: anwesend ✓ → entschuldigt E → leer. Wird sofort gespeichert. <b>Lange drücken:</b> Notiz lesen und bearbeiten.</p>`;
  return h;
}
// Pfeile springen einen Tag; findet der gewählte Kurs an dem Tag nicht statt, wird der erste Kurs des Tages gewählt
function stepDate(n) { setAttDate(addDays(ui.attDate, n)); }
function setAttDate(d) {
  ui.attDate = d;
  const c = course(ui.attCourse), wd = weekday(d);
  if (!c || (c.day !== '' && c.day != null && !onDay(c, wd))) { const f = activeCourses().find(x => onDay(x, wd)); if (f) ui.attCourse = f.id; }
}
function getSession(create) {
  let s = findSession(ui.attCourse, ui.attDate);
  if (!s && create) { s = { id: ui.attCourse + '_' + ui.attDate, courseId: ui.attCourse, date: ui.attDate, att: {} }; db.sessions.push(s); }
  return s;
}
// Zeile „Anwesend x von y“ (zählt nur die regulären Teilnehmer, Gäste separat)
function attSumHtml(att, total, guests) {
  const nA = Object.values(att).filter(v => v === 'a').length, nE = Object.values(att).filter(v => v === 'e').length;
  return `Anwesend <b>${nA}</b> von ${total}${nE ? ` · entschuldigt <b>${nE}</b>` : ''}${guests ? ` · Gäste <b>${guests}</b>` : ''}`;
}
// Antippen ändert nur die angetippte Kachel und die Zählung – die übrige Liste wird nicht neu aufgebaut,
// damit sich keine Reihe in Höhe oder Lage verändert
function tick(id) {
  const s = getSession(true);
  const next = { '': 'a', a: 'e', e: '' }[s.att[id] || ''];
  if (next) s.att[id] = next; else delete s.att[id];
  save();
  const card = document.querySelector(`.grid > .p[data-id="${CSS.escape(id)}"]`);
  if (!card) { render(); return; }
  card.classList.remove('a', 'e'); if (next) card.classList.add(next);
  card.querySelector('.box').textContent = next === 'a' ? '✓' : next === 'e' ? 'E' : '';
  const total = document.querySelectorAll('.grid > .p').length - document.querySelectorAll('.grid > .p.guest').length;
  $('#attSum').innerHTML = attSumHtml(s.att, total, document.querySelectorAll('.grid > .p.guest').length);
  const del = $('#delSessionBtn'); if (del) del.style.visibility = '';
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
    if (ui.memShow !== 'gast' && ui.memShow !== 'alle' && k === 'gast') return false; // Probetrainings stehen oben in eigenem Bereich
    if (ui.memShow === 'aus' && k !== 'aus') return false;
    if (q && !(fullName(m) + ' ' + (m.phone || '') + ' ' + (m.email || '')).toLowerCase().includes(q)) return false;
    if (ui.memCourse && !currentEnrollments(m, d).some(e => e.courseId === ui.memCourse)) return false;
    return true;
  }).sort(byName);
  const dups = findDuplicates();
  let h = `<h2>Mitglieder</h2>${dups.length ? `<div class="note"><b>Mögliche Doppelte (${dups.length}):</b> ${dups.slice(0, 8).map(([a, b]) => `<span style="white-space:nowrap">${esc(fullName(a))} ↔ ${esc(fullName(b))} <button class="btn sm" data-act="mergePair" data-a="${a.id}" data-b="${b.id}">Prüfen</button></span>`).join(' · ')}${dups.length > 8 ? ' …' : ''}</div>` : ''}<div class="bar">
    <input id="memQ" class="grow" placeholder="Suchen…" value="${esc(ui.memQ)}">
    <select id="memShow">${[['aktiv', 'Aktive + Gekündigte'], ['gek', 'Nur Gekündigte'], ['gast', 'Probetrainings (auch erledigte)'], ['aus', 'Ausgetreten'], ['alle', 'Alle']].map(([k, l]) => `<option value="${k}" ${ui.memShow === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="memCourse"><option value="">Alle Kurse</option>${activeCourses().map(c => `<option value="${c.id}" ${ui.memCourse === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <button class="btn pri" data-act="memNew">+ Mitglied</button></div>`;
  const ts = trialSection(q);
  h += ts + (ts ? `<h3 style="margin:18px 0 8px">Mitglieder (${ms.length})</h3>` : '');
  if (!ms.length) return h + `<div class="empty">Keine Einträge.</div>`;
  h += `<div class="tw"><table><thead><tr><th>Name</th><th>Kurs(e)</th><th>Status</th><th class="noprint"></th></tr></thead><tbody>`;
  for (const m of ms) {
    const cs = currentEnrollments(m, d).map(e => { const c = course(e.courseId); const k = e.cancelledOn ? 'warn' : ageTagCls(m, c); return `<span class="tag ${k}" ${e.cancelledOn ? `title="Kurs gekündigt zum ${fmt(e.to)}"` : k ? `title="${k === 'bad' ? 'über der Altersgrenze' : 'unter dem Mindestalter'} des Kurses"` : ''}>${esc(courseLabel(c))}${e.cancelledOn ? ' – gekündigt zum ' + fmt(e.to) : ''}</span>`; }).join('') || '<span class="muted">–</span>';
    const st = status(m, d);
    h += `<tr><td><b>${esc(fullName(m))}</b><br><span class="muted">${[m.birthDate ? `${age(m.birthDate)} J. · ${fmt(m.birthDate)}` : '', m.phone ? esc(m.phone) : ''].filter(Boolean).join('<br>')}</span></td>
      <td>${cs}</td><td>${st.html}${m.joined ? `<br><span class="muted">seit ${fmt(m.joined)}</span>` : ''}</td>
      <td class="noprint acts-cell">
        <button class="btn sm" data-act="memEdit" data-id="${m.id}">Bearbeiten</button>
        ${st.k === 'gast' ? `<button class="btn sm pri" data-act="memMove" data-id="${m.id}">Anmelden</button>` : ''}
        ${st.k !== 'aus' && st.k !== 'gast' ? `<button class="btn sm" data-act="memMove" data-id="${m.id}">Kurswechsel</button>
        <button class="btn sm ${m.left ? '' : 'bad'}" data-act="memCancel" data-id="${m.id}">${m.left ? 'Kündigung…' : 'Kündigen'}</button>` : ''}
      </td></tr>`;
  }
  return h + `</tbody></table></div><p class="muted">${ms.length} Einträge</p>`;
}

// Kurse, in denen jemand (z. B. beim Probetraining) abgehakt wurde, mit Anzahl
function attendedCourses(m) {
  const n = {};
  for (const s of db.sessions) if (s.att[m.id] === 'a') n[s.courseId] = (n[s.courseId] || 0) + 1;
  return Object.entries(n).map(([cid, k]) => ({ c: course(cid), k })).filter(x => x.c);
}
// Bereich oben in „Mitglieder“: Probetrainings, die noch nicht Mitglied sind
function trialSection(q) {
  const gs = db.members.filter(m => m.guest && !m.trialEnd && (!q || fullName(m).toLowerCase().includes(q))).sort((a, b) => (b.trialOn || '').localeCompare(a.trialOn || ''));
  if (!gs.length) return '';
  return sec('trial', `Probetraining – noch kein Mitglied (${gs.length})`, `<p class="muted" style="margin-top:0">Erst „Als Mitglied übernehmen“, wenn die Person in der Mitgliedssoftware eingetragen ist. Bis dahin zählen sie nicht als Mitglied und sind keinem Kurs zugeordnet.</p>
    <div class="tw"><table><thead><tr><th>Name</th><th>Probetraining</th><th>Im Kurs</th><th class="noprint"></th></tr></thead><tbody>
    ${gs.map(m => { const ac = attendedCourses(m); return `<tr><td><b>${esc(fullName(m))}</b><br><span class="muted">${[m.birthDate ? `${age(m.birthDate)} J.` : '', m.phone ? esc(m.phone) : '', m.email ? esc(m.email) : ''].filter(Boolean).join('<br>')}</span></td>
      <td>${fmt(m.trialOn)}<br><span class="muted">vor ${Math.max(0, daysBetween(m.trialOn, today()))} Tagen</span></td>
      <td>${ac.length ? ac.map(x => `<span class="tag">${esc(x.c.name)}${x.k > 1 ? ' · ' + x.k + '×' : ''}</span>`).join(' ') : '<span class="muted">–</span>'}</td>
      <td class="noprint acts-cell"><button class="btn sm pri" data-act="trialTake" data-id="${m.id}">Als Mitglied übernehmen</button><button class="btn sm" data-act="memEdit" data-id="${m.id}">Bearbeiten</button><button class="btn sm" data-act="trialEnd" data-id="${m.id}">Kein Interesse</button></td></tr>`; }).join('')}
    </tbody></table></div>`);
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
    const before = alertKeys();
    const res = await onSubmit(data, btn ? btn.value : 'ok');
    if (res === false) return;
    dlg.close(); save(); render();
    const fresh = waitAlerts().filter(a => isFresh(a, before));
    if (fresh.length) remindPopup(fresh, true);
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
    <details ${m.grade || (id && inExamCourse(m)) ? 'open' : ''}><summary class="muted" style="cursor:pointer;margin-bottom:8px">Gürtel und Prüfung (z. B. Ju-Jutsu)</summary>
      <div class="row"><label class="f">Aktueller Gurt<select name="grade"><option value="">–</option>${GRADES.map(g => `<option value="${g.k}" ${(m.grade || (id && inExamCourse(m) ? 'weiss' : '')) === g.k ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
      <label class="f">Letzte Prüfung am<input name="lastExam" type="date" value="${m.lastExam || ''}"></label></div>
      <div class="row"><label class="f">Gurtlänge (cm)<input name="beltLength" type="number" min="100" max="400" step="10" inputmode="numeric" value="${m.beltLength || ''}"></label>
      <label style="display:flex;align-items:center;gap:8px;margin-top:20px"><input type="checkbox" name="hasPass" ${m.hasPass ? 'checked' : ''} style="min-height:auto;width:22px;height:22px"> besitzt einen Pass</label></div>
    </details>
    <label class="f">Notiz<textarea name="note" rows="2">${esc(m.note)}</textarea></label>
    ${hist.length ? `<div><b>Kurs-Verlauf</b> <span class="muted">(antippen zum Bearbeiten)</span><br>${hist.map(e => `<button type="button" class="tag" style="border:0;cursor:pointer;font:inherit;font-size:12px;font-weight:700;padding:4px 9px" data-act="enrEdit" data-id="${e.id}">${esc(courseLabel(course(e.courseId)))}: ${e.from === '2000-01-01' ? 'Beginn unbekannt' : fmt(e.from)} – ${e.to ? fmt(e.to) : 'heute'}</button>`).join(' ')}</div>` : ''}
    <div class="acts">${id ? '<button class="btn bad" value="delete" formnovalidate>Löschen</button><button class="btn" value="merge" formnovalidate>Zusammenführen…</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  async (d, act) => {
    if (act === 'merge') { $('#dlg').close(); setTimeout(() => mergeDialog(id), 0); return false; }
    if (act === 'delete') {
      if (!(await ask(`${fullName(m)} endgültig löschen? Die Anwesenheiten dieser Person verschwinden auch aus den Auswertungen.\n\nFür normale Austritte stattdessen „Kündigen“ verwenden.`, { ok: 'Endgültig löschen', danger: true }))) return false;
      db.members = db.members.filter(x => x.id !== id);
      db.enrollments = db.enrollments.filter(e => e.memberId !== id);
      db.sessions.forEach(s => delete s.att[id]);
      db.waitlist = db.waitlist.filter(w => w.memberId !== id);
      db.examentries = db.examentries.filter(e => e.memberId !== id);
      toast('Gelöscht'); return;
    }
    const fields = { firstName: d.firstName.trim(), lastName: d.lastName.trim(), phone: d.phone.trim(), email: d.email.trim(), birthDate: d.birthDate, joined: d.joined, note: d.note.trim(),
      grade: d.grade || '', lastExam: d.lastExam || '', beltLength: d.beltLength ? +d.beltLength : '', hasPass: !!d.hasPass };
    if (id) { Object.assign(m, fields); toast('Gespeichert'); return; }
    if (d.courseId) {
      const cap = await capacityCheck(course(d.courseId), d.joined || today());
      if (!cap) return false;
      if (cap === 'wait') {
        db.waitlist.push({ id: uid(), courseId: d.courseId, memberId: null, firstName: fields.firstName, lastName: fields.lastName, birthDate: fields.birthDate, phone: fields.phone, email: fields.email, note: fields.note, addedOn: today(), status: 'wartet' });
        toast('Auf die Warteliste gesetzt'); return;
      }
    }
    const nm = { id: uid(), ...fields, left: null, cancelledOn: null, cancelReason: '' };
    db.members.push(nm);
    if (d.courseId) db.enrollments.push({ id: uid(), memberId: nm.id, courseId: d.courseId, from: d.joined || today(), to: null, reason: 'neu' });
    toast('Angelegt');
  });
}

function moveDialog(id) {
  const m = member(id);
  const cur = currentEnrollments(m);
  const pre = m.guest ? ((attendedCourses(m).sort((a, b) => b.k - a.k)[0] || {}).c || {}).id || '' : '';
  openDialog(`<h2>${m.guest ? 'Als Mitglied übernehmen' : 'Kurswechsel'} – ${esc(fullName(m))}</h2>
    ${m.guest ? '<p class="muted" style="margin:0">Die Person wird Mitglied und dem Kurs zugeordnet. Das Datum gilt als Eintritt.</p>' : ''}
    <label class="f">Aktion<select name="mode" id="mvMode">
      ${cur.length ? '<option value="wechsel">Kurs wechseln</option>' : ''}
      <option value="zusatz">${cur.length ? 'Zusätzlichen Kurs belegen' : 'In Kurs eintragen'}</option>
      ${cur.length ? '<option value="ende">Aus Kurs austragen (bleibt Mitglied)</option>' : ''}</select></label>
    ${cur.length ? `<label class="f">Bisheriger Kurs<select name="fromEnr">${cur.map(e => `<option value="${e.id}">${esc(courseLabel(course(e.courseId)))} (seit ${fmt(e.from)})</option>`).join('')}</select></label>` : ''}
    <label class="f" id="mvTo">${m.guest ? 'Kurs' : 'Neuer Kurs'}<select name="courseId">${courseOptions(pre, false)}</select></label>
    <label class="f">Gültig ab<input type="date" name="date" value="${today()}" required></label>
    <div class="acts"><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Übernehmen</button></div>`,
  async d => {
    const date = d.date;
    if (d.mode !== 'ende' && !d.courseId) { say('Bitte einen Kurs wählen.'); return false; }
    if (d.mode !== 'ende' && currentEnrollments(m, date).some(e => e.courseId === d.courseId && e.id !== d.fromEnr)) { say('Bereits in diesem Kurs eingetragen.'); return false; }
    if (d.mode !== 'ende') {
      const cap = await capacityCheck(course(d.courseId), date);
      if (!cap) return false;
      if (cap === 'wait') {
        if (waiting(d.courseId).some(w => w.memberId === id)) { say('Steht schon auf der Warteliste dieses Kurses.'); return false; }
        db.waitlist.push({ id: uid(), courseId: d.courseId, memberId: id, firstName: m.firstName, lastName: m.lastName, birthDate: m.birthDate || '', phone: m.phone || '', email: m.email || '', note: d.mode === 'wechsel' ? 'möchte wechseln' : '', addedOn: today(), status: 'wartet' });
        toast('Auf die Warteliste gesetzt'); return;
      }
    }
    if (d.mode === 'wechsel' || d.mode === 'ende') {
      const e0 = db.enrollments.find(x => x.id === d.fromEnr);
      // alle noch laufenden Zuordnungen zu diesem Kurs beenden (falls es doppelte gibt)
      const all = db.enrollments.filter(x => x.memberId === id && x.courseId === e0.courseId && (!x.to || x.to >= date));
      if (all.some(x => date <= x.from) && !(await ask('Das Datum liegt am oder vor dem Kursbeginn. Diese Kurszuordnung komplett entfernen?', { ok: 'Entfernen', danger: true }))) return false;
      for (const e of all) { if (date <= e.from) db.enrollments = db.enrollments.filter(x => x !== e); else e.to = addDays(date, -1); }
    }
    const wasGuest = d.mode !== 'ende' && m.guest;
    if (wasGuest) { m.guest = false; m.joined = date; }
    if (d.mode !== 'ende') db.enrollments.push({ id: uid(), memberId: id, courseId: d.courseId, from: date, to: m.left && m.left >= date ? m.left : null, reason: wasGuest || !db.enrollments.some(x => x.memberId === id) ? 'neu' : d.mode === 'wechsel' ? 'wechsel' : 'zusatz' });
    toast(d.mode === 'wechsel' ? 'Kurswechsel gespeichert' : d.mode === 'ende' ? 'Aus Kurs ausgetragen' : 'Kurs hinzugefügt');
  });
  const showTo = () => { $('#mvTo').style.display = $('#mvMode').value === 'ende' ? 'none' : ''; };
  $('#mvMode').onchange = showTo; showTo();
}

function cancelDialog(id) {
  const m = member(id), t = today();
  const cur = db.enrollments.filter(e => e.memberId === id && (!e.to || e.to >= t) && !e.cancelledOn && course(e.courseId));
  const pend = db.enrollments.filter(e => e.memberId === id && e.cancelledOn && e.to && e.to >= t);
  const reasons = ['', 'Umzug', 'Zeitmangel', 'Gesundheit', 'Kosten', 'Unzufrieden', 'Wechsel in anderen Verein', 'Kurs passt nicht mehr (Alter, Zeit)', 'Sonstiges'];
  openDialog(`<h2>Kündigung – ${esc(fullName(m))}</h2>
    ${pend.length ? `<div class="card" style="margin:0;padding:10px 12px"><b>Bereits gekündigte Kurse</b>${pend.map(e => `<div class="bar" style="margin:6px 0 0"><span class="grow">${esc(courseLabel(course(e.courseId)))} zum ${fmt(e.to)} <span class="muted">(eingegangen ${fmt(e.cancelledOn)}${e.cancelReason ? ', ' + esc(e.cancelReason) : ''})</span></span><button class="btn sm" value="undoE:${e.id}" formnovalidate>Zurücknehmen</button></div>`).join('')}</div>` : ''}
    ${m.left ? '<p style="margin:0"><b>Die gesamte Mitgliedschaft ist gekündigt.</b></p>' : `<label class="f">Was wird gekündigt?<select name="scope" id="cScope">
      <option value="all">Gesamte Mitgliedschaft (alle Kurse)</option>
      ${cur.map(e => `<option value="${e.id}">Nur den Kurs „${esc(courseLabel(course(e.courseId)))}“ – bleibt Mitglied</option>`).join('')}</select></label>`}
    <div class="row"><label class="f">Kündigung eingegangen am<input type="date" name="cancelledOn" value="${m.cancelledOn || t}" required></label>
    <label class="f"><span id="cToLbl">Austritt zum</span><input type="date" name="left" value="${m.left || monthEnd(t)}" required></label></div>
    <label class="f">Grund (optional)<select name="cancelReason">${reasons.map(r => `<option ${r === (m.cancelReason || '') ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    <p class="muted" style="margin:0" id="cHint"></p>
    <div class="acts">${m.left ? '<button class="btn bad" value="undo" formnovalidate>Kündigung zurücknehmen</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  async (d, act) => {
    if (act.startsWith('undoE:')) {
      const e = db.enrollments.find(x => x.id === act.slice(6));
      e.to = m.left || null; delete e.cancelledOn; delete e.cancelReason;
      toast('Kurs-Kündigung zurückgenommen'); return;
    }
    if (act === 'undo') {
      db.enrollments.filter(e => e.memberId === id && e.to === m.left && !e.cancelledOn).forEach(e => { e.to = null; });
      m.left = null; m.cancelledOn = null; m.cancelReason = '';
      toast('Kündigung zurückgenommen'); return;
    }
    if (d.left < d.cancelledOn && !(await ask('Das Ende liegt vor dem Eingang der Kündigung. Trotzdem speichern?', { ok: 'Speichern' }))) return false;
    if (d.scope && d.scope !== 'all') {
      const e = db.enrollments.find(x => x.id === d.scope);
      if (d.left < e.from) { say(`Der Kurs beginnt erst am ${fmt(e.from)}. Zum Entfernen „Kurswechsel → Aus Kurs austragen“ verwenden.`); return false; }
      Object.assign(e, { to: d.left, cancelledOn: d.cancelledOn, cancelReason: d.cancelReason });
      toast(`Kurs „${courseLabel(course(e.courseId))}“ gekündigt`); return;
    }
    const old = m.left;
    db.enrollments.filter(e => e.memberId === id && (!e.to || e.to > d.left || (old && e.to === old && !e.cancelledOn))).forEach(e => { e.to = d.left; });
    db.enrollments = db.enrollments.filter(e => !(e.memberId === id && e.from > d.left));
    Object.assign(m, { left: d.left, cancelledOn: d.cancelledOn, cancelReason: d.cancelReason });
    const open = db.waitlist.filter(w => w.memberId === id && w.status === 'wartet');
    open.forEach(w => Object.assign(w, { status: 'abgesagt', doneOn: d.cancelledOn, note: [w.note, 'Austritt'].filter(Boolean).join(' · ') }));
    toast('Kündigung gespeichert' + (open.length ? ` – ${open.length} Wartelisten-Eintrag${open.length > 1 ? 'e' : ''} beendet` : ''));
  });
  const sc = $('#cScope');
  const hint = () => {
    const course1 = sc && sc.value !== 'all';
    $('#cToLbl').textContent = course1 ? 'Letzter Kurstag' : 'Austritt zum';
    $('#cHint').textContent = course1 ? 'Nur dieser Kurs endet. Die Person bleibt Mitglied und in ihren anderen Kursen.' : 'Bis zum Austrittsdatum bleibt die Person auf den Anwesenheitslisten.';
  };
  if (sc) sc.onchange = hint; hint();
}

// ---------- Kurse ----------
function viewCrs() {
  const d = today();
  const cs = [...activeCourses(), ...db.courses.filter(c => c.archived)];
  let h = `<h2>Kurse</h2><div class="bar"><span class="grow"></span><button class="btn pri" data-act="crsNew">+ Kurs</button></div>`;
  if (!cs.length) return h + `<div class="empty">Noch keine Kurse.</div>`;
  h += `<div class="tw"><table><thead><tr><th>Kurs</th><th>Tag / Zeit</th><th>Alter</th><th>Trainer/in</th><th class="n">Belegt</th><th class="n">Warteliste</th><th></th></tr></thead><tbody>`;
  const grouped = cs.some(x => x.group);
  let lastGroup = null;
  for (const c of cs) {
    const g = c.archived ? 'Archiviert' : (c.group || 'Ohne Gruppe');
    if (grouped && g !== lastGroup) { h += `<tr><td colspan="7" class="grp">${esc(g)}</td></tr>`; lastGroup = g; }
    h += `<tr><td><b>${esc(c.name)}</b>${c.archived ? ' <span class="tag">archiviert</span>' : ''}</td><td>${c.day !== '' && c.day != null ? DAYS[c.day] : '–'} ${esc(c.time || '')}</td><td>${esc(ageRange(c))}</td><td>${esc(c.trainer || '')}</td><td class="n">${(() => {
      const r = roster(c.id, d), old = r.filter(m => tooOld(m, c)).length, young = r.filter(m => tooYoung(m, c)).length;
      const f = freeAt(c, d);
      return `${r.length}${hasPlaces(c) ? ` von ${c.places}` : ''}${f != null ? `<br><span class="tag ${f > 0 ? 'ok' : 'bad'}">${f > 0 ? f + ' frei' : f < 0 ? -f + ' zu viel' : 'voll'}</span>` : ''}${old ? `<br><span class="tag bad">${old} über Altersgrenze</span>` : ''}${young ? `<br><span class="tag warn">${young} unter Mindestalter</span>` : ''}`;
    })()}</td><td class="n">${waiting(c.id).length ? `<button class="btn sm" data-act="waitOf" data-id="${c.id}">${waiting(c.id).length} warten</button>` : '–'}</td>
    <td><button class="btn sm" data-act="crsEdit" data-id="${c.id}">Bearbeiten</button></td></tr>`;
  }
  return h + `</tbody></table></div>`;
}
function crsDialog(id) {
  const c = id ? course(id) : { name: '', day: '', time: '', trainer: '', archived: false };
  const used = id && (db.enrollments.some(e => e.courseId === id) || db.sessions.some(s => s.courseId === id));
  openDialog(`<h2>${id ? 'Kurs bearbeiten' : 'Neuer Kurs'}</h2>
    <div class="row"><label class="f">Name<input name="name" value="${esc(c.name)}" required></label>
    <label class="f">Gruppe (optional, zum Sortieren)<input name="group" list="crsGroups" value="${esc(c.group || '')}" placeholder="z. B. Mini KiSS"></label></div>
    <datalist id="crsGroups">${[...new Set(db.courses.map(x => x.group).filter(Boolean))].sort().map(g => `<option value="${esc(g)}">`).join('')}</datalist>
    <div class="row"><label class="f">Wochentag<select name="day"><option value="">unregelmäßig</option>${[1, 2, 3, 4, 5, 6, 0].map(i => `<option value="${i}" ${String(c.day) === String(i) ? 'selected' : ''}>${DAYS[i]}</option>`).join('')}</select></label>
    <label class="f">Uhrzeit<input name="time" type="time" value="${esc(c.time)}"></label></div>
    <label class="f">Trainer/in<input name="trainer" value="${esc(c.trainer)}"></label>
    <label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="exams" ${c.exams ? 'checked' : ''} style="min-height:auto;width:22px;height:22px"> Kurs mit Gürtelprüfungen (z. B. Ju-Jutsu)</label>
    <label class="f">Plätze (optional, leer = unbegrenzt)<input name="places" type="number" min="0" max="500" inputmode="numeric" value="${c.places ?? ''}"></label>
    <div class="row"><label class="f">Alter von (Jahre, optional)<input name="ageMin" type="number" min="0" max="120" inputmode="numeric" value="${c.ageMin ?? ''}"></label>
    <label class="f">Alter bis (Jahre, optional)<input name="ageMax" type="number" min="0" max="120" inputmode="numeric" value="${c.ageMax ?? ''}"></label></div>
    ${id ? `<label><input type="checkbox" name="archived" ${c.archived ? 'checked' : ''} style="min-height:auto"> Archiviert (Kurs läuft nicht mehr)</label>` : ''}
    <div class="acts">${id && !used ? '<button class="btn bad" value="delete" formnovalidate>Löschen</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  (d, act) => {
    if (act === 'delete') { db.courses = db.courses.filter(x => x.id !== id); return; }
    const f = { name: d.name.trim(), group: d.group.trim(), day: d.day === '' ? '' : +d.day, time: d.time, trainer: d.trainer.trim(), ageMin: d.ageMin === '' ? '' : +d.ageMin, ageMax: d.ageMax === '' ? '' : +d.ageMax, places: d.places === '' ? '' : +d.places, exams: !!d.exams, archived: !!d.archived };
    if (id) Object.assign(c, f); else db.courses.push({ id: uid(), ...f });
    toast('Gespeichert');
  });
}

// ---------- Warteliste ----------
function weeksSince(d) { const w = Math.floor((new Date(today() + 'T12:00') - new Date(d + 'T12:00')) / 6048e5); return w < 1 ? 'seit diese Woche' : w === 1 ? '1 Woche' : w + ' Wochen'; }
function viewWait() {
  const cs = activeCourses().filter(c => !ui.waitCourse || c.id === ui.waitCourse);
  let h = `<h2>Warteliste</h2><div class="bar">
    <select id="waitCourse"><option value="">Alle Kurse</option>${activeCourses().map(c => `<option value="${c.id}" ${ui.waitCourse === c.id ? 'selected' : ''}>${esc(c.name)}${waiting(c.id).length ? ` (${waiting(c.id).length})` : ''}</option>`).join('')}</select>
    <span class="grow"></span><button class="btn pri" data-act="waitNew">+ Auf die Warteliste</button></div>`;
  const shown = cs.filter(c => waiting(c.id).length || ui.waitCourse);
  if (!shown.length) h += `<div class="empty">Niemand wartet.${activeCourses().some(hasPlaces) ? '' : '<br><br>Tipp: Unter „Kurse“ die Anzahl der Plätze eintragen. Dann zeigt die App freie Plätze an und erinnert ans Nachbesetzen.'}</div>`;
  for (const c of shown) {
    const w = waiting(c.id), f = freeAt(c, today()), nx = firstFree(c);
    h += `<h3>${esc(c.name)} <span class="muted" style="font-weight:400">· ${hasPlaces(c) ? `${taken(c, today())} von ${c.places} Plätzen belegt` : 'keine Platzzahl festgelegt'}</span>
      ${f > 0 ? `<span class="tag ok">${f} frei</span>` : nx ? `<span class="tag ok">frei ab ${fmt(nx)}</span>` : hasPlaces(c) ? '<span class="tag bad">voll</span>' : ''}</h3>`;
    if (!w.length) { h += `<p class="muted">Niemand wartet auf diesen Kurs.</p>`; continue; }
    h += `<div class="tw"><table><thead><tr><th class="n">Nr.</th><th>Name</th><th>Alter</th><th>Wartet seit</th><th>Kontakt</th><th>Notiz</th><th class="noprint"></th></tr></thead><tbody>
      ${w.map((x, i) => { const p = waitPerson(x); return `<tr><td class="n">${i + 1}</td><td><b>${esc(waitName(x))}</b>${x.memberId ? '<br><span class="tag">schon Mitglied</span>' : ''}</td>
        <td>${ageNote(p, c) || '–'}</td><td>${x.addedOn ? `${fmt(x.addedOn)}<br><span class="muted">${weeksSince(x.addedOn)}</span>` : '–'}</td>
        <td>${esc(p.phone || '')}${p.email ? `<br><span class="muted">${esc(p.email)}</span>` : ''}</td><td>${esc(x.note || '')}</td>
        <td class="noprint" style="white-space:nowrap"><button class="btn sm ${i === 0 && (f > 0 || nx) ? 'pri' : ''}" data-act="waitFill" data-id="${x.id}">Nachrücken</button>
          <button class="btn sm" data-act="waitEdit" data-id="${x.id}">Bearbeiten</button></td></tr>`; }).join('')}
    </tbody></table></div>`;
  }
  const done = db.waitlist.filter(x => x.status !== 'wartet' && (!ui.waitCourse || x.courseId === ui.waitCourse)).sort((a, b) => (b.doneOn || '').localeCompare(a.doneOn || ''));
  if (done.length) h += `<details style="margin-top:16px"><summary class="muted" style="cursor:pointer">Erledigte Einträge (${done.length})</summary><div class="tw" style="margin-top:8px"><table><thead><tr><th>Name</th><th>Kurs</th><th>Wartete seit</th><th>Ergebnis</th><th></th></tr></thead><tbody>
    ${done.map(x => `<tr><td>${esc(waitName(x))}</td><td>${esc(courseLabel(course(x.courseId)))}</td><td>${fmt(x.addedOn)}</td><td>${x.status === 'aufgenommen' ? `<span class="tag ok">aufgenommen ${fmt(x.doneOn)}</span>` : `<span class="tag">abgesagt ${fmt(x.doneOn)}</span>`}</td>
      <td><button class="btn sm bad" data-act="waitDel" data-id="${x.id}">Löschen</button></td></tr>`).join('')}</tbody></table></div></details>`;
  return h;
}
function waitDialog(id, courseId) {
  const w = id ? db.waitlist.find(x => x.id === id) : { courseId: courseId || ui.waitCourse || '', memberId: '', firstName: '', lastName: '', birthDate: '', phone: '', email: '', note: '', addedOn: today() };
  const others = db.members.filter(m => !m.left || m.left >= today()).sort(byName);
  openDialog(`<h2>${id ? 'Wartelisten-Eintrag' : 'Auf die Warteliste setzen'}</h2>
    <label class="f">Kurs<select name="courseId" required>${courseOptions(w.courseId, false)}</select></label>
    <label class="f">Schon Mitglied? (z. B. Wechsel- oder Zusatzwunsch)<select name="memberId" id="wMem"><option value="">– neue Person –</option>${others.map(m => `<option value="${m.id}" ${w.memberId === m.id ? 'selected' : ''}>${esc(fullName(m))}</option>`).join('')}</select></label>
    <div id="wNew"><div class="row"><label class="f">Vorname<input name="firstName" value="${esc(w.firstName)}"></label><label class="f">Nachname<input name="lastName" value="${esc(w.lastName)}"></label></div>
    <div class="row"><label class="f">Geburtsdatum<input name="birthDate" type="date" value="${w.birthDate || ''}"></label><label class="f">Telefon<input name="phone" type="tel" value="${esc(w.phone)}"></label></div>
    <label class="f">E-Mail<input name="email" type="email" value="${esc(w.email)}"></label></div>
    <div class="row"><label class="f">Wartet seit<input name="addedOn" type="date" value="${w.addedOn || today()}" required></label><span></span></div>
    <label class="f">Notiz<textarea name="note" rows="2">${esc(w.note)}</textarea></label>
    <div class="acts">${id ? '<button class="btn bad" value="remove" formnovalidate>Von der Liste nehmen</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  async (d, act) => {
    if (act === 'remove') {
      if (!(await ask(`${waitName(w)} von der Warteliste nehmen (z. B. kein Interesse mehr)? Der Eintrag bleibt unter „Erledigt“ sichtbar.`, { ok: 'Von der Liste nehmen', danger: true }))) return false;
      Object.assign(w, { status: 'abgesagt', doneOn: today() }); toast('Von der Warteliste genommen'); return;
    }
    if (!d.memberId && !d.lastName.trim()) { say('Bitte Nachname angeben oder ein Mitglied wählen.'); return false; }
    if (!id && d.memberId && waiting(d.courseId).some(x => x.memberId === d.memberId)) { say('Steht schon auf der Warteliste dieses Kurses.'); return false; }
    if (!id && d.memberId && currentEnrollments(member(d.memberId)).some(e => e.courseId === d.courseId)) { say('Ist bereits in diesem Kurs.'); return false; }
    const f = { courseId: d.courseId, memberId: d.memberId || null, firstName: d.firstName.trim(), lastName: d.lastName.trim(), birthDate: d.birthDate, phone: d.phone.trim(), email: d.email.trim(), addedOn: d.addedOn, note: d.note.trim() };
    if (f.memberId) { const m = member(f.memberId); Object.assign(f, { firstName: m.firstName, lastName: m.lastName, birthDate: m.birthDate || '', phone: m.phone || '', email: m.email || '' }); }
    if (id) Object.assign(w, f); else db.waitlist.push({ id: uid(), ...f, status: 'wartet' });
    toast(id ? 'Gespeichert' : 'Auf die Warteliste gesetzt');
  });
  const showNew = () => { $('#wNew').style.display = $('#wMem').value ? 'none' : ''; };
  $('#wMem').onchange = showNew; showNew();
}
function fillDialog(wid, date) {
  const w = db.waitlist.find(x => x.id === wid); if (!w || w.status !== 'wartet') return;
  const c = course(w.courseId), p = waitPerson(w);
  const m = w.memberId && member(w.memberId);
  const cur = m ? currentEnrollments(m).filter(e => e.courseId !== c.id) : [];
  const start = date || firstFree(c) || today();
  openDialog(`<h2>Nachrücken in ${esc(c.name)}</h2>
    <p style="margin:0"><b>${esc(waitName(w))}</b>${age(p.birthDate) != null ? ' · ' + ageNote(p, c, start) : ''}<br>
    <span class="muted">Wartet seit ${fmt(w.addedOn)}${p.phone ? ' · ' + esc(p.phone) : ''}${p.email ? ' · ' + esc(p.email) : ''}</span></p>
    ${w.note ? `<p class="muted" style="margin:0">Notiz: ${esc(w.note)}</p>` : ''}
    ${cur.length ? `<label class="f">Bisherige Kurse<select name="mode"><option value="zusatz">behalten (zusätzlicher Kurs)</option>${cur.map(e => `<option value="${e.id}">${esc(courseLabel(course(e.courseId)))} endet (Kurswechsel)</option>`).join('')}</select></label>` : ''}
    <label class="f">Aufnahme ab<input type="date" name="date" value="${start}" required></label>
    <p class="muted" style="margin:0">${m ? 'Die Person wird dem Kurs zugeordnet.' : 'Die Person wird als Mitglied angelegt und dem Kurs zugeordnet.'} Der Eintrag wandert in „Erledigt“.</p>
    <div class="acts"><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Aufnehmen</button></div>`,
  async d => {
    if (hasPlaces(c) && freeAt(c, d.date) <= 0 && !(await ask(`${c.name} ist am ${fmt(d.date)} noch voll (${taken(c, d.date)} von ${c.places}). Trotzdem aufnehmen?`, { ok: 'Trotzdem aufnehmen' }))) return false;
    let mm = m;
    if (!mm) {
      mm = { id: uid(), firstName: w.firstName, lastName: w.lastName, phone: w.phone, email: w.email, birthDate: w.birthDate, joined: d.date, note: w.note, left: null, cancelledOn: null, cancelReason: '' };
      db.members.push(mm);
    } else if (mm.guest) { mm.guest = false; mm.joined = d.date; }
    let reason = m ? 'zusatz' : 'neu';
    if (d.mode && d.mode !== 'zusatz') { const e = db.enrollments.find(x => x.id === d.mode); if (e) { e.to = addDays(d.date, -1); reason = 'wechsel'; } }
    db.enrollments.push({ id: uid(), memberId: mm.id, courseId: c.id, from: d.date, to: mm.left && mm.left >= d.date ? mm.left : null, reason, fromWait: w.id });
    Object.assign(w, { status: 'aufgenommen', doneOn: d.date, memberId: mm.id });
    toast(`${fullName(mm)} aufgenommen`);
  });
}

// ---------- Löschschutz per PIN ----------
// Gespeichert wird nur ein Prüfwert (cyrb53), nicht die PIN. Schutz vor versehentlichem Löschen, keine Verschlüsselung.
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}
const pinHash = pin => cyrb53('kursliste-pin|' + String(pin).trim(), 7);
const validPin = p => /^\d{4,8}$/.test(p);
// Fragt eine oder zwei PIN-Eingaben ab. Ergebnis: { a, b, act } oder null bei Abbruch
function pinDialog(title, { twice = false, hint = '', forgot = false, code = false } = {}) {
  return new Promise(res => {
    const d = $('#ask');
    const inp = (id, l) => code ? `<label class="f">${l}<input id="${id}" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" style="font-size:20px;letter-spacing:.1em"></label>`
      : `<label class="f">${l}<input id="${id}" type="password" inputmode="numeric" autocomplete="off" maxlength="8" style="font-size:22px;letter-spacing:.3em"></label>`;
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2>${hint ? `<p class="muted" style="margin:0">${esc(hint)}</p>` : ''}${inp('pinA', code ? 'Zugangscode' : 'PIN (4–8 Ziffern)')}${twice ? inp('pinB', 'PIN wiederholen') : ''}
      <div class="acts"><button class="btn pri" value="yes" style="order:3">OK</button><button class="btn" value="" style="order:2">Abbrechen</button>${forgot ? '<button class="btn" value="forgot" formnovalidate style="order:0">PIN vergessen?</button><span class="grow" style="order:1"></span>' : ''}</div></form>`;
    d.onclose = () => res(d.returnValue ? { act: d.returnValue, a: ($('#pinA') || {}).value || '', b: ($('#pinB') || {}).value || '' } : null);
    d.returnValue = ''; d.showModal(); setTimeout(() => { const x = $('#pinA'); if (x) x.focus(); }, 50);
  });
}
async function pinSet() {
  const r = await pinDialog('PIN festlegen', { twice: true, hint: 'Die PIN schützt „Alle Daten löschen“ auf allen verbundenen Geräten. Bitte gut merken.' });
  if (!r) return;
  if (!validPin(r.a)) { say('Die PIN muss aus 4 bis 8 Ziffern bestehen.'); return; }
  if (r.a !== r.b) { say('Die beiden Eingaben stimmen nicht überein.'); return; }
  settingsRec().pinHash = pinHash(r.a); save(); render(); toast('PIN festgelegt');
}
async function pinChange() {
  const o = await pinDialog('Alte PIN eingeben', { forgot: true });
  if (!o) return;
  if (o.act === 'forgot') return pinForgot();
  if (pinHash(o.a) !== cfg().pinHash) { say('Die PIN ist falsch.'); return; }
  pinSet();
}
async function pinForgot() {
  if (!sync.on) { say('Zurücksetzen geht nur, wenn dieses Gerät mit dem Rechner verbunden ist: Dann bestätigst du mit dem Zugangscode aus dem Server-Fenster.'); return; }
  const r = await pinDialog('PIN zurücksetzen', { code: true, hint: 'Zur Bestätigung den Zugangscode aus dem Server-Fenster am Rechner eingeben (Buchstaben und Ziffern).' });
  if (!r) return;
  if (normToken(r.a) !== normToken(sync.token)) { say('Der Zugangscode stimmt nicht.'); return; }
  delete settingsRec().pinHash; save(); render(); toast('PIN entfernt – bitte neu festlegen');
}
// Vor dem Löschen: PIN muss festgelegt sein und stimmen
async function pinGate() {
  if (!cfg().pinHash) { say('Zum Schutz vor versehentlichem Löschen bitte zuerst unter „Löschschutz (PIN)“ eine PIN festlegen.'); return false; }
  const r = await pinDialog('PIN eingeben', { hint: 'Zum Löschen aller Daten auf diesem Gerät.', forgot: true });
  if (!r) return false;
  if (r.act === 'forgot') { pinForgot(); return false; }
  if (pinHash(r.a) !== cfg().pinHash) { say('Die PIN ist falsch. Es wurde nichts gelöscht.'); return false; }
  return true;
}

// Eine einzelne Kurszuordnung korrigieren (Beginn, Ende) oder löschen
function enrDialog(id) {
  const e = db.enrollments.find(x => x.id === id); if (!e) return;
  const m = member(e.memberId), c = course(e.courseId);
  openDialog(`<h2>${esc(fullName(m))} – ${esc(courseLabel(c))}</h2>
    <div class="row"><label class="f">Im Kurs ab<input type="date" name="from" value="${e.from === '2000-01-01' ? '' : e.from}"></label>
    <label class="f">Im Kurs bis (leer = weiterhin)<input type="date" name="to" value="${e.to || ''}"></label></div>
    <p class="muted" style="margin:0">Zum normalen Austragen besser „Kurswechsel → Aus Kurs austragen“ verwenden. Hier lassen sich fehlerhafte Einträge korrigieren.</p>
    <div class="acts"><button class="btn bad" value="delete" formnovalidate>Zuordnung löschen</button><span class="grow"></span><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  async (d, act) => {
    if (act === 'delete') {
      if (!(await ask(`Kurszuordnung „${courseLabel(c)}“ löschen? Die Person erscheint dann auch rückwirkend nicht mehr auf den Listen dieses Kurses. Abgehakte Anwesenheiten bleiben erhalten.`, { ok: 'Löschen', danger: true }))) return false;
      db.enrollments = db.enrollments.filter(x => x !== e); toast('Zuordnung gelöscht'); return;
    }
    const from = d.from || '2000-01-01';
    if (d.to && d.to < from) { say('„Bis“ liegt vor „ab“.'); return false; }
    e.from = from; e.to = d.to || null;
    if (!d.to) { delete e.cancelledOn; delete e.cancelReason; }
    toast('Gespeichert');
  });
}

// ---------- Doppelte erkennen und zusammenführen ----------
const normN = t => String(t || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z]/g, '');
function lev(a, b) { // Anzahl Tippfehler zwischen zwei Wörtern
  if (Math.abs(a.length - b.length) > 2) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[b.length];
}
const likeName = (x, y) => x && y && (x === y || (x.length > 2 && y.length > 2 && (x.startsWith(y) || y.startsWith(x))) || lev(x, y) <= 1);
// Paare, die vermutlich dieselbe Person sind (ähnlicher Name, oder gleiches Geburtsdatum bei ähnlichem Vor- oder Nachnamen)
function findDuplicates() {
  const ms = db.members.filter(m => !m.guest), out = [];
  const ign = new Set((db.settings.find(x => x.id === 'main') || {}).notDup || []);
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) {
    const a = ms[i], b = ms[j];
    const fa = normN(a.firstName), fb = normN(b.firstName), la = normN(a.lastName), lb = normN(b.lastName);
    const sameBirth = a.birthDate && a.birthDate === b.birthDate, diffBirth = a.birthDate && b.birthDate && a.birthDate !== b.birthDate;
    if (diffBirth) continue;
    // Zwillinge (gleicher Nachname + Geburtstag, anderer Vorname) bewusst nicht melden
    if ((likeName(la, lb) && likeName(fa, fb)) || (sameBirth && likeName(fa, fb)))
      if (!ign.has([a.id, b.id].sort().join('|'))) out.push([a, b]);
  }
  return out;
}
function memSummary(m) {
  const cs = currentEnrollments(m).map(e => courseLabel(course(e.courseId))).join(', ') || 'kein Kurs';
  const att = db.sessions.filter(s => s.att[m.id] === 'a').length;
  const ex = db.examentries.filter(e => e.memberId === m.id).length;
  return `<b>${esc(fullName(m))}</b><br><span class="muted">${m.birthDate ? fmt(m.birthDate) + ' · ' : ''}${esc(cs)} · ${att}× anwesend${ex ? ` · ${ex} Prüfungsanmeldung${ex > 1 ? 'en' : ''}` : ''}${m.grade ? ' · ' + esc(gradeName(m.grade)) : ''}</span>`;
}
function mergeDialog(aId, bId) {
  const a = member(aId); if (!a) return;
  const others = db.members.filter(m => m.id !== aId).sort(byName);
  openDialog(`<h2>Doppelte zusammenführen</h2>
    <p class="muted" style="margin:0">Alles aus dem einen Eintrag (Kurse, Anwesenheiten, Prüfungsanmeldungen, Warteliste, fehlende Angaben) wird in den anderen übernommen. Danach wird der überflüssige Eintrag gelöscht.</p>
    <div class="card" style="margin:0;padding:10px 12px">${memSummary(a)}</div>
    ${bId ? `<div class="card" style="margin:0;padding:10px 12px">${memSummary(member(bId))}</div><input type="hidden" name="other" value="${bId}">`
      : `<label class="f">Ist dieselbe Person wie<select name="other" required><option value="">– bitte wählen –</option>${others.map(m => `<option value="${m.id}">${esc(fullName(m))}${m.birthDate ? ' (' + fmt(m.birthDate) + ')' : ''}</option>`).join('')}</select></label>`}
    <label class="f">Welcher Name ist richtig?<select name="keep"><option value="a">${esc(fullName(a))}</option><option value="b">${bId ? esc(fullName(member(bId))) : 'der ausgewählte Eintrag'}</option></select></label>
    <div class="acts">${bId ? '<button class="btn" value="notdup" formnovalidate>Keine Doppelten</button><span class="grow"></span>' : ''}<button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Zusammenführen</button></div>`,
  (d, act) => {
    const other = d.other || bId;
    if (act === 'notdup') {
      let rec = db.settings.find(x => x.id === 'main'); if (!rec) { rec = { id: 'main' }; db.settings.push(rec); }
      rec.notDup = [...(rec.notDup || []), [aId, other].sort().join('|')]; toast('Wird nicht mehr als doppelt angezeigt'); return;
    }
    if (!other) { say('Bitte den zweiten Eintrag wählen.'); return false; }
    const [keep, drop] = d.keep === 'b' ? [member(other), a] : [a, member(other)];
    mergeMembers(drop.id, keep.id);
    toast(`Zusammengeführt: ${fullName(keep)}`);
  });
}
function mergeMembers(srcId, dstId) {
  const src = member(srcId), dst = member(dstId);
  // Kurse: doppelte Kurszuordnungen vereinen (früherer Beginn, offenes Ende gewinnt)
  for (const e of db.enrollments.filter(x => x.memberId === srcId)) {
    const twin = db.enrollments.find(x => x.memberId === dstId && x.courseId === e.courseId && x.from <= (e.to || '9999') && (x.to || '9999') >= e.from);
    const PH = '2000-01-01'; // Platzhalter aus dem Import (Beginn unbekannt) verdrängt nie ein echtes Datum
    if (twin) { if (twin.from === PH || (e.from !== PH && e.from < twin.from)) twin.from = e.from; if (!e.to || (twin.to && e.to > twin.to)) { twin.to = e.to; if (!e.to) { delete twin.cancelledOn; delete twin.cancelReason; } } db.enrollments = db.enrollments.filter(x => x !== e); }
    else e.memberId = dstId;
  }
  // Anwesenheit: Haken übernehmen, wo der andere Eintrag keinen hat
  for (const s of db.sessions) if (s.att[srcId]) { if (!s.att[dstId] || s.att[srcId] === 'a') s.att[dstId] = s.att[srcId]; delete s.att[srcId]; }
  db.waitlist.forEach(w => { if (w.memberId === srcId) w.memberId = dstId; });
  for (const e of db.examentries.filter(x => x.memberId === srcId)) {
    const twin = db.examentries.find(x => x.memberId === dstId && x.examId === e.examId);
    if (twin) { for (const k of ['target', 'group', 'beltLength', 'result']) if (!twin[k] && e[k]) twin[k] = e[k]; twin.paid = twin.paid || e.paid; twin.ok = twin.ok || e.ok; db.examentries = db.examentries.filter(x => x !== e); }
    else e.memberId = dstId;
  }
  // Angaben: Fehlendes ergänzen, Notizen zusammenfassen
  for (const k of ['phone', 'email', 'birthDate', 'grade', 'beltLength', 'cancelledOn', 'cancelReason', 'left']) if (!dst[k] && src[k]) dst[k] = src[k];
  if (src.hasPass) dst.hasPass = true;
  if (src.lastExam && (!dst.lastExam || src.lastExam > dst.lastExam)) dst.lastExam = src.lastExam;
  if (src.joined && (!dst.joined || src.joined < dst.joined)) dst.joined = src.joined;
  if (src.note && src.note !== dst.note) dst.note = [dst.note, src.note].filter(Boolean).join(' · ');
  if (dst.guest && !src.guest) dst.guest = false;
  db.members = db.members.filter(x => x.id !== srcId);
}

// ---------- Gürtel und Prüfungen ----------
// Reihenfolge nach dem Prüfungsprogramm (Kinder): Spitze und Streifen sind eigene Stufen.
// codes = Schreibweisen, die beim Import erkannt werden (z. B. aus der Prüfungsliste).
const GRADES = [
  // Reihenfolge und Bezeichnung nach der Prüfungsordnung (PO Ju-Jutsu). k = interner Schlüssel (bleibt gleich),
  // x = Kürzel in der bisherigen Excel-Prüfungsliste, desc = Gurtbeschreibung (Tooltip), codes = beim Import erkannte Schreibweisen
  { k: 'weiss', name: 'Weißgurt', desc: 'Weiß', c1: '#ffffff', codes: ['w', 'weiß', 'weiss', 'weißgurt', 'weissgurt'] },
  { k: 'gelb-spitze', name: '6.1 Kyu', x: 'WG Spitze', desc: 'Weiß mit gelber Spitze', c1: '#ffffff', c2: '#e3b000', s: 'tip', codes: ['6.1 kyu', '6.1', 'wg spitze', 'gelbe spitze', 'gs'] },
  { k: 'gelb-streifen', name: '6.2 Kyu', x: 'WG', desc: 'Weiß mit gelbem Streifen', c1: '#ffffff', c2: '#e3b000', s: 'stripe', codes: ['6.2 kyu', '6.2', 'wg', 'gelber streifen', 'weiß-gelb', 'weiss-gelb', 'weißgelb'] },
  { k: 'gelb', name: '5. Kyu', x: 'G', desc: 'Gelb', c1: '#e3b000', codes: ['5. kyu', '5 kyu', '5.kyu', 'g', 'gelb', 'gelbgurt'] },
  { k: 'orange-spitze', name: '5.1 Kyu', x: 'GO Spitze', desc: 'Gelb mit oranger Spitze', c1: '#e3b000', c2: '#e8731a', s: 'tip', codes: ['5.1 kyu', '5.1', 'go spitze', 'orange spitze'] },
  { k: 'orange-streifen', name: '5.2 Kyu', x: 'GO', desc: 'Gelb mit orangem Streifen', c1: '#e3b000', c2: '#e8731a', s: 'stripe', codes: ['5.2 kyu', '5.2', 'go', 'oranger streifen', 'gelb-orange'] },
  { k: 'orange', name: '4. Kyu', x: 'O', desc: 'Orange', c1: '#e8731a', codes: ['4. kyu', '4 kyu', '4.kyu', 'o', 'orange', 'orangegurt'] },
  { k: 'gruen-streifen', name: '4.1 Kyu', x: 'OG', desc: 'Orange mit grünem Streifen', c1: '#e8731a', c2: '#2e8b3e', s: 'stripe', codes: ['4.1 kyu', '4.1', 'og', 'grüner streifen', 'orange-grün'] },
  { k: 'gruen', name: '3. Kyu', x: 'Gr', desc: 'Grün', c1: '#2e8b3e', codes: ['3. kyu', '3 kyu', '3.kyu', 'gr', 'grün', 'gruen', 'grüngurt'] },
  { k: 'blau-streifen', name: '3.1 Kyu', desc: 'Grün mit blauem Streifen', c1: '#2e8b3e', c2: '#2457b3', s: 'stripe', codes: ['3.1 kyu', '3.1', 'gb', 'blauer streifen', 'grün-blau'] },
  { k: 'blau', name: '2. Kyu', x: 'B', desc: 'Blau', c1: '#2457b3', codes: ['2. kyu', '2 kyu', '2.kyu', 'b', 'bl', 'blau', 'blaugurt'] },
  { k: 'braun-streifen', name: '2.1 Kyu', desc: 'Blau mit braunem Streifen', c1: '#2457b3', c2: '#7a4a24', s: 'stripe', codes: ['2.1 kyu', '2.1', 'bbr', 'brauner streifen', 'blau-braun'] },
  { k: 'braun', name: '1. Kyu', x: 'Br', desc: 'Braun', c1: '#7a4a24', codes: ['1. kyu', '1 kyu', '1.kyu', 'br', 'braun', 'braungurt'] },
  { k: 'schwarz', name: '1. Dan', desc: 'Schwarz', c1: '#111111', dan: 1, codes: ['1. dan', '1 dan', '1.dan', 's', 'schwarz', 'schwarzgurt'] },
  ...[2, 3, 4, 5].map(n => ({ k: 'dan' + n, name: `${n}. Dan`, desc: `Schwarz, ${n}. Dan`, c1: '#111111', dan: n, codes: [`${n}. dan`, `${n} dan`, `${n}.dan`] }))
];
const grade = k => GRADES.find(g => g.k === k);
const gradeName = k => (grade(k) || {}).name || k || '–';
const gradeShort = k => { const g = grade(k); return g ? g.x || g.name : k; }; // für den Export im Aufbau der Excel-Liste
const nextGrade = k => { const i = GRADES.findIndex(g => g.k === k); return i >= 0 && i < GRADES.length - 1 ? GRADES[i + 1].k : (k ? '' : GRADES[1].k); };
const prevGrade = k => { const i = GRADES.findIndex(g => g.k === k); return i > 0 ? GRADES[i - 1].k : ''; };
function gradeFromText(t) {
  const n = String(t || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!n) return '';
  const g = GRADES.find(g => g.codes.includes(n) || g.name.toLowerCase() === n || g.k === n);
  return g ? g.k : null;
}
function beltHtml(k, label) {
  const g = grade(k); if (!g) return '';
  // Spitze: Farbe am linken Ende; Streifen: Band in der Mitte; Dan: weiße Streifen links (Anzahl = Dan)
  const bg = g.s === 'tip' ? `linear-gradient(90deg,${g.c2} 0 26%,${g.c1} 26%)` : g.s === 'stripe' ? `linear-gradient(90deg,${g.c1} 0 40%,${g.c2} 40% 60%,${g.c1} 60%)`
    : g.dan ? `repeating-linear-gradient(90deg,#fff 0 2px,${g.c1} 2px 5px) 3px 0/${g.dan * 5}px 100% no-repeat,${g.c1}` : g.c1;
  const bar = `<span class="belt" style="background:${bg}" title="${esc(g.name + ' – ' + (g.desc || ''))}"></span>`;
  return label ? `<span class="beltlbl">${bar}<span class="beltname">${esc(g.name)}</span></span>` : bar; // Balken + Bezeichnung bleiben in einer Zeile
}
const cfg = () => Object.assign({ readyMonths: 6, readyPct: 60, awayWeeks: 4, holidays: [], feiertage: true }, db.settings.find(x => x.id === 'main') || {});
function settingsRec() { let r = db.settings.find(x => x.id === 'main'); if (!r) { r = { id: 'main' }; db.settings.push(r); } return r; }

// ---------- Ferien und Feiertage ----------
function holidayCard() {
  const cf = cfg(), hs = [...(cf.holidays || [])].map((h, i) => ({ ...h, i })).sort((a, b) => a.from.localeCompare(b.from));
  const days = h => daysBetween(h.from, h.to) + 1, t = today();
  const now = hs.find(h => h.from <= t && h.to >= t), next = hs.find(h => h.from > t);
  const sub = `${hs.length} Ferientermine${now ? ` · jetzt: ${esc(now.name)} bis ${fmt(now.to)}` : next ? ` · nächste: ${esc(next.name)} ab ${fmt(next.from)}` : ''}`;
  let lastY = '';
  return `<div class="card" style="padding:0;border:0;box-shadow:none;background:none">${sec('hol', `Ferien und Feiertage <span class="muted secsub">${sub}</span>`, `
    <p style="margin-top:0">An diesen Tagen finden keine Kurse statt: kein Abhaken nötig, keine Wertung als „fehlt“ oder „länger nicht da“, und in der Auswertung zählen sie nicht als geplanter Termin.</p>
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:10px"><input type="checkbox" data-act="holFt" ${cf.feiertage ? 'checked' : ''} style="min-height:auto;width:22px;height:22px"> Gesetzliche Feiertage in Hamburg (werden automatisch berechnet)</label>
    <div class="bar"><button class="btn pri" data-act="holTpl">Hamburger Ferien 2026–2030 eintragen</button><button class="btn" data-act="holLoad">Online laden (weitere Jahre)</button>
      <span class="muted">Hinterlegt laut schulferien.org; „Online laden“ holt die Termine aus der OpenHolidays-Datenbank.</span></div>
    ${hs.length ? `<div class="tw"><table><thead><tr><th>Ferien</th><th>von</th><th>bis</th><th class="n">Tage</th><th></th></tr></thead><tbody>
      ${hs.map(h => (h.from.slice(0, 4) !== lastY ? `<tr><td colspan="5" class="grp">${lastY = h.from.slice(0, 4)}</td></tr>` : '') + `<tr><td>${esc(h.name || 'Ferien')}</td><td>${fmt(h.from)}</td><td>${fmt(h.to)}</td><td class="n">${days(h)}</td><td style="text-align:right"><button class="btn sm bad" data-act="holDel" data-i="${h.i}">Löschen</button></td></tr>`).join('')}
    </tbody></table></div>` : '<p class="muted">Noch keine Ferien eingetragen.</p>'}
    <div class="row" style="grid-template-columns:2fr 1fr 1fr auto;align-items:end"><label class="f">Bezeichnung<input id="holName" placeholder="z. B. Herbstferien"></label>
      <label class="f">von<input id="holFrom" type="date"></label><label class="f">bis<input id="holTo" type="date"></label><button class="btn" data-act="holAdd">Hinzufügen</button></div>`, false)}</div>`;
}
// Hamburger Schulferien laut schulferien.org (Herbst und Weihnachten 2026 auch laut hamburg.de). Neue Jahre hier ergänzen.
// Stand: Herbst- und Weihnachtsferien 2030 sowie 2031 waren noch nicht veröffentlicht.
const HH_FERIEN = [
  ['Halbjahrespause', '2026-01-30', '2026-01-30'], ['Frühjahrsferien', '2026-03-02', '2026-03-13'], ['Pfingstferien', '2026-05-11', '2026-05-15'],
  ['Sommerferien', '2026-07-09', '2026-08-19'], ['Herbstferien', '2026-10-19', '2026-10-30'], ['Weihnachtsferien', '2026-12-21', '2027-01-01'],
  ['Halbjahrespause', '2027-01-29', '2027-01-29'], ['Frühjahrsferien', '2027-03-01', '2027-03-12'], ['Pfingstferien', '2027-05-07', '2027-05-15'],
  ['Sommerferien', '2027-07-01', '2027-08-11'], ['Herbstferien', '2027-10-11', '2027-10-22'], ['Weihnachtsferien', '2027-12-20', '2027-12-31'],
  ['Halbjahrespause', '2028-01-28', '2028-01-28'], ['Frühjahrsferien', '2028-03-06', '2028-03-17'], ['Pfingstferien', '2028-05-22', '2028-05-26'],
  ['Sommerferien', '2028-07-03', '2028-08-11'], ['Herbstferien', '2028-10-02', '2028-10-13'], ['Beweglicher Ferientag', '2028-10-30', '2028-10-30'], ['Weihnachtsferien', '2028-12-18', '2028-12-31'],
  ['Halbjahrespause', '2029-02-02', '2029-02-02'], ['Frühjahrsferien', '2029-03-05', '2029-03-16'], ['Pfingstferien', '2029-05-11', '2029-05-18'],
  ['Sommerferien', '2029-07-02', '2029-08-10'], ['Herbstferien', '2029-10-01', '2029-10-12'], ['Weihnachtsferien', '2029-12-21', '2030-01-04'],
  ['Halbjahrespause', '2030-02-01', '2030-02-01'], ['Frühjahrsferien', '2030-03-04', '2030-03-15'], ['Pfingstferien', '2030-05-20', '2030-05-24'], ['Beweglicher Ferientag', '2030-05-31', '2030-05-31'],
  ['Sommerferien', '2030-07-04', '2030-08-14']
].map(([name, from, to]) => ({ name, from, to, src: 'vorlage' }));
async function holTemplate() {
  if (!(await ask(`Hamburger Schulferien 2026 bis Sommer 2030 eintragen?\n\n${HH_FERIEN.map(h => `${h.name}: ${fmt(h.from)}${h.to !== h.from ? ' – ' + fmt(h.to) : ''}`).join('\n')}\n\nQuelle: schulferien.org. Herbst- und Weihnachtsferien 2030 und alles ab 2031 sind noch nicht veröffentlicht. Bisher geladene Termine werden ersetzt, selbst eingetragene bleiben.`, { ok: 'Eintragen' }))) return;
  const r = settingsRec(); r.holidays = [...(r.holidays || []).filter(h => h.src !== 'openholidays' && h.src !== 'vorlage'), ...HH_FERIEN];
  save(); render(); toast(`${HH_FERIEN.length} Ferientermine eingetragen`);
}
function holAdd() {
  const name = $('#holName').value.trim() || 'Ferien', from = $('#holFrom').value, to = $('#holTo').value || from;
  if (!from) { say('Bitte das Datum „von“ angeben.'); return; }
  if (to < from) { say('„bis“ liegt vor „von“.'); return; }
  const r = settingsRec(); r.holidays = [...(r.holidays || []), { name, from, to, src: 'hand' }];
  save(); render(); toast('Ferien eingetragen');
}
// Schulferien Hamburg aus der OpenHolidays-Datenbank (öffentlicher Dienst, Abruf auf dem Gerät)
async function loadHolidays() {
  const y = +today().slice(0, 4), from = `${y - 1}-01-01`, to = `${y + 2}-12-31`;
  const url = `https://openholidaysapi.org/SchoolHolidays?countryIsoCode=DE&subdivisionCode=DE-HH&languageIsoCode=DE&validFrom=${from}&validTo=${to}`;
  let list;
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 15000);
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } }); clearTimeout(tm);
    if (!res.ok) throw new Error('Antwort ' + res.status);
    const data = await res.json();
    list = data.map(h => ({ name: ((h.name || []).find(n => /^de/i.test(n.language)) || (h.name || [])[0] || {}).text || 'Ferien', from: String(h.startDate).slice(0, 10), to: String(h.endDate).slice(0, 10), src: 'openholidays' }))
      .filter(h => /^\d{4}-\d\d-\d\d$/.test(h.from) && /^\d{4}-\d\d-\d\d$/.test(h.to) && h.to >= h.from).sort((a, b) => a.from.localeCompare(b.from));
  } catch (e) {
    if (await ask(`Die Ferien konnten nicht online geladen werden (${e.name === 'AbortError' ? 'keine Antwort' : e.message}).\n\nStattdessen die hinterlegten Hamburger Ferien (2026 bis Sommer 2030) verwenden?`, { ok: 'Hinterlegte verwenden' })) holTemplate();
    return;
  }
  if (!list.length) { say('Der Dienst hat keine Ferientermine für Hamburg geliefert. Bitte von Hand eintragen.'); return; }
  const ok = await ask(`Gefunden für Hamburg ${y - 1}–${y + 2}:\n\n${list.map(h => `${h.name}: ${fmt(h.from)} – ${fmt(h.to)}`).join('\n')}\n\nBitte mit hamburg.de vergleichen. Übernehmen? Bisher geladene Termine werden ersetzt, selbst eingetragene bleiben.`, { ok: 'Übernehmen' });
  if (!ok) return;
  const r = settingsRec(); r.holidays = [...(r.holidays || []).filter(h => h.src !== 'openholidays' && h.src !== 'vorlage'), ...list];
  save(); render(); toast(`${list.length} Ferientermine übernommen`);
}

// Ostersonntag (Gauß/Meeus) – Grundlage der beweglichen Feiertage
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${pad(mo)}-${pad(da)}`;
}
// Gesetzliche Feiertage in Hamburg
function feiertageHH(y) {
  const o = easter(y);
  return [[`${y}-01-01`, 'Neujahr'], [addDays(o, -2), 'Karfreitag'], [addDays(o, 1), 'Ostermontag'], [`${y}-05-01`, 'Tag der Arbeit'], [addDays(o, 39), 'Christi Himmelfahrt'],
    [addDays(o, 50), 'Pfingstmontag'], [`${y}-10-03`, 'Tag der Deutschen Einheit'], [`${y}-10-31`, 'Reformationstag'], [`${y}-12-25`, '1. Weihnachtstag'], [`${y}-12-26`, '2. Weihnachtstag']];
}
let holCache = { key: '', map: null };
// Ferien- oder Feiertagsname für ein Datum ('' = normaler Kurstag)
function holidayOn(d) {
  const cf = cfg(), key = JSON.stringify([cf.holidays, cf.feiertage]);
  if (holCache.key !== key) {
    const map = new Map();
    if (cf.feiertage) for (let y = 2020; y <= 2040; y++) for (const [dt, n] of feiertageHH(y)) map.set(dt, n);
    for (const h of cf.holidays || []) for (let x = h.from; x && x <= h.to; x = addDays(x, 1)) map.set(x, h.name || 'Ferien');
    holCache = { key, map };
  }
  return holCache.map.get(d) || '';
}
// Geplante Kurstage im Zeitraum (Wochentag des Kurses, ohne Ferien/Feiertage)
function plannedDates(c, s, e) {
  if (c.day === '' || c.day == null) return [];
  const out = [];
  for (let d = s; d <= e; d = addDays(d, 1)) if (weekday(d) === +c.day && !holidayOn(d)) out.push(d);
  return out;
}
// Tage seit einem Datum, ohne Ferien und Feiertage
const openDaysSince = (from, to) => { let n = 0; for (let d = addDays(from, 1); d <= to; d = addDays(d, 1)) if (!holidayOn(d)) n++; return n; };
function saveCfg() {
  const v = { readyMonths: +$('#cfMonths').value || 0, readyPct: Math.min(100, +$('#cfPct').value || 0), awayWeeks: Math.max(1, +$('#cfAway').value || 4) };
  const rec = db.settings.find(x => x.id === 'main');
  if (rec) Object.assign(rec, v); else db.settings.push({ id: 'main', ...v });
  save(); render(); toast('Einstellungen gespeichert');
}
const addMonths = (d, n) => { const x = new Date(d + 'T12:00'); const day = x.getDate(); x.setDate(1); x.setMonth(x.getMonth() + n); x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate())); return iso(x); };
const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5);
const examCourses = () => activeCourses().filter(c => c.exams);
const exam = id => db.exams.find(x => x.id === id);
const inExamCourse = m => currentEnrollments(m).some(e => (course(e.courseId) || {}).exams);
// Wer in einem Prüfungskurs ist und keinen Gurt eingetragen hat, trägt Weiß (erster Gurt, ohne Prüfung)
const gradeOf = m => m.grade || (inExamCourse(m) ? 'weiss' : '');
// Trainingsbeginn im Prüfungskurs (Import-Platzhalter 01.01.2000 zählt nicht)
const examStart = m => db.enrollments.filter(e => e.memberId === m.id && (course(e.courseId) || {}).exams && e.from !== '2000-01-01').map(e => e.from).sort()[0] || (m.joined || '');
// Bereitschaft für die nächste Prüfung: Abstand zur letzten Prüfung, Anwesenheit seitdem, zuletzt da
function examInfo(m) {
  const cf = cfg(), t = today();
  const cids = new Set(db.courses.filter(c => c.exams).map(c => c.id));
  const passed = db.examentries.filter(e => e.memberId === m.id && e.result === 'bestanden').map(e => (exam(e.examId) || {}).date).filter(Boolean);
  const last = [m.lastExam, ...passed].filter(Boolean).sort().pop() || '';
  // Weißgurt ohne Prüfung: Wartezeit zählt ab Trainingsbeginn
  const white = !last && gradeOf(m) === 'weiss';
  const start = white ? examStart(m) : '';
  const base = last || start;
  const readyOn = base ? addMonths(base, cf.readyMonths) : '';
  const from = base || addMonths(t, -cf.readyMonths);
  let exp = 0, a = 0, lastSeen = '';
  for (const s of db.sessions) {
    if (!cids.has(s.courseId) || s.date > t) continue;
    const v = s.att[m.id];
    if (v === 'a' && s.date > lastSeen) lastSeen = s.date;
    if (s.date < from) continue;
    const enrolled = db.enrollments.some(e => e.memberId === m.id && e.courseId === s.courseId && enrActive(e, s.date));
    // An Ferien-/Feiertagen zählt nur, wer da war – Fehlen schadet dort nicht
    if (v || (enrolled && !holidayOn(s.date))) { exp++; if (v === 'a') a++; }
  }
  const pct = exp ? Math.round(100 * a / exp) : null;
  const awayDays = lastSeen ? openDaysSince(lastSeen, t) : 0; // Ferien und Feiertage zählen nicht mit
  const away = lastSeen ? awayDays > cf.awayWeeks * 7 : exp > 0;
  const next = nextGrade(gradeOf(m));
  let state, label;
  if (!next) { state = 'max'; label = 'höchster Gurt erreicht'; }
  else if (readyOn && readyOn > t) { state = 'wait'; label = `ab ${fmt(readyOn)}`; }
  else if (pct != null && pct < cf.readyPct) { state = 'train'; label = `nur ${pct} % Training`; }
  else if (!base) { state = 'unknown'; label = white ? 'Trainingsbeginn fehlt' : 'letzte Prüfung fehlt'; }
  else { state = 'ready'; label = 'bereit'; }
  return { awayDays, last, start, white, readyOn, exp, a, pct, lastSeen, away, next, state, label };
}
// Ein-/ausgeklappte Bereiche merken (nur auf diesem Gerät)
const SECKEY = KEY + '.bereiche';
const secOpen = (k, dflt = true) => { try { const v = JSON.parse(localStorage.getItem(SECKEY) || '{}')[k]; return v == null ? dflt : v; } catch (e) { return dflt; } };
document.addEventListener('toggle', e => {
  const d = e.target; if (!d.matches || !d.matches('details[data-sec]')) return;
  try { const o = JSON.parse(localStorage.getItem(SECKEY) || '{}'); o[d.dataset.sec] = d.open; localStorage.setItem(SECKEY, JSON.stringify(o)); } catch (err) { /* egal */ }
}, true);
const sec = (k, title, body, dflt = true) => `<details class="sec" data-sec="${k}" ${secOpen(k, dflt) ? 'open' : ''}><summary>${title}</summary><div class="secbody">${body}</div></details>`;

function viewExam() {
  const ecs = examCourses();
  let h = `<h2>Prüfungen</h2>`;
  if (!ecs.length) return h + `<div class="empty">Noch kein Kurs mit Gürtelprüfungen.<br>Unter <b>Kurse → Bearbeiten</b> bei den Ju-Jutsu-Kursen „Kurs mit Gürtelprüfungen“ anhaken.<br><br><button class="btn pri" data-act="go" data-tab="crs">Zu den Kursen</button></div>`;
  const cf = cfg();
  const exs = [...db.exams].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  if (ui.examId && !exam(ui.examId)) ui.examId = '';
  const ex = exam(ui.examId);
  const entries = ex ? db.examentries.filter(e => e.examId === ex.id && member(e.memberId)) : [];
  const entryOf = mid => entries.find(e => e.memberId === mid);
  // Leiste: Prüfung wählen, neue Prüfung, Prüfungsprogramm
  h += `<div class="bar">
    <select id="examSel"><option value="">– Prüfung wählen –</option>${exs.map(x => `<option value="${x.id}" ${x.id === ui.examId ? 'selected' : ''}>${esc(x.name)} · ${fmt(x.date)}</option>`).join('')}</select>
    ${ex ? '<button class="btn" data-act="examEdit">Bearbeiten</button>' : ''}<button class="btn pri" data-act="examNew">+ Neue Prüfung</button>
    <span class="grow"></span>
    ${db.docs.length ? db.docs.map(x => `<button class="btn" data-act="docOpen" data-id="${x.id}">${esc(x.name.replace(/\.pdf$/i, '').replace(/_/g, ' '))}</button>`).join('') : '<button class="btn" data-act="go" data-tab="dat">Prüfungsprogramm hinzufügen</button>'}
  </div>`;
  // Prüflinge
  const ms = db.members.filter(m => !m.guest && currentEnrollments(m).some(e => (course(e.courseId) || {}).exams && (!ui.examCourse || e.courseId === ui.examCourse))).sort(byFirst);
  const infos = ms.map(m => ({ m, i: examInfo(m) }));
  const shown = infos.filter(({ i }) => !ui.examFilter || (ui.examFilter === 'ready' && i.state === 'ready') || (ui.examFilter === 'notready' && i.state !== 'ready') || (ui.examFilter === 'away' && i.away));
  const cnt = k => infos.filter(x => x.i.state === k).length;
  let pl = `<div class="bar">
    <select id="examCourse"><option value="">Alle Prüfungskurse</option>${ecs.map(c => `<option value="${c.id}" ${ui.examCourse === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
    <select id="examFilter">${[['', 'Alle'], ['ready', 'Nur bereite'], ['notready', 'Noch nicht bereit'], ['away', 'Länger nicht da']].map(([k, l]) => `<option value="${k}" ${ui.examFilter === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <span class="muted">Bereit = mind. ${cf.readyMonths} Monate seit der letzten Prüfung und mind. ${cf.readyPct} % Anwesenheit seitdem.${ex ? '' : ' Zum Anmelden oben eine Prüfung wählen.'}</span></div>`;
  if (!shown.length) pl += `<div class="empty">Keine passenden Prüflinge.</div>`;
  else pl += `<div class="tw"><table class="exl"><thead><tr><th>Name</th><th>Gurt → nächster</th><th>Letzte Prüfung</th><th>Training seitdem</th><th>Status</th><th>Länge / Pass</th><th class="noprint"></th></tr></thead><tbody>
    ${shown.map(({ m, i }) => { const en = entryOf(m.id); return `<tr>
      <td><b>${esc(firstLast(m))}</b>${age(m.birthDate) != null ? `<br><span class="muted">${age(m.birthDate)} J.</span>` : ''}</td>
      <td style="white-space:nowrap">${gradeOf(m) ? beltHtml(gradeOf(m), true) : '<span class="muted">kein Gurt</span>'}${i.next ? `<br><span style="white-space:nowrap"><span class="muted">→</span> ${beltHtml(i.next, true)}</span>` : ''}</td>
      <td>${i.last ? `${fmt(i.last)}<br><span class="muted">vor ${Math.max(0, Math.round(daysBetween(i.last, today()) / 30.4))} Mon.</span>` : i.white ? `<span class="muted">noch keine</span>${i.start ? `<br><span class="muted">Training seit ${fmt(i.start)}</span>` : '<br><span class="tag warn">Beginn fehlt</span>'}` : '<span class="tag warn">fehlt</span>'}</td>
      <td>${i.exp ? `<b>${i.pct} %</b> <span class="muted">(${i.a} von ${i.exp})</span>` : '–'}<br><span class="muted">zuletzt ${i.lastSeen ? fmt(i.lastSeen) : '–'}</span>${i.away ? `<br><span class="tag warn">${i.lastSeen ? 'seit ' + Math.floor(i.awayDays / 7) + ' Wochen nicht da (ohne Ferien)' : 'nie da'}</span>` : ''}</td>
      <td><span class="tag ${i.state === 'ready' ? 'ok' : i.state === 'wait' || i.state === 'max' ? '' : 'warn'}">${esc(i.label)}</span></td>
      <td style="white-space:nowrap">${m.beltLength ? m.beltLength + ' cm' : '<span class="muted">– cm</span>'}<br>${m.hasPass ? '<span class="muted">Pass ✓</span>' : '<span class="tag warn">Pass fehlt</span>'}</td>
      <td class="noprint acts-cell">${ex && i.next ? (en ? `<button class="btn sm" data-act="entryEdit" data-id="${en.id}" title="Anmeldung bearbeiten">Angemeldet ✓</button>` : `<button class="btn sm ${i.state === 'ready' ? 'pri' : ''}" data-act="examReg" data-id="${m.id}">Anmelden</button>`) : ''}
        <button class="btn sm" data-act="examMem" data-id="${m.id}">Bearbeiten</button></td></tr>`; }).join('')}
    </tbody></table></div>`;
  h += sec('pl', `Prüflinge (${ms.length}) <span class="muted secsub">bereit ${cnt('ready')} · noch warten ${cnt('wait')} · zu wenig Training ${cnt('train')} · länger nicht da ${infos.filter(x => x.i.away).length}</span>`, pl);
  // Gewählte Prüfung: erst Zusammenfassung und Knöpfe, dann Teilnehmer, ganz unten die Gurtbestellung
  if (!ex) return h + (exs.length ? '' : `<p class="muted">Noch keine Prüfung angelegt. Oben „+ Neue Prüfung“.</p>`);
  const sorted = [...entries].sort((a, b) => (a.group || '9').localeCompare(b.group || '9', 'de', { numeric: true }) || byFirst(member(a.memberId), member(b.memberId)));
  const nOk = entries.filter(e => e.ok).length, nPaid = entries.filter(e => e.paid).length, noPass = entries.filter(e => !member(e.memberId).hasPass).length;
  const open = entries.filter(e => e.ok && !e.result).length;
  let pr = `<p style="margin:0 0 8px">${ex.note ? esc(ex.note) + ' · ' : ''}<b>${entries.length}</b> angemeldet · Status ok <b>${nOk}</b> · bezahlt <b>${nPaid}</b>${noPass ? ` · <span class="tag warn">${noPass} ohne Pass</span>` : ''}</p>
    <div class="bar">${ex.date <= today() && open ? `<button class="btn pri" data-act="examPassAll">Alle ${open} mit Status ok als bestanden eintragen</button>` : ex.date > today() && entries.length ? `<span class="muted">Ergebnisse lassen sich ab dem Prüfungstag (${fmt(ex.date)}) eintragen.</span>` : ''}
      <span class="grow"></span><label class="btn">Prüfungsliste importieren<input type="file" accept=".xlsx,.csv" id="examFile" hidden></label><button class="btn" data-act="examExport">Als Excel-Liste (CSV)</button></div>`;
  if (!entries.length) pr += `<p class="muted">Noch niemand angemeldet. In „Prüflinge“ auf „Anmelden“ tippen oder die Prüfungsliste importieren.</p>`;
  else {
    pr += `<div class="tw"><table><thead><tr><th class="n">Gr.</th><th>Name</th><th>Ziel-Gurt</th><th>Pass · bezahlt · Status</th><th>Ergebnis</th><th class="noprint"></th></tr></thead><tbody>
      ${sorted.map(e => { const m = member(e.memberId); return `<tr><td class="n">${esc(e.group || '')}</td><td><b>${esc(firstLast(m))}</b>${age(m.birthDate) != null ? `<br><span class="muted">${age(m.birthDate)} J.</span>` : ''}</td>
        <td style="white-space:nowrap">${grade(e.target) ? beltHtml(e.target, true) : `<span class="tag warn">${esc(e.target || '–')}</span>`}<br><span class="muted">${e.beltLength || m.beltLength ? (e.beltLength || m.beltLength) + ' cm' : 'Länge fehlt'}</span></td>
        <td>${m.hasPass ? '<span class="tag ok">Pass</span>' : '<span class="tag warn">Pass fehlt</span>'} ${e.paid ? '<span class="tag ok">bezahlt</span>' : '<span class="tag warn">nicht bezahlt</span>'} ${e.ok ? '<span class="tag ok">ok</span>' : '<span class="tag">Status offen</span>'}</td>
        <td>${e.result === 'bestanden' ? '<span class="tag ok">bestanden</span>' : e.result ? `<span class="tag bad">${esc(e.result)}</span>` : '–'}</td>
        <td class="noprint acts-cell"><button class="btn sm" data-act="entryEdit" data-id="${e.id}">Bearbeiten</button></td></tr>`; }).join('')}
    </tbody></table></div>`;
    // Gurtbestellung: Ziel-Gurt × Länge
    const lens = [...new Set(entries.map(e => e.beltLength || member(e.memberId).beltLength || 0))].sort((a, b) => a - b);
    const tg = GRADES.filter(g => entries.some(e => e.target === g.k));
    pr += sec('order', 'Gurtbestellung (Ziel-Gurt × Länge)', `<div class="tw"><table><thead><tr><th>Ziel-Gurt</th>${lens.map(l => `<th class="n">${l ? l + ' cm' : 'ohne Länge'}</th>`).join('')}<th class="n">Summe</th></tr></thead><tbody>
      ${tg.map(g => { const es = entries.filter(e => e.target === g.k); return `<tr><td style="white-space:nowrap">${beltHtml(g.k, true)}</td>${lens.map(l => `<td class="n">${es.filter(e => (e.beltLength || member(e.memberId).beltLength || 0) === l).length || ''}</td>`).join('')}<td class="n"><b>${es.length}</b></td></tr>`; }).join('')}
    </tbody></table></div>`);
  }
  h += `<div id="examSec">${sec('ex', `Prüfung: ${esc(ex.name)} · ${fmt(ex.date)}`, pr)}</div>`;
  return h;
}
function examDialog(id) {
  const x = id ? exam(id) : { name: 'Gürtelprüfung', date: '', note: '' };
  openDialog(`<h2>${id ? 'Prüfung bearbeiten' : 'Neue Prüfung'}</h2>
    <label class="f">Bezeichnung<input name="name" value="${esc(x.name)}" required></label>
    <div class="row"><label class="f">Datum<input name="date" type="date" value="${x.date || ''}" required></label><label class="f">Ort / Uhrzeit (optional)<input name="note" value="${esc(x.note || '')}"></label></div>
    <div class="acts">${id ? '<button class="btn bad" value="delete" formnovalidate>Löschen</button><span class="grow"></span>' : ''}<button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  async (d, act) => {
    if (act === 'delete') {
      if (!(await ask('Prüfung mit allen Anmeldungen löschen? Bereits eingetragene Gurte der Mitglieder bleiben.', { ok: 'Löschen', danger: true }))) return false;
      db.examentries = db.examentries.filter(e => e.examId !== id); db.exams = db.exams.filter(e => e.id !== id); ui.examId = ''; return;
    }
    const f = { name: d.name.trim(), date: d.date, note: d.note.trim() };
    if (id) Object.assign(x, f); else { const n = { id: uid(), ...f }; db.exams.push(n); ui.examId = n.id; }
  });
}
function registerExam(mid) {
  const m = member(mid), ex = exam(ui.examId); if (!m || !ex) return;
  if (db.examentries.some(e => e.examId === ex.id && e.memberId === mid)) return;
  db.examentries.push({ id: uid(), examId: ex.id, memberId: mid, target: nextGrade(gradeOf(m)), group: '', beltLength: m.beltLength || '', paid: false, ok: false, registered: true, result: '' });
  save(); render(); toast(`${firstLast(m)} angemeldet`);
}
// Ergebnis „bestanden“ setzt den neuen Gurt und das Prüfungsdatum; zurücknehmen stellt den alten Stand her
function applyResult(e, result) {
  const m = member(e.memberId), ex = exam(e.examId);
  if (e.result !== 'bestanden' && result === 'bestanden') { e.prevGrade = m.grade || ''; e.prevLastExam = m.lastExam || ''; if (grade(e.target)) m.grade = e.target; m.lastExam = ex.date; }
  if (e.result === 'bestanden' && result !== 'bestanden') { m.grade = e.prevGrade ?? m.grade; m.lastExam = e.prevLastExam ?? m.lastExam; }
  e.result = result;
}
function entryDialog(id) {
  const e = db.examentries.find(x => x.id === id); if (!e) return;
  const m = member(e.memberId);
  openDialog(`<h2>${esc(firstLast(m))} – Anmeldung</h2>
    <p class="muted" style="margin:0">Aktueller Gurt: ${gradeOf(m) ? beltHtml(gradeOf(m), true) : '–'}</p>
    <div class="row"><label class="f">Ziel-Gurt<select name="target">${GRADES.map(g => `<option value="${g.k}" ${e.target === g.k ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>
    <label class="f">Prüfungsgruppe<input name="group" value="${esc(e.group || '')}" inputmode="numeric"></label></div>
    <div class="row"><label class="f">Gurtlänge (cm)<input name="beltLength" type="number" min="100" max="400" step="10" value="${e.beltLength || m.beltLength || ''}"></label><span></span></div>
    <div style="display:flex;gap:18px;flex-wrap:wrap">
      ${[['hasPass', 'besitzt einen Pass', m.hasPass], ['paid', 'bezahlt', e.paid], ['ok', 'Status ok (vollständig, darf teilnehmen)', e.ok]].map(([n, l, v]) => `<label style="display:flex;align-items:center;gap:8px"><input type="checkbox" name="${n}" ${v ? 'checked' : ''} style="min-height:auto;width:22px;height:22px"> ${l}</label>`).join('')}</div>
    <label class="f">Ergebnis<select name="result">${[['', 'offen'], ['bestanden', 'bestanden'], ['nicht bestanden', 'nicht bestanden'], ['nicht angetreten', 'nicht angetreten']].map(([v, l]) => `<option value="${v}" ${e.result === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <p class="muted" style="margin:0">„bestanden“ trägt den Ziel-Gurt und das Prüfungsdatum beim Mitglied ein.</p>
    <div class="acts"><button class="btn bad" value="remove" formnovalidate>Abmelden</button><span class="grow"></span><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  (d, act) => {
    if (act === 'remove') { if (e.result === 'bestanden') applyResult(e, ''); db.examentries = db.examentries.filter(x => x !== e); toast('Abgemeldet'); return; }
    Object.assign(e, { target: d.target, group: d.group.trim(), beltLength: d.beltLength ? +d.beltLength : '', paid: !!d.paid, ok: !!d.ok });
    if (d.beltLength) m.beltLength = +d.beltLength;
    m.hasPass = !!d.hasPass;
    applyResult(e, d.result);
    toast('Gespeichert');
  });
}
async function passAll() {
  const es = db.examentries.filter(e => e.examId === ui.examId && e.ok && !e.result && member(e.memberId));
  if (!es.length) return;
  if (!(await ask(`${es.length} Prüflinge mit Status „ok“ als bestanden eintragen? Ihr neuer Gurt und das Prüfungsdatum werden gesetzt. Einzelne lassen sich danach noch ändern.`, { ok: 'Eintragen' }))) return;
  es.forEach(e => applyResult(e, 'bestanden')); save(); render(); toast(`${es.length} × bestanden eingetragen`);
}
function exportExam() {
  const ex = exam(ui.examId); if (!ex) return;
  const yes = v => v ? 'x' : '';
  const rows = db.examentries.filter(e => e.examId === ex.id && member(e.memberId)).map(e => { const m = member(e.memberId); return [m.firstName, m.lastName, m.email, m.phone, fmt(m.birthDate), age(m.birthDate) ?? '', yes(e.registered !== false), m.hasPass ? '+' : '', grade(e.target) ? gradeShort(e.target) : e.target, e.beltLength || m.beltLength || '', e.ok ? 'ok' : '', yes(e.paid), e.group || '']; });
  download(`pruefungsliste_${ex.date}.csv`, toCsv([['Vorname', 'Name', 'Email', 'Telefonnummer', 'Geburtsdatum', 'Alter', 'zur Prüfung angemeldet', 'besitzt einen Pass', 'Ziel-Gurt', 'Größe', 'Status', 'Bezahlt', 'Prüfungsgruppe'], ...rows]), 'text/csv');
}
// Prüfungsliste aus Excel übernehmen (Aufbau wie die bisherige Liste, Name und Vorname müssen gefüllt sein)
async function importExamList(file) {
  const ex = exam(ui.examId); if (!ex) return;
  if (db.sample) { say('Gerade sind Beispieldaten geladen. Bitte zuerst oben „Mit eigenen Daten starten“ tippen, die Kurse anlegen und dann die Prüfungsliste importieren.'); return; }
  let sheets;
  try { sheets = /\.xlsx$/i.test(file.name) ? await readXlsx(file) : [{ name: file.name, rows: parseCsv(await file.text()), fills: [] }]; }
  catch (e) { say('Die Datei konnte nicht gelesen werden (' + e.message + ').'); return; }
  const sh = sheets.find(x => x.rows.slice(0, 10).some(r => r.some(c => /gurt/i.test(c)))) || sheets[0];
  const hi = sh.rows.slice(0, 10).findIndex(r => r.some(c => ['vorname', 'name', 'nachname'].includes(normHead(c))));
  if (hi < 0) { say('Keine Kopfzeile mit „Vorname“ / „Name“ gefunden.'); return; }
  const head = sh.rows[hi].map(normHead);
  const col = test => head.findIndex(test);
  const ci = { first: col(h => h === 'vorname'), last: col(h => ['name', 'nachname', 'familienname'].includes(h)), email: col(h => ['email', 'mail', 'emailadresse'].includes(h)),
    phone: col(h => h.startsWith('telefon') || ['handy', 'mobil'].includes(h)), birth: col(h => h.startsWith('geburt') || h === 'gebdatum'), reg: col(h => h.includes('angemeldet')),
    pass: col(h => h.includes('pass')), target: col(h => h.includes('gurt') && !h.includes('länge')), len: col(h => ['größe', 'groesse', 'gurtlänge', 'länge', 'laenge'].includes(h)),
    status: col(h => h === 'status'), paid: col(h => h.includes('bezahlt')), group: col(h => h.includes('gruppe')) };
  const get = (r, i) => i >= 0 ? String(r[i] ?? '').trim() : '';
  const yes = v => /^(x|\+|ja|j|1|ok|✓|true|wahr)$/i.test(String(v).trim());
  const green = c => /^(ff)?(00b050|92d050|00ff00|c6efce|a9d08e|70ad47|548235)$/i.test(c || '');
  const data = [], noName = [], unknown = new Set();
  sh.rows.slice(hi + 1).forEach((r, i) => {
    if (!r.some(c => String(c).trim())) return;
    const first = get(r, ci.first), last = get(r, ci.last);
    if (!first && !last) { noName.push(i); return; }
    const tRaw = get(r, ci.target), t = gradeFromText(tRaw);
    if (tRaw && t === null) unknown.add(tRaw);
    data.push({ first, last, email: get(r, ci.email), phone: get(r, ci.phone), birthDate: parseDate(get(r, ci.birth)), reg: ci.reg < 0 || yes(get(r, ci.reg)),
      pass: yes(get(r, ci.pass)), target: t || tRaw, len: parseInt(get(r, ci.len)) || '', ok: yes(get(r, ci.status)) || green((sh.fills[hi + 1 + i] || [])[ci.status]), paid: yes(get(r, ci.paid)), group: get(r, ci.group) });
  });
  if (!data.length) { say(`In der Liste stehen keine Namen${noName.length ? ` (${noName.length} Zeilen ohne Vor- und Nachname)` : ''}. Für den Import müssen Vorname und Name ausgefüllt sein.`); return; }
  const ecs = examCourses();
  const found = data.filter(p => db.members.some(m => m.lastName.toLowerCase() === p.last.toLowerCase() && (m.firstName || '').toLowerCase() === p.first.toLowerCase())).length;
  const pick = await choose(`${data.length} Prüflinge in „${sh.name}“ gefunden: ${found} sind schon in der Kursliste, ${data.length - found} kommen neu dazu.${noName.length ? `\n${noName.length} Zeilen ohne Namen werden übersprungen.` : ''}${unknown.size ? `\nUnbekannte Gurt-Kürzel: ${[...unknown].join(', ')} (werden als Text übernommen).` : ''}\n\nNeue Personen eintragen in:`,
    [...ecs.map(c => [c.id, c.name]), ['-', 'keinen Kurs']]);
  if (!pick) return;
  let nNew = 0, nUpd = 0;
  for (const p of data) {
    let m = db.members.find(x => x.lastName.toLowerCase() === p.last.toLowerCase() && (x.firstName || '').toLowerCase() === p.first.toLowerCase());
    if (!m) {
      m = { id: uid(), firstName: p.first, lastName: p.last, phone: p.phone, email: p.email, birthDate: p.birthDate, joined: '', note: '', left: null, cancelledOn: null, cancelReason: '' };
      db.members.push(m); nNew++;
      if (pick !== '-') db.enrollments.push({ id: uid(), memberId: m.id, courseId: pick, from: '2000-01-01', to: null, reason: 'neu' });
    } else nUpd++;
    for (const [k, v] of [['phone', p.phone], ['email', p.email], ['birthDate', p.birthDate]]) if (v && !m[k]) m[k] = v;
    if (p.len) m.beltLength = p.len;
    m.hasPass = p.pass;
    if (!m.grade && grade(p.target)) m.grade = prevGrade(p.target);
    if (!p.reg) continue;
    let e = db.examentries.find(x => x.examId === ex.id && x.memberId === m.id);
    if (!e) { e = { id: uid(), examId: ex.id, memberId: m.id, result: '' }; db.examentries.push(e); }
    Object.assign(e, { target: p.target || nextGrade(m.grade), group: p.group, beltLength: p.len, paid: p.paid, ok: p.ok, registered: true });
  }
  save(); render();
  say(`Import fertig: ${data.filter(p => p.reg).length} Anmeldungen für „${ex.name}“, ${nNew} neue Personen, ${nUpd} vorhandene aktualisiert.`);
}

// ---------- Dokumente (PDF) ----------
async function addDoc(file) {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') { say('Bitte eine PDF-Datei wählen.'); return; }
  if (file.size > 3 * 1024 * 1024) { say('Die Datei ist größer als 3 MB. Bitte eine kleinere PDF verwenden.'); return; }
  const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
  const old = db.docs.find(x => x.name === file.name);
  if (old && !(await ask(`„${file.name}“ gibt es schon. Durch die neue Datei ersetzen?`, { ok: 'Ersetzen' }))) return;
  if (old) Object.assign(old, { data, size: file.size, addedOn: today() });
  else db.docs.push({ id: uid(), name: file.name, mime: 'application/pdf', size: file.size, addedOn: today(), data });
  save(); render(); toast('Dokument gespeichert');
}
let viewer = null;
async function openDoc(id) {
  const d = db.docs.find(x => x.id === id); if (!d) return;
  const v = document.createElement('div');
  v.id = 'viewer';
  v.innerHTML = `<div class="vbar"><b class="grow">${esc(d.name.replace(/\.pdf$/i, ''))}</b><button class="btn sm" data-act="viewerZoom" data-z="-1" aria-label="kleiner">−</button><button class="btn sm" data-act="viewerZoom" data-z="1" aria-label="größer">+</button><button class="btn sm pri" data-act="viewerClose">Schließen</button></div><div class="vpages"><p class="muted" style="padding:20px">Wird geladen …</p></div>`;
  document.body.appendChild(v);
  try {
    const pdfjs = await import('./vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', location.href).href;
    const bytes = Uint8Array.from(atob(d.data), ch => ch.charCodeAt(0));
    const task = pdfjs.getDocument({ data: bytes });
    const pdf = await task.promise;
    if (!document.body.contains(v)) { task.destroy(); return; } // schon geschlossen
    viewer = { el: v, pdf, task, zoom: 1 };
    await drawViewer();
  } catch (e) { v.querySelector('.vpages').innerHTML = `<p style="padding:20px">Das Dokument konnte nicht angezeigt werden (${esc(e.message)}).</p>`; }
}
async function drawViewer() {
  if (!viewer) return;
  const me = viewer;
  const box = viewer.el.querySelector('.vpages');
  const w = Math.max(320, box.clientWidth - 24) * viewer.zoom, dpr = Math.min(window.devicePixelRatio || 1, 3);
  box.innerHTML = '';
  for (let i = 1; i <= viewer.pdf.numPages; i++) {
    if (viewer !== me) return; // inzwischen geschlossen
    const page = await viewer.pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: w / base.width * dpr });
    const cv = document.createElement('canvas');
    cv.width = vp.width; cv.height = vp.height; cv.style.width = w + 'px';
    box.appendChild(cv);
    await page.render({ canvasContext: cv.getContext('2d'), viewport: vp, canvas: cv }).promise;
  }
}
function zoomViewer(dir) { if (!viewer) return; viewer.zoom = Math.min(3, Math.max(1, viewer.zoom + dir * .5)); drawViewer(); }
function closeViewer() {
  const v = $('#viewer'); if (v) v.remove();
  if (viewer) { try { viewer.task.destroy(); } catch (e) { /* egal */ } viewer = null; }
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
  const cs = courseId ? [course(courseId)] : db.courses.filter(c => !c.archived || db.sessions.some(x => x.courseId === c.id && inRange(x.date, s, e)) || db.enrollments.some(x => x.courseId === c.id && x.from <= e && (!x.to || x.to >= s))).sort(courseSort);
  const cids = new Set(cs.map(c => c.id));
  const inScope = m => !courseId || db.enrollments.some(x => x.memberId === m.id && x.courseId === courseId && x.from <= e && (!x.to || x.to >= s));
  const activeAt = d => db.members.filter(m => !m.guest && memberActive(m, d) && (!courseId || enrolledIds(courseId, d).has(m.id))).length;
  const joins = db.members.filter(m => !m.guest && inRange(m.joined, s, e) && inScope(m)).sort((a, b) => a.joined.localeCompare(b.joined));
  const cancels = db.members.filter(m => inRange(m.cancelledOn, s, e) && inScope(m)).sort((a, b) => a.cancelledOn.localeCompare(b.cancelledOn));
  const courseCancels = db.enrollments.filter(x => x.cancelledOn && inRange(x.cancelledOn, s, e) && (!courseId || x.courseId === courseId) && member(x.memberId))
    .map(x => ({ m: member(x.memberId), e: x, c: course(x.courseId) })).sort((a, b) => a.e.cancelledOn.localeCompare(b.e.cancelledOn));
  // Alle Kündigungen in einer Liste: gesamte Mitgliedschaft und einzelne Kurse
  const allCancels = [...cancels.map(m => ({ m, what: 'gesamte Mitgliedschaft', on: m.cancelledOn, to: m.left, why: m.cancelReason || '' })),
    ...courseCancels.map(x => ({ m: x.m, what: 'Kurs ' + courseLabel(x.c), on: x.e.cancelledOn, to: x.e.to, why: x.e.cancelReason || '' }))].sort((a, b) => a.on.localeCompare(b.on));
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
      expected += holidayOn(x.date) ? Object.keys(x.att).length : db.members.filter(m => ids.has(m.id) && memberActive(m, x.date)).length; // Ferien: nur wer da war
    }
    const enrIn = db.enrollments.filter(x => x.courseId === c.id && inRange(x.from, s, e)).length;
    const kc = db.enrollments.filter(x => x.courseId === c.id && x.cancelledOn && inRange(x.cancelledOn, s, e)).length
      + cancels.filter(m => db.enrollments.some(x => x.memberId === m.id && x.courseId === c.id && x.to === m.left && !x.cancelledOn)).length;
    const enrOut = db.enrollments.filter(x => x.courseId === c.id && inRange(x.to, s, e)).length;
    // geplante Kurstage ohne Ferien; Beginn frühestens mit dem ersten erfassten Termin des Kurses
    const first = db.sessions.filter(x => x.courseId === c.id).map(x => x.date).sort()[0];
    const pl = first ? plannedDates(c, s > first ? s : first, e < today() ? e : today()) : [];
    const had = new Set(ss.map(x => x.date));
    const missing = pl.filter(d => !had.has(d));
    return { c, n: ss.length, planned: c.day === '' || c.day == null ? null : pl.length, missing, present, expected, avg: ss.length ? present / ss.length : 0, start: roster(c.id, s).length, end: roster(c.id, e).length, enrIn, enrOut, kc };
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
        if (v || (enrolled && !holidayOn(x.date))) exp++; // Ferien: Fehlen zählt nicht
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
        joins: joins.filter(m => m.joined.startsWith(ym)).length, cancels: allCancels.filter(x => x.on.startsWith(ym)).length });
    }
  }
  const inCourse = x => !courseId || x.courseId === courseId;
  const waitNow = db.waitlist.filter(x => x.status === 'wartet' && inCourse(x)).length;
  const fromWait = db.waitlist.filter(x => x.status === 'aufgenommen' && inRange(x.doneOn, s, e) && inCourse(x));
  return { cs, courseCancels, allCancels, waitNow, fromWait, start: activeAt(s), end: activeAt(e), trials, joins, cancels, leaves, moves, perCourse, rows, months };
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
    <div class="tile"><b>${r.cancels.length}</b><span>Kündigungen der Mitgliedschaft</span></div>
    <div class="tile"><b>${r.courseCancels.length}</b><span>Kündigungen einzelner Kurse</span></div>
    <div class="tile"><b>${r.leaves.length}</b><span>Austritte</span></div>
    <div class="tile"><b>${r.moves.length}</b><span>Kurswechsel</span></div>
    <div class="tile"><b>${r.trials.length}</b><span>Probetrainings, davon ${r.trials.filter(m => !m.guest).length} angemeldet</span></div>
    <div class="tile"><b>${r.fromWait.length}</b><span>von der Warteliste aufgenommen${r.fromWait.length ? `, Ø ${Math.round(r.fromWait.reduce((t, x) => t + (new Date(x.doneOn) - new Date(x.addedOn)) / 6048e5, 0) / r.fromWait.length)} Wochen gewartet` : ''}</span></div>
    <div class="tile"><b>${r.waitNow}</b><span>warten aktuell</span></div>
  </div>
  <h3>Kurse <button class="btn sm noprint" data-act="csv" data-t="courses">CSV</button></h3>
  <div class="tw"><table><thead><tr><th>Kurs</th><th class="n">Teiln. Beginn</th><th class="n">Teiln. Ende</th><th class="n">Zugänge</th><th class="n">Abgänge</th><th class="n">Kündigungen</th><th class="n">Geplant</th><th class="n">Erfasst</th><th class="n">Ø anwesend</th><th class="n">Quote</th></tr></thead><tbody>
  ${r.perCourse.map(p => `<tr><td>${nbTail(p.c.name)}</td><td class="n">${p.start}</td><td class="n">${p.end}</td><td class="n">${p.enrIn}</td><td class="n">${p.enrOut}</td><td class="n">${p.kc}</td><td class="n">${p.planned ?? '–'}</td><td class="n">${p.n}${p.missing.length ? `<br><span class="tag warn" title="${esc(p.missing.map(fmt).join(', '))}">${p.missing.length} nicht erfasst</span>` : ''}</td><td class="n">${p.n ? num1(p.avg) : '–'}</td><td class="n">${pct(p.present, p.expected)}</td></tr>`).join('')}
  </tbody></table></div>`;
  if (r.months.length) h += `<h3>Monatsverlauf (Ø Anwesende je Termin) <button class="btn sm noprint" data-act="csv" data-t="months">CSV</button></h3>
  <div class="tw"><table><thead><tr><th>Monat</th>${r.cs.map(c => `<th class="n">${esc(c.name)}</th>`).join('')}<th class="n">Zugänge</th><th class="n">Kündigungen</th></tr></thead><tbody>
  ${r.months.map(m => `<tr><td>${m.label}</td>${m.cells.map(x => `<td class="n">${x.n ? num1(x.avg) + ` <span class="muted">(${x.n})</span>` : '–'}</td>`).join('')}<td class="n">${m.joins}</td><td class="n">${m.cancels}</td></tr>`).join('')}
  </tbody></table></div>`;
  h += `<h3>Neuzugänge (${r.joins.length})</h3>${r.joins.length ? `<div class="tw"><table><thead><tr><th>Name</th><th>Eintritt</th><th>Kurs</th></tr></thead><tbody>${r.joins.map(m => `<tr><td>${esc(fullName(m))}</td><td>${fmt(m.joined)}</td><td>${db.enrollments.filter(e => e.memberId === m.id && e.reason === 'neu').map(e => esc(courseLabel(course(e.courseId)))).join(', ')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Keine.</p>'}
  <h3>Kündigungen (${r.allCancels.length}) <button class="btn sm noprint" data-act="csv" data-t="cancels">CSV</button></h3>${r.allCancels.length ? `<div class="tw"><table><thead><tr><th>Name</th><th>Was</th><th>Eingegangen</th><th>Zum</th><th>Grund</th></tr></thead><tbody>${r.allCancels.map(x => `<tr><td>${esc(fullName(x.m))}</td><td>${esc(x.what)}</td><td>${fmt(x.on)}</td><td>${fmt(x.to)}</td><td>${esc(x.why)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Keine.</p>'}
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
  if (t === 'courses') download(`kurse_${tag}.csv`, toCsv([['Kurs', 'Teilnehmer Beginn', 'Teilnehmer Ende', 'Zugänge', 'Abgänge', 'Kündigungen', 'Geplant (ohne Ferien)', 'Erfasst', 'Nicht erfasst', 'Ø anwesend', 'Quote %'], ...r.perCourse.map(p => [p.c.name, p.start, p.end, p.enrIn, p.enrOut, p.kc, p.planned ?? '', p.n, p.missing.map(fmt).join(' '), n1(p.avg), p.expected ? Math.round(100 * p.present / p.expected) : ''])]), 'text/csv');
  if (t === 'people') download(`teilnahme_${tag}.csv`, toCsv([['Nachname', 'Vorname', 'Kurs', 'Termine', 'anwesend', 'entschuldigt', 'gefehlt', 'Quote %'], ...r.rows.map(x => [x.m.lastName, x.m.firstName, x.c.name, x.exp, x.a, x.ex, x.f, Math.round(100 * x.a / x.exp)])]), 'text/csv');
  if (t === 'cancels') download(`kuendigungen_${tag}.csv`, toCsv([['Nachname', 'Vorname', 'Was', 'Eingegangen', 'Zum', 'Grund'], ...r.allCancels.map(x => [x.m.lastName, x.m.firstName, x.what, fmt(x.on), fmt(x.to), x.why])]), 'text/csv');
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
  // Hintergrundfarbe je Zellformat (z. B. grün markierter Status)
  const st = await xml('xl/styles.xml'); let xfFill = [];
  if (st) {
    const fills = tags(st, 'fill').map(f => { const fg = f.getElementsByTagName('fgColor')[0]; const pt = f.getElementsByTagName('patternFill')[0]; return pt && pt.getAttribute('patternType') === 'solid' && fg ? (fg.getAttribute('rgb') || (fg.getAttribute('theme') ? 'theme' + fg.getAttribute('theme') : '')) : ''; });
    const cx = st.getElementsByTagName('cellXfs')[0];
    xfFill = cx ? tags(cx, 'xf').map(x => fills[+x.getAttribute('fillId') || 0] || '') : [];
  }
  const out = [];
  for (const sh of tags(wb, 'sheet')) {
    if (sh.getAttribute('state') === 'hidden' || sh.getAttribute('state') === 'veryHidden') continue;
    const target = rels[sh.getAttribute('r:id')] || '';
    const doc = await xml(target.startsWith('/') ? target : 'xl/' + target);
    if (!doc) continue;
    const rows = [], fillRows = [];
    for (const row of tags(doc, 'row')) {
      const r = [], fr = [];
      for (const c of tags(row, 'c')) {
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        const val = t === 's' ? strings[+(v && v.textContent)] : t === 'inlineStr' ? tags(c, 't').map(x => x.textContent).join('') : v ? v.textContent : '';
        r[colIdx(c.getAttribute('r'))] = val ?? '';
        fr[colIdx(c.getAttribute('r'))] = xfFill[+c.getAttribute('s') || 0] || '';
      }
      rows[+row.getAttribute('r') - 1] = Array.from(r, x => x ?? '');
      fillRows[+row.getAttribute('r') - 1] = Array.from(fr, x => x ?? '');
    }
    out.push({ name: sh.getAttribute('name'), rows: Array.from(rows, x => x || []), fills: Array.from(fillRows, x => x || []) });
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
  const lines = [], skipped = []; let nNew = 0, nEnr = 0, nCrs = 0;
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
        const had = db.enrollments.filter(x => x.memberId === m.id && x.courseId === c.id);
        if (had.some(x => !x.to || x.to >= today())) continue;              // ist schon im Kurs
        if (had.length || (m.left && m.left < today())) { skipped.push(`${fullName(m)} (${c.name})`); continue; } // wurde ausgetragen bzw. ist ausgetreten: nicht still wieder eintragen
        db.enrollments.push({ id: uid(), memberId: m.id, courseId: c.id, from: m.joined || p.joined || '2000-01-01', to: m.left || null, reason: 'neu' }); nEnr++; e++;
      }
    }
    lines.push(`✓ ${sh.course || sh.label}: ${sh.people.length} Personen (${a} neu)`);
  }
  save(); render();
  say(`Import fertig\n\n${lines.join('\n')}\n\nGesamt: ${nNew} neue Personen, ${nEnr} Kurszuordnungen, ${nCrs} neue Kurse.${nCrs ? '\n\nBitte unter „Kurse“ Uhrzeit und „Alter bis“ ergänzen.' : ''}${skipped.length ? `\n\nNicht wieder eingetragen, weil früher aus dem Kurs ausgetragen oder ausgetreten (bei Bedarf über „Kurswechsel“ eintragen):\n${skipped.slice(0, 15).join('\n')}${skipped.length > 15 ? '\n…' : ''}` : ''}`);
}

// ---------- Daten ----------
function syncCard() {
  if (sync.on) return `<div class="card"><h3 style="margin-top:0">Abgleich mit dem Rechner</h3>
    <p>Verbunden mit <b>${esc(sync.url)}</b>. Abgeglichen wird automatisch, sobald der Rechner erreichbar ist. Ohne Verbindung wird alles auf diesem Gerät zwischengespeichert.</p>
    <p class="muted">Letzter Abgleich: <b>${sync.last ? new Date(sync.last).toLocaleString('de-DE') : 'noch nie'}</b> · Wartende Änderungen: <b>${pending()}</b>${sync.err ? ` · <span style="color:var(--bad)">${esc(sync.err)}</span>` : ''}</p>
    <div class="bar"><button class="btn pri" data-act="syncNow">Jetzt abgleichen</button><button class="btn" data-act="syncAddr">Adresse ändern</button><button class="btn" data-act="syncOff">Verbindung trennen</button></div></div>`;
  return `<div class="card"><h3 style="margin-top:0">Abgleich mit dem Rechner</h3>
    <p>Läuft auf dem Rechner der Kursliste-Server, liegen die Daten dort und alle Geräte gleichen sich damit ab. Adresse und Zugangscode zeigt das Server-Fenster beim Start an.</p>
    <div class="row"><label class="f">Adresse des Rechners<input id="syncUrl" placeholder="http://192.168.178.20:8765" value="${esc(serverHere ? location.origin : (sync.url || ''))}" autocapitalize="off" autocorrect="off" spellcheck="false" inputmode="url"></label>
    <label class="f">Zugangscode<input id="syncToken" placeholder="ABCD-EFGH-JKLM" autocapitalize="characters" autocorrect="off" spellcheck="false"></label></div>
    <div class="bar" style="margin-top:10px"><button class="btn pri" data-act="syncConnect">Verbinden</button></div></div>`;
}
function viewDat() {
  const kb = Math.round(JSON.stringify(db).length / 1024);
  const cf = cfg();
  return `<h2>Einstellungen <span class="muted" style="font-size:13px;font-weight:400">Version ${APP_VERSION.replace('kursliste-', '')}</span></h2>${syncCard()}
  <div class="card"><h3 style="margin-top:0">Dokumente</h3>
    <p>PDFs wie das Prüfungsprogramm. Sie werden über den Rechner auf alle verbundenen Geräte verteilt und sind auch offline lesbar. Sie liegen nicht im Internet.</p>
    ${db.docs.length ? `<div class="tw"><table><tbody>${[...db.docs].sort((a, b) => a.name.localeCompare(b.name, 'de')).map(x => `<tr><td><b>${esc(x.name)}</b><br><span class="muted">${Math.round(x.size / 1024)} KB · ${fmt(x.addedOn)}</span></td>
      <td style="white-space:nowrap;text-align:right"><button class="btn sm pri" data-act="docOpen" data-id="${x.id}">Öffnen</button> <button class="btn sm bad" data-act="docDel" data-id="${x.id}">Löschen</button></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Noch keine Dokumente.</p>'}
    <div class="bar"><label class="btn">PDF hinzufügen<input type="file" accept="application/pdf,.pdf" id="docFile" hidden></label></div></div>
  ${holidayCard()}
  <div class="card"><h3 style="margin-top:0">Prüfungen</h3>
    <p>Wann gilt jemand als bereit für die nächste Gürtelprüfung?</p>
    <div class="row"><label class="f">Mindestabstand zur letzten Prüfung (Monate)<input id="cfMonths" type="number" min="0" max="36" value="${cf.readyMonths}"></label>
    <label class="f">Mindest-Anwesenheit seitdem (%)<input id="cfPct" type="number" min="0" max="100" value="${cf.readyPct}"></label></div>
    <div class="row" style="margin-top:10px"><label class="f">Hinweis „länger nicht da“ nach (Wochen)<input id="cfAway" type="number" min="1" max="52" value="${cf.awayWeeks}"></label><span></span></div>
    <div class="bar" style="margin-top:10px"><button class="btn pri" data-act="cfSave">Speichern</button></div></div>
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
    <div class="bar"><button class="btn" data-act="exportMembers">Mitgliederliste als CSV</button><button class="btn" data-act="exportWait">Warteliste als CSV</button></div></div>
  <div class="card"><h3 style="margin-top:0">Löschschutz (PIN)</h3>
    ${cfg().pinHash ? `<p>Eine PIN ist festgelegt. Ohne sie lassen sich nicht alle Daten löschen. Sie gilt auf allen verbundenen Geräten.</p>
      <div class="bar"><button class="btn" data-act="pinChange">PIN ändern</button><button class="btn" data-act="pinForgot">PIN vergessen?</button></div>`
      : `<p><b>Noch keine PIN festgelegt.</b> Ohne PIN lässt sich „Alle Daten löschen“ nicht ausführen.</p>
      <div class="bar"><button class="btn pri" data-act="pinSet">PIN festlegen</button></div>`}</div>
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
    ['Seniorengymnastik', 1, '10:00', 'Helga', 60, '', 14], ['Kinderturnen 4–6 J.', 1, '15:30', 'Jana', 4, 6, 12], ['Eltern-Kind-Turnen', 2, '10:00', 'Jana', 1, 3, 10],
    ['Yoga', 3, '19:00', 'Mira', 16, '', 12], ['Rückenfit', 4, '18:00', 'Tobias', 18, '', 12], ['Zumba', 5, '18:30', 'Lea', 14, '', 15], ['Ju-Jutsu Kinder', 3, '16:30', 'Kai', 6, 14, 20]
  ].map(([name, day, time, trainer, ageMin, ageMax, places]) => ({ id: uid(), name, day, time, trainer, ageMin, ageMax, places, archived: false }));
  C[6].exams = true; C[6].group = 'Ju-Jutsu';
  const BIRTH = [['1944-01-01', '1962-12-31'], ['2019-06-01', '2022-12-31'], ['2022-06-01', '2025-06-30'], ['1965-01-01', '2002-12-31'], ['1955-01-01', '1995-12-31'], ['1975-01-01', '2008-12-31'], ['2012-03-01', '2019-12-31']];
  d0.courses = C;
  const FIRST = ['Anna', 'Ben', 'Clara', 'David', 'Emma', 'Felix', 'Greta', 'Hannah', 'Ida', 'Jonas', 'Karla', 'Leon', 'Mia', 'Noah', 'Olivia', 'Paul', 'Rosa', 'Samuel', 'Tilda', 'Uwe', 'Vera', 'Wilhelm', 'Yara', 'Zoe', 'Brigitte', 'Dieter', 'Elke', 'Gerd', 'Heike', 'Karin', 'Monika', 'Petra', 'Renate', 'Sabine', 'Thomas', 'Ursula', 'Lina', 'Mats', 'Nele', 'Ole', 'Pia', 'Theo', 'Ella', 'Finn', 'Luisa', 'Milan', 'Sophie', 'Erik'];
  const LAST = ['Becker', 'Schulz', 'Hoffmann', 'Koch', 'Richter', 'Klein', 'Wolf', 'Neumann', 'Schwarz', 'Zimmermann', 'Braun', 'Krüger', 'Hartmann', 'Lange', 'Werner', 'Krause', 'Lehmann', 'Köhler', 'Maier', 'Huber', 'Kaiser', 'Fuchs', 'Peters', 'Lang', 'Scholz', 'Möller', 'Weiß', 'Jung', 'Hahn', 'Vogel', 'Friedrich', 'Keller', 'Günther', 'Frank', 'Berger', 'Winkler', 'Roth', 'Beck', 'Lorenz', 'Baumann', 'Albrecht', 'Simon', 'Ludwig', 'Böhm', 'Winter', 'Kraus', 'Martin', 'Schuster'];
  const want = [9, 10, 8, 9, 10, 8, 16]; // Teilnehmer je Kurs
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
  const ADULT = [C[3], C[4], C[5]]; // Wechsel und Zusatzkurse nur unter Erwachsenenkursen
  const inAdult = m => d0.enrollments.some(e => e.memberId === m.id && ADULT.includes(course(e.courseId)));
  d0.members.slice(0).filter(m => inAdult(m) && rnd() < .15).forEach(m => {
    const c = pick(ADULT.filter(c => !d0.enrollments.some(e => e.memberId === m.id && e.courseId === c.id)));
    if (!c) return;
    enrol(m, c, randDate(m.joined > '2026-01-01' ? m.joined : '2026-01-01', addDays(end, -5)), 'zusatz');
  });
  const actives = () => d0.members.filter(m => !m.left && !m.guest);
  // Kurswechsel
  for (let k = 0; k < 5; k++) {
    const m = pick(actives().filter(inAdult));
    const e = d0.enrollments.find(x => x.memberId === m.id && !x.to && ADULT.includes(course(x.courseId)));
    if (!e) continue;
    const date = randDate(e.from > '2026-02-01' ? addDays(e.from, 14) : '2026-02-01', addDays(end, -7));
    if (date <= e.from) continue;
    const c = pick(ADULT.filter(c => c.id !== e.courseId && !d0.enrollments.some(x => x.memberId === m.id && x.courseId === c.id && !x.to)));
    if (!c) continue;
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
  // Kurs-Kündigungen: Person bleibt Mitglied, verlässt aber einen Kurs
  for (const m of d0.members.filter(m => !m.left && d0.enrollments.filter(e => e.memberId === m.id && !e.to).length > 1).slice(0, 2)) {
    const e = d0.enrollments.find(x => x.memberId === m.id && !x.to);
    const on = randDate('2026-06-01', addDays(end, -20));
    Object.assign(e, { cancelledOn: on, to: monthEnd(addDays(on, 28)), cancelReason: pick(['Zeitmangel', 'Kurs passt nicht mehr (Alter, Zeit)']) });
  }
  // Termine mit Anwesenheit (Ferien: Ostern, Sommer, Weihnachten fallen aus)
  // Beispiel-Ferien (erfunden, nur für die Beispieldaten)
  d0.settings.push({ id: 'main', holidays: [{ name: 'Weihnachtsferien (Beispiel)', from: '2025-12-22', to: '2026-01-04', src: 'hand' }, { name: 'Osterferien (Beispiel)', from: '2026-03-30', to: '2026-04-10', src: 'hand' },
    { name: 'Sommerferien (Beispiel)', from: '2026-07-20', to: '2026-08-28', src: 'hand' }, { name: 'Weihnachtsferien (Beispiel)', from: '2026-12-21', to: '2027-01-03', src: 'hand' }] });
  const off = d => (d >= '2026-03-30' && d <= '2026-04-10') || (d >= '2026-07-20' && d <= '2026-08-28') || d >= '2026-12-21' || d <= '2026-01-04';
  for (const c of C) {
    for (let d = nextWeekday('2026-01-05', c.day); d <= end; d = addDays(d, 7)) {
      if (off(d) || holidayOn(d) || rnd() < .04) continue;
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
  // Plätze: Eltern-Kind-Turnen genau voll, Kinderturnen mit einem freien Platz
  C[2].places = roster(C[2].id, end).length + d0.enrollments.filter(e => e.courseId === C[2].id && e.from > end).length;
  C[1].places = roster(C[1].id, end).length + 1;
  // Warteliste: erfundene Personen, teils schon Mitglied (Wechselwunsch)
  const WAIT = [[2, 'Lotta', 'Sommer', '2024-03-14', '2026-09-02'], [2, 'Jakob', 'Engel', '2024-11-20', '2026-10-15'], [2, 'Mila', 'Brandt', '2025-01-08', '2026-11-30'],
    [1, 'Henri', 'Pohl', '2021-05-30', '2026-08-20'], [4, 'Bernd', 'Arnold', '1968-02-11', '2026-11-05']];
  for (const [ci, firstName, lastName, birthDate, addedOn] of WAIT) d0.waitlist.push({ id: uid(), courseId: C[ci].id, memberId: null, firstName, lastName, birthDate, phone: '0170 ' + String(1000000 + Math.floor(rnd() * 8999999)), email: '', note: '', addedOn, status: 'wartet' });
  const switcher = roster(C[2].id, end).find(m => age(m.birthDate) >= 3);
  if (switcher) d0.waitlist.push({ id: uid(), courseId: C[1].id, memberId: switcher.id, firstName: switcher.firstName, lastName: switcher.lastName, birthDate: switcher.birthDate, phone: switcher.phone, email: '', note: 'möchte wechseln', addedOn: '2026-10-01', status: 'wartet' });
  d0.waitlist.push({ id: uid(), courseId: C[3].id, memberId: null, firstName: 'Sanne', lastName: 'Kühn', birthDate: '1990-07-07', phone: '', email: '', note: '', addedOn: '2026-03-01', status: 'abgesagt', doneOn: '2026-05-10' });
  // Ju-Jutsu: Gurte, Gurtlängen, letzte Prüfung und eine anstehende Prüfung
  roster(C[6].id, end).forEach((m, i) => {
    const a = age(m.birthDate) || 8;
    m.grade = GRADES[Math.min(8, 1 + Math.floor(rnd() * Math.min(8, a - 4)))].k;
    m.beltLength = a < 9 ? 220 : a < 12 ? 240 : 260;
    m.hasPass = rnd() < .9;
    m.lastExam = rnd() < .85 ? randDate('2025-03-01', '2026-11-15') : '';
  });
  const ex = { id: uid(), name: 'Gürtelprüfung Frühjahr 2027', date: '2027-03-20', note: 'Dojo, 10 Uhr' };
  d0.exams.push(ex);
  roster(C[6].id, end).slice(0, 6).forEach((m, i) => d0.examentries.push({ id: uid(), examId: ex.id, memberId: m.id, target: nextGrade(m.grade) || m.grade, group: String(1 + (i % 3)), beltLength: m.beltLength, paid: i % 2 === 0, ok: i < 3, registered: true, result: '' }));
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
    case 'syncAddr': addrDialog(); break;
    case 'holidayOk': ui.holidayOk[ui.attDate] = true; render(); break;
    case 'holAdd': holAdd(); break;
    case 'holDel': { const r = settingsRec(); r.holidays = (r.holidays || []).filter((_, i) => i !== +b.dataset.i); save(); render(); break; }
    case 'holLoad': loadHolidays(); break;
    case 'holTpl': holTemplate(); break;
    case 'holFt': { const r = settingsRec(); r.feiertage = !cfg().feiertage; save(); render(); break; }
    case 'syncConnect': connect($('#syncUrl').value, $('#syncToken').value); break;
    case 'syncOff': if (await ask('Verbindung zum Rechner trennen? Die Daten bleiben auf diesem Gerät, werden aber nicht mehr abgeglichen.' + (pending() ? `\n\nAchtung: ${pending()} Änderungen wurden noch nicht übertragen.` : ''), { ok: 'Trennen', danger: true })) { sync = syncEmpty(); saveSync(); render(); syncStatus(); } break;
    case 'sample': loadSample(); break;
    case 'pickCourse': ui.attCourse = id; render(); break;
    case 'dateStep': stepDate(+b.dataset.n); render(); break;
    case 'dateToday': setAttDate(today()); render(); break;
    case 'tick': if (pressedLong) { pressedLong = false; break; } tick(id); break;
    case 'allPresent': { const s = getSession(true); roster(ui.attCourse, ui.attDate).forEach(m => { if (!s.att[m.id]) s.att[m.id] = 'a'; }); save(); render(); break; }
    case 'delSession': if (await ask('Erfassung für diesen Termin löschen (z. B. weil er ausgefallen ist)?', { ok: 'Termin löschen', danger: true })) { db.sessions = db.sessions.filter(s => s !== findSession(ui.attCourse, ui.attDate)); save(); render(); } break;
    case 'addGuest': guestDialog(); break;
    case 'memNew': memDialog(); break;
    case 'memEdit': memDialog(id); break;
    case 'memMove': moveDialog(id); break;
    case 'memCancel': cancelDialog(id); break;
    case 'crsNew': crsDialog(); break;
    case 'crsEdit': crsDialog(id); break;
    case 'mergePair': mergeDialog(b.dataset.a, b.dataset.b); break;
    case 'trialTake': moveDialog(id); break;
    case 'trialEnd': { const m = member(id); if (m && await ask(`${fullName(m)}: kein Interesse nach dem Probetraining?\n\nDie Person verschwindet aus diesem Bereich, zählt in der Auswertung aber weiter als Probetraining.`, { ok: 'Kein Interesse' })) { m.trialEnd = today(); save(); render(); } break; }
    case 'enrEdit': $('#dlg').close(); setTimeout(() => enrDialog(id), 0); break;
    case 'examNew': examDialog(); break;
    case 'examEdit': examDialog(ui.examId); break;
    case 'examReg': registerExam(id); break;
    case 'entryEdit': entryDialog(id); break;
    case 'examMem': memDialog(id); break;
    case 'examExport': exportExam(); break;
    case 'examPassAll': passAll(); break;
    case 'docOpen': openDoc(id); break;
    case 'docDel': if (await ask('Dieses Dokument auf allen Geräten löschen?', { ok: 'Löschen', danger: true })) { db.docs = db.docs.filter(x => x.id !== id); save(); render(); } break;
    case 'cfSave': saveCfg(); break;
    case 'viewerClose': closeViewer(); break;
    case 'viewerZoom': zoomViewer(+b.dataset.z); break;
    case 'waitNew': waitDialog(); break;
    case 'waitEdit': waitDialog(id); break;
    case 'waitFill': fillDialog(id); break;
    case 'waitOf': ui.tab = 'wait'; ui.waitCourse = id; render(); break;
    case 'waitDel': if (await ask('Diesen erledigten Eintrag endgültig löschen?', { ok: 'Löschen', danger: true })) { db.waitlist = db.waitlist.filter(x => x.id !== id); save(); render(); } break;
    case 'exportWait': download(`warteliste_${today()}.csv`, toCsv([['Kurs', 'Nr.', 'Nachname', 'Vorname', 'Geburtsdatum', 'Alter', 'Wartet seit', 'Telefon', 'E-Mail', 'Notiz', 'Status'],
      ...activeCourses().flatMap(c => waiting(c.id).map((w, i) => { const p = waitPerson(w); return [c.name, i + 1, p.lastName, p.firstName, fmt(p.birthDate), age(p.birthDate) ?? '', fmt(w.addedOn), p.phone, p.email, w.note, 'wartet']; }))]), 'text/csv'); break;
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
    case 'pinSet': pinSet(); break;
    case 'pinChange': pinChange(); break;
    case 'pinForgot': pinForgot(); break;
    case 'wipe': if (!(await pinGate())) break;
      if (sync.on) {
        if (await ask('Dieses Gerät vom Rechner trennen und alle Daten auf diesem Gerät löschen?\n\nAuf dem Rechner bleibt alles erhalten.', { ok: 'Trennen und löschen', danger: true })) { sync = syncEmpty(); saveSync(); db = empty(); shadow = buildShadow(); save({ noStamp: true, noSync: true }); render(); syncStatus(); toast('Gerät zurückgesetzt'); }
        break;
      }
      if (await ask('Wirklich ALLE Daten auf diesem Gerät löschen?', { ok: 'Weiter', danger: true }) && await ask('Letzte Rückfrage: Alle Mitglieder, Kurse und Anwesenheiten werden gelöscht. Das kann nicht rückgängig gemacht werden.', { ok: 'Alles löschen', danger: true })) { db = empty(); save(); render(); toast('Alles gelöscht'); } break;
  }
});
// Notiz direkt aus der Anwesenheit: lange auf eine Kachel drücken
function noteDialog(id) {
  const m = member(id); if (!m) return;
  openDialog(`<h2>Notiz – ${esc(fullName(m))}</h2>
    <label class="f">Notiz<textarea name="note" rows="5">${esc(m.note || '')}</textarea></label>
    <div class="acts">${m.note ? '<button class="btn bad" value="clear" formnovalidate>Erledigt – Notiz löschen</button><span class="grow"></span>' : ''}
      <button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn pri" value="ok">Speichern</button></div>`,
  (d, act) => { m.note = act === 'clear' ? '' : d.note.trim(); toast(act === 'clear' ? 'Notiz gelöscht' : 'Notiz gespeichert'); });
}
let pressTimer = null, pressedLong = false;
document.addEventListener('pointerdown', e => {
  const card = e.target.closest('.p[data-act=tick]'); if (!card) return;
  pressedLong = false; clearTimeout(pressTimer);
  pressTimer = setTimeout(() => { pressedLong = true; noteDialog(card.dataset.id); }, 550);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave', 'scroll']) document.addEventListener(ev, () => clearTimeout(pressTimer), true);
// Rechtsklick am PC bzw. Kontextmenü beim langen Drücken: Notiz statt Browsermenü
document.addEventListener('contextmenu', e => {
  const card = e.target.closest('.p[data-act=tick]'); if (!card) return;
  e.preventDefault(); clearTimeout(pressTimer);
  if (!$('#dlg').open) noteDialog(card.dataset.id); // jeder neue Fingerdruck setzt pressedLong wieder zurück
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
  if (t.id === 'attDate' && t.value) { setAttDate(t.value); render(); }
  if (t.id === 'memShow') { ui.memShow = t.value; render(); }
  if (t.id === 'memCourse') { ui.memCourse = t.value; render(); }
  if (t.id === 'waitCourse') { ui.waitCourse = t.value; render(); }
  if (t.id === 'examCourse') { ui.examCourse = t.value; render(); }
  if (t.id === 'examFilter') { ui.examFilter = t.value; render(); }
  if (t.id === 'examSel') {
    ui.examId = t.value;
    if (t.value) { try { const o = JSON.parse(localStorage.getItem(SECKEY) || '{}'); o.ex = true; localStorage.setItem(SECKEY, JSON.stringify(o)); } catch (err) { /* egal */ } }
    render();
    if (t.value) setTimeout(() => { const el = $('#examSec'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 50);
  }
  if (t.id === 'examFile' && t.files[0]) { importExamList(t.files[0]); t.value = ''; }
  if (t.id === 'docFile' && t.files[0]) { addDoc(t.files[0]); t.value = ''; }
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

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
// Neue Version? Beim Öffnen und beim Zurückholen in den Vordergrund prüfen und dann neu laden.
// Alle Daten sind sofort gespeichert; neu geladen wird nur, wenn gerade kein Dialog offen ist.
async function checkUpdate() {
  if (!location.protocol.startsWith('http')) return;
  try {
    const t = await (await fetch('sw.js', { cache: 'no-store' })).text();
    const v = (t.match(/kursliste-v\d+/) || [])[0];
    if (!v || v === APP_VERSION) return;
    let tried = ''; try { tried = sessionStorage.getItem('kl-update') || ''; } catch (e) { /* egal */ }
    if (tried === v) return; // schon einmal für diese Version neu geladen: keine Schleife, falls noch Altes im Zwischenspeicher liegt
    if (navigator.serviceWorker) { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update().catch(() => {}); }
    if (document.querySelector('dialog[open]') || (document.activeElement && document.activeElement.matches('input,textarea'))) { toast('Neue Version verfügbar – wird beim nächsten Öffnen geladen'); return; }
    try { sessionStorage.setItem('kl-update', v); } catch (e) { /* egal */ }
    setTimeout(() => location.reload(), 600);
  } catch (e) { /* offline: später erneut */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
setTimeout(checkUpdate, 3000);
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
  // Vom Server beim Start übergeben: #sync=CODE (gleiche Adresse) oder #sync=CODE&url=http://localhost:8765
  const hp = new URLSearchParams(location.hash.slice(1));
  const m = hp.get('sync') ? [null, hp.get('sync'), hp.get('url')] : null;
  if (m) history.replaceState(null, '', location.pathname);
  if (location.protocol.startsWith('http')) {
    try { const r = await fetch('api/ping', { cache: 'no-store' }); serverHere = r.ok && (await r.json()).app === 'kursliste'; } catch (e) { serverHere = false; }
  }
  if (m && !sync.on && (m[2] || serverHere)) await connect(m[2] || location.origin, m[1]);
  else if (ui.tab === 'dat') render();
  await doSync();
  if (!document.querySelector('dialog[open]')) remindIfDue();
})();
setInterval(doSync, 60000);
addEventListener('online', () => doSync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { doSync(); if (!document.querySelector('dialog[open]')) remindIfDue(); } });
