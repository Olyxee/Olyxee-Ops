import crypto from "node:crypto";
import multer from "multer";

// Uploaded files live in the Ops database: one app_assets row (who, what, how big) and one app_asset_data row
// (the bytes). The object storage used before only exists on Replit, so on any other host every upload failed.

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Vercel rejects request bodies over 4.5 MB before our code runs
export const ASSET_KINDS = ["profile", "project_logo", "document", "image"];
const ALLOWED_TYPES = ["application/pdf", "text/plain", "application/zip", "application/x-zip-compressed"];

export const isAllowedUpload = (mimetype) => String(mimetype || "").startsWith("image/") || ALLOWED_TYPES.includes(mimetype);

/** multer middleware that answers in JSON, never the default HTML error page. */
export function createReceiveUpload({ maxBytes = MAX_UPLOAD_BYTES } = {}) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes },
    fileFilter: (_request, file, callback) => {
      const allowed = isAllowedUpload(file.mimetype);
      callback(allowed ? null : new Error("Unsupported file type."), allowed);
    },
  });
  return (request, response, next) => {
    upload.single("file")(request, response, (error) => {
      if (!error) return next();
      if (error.code === "LIMIT_FILE_SIZE") return response.status(413).json({ error: `That file is too large. Uploads can be up to ${Math.round(maxBytes / 1024 / 1024)} MB, so zip it, compress it or split it.` });
      return response.status(400).json({ error: error.message || "The file could not be uploaded." });
    });
  };
}

/** Checks what was received; returns an error message, or null when the upload can be stored. */
export function checkUpload(file, kind) {
  if (!file) return "A file is required.";
  if (!ASSET_KINDS.includes(kind)) return "Invalid asset kind.";
  if (/zip/.test(file.mimetype) && file.buffer.subarray(0, 2).toString("latin1") !== "PK") return "That file is not a valid zip archive.";
  if (!file.size) return "That file is empty.";
  return null;
}

const ready = new WeakMap();
export async function ensureAssetData(db) {
  if (!ready.has(db)) {
    ready.set(db, db.query(`
      CREATE TABLE IF NOT EXISTS public.app_asset_data (
        asset_id uuid PRIMARY KEY REFERENCES public.app_assets(id) ON DELETE CASCADE,
        data bytea NOT NULL
      )`).catch((error) => { ready.delete(db); throw error; }));
  }
  return ready.get(db);
}

/** Saves one file; the asset row and its bytes are written together or not at all. Returns the new asset id. */
export async function storeAsset(db, { ownerUserId, externalPersonId = null, kind, filename, mimetype, buffer, size = buffer.length }) {
  await ensureAssetData(db);
  return db.transaction(async (tx) => {
    const inserted = await tx.query(`
      INSERT INTO public.app_assets (owner_user_id, external_person_id, asset_kind, storage_path, original_filename, mime_type, byte_size)
      VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [ownerUserId, externalPersonId, kind, `db:${crypto.randomUUID()}`, filename, mimetype, size]);
    const id = inserted.rows[0].id;
    await tx.query("INSERT INTO public.app_asset_data (asset_id, data) VALUES ($1, $2)", [id, buffer]);
    return id;
  });
}

/** The stored bytes of an asset, or null when it is not in the database (older assets lived in object storage). */
export async function readStoredAsset(db, id) {
  await ensureAssetData(db);
  const result = await db.query("SELECT data FROM public.app_asset_data WHERE asset_id = $1", [id]);
  const data = result.rows[0]?.data;
  return data ? Buffer.from(data) : null;
}
