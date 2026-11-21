// Browser captures only voice-active PCM; every consumer sends the trimmed WAV
// to Vesper's local Rust/Moonshine backend. No browser speech recognition.
import { useEffect, useRef, useState } from 'preact/hooks';
import { toast } from '/ui/components/basics/sonner/Sonner.tsx';
import { startVoiceCapture, MAX_VOICE_RECORDING_MS, type VoiceCapture } from '/ui/components/basics/audio/voiceCapture.ts';
import { t } from '../i18n';
import { ensureLocalVoiceReady, voiceStartError } from './dictationPreflight.ts';
import { transcribeSavedRecording, type SavedRecording } from './dictationAudio.ts';

export type DictationPhase = 'idle' | 'preparing' | 'listening' | 'transcribing' | 'done';
const STORAGE_KEY = 'vesper:dictation:language';
const PROFILE_KEY = 'vesper:dictation:profile';
const MODEL_PREPARE_TIMEOUT_MS = 15 * 60_000;
const LANGUAGES = ['es-ES', 'en-US'] as const;
const EMPTY_WAVE = Array<number>(47).fill(0);

export const speechLang = (lang: string, browser = globalThis.navigator?.language ?? '') =>
  browser.toLowerCase().startsWith(lang.toLowerCase()) ? browser :
  lang.toLowerCase().startsWith('es') ? 'es-ES' :
  lang.toLowerCase().startsWith('en') ? 'en-US' : lang;

const savedLanguage = (lang: string): string => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && LANGUAGES.includes(saved as any)) return saved;
  } catch {}
  return speechLang(lang);
};

