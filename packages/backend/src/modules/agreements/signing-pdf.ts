import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts, rgb, type PDFPage } from 'pdf-lib';
import { z } from 'zod';
import { AppError } from '@middleware/error-handler';

const point = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
export const strokesInput = z.array(z.array(point).min(2).max(250)).min(1).max(40)
  .refine(strokes => strokes.some(stroke => stroke.some(([x, y]) =>
    Math.hypot(x - stroke[0]![0], y - stroke[0]![1]) > 0.015)), 'Draw a signature before continuing');
export type Strokes = z.infer<typeof strokesInput>;
export type Mark = { strokes: Strokes | null; signaturePng: Buffer | null; stampPng: Buffer | null; signedAt: Date };
const blue = rgb(0.09, 0.19, 0.33);
const nairobi = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi', dateStyle: 'medium', timeStyle: 'medium',
});
export const documentHash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export async function readPng(data: string) {
  const bytes = Buffer.from(data, 'base64');
  const invalid = () => new AppError('INVALID_SIGNING_ASSET', 'Choose a PNG no larger than 200 KB and 1200 by 1200 pixels', 400);
  if (bytes.length > 200000 || bytes.length < 24 || bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a'
    || bytes.toString('ascii', 12, 16) !== 'IHDR') throw invalid();
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 1200 || height > 1200) throw invalid();
  try { await (await PDFDocument.create()).embedPng(bytes); } catch { throw invalid(); }
  return bytes;
}

export async function prepareSigningPdf(source: Buffer, kind: 'TENANT' | 'LANDLORD') {
  let pdf: PDFDocument;
  try { pdf = await PDFDocument.load(source, { updateMetadata: false }); }
  catch { throw new AppError('INVALID_SIGNING_DOCUMENT', 'Choose a readable PDF version', 400); }
  const page = pdf.addPage([595, 842]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawText('Hosted UAT signing page', { x: 48, y: 775, size: 22, font: bold, color: blue });
  page.drawText('Synthetic test agreement', { x: 48, y: 738, size: 13, font, color: blue });
  const counterparty = kind === 'TENANT' ? 'Tenant' : 'Corporate landlord representative';
  for (const [label, y] of [[counterparty, 560], ['Property Insiders MD', 330]] as const) {
    page.drawText(label, { x: 48, y: y + 104, size: 14, font: bold, color: blue });
    page.drawRectangle({ x: 48, y, width: 330, height: 88, borderWidth: 1, borderColor: blue });
  }
  page.drawText('Company stamp', { x: 413, y: 430, size: 12, font, color: blue });
  page.drawRectangle({ x: 410, y: 330, width: 135, height: 88, borderWidth: 1, borderColor: blue });
  return Buffer.from(await pdf.save());
}

async function addImage(pdf: PDFDocument, page: PDFPage, bytes: Buffer, x: number, y: number, width: number) {
  const image = await pdf.embedPng(bytes);
  const size = image.scale(Math.min(width / image.width, 72 / image.height));
  page.drawImage(image, { ...size, x: x + (width - size.width) / 2, y: y + (72 - size.height) / 2 });
}

export async function completeSigningPdf(source: Buffer, hash: string, counterparty: Mark, agency: Mark) {
  const pdf = await PDFDocument.load(source, { updateMetadata: false });
  const page = pdf.getPage(pdf.getPageCount() - 1);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const [mark, y] of [[counterparty, 560], [agency, 330]] as const) {
    if (mark.signaturePng) await addImage(pdf, page, mark.signaturePng, 56, y + 8, 314);
    for (const stroke of mark.strokes ?? []) {
      for (let i = 1; i < stroke.length; i++) {
        const [x1, y1] = stroke[i - 1]!, [x2, y2] = stroke[i]!;
        page.drawLine({ start: { x: 56 + x1 * 314, y: y + 80 - y1 * 72 },
          end: { x: 56 + x2 * 314, y: y + 80 - y2 * 72 }, thickness: 1.5, color: blue });
      }
    }
    page.drawText('Signed ' + nairobi.format(mark.signedAt) + ' (Nairobi)', { x: 48, y: y - 24, size: 11, font });
  }
  if (agency.stampPng) await addImage(pdf, page, agency.stampPng, 418, 338, 119);
  page.drawText('Reviewed PDF SHA-256', { x: 48, y: 126, size: 10, font });
  page.drawText(hash, { x: 48, y: 108, size: 10, font });
  return Buffer.from(await pdf.save());
}
