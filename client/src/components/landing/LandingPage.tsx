import React from 'react';
import { Cloud, HardDrive } from 'lucide-react';

export function navigate(path: string) {
  if (location.pathname === path) return;
  history.pushState({}, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function LandingPage() {
  return (
    <div className="min-h-screen bg-canvas-bg text-canvas-text">
      <header className="mx-auto flex max-w-3xl items-center justify-between px-6 py-6">
        <span className="text-sm font-medium tracking-tight">CanvasGPT</span>
        <button
          type="button"
          data-testid="landing-open-app"
          onClick={() => navigate('/app')}
          className="text-sm text-canvas-muted hover:text-canvas-text"
        >
          Open canvas
        </button>
      </header>

      <main className="mx-auto max-w-3xl px-6 pb-20 pt-8">
        <p className="text-xs uppercase tracking-[0.18em] text-canvas-muted">Local-first notes</p>
        <h1 className="mt-3 font-sans text-4xl leading-tight tracking-tight text-canvas-text sm:text-5xl">
          A quiet canvas for reading, thinking, and linking notes.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-relaxed text-canvas-muted">
          CanvasGPT keeps the page calm so your highlights and sentences stay in front.
          Create canvases in this browser for free. Bring your own AI key. Export JSON or PDF whenever you want.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <button
            type="button"
            data-testid="landing-start"
            onClick={() => navigate('/app')}
            className="rounded-md bg-canvas-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-canvas-accent/90"
          >
            Start a free local canvas
          </button>
          <a href="#pricing" className="rounded-md border border-canvas-line bg-canvas-surface px-4 py-2.5 text-sm text-canvas-text hover:bg-canvas-bg">
            See pricing
          </a>
        </div>

        <section id="pricing" className="mt-16 grid gap-4 sm:grid-cols-2">
          <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
            <div className="flex items-center gap-2 text-canvas-muted">
              <HardDrive className="h-4 w-4" />
              <span className="text-xs uppercase tracking-wider">Free · Local</span>
            </div>
            <h2 className="mt-3 text-xl">Everyone</h2>
            <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
              Create and use canvases in this browser. No login. Bring your own AI key.
              Export JSON or PDF. Your notes stay on this device.
            </p>
            <p className="mt-4 text-2xl">$0</p>
          </article>

          <article className="rounded-xl border border-canvas-border bg-canvas-surface p-5">
            <div className="flex items-center gap-2 text-canvas-muted">
              <Cloud className="h-4 w-4" />
              <span className="text-xs uppercase tracking-wider">Cloud Sync</span>
            </div>
            <h2 className="mt-3 text-xl">Across devices</h2>
            <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
              Sign in with Google to sync canvases with Cloudflare D1.
              Local canvases stay free even if you never upgrade.
            </p>
            <p className="mt-4 text-2xl">$10</p>
          </article>
        </section>

        <section className="mt-16 border-t border-canvas-border pt-8">
          <h2 className="text-lg">Support</h2>
          <p className="mt-2 text-sm leading-relaxed text-canvas-muted">
            Questions or feedback: <a className="text-canvas-link underline hover:text-canvas-text" href="mailto:sheetalsinghnew@gmail.com?subject=CanvasGPT%20Support">sheetalsinghnew@gmail.com</a>.
            Built by <a className="text-canvas-link underline hover:text-canvas-text" href="https://sheetal.live">Sheetal</a>.
          </p>
        </section>
      </main>
    </div>
  );
}
