import { useCanvasStore } from '@/stores/canvas.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { defaultFilename } from '@/lib/io/canvasFile';
import type { PdfExportOptions } from './render';
import { downloadBlob, blobFromJsPdf } from './download';

/** Build and download the PDF for the open canvas (or its selection). jsPDF is loaded on demand. */
export async function exportPdf(options: PdfExportOptions, opts: { download?: boolean } = {}) {
  const { prepareImages, renderPdf } = await import('./render');
  const s = useCanvasStore.getState();
  const ws = useWorkspaceStore.getState();
  const canvasName = ws.activeId ? ws.index.nodes[ws.activeId]?.name : undefined;
  const scopeIds = options.scope === 'selection' && s.selectedBlockIds.length ? [...s.selectedBlockIds] : [...s.blockOrder];
  if (scopeIds.length === 0) throw new Error('Nothing to export');
  const images = await prepareImages(scopeIds.map((id) => s.blocks[id]!).filter(Boolean));
  const { doc, layout } = renderPdf({
    blocks: s.blocks, connections: s.connections, scopeIds, book: s.book, canvasName, options, images,
  });
  const filename = defaultFilename(s.book.title || canvasName, options.scope === 'selection' ? 'selection' : '', new Date(), '.pdf');
  const blob = blobFromJsPdf(doc);
  let retryDownload = () => {};
  if (opts.download !== false) retryDownload = downloadBlob(blob, filename);
  return { filename, pages: layout.pages.length, layout, blob, retryDownload };
}
