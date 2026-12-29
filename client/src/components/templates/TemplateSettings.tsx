import React, { useState } from 'react';
import { useCanvasStore } from '@/stores/canvas.store';
import { TemplatePicker } from './TemplatePicker';
import {
  getTemplate, mergeLabels, resolveTemplateId, rootLabelFor, sectionLabelFor, type TemplateId,
} from '@/lib/templates';
import { useUIStore } from '@/stores/ui.store';

/** Settings panel: change template, canvas title, and hierarchy labels without losing content. */
export function TemplateSettings() {
  const book = useCanvasStore((s) => s.book);
  const setBook = useCanvasStore((s) => s.setBook);
  const setTemplate = useCanvasStore((s) => s.setTemplate);
  const toast = useUIStore((s) => s.toast);
  const templateId = resolveTemplateId(book.templateId);
  const [title, setTitle] = useState(book.canvasTitle || book.title || '');
  const [section, setSection] = useState(sectionLabelFor(book));
  const [root, setRoot] = useState(rootLabelFor(book));

  const applyLabels = () => {
    setBook({
      canvasTitle: title.trim() || undefined,
      labels: mergeLabels(templateId, { root: root.trim(), section: section.trim() }),
    });
    toast('Canvas labels updated', 'success');
  };

  const onTemplate = (id: TemplateId) => {
    setTemplate(id);
    const t = getTemplate(id);
    setRoot(t.labels.root);
    setSection(t.labels.section);
    toast(`Template set to ${t.name}. Existing notes were kept.`, 'success');
  };

  return (
    <div data-testid="template-settings" className="space-y-4">
      <div>
        <h3 className="text-sm font-medium text-canvas-text">Canvas template</h3>
        <p className="mt-1 text-xs text-canvas-muted leading-relaxed">
          Choose how the agent structures this canvas. Changing template keeps your notes.
        </p>
        <div className="mt-3">
          <TemplatePicker value={templateId} onChange={onTemplate} compact />
        </div>
      </div>
      <div>
        <label className="text-xs text-canvas-muted" htmlFor="canvas-title-field">Canvas title</label>
        <input
          id="canvas-title-field"
          data-testid="canvas-title-input"
          className="mt-1 w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 text-sm text-canvas-text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={getTemplate(templateId).name}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-xs text-canvas-muted" htmlFor="root-label-field">Root label</label>
          <input
            id="root-label-field"
            data-testid="root-label-input"
            className="mt-1 w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 text-sm"
            value={root}
            onChange={(e) => setRoot(e.target.value)}
          />
        </div>
        <div>
          <label className="text-xs text-canvas-muted" htmlFor="section-label-field">Section label</label>
          <input
            id="section-label-field"
            data-testid="section-label-input"
            className="mt-1 w-full rounded-md border border-canvas-border bg-canvas-bg px-2 py-1.5 text-sm"
            value={section}
            onChange={(e) => setSection(e.target.value)}
          />
        </div>
      </div>
      <button type="button" data-testid="save-template-labels" className="btn btn-secondary text-xs" onClick={applyLabels}>
        Save title &amp; labels
      </button>
    </div>
  );
}
