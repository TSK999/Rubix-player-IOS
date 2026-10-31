import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import {
  AudioGraph,
  createAudioChain,
  configureAudioChain,
} from '../src/services/playback/audioGraph';
import { defaultAudioPreferences } from '../src/types/audio';
import { logBins, spectrumLevel, envelope } from '../src/services/playback/analysis';
const require = createRequire(import.meta.url);
const { OfflineAudioContext, RenderingAudioContext } = require('web-audio-engine');
const rms = (samples: Float32Array) =>
  Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);

async function render(enabled: boolean, gain: number, preamp: number, volume = 1) {
  const context = new OfflineAudioContext(1, 48000, 48000);
  const chain = createAudioChain(context);
  const settings = defaultAudioPreferences();
  settings.eqEnabled = enabled;
  settings.gains[5] = gain;
  settings.preamp = preamp;
  configureAudioChain(chain, settings);
  chain.output.gain.value = volume;
  const source = context.createOscillator();
  source.frequency.value = 1000;
  const input = context.createGain();
  input.gain.value = 0.02;
  source.connect(input);
  input.connect(chain.preamp);
  source.start();
  const magnitude = new Float32Array(1),
    phase = new Float32Array(1);
  chain.filters[5].getFrequencyResponse(new Float32Array([1000]), magnitude, phase);
  const audio: AudioBuffer = await context.startRendering();
  return { samples: audio.getChannelData(0).slice(24000), response: magnitude[0] };
}
describe('real PCM processing through the production Web Audio filter chain', () => {
  async function impulse(
    reverbEnabled: boolean,
    reverbPreset: 'room' | 'ambient',
    amplitude = 0.5,
  ) {
    const context = new OfflineAudioContext(1, 96000, 48000),
      chain = createAudioChain(context),
      settings = defaultAudioPreferences();
    settings.reverbEnabled = reverbEnabled;
    settings.reverbMix = 70;
    settings.reverbPreset = reverbPreset;
    configureAudioChain(chain, settings);
    const data = context.createBuffer(1, 96000, 48000),
      samples = data.getChannelData(0);
    for (let i = 0; i < 480; i++)
      samples[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * amplitude;
    const source = context.createBufferSource();
    source.buffer = data;
    source.connect(chain.preamp);
    source.start();
    return (await context.startRendering()).getChannelData(0) as Float32Array;
  }
  it('reverb produces a real decaying tail, changes presets, and bypass leaves no tail', async () => {
    const dry = await impulse(false, 'room'),
      room = await impulse(true, 'room'),
      ambient = await impulse(true, 'ambient');
    expect(rms(dry.slice(4800))).toBeLessThan(1e-12);
    expect(rms(room.slice(4800, 24000))).toBeGreaterThan(0.00001);
    expect(rms(ambient.slice(24000, 48000))).toBeGreaterThan(rms(room.slice(24000, 48000)) * 2);
    expect(rms(room.slice(48000))).toBeLessThan(rms(room.slice(4800, 24000)));
  });
  it('reverb soft peak protection bounds hot rendered samples', async () => {
    const samples = await impulse(true, 'ambient', 10);
    expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(0.981);
  });
  it('changes rendered samples by the measured +6 dB frequency response', async () => {
    const flat = await render(true, 0, 0),
      boosted = await render(true, 6, 0);
    expect(boosted.response).toBeCloseTo(Math.pow(10, 6 / 20), 3);
    expect(rms(boosted.samples) / rms(flat.samples)).toBeCloseTo(boosted.response, 2);
  });
  it('bypass produces unity-gain PCM despite saved boosts and attenuation', async () => {
    const flat = await render(true, 0, 0),
      bypass = await render(false, 12, -20);
    expect(bypass.response).toBeCloseTo(1, 6);
    expect(rms(bypass.samples) / rms(flat.samples)).toBeCloseTo(1, 6);
    expect(
      Math.max(...flat.samples.map((value, index) => Math.abs(value - bypass.samples[index]))),
    ).toBeLessThan(1e-6);
  });
  it('preamp provides real headroom and master volume is applied only once', async () => {
    const flat = await render(true, 0, 0),
      compensated = await render(true, 6, -6),
      quiet = await render(true, 0, 0, 0.5);
    expect(rms(compensated.samples) / rms(flat.samples)).toBeCloseTo(1, 2);
    expect(rms(quiet.samples) / rms(flat.samples)).toBeCloseTo(0.5, 5);
  });
  it('the actual analyser exposes the test signal in frequency and time domains', () => {
    const context = new RenderingAudioContext({ sampleRate: 48000, numberOfChannels: 1 });
    const chain = createAudioChain(context),
      source = context.createOscillator();
    source.frequency.value = 1000;
    source.connect(chain.preamp);
    source.start();
    context.processTo(0.25);
    const frequency = new Float32Array(chain.analyser.frequencyBinCount),
      waveform = new Float32Array(chain.analyser.fftSize);
    chain.analyser.getFloatFrequencyData(frequency);
    chain.analyser.getFloatTimeDomainData(waveform);
    const peak = (frequency.indexOf(Math.max(...frequency)) * 48000) / chain.analyser.fftSize;
    expect(peak).toBeGreaterThan(950);
    expect(peak).toBeLessThan(1050);
    expect(rms(waveform)).toBeGreaterThan(0.3);
    const bins = logBins(64, 48000, 4096);
    expect(bins).toHaveLength(64);
    expect(
      Math.max(...bins.map(([from, to]) => spectrumLevel(frequency, from, to, 1))),
    ).toBeGreaterThan(0.5);
  });
});
describe('graph and visualization lifecycle', () => {
  it('repeated track transitions reuse two element sources and one context', () => {
    let contexts = 0,
      sources = 0;
    const filters: BiquadFilterNode[] = [];
    class Context extends RenderingAudioContext {
      constructor() {
        super({ sampleRate: 48000 });
        contexts++;
      }
      createMediaElementSource() {
        sources++;
        return this.createGain();
      }
      createBiquadFilter() {
        const node = super.createBiquadFilter();
        filters.push(node);
        return node;
      }
      suspend() {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('AudioContext', Context);
    const graph = new AudioGraph(),
      elements = [
        { paused: true, volume: 0.5 },
        { paused: true, volume: 0.5 },
      ] as HTMLAudioElement[];
    for (let i = 0; i < 50; i++) graph.ensure(elements, defaultAudioPreferences(), 0.5);
    expect(contexts).toBe(1);
    expect(sources).toBe(2);
    expect(filters).toHaveLength(14);
    expect(filters.filter((n) => n.type === 'peaking').map((n) => n.frequency.value)).toEqual([
      31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
    ]);
    expect(filters.filter((n) => n.type === 'lowpass').map((n) => n.frequency.value)).toEqual([
      6000, 6000, 6000, 6000,
    ]);
    expect(graph.diagnostics().filterCount).toBe(10);
    expect(elements.every((element) => element.volume === 1)).toBe(true);
    vi.unstubAllGlobals();
  });
  it('attack and decay are time based and silence never fabricates a spectrum', () => {
    const silence = new Float32Array(2048).fill(-Infinity);
    expect(spectrumLevel(silence, 1, 100, 3)).toBe(0);
    expect(envelope(0, 1, 30, 20, 240)).toBeGreaterThan(0.7);
    expect(envelope(1, 0, 30, 20, 240)).toBeGreaterThan(0.8);
  });
});
