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
import { useWorkspaceStore } from '@/stores/workspace.store';
import { useUIStore } from '@/stores/ui.store';
import { LandingPage } from '@/components/landing/LandingPage';
import { CloudBar } from '@/components/cloud/CloudBar';
import { TurnstileHost } from '@/components/cloud/TurnstileHost';
import { CfWebAnalytics } from '@/components/cloud/CfWebAnalytics';
import { OnboardingOverlay } from '@/components/onboarding/OnboardingOverlay';
import { SignInNudge } from '@/components/onboarding/SignInNudge';
import { fetchCloudStatus } from '@/lib/cloud/api';
import { configureTurnstile } from '@/lib/cloud/turnstile';
import { initAnalytics } from '@/lib/analytics';

const ONBOARDING_DONE_KEY = 'cg_onboarding_done';

function readOnboardingDone(): boolean {
  try { return localStorage.getItem(ONBOARDING_DONE_KEY) === '1'; } catch { return false; }
}

function writeOnboardingDone() {
  try { localStorage.setItem(ONBOARDING_DONE_KEY, '1'); } catch { /* ignore */ }
}

// The PDF exporter (jsPDF and friends, ~560 KB) is only fetched the first time the dialog opens.
const PdfExportDialog = React.lazy(() => import('@/components/io/PdfExportDialog').then((m) => ({ default: m.PdfExportDialog })));
function LazyPdfExportDialog() {
  const open = useUIStore((s) => s.pdfDialogOpen);
  const [everOpened, setEverOpened] = React.useState(false);
  React.useEffect(() => { if (open) setEverOpened(true); }, [open]);
  if (!open && !everOpened) return null;
  return <React.Suspense fallback={null}><PdfExportDialog /></React.Suspense>;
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

  const [showOnboarding, setShowOnboarding] = React.useState(false);
  const [onboardingDone, setOnboardingDone] = React.useState(() => readOnboardingDone());
  const [blocksBaseline, setBlocksBaseline] = React.useState(0);

  React.useEffect(() => {
    if (!ready) return;
    const fresh = useWorkspaceStore.getState().fresh;
    const empty = Object.keys(useCanvasStore.getState().blocks).length === 0;
    if (fresh) useWorkspaceStore.setState({ fresh: false });

    if (!readOnboardingDone() && empty) {
      setShowOnboarding(true);
      setBlocksBaseline(0);
      return;
    }
    setOnboardingDone(true);
    setBlocksBaseline(useCanvasStore.getState().blockOrder.length);
  }, [ready]);

  const finishOnboarding = React.useCallback(() => {
    writeOnboardingDone();
    setShowOnboarding(false);
    setOnboardingDone(true);
    setBlocksBaseline(useCanvasStore.getState().blockOrder.length);
  }, []);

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
      {showOnboarding ? <OnboardingOverlay onFinish={finishOnboarding} /> : null}
      {ready && onboardingDone ? (
        <SignInNudge onboardingDone={onboardingDone} blocksBaseline={blocksBaseline} />
      ) : null}
    </div>
  );
}

export default function App() {
  const path = usePath();
  const canvas = path === '/app' || path.startsWith('/app/');

  React.useEffect(() => {
    initAnalytics();
    void fetchCloudStatus().then((s) => configureTurnstile({ siteKey: s.turnstileSiteKey, required: s.turnstileRequired }));
  }, []);

  return (
    <>
      {canvas ? <CanvasApp /> : <LandingPage />}
      <TurnstileHost />
      <CfWebAnalytics />
    </>
  );
}
