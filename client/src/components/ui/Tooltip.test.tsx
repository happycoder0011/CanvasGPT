// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Tooltip } from './Tooltip';

function renderTooltip(shortcut?: string) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(
      <Tooltip label="Zoom in" shortcut={shortcut}>
        <button type="button" data-testid="trigger">+</button>
      </Tooltip>,
    );
  });
  return { host, root, trigger: host.querySelector('[data-testid=trigger]') as HTMLButtonElement };
}

describe('Tooltip', () => {
  it('shows on focus with shortcut', () => {
    const { trigger, root, host } = renderTooltip('⌘ +');
    expect(document.querySelector('[data-testid=tooltip]')).toBeNull();
    act(() => { trigger.focus(); });
    const tip = document.querySelector('[data-testid=tooltip]');
    expect(tip).not.toBeNull();
    expect(tip?.textContent).toContain('Zoom in');
    expect(tip?.querySelector('kbd')?.textContent).toBe('⌘ +');
    expect(trigger.getAttribute('aria-describedby')).toBeTruthy();
    act(() => {
      root.unmount();
      host.remove();
    });
  });

  it('renders label without shortcut', () => {
    const { trigger, root, host } = renderTooltip();
    act(() => { trigger.focus(); });
    const tip = document.querySelector('[data-testid=tooltip]');
    expect(tip?.textContent).toBe('Zoom in');
    expect(tip?.querySelector('kbd')).toBeNull();
    act(() => {
      root.unmount();
      host.remove();
    });
  });
});