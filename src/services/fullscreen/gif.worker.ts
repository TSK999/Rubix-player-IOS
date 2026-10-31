// GIF frame timing runs entirely outside React. Pausing retains the current frame.
type DecodedFrame = { image: VideoFrame; complete: boolean };
type Decoder = {
  tracks: {
    ready: Promise<void>;
    selectedTrack: { frameCount: number; repetitionCount: number } | null;
  };
  decode(options: { frameIndex: number; completeFramesOnly: boolean }): Promise<DecodedFrame>;
  close(): void;
};
const api = globalThis as unknown as {
  ImageDecoder?: new (o: { data: ArrayBuffer; type: string; preferAnimation: boolean }) => Decoder;
  onmessage: ((e: MessageEvent) => void) | null;
  postMessage: (v: unknown) => void;
};
let canvas: OffscreenCanvas,
  decoder: Decoder | null = null,
  context: OffscreenCanvasRenderingContext2D | null = null,
  paused = true,
  index = 0,
  count = 0,
  timer: ReturnType<typeof setTimeout> | undefined,
  busy = false,
  initialized = false,
  remaining = 0,
  nextAt = 0;
async function draw(force = false) {
  if (!decoder || !context || busy || (paused && !force) || count < 1) return;
  busy = true;
  try {
    const frame = await decoder.decode({ frameIndex: index, completeFramesOnly: true });
    if (!initialized) {
      initialized = true;
      const scale = Math.min(1, 1920 / frame.image.displayWidth, 1080 / frame.image.displayHeight);
      canvas.width = Math.round(frame.image.displayWidth * scale);
      canvas.height = Math.round(frame.image.displayHeight * scale);
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(frame.image, 0, 0, canvas.width, canvas.height);
    const delay = Math.max(20, (frame.image.duration ?? 100000) / 1000);
    frame.image.close();
    index = (index + 1) % count;
    remaining = delay;
    nextAt = performance.now() + delay;
    if (!paused) timer = setTimeout(() => void draw(), delay);
  } catch {
    api.postMessage({ error: true });
  } finally {
    busy = false;
  }
}
api.onmessage = (e) => {
  const data = e.data;
  if (data.type === 'canvas') {
    canvas = data.canvas;
    context = canvas.getContext('2d', { alpha: true });
  }
  if (data.type === 'load') {
    if (!api.ImageDecoder) {
      api.postMessage({ error: true });
      return;
    }
    decoder?.close();
    decoder = new api.ImageDecoder({ data: data.buffer, type: 'image/gif', preferAnimation: true });
    void decoder.tracks.ready.then(() => {
      count = decoder?.tracks.selectedTrack?.frameCount ?? 0;
      index = 0;
      initialized = false;
      void draw(true);
    });
  }
  if (data.type === 'pause') {
    paused = data.paused;
    clearTimeout(timer);
    if (paused) {
      remaining = Math.max(0, nextAt - performance.now());
    } else {
      timer = setTimeout(() => void draw(), remaining);
    }
  }
};
