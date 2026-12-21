# VAF Kursliste – Anwesenheit & Auswertung (Tablet-App)

Web-App (PWA) für Teilnehmerlisten im Verein. Läuft im Browser auf dem Samsung-Tablet, lässt sich wie eine App auf den Startbildschirm legen und funktioniert danach auch ohne Internet.

## Funktionen
- **Anwesenheit:** Kurs und Datum wählen, Namen antippen: ✓ anwesend, E entschuldigt, leer = gefehlt. Wird sofort gespeichert. Außerdem „Alle anwesend“ und Gäste/Probetraining.
- **Mitglieder:** anlegen, Kurswechsel mit Stichtag, Zusatzkurs, aus einem Kurs austragen, Kündigung (Eingang, Austritt zum, Grund). Gekündigte bleiben bis zum Austrittsdatum auf der Liste.
- **Kurse:** Name, Wochentag, Uhrzeit, Trainer/in. Nicht mehr laufende Kurse werden archiviert, damit die Historie erhalten bleibt.
- **Auswertung** für Monat, Jahr oder einen frei gewählten Zeitraum, für alle oder einen Kurs: Teilnehmerzahl zu Beginn und Ende, Neuzugänge, Kündigungen, Austritte, Kurswechsel, Probetrainings und wie viele sich danach angemeldet haben, Ø Anwesende und Quote je Kurs, Monatsverlauf, Teilnahme je Person. Export als CSV (öffnet direkt in Excel) oder Drucken/PDF.
- **Daten:** Import aus Excel (als CSV speichern), Sicherung als Datei herunterladen, über Drive/Mail teilen oder wiederherstellen.

## Wichtig: Wo liegen die Daten?
Die Daten liegen **nur auf dem Tablet** (im Browser-Speicher). Es gibt keinen Server und keinen Abgleich zwischen Geräten. Das ist für den Datenschutz gut. Es heißt aber auch:
- Browserdaten löschen, App deinstallieren oder Tablet verlieren = Daten weg, wenn es keine Sicherung gibt. Die App erinnert nach 14 Tagen ohne Sicherung.
- Mehrere Trainer/innen auf mehreren Geräten sehen **nicht** dieselben Daten.

## Auf das Tablet bringen
Die App muss unter einer HTTPS-Adresse liegen. Nur dann kann Chrome sie installieren und offline nutzen. In den Dateien selbst stehen keine Mitgliederdaten, sie können also öffentlich gehostet werden. Möglichkeiten:
1. **GitHub Pages** aus diesem Repository (Branch `main`, Hauptverzeichnis).
2. **Netlify Drop** (app.netlify.com/drop): den Inhalt dieses Repositorys per Drag & Drop hochladen und fertig.

Danach auf dem Tablet in **Chrome** die Adresse öffnen, dann **⋮ → Zum Startbildschirm hinzufügen / App installieren**.

## Zum Ausprobieren
Beim allerersten Öffnen startet die App mit erfundenen Beispieldaten (blauer Hinweis oben, Knopf „Mit eigenen Daten starten“ leert alles). Neu laden über **Daten → Beispieldaten laden**. Die Daten umfassen: 6 Kurse, rund 60 Personen, Anwesenheiten seit Januar 2026 (Ferien ausgenommen), Kündigungen, Kurswechsel und Probetrainings. Der heutige Tag bleibt leer zum Abhaken. „Alle Daten löschen“ setzt die App wieder auf leer.

## Erste Schritte
1. In Excel die bisherige Liste mit den Spalten `Nachname; Vorname; Kurs; Eintritt` (optional `Telefon`, `E-Mail`, `Austritt`) speichern als **CSV UTF-8**.
2. In der App unter **Daten → CSV-Datei wählen** importieren.
3. Unter **Kurse** Wochentag und Uhrzeit ergänzen. Dann schlägt die Anwesenheitsseite automatisch die Kurse des Tages vor.
4. Erste Sicherung herunterladen.

## Für Änderungen am Code
Reines HTML/JavaScript ohne Build-Schritt. Bei Änderungen in `sw.js` die Cache-Version (`kursliste-v2`) erhöhen, damit die Tablets das Update bekommen.
