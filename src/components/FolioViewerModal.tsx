import React, { useMemo, useState } from 'react';
import { DocumentFolio, User } from '../types.ts';
import { downloadDocumentPdf, getDocumentPdfBytes } from '../lib/pdfGenerator.ts';
import { PdfCanvasViewer } from './PdfCanvasViewer.tsx';
import { ProtocolLogosBar } from './ProtocolLogosBar.tsx';

interface FolioViewerModalProps {
  document: DocumentFolio;
  currentUser: User;
  initialTab?: 'folio' | 'pdf' | 'audit';
  attachedPdfBytes?: Uint8Array | null;
  onClose: () => void;
  onStatusUpdated: (updated: DocumentFolio) => void;
  onSignWithPin?: (doc: DocumentFolio) => void;
}

export const FolioViewerModal: React.FC<FolioViewerModalProps> = ({
  document,
  currentUser,
  initialTab = 'folio',
  attachedPdfBytes = null,
  onClose,
  onStatusUpdated,
  onSignWithPin,
}) => {
  const [activeTab, setActiveTab] = useState<'folio' | 'pdf' | 'audit'>(initialTab);
  const [pdfViewSource, setPdfViewSource] = useState<'generated' | 'attached'>(
    attachedPdfBytes && attachedPdfBytes.byteLength > 0 ? 'attached' : 'generated'
  );
  const [updating, setUpdating] = useState(false);
  const [notes, setNotes] = useState('');

  const generatedPdfBytes = useMemo(() => getDocumentPdfBytes(document), [document]);
  const activePdfBytes =
    pdfViewSource === 'attached' && attachedPdfBytes && attachedPdfBytes.byteLength > 0
      ? attachedPdfBytes
      : generatedPdfBytes;

  const canSign =
    currentUser.role === 'admin' ||
    currentUser.role === 'admin_sede' ||
    currentUser.role === 'jefe_area';
  const canVisar =
    currentUser.role === 'admin' ||
    currentUser.role === 'admin_sede' ||
    currentUser.role === 'jefe_area' ||
    currentUser.role === 'supervisor' ||
    currentUser.role === 'trabajador_normal' ||
    currentUser.role === 'operator';

  const handleUpdateStatus = async (newStatus: string) => {
    try {
      setUpdating(true);
      const res = await fetch(`/api/documents/${document.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: newStatus,
          actorName: currentUser.fullName,
          actorRole: `${currentUser.role.toUpperCase()} (${currentUser.level})`,
          terminal: 'Consola Notarial Central de Aragua',
          notes: notes.trim() || undefined,
        }),
      });

      if (!res.ok) throw new Error('Error al actualizar el estado del folio.');
      const updated = await res.json();
      onStatusUpdated(updated);
      setNotes('');
    } catch (e: any) {
      alert(e.message || 'Error en la actualización.');
    } finally {
      setUpdating(false);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="relative bg-[#ffffff] max-w-4xl w-full rounded-2xl shadow-2xl border border-[#dec0bc] overflow-hidden my-auto max-h-[92vh] flex flex-col font-['Plus_Jakarta_Sans',sans-serif]">
        {/* Top Fillet Accent */}
        <div className="h-2 bg-gradient-to-r from-[#450003] via-[#735c00] to-[#450003] w-full shrink-0"></div>

        {/* Modal Header */}
        <div className="px-6 py-4 bg-[#f9f3ea] border-b border-[#dec0bc]/40 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-[#680c0d] flex items-center justify-center text-[#ffe088] shadow-sm">
              <span className="material-symbols-outlined text-[20px]">description</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono font-bold text-[#450003] bg-[#ede7de] px-2 py-0.5 rounded">
                  {document.folioNumber}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                    document.classification === 'Público'
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                      : document.classification === 'Reservado'
                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                      : 'bg-rose-100 text-rose-900 border border-rose-300'
                  }`}
                >
                  {document.classification}
                </span>
                <span className="text-[11px] font-bold text-[#735c00] bg-[#fed65b]/30 px-2 py-0.5 rounded-full">
                  Estado: {document.status}
                </span>
              </div>
              <h2 className="font-['Playfair_Display',serif] text-[18px] text-[#43010f] font-bold truncate max-w-lg mt-0.5">
                {document.title}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => downloadDocumentPdf(document, activePdfBytes)}
              title="Descargar Documento PDF Oficial"
              className="px-3 py-2 rounded-lg bg-[#450003] hover:bg-[#680c0d] text-[#ffffff] transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer shadow-xs"
            >
              <span className="material-symbols-outlined text-[16px] text-[#ffe088]">download</span>
              <span className="hidden sm:inline">Descargar PDF</span>
            </button>
            <button
              onClick={handlePrint}
              title="Imprimir Copia Notarial Certificada"
              className="p-2 rounded-lg bg-[#ffffff] hover:bg-[#ede7de] text-[#450003] border border-[#dec0bc] transition-colors flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
            >
              <span className="material-symbols-outlined text-[18px]">print</span>
              <span className="hidden sm:inline">Imprimir</span>
            </button>
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-full bg-[#ede7de] hover:bg-[#dec0bc] text-[#57423f] flex items-center justify-center transition-colors cursor-pointer"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>
        </div>

        {/* Tab Controls */}
        <div className="px-6 py-2 bg-[#f3ede4] border-b border-[#dec0bc]/30 flex flex-wrap items-center justify-between gap-2 text-xs font-bold shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setActiveTab('folio')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'folio'
                  ? 'bg-[#450003] text-[#ffffff] shadow-sm'
                  : 'text-[#57423f] hover:bg-[#e8e2d9]'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">article</span>
              <span>Pliego Notarial y Cuerpo</span>
            </button>
            <button
              onClick={() => setActiveTab('pdf')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'pdf'
                  ? 'bg-[#450003] text-[#ffffff] shadow-sm'
                  : 'text-[#57423f] hover:bg-[#e8e2d9]'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">picture_as_pdf</span>
              <span>PDF Renderizado</span>
            </button>
            <button
              onClick={() => setActiveTab('audit')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                activeTab === 'audit'
                  ? 'bg-[#450003] text-[#ffffff] shadow-sm'
                  : 'text-[#57423f] hover:bg-[#e8e2d9]'
              }`}
            >
              <span className="material-symbols-outlined text-[16px]">history_edu</span>
              <span>Cadena de Custodia & Auditoría ({document.auditTrail?.length || 0})</span>
            </button>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 text-[#8a716e] text-[11px] font-mono">
            <span className="material-symbols-outlined text-[14px] text-[#735c00]">fingerprint</span>
            <span>SHA-256: {document.sha256Hash.substring(0, 16)}...</span>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="p-6 overflow-y-auto flex-1 bg-[#fff8ef] space-y-6">
          {activeTab === 'folio' ? (
            <div className="bg-[#ffffff] rounded-xl border border-[#dec0bc]/60 p-6 sm:p-10 shadow-sm relative">
              {/* Decorative Wax Seal Stamp Replica in Top Right */}
              <div className="hidden sm:block absolute top-6 right-6 opacity-85 pointer-events-none">
                <div className="w-20 h-20 rounded-full border-2 border-[#680c0d] flex flex-col items-center justify-center p-1 transform rotate-[-8deg] text-[#680c0d]">
                  <span className="text-[8px] uppercase tracking-widest font-bold">ESTADO ARAGUA</span>
                  <span className="material-symbols-outlined text-[20px]">shield</span>
                  <span className="text-[7px] font-mono font-bold mt-0.5">NOTARIAL OK</span>
                  <span className="text-[6px] tracking-tighter">REGISTRO SOBERANO</span>
                </div>
              </div>

              {/* Sovereign Official Letterhead */}
              <div className="text-center pb-6 border-b border-[#dec0bc]/40">
                <div className="flex justify-center mb-3">
                  <ProtocolLogosBar variant="document" />
                </div>
                <p className="text-[10px] uppercase tracking-[0.25em] text-[#57423f] font-semibold">
                  República Bolivariana de Venezuela
                </p>
                <h3 className="font-['Playfair_Display',serif] text-[16px] text-[#450003] font-bold uppercase mt-0.5">
                  Gobernación del Estado Bolivariano de Aragua
                </h3>
                <p className="text-[11px] font-semibold text-[#735c00] tracking-wider uppercase mt-0.5">
                  Despacho Soberano • Sistema de Gestión Documental
                </p>
                <div className="inline-block mt-3 px-4 py-1 rounded bg-[#f9f3ea] border border-[#dec0bc]/50 text-xs font-mono font-bold text-[#43010f]">
                  EXPEDIENTE Nº: {document.folioNumber} • TIPO: {document.documentType}
                </div>
              </div>

              {/* Dossier Grid Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 py-4 text-xs border-b border-[#dec0bc]/30">
                <div>
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold block text-[10px]">
                    Oficina de Origen / Remitente:
                  </span>
                  <p className="font-bold text-[#1d1b16] mt-0.5">{document.originOffice}</p>
                </div>
                <div>
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold block text-[10px]">
                    Oficina de Destino / Competencia:
                  </span>
                  <p className="font-bold text-[#1d1b16] mt-0.5">{document.destinationOffice}</p>
                </div>
                <div>
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold block text-[10px]">
                    Fecha y Hora de Radicación:
                  </span>
                  <p className="font-medium text-[#1d1b16] mt-0.5">
                    {document.createdAt ? new Date(document.createdAt).toLocaleString('es-VE') : '2025-05-12 09:30'}
                  </p>
                </div>
                <div>
                  <span className="text-[#8a716e] uppercase tracking-wider font-semibold block text-[10px]">
                    Nivel de Prioridad:
                  </span>
                  <p className="font-bold text-[#450003] mt-0.5">{document.priority}</p>
                </div>
              </div>

              {/* Subject / Asunto */}
              <div className="py-4 border-b border-[#dec0bc]/30">
                <span className="text-[#8a716e] uppercase tracking-wider font-semibold block text-[10px] mb-1">
                  Asunto Oficial:
                </span>
                <p className="text-[14px] font-bold text-[#43010f]">{document.summary}</p>
              </div>

              {/* Main Content Body */}
              <div className="py-6 space-y-4">
                <span className="text-[#8a716e] uppercase tracking-wider font-semibold block text-[10px]">
                  Cuerpo del Pliego / Resolución Notarial:
                </span>
                <div className="font-serif text-[15px] text-[#1d1b16] leading-relaxed whitespace-pre-line bg-[#fdfaf6] p-6 rounded-xl border border-[#dec0bc]/30 shadow-inner">
                  {document.content}
                </div>
              </div>

              {/* Signatory and Digital Stamps */}
              <div className="pt-6 border-t border-[#dec0bc]/40 flex flex-col sm:flex-row items-center justify-between gap-6">
                <div className="text-center sm:text-left">
                  <div className="w-48 h-[1px] bg-[#dec0bc] mb-2 mx-auto sm:mx-0"></div>
                  <p className="text-xs font-bold text-[#1d1b16]">{document.signatory}</p>
                  <p className="text-[10px] text-[#8a716e]">Firma Autorizada y Homologada</p>
                </div>

                <div className="bg-[#f9f3ea] p-3 rounded-xl border border-[#dec0bc]/40 text-left max-w-sm w-full">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#450003] mb-1">
                    <span className="material-symbols-outlined text-[16px] text-[#735c00]">verified</span>
                    <span>Sello Criptográfico Inviolable</span>
                  </div>
                  <p className="font-mono text-[9px] text-[#57423f] break-all">
                    HASH: {document.sha256Hash}
                  </p>
                  <p className="text-[9px] text-[#8a716e] mt-1 italic">
                    Certificado conforme al protocolo de archivo central de la Gobernación de Aragua.
                  </p>
                </div>
              </div>
            </div>
          ) : activeTab === 'pdf' ? (
            <PdfCanvasViewer
              pdfBytes={activePdfBytes}
              fileName={`${document.folioNumber}_SGD_Aragua.pdf`}
              onDownload={() => downloadDocumentPdf(document, activePdfBytes)}
              hasAttachedPdf={Boolean(attachedPdfBytes && attachedPdfBytes.byteLength > 0)}
              viewSource={pdfViewSource}
              onChangeSource={setPdfViewSource}
            />
          ) : (
            /* Audit Trail Tab */
            <div className="space-y-4">
              <div className="bg-[#ffffff] rounded-xl border border-[#dec0bc]/40 p-4 shadow-sm flex items-center justify-between">
                <div>
                  <h4 className="font-['Playfair_Display',serif] text-[16px] font-bold text-[#43010f]">
                    Registro Histórico de Cadena de Custodia
                  </h4>
                  <p className="text-xs text-[#57423f]">
                    Trazabilidad inalterable de cada revisión, visado y firma conforme al Gran Folio Central.
                  </p>
                </div>
                <span className="material-symbols-outlined text-[24px] text-[#735c00]">lock_clock</span>
              </div>

              <div className="space-y-3">
                {document.auditTrail && document.auditTrail.length > 0 ? (
                  document.auditTrail.map((log) => (
                    <div
                      key={log.id}
                      className="bg-[#ffffff] rounded-xl border border-[#dec0bc]/40 p-4 shadow-sm flex items-start gap-4 hover:border-[#450003]/40 transition-colors"
                    >
                      <div className="w-8 h-8 rounded-full bg-[#f3ede4] flex items-center justify-center text-[#450003] shrink-0 mt-0.5">
                        <span className="material-symbols-outlined text-[18px]">
                          {log.action.includes('Rúbrica')
                            ? 'edit_note'
                            : log.action.includes('Visado')
                            ? 'done_all'
                            : 'assignment'}
                        </span>
                      </div>
                      <div className="flex-1">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                          <h5 className="text-xs font-bold text-[#450003]">{log.action}</h5>
                          <span className="text-[10px] text-[#8a716e] font-mono">
                            {new Date(log.timestamp).toLocaleString('es-VE')}
                          </span>
                        </div>
                        <p className="text-xs text-[#1d1b16] mt-0.5">
                          <span className="font-semibold">{log.actor}</span> • <span className="text-[#735c00]">{log.role}</span>
                        </p>
                        {log.details && (
                          <p className="text-xs text-[#57423f] mt-1 bg-[#f9f3ea] p-2 rounded border border-[#dec0bc]/30">
                            {log.details}
                          </p>
                        )}
                        <p className="text-[9px] font-mono text-[#8a716e] mt-1">
                          Terminal: {log.terminal} | Hash: {log.hashSnapshot.substring(0, 20)}...
                        </p>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-xs text-[#8a716e]">
                    No se registran eventos previos para este folio.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Action Bar based on Role */}
          <div className="bg-[#f9f3ea] rounded-xl border border-[#dec0bc]/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-[#450003] uppercase tracking-wider flex items-center gap-1.5">
                <span className="material-symbols-outlined text-[16px] text-[#735c00]">shield_person</span>
                <span>Facultades Notariales para: {currentUser.fullName}</span>
              </h4>
              <button
                type="button"
                onClick={() => downloadDocumentPdf(document, activePdfBytes)}
                className="px-3 py-1.5 rounded-lg bg-[#ffffff] hover:bg-[#ede7de] text-[#450003] border border-[#dec0bc] text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span className="material-symbols-outlined text-[15px] text-[#680c0d]">download</span>
                <span>Descargar PDF Oficial</span>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2">
              <input
                type="text"
                placeholder="Observación o providencia marginal (opcional)..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full sm:flex-1 px-3 py-2 text-xs bg-[#ffffff] border border-[#dec0bc] rounded-lg outline-none focus:border-[#450003]"
              />

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {canVisar && document.status !== 'Visado' && document.status !== 'Firmado' && (
                  <button
                    onClick={() => handleUpdateStatus('Visado')}
                    disabled={updating}
                    className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-[#735c00] hover:bg-[#574500] text-[#ffffff] text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[16px]">verified</span>
                    <span>Visar Folio</span>
                  </button>
                )}

                {onSignWithPin && canSign && (document.status === 'Radicado' || document.status === 'En Trámite') && (
                  <button
                    type="button"
                    onClick={() => onSignWithPin(document)}
                    className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-[#680c0d] hover:bg-[#450003] text-[#ffffff] text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[16px] text-[#ffe088]">pin</span>
                    <span>Firmar con PIN</span>
                  </button>
                )}

                {canSign && document.status !== 'Firmado' && (
                  <button
                    onClick={() => handleUpdateStatus('Firmado')}
                    disabled={updating}
                    className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-[#450003] hover:bg-[#43010f] text-[#ffffff] text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[16px]">edit_note</span>
                    <span>Rúbrica Digital</span>
                  </button>
                )}

                {canSign && document.status === 'Firmado' && (
                  <button
                    onClick={() => handleUpdateStatus('Archivado')}
                    disabled={updating}
                    className="flex-1 sm:flex-none px-4 py-2 rounded-lg bg-[#601723] hover:bg-[#40000e] text-[#ffffff] text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <span className="material-symbols-outlined text-[16px]">inventory_2</span>
                    <span>Archivar en Bóveda</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
