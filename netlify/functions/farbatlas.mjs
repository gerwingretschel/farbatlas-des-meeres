import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import { createLazyStores } from "./lib/lazy-stores.mjs";
import {
  ValidationError,
  applyContentChanges,
  createPasswordRecord,
  datasetKey,
  normalizeCourseLeaderInput,
  normalizeName,
  normalizeUsername,
  publicCourseLeader,
  userKey,
  verifyPassword,
} from "./lib/course-utils.mjs";
import {
  IMAGE_RULES,
  compressionBackupKey,
  compressionRunCounts,
  compressionRunKey,
  createCompressionRunId,
  newCompressionRun,
  publicCompressionRun,
  sha256,
  validateCompressedReplacement,
  validateCompressionRunId,
  validateImageKey,
} from "./lib/image-compression-utils.mjs";
import {
  imageSha256,
  thumbnailCondition,
  thumbnailKeyFor,
  validateImageVariant,
} from "./lib/thumbnail-utils.mjs";
import {
  MATERIAL_RULES,
  assertExpectedVersion,
  assertFolder,
  assertValidTree,
  cleanMaterialTitle,
  cleanPdfFileName,
  cleanSha256,
  createFolderNode,
  createPdfNode,
  emptyMaterialManifest,
  expectedChunks,
  finalizeManifest,
  materialFileKey,
  materialManifestKey,
  materialUploadChunkKey,
  materialUploadMetaKey,
  moveNode,
  publicMaterialManifest,
  removeNodes,
  renameNode,
  validateMaterialId,
  validatePdfHeader,
  validateUploadId,
} from "./lib/material-utils.mjs";

const STORES = Object.freeze({
  DATASETS: "farbatlas-datasets-v10",
  IMAGES: "farbatlas-images-v10",
  COURSE_LEADERS: "farbatlas-course-leaders-v1",
  AUDIT: "farbatlas-course-audit-v1",
  AUTH: "farbatlas-auth-throttle-v1",
  IMAGE_BACKUPS: "farbatlas-image-backups-v1",
  MATERIAL_MANIFESTS: "farbatlas-material-manifests-v1",
  MATERIAL_FILES: "farbatlas-material-files-v1",
  MATERIAL_UPLOADS: "farbatlas-material-uploads-v1",
  MATERIAL_AUDIT: "farbatlas-material-audit-v1",
  TRANSFER_STAGING: "farbatlas-transfer-staging-v1",
});
const STORE_BINDINGS = Object.freeze({
  datasets: STORES.DATASETS,
  images: STORES.IMAGES,
  courseLeaders: STORES.COURSE_LEADERS,
  audit: STORES.AUDIT,
  auth: STORES.AUTH,
  imageBackups: STORES.IMAGE_BACKUPS,
  materialManifests: STORES.MATERIAL_MANIFESTS,
  materialFiles: STORES.MATERIAL_FILES,
  materialUploads: STORES.MATERIAL_UPLOADS,
  materialAudit: STORES.MATERIAL_AUDIT,
  transferStaging: STORES.TRANSFER_STAGING,
});
const SESSION_MS = 8 * 60 * 60 * 1000;
const DATASET_TRANSFER_TTL_MS = 24 * 60 * 60 * 1000;
const DATASET_TRANSFER_SWEEP_INTERVAL_MS = 15 * 60 * 1000;
let lastDatasetTransferSweep = 0;

const reply = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });

const passwordHash = (password, salt) =>
  crypto.pbkdf2Sync(String(password), salt, 210000, 32, "sha256").toString("hex");

const timingSafeTextEqual = (left, right) => {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

function sessionSecret() {
  const secret = String(process.env.SESSION_SECRET || "");
  if (secret.length < 32) {
    throw new ValidationError("SESSION_SECRET fehlt oder ist kürzer als 32 Zeichen.", 500);
  }
  return secret;
}

const imageReferences = (entry) => {
  const images = entry?.data?.payload?.images;
  return Array.isArray(images) ? images.filter((image) => image?.imageKey) : [];
};

async function thumbnailStatus(stores, entry) {
  const references = imageReferences(entry);
  const items = new Array(references.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(12, Math.max(1, references.length)) }, async () => {
    while (cursor < references.length) {
      const index = cursor++;
      const reference = references[index];
    const sourceEnvelope = await stores.images.getMetadata(reference.imageKey);
    const sourceMetadata = sourceEnvelope?.metadata || null;
    let thumbnailMetadata = null;
    if (reference.thumbnailKey) {
      thumbnailMetadata = (await stores.images.getMetadata(reference.thumbnailKey))?.metadata || null;
    }
    const condition = reference.thumbnailStale
      ? "stale"
      : thumbnailCondition({
        reference,
        sourceExists: Boolean(sourceEnvelope),
        thumbnailExists: Boolean(thumbnailMetadata),
        thumbnailMetadata,
        sourceHash: reference.thumbnailSourceHash || thumbnailMetadata?.sourceSha256 || "",
      });
      items[index] = {
      name: String(reference.name || "Bild"),
      imageKey: reference.imageKey,
      thumbnailKey: reference.thumbnailKey || null,
      teachingBytes: Number(sourceMetadata?.bytes || reference.teachingBytes || 0),
      thumbnailBytes: Number(thumbnailMetadata?.bytes || reference.thumbnailBytes || 0),
        status: condition,
      };
    }
  });
  await Promise.all(workers);
  const counts = items.reduce((result, item) => {
    result[item.status] = (result[item.status] || 0) + 1;
    return result;
  }, { current: 0, missing: 0, stale: 0, damaged: 0, "source-missing": 0 });
  return { items, counts, total: items.length };
}

async function attachThumbnail(stores, entry, body) {
  const reference = datasetImage(entry, String(body.imageKey || ""));
  const sourceBuffer = await stores.images.get(reference.imageKey, { type: "arrayBuffer" });
  if (!sourceBuffer) throw new ValidationError("Unterrichtsbild nicht gefunden.", 404);
  const sourceBytes = Buffer.from(sourceBuffer);
  const thumbnail = validateImageVariant(body, "thumbnail");
  const previousThumbnailKey = reference.thumbnailKey || null;
  const thumbnailKey = `${thumbnailKeyFor(reference.imageKey)}-${crypto.randomUUID()}`;
  await stores.images.set(thumbnailKey, thumbnail.bytes, {
    metadata: {
      dataset: datasetKey(entry.data.name),
      fileName: String(reference.name || body.fileName || "thumbnail.jpg"),
      contentType: thumbnail.contentType,
      variant: "thumbnail",
      sourceImageKey: reference.imageKey,
      sourceSha256: imageSha256(sourceBytes),
      bytes: thumbnail.bytes.length,
      width: thumbnail.width,
      height: thumbnail.height,
      generatedAt: new Date().toISOString(),
    },
  });

  const images = imageReferences(entry).map((image) => image.imageKey === reference.imageKey ? {
    ...image,
    thumbnailKey,
    thumbnailBytes: thumbnail.bytes.length,
    thumbnailWidth: thumbnail.width,
    thumbnailHeight: thumbnail.height,
    teachingBytes: sourceBytes.length,
    thumbnailSourceHash: imageSha256(sourceBytes),
    thumbnailStale: false,
  } : image);
  const next = {
    ...entry.data,
    payload: { ...entry.data.payload, version: Math.max(11, Number(entry.data.payload?.version || 0)), images },
    updatedAt: new Date().toISOString(),
  };
  let saved;
  try {
    saved = await stores.datasets.setJSON(datasetKey(entry.data.name), next, { onlyIfMatch: entry.etag });
  } catch (error) {
    await stores.images.delete(thumbnailKey).catch(() => {});
    throw error;
  }
  if (!saved.modified) {
    await stores.images.delete(thumbnailKey).catch(() => {});
    throw new ValidationError(
      "Der Datensatz wurde während der Vorschaubild-Erzeugung geändert. Lokale Änderungen wurden nicht überschrieben.",
      409,
      { conflict: true }
    );
  }
  if (previousThumbnailKey && previousThumbnailKey !== thumbnailKey) {
    await stores.images.delete(previousThumbnailKey).catch(() => {});
  }
  return {
    image: {
      imageKey: reference.imageKey,
      thumbnailKey,
      thumbnailBytes: thumbnail.bytes.length,
      thumbnailWidth: thumbnail.width,
      thumbnailHeight: thumbnail.height,
      teachingBytes: sourceBytes.length,
      thumbnailSourceHash: imageSha256(sourceBytes),
      thumbnailStale: false,
    },
    versionTag: saved.etag,
  };
}

async function markThumbnailStale(datasetStore, name, imageKey) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const entry = await getDatasetEntry(datasetStore, name);
    if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
    const images = imageReferences(entry).map((image) => image.imageKey === imageKey
      ? { ...image, thumbnailStale: Boolean(image.thumbnailKey) }
      : image);
    const next = {
      ...entry.data,
      payload: { ...entry.data.payload, images },
      updatedAt: new Date().toISOString(),
    };
    const saved = await datasetStore.setJSON(datasetKey(name), next, { onlyIfMatch: entry.etag });
    if (saved.modified) return;
  }
  throw new ValidationError("Datensatz wurde gleichzeitig geändert. Bild wurde nicht ersetzt.", 409);
}

const sign = (payload) =>
  crypto.createHmac("sha256", sessionSecret()).update(payload).digest("base64url");

function makeToken(claims) {
  const payload = Buffer.from(
    JSON.stringify({ ...claims, iat: Date.now(), exp: Date.now() + SESSION_MS, nonce: crypto.randomUUID() })
  ).toString("base64url");
  return payload + "." + sign(payload);
}

function readToken(req) {
  try {
    const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    const [payload, signature] = String(bearer || "").split(".");
    if (!payload || !signature || !timingSafeTextEqual(signature, sign(payload))) return null;
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return claims.exp > Date.now() ? claims : null;
  } catch {
    return null;
  }
}

const isExpired = (user) =>
  Boolean(user.expiresAt && new Date(user.expiresAt).getTime() <= Date.now());

async function getCourseLeader(store, username) {
  return store.get(userKey(username), { type: "json", consistency: "strong" });
}

async function principal(req, courseStore) {
  const claims = readToken(req);
  if (!claims) throw new ValidationError("Anmeldung erforderlich.", 401);
  if (claims.role === "admin") return { role: "admin", claims };
  if (claims.role !== "courseLeader" || !claims.username) {
    throw new ValidationError("Anmeldung erforderlich.", 401);
  }
  const user = await getCourseLeader(courseStore, claims.username);
  if (!user || !user.active || isExpired(user) || user.tokenVersion !== claims.tokenVersion) {
    throw new ValidationError("Die Kursleiter-Sitzung ist nicht mehr gültig.", 401);
  }
  return { role: "courseLeader", claims, user };
}

function requireAdmin(actor) {
  if (actor.role !== "admin") throw new ValidationError("Administrator-Anmeldung erforderlich.", 403);
}

function requireCourseLeader(actor) {
  if (actor.role !== "courseLeader") throw new ValidationError("Kursleiter-Anmeldung erforderlich.", 403);
  return actor.user;
}

function assertAssigned(user, name) {
  const wanted = datasetKey(name);
  if (!(user.datasets || []).some((assigned) => datasetKey(assigned) === wanted)) {
    throw new ValidationError("Dieser Datensatz ist dem Kursleiter nicht zugewiesen.", 403);
  }
}

async function getDatasetEntry(store, name) {
  return store.getWithMetadata(datasetKey(name), { type: "json", consistency: "strong" });
}

async function authenticateDataset(req, stores, body) {
  const claims = readToken(req);
  if (claims?.role === "courseLeader") {


    const actor = await principal(req, stores.courseLeaders);
    assertAssigned(actor.user, body.name);
    const entry = await getDatasetEntry(stores.datasets, body.name);
    if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
    return { entry, actor };
  }
  const entry = await getDatasetEntry(stores.datasets, body.name);
  if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
  if (passwordHash(body.password, entry.data.salt) !== entry.data.passwordHash) {
    throw new ValidationError("Datensatz-Passwort ist falsch.", 401);
  }
  return { entry, actor: claims?.role === "admin" ? { role: "admin", claims } : null };
}

async function listDatasets(store) {
  const { blobs } = await store.list({ prefix: "dataset-" });
  const values = await Promise.all(
    blobs.map((blob) => store.get(blob.key, { type: "json", consistency: "strong" }))
  );
  return values
    .filter(Boolean)
    .map((dataset) => ({ name: dataset.name || "Unbenannter Datensatz", updatedAt: dataset.updatedAt || null }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "de", { sensitivity: "base" }));
}

async function deleteDatasetImages(imageStore, name) {
  const key = datasetKey(name);
  const blobs = await listAllBlobs(imageStore, "", 5000);
  let deletedImages = 0;
  for (const blob of blobs) {
    const metadata = await imageStore.getMetadata(blob.key);
    if (metadata?.metadata?.dataset !== key) continue;
    await imageStore.delete(blob.key);
    deletedImages += 1;
  }
  return deletedImages;
}

async function listAllBlobs(store, prefix, maximum = 500) {
  const blobs = [];
  let cursor;
  do {
    const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
    blobs.push(...(page.blobs || []));
    cursor = page.nextCursor;
  } while (cursor && blobs.length < maximum);
  return blobs.slice(0, maximum);
}

