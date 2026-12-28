import { BadRequestException, NotFoundException } from '@nestjs/common';
import { get, put } from '@vercel/blob';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { config } from '../config';

/** Vercel functions accept request bodies up to 4.5 MB, so uploads are capped at 4 MB everywhere. */
// Largest file anyone may upload, in bytes.
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
// The same limit as text, for error messages.
export const UPLOAD_MAX_LABEL = `${UPLOAD_MAX_BYTES / 1024 / 1024} MB`;

// Marks a stored path as living in Vercel Blob.
const BLOB_PREFIX = 'blob:';
// Use Blob only when its credentials are present.
const useBlob = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
// Folder on disk for one kind of upload.
const diskRoot = (folder: string) => resolve(config.uploadDir, folder);

/**
 * Stores a file in the private Vercel Blob store when one is connected, otherwise on local disk
 * under UPLOAD_DIR/<folder>, outside the web root. Files are only ever served through the API.
 */
// saveFile: store an upload and return where it went.
export async function saveFile(
  folder: string,
  file: { buffer: Buffer; mimetype: string },
  types: Map<string, string>,
  what: string,
): Promise<string> {
  // Find the file extension allowed for this type.
  const ext = types.get(file.mimetype);
  // Unlisted types are refused.
  if (!ext) throw new BadRequestException(`Upload ${what} up to ${UPLOAD_MAX_LABEL}.`);
  // Build a random, unique name; the user's file name is never used.
  const name = `${Date.now()}-${randomBytes(8).toString('hex')}${ext}`;
  // With Blob connected...
  if (useBlob()) {
    // ...upload it there privately.
    const r = await put(`${folder}/${name}`, file.buffer, {
      access: 'private',
      contentType: file.mimetype,
      addRandomSuffix: false,
    });
    // Return the marked Blob path.
    return BLOB_PREFIX + r.pathname;
  }
  // Otherwise use the local upload folder.
  const root = diskRoot(folder);
  // Create the folder if needed.
  mkdirSync(root, { recursive: true });
  // Full path of the new file.
  const full = resolve(root, name);
  // Write it, failing rather than overwriting an existing file.
  await writeFile(full, file.buffer, { flag: 'wx' });
  return full;
  // Return the disk path.
}

// openFile: read a stored upload back.
export async function openFile(
  folder: string,
  stored: string,
  types: Map<string, string>,
): Promise<{ stream: Readable; contentType: string }> {
  // Was it stored in Blob?
  if (stored.startsWith(BLOB_PREFIX)) {
    // Remove the marker.
    const path = stored.slice(BLOB_PREFIX.length);
    // It must be inside the expected folder.
    if (!path.startsWith(`${folder}/`)) throw new NotFoundException('The file could not be found.');
    // Fetch the private file.
    const r = await get(path, { access: 'private' });
    // Missing files give "not found".
    if (!r || r.statusCode !== 200) throw new NotFoundException('The file could not be found.');
    // Return its contents and type.
    return {
      stream: Readable.fromWeb(r.stream as unknown as WebReadableStream),
      contentType: r.blob.contentType,
    };
  }
  // Otherwise it is on disk.
  const root = diskRoot(folder);
  // Make the path absolute.
  const full = resolve(stored);
  // It must be inside the upload folder and exist.
  if (!full.startsWith(root + sep) || !existsSync(full))
    throw new NotFoundException('The file could not be found.');
  // Read the extension.
  const ext = full.slice(full.lastIndexOf('.'));
  // Look up the content type for that extension.
  const contentType = [...types.entries()].find(([, e]) => e === ext)?.[0] ?? 'application/octet-stream';
  // Return a stream of the file.
  return { stream: createReadStream(full), contentType };
}
