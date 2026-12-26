import React from 'react';
import { Canvas } from '@/components/canvas/Canvas';
import { Toolbar } from '@/components/toolbar/Toolbar';
import { Inspector } from '@/components/inspector/Inspector';
import { ApiKeyModal } from '@/components/toolbar/ApiKeyModal';
import { AgentInputBar } from '@/components/agent/AgentInputBar';
import { ImportDialog } from '@/components/io/ImportDialog';
import { ShortcutsHelp } from '@/components/help/ShortcutsHelp';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { RetentionBanner } from '@/components/canvas/RetentionBanner';
import { QuickSwitcher } from '@/components/sidebar/QuickSwitcher';
import { beginImport } from '@/lib/io/importExport';
import { useKeyboard } from '@/hooks/useKeyboard';
import { useCanvasPersistence } from '@/hooks/useCanvasPersistence';
import { useCanvasStore } from '@/stores/canvas.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useUIStore } from '@/stores/ui.store';
import { LandingPage } from '@/components/landing/LandingPage';
import { CloudBar } from '@/components/cloud/CloudBar';
import { TurnstileHost } from '@/components/cloud/TurnstileHost';
import { fetchCloudStatus } from '@/lib/cloud/api';
import { configureTurnstile } from '@/lib/cloud/turnstile';

// The PDF exporter (jsPDF and friends, ~560 KB) is only fetched the first time the dialog opens.
const PdfExportDialog = React.lazy(() => import('@/components/io/PdfExportDialog').then((m) => ({ default: m.PdfExportDialog })));
function LazyPdfExportDialog() {
  const open = useUIStore((s) => s.pdfDialogOpen);
  const [everOpened, setEverOpened] = React.useState(false);
  React.useEffect(() => { if (open) setEverOpened(true); }, [open]);
  if (!open && !everOpened) return null;
  return <React.Suspense fallback={null}><PdfExportDialog /></React.Suspense>;
}

// Seed example blocks only when nothing has been restored from IndexedDB.
function useSeedBlocks(ready: boolean) {
  React.useEffect(() => {
    if (!ready) return;
    if (!useWorkspaceStore.getState().fresh) return;
    useWorkspaceStore.setState({ fresh: false });
    const store = useCanvasStore.getState();
    if (Object.keys(store.blocks).length > 0) return;

    store.addBlock('text', { x: 100, y: 150 }, '# Welcome to CanvasGPT!\n\nAn AI-powered **brainstorming canvas**. Click a block to edit it.\n\n- Click a toolbar tool to add a block at the centre of the view\n- Drag the **header bar** to move\n- Select a block → `Cmd+K` for AI editing\n- Press **L**, then click two blocks to link them\n- Supports $E = mc^2$ and $$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$$');

    store.addBlock('code', { x: 480, y: 150 }, 'function fibonacci(n: number): number {\n  if (n <= 1) return n;\n  return fibonacci(n - 1) + fibonacci(n - 2);\n}');

    store.addBlock('note', { x: 100, y: 420 }, '**Pro tip:** Select a block → press `Cmd+K` → AI edits inline!\n\nSupports *markdown*, **bold**, ~~strikethrough~~');

    store.addBlock('diagram', { x: 480, y: 520 }, 'graph TD\n  A[User Input] --> B[Canvas]\n  B --> C[Block System]\n  C --> D[AI Engine]\n  D --> E[Inline Chat]\n  E --> C');

    store.addBlock('table', { x: 100, y: 680 });
  }, [ready]);
}



function usePrunedNotice(ready: boolean) {
  React.useEffect(() => {
    if (!ready) return;
    const names = useWorkspaceStore.getState().pruned;
    if (names.length) {
      useUIStore.getState().toast(`Removed ${names.length} inactive canvas${names.length === 1 ? '' : 'es'}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? '…' : ''}`, 'info', 8000);
      useWorkspaceStore.setState({ pruned: [] });
    }
  }, [ready]);
}

function usePath() {
  const [path, setPath] = React.useState(() => location.pathname);
  React.useEffect(() => {
    const onPop = () => setPath(location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return path;
}

function CanvasApp() {
  const ready = useCanvasPersistence();
  usePrunedNotice(ready);
  useKeyboard();
  useSeedBlocks(ready);

  React.useEffect(() => {
    document.documentElement.dataset.canvas = '1';
    return () => { delete document.documentElement.dataset.canvas; };
  }, []);

  return (
    <div
      className="w-screen h-screen bg-canvas-bg relative overflow-hidden"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
      }}
      onDrop={(e) => {
        const f = e.dataTransfer.files?.[0];
        if (!f) return;
        e.preventDefault();
        void beginImport(f);
      }}
    >
      <Sidebar />
      <RetentionBanner />
      <Toolbar />
      <CloudBar />
      <Canvas />
      <Inspector />
      <ApiKeyModal />
      <QuickSwitcher />
      <AgentInputBar />
      <ShortcutsHelp />
      <ImportDialog />
      <LazyPdfExportDialog />
    </div>
  );
}

export default function App() {
  const path = usePath();
  const canvas = path === '/app' || path.startsWith('/app/');

  React.useEffect(() => {
    void fetchCloudStatus().then((s) => configureTurnstile({ siteKey: s.turnstileSiteKey, required: s.turnstileRequired }));
  }, []);

  return (
    <>
      {canvas ? <CanvasApp /> : <LandingPage />}
      <TurnstileHost />
    </>
  );
}
