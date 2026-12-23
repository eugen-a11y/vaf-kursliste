# VAF Kursliste – Anwesenheit & Auswertung

Web-App für Teilnehmerlisten im Verein: Anwesenheit am Tablet abhaken, Mitglieder, Kurswechsel und Kündigungen verwalten, Monats- und Jahresauswertung. Die Daten liegen auf dem **Rechner**, das **Tablet** gleicht sich im WLAN automatisch damit ab und funktioniert auch ohne Verbindung weiter.

- **App:** https://eugen-a11y.github.io/vaf-kursliste/ (sobald GitHub Pages eingeschaltet ist)
- **Server für den Rechner:** Ordner `server/`

## So funktioniert der Abgleich
- Jede Änderung wird sofort auf dem Gerät gespeichert und in eine Warteschlange gelegt.
- Ist der Rechner erreichbar, wird abgeglichen: nach jeder Änderung, alle 60 Sekunden und sobald das WLAN zurück ist. Oben rechts steht der Stand („Abgeglichen 14:32“ oder „Rechner nicht erreichbar · 3 Änderungen warten“). Antippen gleicht sofort ab.
- Haken zwei Geräte im selben Termin verschiedene Personen ab, bleiben beide erhalten. Ändern zwei Geräte dieselbe Person, gilt die zuletzt gemachte Änderung.
- Der Rechner legt jeden Tag eine Sicherung an (die letzten 60 Tage).

## Einrichtung am Rechner (Windows, einmalig)
1. **Python installieren:** https://www.python.org/downloads/. Im Installer unten **„Add python.exe to PATH“** anhaken.
2. **Programm herunterladen:** Auf GitHub **Code → Download ZIP**, entpacken, z. B. nach `C:\Kursliste`.
3. **`server\start.bat` doppelklicken.** Der Browser öffnet die App von GitHub Pages und verbindet sie automatisch mit dem Server (Chrome fragt evtl. einmal, ob die Seite auf **Apps und Dienste auf diesem Gerät** zugreifen darf → **Zulassen**). Das Fenster zeigt:
   - die **Adresse fürs Tablet**, z. B. `http://192.168.178.20:8765`
   - den **Zugangscode**, z. B. `K7M2-Q9XP-4HDT`
   Am Rechner immer die App-Adresse https://eugen-a11y.github.io/vaf-kursliste/ verwenden. Dann kommen Updates automatisch, auch am Rechner. Nur ohne Internet die lokale Adresse `http://localhost:8765` öffnen (oder `start.bat --app-lokal`).
4. Fragt die **Windows-Firewall**, ob der Zugriff erlaubt werden soll: **Private Netzwerke** erlauben.
5. **Feste Adresse:** Im Router (z. B. FritzBox: Heimnetz → Netzwerk → Gerät → „Immer die gleiche IPv4-Adresse zuweisen“) dem Rechner eine feste Adresse geben. Sonst ändert sie sich irgendwann, und das Tablet findet den Rechner nicht mehr.
6. **Automatisch starten:** `Win + R` → `shell:startup` → dort eine Verknüpfung zu `start.bat` anlegen.

Das Fenster muss offen bleiben, solange abgeglichen werden soll.

