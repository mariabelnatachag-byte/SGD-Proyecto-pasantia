import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';

// Configure PDF.js worker via Vite-compatible module URL
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array | null;
  fileName: string;
  onDownload: () => void;
  hasAttachedPdf?: boolean;
  viewSource?: 'generated' | 'attached';
  onChangeSource?: (source: 'generated' | 'attached') => void;
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({
  pdfBytes,
  fileName,
  onDownload,
  hasAttachedPdf = false,
  viewSource = 'generated',
  onChangeSource,
}) => {
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.15);
  const [rendering, setRendering] = useState(false);
  const [renderError, setRenderError] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;

    const renderPdf = async () => {
      if (!pdfBytes || pdfBytes.byteLength === 0 || !containerRef.current) return;

      setRendering(true);
      setRenderError('');
      const container = containerRef.current;
      container.innerHTML = '';

      try {
        // Clone bytes so PDF.js worker transfer doesn't detach caller's buffer
        const dataCopy = new Uint8Array(pdfBytes);
        loadingTask = pdfjsLib.getDocument({ data: dataCopy });
        loadedDoc = await loadingTask.promise;
        if (cancelled) return;

        setNumPages(loadedDoc.numPages);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= loadedDoc.numPages; pageNum++) {
          if (cancelled) break;
          const page = await loadedDoc.getPage(pageNum);
          if (cancelled) break;

          const viewport = page.getViewport({ scale });
          const pageWrapper = document.createElement('div');
          pageWrapper.className =
            'bg-[#ffffff] rounded-lg shadow-xl overflow-hidden border border-[#dec0bc]/50 mx-auto relative';
          pageWrapper.style.width = `${Math.floor(viewport.width)}px`;

          const pageBadge = document.createElement('div');
          pageBadge.className =
            'bg-[#f9f3ea] border-b border-[#e8ded3] px-3 py-1 flex items-center justify-between text-[10px] font-mono text-[#7d6967]';
          pageBadge.innerHTML = `<span>${fileName}</span><span>Página ${pageNum} de ${loadedDoc.numPages}</span>`;
          pageWrapper.appendChild(pageBadge);

          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = 'block';

          if (context) {
            context.setTransform(dpr, 0, 0, dpr, 0, 0);
            await page.render({
              canvasContext: context,
              canvas,
              viewport,
            }).promise;
          }

          pageWrapper.appendChild(canvas);
          if (!cancelled && containerRef.current) {
            containerRef.current.appendChild(pageWrapper);
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          console.error('Error rendering PDF pages:', err);
          setRenderError('No se pudo renderizar la vista previa del PDF en el lienzo.');
        }
      } finally {
        if (!cancelled) {
          setRendering(false);
        }
      }
    };

    renderPdf();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        loadedDoc.cleanup().catch(() => {});
      }
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [pdfBytes, scale, fileName]);

  const handleOpenInNewTab = () => {
    if (!pdfBytes) return;
    const blob = new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <div className="rounded-xl border border-[#dec0bc] overflow-hidden bg-[#2b2524] flex flex-col">
      {/* Toolbar */}
      <div className="bg-[#450003] text-[#ffffff] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#e9c349]/30">
        <div className="flex items-center gap-2 min-w-0">
          <span className="material-symbols-outlined text-[18px] text-[#ffe088] shrink-0">picture_as_pdf</span>
          <span className="font-mono text-[11px] font-bold truncate max-w-[200px] sm:max-w-xs">{fileName}</span>
          {numPages > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-[#2c0103] text-[#ffe088] text-[9.5px] font-bold shrink-0">
              {numPages} {numPages === 1 ? 'página' : 'páginas'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasAttachedPdf && onChangeSource && (
            <div className="flex items-center bg-[#2c0103] rounded-lg p-0.5 mr-1 border border-[#ffe088]/20">
              <button
                type="button"
                onClick={() => onChangeSource('generated')}
                className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                  viewSource === 'generated' ? 'bg-[#e9c349] text-[#450003]' : 'text-[#fff8ef] hover:text-[#ffe088]'
                }`}
              >
                PDF Certificado
              </button>
              <button
                type="button"
                onClick={() => onChangeSource('attached')}
                className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                  viewSource === 'attached' ? 'bg-[#e9c349] text-[#450003]' : 'text-[#fff8ef] hover:text-[#ffe088]'
                }`}
              >
                PDF Adjunto
              </button>
            </div>
          )}

          {/* Zoom Controls */}
          <div className="flex items-center bg-[#2c0103] rounded-lg border border-[#ffe088]/20">
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.7, +(s - 0.15).toFixed(2)))}
              className="px-2 py-1 text-[#ffe088] hover:bg-[#680c0d] rounded-l-lg cursor-pointer"
              title="Reducir zoom"
            >
              <span className="material-symbols-outlined text-[15px]">zoom_out</span>
            </button>
            <span className="px-2 text-[10px] font-mono font-bold text-[#fff8ef]">
              {Math.round(scale * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(1.8, +(s + 0.15).toFixed(2)))}
              className="px-2 py-1 text-[#ffe088] hover:bg-[#680c0d] rounded-r-lg cursor-pointer"
              title="Ampliar zoom"
            >
              <span className="material-symbols-outlined text-[15px]">zoom_in</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleOpenInNewTab}
            className="px-2.5 py-1 rounded-lg bg-[#2c0103] hover:bg-[#680c0d] text-[#fff8ef] text-[10.5px] font-bold flex items-center gap-1 cursor-pointer border border-[#ffe088]/20"
            title="Abrir documento PDF"
          >
            <span className="material-symbols-outlined text-[14px]">open_in_new</span>
            <span className="hidden sm:inline">Abrir</span>
          </button>

          <button
            type="button"
            onClick={onDownload}
            className="px-2.5 py-1 rounded-lg bg-[#e9c349] hover:bg-[#ffe088] text-[#450003] text-[10.5px] font-bold flex items-center gap-1 cursor-pointer shadow-xs"
          >
            <span className="material-symbols-outlined text-[14px]">download</span>
            <span>Descargar PDF</span>
          </button>
        </div>
      </div>

      {/* Canvas Container */}
      <div className="p-4 overflow-auto max-h-[58vh] space-y-4 bg-[#3a3231]">
        {rendering && (
          <div className="flex items-center justify-center gap-2 py-6 text-[#ffe088] text-xs font-semibold">
            <span className="material-symbols-outlined text-[20px] animate-spin">sync</span>
            <span>Renderizando páginas del documento PDF...</span>
          </div>
        )}

        {renderError && (
          <div className="p-4 rounded-xl bg-[#fff0f1] text-[#ba1a1a] text-xs text-center font-semibold">
            {renderError}
          </div>
        )}

        <div ref={containerRef} className="space-y-4 flex flex-col items-center" />
      </div>
    </div>
  );
};
