export async function deadline<T>(
  work: Promise<T>,
  ms: number,
  message: string,
  signal: AbortSignal,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: () => void = () => {};
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(message)), ms);
        abort = () => reject(Error('Startup cancelled.'));
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
export async function assetsReady(signal: AbortSignal) {
  const image = document.getElementById('startup-logo') as HTMLImageElement | null;
  if (image?.decode)
    await deadline(
      image.decode(),
      8000,
      'The application logo could not load. Reload the application.',
      signal,
    );
  if (document.fonts?.load) {
    // A slow optional font falls back to the existing system font; networking is not blocked.
    await deadline(document.fonts.load('700 100px Inter'), 2500, 'Font unavailable.', signal).catch(
      () => {},
    );
  }
}
