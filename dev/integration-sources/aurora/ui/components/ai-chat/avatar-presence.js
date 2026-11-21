const { html } = globalThis;
const { useEffect, useRef, useState } = globalThis.preactHooks;

import { Button, Icon, Panel } from '../index.js';
import { activeTab, auroraOnline } from '../../store.js';
import { autoVoz, grabando, transcribiendo, hablando, detenerGrabacion, detenerVoz, toggleAutoVoz } from '../../modules/ai-chat/scripts/voz/voz.js';
import { avatarAsset, avatarStateLabel, createAssistantAvatarManifest, DEFAULT_ASSISTANT_AVATAR } from './avatar-manifest.js?v=v4-custom-identity';
import { assistantMood } from './avatar-state.js?v=v1-avatar-mood';
import { assistantIdentity } from './assistant-identity.js?v=v1-user-identity';

function useSignal(signal) {
  const [value, setValue] = useState(signal.value);
  useEffect(() => signal.subscribe(setValue), [signal]);
  return value;
}

function actorInitials(name = '') {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words.slice(0, 2).map(word => word[0]) : [words[0]?.slice(0, 2)])
    .filter(Boolean).join('').toUpperCase() || 'AI';
}

export function AvatarFigure({ state = 'ready', mood = null, mode = 'portrait', manifest = null }) {
  const identity = useSignal(assistantIdentity);
  const resolvedManifest = manifest || createAssistantAvatarManifest(identity);
  const currentMood = useSignal(assistantMood);
  const resolvedMood = mood || (resolvedManifest.id === DEFAULT_ASSISTANT_AVATAR.id ? currentMood : 'neutral');
  const requestedAsset = avatarAsset(resolvedManifest, state, resolvedMood);
  const [visibleAsset, setVisibleAsset] = useState(requestedAsset);

  useEffect(() => {
    if (!requestedAsset) {
      setVisibleAsset(null);
      return undefined;
    }
    if (requestedAsset === visibleAsset) return undefined;
    let cancelled = false;
    const image = new Image();
    image.src = requestedAsset;
    const reveal = () => { if (!cancelled) setVisibleAsset(requestedAsset); };
    if (image.decode) image.decode().then(reveal, reveal);
    else { image.onload = reveal; image.onerror = reveal; }
    return () => { cancelled = true; };
  }, [requestedAsset, visibleAsset]);

  return html`
    <div
      class=${`assistant-avatar-figure--${mode}${visibleAsset ? '' : ' is-abstract'}`}
      data-avatar-id=${resolvedManifest.id || 'avatar'}
      data-avatar-kind=${resolvedManifest.kind || 'assistant'}
      data-avatar-state=${state}
      data-avatar-mood=${resolvedMood}
      aria-hidden="true"
    >
      <span class=""></span>
      ${visibleAsset
        ? html`<img key=${visibleAsset} src=${visibleAsset} alt="" decoding="async" draggable="false" />`
        : html`
          <span class="">
            <${Icon} name=${resolvedManifest.icon || 'spark'} size=${34}/>
            <strong>${actorInitials(resolvedManifest.name)}</strong>
          </span>
        `}
    </div>
  `;
}

export function VoiceWave({ active = false, state = 'ready' }) {
  return html`
    <span class=${`${active ? ' is-active' : ''}`} data-wave-state=${state} aria-hidden="true">
      ${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => html`<i key=${i}></i>`)}
    </span>
  `;
}

export function AssistantLocalDock({
  state = 'ready', minimized = false, recording = false, voiceEnabled = false,
  onToggleMinimize, onClose, onMic, onVoice,
}) {
  const identity = useSignal(assistantIdentity);
  const manifest = createAssistantAvatarManifest(identity);
  const active = recording || ['listening', 'thinking', 'working', 'speaking', 'tool-use'].includes(state);
  return html`
    <${Panel} class=${`${minimized ? ' is-minimized' : ''}`}>
      <${AvatarFigure} state=${state} mode="dock" manifest=${manifest} />
      <div class="">
        <div class="">
          <strong>${identity.name}</strong>
          <span class=${`is-${state}`}><i></i>${avatarStateLabel(state)}</span>
        </div>
        ${!minimized && html`
          <div class="">
            <${VoiceWave} active=${active} state=${state} />
            <small>${recording ? 'Te escucho…' : voiceEnabled ? 'Voz automática activa' : 'IA local disponible'}</small>
          </div>
        `}
      </div>
      <div class="">
        ${!minimized && html`
          <${Button} iconOnly icon="mic" active=${recording} title=${recording ? 'Detener dictado' : `Hablar con ${identity.name}`} onClick=${onMic} />
          <${Button} iconOnly icon=${voiceEnabled ? 'volume' : 'volumeOff'} active=${voiceEnabled} title="Voz automática" onClick=${onVoice} />
        `}
        <${Button} iconOnly icon=${minimized ? 'chevronDown' : 'arrowDown'} title=${minimized ? 'Expandir presencia' : 'Minimizar presencia'} onClick=${onToggleMinimize} />
        <${Button} iconOnly icon="close" title="Ocultar presencia local" onClick=${onClose} />
      </div>
    <//>
  `;
}

function normalizeActors(actors, identity, defaultManifest) {
  const supplied = Array.isArray(actors) ? actors.filter(Boolean) : [];
  if (supplied.length) return supplied.map((actor, index) => ({
    id: actor.id || actor.manifest?.id || `actor-${index}`,
    name: actor.name || actor.manifest?.name || `Agente ${index + 1}`,
    state: actor.state || 'ready',
    mood: actor.mood || null,
    manifest: actor.manifest || defaultManifest,
  }));
  return [{ id: 'assistant', name: identity.name, state: 'ready', mood: null, manifest: defaultManifest }];
}

