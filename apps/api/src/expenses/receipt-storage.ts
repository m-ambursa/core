import type { Readable } from 'node:stream';
import { openFile, saveFile, UPLOAD_MAX_BYTES, UPLOAD_MAX_LABEL } from '../common/storage';

export const RECEIPT_TYPES = new Map([
  ['application/pdf', '.pdf'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);
export const RECEIPT_MAX_BYTES = UPLOAD_MAX_BYTES;
export const RECEIPT_MAX_LABEL = UPLOAD_MAX_LABEL;

/** Receipts live in the private store under receipts/ (Vercel Blob) or UPLOAD_DIR/receipts (disk). */
export function saveReceipt(file: { buffer: Buffer; mimetype: string }): Promise<string> {
  return saveFile('receipts', file, RECEIPT_TYPES, 'a PDF, JPG, PNG or WebP file');
}

export function openReceipt(stored: string): Promise<{ stream: Readable; contentType: string }> {
  return openFile('receipts', stored, RECEIPT_TYPES);
}
