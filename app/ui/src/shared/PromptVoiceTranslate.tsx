// Voice + translation actions shared by ComfyUI prompt editors, Music,
// Prompt Builder, Scratchpad and other draft surfaces. The chat's primary
// composer is the interaction reference: left click acts, right click changes
// language/model/translation settings, with no extra dropdown arrows.
// No message or generation is sent here: this edits only the parent draft.
import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { VoiceRecorder } from '/ui/components/basics/audio/VoiceRecorder.tsx';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '/ui/components/basics/context-menu/ContextMenu.tsx';
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioItem, DropdownMenuSeparator } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { toast } from '/ui/components/basics/sonner/Sonner.tsx';
import { useDictation } from './dictation.ts';
import { currentLang, t } from '../i18n';
import './prompt-voice-translate.css';

type Language = 'en' | 'es';
function defaultTarget(): Language {
  try { return localStorage.getItem('vesper:translate:target') === 'es' ? 'es' : 'en'; }
  catch { return 'en'; }
}

export function PromptVoiceTranslate({ value, onChange, onSend, inlineRecorder = false }: {
  value: string;
  onChange: (value: string) => void;
  onSend?: () => void;
  inlineRecorder?: boolean;
}) {
  const latest = useRef(value);
  latest.current = value;
  const [target, setTarget] = useState<Language>(defaultTarget);
  const [busy, setBusy] = useState(false);
  const [original, setOriginal] = useState<string | null>(null);
  const sendAfterDictation = useRef(false);
  const dictation = useDictation(text => {
    onChange(latest.current ? latest.current.replace(/\s+$/, '') + ' ' + text : text);
    if (sendAfterDictation.current && onSend) {
      sendAfterDictation.current = false;
      window.setTimeout(onSend, 0);
    }
  }, currentLang(), { preferRecorded: true });

  const chooseTarget = (next: Language) => {
    setTarget(next);
    try { localStorage.setItem('vesper:translate:target', next); } catch {}
  };
  const translate = async () => {
    const snapshot = latest.current;
    if (!snapshot.trim() || busy) return;
    setBusy(true);
    try {
      const response = await fetch('/api/ai-chat/voice/translate', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: snapshot, source: target === 'en' ? 'es' : 'en', target }),
      });
      if (!response.ok) throw new Error('Translation failed');
      const result = await response.json();
      if (typeof result.text !== 'string' || !result.text.trim()) throw new Error('Empty translation');
      if (latest.current !== snapshot) return;
      setOriginal(snapshot);
      onChange(result.text);
    } catch {
      toast.error(t('chat.translation_failed'));
    } finally {
      setBusy(false);
    }
  };

  const voiceTitle = dictation.error || (
    dictation.phase === 'preparing' ? t('chat.voice_preparing') :
    dictation.phase === 'transcribing' ? t('chat.voice_transcribing') :
    dictation.listening ? t('chat.voice_stop_transcribe') : t('chat.voice_start')
  );

  return <>
    <Row gap={1} align="center" className="vesper-prompt-speech-controls">
      <ContextMenu>
        <ContextMenuTrigger>
          <Button iconOnly size="sm" variant="ghost" icon="languages"
            aria-haspopup="menu" aria-disabled={busy || !value.trim()}
            title={(busy ? t('chat.translation_busy') : t('chat.translation_to', {
              language: t(target === 'en' ? 'chat.voice_language_en' : 'chat.voice_language_es'),
            })) + ' · ' + t('chat.context_options')}
            onClick={() => { void translate(); }} />
        </ContextMenuTrigger>
        <ContextMenuContent>
          <DropdownMenuLabel>{t('chat.translation_local')}</DropdownMenuLabel>
          <DropdownMenuRadioItem checked={target === 'en'} onClick={() => chooseTarget('en')}>
            {t('chat.translation_es_en')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem checked={target === 'es'} onClick={() => chooseTarget('es')}>
            {t('chat.translation_en_es')}
          </DropdownMenuRadioItem>
          {original !== null && <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => { onChange(original); setOriginal(null); }}>
              {t('chat.translation_restore')}
            </DropdownMenuItem>
          </>}
        </ContextMenuContent>
      </ContextMenu>
      <ContextMenu>
        <ContextMenuTrigger>
          <Toggle className="vesper-dictation" pressed={dictation.listening}
            disabled={!dictation.supported || dictation.phase === 'transcribing'}
            aria-haspopup="menu"
            title={voiceTitle + ' · ' + t('chat.context_options')}
            aria-label={voiceTitle + ' · ' + dictation.language}
            onPressedChange={() => { void dictation.toggle(); }}>
            {dictation.preparing ? <Spinner size={16} /> : <Icon name="mic" size={16} />}
          </Toggle>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <DropdownMenuLabel>{t('chat.voice_language_select')}</DropdownMenuLabel>
          <DropdownMenuRadioItem checked={dictation.language === 'es-ES'}
            onClick={() => dictation.selectLanguage('es-ES')}>
            {t('chat.voice_language_es')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem checked={dictation.language === 'en-US'}
            onClick={() => dictation.selectLanguage('en-US')}>
            {t('chat.voice_language_en')}
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('chat.voice_model_select')}</DropdownMenuLabel>
          <DropdownMenuRadioItem checked={dictation.profile === 'accurate'}
            onClick={() => dictation.selectProfile('accurate')}>
            {t('chat.voice_model_accurate', { model: dictation.language === 'es-ES' ? 'Small' : 'Medium' })}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem checked={dictation.profile === 'fast'}
            onClick={() => dictation.selectProfile('fast')}>
            {t('chat.voice_model_fast')}
          </DropdownMenuRadioItem>
          {dictation.canRetry && <>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon="refresh" onClick={() => { void dictation.retry(); }}>
              {t('chat.pending.retry_audio')}
            </DropdownMenuItem>
          </>}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('chat.voice_local_hint')}</DropdownMenuLabel>
        </ContextMenuContent>
      </ContextMenu>
      {busy && <Spinner size={14} />}
    </Row>
    {dictation.phase !== 'idle' && <div className={inlineRecorder ? 'vesper-note-recording' : 'vesper-prompt-recording-overlay'}>
      <VoiceRecorder phase={dictation.phase} wave={dictation.wave}
        onStop={dictation.stop} onCancel={() => { sendAfterDictation.current = false; dictation.cancel(); }}
        onSend={onSend ? () => { sendAfterDictation.current = true; dictation.stop(); } : undefined}
        sendLabel={t('chat.send')}
        preparingLabel={t('chat.voice_preparing')} transcribingLabel={t('chat.voice_transcribing')}
        doneLabel={t('chat.voice_done')} stopLabel={t('chat.voice_stop_transcribe')}
        cancelLabel={t('chat.voice_cancel')} />
    </div>}
  </>;
}
