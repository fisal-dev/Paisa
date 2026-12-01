import type { jsPDF } from 'jspdf';
import notoRegularUrl from './NotoSans-Regular.ttf?url';
import notoBoldUrl from './NotoSans-Bold.ttf?url';

let cachedFonts: { regular: string; bold: string } | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

async function fetchFontBase64(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load PDF font (${response.status})`);
  }
  const buffer = await response.arrayBuffer();
  return arrayBufferToBase64(buffer);
}

export async function registerPdfFonts(doc: jsPDF): Promise<void> {
  if (!cachedFonts) {
    const [regular, bold] = await Promise.all([
      fetchFontBase64(notoRegularUrl),
      fetchFontBase64(notoBoldUrl),
    ]);
    cachedFonts = { regular, bold };
  }

  doc.addFileToVFS('NotoSans-Regular.ttf', cachedFonts.regular);
  doc.addFont('NotoSans-Regular.ttf', 'NotoSans', 'normal');
  doc.addFileToVFS('NotoSans-Bold.ttf', cachedFonts.bold);
  doc.addFont('NotoSans-Bold.ttf', 'NotoSans', 'bold');
  doc.setFont('NotoSans', 'normal');
}
