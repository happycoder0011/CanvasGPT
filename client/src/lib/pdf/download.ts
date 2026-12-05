/**
 * Trigger a file download in a way that still works after an `await`
 * (Safari often ignores a synthetic <a download> click once the original
 * user gesture is gone). Returns a function the user can click later
 * (e.g. a toast "Save PDF" action) which is a fresh gesture.
 */
export function downloadBlob(blob: Blob, filename: string): () => void {
  const url = URL.createObjectURL(blob);
  const click = () => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  click();
  // Keep the blob URL alive so a retry click still works. Safari needs this
  // if the first, ungestured click was ignored.
  window.setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
  return click;
}

export function blobFromJsPdf(doc: { output: (t: 'blob') => Blob }): Blob {
  return doc.output('blob');
}
