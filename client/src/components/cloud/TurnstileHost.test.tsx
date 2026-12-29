// @vitest-environment happy-dom
import React from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TurnstileHost } from './TurnstileHost';
import {
  completeTurnstile, configureTurnstile, failTurnstile, getTurnstileState,
  requestTurnstile, resetTurnstileForTests,
} from '@/lib/cloud/turnstile';

type TurnstileApi = NonNullable<Window['turnstile']>;

describe('TurnstileHost', () => {
  let host: HTMLDivElement;
  let root: Root;
  let turnstile: {
    render: ReturnType<typeof vi.fn>;
    reset: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let lastOpts: Record<string, unknown> | null;

  beforeEach(() => {
    resetTurnstileForTests();
    configureTurnstile({ siteKey: '1x00000000000000000000AA', required: true });
    lastOpts = null;
    turnstile = {
      render: vi.fn((_el: HTMLElement, opts: Record<string, unknown>) => {
        lastOpts = opts;
        return 'widget-1';
      }),
      reset: vi.fn(),
      remove: vi.fn(),
    };
    (window as Window & { turnstile?: TurnstileApi }).turnstile = turnstile as unknown as TurnstileApi;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => { root.unmount(); });
    host.remove();
    resetTurnstileForTests();
    delete (window as Window & { turnstile?: TurnstileApi }).turnstile;
    vi.restoreAllMocks();
  });

  async function flush() {
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(undefined)));
      await Promise.resolve();
    });
  }

  it('renders the widget while a challenge is pending', async () => {
    const pending = requestTurnstile('signin');
    act(() => { root.render(<TurnstileHost />); });
    await flush();

    expect(host.querySelector('[role="dialog"]')).toBeTruthy();
    expect(turnstile.render).toHaveBeenCalled();
    expect(lastOpts?.sitekey).toBe('1x00000000000000000000AA');
    expect(lastOpts?.action).toBe('signin');

    act(() => { completeTurnstile('tok'); });
    await expect(pending).resolves.toBe('tok');
    await flush();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('resets on error-callback instead of dismissing the dialog', async () => {
    const pending = requestTurnstile('signin');
    act(() => { root.render(<TurnstileHost />); });
    await flush();

    const errorCb = lastOpts?.['error-callback'] as (() => void) | undefined;
    expect(errorCb).toBeTypeOf('function');
    act(() => { errorCb!(); });
    await flush();

    expect(getTurnstileState().pending).toBe(true);
    expect(host.querySelector('[data-testid="turnstile-error"]')?.textContent).toMatch(/Retrying/);
    expect(turnstile.reset).toHaveBeenCalledWith('widget-1');

    act(() => { failTurnstile('cancelled'); });
    await expect(pending).rejects.toThrow('cancelled');
  });

  it('does not dismiss when the backdrop is clicked', async () => {
    const pending = requestTurnstile('ai');
    act(() => { root.render(<TurnstileHost />); });
    await flush();

    const dialog = host.querySelector('[role="dialog"]') as HTMLElement;
    act(() => {
      dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    await flush();

    expect(getTurnstileState().pending).toBe(true);
    expect(host.querySelector('[role="dialog"]')).toBeTruthy();

    act(() => { failTurnstile(); });
    await expect(pending).rejects.toThrow();
  });
});