async function datasetTransferHistory(stores, name) {
  const wanted = datasetKey(name);
  const files = [];
  const addHistoryJson = async (store, key, historyType, sourceRunId = "") => {
    const value = await store.get(key, { type: "json", consistency: "strong" });
    if (!value) return;
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > 50 * 1024 * 1024) {
      throw new ValidationError("Ein Änderungs- oder Sicherungsprotokoll überschreitet die unterstützte Paketgröße.", 413);
    }
    files.push({
      kind: "history-json",
      historyType,
      sourceKey: key,
      ...(sourceRunId ? { sourceRunId } : {}),
      bytes: bytes.length,
      sha256: sha256(bytes),
    });
  };

  const runs = await listAllBlobs(stores.imageBackups, "run-", 100000);
  for (const blob of runs) {
    const run = await stores.imageBackups.get(blob.key, { type: "json", consistency: "strong" });
    if (!run || run.datasetKey !== wanted) continue;
    const runId = validateCompressionRunId(run.runId);
    await addHistoryJson(stores.imageBackups, blob.key, "compression-run", runId);
    for (const item of Object.values(run.items || {})) {
      if (!item?.backupKey) continue;
      const backup = await stores.imageBackups.get(item.backupKey, { type: "arrayBuffer", consistency: "strong" });
      if (!backup) throw new ValidationError(`Bild-Rücksicherung für „${item.fileName || item.imageKey}“ fehlt.`, 409);
      const metadata = (await stores.imageBackups.getMetadata(item.backupKey))?.metadata || {};
      const bytes = Buffer.from(backup);
      if (bytes.length > 50 * 1024 * 1024) {
        throw new ValidationError(`Bild-Rücksicherung für „${item.fileName || item.imageKey}“ überschreitet die unterstützte Paketgröße.`, 413);
      }
      files.push({
        kind: "compression-backup",
        sourceKey: item.backupKey,
        sourceRunId: runId,
        sourceImageKey: validateImageKey(item.imageKey),
        fileName: String(metadata.fileName || item.fileName || item.imageKey),
        contentType: String(metadata.contentType || item.originalType || "image/jpeg"),
        bytes: bytes.length,
        sha256: sha256(bytes),
      });
    }
  }

  const courseAudit = await listAllBlobs(stores.audit, `audit-${wanted}-`, 100000);
  for (const blob of courseAudit) await addHistoryJson(stores.audit, blob.key, "course-audit");
  const materialAudit = await listAllBlobs(stores.materialAudit, `material-audit-${wanted}-`, 100000);
  for (const blob of materialAudit) await addHistoryJson(stores.materialAudit, blob.key, "material-audit");
  return files;
}

function validateTransferId(value) {
  const transferId = String(value || "");
  if (!/^transfer-[a-f0-9-]{36}$/i.test(transferId)) throw new ValidationError("Ungültige Transfer-ID.");
  return transferId;
}

function validateTransferFileId(value) {
  const fileId = String(value || "");
  if (!/^file-\d{6}$/.test(fileId)) throw new ValidationError("Ungültige Paketdatei-ID.");
  return fileId;
}

function transferMetaKey(transferId) {
  return `${validateTransferId(transferId)}-meta`;
}

function transferChunkKey(transferId, fileId, chunkIndex) {
  const index = Number(chunkIndex);
  if (!Number.isInteger(index) || index < 0 || index >= 10000) throw new ValidationError("Ungültiger Paketabschnitt.");
  return `${validateTransferId(transferId)}-${validateTransferFileId(fileId)}-${index}`;
}

function transferCommitKey(transferId, fileId, chunkIndex) {
  return `${transferChunkKey(transferId, fileId, chunkIndex)}-committed`;
}

function transferVerifiedKey(transferId, fileId) {
  return `${validateTransferId(transferId)}-${validateTransferFileId(fileId)}-verified`;
}

function validateDatasetTransferManifest(manifest) {
  if (!manifest || manifest.format !== "farbatlas-dataset" || Number(manifest.version) !== 1) {
    throw new ValidationError("Das lokale Paket hat ein unbekanntes Format.");
  }
  const name = normalizeName(manifest.datasetName);
  if (!name || name.length > 160) throw new ValidationError("Datensatzname im lokalen Paket fehlt oder ist ungültig.");
  const credential = manifest.credential || {};
  if (!/^[a-f0-9]{32}$/i.test(String(credential.salt || "")) || !/^[a-f0-9]{64}$/i.test(String(credential.passwordHash || ""))) {
    throw new ValidationError("Passwortdaten im lokalen Paket sind ungültig.");
  }
  const payload = manifest.payload;
  if (!payload || !Array.isArray(payload.images)) throw new ValidationError("Datensatzdaten im lokalen Paket sind unvollständig.");
  if (payload.images.some((image) => !image || typeof image !== "object" || typeof image.name !== "string")) {
    throw new ValidationError("Ein Bilddatensatz im lokalen Paket ist ungültig.");
  }
  const materials = manifest.materials;
  if (!materials || !Array.isArray(materials.nodes)) throw new ValidationError("Das Lernmaterialverzeichnis im lokalen Paket ist ungültig.");
  assertValidTree(materials);
  const files = manifest.files;
  if (!Array.isArray(files) || files.length > 10000) throw new ValidationError("Die Dateiliste im lokalen Paket ist ungültig.");

  const fileIds = new Set();
  const paths = new Set();
  const byImage = new Map();
  const byMaterial = new Map();
  const historyRuns = new Set();
  const historyBackups = new Set();
  let totalBytes = 0;
  for (const file of files) {
    const id = validateTransferFileId(file?.id);
    const path = String(file?.path || "");
    const bytes = Number(file?.bytes);
    if (fileIds.has(id) || paths.has(path)) throw new ValidationError("Das lokale Paket enthält doppelte Dateien.");
    if (!Number.isInteger(bytes) || bytes < 1) throw new ValidationError("Eine Dateigröße im lokalen Paket ist ungültig.");
    if (!/^[a-f0-9]{64}$/i.test(String(file.sha256 || ""))) throw new ValidationError("Eine Dateiprüfsumme im lokalen Paket ist ungültig.");
    if (file.kind === "image") {
      const ownerIndex = Number(file.ownerIndex);
      if (!Number.isInteger(ownerIndex) || ownerIndex < 0 || ownerIndex >= payload.images.length) {
        throw new ValidationError("Eine Bildzuordnung im lokalen Paket ist ungültig.");
      }
      if (!["teaching", "thumbnail"].includes(file.variant) || bytes > 3_800_000) {
        throw new ValidationError("Eine Bilddatei im lokalen Paket ist ungültig oder zu groß.");
      }
      if (path !== `assets/images/${id}.bin`) {
        throw new ValidationError("Eine Bilddatei besitzt im lokalen Paket einen ungültigen Pfad.");
      }
      if (!/^image\/[a-z0-9.+-]{1,32}$/i.test(String(file.contentType || ""))) {
        throw new ValidationError("Ein Bildformat im lokalen Paket ist ungültig.");
      }
      const key = `${ownerIndex}:${file.variant}`;
      if (byImage.has(key)) throw new ValidationError("Das lokale Paket enthält doppelte Bildvarianten.");
      byImage.set(key, file);
    } else if (file.kind === "pdf") {
      const materialId = String(file.materialId || "");
      const node = materials.nodes.find((candidate) => candidate.id === materialId && candidate.type === "pdf");
      if (!node || byMaterial.has(materialId) || bytes !== Number(node.bytes) || String(file.sha256).toLowerCase() !== String(node.sha256).toLowerCase()) {
        throw new ValidationError("Eine Lernmaterialdatei im lokalen Paket passt nicht zum Verzeichnis.");
      }
      if (bytes > MATERIAL_RULES.maximumBytes || !/\.pdf$/i.test(String(file.path))) {
        throw new ValidationError("Eine PDF-Datei im lokalen Paket ist ungültig oder zu groß.");
      }
      if (path !== `assets/materials/${id}.pdf` || String(file.contentType) !== "application/pdf") {
        throw new ValidationError("Eine Lernmaterialdatei besitzt im lokalen Paket einen ungültigen Pfad oder Dateityp.");
      }
      byMaterial.set(materialId, file);
    } else if (file.kind === "history-json") {
      if (path !== `history/${id}.json` || bytes > 50 * 1024 * 1024 || String(file.contentType) !== "application/json" || !["course-audit", "material-audit", "compression-run"].includes(file.historyType)) {
        throw new ValidationError("Eine Verlaufsdatei im lokalen Paket ist ungültig.");
      }
      if (file.historyType === "compression-run") {
        const runId = validateCompressionRunId(file.sourceRunId);
        if (historyRuns.has(runId)) throw new ValidationError("Das lokale Paket enthält doppelte Bild-Sicherungsstände.");
        historyRuns.add(runId);
      }
    } else if (file.kind === "compression-backup") {
      const runId = validateCompressionRunId(file.sourceRunId);
      const imageKey = validateImageKey(file.sourceImageKey);
      if (path !== `assets/compression-backups/${id}.bin` || bytes > 50 * 1024 * 1024) {
        throw new ValidationError("Eine Bild-Rücksicherung im lokalen Paket ist ungültig oder zu groß.");
      }
      if (!/^image\/[a-z0-9.+-]{1,32}$/i.test(String(file.contentType || ""))) {
        throw new ValidationError("Ein Bildformat in der Rücksicherung ist ungültig.");
      }
      const key = `${runId}:${imageKey}`;
      if (historyBackups.has(key)) throw new ValidationError("Das lokale Paket enthält doppelte Bild-Rücksicherungen.");
      historyBackups.add(key);
    } else {
      throw new ValidationError("Das lokale Paket enthält einen unbekannten Dateityp.");
    }
    fileIds.add(id);
    paths.add(path);
    totalBytes += bytes;
    if (!Number.isSafeInteger(totalBytes)) throw new ValidationError("Das lokale Paket ist zu groß.");
  }

  for (let index = 0; index < payload.images.length; index += 1) {
    const image = payload.images[index];
    if (image?.imageKey && !byImage.has(`${index}:teaching`)) {
      throw new ValidationError(`Unterrichtsbild „${image.name || index + 1}“ fehlt im lokalen Paket.`);
    }
    if (image?.thumbnailKey && !byImage.has(`${index}:teaching`)) {
      throw new ValidationError(`Das Unterrichtsbild zu „${image.name || index + 1}“ fehlt im lokalen Paket.`);
    }
    if (image?.thumbnailKey && !byImage.has(`${index}:thumbnail`)) {
      throw new ValidationError(`Vorschaubild „${image.name || index + 1}“ fehlt im lokalen Paket.`);
    }
  }
  for (const node of materials.nodes) {
    if (node.type === "pdf" && !byMaterial.has(node.id)) {
      throw new ValidationError(`Lernmaterial „${node.fileName || node.title}“ fehlt im lokalen Paket.`);
    }
  }
  for (const file of files.filter((candidate) => candidate.kind === "compression-backup")) {
    if (!historyRuns.has(String(file.sourceRunId))) {
      throw new ValidationError("Ein Bild-Sicherungsstand im lokalen Paket fehlt.");
    }
  }
  return {
    name,
    credential: {
      salt: String(credential.salt).toLowerCase(),
      passwordHash: String(credential.passwordHash).toLowerCase(),
    },
    payload,
    materials,
    files,
    byImage,
    byMaterial,
    totalBytes,
  };
}

async function readStagedFile(store, transferId, file) {
  const chunks = [];
  const count = Math.ceil(Number(file.bytes) / MATERIAL_RULES.chunkBytes);
  const hash = crypto.createHash("sha256");
  let total = 0;
  for (let index = 0; index < count; index += 1) {
    const value = await store.get(transferChunkKey(transferId, file.id, index), { type: "arrayBuffer" });
    if (!value) throw new ValidationError(`Paketdatei „${file.path}“ ist unvollständig.`, 409);
    const bytes = Buffer.from(value);
    const expectedSize = index === count - 1 ? Number(file.bytes) - index * MATERIAL_RULES.chunkBytes : MATERIAL_RULES.chunkBytes;
    if (bytes.length !== expectedSize) throw new ValidationError(`Paketdatei „${file.path}“ hat eine ungültige Abschnittsgröße.`, 409);
    if (index === 0 && file.kind === "pdf") validatePdfHeader(bytes);
    hash.update(bytes);
    total += bytes.length;
    chunks.push(bytes);
  }
  if (total !== Number(file.bytes) || hash.digest("hex") !== String(file.sha256).toLowerCase()) {
    throw new ValidationError(`Prüfsumme oder Größe der Paketdatei „${file.path}“ stimmt nicht.`, 409);
  }
  return chunks;
}

async function removeTransferredFile(stores, meta, validated, file) {
  if (file.kind === "image") {
    const target = meta.imageTargets?.[String(file.ownerIndex)];
    const key = file.variant === "thumbnail" ? target?.thumbnailKey : target?.imageKey;
    if (key) await stores.images.delete(key);
    return;
  }
  if (file.kind === "pdf") {
    const materialId = meta.materialTargets?.[file.materialId];
    const count = Math.ceil(Number(file.bytes) / MATERIAL_RULES.chunkBytes);
    if (materialId) {
      for (let index = 0; index < count; index += 1) {
        await stores.materialFiles.delete(materialFileKey(materialId, index));
      }
    }
    return;
  }

  let targetStore;
  let targetKey;
  if (file.kind === "compression-backup") {
    const runId = meta.historyTargets?.[file.sourceRunId];
    const imageKey = meta.historyImageTargets?.[file.sourceImageKey];
    if (runId && imageKey) {
      targetStore = stores.imageBackups;
      targetKey = compressionBackupKey(runId, imageKey);
    }
  } else if (file.historyType === "compression-run") {
    const runId = meta.historyTargets?.[file.sourceRunId];
    if (runId) {
      targetStore = stores.imageBackups;
      targetKey = compressionRunKey(runId);
    }
  } else if (file.historyType === "course-audit") {
    targetStore = stores.audit;
    targetKey = `audit-${datasetKey(validated.name)}-${meta.transferId}-${file.id}`;
  } else if (file.historyType === "material-audit") {
    targetStore = stores.materialAudit;
    targetKey = `material-audit-${datasetKey(validated.name)}-${meta.transferId}-${file.id}`;
  }
  if (targetStore && targetKey) await targetStore.delete(targetKey);
}

export async function cleanupDatasetTransfer(stores, transferId, { abort = false } = {}) {
  const normalizedTransferId = validateTransferId(transferId);
  const metaKey = transferMetaKey(normalizedTransferId);
  const meta = await stores.transferStaging.get(metaKey, { type: "json", consistency: "strong" });
  if (!meta) return { cleaned: true, published: false };
  const validated = validateDatasetTransferManifest(meta.manifest);
  const dataset = await getDatasetEntry(stores.datasets, validated.name);
  const published = dataset?.data?.transferId === normalizedTransferId;
  // Never remove files that belong to a dataset already published by this transfer.
  // Any unpublished transfer is safe to roll back, even if a client omitted abort=true.
  const removeAdopted = !published;

  for (const file of validated.files) {
    if (removeAdopted) await removeTransferredFile(stores, meta, validated, file);
    const count = Math.ceil(Number(file.bytes) / MATERIAL_RULES.chunkBytes);
    for (let index = 0; index < count; index += 1) {
      await stores.transferStaging.delete(transferChunkKey(normalizedTransferId, file.id, index));
      if (file.kind === "pdf") {
        await stores.transferStaging.delete(transferCommitKey(normalizedTransferId, file.id, index));
      }
    }
    await stores.transferStaging.delete(transferVerifiedKey(normalizedTransferId, file.id));
  }
  // Delete the metadata only after every adopted/staged object was removed. If a
  // store operation fails, the metadata remains and the next sweep retries safely.
  await stores.transferStaging.delete(metaKey);
  return { cleaned: true, published };
}

