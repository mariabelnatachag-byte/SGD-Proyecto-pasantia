import { jsPDF } from 'jspdf';
import { DocumentFolio } from '../types.ts';

/**
 * Generates an official institutional PDF document for any DocumentFolio
 * stored in SGD Aragua, preserving metadata, content, audit trail and SHA-256 hash.
 */
export function buildDocumentPdf(doc: DocumentFolio): jsPDF {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 16;
  const usableWidth = pageWidth - marginX * 2;

  const drawPageHeader = () => {
    // Institutional Burgundy Header Bar
    pdf.setFillColor(69, 0, 3);
    pdf.rect(0, 0, pageWidth, 24, 'F');

    // Gold fillet accent
    pdf.setFillColor(233, 195, 73);
    pdf.rect(0, 24, pageWidth, 1.4, 'F');

    pdf.setTextColor(255, 224, 136);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text('REPÚBLICA BOLIVARIANA DE VENEZUELA', marginX, 8);

    pdf.setTextColor(255, 255, 255);
    pdf.setFontSize(12);
    pdf.text('GOBERNACIÓN DEL ESTADO BOLIVARIANO DE ARAGUA', marginX, 14.5);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(255, 235, 190);
    pdf.text('SGD Aragua • Sistema de Gestión Documental y Archivo Digital', marginX, 20);

    // Folio Badge on Right
    pdf.setFillColor(44, 1, 3);
    pdf.roundedRect(pageWidth - 68, 5, 52, 14, 2, 2, 'F');
    pdf.setTextColor(233, 195, 73);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(8.5);
    pdf.text(doc.folioNumber || 'FOL-2025-AR', pageWidth - 65, 11);
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.text(`ESTADO: ${(doc.status || 'RADICADO').toUpperCase()}`, pageWidth - 65, 16.5);
  };

  drawPageHeader();

  let y = 34;

  // Document Title Block
  pdf.setFillColor(252, 248, 243);
  pdf.setDrawColor(222, 192, 188);
  pdf.roundedRect(marginX, y, usableWidth, 22, 2, 2, 'FD');

  pdf.setTextColor(115, 92, 0);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text(
    `INSTRUMENTO: ${(doc.documentType || 'OFICIO').toUpperCase()}   •   CLASIFICACIÓN: ${(doc.classification || 'PÚBLICO').toUpperCase()}   •   PRIORIDAD: ${(doc.priority || 'NORMAL').toUpperCase()}`,
    marginX + 4,
    y + 6
  );

  pdf.setTextColor(30, 19, 19);
  pdf.setFont('times', 'bold');
  pdf.setFontSize(12.5);
  const titleLines = pdf.splitTextToSize(doc.title || 'Documento Oficial SGD Aragua', usableWidth - 8);
  pdf.text(titleLines.slice(0, 2), marginX + 4, y + 13);

  y += 27;

  // Metadata Box
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(232, 222, 211);
  pdf.roundedRect(marginX, y, usableWidth, 28, 2, 2, 'FD');

  const col2X = marginX + usableWidth / 2 + 2;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(125, 105, 103);
  pdf.text('OFICINA DE ORIGEN / REMITENTE:', marginX + 4, y + 6);
  pdf.text('OFICINA DE DESTINO:', col2X, y + 6);
  pdf.text('FECHA DE RADICACIÓN:', marginX + 4, y + 18);
  pdf.text('AUTORIDAD / FIRMANTE:', col2X, y + 18);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(30, 19, 19);
  const originText = pdf.splitTextToSize(doc.originOffice || 'Despacho Sectorial', usableWidth / 2 - 8);
  const destText = pdf.splitTextToSize(doc.destinationOffice || 'Secretaría General de Gobierno', usableWidth / 2 - 8);
  pdf.text(originText[0] || '', marginX + 4, y + 11);
  pdf.text(destText[0] || '', col2X, y + 11);

  const dateStr = doc.createdAt ? new Date(doc.createdAt).toLocaleString('es-VE') : new Date().toLocaleString('es-VE');
  pdf.text(dateStr, marginX + 4, y + 23);
  const sigText = pdf.splitTextToSize(doc.signatory || 'Autoridad Competente', usableWidth / 2 - 8);
  pdf.text(sigText[0] || '', col2X, y + 23);

  y += 34;

  // Summary / Asunto Section
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(69, 0, 3);
  pdf.text('ASUNTO / SÍNTESIS OFICIAL', marginX, y);
  y += 4;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(45, 35, 33);
  const summaryLines = pdf.splitTextToSize(doc.summary || 'Sin síntesis registrada.', usableWidth - 6);
  const summaryBoxHeight = Math.max(14, summaryLines.length * 4.8 + 6);
  pdf.setFillColor(249, 243, 234);
  pdf.setDrawColor(222, 192, 188);
  pdf.roundedRect(marginX, y, usableWidth, summaryBoxHeight, 2, 2, 'FD');
  pdf.text(summaryLines, marginX + 3, y + 5.5);

  y += summaryBoxHeight + 8;

  // Main Body Content
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(69, 0, 3);
  pdf.text('CUERPO DEL DOCUMENTO / RESOLUCIÓN', marginX, y);
  y += 3;
  pdf.setDrawColor(233, 195, 73);
  pdf.line(marginX, y, pageWidth - marginX, y);
  y += 6;

  pdf.setFont('times', 'normal');
  pdf.setFontSize(10.5);
  pdf.setTextColor(29, 27, 22);
  const bodyContent = (doc.content && doc.content.trim()) || doc.summary || 'Contenido oficial del expediente.';
  const bodyLines: string[] = pdf.splitTextToSize(bodyContent, usableWidth);

  for (const line of bodyLines) {
    if (y > pageHeight - 36) {
      pdf.addPage();
      drawPageHeader();
      y = 34;
      pdf.setFont('times', 'normal');
      pdf.setFontSize(10.5);
      pdf.setTextColor(29, 27, 22);
    }
    pdf.text(line, marginX, y);
    y += 5.2;
  }

  y += 8;

  // Audit Trail Section (if available)
  if (doc.auditTrail && doc.auditTrail.length > 0) {
    if (y > pageHeight - 55) {
      pdf.addPage();
      drawPageHeader();
      y = 34;
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(69, 0, 3);
    pdf.text('CADENA DE CUSTODIA Y TRAZABILIDAD', marginX, y);
    y += 5;

    for (const evt of doc.auditTrail.slice(0, 6)) {
      if (y > pageHeight - 34) {
        pdf.addPage();
        drawPageHeader();
        y = 34;
      }
      pdf.setFillColor(252, 248, 243);
      pdf.setDrawColor(232, 222, 211);
      pdf.roundedRect(marginX, y, usableWidth, 12, 1.5, 1.5, 'FD');

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8);
      pdf.setTextColor(69, 0, 3);
      pdf.text(evt.action, marginX + 3, y + 4.5);

      pdf.setFont('courier', 'normal');
      pdf.setFontSize(7.2);
      pdf.setTextColor(115, 92, 0);
      pdf.text(new Date(evt.timestamp).toLocaleString('es-VE'), pageWidth - marginX - 42, y + 4.5);

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(82, 61, 58);
      pdf.text(`${evt.actor} (${evt.role}) • ${evt.terminal}`, marginX + 3, y + 9.5);

      y += 14;
    }
  }

  // Cryptographic Signature & Seal Box
  if (y > pageHeight - 44) {
    pdf.addPage();
    drawPageHeader();
    y = 36;
  }

  y = Math.max(y + 4, pageHeight - 44);
  pdf.setFillColor(249, 243, 234);
  pdf.setDrawColor(104, 12, 13);
  pdf.roundedRect(marginX, y, usableWidth, 24, 2, 2, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(69, 0, 3);
  pdf.text('SELLO CRIPTOGRÁFICO Y FE PÚBLICA DIGITAL', marginX + 4, y + 6);

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(7.8);
  pdf.setTextColor(45, 106, 79);
  pdf.text(`SHA-256: ${doc.sha256Hash || 'SHA256-VERIFICADO-ARAGUA-CORE'}`, marginX + 4, y + 12);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(87, 66, 63);
  pdf.text(
    `Firmante: ${doc.signatory || 'Autoridad Competente'} • Asentado en el Gran Folio Central de la Gobernación del Estado Aragua.`,
    marginX + 4,
    y + 18.5
  );

  // Page numbers across all pages
  const totalPages = pdf.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    pdf.setPage(i);
    pdf.setDrawColor(222, 192, 188);
    pdf.line(marginX, pageHeight - 13, pageWidth - marginX, pageHeight - 13);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(125, 105, 103);
    pdf.text(
      `SGD Aragua • Archivo Digital Certificado • Folio ${doc.folioNumber}`,
      marginX,
      pageHeight - 8
    );
    pdf.text(`Página ${i} de ${totalPages}`, pageWidth - marginX - 20, pageHeight - 8);
  }

  return pdf;
}

export function getDocumentPdfBytes(doc: DocumentFolio): Uint8Array {
  const pdf = buildDocumentPdf(doc);
  const arrayBuffer = pdf.output('arraybuffer');
  return new Uint8Array(arrayBuffer);
}

export function getDocumentPdfBlob(doc: DocumentFolio, customPdfBytes?: Uint8Array): Blob {
  if (customPdfBytes && customPdfBytes.byteLength > 0) {
    return new Blob([customPdfBytes.slice().buffer], { type: 'application/pdf' });
  }
  const pdf = buildDocumentPdf(doc);
  return pdf.output('blob');
}

export function downloadDocumentPdf(doc: DocumentFolio, customPdfBytes?: Uint8Array): void {
  const blob = getDocumentPdfBlob(doc, customPdfBytes);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${doc.folioNumber || 'Documento'}_SGD_Aragua.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