export function AvatarScene({ actors = [], activeSpeaker = null, responseHtml = '', userHtml = '', onHistory, onExit }) {
  const identity = useSignal(assistantIdentity);
  const defaultManifest = createAssistantAvatarManifest(identity);
  const normalized = normalizeActors(actors, identity, defaultManifest);
  const duo = normalized.length > 1;
  const activeActor = normalized.find(actor => actor.id === activeSpeaker) || normalized[0];

  return html`
    <section
      class=${`${duo ? ' is-duo' : ' is-single'}`}
      data-avatar-state=${activeActor.state}
      data-active-speaker=${activeActor.id}
      aria-label=${duo ? 'Modo Avatar Duo' : `Modo Avatar de ${activeActor.name}`}
    >
      <div class="">
        <span><${Icon} name=${duo ? 'users' : 'user'} size=${14}/> ${duo ? 'Modo Avatar · Duo' : 'Modo Avatar'}</span>
        <span class=${`is-${activeActor.state}`}><i></i>${activeActor.name} · ${avatarStateLabel(activeActor.state)}</span>
        <div class="">
          <${Button} iconOnly icon="history" title="Abrir historial" onClick=${onHistory}/>
          <${Button} iconOnly icon="close" title="Volver al chat" onClick=${onExit}/>
        </div>
      </div>

      <div class="">
        ${normalized.map((actor, index) => html`
          <article
            key=${actor.id}
            class=${`${actor.id === activeActor.id ? ' is-active' : ' is-listening'}`}
            data-actor-id=${actor.id}
            data-actor-index=${index}
            data-actor-state=${actor.state}
          >
            <${AvatarFigure}
              state=${actor.state}
              mood=${actor.mood}
              mode=${duo ? 'duo' : 'stage'}
              manifest=${actor.manifest}
            />
            <footer>
              <strong>${actor.name}</strong>
              <span class=${`is-${actor.state}`}><i></i>${avatarStateLabel(actor.state)}</span>
            </footer>
          </article>
        `)}
      </div>

      ${userHtml && html`
        <article class="" data-speaker="user">
          <header><strong>Tú</strong></header>
          <div class="prose-chat" dangerouslySetInnerHTML=${{ __html: userHtml }}></div>
        </article>
      `}

      ${responseHtml && html`
        <article class="" aria-live="polite" aria-atomic="false" data-speaker=${activeActor.id}>
          <header>
            <strong>${activeActor.name}</strong>
            <${VoiceWave} active=${['speaking', 'working', 'tool-use'].includes(activeActor.state)} state=${activeActor.state}/>
          </header>
          <div class="prose-chat" dangerouslySetInnerHTML=${{ __html: responseHtml }}></div>
        </article>
      `}
    </section>
  `;
}

export function AvatarStage({ state = 'ready', responseHtml = '', onHistory, onExit }) {
  return html`
    <${AvatarScene}
      actors=${[{ id: 'assistant', state }]}
      activeSpeaker="assistant"
      responseHtml=${responseHtml}
      onHistory=${onHistory}
      onExit=${onExit}
    />
  `;
}

export function AvatarVoiceOverlay() {
  const identity = useSignal(assistantIdentity);
  const manifest = createAssistantAvatarManifest(identity);
  const tab = useSignal(activeTab);
  const online = useSignal(auroraOnline);
  const voiceEnabled = useSignal(autoVoz);
  const recording = useSignal(grabando);
  const transcribing = useSignal(transcribiendo);
  const speaking = useSignal(hablando);
  const [minimized, setMinimized] = useState(false);
  const [position, setPosition] = useState(null);
  const dragRef = useRef(null);
  const visible = tab !== 'aiChat' && (voiceEnabled || recording || transcribing || speaking);
  const state = !online ? 'offline' : (recording || transcribing) ? 'listening' : speaking ? 'speaking' : 'ready';

  const beginDrag = event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    const card = event.currentTarget.closest('.assistant-voice-overlay');
    const rect = card.getBoundingClientRect();
    dragRef.current = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const drag = event => {
    if (!dragRef.current) return;
    const left = Math.max(8, Math.min(window.innerWidth - 190, dragRef.current.left + event.clientX - dragRef.current.x));
    const top = Math.max(8, Math.min(window.innerHeight - 100, dragRef.current.top + event.clientY - dragRef.current.y));
    setPosition({ left, top, right: 'auto', bottom: 'auto' });
  };
  const endDrag = () => { dragRef.current = null; };

  if (!visible) return null;
  return html`
    <aside class=${`${minimized ? ' is-minimized' : ''}`} style=${position || undefined} data-avatar-state=${state} aria-label=${`Presencia de voz de ${identity.name}`}>
      <div class="" onPointerDown=${beginDrag} onPointerMove=${drag} onPointerUp=${endDrag}>
        <span><${Icon} name="user" size=${14}/> ${identity.name}</span>
        <div>
          <${Button} iconOnly icon=${minimized ? 'chevronDown' : 'arrowDown'} title=${minimized ? 'Expandir' : 'Minimizar'} onClick=${() => setMinimized(v => !v)}/>
          <${Button} iconOnly icon="close" title="Desactivar voz" onClick=${() => { detenerVoz(); if (recording) detenerGrabacion(); if (voiceEnabled) toggleAutoVoz(); }}/>
        </div>
      </div>
      ${!minimized && html`
        <div class="">
          <${AvatarFigure} state=${state} mode="floating" manifest=${manifest}/>
          <div class="">
            <span class=${`is-${state}`}><i></i>${avatarStateLabel(state)}</span>
            <${VoiceWave} active=${recording || transcribing || speaking} state=${state}/>
          </div>
        </div>
      `}
    </aside>
  `;
}
