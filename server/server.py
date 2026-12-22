#!/usr/bin/env python3
"""Kursliste-Server.

Speichert die Daten der Kursliste auf diesem Rechner und gleicht sie mit
Tablets ab. Nur Python-Standardbibliothek, keine Zusatzpakete.

Start:  python server.py            (oder start.bat doppelklicken)
Optionen: --port 8765  --nur-lokal (nicht im WLAN erreichbar)  --no-browser
"""
import argparse
import re
import json
import os
import secrets
import socket
import sys
import threading
import time
import webbrowser
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

VERSION = 2
HERE = Path(__file__).resolve().parent
APP_DIR = HERE.parent
# Daten bewusst außerhalb des Programmordners, damit ein Update sie nie überschreibt.
DATA_DIR = Path(os.environ.get('KURSLISTE_DATEN', Path.home() / 'Kursliste-Daten'))
COLS = ('courses', 'members', 'enrollments', 'sessions', 'waitlist')
# Weitere Datenarten der App werden automatisch mitgespeichert (kein Server-Update nötig).
COL_NAME = re.compile(r'^[a-z]{1,30}$')
MAX_COLS = 40
MAX_BODY = 50 * 1024 * 1024
KEEP_BACKUPS = 60
# Die App wird von GitHub Pages geladen (bekommt Updates automatisch); dieser Server liefert nur die Daten.
APP_URL = 'https://eugen-a11y.github.io/vaf-kursliste/'

STATIC = {
    '/': ('index.html', 'text/html; charset=utf-8'),
    '/index.html': ('index.html', 'text/html; charset=utf-8'),
    '/app.js': ('app.js', 'text/javascript; charset=utf-8'),
    '/sw.js': ('sw.js', 'text/javascript; charset=utf-8'),
    '/manifest.webmanifest': ('manifest.webmanifest', 'application/manifest+json'),
    '/logo.png': ('logo.png', 'image/png'),
    '/icon-192.png': ('icon-192.png', 'image/png'),
    '/icon-512.png': ('icon-512.png', 'image/png'),
    '/vendor/pdfjs/pdf.min.mjs': ('vendor/pdfjs/pdf.min.mjs', 'text/javascript; charset=utf-8'),
    '/vendor/pdfjs/pdf.worker.min.mjs': ('vendor/pdfjs/pdf.worker.min.mjs', 'text/javascript; charset=utf-8'),
}

ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'


def norm_token(t):
    return ''.join(ch for ch in str(t).upper() if ch in ALPHABET)


def merge_session(a, b):
    """Führt zwei Stände eines Termins zusammen: je Person gilt der neueste Haken."""
    if a.get('deleted') or b.get('deleted'):
        return b if b.get('_u', 0) >= a.get('_u', 0) else a
    base = b if b.get('_u', 0) >= a.get('_u', 0) else a
    au, bu = a.get('attU') or {}, b.get('attU') or {}
    aa, ba = a.get('att') or {}, b.get('att') or {}
    att, att_u = {}, {}
    for k in set(aa) | set(ba) | set(au) | set(bu):
        ta, tb = au.get(k, 0), bu.get(k, 0)
        if tb > ta:
            src = ba
        elif ta > tb:
            src = aa
        else:
            src = ba if k in ba else aa
        t = max(ta, tb)
        if t:
            att_u[k] = t
        if k in src:
            att[k] = src[k]
    out = dict(base)
    out.update(att=att, attU=att_u, _u=max(a.get('_u', 0), b.get('_u', 0)))
    return out


class Store:
    def __init__(self, folder):
        self.folder = folder
        self.file = folder / 'kursliste.json'
        self.lock = threading.Lock()
        folder.mkdir(parents=True, exist_ok=True)
        (folder / 'sicherungen').mkdir(exist_ok=True)
        if self.file.exists():
            self.data = json.loads(self.file.read_text(encoding='utf-8'))
        else:
            self.data = {'version': VERSION, 'seq': 0, 'cols': {c: {} for c in COLS}}
        for c in COLS:
            self.data['cols'].setdefault(c, {})

    def save(self):
        tmp = self.file.with_suffix('.tmp')
        tmp.write_text(json.dumps(self.data, ensure_ascii=False), encoding='utf-8')
        os.replace(tmp, self.file)
        backup = self.folder / 'sicherungen' / f'kursliste-{date.today().isoformat()}.json'
        if not backup.exists():
            backup.write_text(json.dumps(self.data, ensure_ascii=False), encoding='utf-8')
            old = sorted((self.folder / 'sicherungen').glob('kursliste-*.json'))
            for f in old[:-KEEP_BACKUPS]:
                f.unlink()

    def sync(self, since, changes):
        with self.lock:
            cols = self.data['cols']
            changed = False
            names = [c for c in changes if isinstance(c, str) and COL_NAME.match(c)]
            for c in names:
                if c not in cols:
                    if len(cols) >= MAX_COLS:
                        continue
                    cols[c] = {}
                for rec in changes.get(c) or []:
                    if not isinstance(rec, dict) or not rec.get('id'):
                        continue
                    rec = {k: v for k, v in rec.items() if k != '_seq'}
                    cur = cols[c].get(rec['id'])
                    if cur is None:
                        new = rec
                    elif c == 'sessions':
                        new = merge_session({k: v for k, v in cur.items() if k != '_seq'}, rec)
                    elif rec.get('_u', 0) >= cur.get('_u', 0):
                        new = rec
                    else:
                        continue
                    if cur is not None and {k: v for k, v in cur.items() if k != '_seq'} == new:
                        continue
                    self.data['seq'] += 1
                    new['_seq'] = self.data['seq']
                    cols[c][rec['id']] = new
                    changed = True
            if changed:
                self.save()
            out = {c: [r for r in cols[c].values() if r.get('_seq', 0) > since] for c in cols}
            return {'version': VERSION, 'seq': self.data['seq'], 'changes': out, 'serverTime': int(time.time() * 1000)}

    def counts(self):
        return {c: sum(1 for r in v.values() if not r.get('deleted')) for c, v in self.data['cols'].items()}


