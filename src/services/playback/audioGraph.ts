import { EQ_FREQUENCIES, type AudioPreferences } from '../../types/audio';
import { createReverb, configureReverb, type Reverb } from './reverb';
import { mediaAdapter } from '../../platforms/media';

export type GraphStatus = 'idle' | 'ready' | 'unavailable' | 'error';
export const dbToGain = (db: number) => Math.pow(10, db / 20);

export function createAudioChain(context: BaseAudioContext) {
  const preamp = context.createGain();
  const filters = EQ_FREQUENCIES.map((frequency) => {
    const filter = context.createBiquadFilter();
    filter.type = 'peaking';
    filter.frequency.value = Math.min(frequency, context.sampleRate * 0.49);
    filter.Q.value = Math.SQRT2;
    return filter;
  });
  const analyser = context.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0;
  analyser.minDecibels = -100;
  analyser.maxDecibels = 0;
  const output = context.createGain();
  let tail: AudioNode = preamp;
  for (const filter of filters) {
    tail.connect(filter);
    tail = filter;
  }
  const reverb = createReverb(context);
  tail.connect(reverb.input);
  reverb.output.connect(analyser);
  analyser.connect(output);
  output.connect(context.destination);
  return { preamp, filters, reverb, analyser, output };
}
type AudioChain = ReturnType<typeof createAudioChain>;
export function configureAudioChain(
  chain: Pick<AudioChain, 'preamp' | 'filters'> & Partial<Pick<AudioChain, 'reverb'>>,
  settings: AudioPreferences,
  set = (param: AudioParam, value: number) => {
    param.value = value;
  },
) {
  set(chain.preamp.gain, settings.eqEnabled ? dbToGain(settings.preamp) : 1);
  chain.filters.forEach((filter, i) =>
    set(filter.gain, settings.eqEnabled ? (settings.gains[i] ?? 0) : 0),
  );
  if (chain.reverb) configureReverb(chain.reverb, settings, set);
}

/** One context, one serial processing chain, and exactly one source per existing media element. */
export class AudioGraph {
  private context: AudioContext | null = null;
  private sources = new Map<HTMLMediaElement, MediaElementAudioSourceNode>();
  private preamp: GainNode | null = null;
  private filters: BiquadFilterNode[] = [];
  private analyser: AnalyserNode | null = null;
  private output: GainNode | null = null;
  private reverb: Reverb | null = null;
  private frequency = new Float32Array(2048);
  private waveform = new Float32Array(4096);
  private sampledAt = -Infinity;
  private suspendTimer: ReturnType<typeof setTimeout> | undefined;
  status: GraphStatus = 'idle';
  message: string | null = null;

  ensure(elements: HTMLAudioElement[], settings: AudioPreferences, volume: number) {
    if (import.meta.env.VITE_PLATFORM === 'web' && mediaAdapter.processing === false) {
      this.status = 'unavailable';
      this.message =
        'Compatibility playback is active. EQ, reverb and visualization are unavailable. Choose Effects playback in Settings to enable them.';
      return;
    }
    if (this.status === 'error')
      throw new Error(this.message ?? 'Audio processing could not start.');
    if (!this.context) {
      if (typeof globalThis.AudioContext === 'undefined') {
        this.status = 'unavailable';
        return;
      }
      try {
        const context = new AudioContext({ latencyHint: 'playback' });
        this.context = context;
        if (import.meta.env.VITE_PLATFORM === 'web')
          context.addEventListener('statechange', () => {
            if (
              (String(context.state) === 'interrupted' || context.state === 'suspended') &&
              [...this.sources.keys()].some((e) => !e.paused)
            )
              window.dispatchEvent(new Event('rubix:audio-interrupted'));
          });
        const chain = createAudioChain(context);
        this.preamp = chain.preamp;
        this.filters = chain.filters;
        this.analyser = chain.analyser;
        this.output = chain.output;
        this.reverb = chain.reverb;
        // Build a complete output path before rerouting any media element into it.
        for (const element of elements) {
          const source = context.createMediaElementSource(element);
          source.connect(this.preamp);
          this.sources.set(element, source);
          element.volume = 1;
        }
        this.status = 'ready';
        this.apply(settings, true);
        this.setVolume(volume, true);
        if (elements.every((element) => element.paused)) this.pause();
      } catch {
        this.status = 'error';
        this.message = 'Cannot initialize audio processing. Restart Rubix Player and try again.';
        throw new Error(this.message);
      }
    }
  }

  private target(param: AudioParam, value: number, immediate = false) {
    if (!this.context) return;
    const time = this.context.currentTime;
    param.cancelScheduledValues(time);
    if (immediate || this.context.state !== 'running') param.setValueAtTime(value, time);
    else {
      param.setValueAtTime(param.value, time);
      param.setTargetAtTime(value, time, 0.012);
    }
  }
  apply(settings: AudioPreferences, immediate = false) {
    if (!this.preamp) return;
    // Zero-dB peaking filters are identities. Bypass never reconnects nodes or creates a dry path.
    configureAudioChain(
      { preamp: this.preamp, filters: this.filters, reverb: this.reverb ?? undefined },
      settings,
      (param, value) => this.target(param, value, immediate),
    );
  }
  setVolume(volume: number, immediate = false) {
    if (this.output) this.target(this.output.gain, volume, immediate);
  }
  async resume() {
    clearTimeout(this.suspendTimer);
    if (this.context && this.context.state !== 'running') await this.context.resume();
  }
  pause() {
    clearTimeout(this.suspendTimer);
    this.suspendTimer = setTimeout(() => {
      if ([...this.sources.keys()].every((element) => element.paused))
        void this.context?.suspend().catch(() => {});
    }, 150);
  }
  sample(now: number) {
    if (!this.analyser || this.context?.state !== 'running') return null;
    if (now - this.sampledAt >= 1000 / 30 - 1) {
      this.analyser.getFloatFrequencyData(this.frequency);
      this.analyser.getFloatTimeDomainData(this.waveform);
      this.sampledAt = now;
    }
    return {
      frequency: this.frequency,
      waveform: this.waveform,
      sampleRate: this.context.sampleRate,
      fftSize: this.analyser.fftSize,
    };
  }
  response(count = 160) {
    if (!this.context || !this.preamp) return null;
    const frequencies = Float32Array.from(
      { length: count },
      (_, i) =>
        20 * Math.pow(Math.min(20000, this.context!.sampleRate * 0.49) / 20, i / (count - 1)),
    );
    const magnitude = new Float32Array(count),
      phase = new Float32Array(count);
    const combined = new Float32Array(count).fill(this.preamp.gain.value);
    for (const filter of this.filters) {
      filter.getFrequencyResponse(frequencies, magnitude, phase);
      for (let i = 0; i < count; i++) combined[i] *= magnitude[i];
    }
    return {
      frequencies,
      db: Float32Array.from(combined, (value) => 20 * Math.log10(Math.max(1e-8, value))),
    };
  }
  diagnostics() {
    return {
      status: this.status,
      sourceCount: this.sources.size,
      filterCount: this.filters.length,
      sampleRate: this.context?.sampleRate,
      state: this.context?.state,
    };
  }
}
export const audioGraph = new AudioGraph();