export function useDictation(
  onPhrase: (text: string) => void,
  lang: string,
  _options: { preferRecorded?: boolean } = {},
) {
  const [phase, setPhase] = useState<DictationPhase>('idle');
  const [language, setLanguageState] = useState(() => savedLanguage(lang));
  const [profile, setProfileState] = useState<'accurate' | 'fast'>(() => {
    try { return localStorage.getItem(PROFILE_KEY) === 'fast' ? 'fast' : 'accurate'; }
    catch { return 'accurate'; }
  });
  const [error, setError] = useState<string | null>(null);
  const mode = 'recorded' as const;
  const [model, setModel] = useState<string | null>(null);
  const [wave, setWave] = useState<number[]>(EMPTY_WAVE);
  const phaseRef = useRef<DictationPhase>('idle');
  const generation = useRef(0);
  const captureRef = useRef<VoiceCapture | null>(null);
  // Keep the original WAV in memory after any inference failure for retry.
  const savedAudio = useRef<SavedRecording | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const request = useRef<AbortController | null>(null);
  const limit = useRef<number | null>(null);
  const completed = useRef<number | null>(null);
  const callback = useRef(onPhrase);
  callback.current = onPhrase;

  const updatePhase = (value: DictationPhase) => { phaseRef.current = value; setPhase(value); };
  const clearTimers = () => {
    if (limit.current !== null) window.clearTimeout(limit.current);
    if (completed.current !== null) window.clearTimeout(completed.current);
    limit.current = completed.current = null;
  };
  const release = () => {
    clearTimers();
    request.current?.abort();
    request.current = null;
    captureRef.current?.cancel();
    captureRef.current = null;
  };
  const cancel = () => {
    generation.current += 1;
    savedAudio.current = null;
    setCanRetry(false);
    release();
    updatePhase('idle');
    setWave(EMPTY_WAVE);
    setError(null);
  };
  useEffect(() => () => {
    generation.current += 1;
    savedAudio.current = null;
    release();
  }, []);

  const fail = (code: string) => {
    const key = 'chat.voice_error_' + code.replace(/[^a-z-]/g, '');
    const message = t(key) === key ? t('chat.voice_error_generic') : t(key);
    setError(message);
    toast.error(t(code.startsWith('transcribe') || code === 'no-speech'
      ? 'chat.voice_error_transcription_title' : 'chat.voice_error_title'),
      { description: message, duration: 7000 });
    updatePhase('idle');
  };
  const selectLanguage = (next: string) => {
    if (!LANGUAGES.includes(next as any) || next === language) return;
    // Keep failed WAV audio when correcting the language: retry without speaking again.
    if (phaseRef.current === 'idle' && savedAudio.current) {
      savedAudio.current = { ...savedAudio.current, locale: next };
      setError(null);
    } else cancel();
    setModel(null);
    setLanguageState(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch {}
  };
  const selectProfile = (next: 'accurate' | 'fast') => {
    if (next === profile) return;
    // Same recording can be retried with a different Moonshine model size.
    if (phaseRef.current === 'idle' && savedAudio.current) {
      savedAudio.current = { ...savedAudio.current, profile: next };
      setError(null);
    } else cancel();
    setModel(null);
    setProfileState(next);
    try { localStorage.setItem(PROFILE_KEY, next); } catch {}
  };
  // Shared by the first attempt and Retry: never discard the WAV until success
  // or explicit Cancel. A failing HTTP request must not cost another recording.
  const transcribeAudio = async (id: number, audio: SavedRecording) => {
    if (id !== generation.current) return;
    updatePhase('transcribing');
    const controller = new AbortController();
    request.current = controller;
    try {
      const text = await transcribeSavedRecording(audio, controller.signal);
      if (id !== generation.current) return;
      if (!text) { fail('no-speech'); return; }
      savedAudio.current = null;
      setCanRetry(false);
      callback.current(text);
      updatePhase('done');
      completed.current = window.setTimeout(() => {
        if (id === generation.current) updatePhase('idle');
        completed.current = null;
      }, 850);
    } catch (cause) {
      if (id !== generation.current || controller.signal.aborted) return;
      const code = cause instanceof Error ? cause.message : 'voice.transcribe_failed';
      fail(code.startsWith('voice.') ? code.slice(6).replace(/_/g, '-') : 'transcribe-failed');
    } finally {
      if (request.current === controller) request.current = null;
    }
  };
  const finishRecording = async (id: number, locale: string) => {
    if (id !== generation.current || !captureRef.current) return;
    const capture = captureRef.current;
    captureRef.current = null;
    if (limit.current !== null) window.clearTimeout(limit.current);
    limit.current = null;
    const blob = capture.stop();
    if (id !== generation.current) return;
    if (!blob) { fail('no-speech'); return; }
    const audio = { blob, locale, profile };
    savedAudio.current = audio;
    setCanRetry(true);
    await transcribeAudio(id, audio);
  };
  const retry = (): boolean => {
    if (phaseRef.current !== 'idle' || !savedAudio.current) return false;
    const id = ++generation.current;
    const audio = savedAudio.current;
    setError(null);
    setModel(null); // Old model may differ from the newly selected profile.
    updatePhase('preparing');
    void (async () => {
      const controller = new AbortController();
      request.current = controller;
      const timeout = window.setTimeout(() => controller.abort(), MODEL_PREPARE_TIMEOUT_MS);
      try {
        // Resolve the actual model for this recording and profile before
        // displaying 'Transcribing'. Keep the saved WAV on any failure.
        const ready = await ensureLocalVoiceReady(audio.locale, audio.profile, controller.signal);
        if (id !== generation.current) return;
        setModel(ready.model);
      } catch (cause) {
        if (id === generation.current) fail(voiceStartError(cause));
        return;
      } finally {
        window.clearTimeout(timeout);
        if (request.current === controller) request.current = null;
      }
      if (id === generation.current) await transcribeAudio(id, audio);
    })();
    return true;
  };

  const startRecorded = async (id: number, locale: string) => {
    setModel(null);
    setWave(EMPTY_WAVE);
    // A denied browser permission can be detected without even starting the engine.
    // Unsupported Permissions API implementations simply fall back to getUserMedia.
    const permission = await navigator.permissions?.query?.({ name: 'microphone' as PermissionName }).catch(() => null);
    if (id !== generation.current) return;
    if (permission?.state === 'denied') {
      throw Object.assign(new Error('Microphone permission denied'), { name: 'NotAllowedError' });
    }
    // Check the selected local language engine BEFORE requesting the mic.
    // No recording may start if Moonshine cannot load or run its inference.
    const controller = new AbortController();
    request.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), MODEL_PREPARE_TIMEOUT_MS);
    try {
      const ready = await ensureLocalVoiceReady(locale, profile, controller.signal);
      if (id === generation.current) setModel(ready.model);
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) request.current = null;
    }
    if (id !== generation.current) return;
    let lastUpdate = 0;
    const capture = await startVoiceCapture((level, speaking) => {
      if (id !== generation.current) return;
      const now = performance.now();
      if (now - lastUpdate < 60) return;
      lastUpdate = now;
      const active = speaking ? Math.max(0.1, level) : Math.min(0.09, level);
      setWave(values => [...values.slice(1), active]);
    }, () => {
      if (id === generation.current) void finishRecording(id, locale);
    });
    if (id !== generation.current) { capture.cancel(); return; }
    captureRef.current = capture;
    savedAudio.current = null;
    setCanRetry(false);
    updatePhase('listening');
    // The language engine has already passed preflight; recording now is safe.
    limit.current = window.setTimeout(() => { void finishRecording(id, locale); }, MAX_VOICE_RECORDING_MS);
  };

  const stop = () => {
    const id = generation.current;
    if (captureRef.current) {
      void finishRecording(id, language);
    } else if (phaseRef.current === 'preparing') {
      cancel();
    }
  };
  const toggle = async () => {
    if (phaseRef.current === 'listening') { stop(); return; }
    if (phaseRef.current !== 'idle' && phaseRef.current !== 'done') { cancel(); return; }
    if (phaseRef.current === 'done') { clearTimers(); updatePhase('idle'); }
    const id = ++generation.current;
    setError(null);
    updatePhase('preparing');
    try {
      await startRecorded(id, language);
    } catch (cause) {
      if (id !== generation.current) return;
      release();
      generation.current += 1;
      fail(voiceStartError(cause));
    }
  };
  return {
    supported: !!(globalThis.navigator?.mediaDevices?.getUserMedia &&
      (globalThis as any).AudioContext),
    listening: phase === 'listening',
    preparing: phase === 'preparing' || phase === 'transcribing',
    phase, mode, language, profile, model, selectLanguage, selectProfile, error, toggle, stop, cancel, retry, canRetry, wave,
  };
}
