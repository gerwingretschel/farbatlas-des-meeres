/* Farbatlas: robuste, fortsetzbare Übertragung großer lokaler Exporte */
(() => {
  'use strict';

  if (window.__farbatlasLargeExportInstalled) return;
  window.__farbatlasLargeExportInstalled = true;

  const API_PATH = '/api/farbatlas';
  const DB_DIR = '.farbatlas-export-resume';
  const CACHE_DIR = 'cache';
  const STATE_FILE = 'state.json';
  const CACHE_VERSION = 1;
  const MAX_ATTEMPTS = 5;
  const REQUEST_TIMEOUT_MS = 45000;
  const RETRY_BASE_MS = 800;
  const PBKDF2_ITERATIONS = 310000;
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();
  const nativeFetch = window.fetch.bind(window);
  const nativePicker = typeof window.showDirectoryPicker === 'function'
    ? window.showDirectoryPicker.bind(window)
    : null;

  let exportContext = null;
  let counters = { network: 0, cached: 0, retries: 0, bytes: 0 };

  function status(message, type = '') {
    const element = document.querySelector('#datasetListStatus');
    if (!element) return;
    element.textContent = message;
    element.style.color = type === 'error' ? '#c44545' : type === 'success' ? '#16885a' : '';
  }

  function progress(message) {
    const mib = (counters.bytes / (1024 * 1024)).toFixed(1);
    status(`${message} · ${mib} MiB übertragen · ${counters.cached} Abschnitt(e) fortgesetzt · ${counters.retries} Wiederholung(en)`);
  }

  function sleep(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
    }
    return value;
  }

  function stableStringify(value) {
    return JSON.stringify(stableValue(value));
  }

  function bytesBase64(bytes) {
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, Math.min(bytes.length, index + 0x8000)));
    }
    return btoa(binary);
  }

  function base64Bytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  async function sha256Hex(value) {
    const bytes = typeof value === 'string' ? textEncoder.encode(value) : value;
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function randomHex(bytes = 16) {
    const value = crypto.getRandomValues(new Uint8Array(bytes));
    return [...value].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  async function deriveCacheKey(password, saltHex) {
    const salt = new Uint8Array(String(saltHex).match(/../g).map((part) => Number.parseInt(part, 16)));
    const base = await crypto.subtle.importKey('raw', textEncoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({
      name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS,
    }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function readOptionalFile(directory, path) {
    try {
      const parts = path.split('/');
      let current = directory;
      for (const part of parts.slice(0, -1)) current = await current.getDirectoryHandle(part);
      return await (await current.getFileHandle(parts.at(-1))).getFile();
    } catch (error) {
      if (error?.name === 'NotFoundError') return null;
      throw error;
    }
  }

  async function writeFile(directory, path, value) {
    const parts = path.split('/');
    let current = directory;
    for (const part of parts.slice(0, -1)) current = await current.getDirectoryHandle(part, { create: true });
    const file = await current.getFileHandle(parts.at(-1), { create: true });
    const writable = await file.createWritable();
    try { await writable.write(value); } finally { await writable.close(); }
  }

  async function removeResumeData(context) {
    try { await context.packageDirectory.removeEntry(DB_DIR, { recursive: true }); } catch (error) {
      if (error?.name !== 'NotFoundError') console.warn('Farbatlas: Resume-Daten konnten nicht entfernt werden.', error);
    }
  }

  async function saveState(context) {
    await writeFile(context.packageDirectory, `${DB_DIR}/${STATE_FILE}`, JSON.stringify(context.state, null, 2));
  }

  async function openCacheContext(packageDirectory, sourceName, datasetName, password) {
    const stateFile = await readOptionalFile(packageDirectory, `${DB_DIR}/${STATE_FILE}`);
    let state;
    if (stateFile) {
      state = JSON.parse(await stateFile.text());
      if (Number(state.version) !== CACHE_VERSION || state.sourceName !== sourceName || state.datasetName !== datasetName) {
        throw new Error('Der vorhandene Teil-Export gehört zu einem anderen Datensatz oder Zielnamen. Bitte den unvollständigen Zielordner umbenennen oder löschen.');
      }
    } else {
      state = {
        version: CACHE_VERSION,
        sourceName,
        datasetName,
        cacheSalt: randomHex(16),
        credentialSalt: randomHex(16),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completed: {},
      };
    }
    const key = await deriveCacheKey(password, state.cacheSalt);
    const context = { packageDirectory, sourceName, datasetName, password, key, state };
    if (stateFile) {
      const sentinel = await readOptionalFile(packageDirectory, `${DB_DIR}/sentinel.bin`);
      if (!sentinel) throw new Error('Der Fortsetzungsstand ist unvollständig. Bitte den unvollständigen Zielordner umbenennen oder löschen.');
      try {
        const bytes = new Uint8Array(await sentinel.arrayBuffer());
        const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12));
        if (textDecoder.decode(clear) !== `farbatlas:${sourceName}:${datasetName}`) throw new Error('sentinel');
      } catch {
        throw new Error('Das Passwort stimmt nicht mit dem unterbrochenen Export überein. Verwende dasselbe Exportpasswort oder lösche den unvollständigen Zielordner.');
      }
      progress('Unterbrochener Export wird fortgesetzt');
    } else {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, textEncoder.encode(`farbatlas:${sourceName}:${datasetName}`));
      const payload = new Uint8Array(iv.length + encrypted.byteLength);
      payload.set(iv, 0);
      payload.set(new Uint8Array(encrypted), iv.length);
      await writeFile(packageDirectory, `${DB_DIR}/sentinel.bin`, payload);
      await saveState(context);
    }
    return context;
  }

  async function cacheKeyFor(body) {
    const safe = { ...body };
    delete safe.password;
    return sha256Hex(stableStringify(safe));
  }

  async function readCachedResponse(context, body) {
    const key = await cacheKeyFor(body);
    const meta = context.state.completed[key];
    if (!meta) return null;
    const file = await readOptionalFile(context.packageDirectory, `${DB_DIR}/${CACHE_DIR}/${key}.bin`);
    if (!file || file.size !== Number(meta.encryptedBytes)) return null;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, context.key, bytes.subarray(12));
      const text = textDecoder.decode(clear);
      if (await sha256Hex(text) !== meta.sha256) return null;
      counters.cached += 1;
      return new Response(text, { status: meta.status, headers: meta.headers });
    } catch {
      return null;
    }
  }

  async function storeCachedResponse(context, body, response, text) {
    const key = await cacheKeyFor(body);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, context.key, textEncoder.encode(text));
    const payload = new Uint8Array(iv.length + encrypted.byteLength);
    payload.set(iv, 0);
    payload.set(new Uint8Array(encrypted), iv.length);
    await writeFile(context.packageDirectory, `${DB_DIR}/${CACHE_DIR}/${key}.bin`, payload);
    const headers = {};
    response.headers.forEach((value, name) => { headers[name] = value; });
    context.state.completed[key] = {
      status: response.status,
      headers,
      sha256: await sha256Hex(text),
      encryptedBytes: payload.byteLength,
      updatedAt: new Date().toISOString(),
    };
    context.state.updatedAt = new Date().toISOString();
    await saveState(context);
  }

  function retryableStatus(statusCode, text = '') {
    return statusCode === 408 || statusCode === 425 || statusCode === 429 || statusCode >= 500
      || /inactivity timeout|timed? out|gateway timeout|temporarily unavailable/i.test(text);
  }

  async function fetchAttempt(input, init, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const external = init?.signal;
    const abort = () => controller.abort(external?.reason);
    if (external) {
      if (external.aborted) abort();
      else external.addEventListener('abort', abort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(new DOMException('Zeitüberschreitung', 'TimeoutError')), timeoutMs);
    try { return await nativeFetch(input, { ...init, signal: controller.signal }); }
    finally {
      clearTimeout(timer);
      external?.removeEventListener?.('abort', abort);
    }
  }

  async function fetchWithRetry(input, init, body, options = {}) {
    const context = options.context || exportContext;
    const allowCache = Boolean(options.cache && context?.key && context?.packageDirectory);
    if (allowCache) {
      const cached = await readCachedResponse(context, body);
      if (cached) {
        progress(options.progress || 'Gespeicherter Abschnitt wird wiederverwendet');
        return cached;
      }
    }
    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetchAttempt(input, init, options.timeoutMs);
        const text = await response.text();
        if (!response.ok && retryableStatus(response.status, text) && attempt < MAX_ATTEMPTS) {
          counters.retries += 1;
          progress(`Zeitüberschreitung/Serverfehler – Versuch ${attempt + 1} von ${MAX_ATTEMPTS}`);
          await sleep(RETRY_BASE_MS * (2 ** (attempt - 1)) + Math.floor(Math.random() * 250));
          continue;
        }
        const rebuilt = new Response(text, { status: response.status, statusText: response.statusText, headers: response.headers });
        if (response.ok) {
          counters.network += 1;
          counters.bytes += textEncoder.encode(text).byteLength;
          if (allowCache) await storeCachedResponse(context, body, rebuilt.clone(), text);
        }
        progress(options.progress || 'Exportabschnitt wurde übertragen');
        return rebuilt;
      } catch (error) {
        lastError = error;
        if (attempt >= MAX_ATTEMPTS || (error?.name === 'AbortError' && init?.signal?.aborted)) break;
        counters.retries += 1;
        progress(`Verbindung unterbrochen – Versuch ${attempt + 1} von ${MAX_ATTEMPTS}`);
        await sleep(RETRY_BASE_MS * (2 ** (attempt - 1)) + Math.floor(Math.random() * 250));
      }
    }
    throw lastError || new Error('Exportanfrage ist nach mehreren Versuchen fehlgeschlagen.');
  }

  function requestInitFrom(originalInit, body) {
    return { ...originalInit, method: 'POST', body: JSON.stringify(body) };
  }

  async function jsonRequest(input, init, body, progressText) {
    const response = await fetchWithRetry(input, requestInitFrom(init, body), body, {
      cache: true,
      progress: progressText,
    });
    const text = await response.text();
    let value;
    try { value = JSON.parse(text); } catch { value = { error: text || `HTTP ${response.status}` }; }
    if (!response.ok) throw new Error(value.error || `HTTP ${response.status}`);
    return value;
  }

  async function robustCore(input, init, request) {
    const chunks = [];
    let chunkCount = 1;
    let expectedBytes = 0;
    let expectedHash = '';
    let credential;
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
      const result = await jsonRequest(input, init, {
        action: 'dataset-transfer-export-core-chunk',
        name: request.name,
        datasetName: request.datasetName,
        password: request.password,
        credentialSalt: exportContext.state.credentialSalt,
        chunkIndex,
      }, `Datensatz-Grunddaten: Abschnitt ${chunkIndex + 1} von ${chunkCount}`);
      chunkCount = Number(result.chunkCount);
      expectedBytes = Number(result.bytes);
      expectedHash = String(result.sha256 || '').toLowerCase();
      credential = result.credential;
      chunks.push(base64Bytes(result.data));
    }
    const bytes = new Uint8Array(chunks.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of chunks) { bytes.set(part, offset); offset += part.length; }
    if (bytes.length !== expectedBytes || await sha256Hex(bytes) !== expectedHash) {
      throw new Error('Die übertragenen Datensatz-Grunddaten sind unvollständig oder beschädigt.');
    }
    const core = JSON.parse(textDecoder.decode(bytes));
    core.credential = credential;
    return core;
  }

  async function describeHistory(input, init, request, candidate) {
    return jsonRequest(input, init, {
      action: 'dataset-transfer-export-history-describe',
      name: request.name,
      ...candidate,
    }, 'Änderungs- und Sicherungshistorie wird vorbereitet');
  }

  async function collectSimpleHistory(input, init, request, category, output) {
    let cursor = '';
    let page = 0;
    do {
      page += 1;
      const result = await jsonRequest(input, init, {
        action: 'dataset-transfer-export-history-list', name: request.name, category, cursor,
      }, `Historienliste „${category}“: Seite ${page}`);
      cursor = String(result.nextCursor || '');
      for (const sourceKey of result.keys || []) {
        const described = await describeHistory(input, init, request, { category, sourceKey });
        if (!described.skip && described.file) output.push(described.file);
      }
    } while (cursor);
  }

  async function collectCompressionHistory(input, init, request, output) {
    let cursor = '';
    let page = 0;
    do {
      page += 1;
      const result = await jsonRequest(input, init, {
        action: 'dataset-transfer-export-history-list', name: request.name, category: 'compression-runs', cursor,
      }, `Bild-Rücksicherungen: Listen-Seite ${page}`);
      cursor = String(result.nextCursor || '');
      for (const sourceKey of result.keys || []) {
        let offset = 0;
        let done = false;
        do {
          const runPage = await jsonRequest(input, init, {
            action: 'dataset-transfer-export-compression-run-page',
            name: request.name,
            sourceKey,
            offset,
          }, 'Bild-Rücksicherung wird in kleinen Paketen vorbereitet');
          if (runPage.skip) break;
          if (runPage.runFile && offset === 0) output.push(runPage.runFile);
          for (const candidate of runPage.backups || []) {
            const described = await describeHistory(input, init, request, {
              category: 'compression-backup',
              sourceKey: candidate.sourceKey,
              sourceRunId: candidate.sourceRunId,
              sourceImageKey: candidate.sourceImageKey,
              fileName: candidate.fileName,
            });
            if (!described.skip && described.file) output.push(described.file);
          }
          offset = Number(runPage.nextOffset || 0);
          done = Boolean(runPage.done);
        } while (!done);
      }
    } while (cursor);
  }

  async function robustExportInfo(input, init, request) {
    if (exportContext?.packageDirectory) {
      exportContext = await openCacheContext(exportContext.packageDirectory, request.name, request.datasetName, request.password);
    } else {
      exportContext = {
        sourceName: request.name,
        datasetName: request.datasetName,
        state: { credentialSalt: randomHex(16) },
        transient: true,
      };
    }
    counters = { network: 0, cached: 0, retries: 0, bytes: 0 };
    progress('Großer Export wird vorbereitet');
    const bundle = await robustCore(input, init, request);
    const historyFiles = [];
    await collectCompressionHistory(input, init, request, historyFiles);
    await collectSimpleHistory(input, init, request, 'course-audit', historyFiles);
    await collectSimpleHistory(input, init, request, 'material-audit', historyFiles);
    bundle.historyFiles = historyFiles;
    progress(`Vorbereitung abgeschlossen: ${historyFiles.length} Historien-/Sicherungsdatei(en)`);
    return new Response(JSON.stringify(bundle), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  async function robustImage(input, init, request) {
    const chunks = [];
    let chunkCount = 1;
    let type = 'image/jpeg';
    let bytes = 0;
    for (let chunkIndex = 0; chunkIndex < chunkCount; chunkIndex += 1) {
      const result = await jsonRequest(input, init, {
        action: 'dataset-transfer-export-image-chunk',
        name: request.name,
        imageKey: request.imageKey,
        chunkIndex,
      }, `Bild wird übertragen: Abschnitt ${chunkIndex + 1} von ${chunkCount}`);
      chunkCount = Number(result.chunkCount);
      bytes = Number(result.bytes);
      type = result.type || type;
      chunks.push(base64Bytes(result.data));
    }
    const all = new Uint8Array(chunks.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of chunks) { all.set(part, offset); offset += part.length; }
    if (all.length !== bytes) throw new Error('Ein Bild wurde unvollständig übertragen.');
    return new Response(JSON.stringify({ data: bytesBase64(all), type }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  }

  function isApiRequest(input) {
    try {
      const raw = typeof input === 'string' ? input : input.url;
      return new URL(raw, location.href).pathname === API_PATH;
    } catch { return false; }
  }

  async function interceptedFetch(input, init = {}) {
    if (!isApiRequest(input) || String(init.method || 'GET').toUpperCase() !== 'POST' || typeof init.body !== 'string') {
      return nativeFetch(input, init);
    }
    let body;
    try { body = JSON.parse(init.body); } catch { return nativeFetch(input, init); }

    if (body.action === 'dataset-transfer-export-info') {
      try { return await robustExportInfo(input, init, body); }
      catch (error) {
        status(`Exportvorbereitung fehlgeschlagen: ${error.message}`, 'error');
        throw error;
      }
    }
    if (body.action === 'get-image' && exportContext) return robustImage(input, init, body);

    const transferPart = [
      'material-download-chunk', 'dataset-transfer-export-history-file',
    ].includes(body.action);
    const cacheable = Boolean(exportContext?.key && transferPart);
    const retryable = transferPart || [
      'dataset-transfer-export-core-chunk', 'dataset-transfer-export-history-list',
      'dataset-transfer-export-history-describe', 'dataset-transfer-export-compression-run-page',
      'dataset-transfer-export-image-chunk',
    ].includes(body.action);
    if (retryable) return fetchWithRetry(input, init, body, { cache: cacheable });
    return nativeFetch(input, init);
  }

  function wrapDirectory(handle, level = 0) {
    return {
      kind: handle.kind,
      name: handle.name,
      isSameEntry: (...args) => handle.isSameEntry(...args),
      queryPermission: (...args) => handle.queryPermission(...args),
      requestPermission: (...args) => handle.requestPermission(...args),
      values: (...args) => handle.values(...args),
      entries: (...args) => handle.entries(...args),
      keys: (...args) => handle.keys(...args),
      getFileHandle: (...args) => handle.getFileHandle(...args),
      async getDirectoryHandle(name, options = {}) {
        if (level === 0 && !options.create) {
          try {
            const existing = await handle.getDirectoryHandle(name);
            const state = await readOptionalFile(existing, `${DB_DIR}/${STATE_FILE}`);
            if (state) {
              exportContext = { packageDirectory: existing, pendingResume: true };
              status(`Unterbrochener Export im Ordner „${name}“ erkannt; vorhandene Abschnitte werden fortgesetzt.`);
              throw new DOMException('Fortsetzbarer Farbatlas-Export', 'NotFoundError');
            }
            return wrapDirectory(existing, level + 1);
          } catch (error) {
            throw error;
          }
        }
        const child = await handle.getDirectoryHandle(name, options);
        if (level === 0 && options.create) {
          exportContext = { ...(exportContext || {}), packageDirectory: child, folderName: name };
        }
        return wrapDirectory(child, level + 1);
      },
      async removeEntry(name, options) {
        if (level === 0 && exportContext?.folderName === name && exportContext?.packageDirectory) {
          const state = await readOptionalFile(exportContext.packageDirectory, `${DB_DIR}/${STATE_FILE}`);
          if (state) {
            status(`Export unterbrochen. Der Fortschritt im Ordner „${name}“ wurde für die Fortsetzung aufbewahrt.`, 'error');
            return;
          }
        }
        return handle.removeEntry(name, options);
      },
      resolve: (...args) => handle.resolve(...args),
    };
  }

  if (nativePicker) {
    window.showDirectoryPicker = async (options = {}) => {
      const handle = await nativePicker(options);
      if (options?.mode !== 'readwrite') return handle;
      exportContext = null;
      return wrapDirectory(handle, 0);
    };
  }
  window.fetch = interceptedFetch;

  const observer = new MutationObserver(() => {
    const message = document.querySelector('#datasetListStatus')?.textContent || '';
    if (exportContext?.key && /vollständig.*exportiert|export.*vollständig/i.test(message)) {
      const completed = exportContext;
      exportContext = null;
      setTimeout(() => removeResumeData(completed), 0);
    }
  });
  const statusElement = document.querySelector('#datasetListStatus');
  if (statusElement) observer.observe(statusElement, { childList: true, characterData: true, subtree: true });

  window.FarbatlasLargeExport = Object.freeze({
    version: '1.0.0',
    stableStringify,
    sha256Hex,
    retryableStatus,
    removeResumeData: () => exportContext ? removeResumeData(exportContext) : Promise.resolve(),
  });
})();
