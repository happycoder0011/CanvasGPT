import { escapeConsumed } from '@/lib/escape';
import { exportCanvas } from '@/lib/io/importExport';
import { useUIStore } from '@/stores/ui.store';
import { useSettingsStore } from '@/stores/settings.store';
import { useEffect } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { useInlineChatStore } from '@/stores/inline-chat.store';
import { isBlockTool } from '@/lib/geometry';
import type { ToolMode } from '@/types';
import { pushAfterExpand } from '@/lib/push';
import { visualRect } from '@/lib/collapse';

export const TOOL_SHORTCUTS: Record<string, ToolMode> = {
  v: 'select',
  t: 'text',
  c: 'code',
  n: 'note',
  d: 'diagram',
  b: 'table',
  p: 'drawing',
  l: 'connect',
};

export function isMarqueeToggleKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm';
}

export function isAutoLayoutKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  return e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a';
}

export function isSettingsKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  return e.key === ',' && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

export function isImportKey(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>,
): boolean {
  return (e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'i';
}

export function isEditingText(el: Element | null = document.activeElement): boolean {
  if (!el) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    (el as HTMLElement).isContentEditable
  );
}

/** True when Backspace/Delete should remove the current selection, not edit text. */
export function shouldDeleteSelection(
  e: KeyboardEvent,
  active: Element | null = typeof document !== 'undefined' ? document.activeElement : null,
): boolean {
  if (e.key !== 'Delete' && e.key !== 'Backspace') return false;
  if (isEditingText(active)) return false;
  const target = e.target as HTMLElement | null;
  if (target?.closest?.('[data-canvas-block="true"]')) return false;
  // A block can be mid-edit (textarea mounted) even if a leftover click
  // stole focus — never delete in that state.
  if (typeof document !== 'undefined' && document.querySelector('[data-canvas-block="true"][data-editing="true"]')) {
    return false;
  }
  return true;
}

function triggerToolbarImport() {
  if (typeof document === 'undefined') return;
  (document.querySelector('[data-testid="import-input"]') as HTMLInputElement | null)?.click();
}

function runAutoLayout() {
  const n = useCanvasStore.getState().autoLayout(undefined, 'LR', { undoable: true });
  useUIStore.getState().toast(n ? `Tidied ${n} connected blocks` : 'Nothing connected to lay out');
}

/** Cmd/Ctrl+S exports the canvas from anywhere (capture phase, so text inputs don't swallow it). */
function handleSaveShortcut(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 's') {
    e.preventDefault();
    const r = exportCanvas({ selectionOnly: e.shiftKey });
    useUIStore.getState().toast(r.ok ? `Exported ${r.filename}` : r.error, r.ok ? 'success' : 'error');
  }
}

