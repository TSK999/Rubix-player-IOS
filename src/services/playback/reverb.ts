import type { AudioPreferences } from '../../types/audio';

const TIMES = [0.0297, 0.0371, 0.0411, 0.0437];
const peakCurve = Float32Array.from({ length: 4097 }, (_, i) => {
  const x = i / 2048 - 1,
    a = Math.abs(x);
  return Math.sign(x) * (a <= 0.8 ? a : 0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18));
});
/** Four damped feedback combs. One fixed wet/dry sum, with no extra source or output. */
export function createReverb(context: BaseAudioContext) {
  const input = context.createGain(),
    dry = context.createGain(),
    inlet = context.createGain(),
    wet = context.createGain(),
    sum = context.createGain();
  const shaper = context.createWaveShaper();
  shaper.oversample = 'none';
  inlet.gain.value = 0;
  wet.gain.value = 0;
  dry.gain.value = 1;
  input.connect(dry);
  dry.connect(sum);
  input.connect(inlet);
  wet.connect(sum);
  sum.connect(shaper);
  const combs = TIMES.map((time) => {
    const delay = context.createDelay(0.25),
      damping = context.createBiquadFilter(),
      feedback = context.createGain(),
      level = context.createGain();
    delay.delayTime.value = time;
    damping.type = 'lowpass';
    damping.frequency.value = Math.min(6000, context.sampleRate * 0.4);
    damping.Q.value = 0.5;
    feedback.gain.value = 0;
    level.gain.value = 0.25;
    inlet.connect(delay);
    delay.connect(damping);
    damping.connect(feedback);
    feedback.connect(delay);
    delay.connect(level);
    level.connect(wet);
    return { delay, damping, feedback, level };
  });
  return { input, dry, inlet, wet, combs, output: shaper, enabled: false, preset: '' };
}
export type Reverb = ReturnType<typeof createReverb>;
export function configureReverb(
  reverb: Reverb,
  settings: Pick<AudioPreferences, 'reverbEnabled' | 'reverbMix' | 'reverbPreset'>,
  set = (p: AudioParam, v: number) => {
    p.value = v;
  },
) {
  const enabled = settings.reverbEnabled,
    mix = Math.max(0, Math.min(100, settings.reverbMix)) / 100;
  set(reverb.inlet.gain, enabled ? 1 : 0);
  set(reverb.dry.gain, enabled ? Math.SQRT1_2 * (1 - mix) : 1);
  set(reverb.wet.gain, enabled ? Math.SQRT1_2 * mix : 0);
  if (reverb.enabled !== enabled) {
    reverb.output.curve = enabled ? peakCurve : null;
    reverb.enabled = enabled;
  }
  if (reverb.preset !== settings.reverbPreset) {
    const ambient = settings.reverbPreset === 'ambient',
      decay = ambient ? 1.9 : 0.45;
    reverb.combs.forEach((comb, i) => {
      const time = TIMES[i] * (ambient ? 1.8 : 1),
        feedback = Math.min(0.88, Math.pow(10, (-3 * time) / decay));
      set(comb.delay.delayTime, time);
      set(comb.feedback.gain, feedback);
      set(comb.damping.frequency, ambient ? 3500 : 6000);
      // Normalize the feedback sum; the soft ceiling also bounds boosted EQ input.
      set(comb.level.gain, (1 - feedback) / reverb.combs.length);
    });
    reverb.preset = settings.reverbPreset;
  }
}