**Daten am Rechner:** `C:\Users\<Name>\Kursliste-Daten\` mit `kursliste.json` (aktueller Stand), `sicherungen\` (tägliche Kopien) und `zugang.json` (Zugangscode). Ein neues ZIP ist nur nötig, wenn sich der **Server** ändert (steht dann im Änderungsverlauf). Die Daten bleiben davon unberührt. **Sicherungen regelmäßig auf ein anderes Laufwerk kopieren**, denn sie liegen auf demselben Rechner wie die Daten.

## Einrichtung am Tablet (einmalig)
1. In **Chrome** die App-Adresse öffnen und **⋮ → Zum Startbildschirm hinzufügen**.
2. Beim ersten Start stehen erfundene Beispieldaten drin. Unter **Einstellungen (Zahnrad oben rechts) → Abgleich mit dem Rechner** Adresse und Zugangscode vom Rechner eingeben und **Verbinden** tippen. Die Beispieldaten werden dabei durch die Daten vom Rechner ersetzt.
3. Fragt Chrome, ob die Seite auf **Geräte im lokalen Netzwerk** zugreifen darf: **Zulassen**.

### Falls das Tablet den Rechner nicht erreicht
- Läuft das Server-Fenster? Sind beide im selben WLAN? Stimmt die Adresse? Hat die Firewall den Zugriff erlaubt?
- Test: Am Tablet in Chrome `http://<Adresse>:8765/api/ping` öffnen. Erscheint `{"app": "kursliste" …}`, ist der Rechner erreichbar.
- Ist der Rechner erreichbar, aber die App gleicht trotzdem nicht ab, blockiert Chrome vermutlich den Zugriff von der HTTPS-Seite auf das lokale Netz. Ausweg: **Tailscale** (kostenlos) auf Rechner und Tablet installieren, am Rechner einmal `tailscale serve --bg 8765` ausführen und am Tablet die angezeigte `https://…ts.net`-Adresse öffnen. Diese Adresse dann statt GitHub Pages verwenden.

## Hinweise
- Im WLAN werden Daten und Zugangscode **unverschlüsselt** (http) übertragen. Im eigenen, per WPA2/WPA3 geschützten WLAN ist das vertretbar. In einem offenen Gäste-WLAN lieber Tailscale verwenden.
- **Ohne Server** funktioniert die App weiter wie bisher, nur auf dem einen Gerät. Sicherung dann über **Einstellungen (Zahnrad oben rechts) → Sicherung herunterladen**.

## Gürtelprüfungen (z. B. Ju-Jutsu)
- Unter **Kurse → Bearbeiten** „Kurs mit Gürtelprüfungen“ anhaken. Dann gibt es für dessen Mitglieder **Gurt, Gurtlänge, Pass und letzte Prüfung** (im Mitglied unter „Gürtel und Prüfung“), und die Abhak-Kacheln zeigen den Gurt als Farbbalken.
- Gurtfolge nach der Prüfungsordnung (PO Ju-Jutsu): Weißgurt → 6.1 Kyu → 6.2 Kyu → 5. Kyu → 5.1 Kyu → 5.2 Kyu → 4. Kyu → 4.1 Kyu → 3. Kyu → 3.1 Kyu → 2. Kyu → 2.1 Kyu → 1. Kyu → 1.–5. Dan. Kürzel aus der Prüfungsliste: WG Spitze (6.1), WG (6.2), G (5.), GO Spitze (5.1), GO (5.2), O (4.), OG (4.1); Kyu-Angaben wie „5.1 Kyu“ werden ebenfalls erkannt.
- Tab **Prüfungen**, Teil **Prüflinge**: Gurt, nächster Gurt, letzte Prüfung, Anwesenheit seitdem, zuletzt da und Status („bereit“, „ab …“, „nur x % Training“, „letzte Prüfung fehlt“). Filter nach Kurs, „nur bereite“ und „länger nicht da“. Regeln unter Einstellungen (Standard: 6 Monate, 60 %, Hinweis nach 4 Wochen).
- Teil **Prüfung**: Prüfungstermin anlegen, Prüflinge anmelden (oder die bisherige **Prüfungsliste aus Excel importieren**), Gruppe, Ziel-Gurt, Gurtlänge, Pass, bezahlt, Status (grün in der Excel = ok) und Ergebnis. Die **Gurtbestellung** zählt Ziel-Gurte je Länge. Export im Aufbau der Excel-Liste.
- **Weiß** ist der erste Gurt ohne Prüfung: Wer in einem Prüfungskurs ist und keinen Gurt eingetragen hat, trägt Weiß. Für Weißgurte zählt die Wartezeit ab dem **Trainingsbeginn** (Kursbeginn, sonst Eintrittsdatum).
- Ergebnis **bestanden** trägt den neuen Gurt und das Prüfungsdatum beim Mitglied ein. Erster Schritt mit der alten Liste: Prüfung mit dem echten Datum anlegen, Liste importieren, „Alle mit Status ok als bestanden eintragen“. Damit sind Gurte und letzte Prüfung für alle gesetzt.