export async function cleanupExpiredDatasetTransfers(stores, now = Date.now()) {
  const blobs = await listAllBlobs(stores.transferStaging, "transfer-", 100000);
  const metaKeys = blobs.map((blob) => blob.key).filter((key) => /^transfer-[a-f0-9-]{36}-meta$/i.test(key));
  let cleaned = 0;
  for (const key of metaKeys) {
    const meta = await stores.transferStaging.get(key, { type: "json", consistency: "strong" });
    if (!meta?.transferId) continue;
    const expiresAt = new Date(meta.expiresAt || 0).getTime();
    const createdAt = new Date(meta.createdAt || 0).getTime();
    const expiry = Number.isFinite(expiresAt) && expiresAt > 0 ? expiresAt : createdAt + DATASET_TRANSFER_TTL_MS;
    if (!Number.isFinite(expiry) || expiry > now) continue;
    await cleanupDatasetTransfer(stores, meta.transferId, { abort: true });
    cleaned += 1;
  }
  lastDatasetTransferSweep = now;
  return { cleaned, inspected: metaKeys.length };
}


async function authenticateMaterialRead(req, stores, body) {
  const name = normalizeName(body.name);
  if (!name) throw new ValidationError("Datensatzname fehlt.");
  const claims = readToken(req);
  if (claims?.role === "admin") {
    const entry = await getDatasetEntry(stores.datasets, name);
    if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
    return { entry, actor: { role: "admin", username: "admin", displayName: "Administrator" } };
  }
  if (claims?.role === "courseLeader") {
    const actor = await principal(req, stores.courseLeaders);
    assertAssigned(actor.user, name);
    const entry = await getDatasetEntry(stores.datasets, name);
    if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
    return { entry, actor: materialActor(actor) };
  }
  const result = await authenticateDataset(req, stores, { ...body, name });
  return { entry: result.entry, actor: null };
}

function materialActor(actor) {
  if (actor?.role === "admin") return { role: "admin", username: "admin", displayName: "Administrator" };
  const user = actor?.user;
  return { role: "courseLeader", username: user?.username || "", displayName: user?.displayName || user?.username || "Kursleiter" };
}

function assertCanManageMaterials(actor, name) {
  if (actor.role === "admin") return materialActor(actor);
  const user = requireCourseLeader(actor);
  assertAssigned(user, name);
  return materialActor(actor);
}

async function getMaterialManifestEntry(store, name) {
  const key = materialManifestKey(name);
  const entry = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
  return entry || { data: emptyMaterialManifest(name), etag: null, missing: true };
}

async function mutateMaterialManifest(store, name, expectedVersion, mutator) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const entry = await getMaterialManifestEntry(store, name);
    const manifest = structuredClone(entry.data);
    assertExpectedVersion(manifest, expectedVersion);
    const result = await mutator(manifest);
    finalizeManifest(manifest);
    const saved = await store.setJSON(
      materialManifestKey(name),
      manifest,
      entry.missing ? { onlyIfNew: true } : { onlyIfMatch: entry.etag }
    );
    if (saved.modified) return { manifest, result, etag: saved.etag };
  }
  throw new ValidationError("Das Materialverzeichnis wurde gleichzeitig geändert. Bitte neu laden.", 409);
}

async function writeMaterialAudit(store, name, actor, action, details = {}) {
  const key = `material-audit-${datasetKey(name)}-${Date.now()}-${crypto.randomUUID()}`;
  await store.setJSON(key, {
    at: new Date().toISOString(),
    dataset: normalizeName(name),
    actor,
    action,
    details,
  }, { onlyIfNew: true });
}

async function deletePdfChunks(store, node) {
  if (!node || node.type !== "pdf") return 0;
  let deleted = 0;
  for (let index = 0; index < Number(node.chunkCount || 0); index += 1) {
    await store.delete(materialFileKey(node.id, index)).catch(() => {});
    deleted += 1;
  }
  return deleted;
}

async function clearUpload(store, meta) {
  if (!meta) return;
  for (let index = 0; index < Number(meta.chunkCount || 0); index += 1) {
    await store.delete(materialUploadChunkKey(meta.uploadId, index)).catch(() => {});
  }
  await store.delete(materialUploadMetaKey(meta.uploadId)).catch(() => {});
}

async function deleteDatasetMaterials(stores, name) {
  const wanted = datasetKey(name);
  let deletedFiles = 0;
  let deletedUploads = 0;
  const files = await listAllBlobs(stores.materialFiles, "pdf-", 10000);
  for (const blob of files) {
    const envelope = await stores.materialFiles.getMetadata(blob.key);
    if (envelope?.metadata?.dataset !== wanted) continue;
    await stores.materialFiles.delete(blob.key);
    deletedFiles += 1;
  }
  const uploads = await listAllBlobs(stores.materialUploads, "upload-", 10000);
  for (const blob of uploads) {
    const envelope = await stores.materialUploads.getMetadata(blob.key);
    if (envelope?.metadata?.dataset !== wanted) continue;
    await stores.materialUploads.delete(blob.key);
    deletedUploads += 1;
  }
  await stores.materialManifests.delete(materialManifestKey(name)).catch(() => {});
  const audit = await listAllBlobs(stores.materialAudit, `material-audit-${wanted}-`, 5000);
  for (const blob of audit) await stores.materialAudit.delete(blob.key).catch(() => {});
  return { deletedMaterialChunks: deletedFiles, deletedMaterialUploads: deletedUploads, deletedMaterialAudit: audit.length };
}

async function getCompressionRun(store, runId) {
  const entry = await store.getWithMetadata(compressionRunKey(runId), {
    type: "json",
    consistency: "strong",
  });
  if (!entry) throw new ValidationError("Komprimierungslauf nicht gefunden.", 404);
  return entry;
}

async function mutateCompressionRun(store, runId, change) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const entry = await getCompressionRun(store, runId);
    const next = change(structuredClone(entry.data));
    next.updatedAt = new Date().toISOString();
    const saved = await store.setJSON(compressionRunKey(runId), next, { onlyIfMatch: entry.etag });
    if (saved.modified) return next;
  }
  throw new ValidationError("Der Sicherungsstand wurde gleichzeitig geändert. Bitte erneut versuchen.", 409);
}

async function listCompressionRuns(store, name = "") {
  const wanted = name ? datasetKey(name) : "";
  const blobs = await listAllBlobs(store, "run-", 300);
  const selected = blobs.sort((a, b) => b.key.localeCompare(a.key)).slice(0, 100);
  const runs = await Promise.all(
    selected.map((blob) => store.get(blob.key, { type: "json", consistency: "strong" }))
  );
  return runs
    .filter((run) => run && (!wanted || run.datasetKey === wanted))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function datasetImage(entry, imageKey) {
  const image = (entry?.data?.payload?.images || []).find((item) => item?.imageKey === imageKey);
  if (!image) throw new ValidationError("Bild gehört nicht zum Datensatz.", 403);
  return image;
}

function compressionAnalysis(value, run) {
  const integer = (key, fallback = 0) => {
    const number = Number(value?.[key] ?? fallback);
    return Number.isInteger(number) && number >= 0 && number <= 100_000_000_000 ? number : fallback;
  };
  return {
    checked: integer("checked", run.totalImages),
    compliant: integer("compliant"),
    candidates: integer("candidates", run.candidateCount),
    failed: integer("failed"),
    originalBytes: integer("originalBytes"),
    compressedBytes: integer("compressedBytes"),
  };
}

const clientIp = (req) =>
  req.headers.get("x-nf-client-connection-ip") ||
  req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
  "unknown";

const throttleKey = (username, ip) =>
  "attempt-" + crypto.createHash("sha256").update(normalizeUsername(username) + "|" + ip).digest("hex");

async function assertNotThrottled(store, username, ip) {
  const state = await store.get(throttleKey(username, ip), { type: "json", consistency: "strong" });
  if (state?.blockedUntil > Date.now()) {
    throw new ValidationError("Zu viele Anmeldeversuche. Bitte kurz warten.", 429, {
      retryAfterSeconds: Math.ceil((state.blockedUntil - Date.now()) / 1000),
    });
  }
  return state || { failures: 0 };
}

async function recordLoginFailure(store, username, ip, previous) {
  const failures = Math.min(10, Number(previous?.failures || 0) + 1);
  const delay = Math.min(60_000, 750 * 2 ** Math.max(0, failures - 1));
  await store.setJSON(throttleKey(username, ip), {
    failures,
    blockedUntil: Date.now() + delay,
    updatedAt: new Date().toISOString(),
  });
}

async function clearLoginFailures(store, username, ip) {
  await store.delete(throttleKey(username, ip)).catch(() => {});
}

async function listCourseLeaders(store) {
  const { blobs } = await store.list({ prefix: "course-user-" });
  const users = await Promise.all(
    blobs.map((blob) => store.get(blob.key, { type: "json", consistency: "strong" }))
  );
  return users
    .filter(Boolean)
    .map(publicCourseLeader)
    .sort((a, b) => a.displayName.localeCompare(b.displayName, "de", { sensitivity: "base" }));
}

async function writeAudit(store, batch) {
  const key = `audit-${datasetKey(batch.dataset)}-${Date.now()}-${crypto.randomUUID()}`;
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await store.setJSON(key, batch, { onlyIfNew: true });
      if (result.modified) return key;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Audit-Protokoll konnte nicht geschrieben werden.");
}

async function listAudit(store, { dataset = "", username = "", limit = 100 } = {}) {
  const prefix = dataset ? `audit-${datasetKey(dataset)}-` : "audit-";
  const { blobs } = await store.list({ prefix });
  const selected = blobs
    .sort((a, b) => b.key.localeCompare(a.key))
    .slice(0, Math.min(500, Math.max(limit * 3, limit)));
  const batches = await Promise.all(
    selected.map(async (blob) => {
      const value = await store.get(blob.key, { type: "json", consistency: "strong" });
      return value ? { key: blob.key, ...value } : null;
    })
  );
  return batches
    .filter((entry) => entry && (!username || entry.actor?.username === username))
    .slice(0, limit);
}

async function saveCourseContent(stores, user, body, reason = "edit") {
  const name = normalizeName(body.name);
  if (!name) throw new ValidationError("Datensatzname fehlt.");
  assertAssigned(user, name);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const entry = await getDatasetEntry(stores.datasets, name);
    if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
    const applied = applyContentChanges(entry.data.payload, body.changes, user.permissions);
    if (applied.conflicts.length) {
      throw new ValidationError("Mindestens ein Inhalt wurde zwischenzeitlich geändert.", 409, {
        conflicts: applied.conflicts,
        versionTag: entry.etag,
      });
    }
    if (!applied.auditChanges.length) {
      return { message: "Keine neuen Änderungen vorhanden.", versionTag: entry.etag };
    }

    const now = new Date().toISOString();
    const nextDataset = { ...entry.data, payload: applied.payload, updatedAt: now };
    const write = await stores.datasets.setJSON(datasetKey(name), nextDataset, {
      onlyIfMatch: entry.etag,
    });
    if (!write.modified) continue;

    const batch = {
      at: now,
      dataset: entry.data.name || name,
      reason,
      actor: { role: "courseLeader", username: user.username, displayName: user.displayName },
      changes: applied.auditChanges,
      resultingVersionTag: write.etag,
    };
    let auditWarning = "";
    try {
      await writeAudit(stores.audit, batch);
    } catch (error) {
      console.error("AUDIT_WRITE_FAILED", error);
      auditWarning = "Die Änderung wurde gespeichert, aber das Änderungsprotokoll konnte nicht geschrieben werden. Bitte den Administrator informieren.";
    }
    return {
      message: `${applied.auditChanges.length} Änderung(en) wurden gespeichert.`,
      versionTag: write.etag,
      auditWarning,
    };
  }
  throw new ValidationError(
    "Der Datensatz wurde gleichzeitig geändert. Bitte neu laden und erneut vergleichen.",
    409,
    { conflicts: [] }
  );
}

function errorReply(error) {
  if (error instanceof ValidationError) {
    return reply({ error: error.message, ...(error.details || {}) }, error.status || 400);
  }
  console.error("FARBATLAS_SERVER_ERROR", error);
  return reply({ error: "Interner Serverfehler." }, 500);
}

