import { BadRequestException, NotFoundException } from '@nestjs/common';
import { get, put } from '@vercel/blob';
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { config } from '../config';

export const RECEIPT_TYPES = new Map([
  ['application/pdf', '.pdf'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);

/** Vercel functions accept request bodies up to 4.5 MB, so receipts are capped at 4 MB everywhere. */
export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
export const RECEIPT_MAX_LABEL = `${RECEIPT_MAX_BYTES / 1024 / 1024} MB`;

const BLOB_PREFIX = 'blob:';
const useBlob = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const diskRoot = () => resolve(config.uploadDir, 'receipts');

/**
 * Stores receipts in a private Vercel Blob store when one is connected (BLOB_READ_WRITE_TOKEN),
 * otherwise on local disk under UPLOAD_DIR, outside the web root.
 */
export async function saveReceipt(file: { buffer: Buffer; mimetype: string }): Promise<string> {
  const ext = RECEIPT_TYPES.get(file.mimetype);
  if (!ext) throw new BadRequestException(`Upload a PDF, JPG, PNG or WebP file up to ${RECEIPT_MAX_LABEL}.`);
  const name = `${Date.now()}-${randomBytes(8).toString('hex')}${ext}`;
  if (useBlob()) {
    const r = await put(`receipts/${name}`, file.buffer, {
      access: 'private',
      contentType: file.mimetype,
      addRandomSuffix: false,
    });
    return BLOB_PREFIX + r.pathname;
  }
  const root = diskRoot();
  mkdirSync(root, { recursive: true });
  const full = resolve(root, name);
  await writeFile(full, file.buffer, { flag: 'wx' });
  return full;
}

export async function openReceipt(stored: string): Promise<{ stream: Readable; contentType: string }> {
  if (stored.startsWith(BLOB_PREFIX)) {
    const r = await get(stored.slice(BLOB_PREFIX.length), { access: 'private' });
    if (!r || r.statusCode !== 200) throw new NotFoundException('The receipt file could not be found.');
    return {
      stream: Readable.fromWeb(r.stream as unknown as WebReadableStream),
      contentType: r.blob.contentType,
    };
  }
  const root = diskRoot();
  const full = resolve(stored);
  if (!full.startsWith(root + sep) || !existsSync(full))
    throw new NotFoundException('The receipt file could not be found.');
  const ext = full.slice(full.lastIndexOf('.'));
  const contentType =
    [...RECEIPT_TYPES.entries()].find(([, e]) => e === ext)?.[0] ?? 'application/octet-stream';
  return { stream: createReadStream(full), contentType };
}
