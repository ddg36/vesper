import assert from 'node:assert/strict';
import { test } from 'node:test';
import { videoCropRect, clampVideoRange, storyboardTimes, recordVideoClip } from './video-tools.ts';

test('source-resolution capture keeps original dimensions', () => {
  assert.deepEqual(videoCropRect(1920, 1080, 'original'),
    { x: 0, y: 0, width: 1920, height: 1080 });
});
test('vertical and square framing are centered', () => {
  assert.deepEqual(videoCropRect(1920, 1080, '9:16'),
    { x: 656, y: 0, width: 608, height: 1080 });
  assert.deepEqual(videoCropRect(1920, 1080, '1:1'),
    { x: 420, y: 0, width: 1080, height: 1080 });
});
test('horizontal crop works for vertical footage', () => {
  assert.deepEqual(videoCropRect(1080, 1920, '16:9'),
    { x: 0, y: 656, width: 1080, height: 608 });
});
test('storyboard selection samples the marked range and stays before video end', () => {
  assert.deepEqual(storyboardTimes(2, 10, 12, 3), [2, 6, 10]);
  assert.deepEqual(storyboardTimes(0, 10, 10, 3), [0, 4.99, 9.98]);
  assert.throws(() => storyboardTimes(0, 10, 0, 4), /Carga/);
  assert.throws(() => storyboardTimes(0, 10, 10, 10), /Cantidad/);
});
test('invalid dimensions are rejected', () => {
  assert.throws(() => videoCropRect(0, 1080, 'original'), /dimensiones/);
});
test('trim range clamps to duration, enforces min duration and max 30 s', () => {
  assert.deepEqual(clampVideoRange(-4, 50, 10), { from: 0, to: 10 });
  assert.deepEqual(clampVideoRange(2, 6, 10), { from: 2, to: 6 });
  assert.throws(() => clampVideoRange(2, 2.1, 10), /0,25/);
  assert.throws(() => clampVideoRange(0, 31, 80), /30 segundos/);
  assert.throws(() => clampVideoRange(0, 1, 0), /cargue/);
});

test('an in-progress export stops polling and releases media when its tab is hidden', async () => {
  const saved = {
    document: globalThis.document,
    canvas: globalThis.HTMLCanvasElement,
    recorder: globalThis.MediaRecorder,
    interval: globalThis.setInterval,
    clear: globalThis.clearInterval,
  };
  const listeners = new Map<string, Set<() => void>>();
  let timerStarted = false;
  let timerCleared = false;
  let tracksStopped = false;
  let videoRemoved = false;
  const video = {
    readyState: 3, duration: 3, videoWidth: 640, videoHeight: 360, currentTime: 0,
    src: '', preload: '', playsInline: false, muted: false, style: { cssText: '' },
    pause() {}, async play() {}, load() {}, removeAttribute() {},
    remove() { videoRemoved = true; },
  };
  const stream = {
    getAudioTracks: () => [],
    addTrack() {},
    getTracks: () => [{ stop: () => { tracksStopped = true; } }],
  };
  class FakeCanvas {
    width = 0;
    height = 0;
    getContext() { return { drawImage() {} }; }
    captureStream() { return stream; }
  }
  class FakeRecorder {
    static isTypeSupported() { return true; }
    state = 'inactive';
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onerror: (() => void) | null = null;
    onstop: (() => void) | null = null;
    constructor(_media: MediaStream, _options: MediaRecorderOptions) {}
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; this.onstop?.(); }
  }
  const documentStub = {
    visibilityState: 'visible',
    body: { appendChild() {} },
    createElement: (name: string) => name === 'video' ? video : new FakeCanvas(),
    addEventListener: (name: string, callback: () => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(callback);
    },
    removeEventListener: (name: string, callback: () => void) => listeners.get(name)?.delete(callback),
  };

  try {
    globalThis.document = documentStub as unknown as Document;
    globalThis.HTMLCanvasElement = FakeCanvas as unknown as typeof HTMLCanvasElement;
    globalThis.MediaRecorder = FakeRecorder as unknown as typeof MediaRecorder;
    globalThis.setInterval = (() => { timerStarted = true; return 42; }) as unknown as typeof setInterval;
    globalThis.clearInterval = (() => { timerCleared = true; }) as typeof clearInterval;

    const exporting = recordVideoClip('http://127.0.0.1/video', 0, 1, 'original');
    for (let n = 0; n < 10 && !timerStarted; n++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(timerStarted, true, 'recording started the progress loop');
    assert.equal(listeners.get('visibilitychange')?.size, 1, 'recording watches visibility');

    documentStub.visibilityState = 'hidden';
    for (const callback of [...(listeners.get('visibilitychange') ?? [])]) callback();
    await assert.rejects(exporting, /pestaña Cinema visible/);

    assert.equal(timerCleared, true, 'the interval was cleared');
    assert.equal(listeners.get('visibilitychange')?.size, 0, 'the visibility listener was removed');
    assert.equal(tracksStopped, true, 'the capture stream was released');
    assert.equal(videoRemoved, true, 'the detached video was removed');
  } finally {
    globalThis.document = saved.document;
    globalThis.HTMLCanvasElement = saved.canvas;
    globalThis.MediaRecorder = saved.recorder;
    globalThis.setInterval = saved.interval;
    globalThis.clearInterval = saved.clear;
  }
});
