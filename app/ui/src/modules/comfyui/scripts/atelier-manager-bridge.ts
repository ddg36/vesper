// Runs only inside Vesper's scoped proxy of the original LoRA Manager.
// LoRA Manager discovers an Atelier receiver through its normal registry
// and invokes its unchanged Send to Workflow button.
(() => {
  const channel = 'vesper.atelier.lora-manager';
  const graphId = 'vesper-atelier';
  const nodeId = -2147483000;
  const nativeFetch = window.fetch.bind(window);

  function endpoint(input) {
    try {
      const url = input instanceof Request ? input.url : String(input);
      return new URL(url, location.href).pathname;
    } catch {
      return '';
    }
  }

  function isAtelierNode(ref) {
    return ref && ref.node_id === nodeId && ref.graph_id === graphId;
  }

  function jsonReply(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }

  function deliverToAtelier(payload) {
    const id = crypto.randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        window.removeEventListener('message', onAck);
        resolve(false);
      }, 8000);
      function onAck(event) {
        if (event.source !== window.parent || event.origin !== location.origin) return;
        const data = event.data;
        if (data?.channel !== channel || data.kind !== 'ack' || data.id !== id) return;
        clearTimeout(timer);
        window.removeEventListener('message', onAck);
        resolve(data.success === true);
      }
      window.addEventListener('message', onAck);
      window.parent.postMessage({
        channel, kind: 'send', id,
        lora_code: payload.lora_code,
        mode: payload.mode === 'replace' ? 'replace' : 'append',
      }, location.origin);
    });
  }

  window.fetch = async (input, init) => {
    const path = endpoint(input);
    if (path.endsWith('/api/lm/get-registry')) {
      const response = await nativeFetch(input, init);
      if (!response.ok) return response;
      let registry;
      try { registry = await response.clone().json(); }
      catch { return response; }
      if (!registry?.success || !registry.data || !registry.data.nodes) return response;
      // An actual discoverable receiver, scoped to Atelier's embedded Manager.
      // Other ComfyUI nodes remain available for the Manager's node chooser.
      registry.data.nodes[graphId + ':' + nodeId] = {
        id: nodeId, graph_id: graphId, graph_name: 'Atelier',
        unique_id: graphId + ':' + nodeId, title: 'Vesper Atelier T2I',
        type: 1, type_name: 'VesperAtelierLoraReceiver', mode: 0,
        capabilities: { supports_lora: true, has_text_widget: true,
          text_widget_connected: false, widget_names: ['text'] },
        widget_names: ['text'],
      };
      registry.data.node_count = Object.keys(registry.data.nodes).length;
      return jsonReply(registry);
    }

    if (path.endsWith('/api/lm/update-lora-code')) {
      let payload;
      try {
        payload = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      } catch {
        return nativeFetch(input, init);
      }
      const receivers = Array.isArray(payload.node_ids) ? payload.node_ids : [];
      if (!receivers.some(isAtelierNode)) return nativeFetch(input, init);
      if (typeof payload.lora_code !== 'string' || !payload.lora_code.trim()) {
        return jsonReply({ success: false, error: 'Invalid LoRA syntax' });
      }
      const regular = receivers.filter(ref => !isAtelierNode(ref));
      if (regular.length) {
        // Preserve the Manager's native node updates when Send to All is used.
        const upstream = await nativeFetch(input, {
          ...init,
          body: JSON.stringify({ ...payload, node_ids: regular }),
        });
        if (!upstream.ok) return upstream;
        const result = await upstream.clone().json().catch(() => null);
        if (!result?.success) return upstream;
      }
      const success = await deliverToAtelier(payload);
      return jsonReply({ success });
    }
    return nativeFetch(input, init);
  };
})();
