import { sha256HexBytes } from '@/lib/crypto';
import { currentMonthKeyIST, shiftMonthKey } from '@/lib/dates';
import { registerLockCleanup } from '@/lib/db';
import type { Slip } from '@/lib/types';

export const MAX_SLIP_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const MONTH_NAMES: readonly (readonly string[])[] = [
  ['january', 'jan'],
  ['february', 'feb'],
  ['march', 'mar'],
  ['april', 'apr'],
  ['may'],
  ['june', 'jun'],
  ['july', 'jul'],
  ['august', 'aug'],
  ['september', 'sept', 'sep'],
  ['october', 'oct'],
  ['november', 'nov'],
  ['december', 'dec'],
];

export type PdfValidationResult =
  | { ok: true; sha256: string; size: number }
  | { ok: false; error: string };

export function hasPdfMagic(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 5) return false;
  const head = new Uint8Array(buffer, 0, 5);
  // %PDF- -> 0x25, 0x50, 0x44, 0x46, 0x2D
  return (
    head[0] === 0x25 &&
    head[1] === 0x50 &&
    head[2] === 0x44 &&
    head[3] === 0x46 &&
    head[4] === 0x2d
  );
}

/**
 * Validates that the file is a genuine PDF (MIME or `.pdf` ext AND `%PDF-` magic header,
 * <= 10 MB) and returns its SHA-256 hex digest without modifying the bytes.
 */
export async function validatePdfFile(
  fileName: string,
  mimeType: string,
  buffer: ArrayBuffer
): Promise<PdfValidationResult> {
  const isPdfMimeOrExt =
    mimeType.toLowerCase() === 'application/pdf' ||
    fileName.trim().toLowerCase().endsWith('.pdf');

  if (!isPdfMimeOrExt) {
    return { ok: false, error: 'Only PDF files are supported.' };
  }

  if (buffer.byteLength === 0) {
    return { ok: false, error: 'This PDF file is empty.' };
  }

  if (buffer.byteLength > MAX_SLIP_SIZE_BYTES) {
    return { ok: false, error: 'File is larger than the 10 MB limit.' };
  }

  if (!hasPdfMagic(buffer)) {
    return { ok: false, error: 'File is not a valid PDF document.' };
  }

  const sha256 = await sha256HexBytes(buffer);
  return { ok: true, sha256, size: buffer.byteLength };
}

/**
 * Detects YYYY-MM from a slip filename using the RazorpayX Addendum priority:
 * 1. First match of `(\d{2})[-_.](\d{2})[-_.](\d{2,4})` read as dd-mm-yy(yy)
 *    (month 01-12, year 2000-2100).
 * 2. Explicit YYYY-MM or month name + optional year in the filename.
 * 3. Fallback: previous calendar month in IST.
 */
export function detectSlipMonth(fileName: string, now: Date = new Date()): string {
  const fnMatch = fileName.match(/(\d{2})[-_.](\d{2})[-_.](\d{2,4})/);
  if (fnMatch) {
    const mm = Number.parseInt(fnMatch[2] ?? '', 10);
    let yyyy = Number.parseInt(fnMatch[3] ?? '', 10);
    if ((fnMatch[3] ?? '').length === 2) {
      yyyy = 2000 + yyyy;
    }
    if (mm >= 1 && mm <= 12 && yyyy >= 2000 && yyyy <= 2100) {
      return `${yyyy}-${String(mm).padStart(2, '0')}`;
    }
  }

  const ymMatch = fileName.match(/\b(20\d{2})[-_.](0[1-9]|1[0-2])\b/);
  if (ymMatch) {
    return `${ymMatch[1]}-${ymMatch[2]}`;
  }

  const currentYm = currentMonthKeyIST(now);
  const currentYear = Number.parseInt(currentYm.slice(0, 4), 10);
  const currentMonth = Number.parseInt(currentYm.slice(5, 7), 10);

  for (let i = 0; i < MONTH_NAMES.length; i++) {
    const names = MONTH_NAMES[i]!;
    const re = new RegExp(`\\b(?:${names.join('|')})\\b(?:[\\s\\-_,.]+(\\d{4}))?`, 'i');
    const m = fileName.match(re);
    if (m) {
      const month = i + 1;
      let year = m[1] ? Number.parseInt(m[1], 10) : currentYear;
      if (!m[1] && month > currentMonth) {
        year = currentYear - 1;
      }
      if (year >= 2000 && year <= 2100) {
        return `${year}-${String(month).padStart(2, '0')}`;
      }
    }
  }

  return shiftMonthKey(currentYm, -1);
}

export function findDuplicateSlip(
  slips: readonly Slip[],
  sha256: string
): Slip | undefined {
  const target = sha256.toLowerCase();
  return slips.find((s) => !s.deleted && s.sha256.toLowerCase() === target);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return buffer;
}

/* ============================================================================
 * Active Blob URL Registry (every open/download PDF Blob URL is revoked on lock)
 * ========================================================================== */

const activeSlipBlobUrls = new Set<string>();

export function createTrackedSlipBlobUrl(buffer: ArrayBuffer): string {
  const blob = new Blob([buffer], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  activeSlipBlobUrls.add(url);
  return url;
}

export function revokeTrackedSlipBlobUrl(url: string): void {
  activeSlipBlobUrls.delete(url);
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore
  }
}

export function revokeAllSlipBlobUrls(): void {
  for (const url of activeSlipBlobUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  }
  activeSlipBlobUrls.clear();
}

registerLockCleanup(revokeAllSlipBlobUrls);