export default async (req) => {
  if (req.method !== "POST") return reply({ error: "Methode nicht erlaubt." }, 405);

  try {
    const body = await req.json();
    const stores = createLazyStores(STORE_BINDINGS, getStore);

    if (body.action === "admin-login") {
      if (!process.env.ADMIN_PASSWORD) throw new ValidationError("ADMIN_PASSWORD fehlt in Netlify.", 500);
      sessionSecret();
      if (!timingSafeTextEqual(body.password, process.env.ADMIN_PASSWORD)) {
        throw new ValidationError("Administrator-Passwort ist falsch.", 401);
      }
      return reply({ token: makeToken({ role: "admin" }) });
    }

    if (body.action === "course-login") {
      sessionSecret();
      const username = normalizeUsername(body.username);
      const ip = clientIp(req);
      const throttle = await assertNotThrottled(stores.auth, username, ip);
      const user = await getCourseLeader(stores.courseLeaders, username);
      const accepted = user && user.active && !isExpired(user) && verifyPassword(body.password, user);
      if (!accepted) {
        await recordLoginFailure(stores.auth, username, ip, throttle);
        throw new ValidationError("Benutzername oder Passwort ist falsch.", 401);
      }
      await clearLoginFailures(stores.auth, username, ip);
      return reply({
        token: makeToken({ role: "courseLeader", username: user.username, tokenVersion: user.tokenVersion }),
        profile: publicCourseLeader(user),
      });
    }

    if (body.action === "load") {
      const { entry } = await authenticateDataset(req, stores, body);
      return reply({ name: entry.data.name, payload: entry.data.payload, versionTag: entry.etag });
    }

    if (body.action === "get-image") {
      const claims = readToken(req);
      if (claims?.role === "admin") {
        const entry = await getDatasetEntry(stores.datasets, body.name);
        if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      } else {
        await authenticateDataset(req, stores, body);
      }
      const arrayBuffer = await stores.images.get(body.imageKey, { type: "arrayBuffer" });
      if (!arrayBuffer) throw new ValidationError("Bild nicht gefunden.", 404);
      const metadata = await stores.images.getMetadata(body.imageKey);
      if (metadata?.metadata?.dataset !== datasetKey(body.name)) {
        throw new ValidationError("Bild gehört nicht zu diesem Datensatz.", 403);
      }
      return reply({
        data: Buffer.from(arrayBuffer).toString("base64"),
        type: metadata?.metadata?.contentType || "image/jpeg",
      });
    }

    if (body.action === "material-list") {
      const { entry } = await authenticateMaterialRead(req, stores, body);
      const manifestEntry = await getMaterialManifestEntry(stores.materialManifests, entry.data.name);
      return reply({ manifest: publicMaterialManifest(manifestEntry.data) });
    }
    if (body.action === "material-download-chunk") {
      const { entry } = await authenticateMaterialRead(req, stores, body);
      const manifestEntry = await getMaterialManifestEntry(stores.materialManifests, entry.data.name);
      const materialId = validateMaterialId(body.materialId);
      const node = manifestEntry.data.nodes.find((candidate) => candidate.id === materialId && candidate.type === "pdf");
      if (!node) throw new ValidationError("PDF wurde nicht gefunden.", 404);
      const index = Number(body.chunkIndex);
      if (!Number.isInteger(index) || index < 0 || index >= Number(node.chunkCount)) {
        throw new ValidationError("Ungültiger PDF-Abschnitt.");
      }
      const bytes = await stores.materialFiles.get(materialFileKey(materialId, index), { type: "arrayBuffer" });
      if (!bytes) throw new ValidationError("PDF-Abschnitt wurde nicht gefunden.", 404);
      const metadata = await stores.materialFiles.getMetadata(materialFileKey(materialId, index));
      if (metadata?.metadata?.dataset !== datasetKey(entry.data.name)) {
        throw new ValidationError("PDF gehört nicht zu diesem Datensatz.", 403);
      }
      return reply({
        materialId,
        chunkIndex: index,
        chunkCount: node.chunkCount,
        data: Buffer.from(bytes).toString("base64"),
        type: "application/pdf",
      });
    }

    const actor = await principal(req, stores.courseLeaders);


    if (body.action === "material-upload-start") {
      const name = normalizeName(body.name);
      const actorInfo = assertCanManageMaterials(actor, name);
      const datasetEntry = await getDatasetEntry(stores.datasets, name);
      if (!datasetEntry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      const manifestEntry = await getMaterialManifestEntry(stores.materialManifests, name);
      assertExpectedVersion(manifestEntry.data, body.expectedVersion);
      assertFolder(manifestEntry.data, body.parentId);
      const bytes = Number(body.bytes);
      const chunkCount = expectedChunks(bytes);
      const uploadId = `upload-${crypto.randomUUID()}`;
      const materialId = `material-${crypto.randomUUID()}`;
      const meta = {
        uploadId,
        materialId,
        dataset: normalizeName(name),
        datasetKey: datasetKey(name),
        parentId: body.parentId || null,
        title: cleanMaterialTitle(body.title, body.fileName),
        fileName: cleanPdfFileName(body.fileName),
        bytes,
        pageCount: Math.max(0, Number(body.pageCount || 0)),
        sha256: cleanSha256(body.sha256),
        chunkSize: MATERIAL_RULES.chunkBytes,
        chunkCount,
        expectedVersion: Number(manifestEntry.data.version || 0),
        actor: actorInfo,
        createdAt: new Date().toISOString(),
      };
      const stored = await stores.materialUploads.setJSON(materialUploadMetaKey(uploadId), meta, {
        onlyIfNew: true,
        metadata: { dataset: meta.datasetKey, kind: "upload-meta" },
      });
      if (!stored.modified) throw new ValidationError("Upload konnte nicht vorbereitet werden.", 409);
      return reply({
        uploadId,
        materialId,
        chunkSize: meta.chunkSize,
        chunkCount,
        warning: bytes > MATERIAL_RULES.warningBytes,
        maximumBytes: MATERIAL_RULES.maximumBytes,
      });
    }
    if (body.action === "material-upload-chunk") {
      const name = normalizeName(body.name);
      assertCanManageMaterials(actor, name);
      const uploadId = validateUploadId(body.uploadId);
      const meta = await stores.materialUploads.get(materialUploadMetaKey(uploadId), { type: "json", consistency: "strong" });
      if (!meta || meta.datasetKey !== datasetKey(name)) throw new ValidationError("Upload wurde nicht gefunden.", 404);
      const index = Number(body.chunkIndex);
      if (!Number.isInteger(index) || index < 0 || index >= meta.chunkCount) throw new ValidationError("Ungültiger Upload-Abschnitt.");
      const bytes = Buffer.from(String(body.data || ""), "base64");
      const expectedSize = index === meta.chunkCount - 1 ? meta.bytes - (index * meta.chunkSize) : meta.chunkSize;
      if (bytes.length !== expectedSize) throw new ValidationError("Upload-Abschnitt besitzt eine falsche Größe.");
      if (index === 0) validatePdfHeader(bytes);
      await stores.materialUploads.set(materialUploadChunkKey(uploadId, index), bytes, {
        metadata: { dataset: meta.datasetKey, uploadId, chunkIndex: index, bytes: bytes.length, kind: "upload-chunk" },
      });
      return reply({ uploaded: index + 1, chunkCount: meta.chunkCount });
    }
    if (body.action === "material-upload-finish") {
      const name = normalizeName(body.name);
      const actorInfo = assertCanManageMaterials(actor, name);
      const uploadId = validateUploadId(body.uploadId);
      const meta = await stores.materialUploads.get(materialUploadMetaKey(uploadId), { type: "json", consistency: "strong" });
      if (!meta || meta.datasetKey !== datasetKey(name)) throw new ValidationError("Upload wurde nicht gefunden.", 404);
      const hash = crypto.createHash("sha256");
      let total = 0;
      const chunks = [];
      for (let index = 0; index < meta.chunkCount; index += 1) {
        const value = await stores.materialUploads.get(materialUploadChunkKey(uploadId, index), { type: "arrayBuffer" });
        if (!value) throw new ValidationError(`Upload ist unvollständig: Abschnitt ${index + 1} fehlt.`, 409);
        const bytes = Buffer.from(value);
        if (index === 0) validatePdfHeader(bytes);
        hash.update(bytes);
        total += bytes.length;
        chunks.push(bytes);
      }
      if (total !== meta.bytes || hash.digest("hex") !== meta.sha256) {
        throw new ValidationError("PDF-Prüfsumme oder Gesamtgröße stimmt nicht. Upload wurde nicht veröffentlicht.", 409);
      }
      for (let index = 0; index < chunks.length; index += 1) {
        await stores.materialFiles.set(materialFileKey(meta.materialId, index), chunks[index], {
          metadata: {
            dataset: meta.datasetKey,
            materialId: meta.materialId,
            chunkIndex: index,
            chunkCount: meta.chunkCount,
            bytes: chunks[index].length,
            contentType: "application/pdf",
            sha256: meta.sha256,
          },
        });
      }
      let saved;
      try {
        saved = await mutateMaterialManifest(stores.materialManifests, name, meta.expectedVersion, async (manifest) => {
          assertFolder(manifest, meta.parentId);
          const node = createPdfNode({ ...meta, actor: actorInfo });
          manifest.nodes.push(node);
          return node;
        });
      } catch (error) {
        for (let index = 0; index < meta.chunkCount; index += 1) {
          await stores.materialFiles.delete(materialFileKey(meta.materialId, index)).catch(() => {});
        }
        throw error;
      }
      await clearUpload(stores.materialUploads, meta);
      await writeMaterialAudit(stores.materialAudit, name, actorInfo, "upload", {
        materialId: meta.materialId, fileName: meta.fileName, bytes: meta.bytes, parentId: meta.parentId,
      }).catch((error) => console.error("MATERIAL_AUDIT_WRITE_FAILED", error));
      return reply({ manifest: publicMaterialManifest(saved.manifest), material: saved.result, message: "PDF wurde veröffentlicht." });
    }
    if (body.action === "material-create-folder") {
      const name = normalizeName(body.name);
      const actorInfo = assertCanManageMaterials(actor, name);
      const saved = await mutateMaterialManifest(stores.materialManifests, name, body.expectedVersion, async (manifest) => {
        const node = createFolderNode(manifest, { parentId: body.parentId, title: body.title, actor: actorInfo });
        manifest.nodes.push(node);
        return node;
      });
      await writeMaterialAudit(stores.materialAudit, name, actorInfo, "create-folder", { id: saved.result.id, title: saved.result.title, parentId: saved.result.parentId }).catch(() => {});
      return reply({ manifest: publicMaterialManifest(saved.manifest), message: "Ordner wurde angelegt." });
    }
    if (body.action === "material-rename") {
      const name = normalizeName(body.name);
      const actorInfo = assertCanManageMaterials(actor, name);
      const saved = await mutateMaterialManifest(stores.materialManifests, name, body.expectedVersion, async (manifest) => renameNode(manifest, body.id, body.title));
      await writeMaterialAudit(stores.materialAudit, name, actorInfo, "rename", { id: saved.result.id, title: saved.result.title }).catch(() => {});
      return reply({ manifest: publicMaterialManifest(saved.manifest), message: "Eintrag wurde umbenannt." });
    }
    if (body.action === "material-move") {
      const name = normalizeName(body.name);
      const actorInfo = assertCanManageMaterials(actor, name);
      const saved = await mutateMaterialManifest(stores.materialManifests, name, body.expectedVersion, async (manifest) => moveNode(manifest, body.id, body.parentId));
      await writeMaterialAudit(stores.materialAudit, name, actorInfo, "move", { id: saved.result.id, parentId: saved.result.parentId }).catch(() => {});
      return reply({ manifest: publicMaterialManifest(saved.manifest), message: "Eintrag wurde verschoben." });
    }
    if (body.action === "material-delete") {
      const name = normalizeName(body.name);
      const actorInfo = assertCanManageMaterials(actor, name);
      const saved = await mutateMaterialManifest(stores.materialManifests, name, body.expectedVersion, async (manifest) => removeNodes(manifest, body.id));
      let deletedChunks = 0;
      for (const node of saved.result) deletedChunks += await deletePdfChunks(stores.materialFiles, node);
      await writeMaterialAudit(stores.materialAudit, name, actorInfo, "delete", { ids: saved.result.map((node) => node.id), deletedChunks }).catch(() => {});
      return reply({ manifest: publicMaterialManifest(saved.manifest), message: "Eintrag wurde gelöscht.", deletedChunks });
    }

    if (body.action === "course-session") {
      return reply({ profile: publicCourseLeader(requireCourseLeader(actor)) });
    }
    if (body.action === "course-save-content") {
      return reply(await saveCourseContent(stores, requireCourseLeader(actor), body));
    }
    if (body.action === "course-my-history") {
      const user = requireCourseLeader(actor);
      assertAssigned(user, body.name);
      return reply({
        entries: await listAudit(stores.audit, { dataset: body.name, username: user.username, limit: 100 }),
      });
    }
    if (body.action === "course-restore-version") {
      const user = requireCourseLeader(actor);
      assertAssigned(user, body.name);
      const key = String(body.auditKey || "");
      if (!/^audit-[a-z0-9-]+$/i.test(key)) throw new ValidationError("Ungültiger Protokolleintrag.");
      const entry = await stores.audit.get(key, { type: "json", consistency: "strong" });
      if (!entry || entry.actor?.username !== user.username || entry.dataset !== body.name) {
        throw new ValidationError("Protokolleintrag nicht gefunden.", 404);
      }
      const change = entry.changes?.[Number(body.changeIndex)];
      if (!change) throw new ValidationError("Änderung nicht gefunden.", 404);
      const changes = change.field === "knowledge"
        ? { knowledge: [{ key: change.key, baseValue: change.after, value: change.before }] }
        : change.field === "academicLink"
          ? { academicLinks: [{ key: change.key, baseValue: change.after, value: change.before }] }
          : { recordFields: [{ key: change.key, field: change.field, baseValue: change.after, value: change.before }] };
      return reply(await saveCourseContent(
        stores,
        user,
        { name: body.name, changes },
        `restore:${key}:${Number(body.changeIndex)}`
      ));
    }

    requireAdmin(actor);

    if (
      (body.action === "list-datasets" || body.action === "dataset-transfer-import-start")
      && Date.now() - lastDatasetTransferSweep >= DATASET_TRANSFER_SWEEP_INTERVAL_MS
    ) {
      await cleanupExpiredDatasetTransfers(stores).catch((error) => console.error("DATASET_TRANSFER_SWEEP_FAILED", error));
    }

    /* FARBTALAS_LARGE_EXPORT_V1: bounded, retryable export endpoints */
    if (body.action === "dataset-transfer-export-core-chunk") {
      const sourceName = normalizeName(body.name);
      const datasetName = normalizeName(body.datasetName);
      const password = String(body.password || "");
      const credentialSalt = String(body.credentialSalt || "").toLowerCase();
      const chunkIndex = Number(body.chunkIndex);
      if (!sourceName || !datasetName || datasetName.length > 160 || !password.trim() || password.length > 256) {
        throw new ValidationError("Neuer Datensatzname und Passwort sind erforderlich.");
      }
      if (!/^[a-f0-9]{32}$/.test(credentialSalt)) throw new ValidationError("Ungültiger Export-Salt.");
      const entry = await getDatasetEntry(stores.datasets, sourceName);
      if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      const materialEntry = await getMaterialManifestEntry(stores.materialManifests, sourceName);
      const core = Buffer.from(JSON.stringify({
        format: "farbatlas-dataset",
        version: 1,
        datasetName,
        payload: entry.data.payload,
        materials: publicMaterialManifest(materialEntry.data),
      }));
      const chunkSize = 192 * 1024;
      const chunkCount = Math.max(1, Math.ceil(core.length / chunkSize));
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunkCount) {
        throw new ValidationError("Ungültiger Grunddaten-Abschnitt.");
      }
      const chunk = core.subarray(chunkIndex * chunkSize, Math.min(core.length, (chunkIndex + 1) * chunkSize));
      return reply({
        data: chunk.toString("base64"),
        bytes: core.length,
        sha256: sha256(core),
        chunkIndex,
        chunkCount,
        credential: { salt: credentialSalt, passwordHash: passwordHash(password, credentialSalt) },
      });
    }

    if (body.action === "dataset-transfer-export-image-chunk") {
      const sourceName = normalizeName(body.name);
      const imageKey = validateImageKey(body.imageKey);
      const chunkIndex = Number(body.chunkIndex);
      if (!sourceName) throw new ValidationError("Datensatzname fehlt.");
      const metadata = await stores.images.getMetadata(imageKey);
      if (metadata?.metadata?.dataset !== datasetKey(sourceName)) {
        throw new ValidationError("Bild gehört nicht zu diesem Datensatz.", 403);
      }
      const value = await stores.images.get(imageKey, { type: "arrayBuffer", consistency: "strong" });
      if (!value) throw new ValidationError("Bild nicht gefunden.", 404);
      const bytes = Buffer.from(value);
      const chunkSize = 192 * 1024;
      const chunkCount = Math.max(1, Math.ceil(bytes.length / chunkSize));
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunkCount) {
        throw new ValidationError("Ungültiger Bildabschnitt.");
      }
      const chunk = bytes.subarray(chunkIndex * chunkSize, Math.min(bytes.length, (chunkIndex + 1) * chunkSize));
      return reply({
        data: chunk.toString("base64"),
        type: String(metadata?.metadata?.contentType || "image/jpeg"),
        bytes: bytes.length,
        chunkIndex,
        chunkCount,
      });
    }

    if (body.action === "dataset-transfer-export-history-list") {
      const sourceName = normalizeName(body.name);
      const category = String(body.category || "");
      const cursor = String(body.cursor || "");
      if (!sourceName) throw new ValidationError("Datensatzname fehlt.");
      let store;
      let prefix;
      if (category === "course-audit") {
        store = stores.audit;
        prefix = `audit-${datasetKey(sourceName)}-`;
      } else if (category === "material-audit") {
        store = stores.materialAudit;
        prefix = `material-audit-${datasetKey(sourceName)}-`;
      } else if (category === "compression-runs") {
        store = stores.imageBackups;
        prefix = "run-";
      } else {
        throw new ValidationError("Ungültige Historienkategorie.");
      }
      const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
      return reply({
        keys: (page.blobs || []).map((item) => item.key),
        nextCursor: page.nextCursor || "",
      });
    }

    if (body.action === "dataset-transfer-export-compression-run-page") {
      const sourceName = normalizeName(body.name);
      const sourceKey = String(body.sourceKey || "");
      const offset = Number(body.offset || 0);
      if (!sourceName || !/^run-[a-z0-9-]+$/i.test(sourceKey) || !Number.isInteger(offset) || offset < 0) {
        throw new ValidationError("Ungültige Bild-Rücksicherungsseite.");
      }
      const run = await stores.imageBackups.get(sourceKey, { type: "json", consistency: "strong" });
      if (!run || run.datasetKey !== datasetKey(sourceName)) return reply({ skip: true, done: true });
      const runId = validateCompressionRunId(run.runId);
      if (sourceKey !== compressionRunKey(runId)) throw new ValidationError("Ungültige Bild-Rücksicherung.");
      const entries = Object.entries(run.items || {}).filter(([, item]) => item?.backupKey);
      const pageSize = 20;
      const page = entries.slice(offset, offset + pageSize);
      const runBytes = Buffer.from(JSON.stringify(run));
      return reply({
        runFile: offset === 0 ? {
          kind: "history-json",
          historyType: "compression-run",
          sourceKey,
          sourceRunId: runId,
          bytes: runBytes.length,
          sha256: sha256(runBytes),
        } : null,
        backups: page.map(([imageKey, item]) => ({
          sourceKey: String(item.backupKey),
          sourceRunId: runId,
          sourceImageKey: validateImageKey(imageKey),
          fileName: String(item.fileName || imageKey),
        })),
        nextOffset: offset + page.length,
        done: offset + page.length >= entries.length,
      });
    }

    if (body.action === "dataset-transfer-export-history-describe") {
      const sourceName = normalizeName(body.name);
      const wanted = datasetKey(sourceName);
      const category = String(body.category || "");
      const sourceKey = String(body.sourceKey || "");
      if (!sourceName || !sourceKey) throw new ValidationError("Historienquelle fehlt.");
      let bytes;
      let file;
      if (category === "course-audit" && sourceKey.startsWith(`audit-${wanted}-`)) {
        const value = await stores.audit.get(sourceKey, { type: "json", consistency: "strong" });
        if (!value || datasetKey(value.dataset) !== wanted) return reply({ skip: true });
        bytes = Buffer.from(JSON.stringify(value));
        file = { kind: "history-json", historyType: "course-audit", sourceKey };
      } else if (category === "material-audit" && sourceKey.startsWith(`material-audit-${wanted}-`)) {
        const value = await stores.materialAudit.get(sourceKey, { type: "json", consistency: "strong" });
        if (!value || datasetKey(value.dataset) !== wanted) return reply({ skip: true });
        bytes = Buffer.from(JSON.stringify(value));
        file = { kind: "history-json", historyType: "material-audit", sourceKey };
      } else if (category === "compression-backup") {
        const runId = validateCompressionRunId(body.sourceRunId);
        const imageKey = validateImageKey(body.sourceImageKey);
        const run = await stores.imageBackups.get(compressionRunKey(runId), { type: "json", consistency: "strong" });
        if (!run || run.datasetKey !== wanted || run.items?.[imageKey]?.backupKey !== sourceKey) {
          throw new ValidationError("Bild-Rücksicherung wurde nicht gefunden.", 404);
        }
        const metadata = await stores.imageBackups.getMetadata(sourceKey);
        if (metadata?.metadata?.dataset !== wanted) throw new ValidationError("Bild-Rücksicherung gehört nicht zu diesem Datensatz.", 403);
        const value = await stores.imageBackups.get(sourceKey, { type: "arrayBuffer", consistency: "strong" });
        if (!value) throw new ValidationError("Bild-Rücksicherung wurde nicht gefunden.", 404);
        bytes = Buffer.from(value);
        file = {
          kind: "compression-backup",
          sourceKey,
          sourceRunId: runId,
          sourceImageKey: imageKey,
          fileName: String(metadata?.metadata?.fileName || body.fileName || imageKey),
          contentType: String(metadata?.metadata?.contentType || "image/jpeg"),
        };
      } else {
        throw new ValidationError("Ungültige Historienquelle.");
      }
      if (bytes.length > 50 * 1024 * 1024) {
        throw new ValidationError("Eine Historien- oder Sicherungsdatei überschreitet die unterstützte Paketgröße.", 413);
      }
      return reply({ file: { ...file, bytes: bytes.length, sha256: sha256(bytes) } });
    }

    if (body.action === "dataset-transfer-export-info") {
      const sourceName = normalizeName(body.name);
      const datasetName = normalizeName(body.datasetName);
      const password = String(body.password || "");
      if (!sourceName || !datasetName || datasetName.length > 160 || !password.trim() || password.length > 256) {
        throw new ValidationError("Neuer Datensatzname und Passwort sind erforderlich.");
      }
      const entry = await getDatasetEntry(stores.datasets, sourceName);
      if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      const salt = crypto.randomBytes(16).toString("hex");
      const materialEntry = await getMaterialManifestEntry(stores.materialManifests, sourceName);
      const historyFiles = await datasetTransferHistory(stores, sourceName);
      const images = entry.data.payload?.images || [];
      const imageFileCount = images.reduce((count, image) =>
        count + (image?.imageKey || /^data:image\//i.test(String(image?.src || "")) && !/^data:image\/svg\+xml/i.test(String(image.src)) ? 1 : 0)
          + (image?.thumbnailKey ? 1 : 0), 0);
      const fileCount = imageFileCount + materialEntry.data.nodes.filter((node) => node.type === "pdf").length + historyFiles.length;
      if (fileCount > 10000) throw new ValidationError("Der Datensatz enthält mehr Dateien als das lokale Paketformat unterstützt.", 413);
      return reply({
        format: "farbatlas-dataset",
        version: 1,
        datasetName,
        credential: { salt, passwordHash: passwordHash(password, salt) },
        payload: entry.data.payload,
        materials: publicMaterialManifest(materialEntry.data),
        historyFiles,
      });
    }

    if (body.action === "dataset-transfer-export-history-file") {
      const sourceName = normalizeName(body.name);
      if (!sourceName) throw new ValidationError("Datensatzname fehlt.");
      const wanted = datasetKey(sourceName);
      const chunkIndex = Number(body.chunkIndex);
      const historyType = String(body.historyType || "");
      const sourceKey = String(body.sourceKey || "");
      let bytes;
      let contentType = "application/json";
      if (historyType === "course-audit" && sourceKey.startsWith(`audit-${wanted}-`)) {
        const value = await stores.audit.get(sourceKey, { type: "json", consistency: "strong" });
        if (!value || datasetKey(value.dataset) !== wanted) throw new ValidationError("Änderungshistorie wurde nicht gefunden.", 404);
        bytes = Buffer.from(JSON.stringify(value));
      } else if (historyType === "material-audit" && sourceKey.startsWith(`material-audit-${wanted}-`)) {
        const value = await stores.materialAudit.get(sourceKey, { type: "json", consistency: "strong" });
        if (!value || datasetKey(value.dataset) !== wanted) throw new ValidationError("Materialhistorie wurde nicht gefunden.", 404);
        bytes = Buffer.from(JSON.stringify(value));
      } else if (historyType === "compression-run") {
        const runId = validateCompressionRunId(body.sourceRunId);
        if (sourceKey !== compressionRunKey(runId)) throw new ValidationError("Ungültige Bild-Rücksicherung.");
        const run = await stores.imageBackups.get(sourceKey, { type: "json", consistency: "strong" });
        if (!run || run.datasetKey !== wanted) throw new ValidationError("Bild-Rücksicherung wurde nicht gefunden.", 404);
        bytes = Buffer.from(JSON.stringify(run));
      } else if (historyType === "compression-backup") {
        const runId = validateCompressionRunId(body.sourceRunId);
        const imageKey = validateImageKey(body.sourceImageKey);
        const run = await stores.imageBackups.get(compressionRunKey(runId), { type: "json", consistency: "strong" });
        if (!run || run.datasetKey !== wanted || run.items?.[imageKey]?.backupKey !== sourceKey) {
          throw new ValidationError("Bild-Rücksicherung wurde nicht gefunden.", 404);
        }
        const metadata = await stores.imageBackups.getMetadata(sourceKey);
        if (metadata?.metadata?.dataset !== wanted) throw new ValidationError("Bild-Rücksicherung gehört nicht zu diesem Datensatz.", 403);
        const value = await stores.imageBackups.get(sourceKey, { type: "arrayBuffer", consistency: "strong" });
        if (!value) throw new ValidationError("Bild-Rücksicherung wurde nicht gefunden.", 404);
        bytes = Buffer.from(value);
        contentType = String(metadata?.metadata?.contentType || "image/jpeg");
      } else {
        throw new ValidationError("Ungültige Verlaufsdatei.");
      }
      const chunkSize = MATERIAL_RULES.chunkBytes;
      const chunkCount = Math.ceil(bytes.length / chunkSize);
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunkCount) {
        throw new ValidationError("Ungültiger Verlaufsdatei-Abschnitt.");
      }
      const chunk = bytes.subarray(chunkIndex * chunkSize, Math.min(bytes.length, (chunkIndex + 1) * chunkSize));
      return reply({ data: chunk.toString("base64"), type: contentType, bytes: bytes.length, chunkCount });
    }

    if (body.action === "dataset-transfer-import-start") {
      const validated = validateDatasetTransferManifest(body.manifest);
      if (await getDatasetEntry(stores.datasets, validated.name)) {
        throw new ValidationError("Datensatzname bereits vergeben. Es wurde nichts überschrieben.", 409);
      }
      const transferId = `transfer-${crypto.randomUUID()}`;
      const manifest = {
        format: "farbatlas-dataset",
        version: 1,
        datasetName: validated.name,
        credential: validated.credential,
        payload: validated.payload,
        materials: validated.materials,
        files: validated.files,
      };
      const imageTargets = {};
      for (let index = 0; index < validated.payload.images.length; index += 1) {
        if (!validated.byImage.has(`${index}:teaching`)) continue;
        const imageKey = `image-${crypto.randomUUID()}`;
        imageTargets[index] = {
          imageKey,
          thumbnailKey: validated.byImage.has(`${index}:thumbnail`) ? thumbnailKeyFor(imageKey) : null,
        };
      }
      const materialTargets = Object.fromEntries(validated.materials.nodes.map((node) => [
        node.id,
        node.type === "folder" ? `folder-${crypto.randomUUID()}` : `material-${crypto.randomUUID()}`,
      ]));
      const historyTargets = {};
      const historyImageTargets = {};
      for (let index = 0; index < validated.payload.images.length; index += 1) {
        const image = validated.payload.images[index];
        const target = imageTargets[String(index)];
        if (image?.imageKey && target?.imageKey) historyImageTargets[image.imageKey] = target.imageKey;
      }
      for (const file of validated.files) {
        if (file.kind === "history-json" && file.historyType === "compression-run") {
          historyTargets[file.sourceRunId] = createCompressionRunId(validated.name);
        }
        if (file.kind === "compression-backup" && !historyImageTargets[file.sourceImageKey]) {
          historyImageTargets[file.sourceImageKey] = `image-${crypto.randomUUID()}`;
        }
      }
      const saved = await stores.transferStaging.setJSON(transferMetaKey(transferId), {
        transferId,
        datasetName: validated.name,
        manifest,
        imageTargets,
        materialTargets,
        historyTargets,
        historyImageTargets,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + DATASET_TRANSFER_TTL_MS).toISOString(),
      }, {
        onlyIfNew: true,
        metadata: { dataset: datasetKey(validated.name), transferId, kind: "dataset-transfer" },
      });
      if (!saved.modified) throw new ValidationError("Lokaler Datensatzimport konnte nicht vorbereitet werden.", 409);
      return reply({ transferId, chunkSize: MATERIAL_RULES.chunkBytes, fileCount: validated.files.length });
    }

    if (body.action === "dataset-transfer-import-chunk") {
      const transferId = validateTransferId(body.transferId);
      const fileId = validateTransferFileId(body.fileId);
      const meta = await stores.transferStaging.get(transferMetaKey(transferId), { type: "json", consistency: "strong" });
      if (!meta) throw new ValidationError("Lokaler Import wurde nicht gefunden.", 404);
      const manifest = validateDatasetTransferManifest(meta.manifest);
      const file = manifest.files.find((candidate) => candidate.id === fileId);
      if (!file) throw new ValidationError("Paketdatei wurde nicht im Import angemeldet.", 404);
      const index = Number(body.chunkIndex);
      const count = Math.ceil(Number(file.bytes) / MATERIAL_RULES.chunkBytes);
      if (!Number.isInteger(index) || index < 0 || index >= count) throw new ValidationError("Ungültiger Paketabschnitt.");
      const bytes = Buffer.from(String(body.data || ""), "base64");
      const expectedSize = index === count - 1 ? Number(file.bytes) - index * MATERIAL_RULES.chunkBytes : MATERIAL_RULES.chunkBytes;
      if (bytes.length !== expectedSize) throw new ValidationError("Paketabschnitt besitzt eine falsche Größe.");
      const key = transferChunkKey(transferId, fileId, index);
      const existing = await stores.transferStaging.get(key, { type: "arrayBuffer", consistency: "strong" });
      if (existing && !Buffer.from(existing).equals(bytes)) {
        throw new ValidationError("Ein bereits übertragener Paketabschnitt weicht ab.", 409);
      }
      if (!existing) {
        await stores.transferStaging.set(key, bytes, {
          onlyIfNew: true,
          metadata: { transferId, fileId, chunkIndex: index, bytes: bytes.length, kind: "dataset-transfer-chunk" },
        });
      }
      return reply({ uploaded: index + 1, chunkCount: count });
    }

    if (body.action === "dataset-transfer-import-commit-image") {
      const transferId = validateTransferId(body.transferId);
      const fileId = validateTransferFileId(body.fileId);
      const meta = await stores.transferStaging.get(transferMetaKey(transferId), { type: "json", consistency: "strong" });
      if (!meta) throw new ValidationError("Lokaler Import wurde nicht gefunden.", 404);
      const validated = validateDatasetTransferManifest(meta.manifest);
      const file = validated.files.find((candidate) => candidate.id === fileId && candidate.kind === "image");
      if (!file) throw new ValidationError("Bilddatei wurde nicht im Import angemeldet.", 404);
      const target = meta.imageTargets?.[String(file.ownerIndex)];
      if (!target?.imageKey) throw new ValidationError("Bildziel wurde nicht vorbereitet.", 409);
      const chunks = await readStagedFile(stores.transferStaging, transferId, file);
      const bytes = Buffer.concat(chunks);
      const original = validated.payload.images[file.ownerIndex];
      let key = target.imageKey;
      let metadata;
      if (file.variant === "teaching") {
        metadata = {
          dataset: datasetKey(validated.name),
          fileName: String(original.name || file.path),
          contentType: String(file.contentType),
          variant: "teaching",
          bytes: bytes.length,
          ...(Number(original.teachingWidth) > 0 ? { width: Number(original.teachingWidth) } : {}),
          ...(Number(original.teachingHeight) > 0 ? { height: Number(original.teachingHeight) } : {}),
          importedAt: new Date().toISOString(),
          transferId,
          transferState: "pending",
        };
      } else {
        const source = await stores.images.get(target.imageKey, { type: "arrayBuffer" });
        const sourceMetadata = await stores.images.getMetadata(target.imageKey);
        if (!source || sourceMetadata?.metadata?.dataset !== datasetKey(validated.name)) {
          throw new ValidationError("Das Unterrichtsbild muss vor dem Vorschaubild übertragen werden.", 409);
        }
        key = target.thumbnailKey;
        metadata = {
          dataset: datasetKey(validated.name),
          fileName: String(original.name || file.path),
          contentType: String(file.contentType),
          variant: "thumbnail",
          sourceImageKey: target.imageKey,
          sourceSha256: imageSha256(Buffer.from(source)),
          bytes: bytes.length,
          ...(Number(original.thumbnailWidth) > 0 ? { width: Number(original.thumbnailWidth) } : {}),
          ...(Number(original.thumbnailHeight) > 0 ? { height: Number(original.thumbnailHeight) } : {}),
          generatedAt: new Date().toISOString(),
          transferId,
          transferState: "pending",
        };
      }
      const existing = await stores.images.get(key, { type: "arrayBuffer", consistency: "strong" });
      if (existing && !Buffer.from(existing).equals(bytes)) {
        throw new ValidationError("Ein bereits übernommenes Bild weicht vom lokalen Paket ab.", 409);
      }
      if (!existing) {
        const saved = await stores.images.set(key, bytes, { onlyIfNew: true, metadata });
        if (saved?.modified === false) throw new ValidationError("Bild konnte nicht übernommen werden.", 409);
      }
      await stores.transferStaging.set(transferVerifiedKey(transferId, fileId), "1", {
        onlyIfNew: true,
        metadata: { transferId, fileId, kind: "dataset-transfer-verified" },
      });
      return reply({ fileId, imageKey: target.imageKey, thumbnailKey: target.thumbnailKey || null });
    }

    if (body.action === "dataset-transfer-import-commit-material-chunk") {
      const transferId = validateTransferId(body.transferId);
      const fileId = validateTransferFileId(body.fileId);
      const meta = await stores.transferStaging.getWithMetadata(transferMetaKey(transferId), {
        type: "json",
        consistency: "strong",
      });
      if (!meta) throw new ValidationError("Lokaler Import wurde nicht gefunden.", 404);
      const validated = validateDatasetTransferManifest(meta.data.manifest);
      const file = validated.files.find((candidate) => candidate.id === fileId && candidate.kind === "pdf");
      if (!file) throw new ValidationError("Lernmaterialdatei wurde nicht im Import angemeldet.", 404);
      const index = Number(body.chunkIndex);
      const count = Math.ceil(Number(file.bytes) / MATERIAL_RULES.chunkBytes);
      if (!Number.isInteger(index) || index < 0 || index >= count) throw new ValidationError("Ungültiger PDF-Abschnitt.");
      const staged = await stores.transferStaging.get(transferChunkKey(transferId, fileId, index), { type: "arrayBuffer" });
      if (!staged) throw new ValidationError(`Paketabschnitt ${index + 1} fehlt.`, 409);
      const bytes = Buffer.from(staged);
      if (index === 0) validatePdfHeader(bytes);
      const sourceNode = validated.materials.nodes.find((node) => node.id === file.materialId);
      const materialId = meta.data.materialTargets?.[file.materialId];
      if (!sourceNode || !materialId) throw new ValidationError("Lernmaterialziel wurde nicht vorbereitet.", 409);
      const key = materialFileKey(materialId, index);
      const existing = await stores.materialFiles.get(key, { type: "arrayBuffer", consistency: "strong" });
      if (existing && !Buffer.from(existing).equals(bytes)) {
        throw new ValidationError("Ein bereits übernommener PDF-Abschnitt weicht vom lokalen Paket ab.", 409);
      }
      if (!existing) {
        const saved = await stores.materialFiles.set(key, bytes, {
          onlyIfNew: true,
          metadata: {
            dataset: datasetKey(validated.name),
            materialId,
            chunkIndex: index,
            chunkCount: count,
            bytes: bytes.length,
            contentType: "application/pdf",
            sha256: String(file.sha256).toLowerCase(),
            transferId,
            transferState: "pending",
          },
        });
        if (saved?.modified === false) throw new ValidationError("PDF-Abschnitt konnte nicht übernommen werden.", 409);
      }
      const commitKey = transferCommitKey(transferId, fileId, index);
      const committed = await stores.transferStaging.get(commitKey, { type: "text", consistency: "strong" });
      if (!committed) {
        try {
          const saved = await stores.transferStaging.set(commitKey, "1", {
            onlyIfNew: true,
            metadata: { transferId, fileId, chunkIndex: index, materialKey: key, kind: "dataset-transfer-commit" },
          });
          if (saved?.modified === false) throw new ValidationError("PDF-Abschnitt konnte nicht bestätigt werden.", 409);
        } catch (error) {
          await stores.materialFiles.delete(key).catch(() => {});
          throw error;
        }
      }
      return reply({ fileId, uploaded: index + 1, chunkCount: count });
    }

    if (body.action === "dataset-transfer-import-commit-history-file") {
      const transferId = validateTransferId(body.transferId);
      const fileId = validateTransferFileId(body.fileId);
      const meta = await stores.transferStaging.get(transferMetaKey(transferId), { type: "json", consistency: "strong" });
      if (!meta) throw new ValidationError("Lokaler Import wurde nicht gefunden.", 404);
      const validated = validateDatasetTransferManifest(meta.manifest);
      const file = validated.files.find((candidate) => candidate.id === fileId);
      if (!file || !["history-json", "compression-backup"].includes(file.kind)) {
        throw new ValidationError("Verlaufsdatei wurde nicht im Import angemeldet.", 404);
      }
      const chunks = await readStagedFile(stores.transferStaging, transferId, file);
      const bytes = Buffer.concat(chunks);
      const wanted = datasetKey(validated.name);
      let targetStore;
      let targetKey;

      if (file.kind === "compression-backup") {
        const runId = meta.historyTargets?.[file.sourceRunId];
        const imageKey = meta.historyImageTargets?.[file.sourceImageKey];
        if (!runId || !imageKey) throw new ValidationError("Bild-Rücksicherung konnte nicht zugeordnet werden.", 409);
        targetKey = compressionBackupKey(runId, imageKey);
        targetStore = stores.imageBackups;
        const existing = await targetStore.get(targetKey, { type: "arrayBuffer", consistency: "strong" });
        if (existing && !Buffer.from(existing).equals(bytes)) {
          throw new ValidationError("Eine bereits übernommene Bild-Rücksicherung weicht vom lokalen Paket ab.", 409);
        }
        if (!existing) {
          const saved = await targetStore.set(targetKey, bytes, {
            onlyIfNew: true,
            metadata: {
              runId,
              imageKey,
              dataset: wanted,
              contentType: String(file.contentType),
              fileName: String(file.fileName || imageKey),
              sha256: String(file.sha256).toLowerCase(),
              transferId,
              transferState: "pending",
            },
          });
          if (saved?.modified === false) throw new ValidationError("Bild-Rücksicherung konnte nicht übernommen werden.", 409);
        }
      } else {
        let value;
        try { value = JSON.parse(bytes.toString("utf8")); } catch {
          throw new ValidationError(`Verlaufsdatei „${file.path}“ enthält kein gültiges JSON.`);
        }
        if (!value || typeof value !== "object" || Array.isArray(value)) {
          throw new ValidationError(`Verlaufsdatei „${file.path}“ hat ein ungültiges Format.`);
        }
        if (file.historyType === "course-audit") {
          value.dataset = validated.name;
          targetStore = stores.audit;
          targetKey = `audit-${wanted}-${transferId}-${fileId}`;
        } else if (file.historyType === "material-audit") {
          value.dataset = validated.name;
          targetStore = stores.materialAudit;
          targetKey = `material-audit-${wanted}-${transferId}-${fileId}`;
        } else {
          const sourceRunId = validateCompressionRunId(file.sourceRunId);
          if (value.runId !== sourceRunId || !value.items || typeof value.items !== "object") {
            throw new ValidationError("Bild-Sicherungsstand im lokalen Paket ist ungültig.");
          }
          const runId = meta.historyTargets?.[sourceRunId];
          if (!runId) throw new ValidationError("Bild-Sicherungsstand konnte nicht zugeordnet werden.", 409);
          const remappedItems = {};
          for (const [rawImageKey, item] of Object.entries(value.items)) {
            const sourceImageKey = validateImageKey(rawImageKey);
            if (!item || typeof item !== "object" || Array.isArray(item)) {
              throw new ValidationError("Ein Bild-Eintrag im Sicherungsstand ist ungültig.");
            }
            if (item.imageKey && validateImageKey(item.imageKey) !== sourceImageKey) {
              throw new ValidationError("Bildschlüssel im Sicherungsstand stimmen nicht überein.");
            }
            meta.historyImageTargets ||= {};
            meta.historyImageTargets[sourceImageKey] ||= `image-${crypto.randomUUID()}`;
            const imageKey = meta.historyImageTargets[sourceImageKey];
            const nextItem = { ...item, imageKey };
            if (item?.backupKey) {
              const backup = validated.files.find((candidate) =>
                candidate.kind === "compression-backup"
                && candidate.sourceRunId === sourceRunId
                && candidate.sourceImageKey === sourceImageKey);
              if (!backup) throw new ValidationError("Eine Bild-Rücksicherung zum Sicherungsstand fehlt.");
              nextItem.backupKey = compressionBackupKey(runId, imageKey);
            }
            if (item?.originalMetadata && typeof item.originalMetadata === "object") {
              nextItem.originalMetadata = { ...item.originalMetadata, dataset: wanted };
            }
            remappedItems[imageKey] = nextItem;
          }
          await stores.transferStaging.setJSON(transferMetaKey(transferId), meta);
          for (const backup of validated.files.filter((candidate) =>
            candidate.kind === "compression-backup" && candidate.sourceRunId === sourceRunId)) {
            const verified = await stores.transferStaging.get(transferVerifiedKey(transferId, backup.id), { type: "text" });
            if (!verified) throw new ValidationError("Bild-Rücksicherungen müssen vor dem Sicherungsstand übertragen werden.", 409);
          }
          value = {
            ...value,
            runId,
            datasetName: validated.name,
            datasetKey: wanted,
            items: remappedItems,
          };
          targetStore = stores.imageBackups;
          targetKey = compressionRunKey(runId);
        }
        const existing = await targetStore.get(targetKey, { type: "json", consistency: "strong" });
        if (existing && JSON.stringify(existing) !== JSON.stringify(value)) {
          throw new ValidationError("Eine bereits übernommene Verlaufsdatei weicht vom lokalen Paket ab.", 409);
        }
        if (!existing) {
          const saved = await targetStore.setJSON(targetKey, value, {
            onlyIfNew: true,
            metadata: { transferId, transferState: "pending", dataset: wanted },
          });
          if (saved?.modified === false) throw new ValidationError("Verlaufsdatei konnte nicht übernommen werden.", 409);
        }
      }

      await stores.transferStaging.set(transferVerifiedKey(transferId, fileId), "1", {
        onlyIfNew: true,
        metadata: { transferId, fileId, targetStore: file.kind === "compression-backup" || file.historyType === "compression-run" ? "imageBackups" : file.historyType === "course-audit" ? "audit" : "materialAudit", targetKey, kind: "dataset-transfer-verified" },
      });
      return reply({ fileId, verified: true });
    }

    if (body.action === "dataset-transfer-import-verify-file") {
      const transferId = validateTransferId(body.transferId);
      const fileId = validateTransferFileId(body.fileId);
      const meta = await stores.transferStaging.get(transferMetaKey(transferId), { type: "json", consistency: "strong" });
      if (!meta) throw new ValidationError("Lokaler Import wurde nicht gefunden.", 404);
      const validated = validateDatasetTransferManifest(meta.manifest);
      const file = validated.files.find((candidate) => candidate.id === fileId && candidate.kind === "pdf");
      if (!file) throw new ValidationError("Lernmaterialdatei wurde nicht im Import angemeldet.", 404);
      const chunks = await readStagedFile(stores.transferStaging, transferId, file);
      const materialId = meta.materialTargets?.[file.materialId];
      for (let index = 0; index < chunks.length; index += 1) {
        const committed = await stores.transferStaging.get(transferCommitKey(transferId, fileId, index), { type: "text" });
        if (!committed || !materialId) throw new ValidationError(`Lernmaterial „${file.path}“ wurde nicht vollständig übernommen.`, 409);
      }
      await stores.transferStaging.set(transferVerifiedKey(transferId, fileId), "1", {
        onlyIfNew: true,
        metadata: { transferId, fileId, kind: "dataset-transfer-verified" },
      });
      return reply({ fileId, verified: true });
    }

    if (body.action === "dataset-transfer-import-cleanup") {
      const transferId = validateTransferId(body.transferId);
      const result = await cleanupDatasetTransfer(stores, transferId, { abort: body.abort === true });
      return reply(result);
    }

    if (body.action === "dataset-transfer-import-cleanup-file") {
      const transferId = validateTransferId(body.transferId);
      const meta = await stores.transferStaging.get(transferMetaKey(transferId), { type: "json", consistency: "strong" });
      if (!meta) return reply({ cleaned: true });
      const validated = validateDatasetTransferManifest(meta.manifest);
      const fileId = validateTransferFileId(body.fileId);
      const file = validated.files.find((candidate) => candidate.id === fileId);
      if (!file) throw new ValidationError("Paketdatei wurde nicht im Import angemeldet.", 404);
      const dataset = await getDatasetEntry(stores.datasets, validated.name);
      const preservePublished = dataset?.data?.transferId === transferId;
      const count = Math.ceil(Number(file.bytes) / MATERIAL_RULES.chunkBytes);
      if (!preservePublished && body.abort === true) {
        if (file.kind === "image") {
          const target = meta.imageTargets?.[String(file.ownerIndex)];
          const key = file.variant === "thumbnail" ? target?.thumbnailKey : target?.imageKey;
          if (key) await stores.images.delete(key).catch(() => {});
        } else if (file.kind === "pdf") {
          const materialId = meta.materialTargets?.[file.materialId];
          for (let index = 0; index < count; index += 1) {
            const commitKey = transferCommitKey(transferId, file.id, index);
            const committed = await stores.transferStaging.get(commitKey, { type: "text" });
            if (committed && materialId) await stores.materialFiles.delete(materialFileKey(materialId, index)).catch(() => {});
          }
        } else {
          let targetStore;
          let targetKey;
          if (file.kind === "compression-backup") {
            const runId = meta.historyTargets?.[file.sourceRunId];
            const imageKey = meta.historyImageTargets?.[file.sourceImageKey];
            if (runId && imageKey) {
              targetStore = stores.imageBackups;
              targetKey = compressionBackupKey(runId, imageKey);
            }
          } else if (file.historyType === "compression-run") {
            const runId = meta.historyTargets?.[file.sourceRunId];
            if (runId) {
              targetStore = stores.imageBackups;
              targetKey = compressionRunKey(runId);
            }
          } else if (file.historyType === "course-audit") {
            targetStore = stores.audit;
            targetKey = `audit-${datasetKey(validated.name)}-${transferId}-${file.id}`;
          } else if (file.historyType === "material-audit") {
            targetStore = stores.materialAudit;
            targetKey = `material-audit-${datasetKey(validated.name)}-${transferId}-${file.id}`;
          }
          if (targetStore && targetKey) await targetStore.delete(targetKey).catch(() => {});
        }
      }
      for (let index = 0; index < count; index += 1) {
        await stores.transferStaging.delete(transferChunkKey(transferId, file.id, index)).catch(() => {});
        if (file.kind === "pdf") {
          await stores.transferStaging.delete(transferCommitKey(transferId, file.id, index)).catch(() => {});
        }
      }
      await stores.transferStaging.delete(transferVerifiedKey(transferId, file.id)).catch(() => {});
      return reply({ cleaned: true });
    }

    if (body.action === "dataset-transfer-import-cleanup-finish") {
      const transferId = validateTransferId(body.transferId);
      const metaKey = transferMetaKey(transferId);
      const meta = await stores.transferStaging.get(metaKey, { type: "json", consistency: "strong" });
      if (!meta) return reply({ cleaned: true });
      await stores.transferStaging.delete(metaKey);
      return reply({ cleaned: true });
    }

    if (body.action === "dataset-transfer-import-finish") {
      const transferId = validateTransferId(body.transferId);
      const meta = await stores.transferStaging.get(transferMetaKey(transferId), { type: "json", consistency: "strong" });
      if (!meta) throw new ValidationError("Lokaler Import wurde nicht gefunden.", 404);
      const validated = validateDatasetTransferManifest(meta.manifest);
      const name = validated.name;
      if (await getDatasetEntry(stores.datasets, name)) {
        throw new ValidationError("Datensatzname bereits vergeben. Es wurde nichts überschrieben.", 409);
      }
      const existingManifest = await stores.materialManifests.getWithMetadata(materialManifestKey(name), {
        type: "json",
        consistency: "strong",
      });
      if (existingManifest) throw new ValidationError("Für diesen Namen ist bereits ein Materialverzeichnis vorhanden. Es wurde nichts überschrieben.", 409);

      for (const file of validated.files) {
        const verified = await stores.transferStaging.get(transferVerifiedKey(transferId, file.id), { type: "text" });
        if (!verified) throw new ValidationError(`Paketdatei „${file.path}“ wurde noch nicht vollständig geprüft.`, 409);
      }

      let materialManifestCreated = false;
      try {
        const remappedImages = [];
        for (let index = 0; index < validated.payload.images.length; index += 1) {
          const original = validated.payload.images[index];
          const teaching = validated.byImage.get(`${index}:teaching`);
          const thumbnail = validated.byImage.get(`${index}:thumbnail`);
          const target = meta.imageTargets?.[String(index)];
          if (!teaching || !target) {
            remappedImages.push(original);
            continue;
          }
          const nextImage = { ...original, imageKey: target.imageKey, thumbnailKey: target.thumbnailKey };
          delete nextImage.src;
          nextImage.teachingBytes = Number(teaching.bytes);
          if (thumbnail) {
            nextImage.thumbnailBytes = Number(thumbnail.bytes);
            nextImage.thumbnailSourceHash = String(teaching.sha256).toLowerCase();
            nextImage.thumbnailStale = false;
          } else {
            nextImage.thumbnailKey = null;
          }
          remappedImages.push(nextImage);
        }

        const sourceNodes = validated.materials.nodes;
        const remappedNodes = sourceNodes.map((node) => ({
          ...node,
          id: meta.materialTargets[node.id],
          parentId: node.parentId ? meta.materialTargets[node.parentId] : null,
        }));
        const remappedManifest = {
          schema: 1,
          dataset: name,
          version: Math.max(1, Number(validated.materials.version) || 0),
          nodes: remappedNodes,
          updatedAt: new Date().toISOString(),
        };
        assertValidTree(remappedManifest);

        for (const node of sourceNodes) {
          if (node.type !== "pdf") continue;
          const file = validated.byMaterial.get(node.id);
          const targetNode = remappedNodes.find((candidate) => candidate.id === meta.materialTargets[node.id]);
          targetNode.chunkSize = MATERIAL_RULES.chunkBytes;
          targetNode.chunkCount = Math.ceil(Number(file.bytes) / MATERIAL_RULES.chunkBytes);
          targetNode.sha256 = String(file.sha256).toLowerCase();
        }

        const materialSaved = await stores.materialManifests.setJSON(
          materialManifestKey(name),
          remappedManifest,
          { onlyIfNew: true }
        );
        if (materialSaved?.modified === false) throw new ValidationError("Materialverzeichnis ist bereits vorhanden.", 409);
        materialManifestCreated = true;
        const payload = { ...validated.payload, images: remappedImages };
        const datasetSaved = await stores.datasets.setJSON(datasetKey(name), {
          name,
          transferId,
          salt: validated.credential.salt,
          passwordHash: validated.credential.passwordHash,
          payload,
          updatedAt: new Date().toISOString(),
        }, { onlyIfNew: true });
        if (datasetSaved?.modified === false) throw new ValidationError("Datensatzname bereits vergeben. Es wurde nichts überschrieben.", 409);

        return reply({ name, message: `Datensatz „${name}“ wurde vollständig importiert.` });
      } catch (error) {
        if (materialManifestCreated) await stores.materialManifests.delete(materialManifestKey(name)).catch(() => {});
        throw error;
      }
    }

    if (body.action === "thumbnail-status") {
      const name = normalizeName(body.name);
      if (!name) throw new ValidationError("Datensatzname fehlt.");
      const entry = await getDatasetEntry(stores.datasets, name);
      if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      return reply(await thumbnailStatus(stores, entry));
    }
    if (body.action === "upload-thumbnail") {
      const name = normalizeName(body.name);
      if (!name) throw new ValidationError("Datensatzname fehlt.");
      const entry = await getDatasetEntry(stores.datasets, name);
      if (!entry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      if (!body.expectedVersionTag) {
        throw new ValidationError(
          "Der geladene Versionsstand fehlt. Bitte den Datensatz neu vom Server öffnen.",
          409,
          { conflict: true, currentVersionTag: entry.etag }
        );
      }
      if (body.expectedVersionTag !== entry.etag) {
        throw new ValidationError(
          "Der Datensatz wurde auf dem Server zwischenzeitlich geändert. Das Vorschaubild wurde nicht zugeordnet.",
          409,
          { conflict: true, currentVersionTag: entry.etag }
        );
      }
      const attached = await attachThumbnail(stores, entry, body);
      return reply({
        image: attached.image,
        versionTag: attached.versionTag,
        message: "Vorschaubild wurde gespeichert und dem Unterrichtsbild zugeordnet.",
      });
    }

    if (body.action === "image-compression-runs") {
      const name = normalizeName(body.name);
      if (!name) throw new ValidationError("Datensatzname fehlt.");
      const runs = await listCompressionRuns(stores.imageBackups, name);
      return reply({ runs: runs.slice(0, 20).map((run) => publicCompressionRun(run)) });
    }
    if (body.action === "image-compression-get-run") {
      const run = (await getCompressionRun(stores.imageBackups, validateCompressionRunId(body.runId))).data;
      return reply({ run: publicCompressionRun(run, true) });
    }
    if (body.action === "image-compression-start") {
      const name = normalizeName(body.name);
      const datasetEntry = await getDatasetEntry(stores.datasets, name);
      if (!datasetEntry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      const allImages = datasetEntry.data.payload?.images || [];
      if (!Array.isArray(allImages) || allImages.some((image) => !image?.imageKey)) {
        throw new ValidationError("Der Datensatz enthält noch nicht einzeln gespeicherte Bilder.", 409);
      }
      const existing = (await listCompressionRuns(stores.imageBackups, name))
        .find((run) => run.status === "running");
      if (existing) return reply({ run: publicCompressionRun(existing, true), resumed: true });

      const runId = createCompressionRunId(name);
      const run = newCompressionRun({
        name: datasetEntry.data.name || name,
        totalImages: allImages.length,
        candidateCount: Number(body.candidateCount),
        runId,
      });
      const saved = await stores.imageBackups.setJSON(compressionRunKey(runId), run, { onlyIfNew: true });
      if (!saved.modified) throw new ValidationError("Sicherungsstand konnte nicht angelegt werden.", 409);
      return reply({ run: publicCompressionRun(run, true), resumed: false });
    }
    if (body.action === "image-compression-replace") {
      const runId = validateCompressionRunId(body.runId);
      const imageKey = validateImageKey(body.imageKey);
      const runEntry = await getCompressionRun(stores.imageBackups, runId);
      const run = runEntry.data;
      if (run.status !== "running") throw new ValidationError("Dieser Komprimierungslauf ist bereits abgeschlossen.", 409);
      const datasetEntry = await getDatasetEntry(stores.datasets, run.datasetName);
      if (!datasetEntry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      const imageReference = datasetImage(datasetEntry, imageKey);
      const sourceBuffer = await stores.images.get(imageKey, { type: "arrayBuffer" });
      if (!sourceBuffer) throw new ValidationError("Serverbild nicht gefunden.", 404);
      const sourceBytes = Buffer.from(sourceBuffer);
      const sourceMetadataEnvelope = await stores.images.getMetadata(imageKey);
      const sourceMetadata = { ...(sourceMetadataEnvelope?.metadata || {}) };
      if (sourceMetadata.dataset !== run.datasetKey) {
        throw new ValidationError("Bild gehört nicht zum Sicherungsstand.", 403);
      }

      const prior = run.items?.[imageKey];
      const currentHash = sha256(sourceBytes);
      if (prior?.state === "compressed" && currentHash === prior.compressedHash) {
        return reply({ item: prior, message: "Bild war bereits komprimiert." });
      }
      if (prior?.state === "restored") {
        throw new ValidationError("Das Bild wurde aus diesem Sicherungsstand bereits wiederhergestellt.", 409);
      }
      if (prior?.originalHash && ![prior.originalHash, prior.compressedHash].includes(currentHash)) {
        throw new ValidationError("Das Bild wurde zwischenzeitlich anderweitig verändert und wird nicht überschrieben.", 409);
      }
      if (prior?.state === "backed-up" && currentHash === prior.compressedHash) {
        const recovered = await mutateCompressionRun(stores.imageBackups, runId, (next) => {
          next.items[imageKey].state = "compressed";
          next.items[imageKey].compressedAt ||= new Date().toISOString();
          return next;
        });
        return reply({ item: recovered.items[imageKey], message: "Unterbrochener Schritt wurde bestätigt." });
      }

      const compressedBytes = Buffer.from(String(body.data || ""), "base64");
      const dimensions = validateCompressedReplacement({
        bytes: compressedBytes,
        contentType: body.type,
        originalBytes: sourceBytes.length,
        originalType: sourceMetadata.contentType || "image/jpeg",
        originalDimensions: body.originalDimensions,
        compressedDimensions: body.compressedDimensions,
      });
      const originalHash = sha256(sourceBytes);
      const compressedHash = sha256(compressedBytes);
      const backupKey = prior?.backupKey || compressionBackupKey(runId, imageKey);
      if (!prior?.backupKey) {
        await stores.imageBackups.set(backupKey, sourceBytes, {
          metadata: {
            runId,
            imageKey,
            dataset: run.datasetKey,
            contentType: sourceMetadata.contentType || "image/jpeg",
            fileName: String(sourceMetadata.fileName || imageReference.name || imageKey),
            sha256: originalHash,
          },
        });
      }

      await mutateCompressionRun(stores.imageBackups, runId, (next) => {
        next.items ||= {};
        next.items[imageKey] = {
          imageKey,
          fileName: String(sourceMetadata.fileName || imageReference.name || imageKey),
          state: "backed-up",
          backupKey,
          originalBytes: sourceBytes.length,
          compressedBytes: compressedBytes.length,
          originalHash,
          compressedHash,
          originalType: sourceMetadata.contentType || "image/jpeg",
          originalMetadata: sourceMetadata,
          originalDimensions: dimensions.source,
          compressedDimensions: dimensions.result,
          backedUpAt: new Date().toISOString(),
        };
        return next;
      });

      await markThumbnailStale(stores.datasets, run.datasetName, imageKey);
      await stores.images.set(imageKey, compressedBytes, {
        metadata: {
          ...sourceMetadata,
          contentType: IMAGE_RULES.outputType,
          dataset: run.datasetKey,
          fileName: String(sourceMetadata.fileName || imageReference.name || imageKey),
          compressionRunId: runId,
          compressedAt: new Date().toISOString(),
        },
      });
      const savedRun = await mutateCompressionRun(stores.imageBackups, runId, (next) => {
        next.items[imageKey].state = "compressed";
        next.items[imageKey].compressedAt = new Date().toISOString();
        return next;
      });
      return reply({
        item: savedRun.items[imageKey],
        message: "Bild wurde gesichert und komprimiert.",
      });
    }
    if (body.action === "image-compression-finish") {
      const runId = validateCompressionRunId(body.runId);
      const run = await mutateCompressionRun(stores.imageBackups, runId, (next) => {
        if (next.status !== "running") return next;
        next.analysis = compressionAnalysis(body.analysis, next);
        next.status = next.analysis.failed ? "completed-with-errors" : "completed";
        next.completedAt = new Date().toISOString();
        return next;
      });
      return reply({ run: publicCompressionRun(run), message: "Komprimierungslauf wurde abgeschlossen." });
    }
    if (body.action === "image-compression-restore-item") {
      const runId = validateCompressionRunId(body.runId);
      const imageKey = validateImageKey(body.imageKey);
      const runEntry = await getCompressionRun(stores.imageBackups, runId);
      const run = runEntry.data;
      const item = run.items?.[imageKey];
      if (!item) throw new ValidationError("Bild ist in diesem Sicherungsstand nicht enthalten.", 404);
      if (item.state === "restored") return reply({ item, message: "Bild war bereits wiederhergestellt." });
      if (!item.backupKey) throw new ValidationError("Originalsicherung fehlt.", 409);

      const backupBuffer = await stores.imageBackups.get(item.backupKey, { type: "arrayBuffer" });
      if (!backupBuffer) throw new ValidationError("Originalsicherung wurde nicht gefunden.", 404);
      const originalBytes = Buffer.from(backupBuffer);
      if (sha256(originalBytes) !== item.originalHash) {
        throw new ValidationError("Prüfsumme der Originalsicherung stimmt nicht.", 409);
      }
      const currentBuffer = await stores.images.get(imageKey, { type: "arrayBuffer" });
      if (!currentBuffer) throw new ValidationError("Aktuelles Serverbild wurde nicht gefunden.", 404);
      const currentHash = sha256(Buffer.from(currentBuffer));
      if (currentHash !== item.compressedHash && currentHash !== item.originalHash) {
        await mutateCompressionRun(stores.imageBackups, runId, (next) => {
          next.items[imageKey].state = "conflict";
          next.items[imageKey].error = "Bild wurde nach der Komprimierung anderweitig verändert.";
          return next;
        });
        throw new ValidationError("Bild wurde nach der Komprimierung anderweitig verändert und wird nicht überschrieben.", 409);
      }
      if (currentHash !== item.originalHash) {
        await markThumbnailStale(stores.datasets, run.datasetName, imageKey);
        await stores.images.set(imageKey, originalBytes, { metadata: item.originalMetadata || {} });
      }
      const restored = await mutateCompressionRun(stores.imageBackups, runId, (next) => {
        next.status = "restoring";
        next.items[imageKey].state = "restored";
        next.items[imageKey].restoredAt = new Date().toISOString();
        return next;
      });
      return reply({ item: restored.items[imageKey], message: "Originalbild wurde wiederhergestellt." });
    }
    if (body.action === "image-compression-restore-finish") {
      const runId = validateCompressionRunId(body.runId);
      const run = await mutateCompressionRun(stores.imageBackups, runId, (next) => {
        const counts = compressionRunCounts(next);
        next.status = counts.compressed || counts.backedUp ? "restore-partial" : "restored";
        next.restoredAt = new Date().toISOString();
        return next;
      });
      return reply({ run: publicCompressionRun(run), message: "Wiederherstellungslauf wurde abgeschlossen." });
    }

    if (body.action === "list-datasets") return reply({ datasets: await listDatasets(stores.datasets) });
    if (body.action === "list-course-leaders") {
      return reply({ users: await listCourseLeaders(stores.courseLeaders) });
    }
    if (body.action === "save-course-leader") {
      const create = body.create === true;
      const normalized = normalizeCourseLeaderInput(body);
      const key = userKey(normalized.username);
      const existingEntry = await stores.courseLeaders.getWithMetadata(key, {
        type: "json",
        consistency: "strong",
      });
      if (create && existingEntry) throw new ValidationError("Benutzername bereits vergeben.", 409);
      if (!create && !existingEntry) throw new ValidationError("Kursleiterkonto nicht gefunden.", 404);
      const now = new Date().toISOString();
      const existing = existingEntry?.data || null;
      const credentials = create
        ? createPasswordRecord(body.password)
        : { passwordSalt: existing.passwordSalt, passwordHash: existing.passwordHash };
      const user = {
        ...existing,
        ...normalized,
        ...credentials,
        tokenVersion: Number(existing?.tokenVersion || 0) + 1,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      };
      const result = await stores.courseLeaders.setJSON(
        key,
        user,
        create ? { onlyIfNew: true } : { onlyIfMatch: existingEntry.etag }
      );
      if (!result.modified) throw new ValidationError("Konto wurde gleichzeitig geändert. Bitte Liste neu laden.", 409);
      return reply({
        user: publicCourseLeader(user),
        message: create ? "Kursleiterkonto wurde angelegt." : "Kursleiterkonto wurde aktualisiert.",
      });
    }
    if (body.action === "reset-course-leader-password") {
      const key = userKey(body.username);
      const existingEntry = await stores.courseLeaders.getWithMetadata(key, {
        type: "json",
        consistency: "strong",
      });
      if (!existingEntry) throw new ValidationError("Kursleiterkonto nicht gefunden.", 404);
      const user = {
        ...existingEntry.data,
        ...createPasswordRecord(body.password),
        tokenVersion: Number(existingEntry.data.tokenVersion || 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      const result = await stores.courseLeaders.setJSON(key, user, { onlyIfMatch: existingEntry.etag });
      if (!result.modified) throw new ValidationError("Konto wurde gleichzeitig geändert. Bitte erneut versuchen.", 409);
      return reply({ message: "Passwort wurde zurückgesetzt; bestehende Sitzungen sind beendet." });
    }
    if (body.action === "delete-course-leader") {
      const key = userKey(body.username);
      const existing = await stores.courseLeaders.get(key, { type: "json", consistency: "strong" });
      if (!existing) throw new ValidationError("Kursleiterkonto nicht gefunden.", 404);
      await stores.courseLeaders.delete(key);
      return reply({ message: `Kursleiterkonto „${existing.displayName}“ wurde gelöscht.` });
    }
    if (body.action === "list-audit") {
      return reply({
        entries: await listAudit(stores.audit, {
          dataset: normalizeName(body.name),
          limit: Math.min(200, Number(body.limit || 100)),
        }),
      });
    }
    if (body.action === "delete-dataset") {
      const name = normalizeName(body.name);
      const existing = await stores.datasets.get(datasetKey(name), {
        type: "json",
        consistency: "strong",
      });
      if (!existing) throw new ValidationError("Datensatz nicht gefunden.", 404);
      const deletedImages = await deleteDatasetImages(stores.images, name);
      const materialCleanup = await deleteDatasetMaterials(stores, name);
      await stores.datasets.delete(datasetKey(name));
      return reply({ message: `Datensatz „${existing.name || name}“ wurde gelöscht.`, deletedImages, ...materialCleanup });
    }
    if (body.action === "reset-dataset-password") {
      const name = normalizeName(body.name);
      const existingEntry = await getDatasetEntry(stores.datasets, name);
      if (!existingEntry) throw new ValidationError("Datensatz nicht gefunden.", 404);
      const newPassword = String(body.newPassword || "");
      if (!newPassword.trim()) throw new ValidationError("Neues Passwort fehlt.");
      const salt = crypto.randomBytes(16).toString("hex");
      const next = {
        ...existingEntry.data,
        salt,
        passwordHash: passwordHash(newPassword, salt),
        updatedAt: new Date().toISOString(),
      };
      const result = await stores.datasets.setJSON(datasetKey(name), next, { onlyIfMatch: existingEntry.etag });
      if (!result.modified) throw new ValidationError("Datensatz wurde gleichzeitig geändert. Bitte erneut versuchen.", 409);
      return reply({ message: `Passwort für „${existingEntry.data.name || name}“ wurde zurückgesetzt.` });
    }
    if (body.action === "upload-image") {
      const entry = await getDatasetEntry(stores.datasets, body.name);
      if (!entry || passwordHash(body.password, entry.data.salt) !== entry.data.passwordHash) {
        throw new ValidationError("Datensatz-Passwort ist falsch.", 401);
      }
      if (!body.data || !body.fileName) throw new ValidationError("Bilddaten fehlen.");
      const bytes = Buffer.from(body.data, "base64");
      if (bytes.length > 3_800_000) throw new ValidationError("Das vorbereitete Einzelbild ist noch zu groß.", 413);
      const key = "image-" + crypto.randomUUID();
      await stores.images.set(key, bytes, {
        metadata: {
          contentType: body.type || "image/jpeg",
          fileName: String(body.fileName),
          dataset: datasetKey(body.name),
        },
      });
      return reply({ imageKey: key });
    }
    if (body.action === "upload-image-pair") {
      const entry = await getDatasetEntry(stores.datasets, body.name);
      if (!entry || passwordHash(body.password, entry.data.salt) !== entry.data.passwordHash) {
        throw new ValidationError("Datensatz-Passwort ist falsch.", 401);
      }
      if (!body.fileName) throw new ValidationError("Dateiname fehlt.");
      const teaching = validateImageVariant({
        data: body.teachingData,
        type: body.teachingType,
        width: body.teachingWidth,
        height: body.teachingHeight,
      }, "teaching");
      const thumbnail = validateImageVariant({
        data: body.thumbnailData,
        type: body.thumbnailType,
        width: body.thumbnailWidth,
        height: body.thumbnailHeight,
      }, "thumbnail");
      const imageKey = "image-" + crypto.randomUUID();
      const thumbnailKey = thumbnailKeyFor(imageKey);
      const dataset = datasetKey(body.name);
      const sourceHash = imageSha256(teaching.bytes);
      await stores.images.set(imageKey, teaching.bytes, {
        metadata: {
          contentType: teaching.contentType,
          fileName: String(body.fileName),
          dataset,
          variant: "teaching",
          bytes: teaching.bytes.length,
          width: teaching.width,
          height: teaching.height,
          importedAt: new Date().toISOString(),
        },
      });
      try {
        await stores.images.set(thumbnailKey, thumbnail.bytes, {
          metadata: {
            contentType: thumbnail.contentType,
            fileName: String(body.fileName),
            dataset,
            variant: "thumbnail",
            sourceImageKey: imageKey,
            sourceSha256: sourceHash,
            bytes: thumbnail.bytes.length,
            width: thumbnail.width,
            height: thumbnail.height,
            generatedAt: new Date().toISOString(),
          },
        });
      } catch (error) {
        await stores.images.delete(imageKey).catch(() => {});
        throw error;
      }
      return reply({
        imageKey,
        thumbnailKey,
        teachingBytes: teaching.bytes.length,
        thumbnailBytes: thumbnail.bytes.length,
        teachingWidth: teaching.width,
        teachingHeight: teaching.height,
        thumbnailWidth: thumbnail.width,
        thumbnailHeight: thumbnail.height,
      });
    }
    if (body.action === "save") {
      if (!body.name || !body.password || !body.payload) {
        throw new ValidationError("Name, Passwort und Datensatz sind erforderlich.");
      }
      const key = datasetKey(body.name);
      const existingEntry = await stores.datasets.getWithMetadata(key, {
        type: "json",
        consistency: "strong",
      });
      if (body.create === true && existingEntry) throw new ValidationError("Datensatzname bereits vergeben.", 409);
      if (body.create !== true && !existingEntry) throw new ValidationError("Datensatz noch nicht vorhanden.", 404);
      if (existingEntry && passwordHash(body.password, existingEntry.data.salt) !== existingEntry.data.passwordHash) {
        throw new ValidationError("Datensatz-Passwort ist falsch.", 401);
      }
      if (existingEntry && body.expectedVersionTag && body.expectedVersionTag !== existingEntry.etag) {
        throw new ValidationError(
          "Der Datensatz wurde auf dem Server zwischenzeitlich geändert. Lokale Änderungen wurden nicht überschrieben.",
          409,
          { conflict: true, currentVersionTag: existingEntry.etag }
        );
      }
      const salt = existingEntry?.data.salt || crypto.randomBytes(16).toString("hex");
      const value = {
        name: normalizeName(body.name),
        ...(existingEntry?.data?.transferId ? { transferId: existingEntry.data.transferId } : {}),
        salt,
        passwordHash: passwordHash(body.password, salt),
        payload: body.payload,
        updatedAt: new Date().toISOString(),
      };
      const result = await stores.datasets.setJSON(
        key,
        value,
        existingEntry ? { onlyIfMatch: existingEntry.etag } : { onlyIfNew: true }
      );
      if (!result.modified) throw new ValidationError("Datensatz wurde gleichzeitig geändert. Bitte neu laden.", 409);
      return reply({
        message: existingEntry ? "Datensatz wurde erfolgreich aktualisiert." : "Datensatz wurde erfolgreich neu angelegt.",
        versionTag: result.etag,
      });
    }
    throw new ValidationError("Unbekannte Aktion.");
  } catch (error) {
    return errorReply(error);
  }
};

export const config = { path: "/api/farbatlas" };