## Ferien und Feiertage
- Unter **Einstellungen → Ferien und Feiertage**: gesetzliche Feiertage in Hamburg werden automatisch berechnet; **„Hamburger Schulferien laden“** holt die Schulferien aus der OpenHolidays-Datenbank (Abruf auf dem Gerät, Termine bitte einmal mit hamburg.de abgleichen). Weitere Schließtage lassen sich von Hand eintragen.
- An Ferien- und Feiertagen zeigt die Anwesenheit einen Hinweis statt der Liste („Trotzdem erfassen“ für Ferienkurse).
- Auswertung: „Geplant“ zählt Kurstage ohne Ferien, „nicht erfasst“ zeigt vergessene Termine. An Ferientagen erfasste Termine zählen nur für Anwesende, Fehlen wird dort nicht gewertet.
- „Länger nicht da“ rechnet Ferien und Feiertage heraus.

## Löschschutz (PIN)
„Alle Daten auf diesem Gerät löschen“ geht nur mit PIN. Die PIN (4–8 Ziffern) wird unter **Einstellungen → Löschschutz (PIN)** festgelegt und über den Rechner auf alle Geräte verteilt; gespeichert wird nur ein Prüfwert, nicht die PIN. Ändern nur mit der alten PIN. **PIN vergessen?** Zurücksetzen mit dem Zugangscode aus dem Server-Fenster (Gerät muss mit dem Rechner verbunden sein).

## Probetrainings
Probetrainings stehen unter **Mitglieder** oben in einem eigenen Bereich „Probetraining – noch kein Mitglied“ (Datum, besuchter Kurs, Kontakt) und zählen nicht als Mitglieder. **Als Mitglied übernehmen** erst, wenn die Person in der Mitgliedssoftware eingetragen ist: Der Kurs des Probetrainings ist vorgewählt, das Datum gilt als Eintritt. **Kein Interesse** nimmt die Person aus dem Bereich; in der Auswertung („Probetrainings, davon angemeldet“) bleibt sie erhalten.

## Doppelte Einträge
Unterscheidet sich die Schreibweise (z. B. „Ana Lilly Müller“ und „Ana-Lilly Mueller“), legt ein Import die Person neu an. Die Mitgliederliste zeigt dann oben **„Mögliche Doppelte“** (ähnlicher Name oder gleicher Geburtstag bei ähnlichem Vornamen; Zwillinge werden nicht gemeldet). **Prüfen → Zusammenführen** überträgt Kurse, Anwesenheiten, Prüfungsanmeldungen, Warteliste und fehlende Angaben auf einen Eintrag und löscht den anderen. **„Keine Doppelten“** blendet ein Paar dauerhaft aus. Über **Bearbeiten → Zusammenführen…** lassen sich auch nicht erkannte Paare von Hand zusammenführen.

## Dokumente
Unter **Einstellungen → Dokumente** PDFs hochladen, z. B. das Prüfungsprogramm. Sie werden über den Rechner auf alle Geräte verteilt, sind offline lesbar und liegen **nicht** im Internet. Im Tab Prüfungen gibt es dafür einen eigenen Knopf. Angezeigt wird mit pdf.js (Ordner `vendor/pdfjs`, Apache-2.0-Lizenz).

## Kurse sortieren
Kurse haben ein optionales Feld **Gruppe** (z. B. „Mini KiSS“, „Erwachsene“). Sortiert wird überall nach Gruppe, dann nach Name. Zahlen im Namen werden richtig sortiert („MK 2“ vor „MK 10“). Gruppen stehen alphabetisch; für eine eigene Reihenfolge eine Zahl voranstellen („1 Kinder“, „2 Erwachsene“).

