import PDFDocument from 'pdfkit';

const eastAfricaTime = new Intl.DateTimeFormat('en-KE', {
  timeZone: 'Africa/Nairobi',
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatEat(value: Date | string) {
  return eastAfricaTime.format(new Date(value)) + ' EAT';
}

export function renderPrintableDocument(
  title: string,
  fields: ReadonlyArray<readonly [string, string]>,
  photo?: Buffer,
) {
  return new Promise<Buffer>((resolve, reject) => {
    const document = new PDFDocument({ size: 'A4', margin: 48, info: { Title: title } });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    document.on('error', reject);
    document.on('end', () => resolve(Buffer.concat(chunks)));

    document.font('Helvetica-Bold').fontSize(24).text(title).moveDown();
    for (const [label, value] of fields) {
      document.font('Helvetica-Bold').fontSize(11).text(label, { continued: false });
      document.font('Helvetica').text(value).moveDown(0.8);
    }
    if (photo) {
      if (document.y + 270 > document.page.height - 48) document.addPage();
      document.font('Helvetica-Bold').text('Evidence photo').moveDown(0.5);
      document.image(photo, { fit: [499, 240] });
    }
    document.end();
  });
}
