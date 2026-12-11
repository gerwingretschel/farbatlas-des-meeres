/* Farbatlas: complete dataset backup and restore through a local folder */
(() => {
  'use strict';

  const API = '/api/farbatlas';
  const CHUNK_BYTES = 384 * 1024;
  const q = (selector) => document.querySelector(selector);
  let busy = false;
  let importInput;

  function status(message, type = '') {
    const element = q('#datasetListStatus');
    if (!element) return;
    element.textContent = message;
    element.style.color = type === 'error' ? '#c44545' : type === 'success' ? '#16885a' : '';
  }

  function setBusy(value) {
    busy = value;
    document.querySelectorAll('[data-dataset-transfer]').forEach((button) => {
      button.disabled = value;
    });
  }

  async function api(action, data = {}) {
    const token = sessionStorage.getItem('farbatlasAdminTokenV09') || '';
    if (!token) throw new Error('Bitte zuerst als Administrator anmelden.');
    const response = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, ...data }),
    });
    const text = await response.text();
    let result;
    try { result = JSON.parse(text); } catch { result = { error: text || `HTTP ${response.status}` }; }
    if (!response.ok) {
      const error = new Error(result.error || `HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function base64Bytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  function bytesBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, Math.min(bytes.length, index + 0x8000)));
    }
    return btoa(binary);
  }

  async function sha256(blob) {
    const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function safeFolderName(value) {
    return String(value || '')
      .normalize('NFKC')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .replace(/[. ]+$/g, '')
      .slice(0, 100) || 'Farbatlas-Datensatz';
  }

  async function directoryForPath(root, path) {
    const parts = path.split('/');
    let directory = root;
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true });
    return { directory, fileName: parts[parts.length - 1] };
  }

  async function writeFile(root, path, value) {
    const { directory, fileName } = await directoryForPath(root, path);
    const handle = await directory.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    try { await writable.write(value); } finally { await writable.close(); }
  }

  function ensureNoExistingFolder(parent, name) {
    return parent.getDirectoryHandle(name).then(
      () => { throw new Error(`Der lokale Ordner „${name}“ existiert bereits. Bitte wähle einen anderen Namen oder Speicherort.`); },
      (error) => { if (error.name !== 'NotFoundError') throw error; }
    );
  }

  async function exportDataset(sourceName) {
    if (busy) return;
    if (!window.isSecureContext || typeof window.showDirectoryPicker !== 'function') {
      status('Ordnerexport benötigt einen sicheren Kontext (HTTPS oder localhost) und einen aktuellen Desktop-Browser mit Ordnerzugriff.', 'error');
      return;
    }
    if (!confirm('Der lokale Ordner wird nicht verschlüsselt. Datensatzdaten, Bilder und Lernmaterialien liegen darin als lesbare Dateien; das Datensatzpasswort wird nur als Hash gespeichert. Fortfahren?')) return;
    let datasetName = prompt(`Neuer Name für die lokale Kopie von „${sourceName}“:`, `${sourceName} (Kopie)`);
    if (datasetName === null) return;
    datasetName = datasetName.trim();
    if (!datasetName) {
      status('Der neue Datensatzname darf nicht leer sein.', 'error');
      return;
    }
    const password = prompt(`Neues Passwort für „${datasetName}“ eingeben:`);
    if (password === null) return;
    if (!password.trim()) {
      status('Das neue Datensatzpasswort darf nicht leer sein.', 'error');
      return;
    }
    const repeat = prompt('Neues Passwort zur Bestätigung nochmals eingeben:');
    if (repeat === null) return;
    if (password !== repeat) {
      status('Die beiden Passwörter stimmen nicht überein.', 'error');
      return;
    }
    setBusy(true);
    let packageDirectory;
    try {
      status('Bitte den lokalen Speicherort auswählen …');
      const parent = await window.showDirectoryPicker({ mode: 'readwrite', id: 'farbatlas-dataset-transfer' });
      const folderName = safeFolderName(datasetName);
      await ensureNoExistingFolder(parent, folderName);
      packageDirectory = await parent.getDirectoryHandle(folderName, { create: true });
      status('Datensatzdaten und Passwortschutz werden vorbereitet …');
      const bundle = await api('dataset-transfer-export-info', { name: sourceName, datasetName, password });
      const files = [];
      let fileNumber = 0;
      const addAsset = async ({
        path, kind, ownerIndex, variant, materialId, blob, contentType, hash,
        historyType, sourceRunId, sourceImageKey, fileName,
      }) => {
        fileNumber += 1;
        const id = `file-${String(fileNumber).padStart(6, '0')}`;
        const finalPath = path(id);
        const file = {
          id,
          path: finalPath,
          kind,
          bytes: blob.size,
          sha256: hash || await sha256(blob),
          contentType,
          ...(Number.isInteger(ownerIndex) ? { ownerIndex, variant } : {}),
          ...(materialId ? { materialId } : {}),
          ...(historyType ? { historyType } : {}),
          ...(sourceRunId ? { sourceRunId } : {}),
          ...(sourceImageKey ? { sourceImageKey } : {}),
          ...(fileName ? { fileName } : {}),
        };
        files.push(file);
        await writeFile(packageDirectory, finalPath, blob);
        return file;
      };

      const images = Array.isArray(bundle.payload?.images) ? bundle.payload.images : [];
      for (let index = 0; index < images.length; index += 1) {
        const image = images[index];
        if (image?.imageKey) {
          const result = await api('get-image', { name: sourceName, imageKey: image.imageKey });
          const blob = new Blob([base64Bytes(result.data)], { type: result.type || 'image/jpeg' });
          await addAsset({
            path: (id) => `assets/images/${id}.bin`,
            kind: 'image',
            ownerIndex: index,
            variant: 'teaching',
            blob,
            contentType: result.type || 'image/jpeg',
          });
        } else if (/^data:image\//i.test(String(image?.src || '')) && !/^data:image\/svg\+xml/i.test(String(image.src))) {
          const response = await fetch(image.src);
          if (!response.ok) throw new Error(`Bild „${image.name || index + 1}“ konnte nicht gelesen werden.`);
          const blob = await response.blob();
          await addAsset({
            path: (id) => `assets/images/${id}.bin`,
            kind: 'image',
            ownerIndex: index,
            variant: 'teaching',
            blob,
            contentType: blob.type || 'image/jpeg',
          });
        }
        if (image?.thumbnailKey) {
          const result = await api('get-image', { name: sourceName, imageKey: image.thumbnailKey });
          const blob = new Blob([base64Bytes(result.data)], { type: result.type || 'image/jpeg' });
          await addAsset({
            path: (id) => `assets/images/${id}.bin`,
            kind: 'image',
            ownerIndex: index,
            variant: 'thumbnail',
            blob,
            contentType: result.type || 'image/jpeg',
          });
        }
        status(`Bilder werden exportiert … ${index + 1} von ${images.length}`);
      }

      const nodes = Array.isArray(bundle.materials?.nodes) ? bundle.materials.nodes : [];
      const pdfs = nodes.filter((node) => node.type === 'pdf');
      for (let index = 0; index < pdfs.length; index += 1) {
        const node = pdfs[index];
        const chunks = [];
        for (let chunkIndex = 0; chunkIndex < Number(node.chunkCount || 0); chunkIndex += 1) {
          const result = await api('material-download-chunk', {
            name: sourceName,
            materialId: node.id,
            chunkIndex,
          });
          chunks.push(base64Bytes(result.data));
        }
        const blob = new Blob(chunks, { type: 'application/pdf' });
        if (blob.size !== Number(node.bytes) || await sha256(blob) !== String(node.sha256).toLowerCase()) {
          throw new Error(`Lernmaterial „${node.fileName || node.title}“ ist unvollständig oder beschädigt.`);
        }
        await addAsset({
          path: (id) => `assets/materials/${id}.pdf`,
          kind: 'pdf',
          materialId: node.id,
          blob,
          contentType: 'application/pdf',
          hash: String(node.sha256).toLowerCase(),
        });
        status(`Lernmaterialien werden exportiert … ${index + 1} von ${pdfs.length}`);
      }

      const historyFiles = Array.isArray(bundle.historyFiles) ? bundle.historyFiles : [];
      for (let index = 0; index < historyFiles.length; index += 1) {
        const history = historyFiles[index];
        const chunks = [];
        const chunkCount = Math.ceil(Number(history.bytes) / CHUNK_BYTES);
        let contentType = '';
        for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
          const result = await api('dataset-transfer-export-history-file', {
            name: sourceName,
            historyType: history.historyType || history.kind,
            sourceKey: history.sourceKey,
            sourceRunId: history.sourceRunId,
            sourceImageKey: history.sourceImageKey,
            chunkIndex,
          });
          if (Number(result.bytes) !== Number(history.bytes) || Number(result.chunkCount) !== chunkCount) {
            throw new Error('Die Verlaufsdatei besitzt eine ungültige Abschnittsanzahl.');
          }
          contentType = result.type || contentType;
          chunks.push(base64Bytes(result.data));
        }
        const blob = new Blob(chunks, { type: contentType || 'application/json' });
        if (blob.size !== Number(history.bytes) || await sha256(blob) !== String(history.sha256).toLowerCase()) {
          throw new Error('Eine Verlaufs- oder Bild-Rücksicherungsdatei ist unvollständig oder beschädigt.');
        }
        const isBackup = history.kind === 'compression-backup';
        await addAsset({
          path: (id) => isBackup ? `assets/compression-backups/${id}.bin` : `history/${id}.json`,
          kind: isBackup ? 'compression-backup' : 'history-json',
          historyType: history.historyType,
          sourceRunId: history.sourceRunId,
          sourceImageKey: history.sourceImageKey,
          fileName: history.fileName,
          blob,
          contentType: contentType || 'application/json',
          hash: String(history.sha256).toLowerCase(),
        });
        status(`Änderungs- und Sicherungshistorien werden exportiert … ${index + 1} von ${historyFiles.length}`);
      }

      const manifest = {
        format: bundle.format,
        version: bundle.version,
        datasetName: bundle.datasetName,
        credential: bundle.credential,
        payload: bundle.payload,
        materials: bundle.materials,
        files,
      };
      await writeFile(packageDirectory, 'manifest.json', JSON.stringify(manifest, null, 2));
      status(`Datensatz „${datasetName}“ wurde vollständig in den Ordner „${folderName}“ exportiert.`, 'success');
    } catch (error) {
      status(`Export fehlgeschlagen: ${error.message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  function packageFiles(selectedFiles) {
    const files = new Map();
    let rootName = '';
    for (const selected of selectedFiles) {
      const file = selected.file || selected;
      const relative = String(selected.path || file.webkitRelativePath || file.name);
      const parts = relative.split('/');
      if (!selected.path && parts.length > 1) {
        if (rootName && rootName !== parts[0]) throw new Error('Bitte genau einen Paketordner auswählen.');
        rootName = parts[0];
      }
      const path = selected.path
        ? relative
        : parts.length > 1 ? parts.slice(1).join('/') : file.name;
      if (files.has(path)) throw new Error(`Der Paketordner enthält den Dateipfad „${path}“ mehrfach.`);
      files.set(path, file);
    }
    return files;
  }

  async function collectFolderFiles(directory, prefix = '') {
    const files = [];
    for await (const handle of directory.values()) {
      const path = `${prefix}${handle.name}`;
      if (handle.kind === 'directory') files.push(...await collectFolderFiles(handle, `${path}/`));
      else files.push({ path, file: await handle.getFile() });
    }
    return files;
  }

  async function chooseImportFolder() {
    if (busy) return;
    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const directory = await window.showDirectoryPicker({ id: 'farbatlas-dataset-import' });
        const files = await collectFolderFiles(directory);
        if (files.length) await importPackage(files);
        else status('Der ausgewählte Ordner ist leer.', 'error');
      } catch (error) {
        if (error.name !== 'AbortError') status(`Lokaler Ordner konnte nicht gelesen werden: ${error.message}`, 'error');
      }
      return;
    }
    getImportInput().click();
  }

  async function importPackage(selectedFiles) {
    if (busy) return;
    let transferId = '';
    let completed = false;
    let packageAssets = [];
    setBusy(true);
    try {
      const files = packageFiles(selectedFiles);
      const manifestFile = files.get('manifest.json');
      if (!manifestFile) throw new Error('Im ausgewählten Ordner fehlt manifest.json.');
      const manifest = JSON.parse(await manifestFile.text());
      if (manifest?.format !== 'farbatlas-dataset' || Number(manifest.version) !== 1) {
        throw new Error('Der ausgewählte Ordner ist kein unterstütztes Farbatlas-Datensatzpaket.');
      }
      const start = await api('dataset-transfer-import-start', { manifest });
      transferId = start.transferId;
      packageAssets = Array.isArray(manifest.files) ? manifest.files : [];
      for (let fileIndex = 0; fileIndex < packageAssets.length; fileIndex += 1) {
        const asset = packageAssets[fileIndex];
        const file = files.get(asset.path);
        if (!file || file.size !== Number(asset.bytes)) {
          throw new Error(`Paketdatei „${asset.path}“ fehlt oder besitzt eine abweichende Größe.`);
        }
        const chunkCount = Math.ceil(file.size / Number(start.chunkSize || CHUNK_BYTES));
        for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
          const startByte = chunkIndex * Number(start.chunkSize || CHUNK_BYTES);
          const bytes = await file.slice(startByte, Math.min(file.size, startByte + Number(start.chunkSize || CHUNK_BYTES))).arrayBuffer();
          await api('dataset-transfer-import-chunk', {
            transferId,
            fileId: asset.id,
            chunkIndex,
            data: bytesBase64(bytes),
          });
          if (asset.kind === 'pdf') {
            await api('dataset-transfer-import-commit-material-chunk', {
              transferId,
              fileId: asset.id,
              chunkIndex,
            });
          }
          status(`Import wird hochgeladen … Datei ${fileIndex + 1} von ${packageAssets.length}, Abschnitt ${chunkIndex + 1} von ${chunkCount}`);
        }
        if (asset.kind === 'image') {
          await api('dataset-transfer-import-commit-image', { transferId, fileId: asset.id });
        } else if (asset.kind === 'pdf') {
          await api('dataset-transfer-import-verify-file', { transferId, fileId: asset.id });
        }
      }
      const historyAssets = packageAssets
        .filter((asset) => asset.kind === 'history-json' || asset.kind === 'compression-backup')
        .sort((left, right) => {
          const rank = (asset) => asset.kind === 'compression-backup'
            ? 0
            : asset.historyType === 'compression-run' ? 1 : 2;
          return rank(left) - rank(right);
        });
      for (let index = 0; index < historyAssets.length; index += 1) {
        await api('dataset-transfer-import-commit-history-file', {
          transferId,
          fileId: historyAssets[index].id,
        });
        status(`Änderungs- und Sicherungshistorien werden übernommen … ${index + 1} von ${historyAssets.length}`);
      }
      status('Paket wird geprüft und vollständig veröffentlicht …');
      const result = await api('dataset-transfer-import-finish', { transferId });
      completed = true;
      try {
        await cleanupTransfer(transferId, packageAssets, false);
      } catch (cleanupError) {
        transferId = '';
        if (typeof listDatasets === 'function') await listDatasets();
        status(`Datensatz „${result.name}“ wurde importiert, temporäre Transferdateien konnten aber nicht vollständig entfernt werden: ${cleanupError.message}`, 'error');
        return;
      }
      transferId = '';
      if (typeof listDatasets === 'function') await listDatasets();
      status(result.message || `Datensatz „${result.name}“ wurde importiert.`, 'success');
    } catch (error) {
      let message = `Import fehlgeschlagen: ${error.message}`;
      if (transferId && !completed) {
        try {
          await cleanupTransfer(transferId, packageAssets, true);
        } catch (cleanupError) {
          message += ` Der temporäre Import konnte nicht entfernt werden: ${cleanupError.message}`;
        }
      }
      status(message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function cleanupTransfer(transferId, assets, abort) {
    for (const asset of assets) {
      await api('dataset-transfer-import-cleanup-file', {
        transferId,
        fileId: asset.id,
        abort,
      });
    }
    await api('dataset-transfer-import-cleanup-finish', { transferId });
  }

  function getImportInput() {
    if (importInput) return importInput;
    importInput = document.createElement('input');
    importInput.type = 'file';
    importInput.multiple = true;
    importInput.setAttribute('webkitdirectory', '');
    importInput.setAttribute('directory', '');
    importInput.hidden = true;
    importInput.addEventListener('change', () => {
      const selectedFiles = Array.from(importInput.files || []);
      importInput.value = '';
      if (selectedFiles.length) importPackage(selectedFiles);
    });
    document.body.append(importInput);
    return importInput;
  }

  function addTransferButtons() {
    document.querySelectorAll('.dataset-admin-row').forEach((row) => {
      if (row.querySelector('[data-dataset-transfer]')) return;
      const name = row.querySelector('.dataset-admin-name')?.textContent?.trim();
      if (!name) return;
      for (const [action, label] of [['export', 'lokal exportieren'], ['import', 'von lokal importieren']]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn';
        button.dataset.datasetTransfer = action;
        button.dataset.datasetName = name;
        button.textContent = label;
        button.disabled = busy;
        button.addEventListener('click', () => {
          if (busy) return;
          if (action === 'export') exportDataset(name);
          else chooseImportFolder();
        });
        row.append(button);
      }
    });
  }

  function install() {
    const style = document.createElement('style');
    style.textContent = '.dataset-admin-row{grid-template-columns:minmax(160px,1fr) repeat(4,auto)}@media(max-width:700px){.dataset-admin-row{grid-template-columns:1fr}}';
    document.head.append(style);
    const list = q('#datasetAdminList');
    if (!list) return;
    new MutationObserver(addTransferButtons).observe(list, { childList: true, subtree: true });
    addTransferButtons();
  }

  window.FarbatlasDatasetTransfer = Object.freeze({ exportDataset, importPackage });
  install();
})();
