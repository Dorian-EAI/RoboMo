export type BlobSaveResult =
  | { status: 'saved'; path: string }
  | { status: 'cancelled' }
  | { status: 'failed'; error: string }
  | { status: 'download-started' };

export async function downloadBlob(blob: Blob, filename: string): Promise<BlobSaveResult> {
  const desktop = (window as any).robomoDesktop;
  if (desktop?.saveDownload) {
    try {
      const data = await blob.arrayBuffer();
      const path = await desktop.saveDownload({ filename, data });
      return path ? { status: 'saved', path } : { status: 'cancelled' };
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { status: 'download-started' };
}
