FARBATLAS DES MEERES – NEUE IN-APP-ANLEITUNG, AUSBAUSTUFE 3
Stand: 17.12.2026

1. ZIP entpacken.
2. Den kompletten Ordner "farbatlas-anleitung-p3" in die bestehende Projektwurzel kopieren:
   /Volumes/Extreme SSD/farbatlas-des-meeres/farbatlas-anleitung-p3
3. Dieses Projekt in VS Code öffnen, Terminal in der Projektwurzel aufrufen.
4. GENAU DIESEN EINEN INSTALLATIONSBEFEHL AUSFÜHREN:

   node farbatlas-anleitung-p3/install.mjs

Optional – nur Prüfung, ohne Änderungen:
   node farbatlas-anleitung-p3/install.mjs --dry-run

Der Installer überträgt die 26 Kapitel strukturgetreu in das vorhandene
Anleitungsfenster von index.html, gliedert die Kapitelsuche und erneuert
nur den App-Shell-Cache-Namen in farbatlas-sw.js. Alle übrigen Anwendungs-
und Nutzerdaten bleiben unberührt. Bestehende Dateien werden unter
.farbatlas-backups/anleitung-p3-* gesichert. Vorher-/Nachher-Tests mit
Node-TAP vergleichen die bekannten Fehler; AppleDouble-Dateien (._*)
werden NICHT ausgeführt und NICHT gelöscht. Ein fehlgeschlagener Test,
unvollständige Baseline oder Build führt zu Abbruch und Wiederherstellung.

Voraussetzung: Node.js >=20 und ein vollständiger Projektordner mit Tests.
Ohne Git, Branch, Apple Command Line Tools oder Python.

Nach Erfolg: App lokal öffnen, Anleitung durchsuchen und Kapitel 17–20
prüfen. Nach erfolgreicher eigener Prüfung den bestehenden Netlify-
Veröffentlichungsweg verwenden (der Installer veröffentlicht NICHT).
Das Paket muss nicht bei Netlify bereitgestellt werden und kann nach
Installation aus dem Projektordner entfernt werden. Sicherungsordner
.farbatlas-backups nicht löschen.
