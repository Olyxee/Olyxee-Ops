import { zip } from "fflate";

// The host rejects request bodies over 4.5 MB, so keep a margin for the form around the file.
const MAX_ZIP_BYTES = 4 * 1024 * 1024;

/** Compresses one or more files into a single .zip File ready for upload. */
export async function zipFiles(files: File[]): Promise<File> {
  if (!files.length) throw new Error("Choose at least one file.");
  const entries: Record<string, Uint8Array> = {};
  for (const file of files) {
    let name = file.name || "file";
    for (let n = 2; name in entries; n++) name = file.name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
    entries[name] = new Uint8Array(await file.arrayBuffer());
  }
  const bytes = await new Promise<Uint8Array>((resolve, reject) =>
    zip(entries, { level: 9 }, (error, data) => (error ? reject(error) : resolve(data))));
  if (bytes.byteLength > MAX_ZIP_BYTES) throw new Error("These files are too large even after zipping. Uploads can be up to 4 MB: attach fewer files, compress them, or share a link instead.");
  const base = files.length === 1 ? files[0].name.replace(/\.[^.]*$/, "") || "file" : `documents-${new Date().toISOString().slice(0, 10)}`;
  return new File([bytes as BlobPart], `${base}.zip`, { type: "application/zip" });
}
