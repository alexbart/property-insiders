import { formatEat } from '@lib/printable-document';
import PDFDocument from 'pdfkit';
import type { ReceiptSnapshot } from './receipts';

export function renderReceiptPdf(
  snapshot: ReceiptSnapshot,
  voidEvent: { at: string; reference: string } | null,
) {
  const isUat =
    process.env['VITE_HOSTED_UAT'] === 'true' ||
    (['development', 'test'].includes(process.env['NODE_ENV'] ?? '') &&
      process.env['UAT_MODE'] === 'true' &&
      !process.env['VERCEL']);

  return new Promise<Buffer>((resolve, reject) => {
    const document = new PDFDocument({
      size: 'A4',
      margin: 48,
      compress: false,
      bufferPages: isUat,
      info: {
        Title: 'Payment receipt ' + snapshot.number,
        Author: snapshot.legalIssuer,
        CreationDate: new Date(snapshot.issuedAt),
      },
    });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('error', reject);
    document.on('end', () => resolve(Buffer.concat(chunks)));

    const ink = '#15283A';
    const subtle = '#485C6C';
    const width = document.page.width - 96;
    document
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor(ink)
      .text(snapshot.legalIssuer);
    document.moveDown(0.5).fontSize(28).text('Payment receipt');
    document
      .font('Helvetica')
      .fontSize(12)
      .fillColor(subtle)
      .text(snapshot.number);
    document.moveDown(0.8);
    if (voidEvent) {
      document
        .font('Helvetica-Bold')
        .fontSize(15)
        .fillColor('#A52020')
        .text('VOID - No longer valid');
      document
        .font('Helvetica')
        .fontSize(10)
        .text(formatEat(voidEvent.at) + '  |  ' + voidEvent.reference);
      document.moveDown(0.75);
    }
    const boxTop = document.y;
    document.roundedRect(48, boxTop, width, 69, 8).fill('#E8F0F4');
    document
      .font('Helvetica-Bold')
      .fontSize(11)
      .fillColor(ink)
      .text('AMOUNT RECEIVED', 64, boxTop + 12, { width: width - 32 });
    document
      .fontSize(23)
      .text(snapshot.currency + ' ' + snapshot.amount, 64, boxTop + 29, {
        width: width - 32,
      });
    document.x = 48;
    document.y = boxTop + 86;

    function row(label: string, value: string) {
      const top = document.y;
      document
        .font('Helvetica')
        .fontSize(9)
        .fillColor(subtle)
        .text(label, 48, top, { width: 133 });
      const labelEnd = document.y;
      document
        .font('Helvetica-Bold')
        .fontSize(10)
        .fillColor(ink)
        .text(value, 192, top, { width: width - 144 });
      document.x = 48;
      document.y = Math.max(labelEnd, document.y) + 10;
    }
    row('Payment reference', snapshot.paymentReference);
    row(
      'Payment method',
      snapshot.paymentMethod === 'MPESA' ? 'M-Pesa' : snapshot.paymentMethod,
    );
    if (snapshot.transactionReference)
      row('Provider transaction', snapshot.transactionReference);
    row(
      'Attributed tenant',
      snapshot.tenantName + ' (' + snapshot.tenantReference + ')',
    );
    row('Funds received', formatEat(snapshot.transactionAt));
    row('Payment confirmed', formatEat(snapshot.confirmedAt));
    row('Receipt issued', formatEat(snapshot.issuedAt));
    if (snapshot.replacesNumber)
      row('Replaces receipt', snapshot.replacesNumber);
    document.moveDown(0.5);
    document
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor(ink)
      .text('Allocation at issuance');
    document.moveDown(0.5);
    row(
      'Allocated to rent',
      snapshot.currency + ' ' + snapshot.allocatedToRent,
    );
    row(
      'Allocated to penalties',
      snapshot.currency + ' ' + snapshot.allocatedToPenalties,
    );
    row('Unallocated', snapshot.currency + ' ' + snapshot.unallocated);
    document.moveDown(0.5);
    document
      .font('Helvetica')
      .fontSize(10)
      .fillColor(subtle)
      .text(
        'This receipt acknowledges funds received. Rent settlement is determined by allocations recorded in the financial ledger.',
        { width },
      );
    if (isUat) {
      const { start, count } = document.bufferedPageRange();
      for (let page = start; page < start + count; page++) {
        document.switchToPage(page);
        document.rect(48, 18, width, 21).fill('#FDECEC');
        document.font('Helvetica-Bold').fontSize(11).fillColor('#8B1616');
        const watermark = 'UAT - SIMULATED RECEIPT';
        document.text(watermark, (document.page.width - document.widthOfString(watermark)) / 2, 23, {
          lineBreak: false,
        });
      }
    }
    document.end();
  });
}