def lan_addresses():
    ips = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('192.168.0.1', 9))  # sendet nichts, ermittelt nur die eigene Adresse im Netz
            ips.add(s.getsockname()[0])
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith('127.'))


def load_config(folder):
    f = folder / 'zugang.json'
    if f.exists():
        cfg = json.loads(f.read_text(encoding='utf-8'))
    else:
        raw = ''.join(secrets.choice(ALPHABET) for _ in range(12))
        cfg = {'token': '-'.join(raw[i:i + 4] for i in range(0, 12, 4))}
        f.write_text(json.dumps(cfg, indent=1), encoding='utf-8')
    return cfg


def make_handler(store, token):
    want = norm_token(token)

    class Handler(BaseHTTPRequestHandler):
        server_version = 'Kursliste'

        def log_message(self, fmt, *args):
            if args and str(args[1]).startswith(('4', '5')) and str(args[1]) != '404':
                sys.stderr.write('%s  %s\n' % (time.strftime('%H:%M:%S'), fmt % args))

        def cors(self):
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
            self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
            self.send_header('Access-Control-Allow-Private-Network', 'true')

        def send_json(self, code, obj):
            body = json.dumps(obj, ensure_ascii=False).encode('utf-8')
            self.send_response(code)
            self.cors()
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def authorized(self):
            h = self.headers.get('Authorization', '')
            got = norm_token(h[7:] if h.startswith('Bearer ') else '')
            return bool(got) and secrets.compare_digest(got, want)

        def do_OPTIONS(self):
            self.send_response(204)
            self.cors()
            self.end_headers()

        def do_GET(self):
            path = urlparse(self.path).path
            if path == '/api/ping':
                return self.send_json(200, {'app': 'kursliste', 'version': VERSION})
            if path in STATIC:
                name, ctype = STATIC[path]
                f = APP_DIR / name
                if not f.exists():
                    return self.send_json(404, {'error': 'nicht gefunden'})
                body = f.read_bytes()
                self.send_response(200)
                self.send_header('Content-Type', ctype)
                self.send_header('Cache-Control', 'no-cache')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_json(404, {'error': 'nicht gefunden'})

        def do_POST(self):
            if urlparse(self.path).path != '/api/sync':
                return self.send_json(404, {'error': 'nicht gefunden'})
            if not self.authorized():
                return self.send_json(401, {'error': 'Zugangscode falsch'})
            n = int(self.headers.get('Content-Length') or 0)
            if n > MAX_BODY:
                return self.send_json(413, {'error': 'zu groß'})
            try:
                req = json.loads(self.rfile.read(n) or b'{}')
                since = int(req.get('since') or 0)
                changes = req.get('changes') or {}
            except (ValueError, AttributeError):
                return self.send_json(400, {'error': 'ungültige Anfrage'})
            self.send_json(200, store.sync(since, changes))

    return Handler


def main():
    ap = argparse.ArgumentParser(description='Kursliste-Server')
    ap.add_argument('--port', type=int, default=8765)
    ap.add_argument('--nur-lokal', action='store_true', help='nur von diesem Rechner aus erreichbar (z. B. hinter Tailscale)')
    ap.add_argument('--no-browser', action='store_true')
    ap.add_argument('--app-lokal', action='store_true', help='App von diesem Rechner statt von GitHub Pages öffnen (z. B. ohne Internet)')
    args = ap.parse_args()

    store = Store(DATA_DIR)
    cfg = load_config(DATA_DIR)
    host = '127.0.0.1' if args.nur_lokal else '0.0.0.0'
    httpd = ThreadingHTTPServer((host, args.port), make_handler(store, cfg['token']))
    local = f'http://localhost:{args.port}'
    n = store.counts()
    print('Kursliste-Server läuft. Dieses Fenster offen lassen.\n')
    app = local + '/' if args.app_lokal else APP_URL
    print(f'  App:                {APP_URL}')
    print(f'  Ohne Internet:      {local}')
    print(f'  Zugangscode:        {cfg["token"]}')
    print(f'  Daten:              {store.file}')
    print(f'  Bestand:            {n.get("members", 0)} Personen, {n.get("courses", 0)} Kurse, {n.get("sessions", 0)} Termine, {n.get("waitlist", 0)} Wartelisten-Einträge\n')
    if not args.nur_lokal:
        for ip in lan_addresses():
            print(f'  Adresse fürs Tablet (in der App unter Daten eintragen):  http://{ip}:{args.port}')
        print()
    print('  Beenden: Fenster schließen oder Strg+C\n')
    if not args.no_browser:
        link = f'{app}#sync={norm_token(cfg["token"])}' + ('' if args.app_lokal else f'&url={local}')
        threading.Timer(1.0, lambda: webbrowser.open(link)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
