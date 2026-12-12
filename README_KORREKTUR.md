# Farbatlas – Korrektur des lokalen Datensatztransfers

Stand: 11. Dezember 2026

## Enthaltene Änderungen

- `showDirectoryPicker()` wird unmittelbar aus dem Export-Klick heraus und vor allen Dialogen aufgerufen. Dadurch bleibt die erforderliche Browser-Benutzeraktivierung erhalten.
- Server-Metadaten werden vor dem Anlegen des lokalen Zielordners geladen. Wird ein bereits angelegter Exportordner später unvollständig, wird er rekursiv entfernt.
- Der lokale Paketinhalt wird mit AES-256-GCM geschützt; der Schlüssel wird per PBKDF2-SHA-256 mit 310.000 Iterationen aus dem neuen Datensatz-/Sicherungspasswort abgeleitet. Nutzdaten, Bilder, PDFs, Historien und Paketmetadaten liegen lokal nicht mehr im Klartext vor.
- Ohne File System Access API wird eine einzelne verschlüsselte `.farbatlas`-Datei heruntergeladen. Der Import unterstützt dieses Format; ältere unverschlüsselte Ordnerpakete der Version 1 bleiben importierbar.
- Importabbrüche verwenden eine atomare serverseitige Bereinigung. Ein `pagehide`-Handler versucht zusätzlich eine sofortige Bereinigung beim Schließen der Seite.
- Importtransfers erhalten ein Ablaufdatum von 24 Stunden. Ein serverseitiger, wiederholbarer Sweep entfernt abgelaufene Staging-Daten und bereits übernommene, noch nicht veröffentlichte Dateien. Veröffentlichte Datensätze werden dabei ausdrücklich erhalten.
- Schlägt eine Speicherlöschung vorübergehend fehl, bleibt die Transfer-Metadatei erhalten, sodass die nächste Bereinigung sicher erneut versucht wird.
- Bestehende Importaktionen bleiben serverseitig erhalten; ältere Paketordner bleiben kompatibel.

## Anwendung

Im Projektstamm entweder den Patch anwenden:

```bash
git apply farbatlas-transfer-fix.patch
```

oder die enthaltenen Dateien mit gleicher Verzeichnisstruktur in das Projekt kopieren:

- `dataset-transfer-client.js`
- `netlify/functions/farbatlas.mjs`
- `test/dataset-transfer-integration.test.mjs`
- `test/dataset-transfer-reliability.test.mjs`
- `test/dataset-transfer-cleanup.test.mjs`

Danach:

```bash
npm install
npm run check
npm test
```

## Verifikation

Gezielte Transferprüfungen: **14/14 bestanden**. Geprüft wurden unter anderem:

- Reihenfolge Benutzerklick → Ordnerdialog → Eingabedialoge;
- verschlüsselter Download-Fallback ohne Ordnerzugriffs-API;
- kein Klartext von Datensatzname oder Passwort im Sicherungsarchiv;
- AES-GCM-Rundlauf und Ablehnung eines falschen Passworts;
- vollständiger verschlüsselter Archiv-Import mit Upload, Veröffentlichung und atomarer Bereinigung;
- Entfernen unvollständiger Exportordner;
- kein lokaler Ordner vor erfolgreicher Servervorbereitung;
- Rollback von Staging- und übernommenen Dateien;
- Schutz bereits veröffentlichter Datensätze bei Bereinigung;
- automatische Ablaufbereinigung;
- erneuter Bereinigungsversuch nach vorübergehendem Speicherfehler;
- bestehende Vollständigkeits-, Prüfsummen-, Namenskonflikt- und Offline-Einbindungstests.

Die aus dem Audit rekonstruierte Gesamtsuite ergab **109 Tests: 87 bestanden, 21 fehlgeschlagen, 1 übersprungen**. Die 21 Fehler entsprechen den bereits im Audit vorhandenen Beschädigungen durch den Geheimnisfilter, fehlenden CSS-Snapshots und einer unabhängigen PDF-Viewer-Abweichung. Die Transfer-spezifischen Tests sind vollständig erfolgreich.

## Hinweis zum Quellstand

Die bereitgestellte Audit-Datei enthielt keinen GitHub-Remote und keinen Repository-Checkout. Der Patch basiert deshalb auf den eingebetteten Quellcode-Snapshots aus `Farbatlas_des_Meeres_Audit_2026-12-11_232315.txt`. Vor dem produktiven Deployment sollte der Patch im tatsächlichen Repository angewandt und dort nochmals mit den unveränderten Originaldateien getestet werden.
