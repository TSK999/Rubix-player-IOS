import { extractPalette } from './colors';
const scope = globalThis as unknown as {
  onmessage:
    ((event: MessageEvent<{ id: number; buffer: ArrayBuffer; mime: string }>) => void) | null;
  postMessage: (message: unknown) => void;
};
scope.onmessage = async (event) => {
  const { id, buffer, mime } = event.data;
  try {
    const bitmap = await createImageBitmap(new Blob([buffer], { type: mime }), {
      resizeWidth: 64,
      resizeHeight: 64,
      resizeQuality: 'low',
    });
    const canvas = new OffscreenCanvas(64, 64);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(bitmap, 0, 0, 64, 64);
    bitmap.close();
    scope.postMessage({ id, palette: extractPalette(context.getImageData(0, 0, 64, 64).data) });
  } catch {
    scope.postMessage({ id, palette: null });
  }
};