## Kündigungen
Unter **Mitglieder → Kündigen** wählen: **gesamte Mitgliedschaft** (alle Kurse enden) oder **nur ein Kurs** (Person bleibt Mitglied und in den anderen Kursen). Beides mit Eingangsdatum, Ende und Grund, beides zurücknehmbar. Die Auswertung zählt beides getrennt und je Kurs. Ein dadurch frei werdender Platz löst die Wartelisten-Erinnerung aus.

## Notizen
Notizen zu Mitgliedern stehen gelb auf den Abhak-Kacheln. **Lange drücken** (am PC: Rechtsklick) öffnet die Notiz zum Bearbeiten oder Löschen. Achtung: Die Notizen sind für alle sichtbar, die auf das Tablet schauen.

## Plätze und Warteliste
- Unter **Kurse → Bearbeiten** die Anzahl der **Plätze** eintragen. Die Kursübersicht zeigt dann „belegt 12 von 15“ und freie Plätze.
- Wer in einen vollen Kurs soll, kann direkt auf die **Warteliste** gesetzt werden. Einträge gehen auch über den Tab **Warteliste**, ebenso für Mitglieder mit Wechsel- oder Zusatzwunsch.
- **Erinnerung:** Ist ein Platz frei (jetzt oder in den nächsten 60 Tagen, z. B. durch eine Kündigung) und wartet jemand, erscheint ein Hinweis: einmal am Tag beim Öffnen der App und sofort, wenn eine Änderung einen Platz frei macht. „Nachrücken lassen“ legt die Person als Mitglied an und trägt sie in den Kurs ein.
- Bei einer Kündigung werden offene Wartelisten-Einträge der Person automatisch beendet.
- Die Erinnerung funktioniert nur, solange die App geöffnet ist oder geöffnet wird. Eine Push-Benachrichtigung bei geschlossener App gibt es nicht.
- Altersgrenzen: Kinder über „Alter bis“ werden rot markiert, unter „Alter von“ orange.

## Excel-Import
In der App unter **Einstellungen (Zahnrad oben rechts) → Excel-Datei wählen** einfach die **.xlsx-Datei** auswählen. Jedes Tabellenblatt wird als ein Kurs erkannt. Ein Dialog zeigt alle Blätter, dort Haken setzen und Kursnamen prüfen. Ausgeblendete Blätter werden übersprungen. Alte `.xls`-Dateien vorher in Excel als `.xlsx` speichern. CSV-Dateien gehen weiterhin.

- Erkannt werden **Name/Nachname** (Pflicht), Vorname, E-Mail, Telefon, Geburtsdatum (z. B. „Geb. Datum“), Eintritt, Austritt, Notizen und optional eine Spalte Kurs.
- Die Kopfzeile darf weiter unten stehen. Der Text darüber, z. B. „Mini KiSS 1 ab 2j Mittwoch“, wird als Kursname vorgeschlagen. Wochentag, Uhrzeit und Mindestalter werden daraus übernommen.
- Text in Spalten ohne Überschrift (Randnotizen) landet in der Notiz der Person.
- Spalten wie „Alter“ und die Datumsspalten für die Anwesenheit werden ignoriert. Das Alter rechnet die App selbst aus dem Geburtsdatum.
- Wer schon da ist (gleicher Vor- und Nachname), wird nicht doppelt angelegt, sondern nur dem weiteren Kurs zugeordnet.
- Unter **Kurse** eine Altersgrenze („Alter bis“) eintragen: Kinder darüber werden rot markiert.

## Für Änderungen am Code
Reines HTML/JavaScript ohne Build-Schritt; der Server nutzt nur die Python-Standardbibliothek. Bei Änderungen an den App-Dateien die Versionsnummer `kursliste-vN` **in `sw.js` und `app.js` gemeinsam** erhöhen. Geräte prüfen beim Öffnen und beim Zurückholen in den Vordergrund, ob es eine neue Version gibt, und laden sich dann einmal neu.
