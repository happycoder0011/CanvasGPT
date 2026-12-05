import React, { useEffect, useState } from 'react';
import { FileText, Loader2, X } from 'lucide-react';
import { useUIStore } from '@/stores/ui.store';
import { useCanvasStore } from '@/stores/canvas.store';
import { exportPdf } from '@/lib/pdf/exportPdf';
import type { PdfExportOptions } from '@/lib/pdf/render';
import { cn } from '@/lib/utils';

export function PdfExportDialog() {
  const open = useUIStore((s) => s.pdfDialogOpen);
  if (!open) return null;
  return <Body />;
}

function Body() {
  const hasSelection = useCanvasStore((s) => s.selectedBlockIds.length > 0);
  const [o, setO] = useState<PdfExportOptions>({ orientation: 'portrait', scope: hasSelection ? 'selection' : 'canvas', cover: true, header: true, pageNumbers: true });
  const [busy, setBusy] = useState(false);
  const close = () => useUIStore.getState().setPdfDialogOpen(false);
  const seg = (active: boolean) => cn('flex-1 px-3 py-1.5 rounded-lg text-xs border', active ? 'border-canvas-accent/60 bg-canvas-accent/10 text-canvas-text' : 'border-canvas-border text-canvas-muted hover:text-canvas-text');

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
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 backdrop-blur-sm" onClick={close}>
      <div role="dialog" aria-label="Export PDF" data-testid="pdf-dialog" className="w-[380px] bg-canvas-surface border border-canvas-border rounded-2xl shadow-2xl p-5 space-y-4" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') close(); }}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-canvas-accent/20 flex items-center justify-center"><FileText className="w-4 h-4 text-canvas-accent" /></div>
            <h2 className="text-sm font-semibold text-canvas-text">Export A4 PDF</h2>
          </div>
          <button onClick={close} aria-label="Close" className="p-1 rounded-lg text-canvas-muted hover:text-canvas-text"><X className="w-4 h-4" /></button>
        </div>
        <div className="space-y-1.5">
          <div className="text-[11px] text-canvas-muted">Orientation</div>
          <div className="flex gap-2">
            <button className={seg(o.orientation === 'portrait')} onClick={() => setO({ ...o, orientation: 'portrait' })}>Portrait · 2 columns</button>
            <button className={seg(o.orientation === 'landscape')} onClick={() => setO({ ...o, orientation: 'landscape' })}>Landscape · 3 columns</button>
          </div>
        </div>
        <div className="space-y-1.5">
          <div className="text-[11px] text-canvas-muted">Scope</div>
          <div className="flex gap-2">
            <button className={seg(o.scope === 'canvas')} onClick={() => setO({ ...o, scope: 'canvas' })}>Whole canvas</button>
            <button className={seg(o.scope === 'selection')} disabled={!hasSelection} onClick={() => setO({ ...o, scope: 'selection' })}>Selection</button>
          </div>
        </div>
        <div className="space-y-1.5 text-xs text-canvas-text">
          {([['cover', 'Cover page (title, author, date, book summary)'], ['header', 'Running header'], ['pageNumbers', 'Page numbers']] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={o[k]} onChange={(e) => setO({ ...o, [k]: e.target.checked })} className="accent-[#e94560]" />
              {label}
            </label>
          ))}
        </div>
        <p className="text-[10px] text-canvas-muted/70">Re-laid out for paper: grouped by book → chapter → notes, flowed in columns, with arrows on the page and “see p.N” references across pages. Text stays selectable.</p>
        <button data-testid="pdf-export-btn" disabled={busy} onClick={() => void run()} className="w-full py-2.5 rounded-lg bg-canvas-accent text-white text-xs font-medium hover:bg-canvas-accent/90 disabled:opacity-50 flex items-center justify-center gap-2">
          {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Export PDF
        </button>
      </div>
    </div>
  );
}
