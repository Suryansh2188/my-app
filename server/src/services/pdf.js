import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

// The built-in PDF fonts have no rupee glyph.
export const rs = (p) => `Rs. ${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`;

function start(res, filename, options) {
  const doc = new PDFDocument(options);
  res.type('application/pdf').attachment(filename);
  doc.pipe(res);
  return doc;
}

export function receiptPdf(res, { academy, payment, student, lines, credit }) {
  const doc = start(res, `${payment.receipt_no}.pdf`, { size: 'A5', margin: 36 });
  doc.fontSize(16).text(academy.academy_name, { align: 'center' });
  doc.fontSize(9).text([academy.academy_address, academy.academy_phone].filter(Boolean).join('  |  '), { align: 'center' });
  doc.moveDown().fontSize(13).text('PAYMENT RECEIPT', { align: 'center' }).moveDown();
  if (payment.status !== 'success') doc.fillColor('red').text(`${payment.status.toUpperCase()}: ${payment.reversal_reason}`, { align: 'center' }).fillColor('black');
  doc.fontSize(10);
  for (const [k, v] of [
    ['Receipt No', payment.receipt_no], ['Date', payment.received_on], ['Student', `${student.full_name} (${student.code})`],
    ['Method', payment.method.replace('_', ' ')], ['Reference', payment.reference || '-'], ['Transaction', payment.txn_ref],
  ]) doc.text(`${k}: ${v}`);
  doc.moveDown();
  for (const l of lines) doc.text(`${l.description}: ${rs(l.amount)}`);
  if (credit > 0) doc.text(`Held as advance: ${rs(credit)}`);
  doc.moveDown().fontSize(13).text(`Total received: ${rs(payment.amount)}`);
  doc.end();
}

export async function idCardPdf(res, { academy, student, batch, belt }) {
  const qr = await QRCode.toBuffer(student.qr_token, { margin: 1, width: 300 });
  const doc = start(res, `${student.code}-id.pdf`, { size: [243, 153], margin: 10 });
  doc.rect(0, 0, 243, 28).fill('#b91c1c').fillColor('white').fontSize(11).text(academy.academy_name, 10, 9, { width: 223, height: 14, ellipsis: true });
  doc.fillColor('black').fontSize(11).text(student.full_name, 10, 38, { width: 130 });
  doc.fontSize(8).moveDown(0.4)
    .text(`ID: ${student.code}`).text(`Batch: ${batch ?? '-'}`).text(`Belt: ${belt ?? '-'}`)
    .text(`Emergency: ${student.emergency_phone ?? '-'}`);
  doc.image(qr, 145, 40, { width: 88 });
  doc.end();
}

export function certificatePdf(res, { academy, title, name, detail, date, certificateNo }) {
  const doc = start(res, `${certificateNo}.pdf`, { size: 'A4', layout: 'landscape', margin: 50 });
  doc.rect(24, 24, doc.page.width - 48, doc.page.height - 48).lineWidth(4).stroke('#b91c1c');
  const line = (t, size, gap = 1) => doc.fontSize(size).text(t, { align: 'center' }).moveDown(gap);
  doc.moveDown(3);
  line(academy.academy_name, 22);
  line(title, 30, 1.5);
  line('This certifies that', 13);
  line(name, 26);
  line(detail, 15, 2);
  line(`Date: ${date}      Certificate No: ${certificateNo}`, 11, 3);
  line('______________________\nAuthorised signature', 11);
  doc.end();
}

export function tablePdf(res, { academy, title, columns, rows, filename }) {
  const doc = start(res, filename, { size: 'A4', layout: 'landscape', margin: 30 });
  const width = (doc.page.width - 60) / columns.length;
  const draw = (cells, bold) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    const h = Math.max(...cells.map((c) => doc.heightOfString(c, { width: width - 4 }))) + 5;
    if (doc.y + h > doc.page.height - 30) {
      doc.addPage();
      if (!bold) draw(columns.map((c) => c.label), true);
      doc.font('Helvetica');
    }
    const y = doc.y;
    cells.forEach((c, i) => doc.text(c, 30 + i * width, y, { width: width - 4 }));
    doc.x = 30;
    doc.y = y + h;
  };
  doc.fontSize(14).text(`${academy} - ${title}`).moveDown(0.5);
  draw(columns.map((c) => c.label), true);
  for (const r of rows) draw(columns.map((c) => String(c.money ? rs(r[c.key] ?? 0) : (r[c.key] ?? ''))), false);
  if (!rows.length) doc.text('No records.');
  doc.end();
}
