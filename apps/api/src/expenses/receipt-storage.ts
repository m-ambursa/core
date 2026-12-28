import type { Readable } from 'node:stream';
import { openFile, saveFile, UPLOAD_MAX_BYTES, UPLOAD_MAX_LABEL } from '../common/storage';

// Allowed file types.
export const RECEIPT_TYPES = new Map([
  ['application/pdf', '.pdf'],
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
]);
// Size limit.
export const RECEIPT_MAX_BYTES = UPLOAD_MAX_BYTES;
// Size limit as text.
export const RECEIPT_MAX_LABEL = UPLOAD_MAX_LABEL;

/** Receipts live in the private store under receipts/ (Vercel Blob) or UPLOAD_DIR/receipts (disk). */
// saveReceipt: store a receipt privately.
export function saveReceipt(file: { buffer: Buffer; mimetype: string }): Promise<string> {
  return saveFile('receipts', file, RECEIPT_TYPES, 'a PDF, JPG, PNG or WebP file');
}

// openReceipt: read it back.
export function openReceipt(stored: string): Promise<{ stream: Readable; contentType: string }> {
  return openFile('receipts', stored, RECEIPT_TYPES);
}
