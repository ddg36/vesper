const html = (...args) => globalThis.html(...args);
const { useCallback, useEffect, useRef, useState } = globalThis.preactHooks;

import { Local as AIChat } from '../../../ai-chat/view/ai-chat.js?v=v39-tool-approval';
import { chats, chatActualId, cargarChats, crearChat } from '../../../ai-chat/scripts/chat/historial.js';

function hasChat(id) {
  if (id == null) return false;
  return chats.value.some(chat => String(chat.id) === String(id));
}


function chatName(id) {
  const chat = chats.value.find(item => String(item.id) === String(id));
  return String(chat?.nombre || '').trim();
}

function claimedByOther(instances, instanceId, chatId) {
  if (chatId == null) return false;
  return instances.some(item => item.id !== instanceId && String(item.state?.chatId ?? '') === String(chatId));
}

export default function AIChatHomeModule({ instance, active = false, services }) {
  const [binding, setBinding] = useState('');
  const switchToken = useRef(0);
  const instanceId = String(instance?.id || '');
  const desiredChatId = instance?.state?.chatId ?? null;

  const publishToolbar = useCallback(descriptor => {
    if (!active || !services.setContextToolbar) return;
    services.setContextToolbar(descriptor ? {
      ...descriptor, moduleId: 'ai-chat', instanceId,
    } : null);
  }, [active, instanceId, services.setContextToolbar]);

  useEffect(() => {
    if (active) return;
    services.setContextToolbar?.(null);
  }, [active, services.setContextToolbar]);

  useEffect(() => {
    if (!active || !instanceId) return;
    const token = ++switchToken.current;
    let cancelled = false;

    (async () => {
      await cargarChats();
      if (cancelled || token !== switchToken.current) return;

      const allInstances = services.instanceManager?.list?.('ai-chat') || [];
      let target = desiredChatId;
      if (!hasChat(target)) {
        const current = chatActualId.value;
        if (hasChat(current) && !claimedByOther(allInstances, instanceId, current)) {
          target = current;
        } else {
          const created = await crearChat('Chat sin nombre');
          target = created?.id ?? null;
        }
        if (target != null) services.patchInstanceState?.(instanceId, { chatId: target });
      }

      if (cancelled || token !== switchToken.current || target == null) return;
      if (String(chatActualId.value ?? '') !== String(target)) chatActualId.value = target;
      setBinding(String(target));
      const title = chatName(target);
      if (title) services.patchInstanceState?.(instanceId, { chatTitle: title });
    })().catch(error => services.setNotice?.(error?.message || 'No se pudo restaurar la conversación'));

    return () => { cancelled = true; };
  }, [active, instanceId, desiredChatId]);

  useEffect(() => {
    if (!active || !instanceId) return;
    return chatActualId.subscribe(id => {
      if (id == null) return;
      setBinding(String(id));
      const current = services.instanceManager?.get?.(instanceId);
      const title = chatName(id);
      const patch = {};
      if (String(current?.state?.chatId ?? '') !== String(id)) patch.chatId = id;
      if (title && current?.state?.chatTitle !== title) patch.chatTitle = title;
      if (Object.keys(patch).length) services.patchInstanceState?.(instanceId, patch);
    });
  }, [active, instanceId]);

  useEffect(() => {
    if (!active || !instanceId) return;
    return chats.subscribe(items => {
      const id = chatActualId.value;
      if (id == null) return;
      const title = String(items.find(item => String(item.id) === String(id))?.nombre || '').trim();
      if (!title) return;
      const current = services.instanceManager?.get?.(instanceId);
      if (current?.state?.chatTitle !== title) services.patchInstanceState?.(instanceId, { chatTitle: title });
    });
  }, [active, instanceId]);

  return html`
    <div class="" data-home-chat-instance=${instanceId} data-home-chat-id=${binding || desiredChatId || ''}>
      <${AIChat} active=${active} homeEmbedded=${true} onHomeToolbarChange=${publishToolbar}/>
    </div>
  `;
}
