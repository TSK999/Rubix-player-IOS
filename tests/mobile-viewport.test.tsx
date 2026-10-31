// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installMobileViewport } from '../src/mobile/viewport';

let app: HTMLDivElement;
let input: HTMLInputElement;
let content: HTMLElement;
let viewport: EventTarget & { height: number; scale: number };
let fullHeight: number;
let stop: () => void;
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
const override = () => document.documentElement.style.getPropertyValue('--rubix-keyboard-height');
function frame() {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(0));
}
function resize(height: number) {
  viewport.height = height;
  viewport.dispatchEvent(new Event('resize'));
  frame();
}
function openKeyboard() {
  input.focus();
  resize(480);
  expect(override()).toBe('480px');
}

beforeEach(() => {
  vi.useFakeTimers();
  frames = new Map();
  nextFrame = 0;
  fullHeight = 844;
  viewport = Object.assign(new EventTarget(), { height: 844, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    frames.delete(id);
  });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const getRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('mobile-viewport-probe')
      ? ({ height: fullHeight } as DOMRect)
      : getRect.call(this);
  });
  app = document.createElement('div');
  app.innerHTML =
    '<main class="mobile-content"><input aria-label="Search music"><input aria-label="Other field"></main><button>Home</button>';
  document.body.append(app);
  input = app.querySelector('input')!;
  content = app.querySelector('main')!;
  stop = installMobileViewport(app);
  frame();
});
afterEach(() => {
  stop();
  app.remove();
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('restores the full CSS viewport on blur even while WebKit still reports keyboard height', () => {
  openKeyboard();
  document.documentElement.scrollTop = 72;
  document.body.scrollTop = 72;
  content.scrollTop = 280;
  input.blur();
  frame();
  expect(viewport.height).toBe(480);
  expect(override()).toBe('');
  expect(document.documentElement.scrollTop).toBe(0);
  expect(document.body.scrollTop).toBe(0);
  expect(content.scrollTop).toBe(280);
  expect(window.scrollTo).toHaveBeenCalledWith({ left: 0, top: 0, behavior: 'instant' });
  // A late stale resize must not shrink Home again after navigation/dismissal.
  resize(480);
  expect(override()).toBe('');
});

it('clears a late document offset after the keyboard closing animation', () => {
  openKeyboard();
  input.blur();
  frame();
  document.documentElement.scrollTop = 59;
  document.body.scrollTop = 59;
  vi.advanceTimersByTime(700);
  frame();
  expect(document.documentElement.scrollTop).toBe(0);
  expect(document.body.scrollTop).toBe(0);
  expect(override()).toBe('');
  expect(vi.getTimerCount()).toBe(0);
  expect(frames.size).toBe(0);
});

it('detects keyboard dismissal from viewport growth even when the input retains focus', () => {
  openKeyboard();
  document.documentElement.scrollTop = 80;
  resize(844);
  expect(document.activeElement).toBe(input);
  expect(override()).toBe('');
  expect(document.documentElement.scrollTop).toBe(0);
  // It can open again without creating another controller or remounting playback.
  resize(480);
  expect(override()).toBe('480px');
});

it('reads dimensions on the animation frame rather than the early WebKit resize event', () => {
  openKeyboard();
  viewport.dispatchEvent(new Event('resize'));
  expect(override()).toBe('480px');
  viewport.height = 844;
  frame();
  expect(override()).toBe('');
});

it('keeps the usable keyboard height when moving between editable fields', () => {
  openKeyboard();
  app.querySelectorAll('input')[1].focus();
  frame();
  expect(override()).toBe('480px');
});

it('also restores after editing a playlist dialog rendered outside the shell', () => {
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  const name = document.createElement('input');
  dialog.append(name);
  document.body.append(dialog);
  try {
    name.focus();
    resize(480);
    expect(override()).toBe('480px');
    name.blur();
    frame();
    expect(override()).toBe('');
  } finally {
    dialog.remove();
  }
});

it('dismisses the keyboard when tapping navigation, but preserves the results scroll', () => {
  openKeyboard();
  content.scrollTop = 130;
  app.querySelector('button')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  frame();
  expect(document.activeElement).not.toBe(input);
  expect(override()).toBe('');
  expect(content.scrollTop).toBe(130);
});

it('respects pinch zoom and ignores a smaller viewport without an editable field', () => {
  resize(480);
  expect(override()).toBe('');
  input.focus();
  viewport.scale = 1.5;
  resize(480);
  document.documentElement.scrollTop = 60;
  viewport.dispatchEvent(new Event('scroll'));
  frame();
  expect(override()).toBe('');
  expect(document.documentElement.scrollTop).toBe(60);
});

it('uses the new orientation and restores again after returning from the background', () => {
  openKeyboard();
  fullHeight = 390;
  viewport.height = 230;
  window.dispatchEvent(new Event('orientationchange'));
  frame();
  expect(override()).toBe('230px');
  input.blur();
  viewport.height = 390;
  window.dispatchEvent(new Event('pageshow'));
  frame();
  expect(override()).toBe('');
  document.documentElement.scrollTop = 64;
  document.dispatchEvent(new Event('visibilitychange'));
  frame();
  expect(document.documentElement.scrollTop).toBe(0);
});

it('removes listeners, pending work and sizing overrides on teardown', () => {
  openKeyboard();
  stop();
  expect(override()).toBe('');
  expect(document.querySelector('.mobile-viewport-probe')).toBeNull();
  resize(300);
  input.blur();
  input.focus();
  vi.advanceTimersByTime(1000);
  frame();
  expect(override()).toBe('');
  expect(vi.getTimerCount()).toBe(0);
  expect(frames.size).toBe(0);
});

it('keeps the CSS fallback usable when VisualViewport is unavailable', () => {
  stop();
  vi.stubGlobal('visualViewport', undefined);
  stop = installMobileViewport(app);
  input.focus();
  input.blur();
  expect(override()).toBe('');
  expect(document.querySelector('.mobile-viewport-probe')).toBeNull();
});
