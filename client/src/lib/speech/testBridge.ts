/** Dev/e2e helpers for injecting a transcript as if the voice engine produced it. */
type Inject = (text: string) => void;
let inject: Inject | null = null;

export function registerTranscriptInjector(fn: Inject | null): void {
  inject = fn;
}

export function injectTranscript(text: string): void {
  inject?.(text);
}