export function useKeyboard() {
  useEffect(() => {
    window.addEventListener('keydown', handleSaveShortcut, true);
    return () => window.removeEventListener('keydown', handleSaveShortcut, true);
  }, []);
  useEffect(() => {
    let panPrevious: ToolMode | null = null;

    function handleKeyDown(e: KeyboardEvent) {
      if (e.isComposing || e.keyCode === 229) return; // IME composition
      const meta = e.metaKey || e.ctrlKey;
      const store = useCanvasStore.getState();
      const chatStore = useInlineChatStore.getState();

      // Cmd+K — Open inline AI chat
      if (meta && e.key === 'k') {
        e.preventDefault();

        const selectedIds = [...store.selectedBlockIds];
        if (selectedIds.length !== 1) {
          useUIStore.getState().setSwitcherOpen(true);
          return;
        }

        const blockId = selectedIds[0]!;
        const block = store.blocks[blockId];
        if (!block) return;

        // Get text selection if any
        const selection = window.getSelection();
        let selectionRange = null;
        let selectedContent = block.content;

        if (selection && selection.toString().length > 0) {
          selectedContent = selection.toString();
          // Approximate range from selection
          const text = block.content;
          const start = text.indexOf(selectedContent);
          if (start >= 0) {
            selectionRange = { start, end: start + selectedContent.length };
          }
        }

        // Position chat near block
        const chatPosition = {
          x: block.position.x + block.size.width + 16,
          y: block.position.y,
        };

        chatStore.openChat({
          blockId,
          selectionRange,
          selectedContent,
          position: chatPosition,
        });
        return;
      }

      // Escape — Close active chat, cancel connect, or deselect
      if (e.key === 'Escape') {
        if (escapeConsumed(e)) return; // it only left a node's edit mode
        if (chatStore.activeChatId) {
          chatStore.closeChat(chatStore.activeChatId);
        } else if (store.activeTool === 'connect') {
          store.setActiveTool('select');
        } else {
          store.deselectAll();
        }
        return;
      }

      if (isEditingText()) return;

      // Delete / Backspace — Remove selected connection or blocks
      if (shouldDeleteSelection(e)) {
        e.preventDefault();
        if (store.selectedConnectionId) {
          store.removeConnection(store.selectedConnectionId);
        } else {
          const selectedIds = [...store.selectedBlockIds];
          if (selectedIds.length) store.pushSnapshot(`Delete ${selectedIds.length} block(s)`);
          selectedIds.forEach((id) => store.deleteBlock(id, { undoable: false }));
          if (selectedIds.length > 1) {
            useUIStore.getState().toast(`Deleted ${selectedIds.length} nodes`, 'info', 8000, {
              label: 'Undo',
              run: () => { useCanvasStore.getState().undo(); },
            });
          }
        }
        return;
      }

      // Cmd/Ctrl+Z — Undo (typing fields keep native undo; handled by isEditingText above)
      if (meta && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        const label = store.undo();
        if (label) useUIStore.getState().toast(`Undid: ${label}`);
        return;
      }

      // Cmd/Ctrl+Shift+Z or Ctrl+Y — Redo
      if (
        (meta && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z')
        || (!e.metaKey && e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        const label = store.redo();
        if (label) useUIStore.getState().toast(`Redid: ${label}`);
        return;
      }

      // Cmd+D — Duplicate
      if (meta && e.key === 'd') {
        e.preventDefault();
        const selectedIds = [...store.selectedBlockIds];
        selectedIds.forEach((id) => store.duplicateBlock(id));
        return;
      }

      // Cmd+A — Select all
      if (meta && e.key === 'a') {
        e.preventDefault();
        store.selectMultiple(Object.keys(store.blocks));
        return;
      }

      // Cmd/Ctrl+. — Collapse or expand selected blocks
      if (meta && e.key === '.') {
        e.preventDefault();
        const ids = store.selectedBlockIds.filter((id) => store.blocks[id]);
        if (!ids.length) return;
        const collapsing = ids.some((id) => !store.blocks[id]!.collapsed);
        store.pushSnapshot(collapsing ? 'Collapse block' : 'Expand block');
        const prevRects: Record<string, ReturnType<typeof visualRect>> = {};
        const changed: string[] = [];
        ids.forEach((id) => {
          const b = store.blocks[id];
          if (!b) return;
          if (collapsing ? !b.collapsed : b.collapsed) {
            prevRects[id] = visualRect(b);
            changed.push(id);
            store.toggleCollapsed(id, { undoable: false });
          }
        });
        if (!collapsing) pushAfterExpand(changed, prevRects);
        return;
      }

      // Cmd/Ctrl+Shift+I — Import via toolbar file picker
      if (isImportKey(e)) {
        e.preventDefault();
        triggerToolbarImport();
        return;
      }

      if (meta) return;

      // Hold Space to pan
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        panPrevious = store.activeTool;
        store.setActiveTool('pan');
        return;
      }

      const tool = TOOL_SHORTCUTS[e.key.toLowerCase()];
      if (tool) {
        e.preventDefault();
        if (isBlockTool(tool)) {
          store.addBlockAtViewportCenter(tool);
        } else if (tool === 'connect' && store.selectedBlockIds.length === 2) {
          store.addConnection(store.selectedBlockIds[0]!, store.selectedBlockIds[1]!, { undoable: true });
          store.setActiveTool('select');
        } else {
          store.setActiveTool(tool);
        }
        return;
      }

      if (isMarqueeToggleKey(e)) {
        e.preventDefault();
        const ui = useUIStore.getState();
        ui.setMarqueeMode(!ui.marqueeMode);
        return;
      }

      if (isAutoLayoutKey(e)) {
        e.preventDefault();
        runAutoLayout();
        return;
      }

      if (isSettingsKey(e)) {
        e.preventDefault();
        useSettingsStore.getState().toggleSettings();
      }
    }

    function handleKeyUp(e: KeyboardEvent) {
      if (e.code === 'Space' && panPrevious) {
        useCanvasStore.getState().setActiveTool(panPrevious);
        panPrevious = null;
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, []);
}