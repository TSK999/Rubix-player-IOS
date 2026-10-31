/** Logarithmic FFT grouping and time-based envelopes. Inputs always come from the real analyser. */
export function logBins(count: number, sampleRate: number, fftSize: number) {
  const end = Math.min(20000, sampleRate / 2);
  const binHz = sampleRate / fftSize;
  return Array.from({ length: count }, (_, i) => {
    const low = 20 * Math.pow(end / 20, i / count);
    const high = 20 * Math.pow(end / 20, (i + 1) / count);
    const from = Math.max(1, Math.floor(low / binHz));
    return [from, Math.min(fftSize / 2, Math.max(from + 1, Math.ceil(high / binHz)))] as const;
  });
}
export function spectrumLevel(data: Float32Array, from: number, to: number, sensitivity: number) {
  let power = 0;
  for (let i = from; i < to; i++) if (Number.isFinite(data[i])) power += Math.pow(10, data[i] / 10);
  if (power <= 0) return 0;
  const db = 10 * Math.log10(power / Math.max(1, to - from));
  return Math.min(1, Math.max(0, (db + 85) / 75) * sensitivity);
}
export function envelope(
  previous: number,
  target: number,
  dt: number,
  attack: number,
  decay: number,
) {
  return (
    previous +
    (target - previous) * (1 - Math.exp(-dt / Math.max(1, target > previous ? attack : decay)))
  );
}
