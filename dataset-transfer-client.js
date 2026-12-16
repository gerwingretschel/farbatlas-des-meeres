/* Farbatlas: password-protected complete dataset backup and restore */
(() => {
  'use strict';

  const API = '/api/farbatlas';
  const CHUNK_BYTES = 384 * 1024;
  const BACKUP_ITERATIONS = 310000;
  const ENCRYPTED_FORMAT = 'farbatlas-dataset-encrypted';
  const ARCHIVE_MAGIC = 'FARBATLAS-BACKUP-2\n';
  const q = (selector) => document.querySelector(selector);
  const encoder = new TextEncoder();
  let busy = false;
  let importInput;
  let archiveInput;
  let activeTransferId = '';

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

  function randomBytes(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytes;
  }

  async function deriveBackupKey(password, salt, iterations = BACKUP_ITERATIONS) {
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function encryptBlob(blob, key) {
    const iv = randomBytes(12);
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await blob.arrayBuffer());
    const result = new Blob([encrypted], { type: 'application/octet-stream' });
    return { blob: result, iv: bytesBase64(iv), bytes: result.size, sha256: await sha256(result) };
  }

  async function decryptBlob(blob, key, iv) {
    try {
      const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64Bytes(iv) }, key, await blob.arrayBuffer());
      return new Blob([decrypted]);
    } catch {
      throw new Error('Das Sicherungspasswort ist falsch oder das lokale Paket ist beschädigt.');
    }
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

  function triggerDownload(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function createArchive(manifest, entries) {
    const entryHeaders = [];
    let offset = 0;
    for (const entry of entries) {
      entryHeaders.push({ path: entry.path, offset, bytes: entry.blob.size });
      offset += entry.blob.size;
    }
    const header = encoder.encode(JSON.stringify({ manifest, entries: entryHeaders }));
    const length = new Uint8Array(4);
    new DataView(length.buffer).setUint32(0, header.length);
    return new Blob([encoder.encode(ARCHIVE_MAGIC), length, header, ...entries.map((entry) => entry.blob)], { type: 'application/x-farbatlas-backup' });
  }

  async function archiveFiles(file) {
    const magic = encoder.encode(ARCHIVE_MAGIC);
    const prefix = new Uint8Array(await file.slice(0, magic.length + 4).arrayBuffer());
    if (prefix.length !== magic.length + 4 || !magic.every((byte, index) => prefix[index] === byte)) {
      throw new Error('Die ausgewählte Datei ist keine unterstützte Farbatlas-Sicherung.');
    }
    const headerLength = new DataView(prefix.buffer, prefix.byteOffset + magic.length, 4).getUint32(0);
    if (!headerLength || headerLength > 4 * 1024 * 1024) throw new Error('Der Sicherungsdatei-Kopf ist ungültig.');
    const dataStart = magic.length + 4 + headerLength;
    if (dataStart > file.size) throw new Error('Die Sicherungsdatei ist unvollständig.');
    let header;
    try { header = JSON.parse(await file.slice(magic.length + 4, dataStart).text()); } catch {
      throw new Error('Der Sicherungsdatei-Kopf ist beschädigt.');
    }
    const files = new Map([['manifest.json', new Blob([JSON.stringify(header.manifest)], { type: 'application/json' })]]);
    for (const entry of header.entries || []) {
      const offset = Number(entry.offset);
      const bytes = Number(entry.bytes);
      if (!entry.path || !Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(bytes) || bytes < 0 || dataStart + offset + bytes > file.size) {
        throw new Error('Die Sicherungsdatei enthält einen ungültigen Dateieintrag.');
      }
      if (files.has(entry.path)) throw new Error(`Die Sicherungsdatei enthält „${entry.path}“ mehrfach.`);
      files.set(entry.path, file.slice(dataStart + offset, dataStart + offset + bytes));
    }
    return files;
  }

  /* Farbatlas readable JPG/PDF sidecar export v1 */

  const READABLE_EXPORT_ROOT = 'Lesbare Dateien';

  function safeReadableExportName(value, fallback) {

    const raw = String(value || fallback || 'Datei')

      .normalize('NFKC')

      .replace(/[<>:"/\|?*\u0000-\u001f]/g, '_')

      .replace(/[. ]+$/g, '')

      .trim();

    return (raw || String(fallback || 'Datei')).slice(0, 140);

  }

  function uniqueReadablePath(usedPaths, directory, preferredName, extension) {

    const withoutExtension = String(preferredName || '').replace(/\.[^.]+$/u, '');

    const base = safeReadableExportName(withoutExtension, 'Datei');

    let counter = 1;

    let fileName = base + extension;

    let fullPath = directory + '/' + fileName;

    while (usedPaths.has(fullPath.toLocaleLowerCase('de-DE'))) {

      counter += 1;

      fileName = base + ' (' + counter + ')' + extension;

      fullPath = directory + '/' + fileName;

    }

    usedPaths.add(fullPath.toLocaleLowerCase('de-DE'));

    return fullPath;

  }

  /* Originale Farbatlas-Bildnamen v2 */
  function readableImageBaseName(image, index) {
    // Das vollständige #getrennte Namensschema für Familie, Gattung, Art usw. behalten.
    const original = String(image?.name || image?.fileName || image?.originalImportedName || '').trim();
    const leaf = original.split(/[\/\\]/).pop();
    if (leaf) return safeReadableExportName(leaf, 'Bild ' + (index + 1)).replace(/\.[^.]+$/u, '');
    return safeReadableExportName(image?.title || 'Bild ' + (index + 1), 'Bild ' + (index + 1)).replace(/\.[^.]+$/u, '');
  }

  async function imageElementForBlob(blob) {

    const objectUrl = URL.createObjectURL(blob);

    try {

      const image = new Image();

      image.decoding = 'async';

      await new Promise((resolve, reject) => {

        image.onload = resolve;

        image.onerror = () => reject(new Error('Eine Bilddatei konnte nicht als JPG gelesen werden.'));

        image.src = objectUrl;

      });

      return image;

    } finally {

      URL.revokeObjectURL(objectUrl);

    }

  }

  async function asJpegBlob(blob) {

    const signature = new Uint8Array(await blob.slice(0, 3).arrayBuffer());

    if (signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff) {

      return new Blob([await blob.arrayBuffer()], { type: 'image/jpeg' });

    }

    let drawable;

    let closeDrawable = false;

    if (typeof createImageBitmap === 'function') {

      drawable = await createImageBitmap(blob);

      closeDrawable = typeof drawable.close === 'function';

    } else {

      drawable = await imageElementForBlob(blob);

    }

    try {

      const width = Number(drawable.width || drawable.naturalWidth);

      const height = Number(drawable.height || drawable.naturalHeight);

      if (!width || !height) throw new Error('Eine Bilddatei besitzt keine gültigen Abmessungen.');

      const canvas = document.createElement('canvas');

      canvas.width = width;

      canvas.height = height;

      const context = canvas.getContext('2d', { alpha: false });

      if (!context) throw new Error('JPG-Konvertierung ist in diesem Browser nicht verfügbar.');

      context.fillStyle = '#ffffff';

      context.fillRect(0, 0, width, height);

      context.drawImage(drawable, 0, 0, width, height);

      const jpeg = await new Promise((resolve, reject) => canvas.toBlob(

        (value) => value ? resolve(value) : reject(new Error('JPG-Datei konnte nicht erzeugt werden.')),

        'image/jpeg',

        0.95,

      ));

      return jpeg;

    } finally {

      if (closeDrawable) drawable.close();

    }

  }

  async function writeReadableJpeg(root, image, index, variant, blob, usedPaths) {

    if (!root) return;

    const jpeg = await asJpegBlob(blob);

    const directory = variant === 'thumbnail'

      ? READABLE_EXPORT_ROOT + '/Bilder (JPG)/Vorschaubilder'

      : READABLE_EXPORT_ROOT + '/Bilder (JPG)/Originale';

    const baseName = readableImageBaseName(image, index);

    const path = uniqueReadablePath(usedPaths, directory, baseName, '.jpg');

    await writeFile(root, path, jpeg);

  }

  async function assertCompletePdf(blob, expectedBytes, expectedHash, label) {

    if (blob.size !== Number(expectedBytes)) throw new Error('Lernmaterial „' + label + '“ ist unvollständig.');

    const signature = new TextDecoder('ascii').decode(await blob.slice(0, 5).arrayBuffer());

    if (signature !== '%PDF-') throw new Error('Lernmaterial „' + label + '“ ist keine gültige PDF-Datei.');

    const actualHash = await sha256(blob);

    if (actualHash !== String(expectedHash || '').toLowerCase()) {

      throw new Error('Lernmaterial „' + label + '“ ist unvollständig oder beschädigt.');

    }

  }

  async function writeReadablePdf(root, node, index, blob, usedPaths) {

    if (!root) return;

    const preferred = node?.fileName || node?.title || 'Unterrichtsmaterial ' + (index + 1) + '.pdf';

    const numbered = String(index + 1).padStart(3, '0') + ' - ' + preferred;

    const path = uniqueReadablePath(

      usedPaths,

      READABLE_EXPORT_ROOT + '/Unterrichtsmaterialien (PDF)',

      numbered,

      '.pdf',

    );

    await writeFile(root, path, new Blob([await blob.arrayBuffer()], { type: 'application/pdf' }));

  }

  async function writeReadableExportInfo(root) {

    if (!root) return;

    const text = [

      'FARBATLAS – DIREKT LESBARE KOPIEN',

      '',

      'Dieser Ordner enthält unverschlüsselte JPG- und PDF-Kopien zur direkten lokalen Nutzung.',

      'Die geschützten Dateien im Ordner "encrypted" und manifest.json bleiben für den vollständigen Wiederimport erforderlich.',

      'Zum Wiederimport immer den vollständigen Exportordner unverändert auswählen.',

      'Die lesbaren Kopien dürfen entfernt werden; dadurch gehen jedoch nur diese Zusatzkopien verloren, nicht die geschützte Sicherung.',

    ].join('\n');

    await writeFile(root, READABLE_EXPORT_ROOT + '/README.txt', text);

  }


  async function exportDataset(sourceName) {
    if (busy) return;

    // This must be the first privileged operation after the button click. Prompt/confirm
    // calls before this await consume the transient browser user activation.
    let parent = null;
    if (window.isSecureContext && typeof window.showDirectoryPicker === 'function') {
      try {
        status('Bitte den lokalen Speicherort auswählen …');
        parent = await window.showDirectoryPicker({ mode: 'readwrite', id: 'farbatlas-dataset-transfer' });
      } catch (error) {
        if (error.name === 'AbortError') return;
        if (!['NotAllowedError', 'SecurityError'].includes(error.name)) {
          status(`Lokaler Speicherort konnte nicht geöffnet werden: ${error.message}`, 'error');
          return;
        }
        // Permission-policy and browser restrictions still get the download fallback.
        parent = null;
      }
    }

    let datasetName = await window.FarbatlasDialogs.prompt(`Neuer Name für die lokale Kopie von „${sourceName}“:`, `${sourceName} (Kopie)`);
    if (datasetName === null) return;
    datasetName = datasetName.trim();
    if (!datasetName) {
      status('Der neue Datensatzname darf nicht leer sein.', 'error');
      return;
    }
    const password = await window.FarbatlasDialogs.prompt(`Neues Passwort für „${datasetName}“ und die lokale Sicherung eingeben:`);
    if (password === null) return;
    if (!password.trim()) {
      status('Das neue Datensatz- und Sicherungspasswort darf nicht leer sein.', 'error');
      return;
    }
    const repeat = await window.FarbatlasDialogs.prompt('Neues Passwort zur Bestätigung nochmals eingeben:');
    if (repeat === null) return;
    if (password !== repeat) {
      status('Die beiden Passwörter stimmen nicht überein.', 'error');
      return;
    }
    if (!await window.FarbatlasDialogs.confirm('Die lokale Sicherung wird mit diesem Passwort verschlüsselt. Ohne das Passwort kann sie nicht importiert oder wiederhergestellt werden. Fortfahren?')) return;

    setBusy(true);
    const folderName = safeFolderName(datasetName);
    let packageDirectory = null;
    let folderCreated = false;
    const packageEntries = [];
    try {
      status('Datensatzdaten und Passwortschutz werden vorbereitet …');
      // Fetch and validate all server metadata before creating a local target folder.
      const bundle = await api('dataset-transfer-export-info', { name: sourceName, datasetName, password });
      if (parent) {
        await ensureNoExistingFolder(parent, folderName);
        packageDirectory = await parent.getDirectoryHandle(folderName, { create: true });
        folderCreated = true;
      }

      const salt = randomBytes(16);
      const key = await deriveBackupKey(password, salt);
      const files = [];
      const encryptedFiles = [];
      let fileNumber = 0;
      const persist = async (path, blob) => {
        if (packageDirectory) await writeFile(packageDirectory, path, blob);
        else packageEntries.push({ path, blob });
      };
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
        const encryptedPath = `encrypted/${id}.bin`;
        const encrypted = await encryptBlob(blob, key);
        files.push(file);
        encryptedFiles.push({ path: encryptedPath, iv: encrypted.iv, bytes: encrypted.bytes, sha256: encrypted.sha256 });
        await persist(encryptedPath, encrypted.blob);
        return file;
      };

      const images = Array.isArray(bundle.payload?.images) ? bundle.payload.images : [];

      const readableExportPaths = new Set();

      await writeReadableExportInfo(packageDirectory);
      for (let index = 0; index < images.length; index += 1) {
        const image = images[index];
        if (image?.imageKey) {
          const result = await api('get-image', { name: sourceName, imageKey: image.imageKey });
          const blob = new Blob([base64Bytes(result.data)], { type: result.type || 'image/jpeg' });
          await addAsset({ path: (id) => `assets/images/${id}.bin`, kind: 'image', ownerIndex: index, variant: 'teaching', blob, contentType: result.type || 'image/jpeg' });
          await writeReadableJpeg(packageDirectory, image, index, 'teaching', blob, readableExportPaths);
        } else if (/^data:image\//i.test(String(image?.src || '')) && !/^data:image\/svg\+xml/i.test(String(image.src))) {
          const response = await fetch(image.src);
          if (!response.ok) throw new Error(`Bild „${image.name || index + 1}“ konnte nicht gelesen werden.`);
          const blob = await response.blob();
          await addAsset({ path: (id) => `assets/images/${id}.bin`, kind: 'image', ownerIndex: index, variant: 'teaching', blob, contentType: blob.type || 'image/jpeg' });
          await writeReadableJpeg(packageDirectory, image, index, 'teaching', blob, readableExportPaths);
        }
        if (image?.thumbnailKey) {
          const result = await api('get-image', { name: sourceName, imageKey: image.thumbnailKey });
          const blob = new Blob([base64Bytes(result.data)], { type: result.type || 'image/jpeg' });
          await addAsset({ path: (id) => `assets/images/${id}.bin`, kind: 'image', ownerIndex: index, variant: 'thumbnail', blob, contentType: result.type || 'image/jpeg' });
          await writeReadableJpeg(packageDirectory, image, index, 'thumbnail', blob, readableExportPaths);
        }
        status(`Bilder werden verschlüsselt und exportiert … ${index + 1} von ${images.length}`);
      }

      const nodes = Array.isArray(bundle.materials?.nodes) ? bundle.materials.nodes : [];
      const pdfs = nodes.filter((node) => node.type === 'pdf');
      for (let index = 0; index < pdfs.length; index += 1) {
        const node = pdfs[index];
        const chunks = [];
        for (let chunkIndex = 0; chunkIndex < Number(node.chunkCount || 0); chunkIndex += 1) {
          const result = await api('material-download-chunk', { name: sourceName, materialId: node.id, chunkIndex });
          chunks.push(base64Bytes(result.data));
        }
        const blob = new Blob(chunks, { type: 'application/pdf' });
        await assertCompletePdf(blob, node.bytes, node.sha256, node.fileName || node.title);

          await writeReadablePdf(packageDirectory, node, index, blob, readableExportPaths);
        await addAsset({ path: (id) => `assets/materials/${id}.pdf`, kind: 'pdf', materialId: node.id, blob, contentType: 'application/pdf', hash: String(node.sha256).toLowerCase() });
        status(`Lernmaterialien werden verschlüsselt und exportiert … ${index + 1} von ${pdfs.length}`);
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
          if (Number(result.bytes) !== Number(history.bytes) || Number(result.chunkCount) !== chunkCount) throw new Error('Die Verlaufsdatei besitzt eine ungültige Abschnittsanzahl.');
          contentType = result.type || contentType;
          chunks.push(base64Bytes(result.data));
        }
        const blob = new Blob(chunks, { type: contentType || 'application/json' });
        if (blob.size !== Number(history.bytes) || await sha256(blob) !== String(history.sha256).toLowerCase()) throw new Error('Eine Verlaufs- oder Bild-Rücksicherungsdatei ist unvollständig oder beschädigt.');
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
        status(`Änderungs- und Sicherungshistorien werden verschlüsselt und exportiert … ${index + 1} von ${historyFiles.length}`);
      }

      const logicalManifest = {
        format: bundle.format,
        version: bundle.version,
        datasetName: bundle.datasetName,
        credential: bundle.credential,
        payload: bundle.payload,
        materials: bundle.materials,
        files,
      };
      const metadataEncrypted = await encryptBlob(new Blob([JSON.stringify(logicalManifest)], { type: 'application/json' }), key);
      const metadataPath = 'encrypted/metadata.bin';
      await persist(metadataPath, metadataEncrypted.blob);
      const manifest = {
        format: ENCRYPTED_FORMAT,
        version: 2,
        crypto: { algorithm: 'AES-GCM', kdf: 'PBKDF2-SHA-256', iterations: BACKUP_ITERATIONS, salt: bytesBase64(salt) },
        metadata: { path: metadataPath, iv: metadataEncrypted.iv, bytes: metadataEncrypted.bytes, sha256: metadataEncrypted.sha256 },
        files: encryptedFiles,
      };

      if (packageDirectory) {
        // Written last: its presence means that all encrypted payload files are complete.
        await writeFile(packageDirectory, 'manifest.json', JSON.stringify(manifest, null, 2));
        status(`Datensatz „${datasetName}“ wurde vollständig verschlüsselt in den Ordner „${folderName}“ exportiert.`, 'success');
      } else {
        const archive = createArchive(manifest, packageEntries);
        triggerDownload(archive, `${folderName}.farbatlas`);
        status(`Datensatz „${datasetName}“ wurde als verschlüsselte Datei „${folderName}.farbatlas“ exportiert.`, 'success');
      }
    } catch (error) {
      let cleanupMessage = '';
      if (folderCreated && parent) {
        try {
          await parent.removeEntry(folderName, { recursive: true });
          folderCreated = false;
        } catch (cleanupError) {
          cleanupMessage = ` Der unvollständige Ordner „${folderName}“ konnte nicht automatisch entfernt werden: ${cleanupError.message}`;
        }
      }
      status(`Export fehlgeschlagen: ${error.message}.${cleanupMessage}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  function packageFiles(selectedFiles) {
    if (selectedFiles instanceof Map) return selectedFiles;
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
      const path = selected.path ? relative : parts.length > 1 ? parts.slice(1).join('/') : file.name;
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
    showImportFallbackChooser();
  }

  function showImportFallbackChooser() {
    q('#datasetTransferImportChooser')?.remove();
    const chooser = document.createElement('div');
    chooser.id = 'datasetTransferImportChooser';
    chooser.className = 'dataset-transfer-import-chooser';
    chooser.innerHTML = '<strong>Lokale Sicherung auswählen</strong><button type="button" class="btn" data-import-archive>Verschlüsselte .farbatlas-Datei</button><button type="button" class="btn" data-import-folder>Älteren Paketordner</button><button type="button" class="btn" data-import-cancel>Abbrechen</button>';
    chooser.querySelector('[data-import-archive]').onclick = () => { chooser.remove(); getArchiveInput().click(); };
    chooser.querySelector('[data-import-folder]').onclick = () => { chooser.remove(); getImportInput().click(); };
    chooser.querySelector('[data-import-cancel]').onclick = () => chooser.remove();
    (q('#datasetAdminPanel') || document.body).append(chooser);
  }

  async function unlockPackage(files) {
    const manifestFile = files.get('manifest.json');
    if (!manifestFile) throw new Error('Im ausgewählten Paket fehlt manifest.json.');
    let manifest;
    try { manifest = JSON.parse(await manifestFile.text()); } catch { throw new Error('manifest.json enthält kein gültiges JSON.'); }
    if (manifest?.format === 'farbatlas-dataset' && Number(manifest.version) === 1) {
      return { manifest, getAsset: async (asset) => files.get(asset.path) };
    }
    if (manifest?.format !== ENCRYPTED_FORMAT || Number(manifest.version) !== 2) {
      throw new Error('Das ausgewählte Paket ist keine unterstützte Farbatlas-Datensatzsicherung.');
    }
    if (manifest.crypto?.algorithm !== 'AES-GCM' || manifest.crypto?.kdf !== 'PBKDF2-SHA-256') throw new Error('Das Verschlüsselungsverfahren dieser Sicherung wird nicht unterstützt.');
    const iterations = Number(manifest.crypto.iterations);
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 2000000) throw new Error('Die Schlüsselableitung der Sicherung ist ungültig.');
    const password = await window.FarbatlasDialogs.prompt('Passwort der lokalen Farbatlas-Sicherung eingeben:');
    if (password === null) throw new Error('Import abgebrochen.');
    const key = await deriveBackupKey(password, base64Bytes(manifest.crypto.salt), iterations);
    const metadataInfo = manifest.metadata;
    const metadataBlob = files.get(metadataInfo?.path);
    if (!metadataBlob || metadataBlob.size !== Number(metadataInfo.bytes) || await sha256(metadataBlob) !== String(metadataInfo.sha256).toLowerCase()) {
      throw new Error('Die verschlüsselten Metadaten fehlen oder sind beschädigt.');
    }
    const decryptedMetadata = await decryptBlob(metadataBlob, key, metadataInfo.iv);
    let logicalManifest;
    try { logicalManifest = JSON.parse(await decryptedMetadata.text()); } catch { throw new Error('Die entschlüsselten Metadaten sind beschädigt.'); }
    if (logicalManifest?.format !== 'farbatlas-dataset' || Number(logicalManifest.version) !== 1) throw new Error('Die entschlüsselten Paketmetadaten sind ungültig.');
    if (!Array.isArray(manifest.files) || manifest.files.length !== logicalManifest.files?.length) throw new Error('Die verschlüsselte Dateiliste ist unvollständig.');
    return {
      manifest: logicalManifest,
      getAsset: async (asset, index) => {
        const info = manifest.files[index];
        const encrypted = files.get(info?.path);
        if (!encrypted || encrypted.size !== Number(info.bytes) || await sha256(encrypted) !== String(info.sha256).toLowerCase()) throw new Error(`Die verschlüsselte Paketdatei ${index + 1} fehlt oder ist beschädigt.`);
        const decrypted = await decryptBlob(encrypted, key, info.iv);
        if (decrypted.size !== Number(asset.bytes) || await sha256(decrypted) !== String(asset.sha256).toLowerCase()) throw new Error(`Paketdatei „${asset.path}“ ist nach der Entschlüsselung beschädigt.`);
        return decrypted;
      },
    };
  }

  async function importArchive(file) {
    try {
      await importPackage(await archiveFiles(file));
    } catch (error) {
      status(`Import fehlgeschlagen: ${error.message}`, 'error');
    }
  }

  async function importPackage(selectedFiles) {
    if (busy) return;
    let transferId = '';
    let completed = false;
    setBusy(true);
    try {
      const packageData = await unlockPackage(packageFiles(selectedFiles));
      const manifest = packageData.manifest;
      const start = await api('dataset-transfer-import-start', { manifest });
      transferId = start.transferId;
      activeTransferId = transferId;
      const packageAssets = Array.isArray(manifest.files) ? manifest.files : [];
      for (let fileIndex = 0; fileIndex < packageAssets.length; fileIndex += 1) {
        const asset = packageAssets[fileIndex];
        const file = await packageData.getAsset(asset, fileIndex);
        if (!file || file.size !== Number(asset.bytes)) throw new Error(`Paketdatei „${asset.path}“ fehlt oder besitzt eine abweichende Größe.`);
        const chunkCount = Math.ceil(file.size / Number(start.chunkSize || CHUNK_BYTES));
        for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
          const startByte = chunkIndex * Number(start.chunkSize || CHUNK_BYTES);
          const bytes = await file.slice(startByte, Math.min(file.size, startByte + Number(start.chunkSize || CHUNK_BYTES))).arrayBuffer();
          await api('dataset-transfer-import-chunk', { transferId, fileId: asset.id, chunkIndex, data: bytesBase64(bytes) });
          if (asset.kind === 'pdf') await api('dataset-transfer-import-commit-material-chunk', { transferId, fileId: asset.id, chunkIndex });
          status(`Import wird hochgeladen … Datei ${fileIndex + 1} von ${packageAssets.length}, Abschnitt ${chunkIndex + 1} von ${chunkCount}`);
        }
        if (asset.kind === 'image') await api('dataset-transfer-import-commit-image', { transferId, fileId: asset.id });
        else if (asset.kind === 'pdf') await api('dataset-transfer-import-verify-file', { transferId, fileId: asset.id });
      }
      const historyAssets = packageAssets
        .filter((asset) => asset.kind === 'history-json' || asset.kind === 'compression-backup')
        .sort((left, right) => {
          const rank = (asset) => asset.kind === 'compression-backup' ? 0 : asset.historyType === 'compression-run' ? 1 : 2;
          return rank(left) - rank(right);
        });
      for (let index = 0; index < historyAssets.length; index += 1) {
        await api('dataset-transfer-import-commit-history-file', { transferId, fileId: historyAssets[index].id });
        status(`Änderungs- und Sicherungshistorien werden übernommen … ${index + 1} von ${historyAssets.length}`);
      }
      status('Paket wird geprüft und vollständig veröffentlicht …');
      const result = await api('dataset-transfer-import-finish', { transferId });
      completed = true;
      try {
        await cleanupTransfer(transferId, false);
      } catch (cleanupError) {
        transferId = '';
        activeTransferId = '';
        if (typeof listDatasets === 'function') await listDatasets();
        status(`Datensatz „${result.name}“ wurde importiert; die automatische Ablaufbereinigung entfernt verbliebene Transferdaten. ${cleanupError.message}`, 'error');
        return;
      }
      transferId = '';
      activeTransferId = '';
      if (typeof listDatasets === 'function') await listDatasets();
      status(result.message || `Datensatz „${result.name}“ wurde importiert.`, 'success');
    } catch (error) {
      let message = `Import fehlgeschlagen: ${error.message}`;
      if (transferId && !completed) {
        try { await cleanupTransfer(transferId, true); }
        catch (cleanupError) { message += ` Die serverseitige Ablaufbereinigung übernimmt die restliche Bereinigung: ${cleanupError.message}`; }
      }
      transferId = '';
      activeTransferId = '';
      status(message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function cleanupTransfer(transferId, abort) {
    await api('dataset-transfer-import-cleanup', { transferId, abort });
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

  function getArchiveInput() {
    if (archiveInput) return archiveInput;
    archiveInput = document.createElement('input');
    archiveInput.type = 'file';
    archiveInput.accept = '.farbatlas,application/x-farbatlas-backup,application/octet-stream';
    archiveInput.hidden = true;
    archiveInput.addEventListener('change', () => {
      const file = archiveInput.files?.[0];
      archiveInput.value = '';
      if (file) importArchive(file);
    });
    document.body.append(archiveInput);
    return archiveInput;
  }

  function addCentralImportButton() {
    const list = q('#datasetAdminList');
    if (!list || !list.parentNode || q('#datasetCentralImportButton')) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'dataset-central-import';
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'datasetCentralImportButton';
    button.className = 'btn';
    button.dataset.datasetTransfer = 'import-central';
    button.textContent = 'Datensatz aus lokaler Sicherung importieren';
    button.disabled = busy;
    button.addEventListener('click', () => {
      if (!busy) chooseImportFolder();
    });
    wrapper.append(button);
    list.parentNode.insertBefore(wrapper, list);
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

  function bestEffortAbort() {
    if (!activeTransferId) return;
    const token = sessionStorage.getItem('farbatlasAdminTokenV09') || '';
    if (!token) return;
    fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'dataset-transfer-import-cleanup', transferId: activeTransferId, abort: true }),
      keepalive: true,
    }).catch(() => {});
  }

  function install() {
    const style = document.createElement('style');
    style.textContent = '.dataset-admin-row{grid-template-columns:minmax(160px,1fr) repeat(4,auto)}.dataset-transfer-import-chooser{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;padding:.75rem;margin:.5rem 0;border:1px solid #c8b6dd;border-radius:.6rem;background:#fff}@media(max-width:700px){.dataset-admin-row{grid-template-columns:1fr}}';
    style.textContent += '.dataset-central-import{display:flex;flex-wrap:wrap;gap:.5rem;margin:1rem 0}.dataset-central-import .btn{max-width:100%;white-space:normal;text-align:center}';
    document.head.append(style);
    const list = q('#datasetAdminList');
    if (!list) return;
    addCentralImportButton();
    new MutationObserver(addTransferButtons).observe(list, { childList: true, subtree: true });
    window.addEventListener('pagehide', bestEffortAbort);
    addTransferButtons();
  }

  window.FarbatlasDatasetTransfer = Object.freeze({
    exportDataset,
    importPackage,
    importArchive,
    ...(window.__FARBATLAS_TEST__ ? {
      __test: {
        archiveFiles,
        createArchive,
        decryptBlob,
        deriveBackupKey,
        encryptBlob,
        packageFiles,
        unlockPackage,
      },
    } : {}),
  });
  install();
})();
