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
export const UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
export const UPLOAD_MAX_LABEL = `${UPLOAD_MAX_BYTES / 1024 / 1024} MB`;

const BLOB_PREFIX = 'blob:';
const useBlob = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const diskRoot = (folder: string) => resolve(config.uploadDir, folder);

/**
 * Stores a file in the private Vercel Blob store when one is connected, otherwise on local disk
 * under UPLOAD_DIR/<folder>, outside the web root. Files are only ever served through the API.
 */
export async function saveFile(
  folder: string,
  file: { buffer: Buffer; mimetype: string },
  types: Map<string, string>,
  what: string,
): Promise<string> {
  const ext = types.get(file.mimetype);
  if (!ext) throw new BadRequestException(`Upload ${what} up to ${UPLOAD_MAX_LABEL}.`);
  const name = `${Date.now()}-${randomBytes(8).toString('hex')}${ext}`;
  if (useBlob()) {
    const r = await put(`${folder}/${name}`, file.buffer, {
      access: 'private',
      contentType: file.mimetype,
      addRandomSuffix: false,
    });
    return BLOB_PREFIX + r.pathname;
  }
  const root = diskRoot(folder);
  mkdirSync(root, { recursive: true });
  const full = resolve(root, name);
  await writeFile(full, file.buffer, { flag: 'wx' });
  return full;
}

export async function openFile(
  folder: string,
  stored: string,
  types: Map<string, string>,
): Promise<{ stream: Readable; contentType: string }> {
  if (stored.startsWith(BLOB_PREFIX)) {
    const path = stored.slice(BLOB_PREFIX.length);
    if (!path.startsWith(`${folder}/`)) throw new NotFoundException('The file could not be found.');
    const r = await get(path, { access: 'private' });
    if (!r || r.statusCode !== 200) throw new NotFoundException('The file could not be found.');
    return {
      stream: Readable.fromWeb(r.stream as unknown as WebReadableStream),
      contentType: r.blob.contentType,
    };
  }
  const root = diskRoot(folder);
  const full = resolve(stored);
  if (!full.startsWith(root + sep) || !existsSync(full))
    throw new NotFoundException('The file could not be found.');
  const ext = full.slice(full.lastIndexOf('.'));
  const contentType = [...types.entries()].find(([, e]) => e === ext)?.[0] ?? 'application/octet-stream';
  return { stream: createReadStream(full), contentType };
}
