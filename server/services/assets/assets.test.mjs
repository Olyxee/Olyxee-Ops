import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import express from "express";
import { PGlite } from "@electric-sql/pglite";
import { fromPglite } from "../org/store.mjs";
import { canOpenObjectiveAsset } from "../../../shared/objective-progress.mjs";
import { checkUpload, createReceiveUpload, readStoredAsset, storeAsset } from "./assets.mjs";

async function makeAssetDb() {
  const pglite = new PGlite();
  await pglite.exec(`
    CREATE TABLE public.app_assets (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL, external_person_id text,
      asset_kind text NOT NULL CHECK (asset_kind IN ('profile','project_logo','document','image')),
      storage_path text NOT NULL UNIQUE, original_filename text NOT NULL, mime_type text NOT NULL,
      byte_size integer NOT NULL CHECK (byte_size > 0), created_at timestamptz NOT NULL DEFAULT now());
  `);
  return fromPglite(pglite);
}

const OWNER = crypto.randomUUID();

test("a stored document comes back byte for byte, with its details", async () => {
  const db = await makeAssetDb();
  const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0xff, 0xfe, 0x80, 0x7f, 0x00]);
  const id = await storeAsset(db, { ownerUserId: OWNER, externalPersonId: "account-17", kind: "document", filename: "brief.zip", mimetype: "application/zip", buffer: bytes });
  assert.match(id, /^[0-9a-f-]{36}$/);
  const row = (await db.query("SELECT * FROM public.app_assets WHERE id = $1", [id])).rows[0];
  assert.equal(row.original_filename, "brief.zip");
  assert.equal(row.mime_type, "application/zip");
  assert.equal(row.byte_size, bytes.length);
  assert.equal(row.external_person_id, "account-17");
  assert.deepEqual(await readStoredAsset(db, id), bytes);
});

test("every upload gets its own asset, and unknown assets are simply not in the database", async () => {
  const db = await makeAssetDb();
  const a = await storeAsset(db, { ownerUserId: OWNER, kind: "document", filename: "a.zip", mimetype: "application/zip", buffer: Buffer.from("PKa") });
  const b = await storeAsset(db, { ownerUserId: OWNER, kind: "document", filename: "a.zip", mimetype: "application/zip", buffer: Buffer.from("PKb") });
  assert.notEqual(a, b);
  assert.equal((await readStoredAsset(db, a)).toString(), "PKa");
  assert.equal((await readStoredAsset(db, b)).toString(), "PKb");
  assert.equal(await readStoredAsset(db, crypto.randomUUID()), null);
});

test("if the bytes cannot be saved, the asset row is not left behind", async () => {
  const db = await makeAssetDb();
  await assert.rejects(storeAsset(db, { ownerUserId: OWNER, kind: "document", filename: "x.zip", mimetype: "application/zip", buffer: null, size: 5 }));
  assert.equal((await db.query("SELECT count(*)::int AS n FROM public.app_assets")).rows[0].n, 0);
});

test("uploads are checked before anything is stored", () => {
  const zip = (bytes) => ({ mimetype: "application/zip", buffer: Buffer.from(bytes, "latin1"), size: bytes.length });
  assert.equal(checkUpload(zip("PK\u0003\u0004data"), "document"), null);
  assert.equal(checkUpload(undefined, "document"), "A file is required.");
  assert.equal(checkUpload(zip("PKdata"), "nonsense"), "Invalid asset kind.");
  assert.equal(checkUpload(zip("not a zip"), "document"), "That file is not a valid zip archive.");
  assert.equal(checkUpload({ mimetype: "application/pdf", buffer: Buffer.alloc(0), size: 0 }, "document"), "That file is empty.");
});

// ---- the HTTP side: every answer is JSON, including the failures that used to come back as an HTML error page ----
async function withServer(maxBytes, run) {
  const app = express();
  app.post("/upload", createReceiveUpload({ maxBytes }), (request, response) => response.status(201).json({ name: request.file.originalname, size: request.file.size, kind: request.body.kind }));
  const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  try { return await run(`http://127.0.0.1:${server.address().port}/upload`); } finally { await new Promise((resolve) => server.close(resolve)); }
}
const form = (bytes, type, name = "doc") => {
  const body = new FormData();
  body.append("kind", "document");
  body.append("file", new Blob([bytes], { type }), name);
  return body;
};

test("a normal document upload is accepted", async () => {
  await withServer(1024, async (url) => {
    const response = await fetch(url, { method: "POST", body: form(Buffer.from("PK hello"), "application/zip", "brief.zip") });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { name: "brief.zip", size: 8, kind: "document" });
  });
});

test("a file over the limit is refused with a JSON message, not an HTML page", async () => {
  await withServer(1024, async (url) => {
    const response = await fetch(url, { method: "POST", body: form(Buffer.alloc(5000, 1), "application/zip") });
    assert.equal(response.status, 413);
    assert.match(response.headers.get("content-type"), /application\/json/);
    assert.match((await response.json()).error, /too large/i);
  });
});

test("a file type that is not allowed is refused with a JSON message", async () => {
  await withServer(1024, async (url) => {
    const response = await fetch(url, { method: "POST", body: form(Buffer.from("MZ"), "application/x-msdownload", "setup.exe") });
    assert.equal(response.status, 400);
    assert.match(response.headers.get("content-type"), /application\/json/);
    assert.equal((await response.json()).error, "Unsupported file type.");
  });
});

// ---- documents attached to an objective ----
test("documents attached to an objective open for its owner and the people it was handed to, and nobody else", () => {
  const objectives = [
    { id: "WO-01", managerId: "account-17", assigneeIds: ["intern-31", "intern-33"], resources: [{ id: "r1", url: "/api/assets/aaa" }, { id: "r2", url: "/api/assets/bbb" }] },
    { id: "WO-02", managerId: "account-2", resources: [{ id: "r3", url: "/api/assets/ccc" }] },
  ];
  assert.equal(canOpenObjectiveAsset(objectives, "account-17", "/api/assets/aaa"), true, "the owner");
  assert.equal(canOpenObjectiveAsset(objectives, "intern-31", "/api/assets/bbb"), true, "someone it was handed to");
  assert.equal(canOpenObjectiveAsset(objectives, "intern-33", "/api/assets/aaa"), true);
  assert.equal(canOpenObjectiveAsset(objectives, "intern-31", "/api/assets/ccc"), false, "another objective's file");
  assert.equal(canOpenObjectiveAsset(objectives, "intern-99", "/api/assets/aaa"), false, "someone it was not handed to");
  assert.equal(canOpenObjectiveAsset(objectives, "intern-31", "/api/assets/zzz"), false, "a file that is not attached");
  assert.equal(canOpenObjectiveAsset(undefined, "intern-31", "/api/assets/aaa"), false);
});

test("every objective keeps its own documents", () => {
  const objectives = [
    { id: "WO-01", managerId: "account-17", resources: [{ url: "/api/assets/one" }] },
    { id: "WO-02", managerId: "account-17", resources: [{ url: "/api/assets/two" }], assigneeIds: ["intern-5"] },
  ];
  assert.equal(canOpenObjectiveAsset([objectives[0]], "intern-5", "/api/assets/one"), false);
  assert.equal(canOpenObjectiveAsset([objectives[1]], "intern-5", "/api/assets/two"), true);
});
