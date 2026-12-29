import React, { useCallback, useEffect, useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { useUIStore } from '@/stores/ui.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { exportPdf } from '@/lib/pdf/exportPdf';
import { DEFAULT_PDF_OPTIONS, type PdfExportOptions } from '@/lib/pdf/render';
import { cn } from '@/lib/utils';
import { CloseButton } from '@/components/ui/CloseButton';
import { useDialogEscape } from '@/hooks/useDialogEscape';

export function PdfExportDialog() {
  const open = useUIStore((s) => s.pdfDialogOpen);
  if (!open) return null;
  return <Body />;
}

function Body() {
  const hasSelection = useCanvasStore((s) => s.selectedBlockIds.length > 0);
  const [o, setO] = useState<PdfExportOptions>({ ...DEFAULT_PDF_OPTIONS, scope: hasSelection ? 'selection' : 'canvas' });
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => useUIStore.getState().setPdfDialogOpen(false), []);
  useDialogEscape(true, close);
  const seg = (active: boolean) => cn(
    'btn flex-1 text-xs',
    active ? 'border-canvas-accent/60 bg-canvas-accent/10 text-canvas-text' : 'btn-secondary text-canvas-muted',
  );

  // Preload the jsPDF chunk while the dialog is open so the click does less work.
  useEffect(() => { void import('@/lib/pdf/render'); }, []);

  const run = async () => {
    setBusy(true);
    try {
      const r = await exportPdf(o);
      useUIStore.getState().toast(
        `Exported ${r.filename} (${r.pages} page${r.pages === 1 ? '' : 's'})`,
        'success',
        8000,
        { label: 'Save PDF', run: r.retryDownload },
      );
      close();
    } catch (e) {
      useUIStore.getState().toast(`PDF export failed: ${e instanceof Error ? e.message : String(e)}`, 'error', 8000);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Export PDF" data-testid="pdf-dialog" className="w-[min(380px,100%)] bg-canvas-surface border border-canvas-border rounded-2xl shadow-2xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-canvas-accent/20 flex items-center justify-center shrink-0"><FileText className="w-4 h-4 text-canvas-accent" /></div>
            <h2 className="text-sm font-semibold text-canvas-text">Export A4 PDF</h2>
          </div>
          <CloseButton onClick={close} label="Close PDF export" />
        </div>
        <div className="space-y-1.5">
          <div className="text-xs text-canvas-muted">Scope</div>
          <div className="flex gap-2">
            <button className={seg(o.scope === 'canvas')} onClick={() => setO({ ...o, scope: 'canvas' })}>Whole canvas</button>
            <button className={seg(o.scope === 'selection')} disabled={!hasSelection} onClick={() => setO({ ...o, scope: 'selection' })}>Selection</button>
          </div>
        </div>
        <div className="space-y-1.5 text-xs text-canvas-text">
          {([['cover', 'Title block (title, author, date)'], ['glance', 'Summaries (“At a glance” and per chapter)'], ['header', 'Running header'], ['pageNumbers', 'Page numbers'], ['mapOverview', 'Include map overview (one extra page)']] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={o[k]} onChange={(e) => setO({ ...o, [k]: e.target.checked })} className="accent-canvas-highlight" />
              {label}
            </label>
          ))}
        </div>
        <p className="text-xs text-canvas-muted">Laid out as a reading document: one column, book → chapters → notes in reading order, with a table of contents for longer canvases. Links become short “See also” lines. Text stays selectable.</p>
        <button data-testid="pdf-export-btn" disabled={busy} onClick={() => void run()} className="btn btn-primary w-full text-xs">
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />} Export PDF
        </button>
      </div>
    </div>
  );
}
