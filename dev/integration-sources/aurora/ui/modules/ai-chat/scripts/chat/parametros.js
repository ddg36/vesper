import { signal } from '../../../../store.js';
import { BASE, hdrs } from '../../../../components/shared/api.js';
import { scopeUIKey } from '../../../../components/shared/workspace-scope.js';

export const modeloSeleccionado = signal('');

export async function cargarModelo() {
  try {
    const res = await fetch(`${BASE}/db/ajustes/${scopeUIKey('local_modelo')}`, { headers: hdrs() });
    if (res.ok) {
      const data = await res.json();
      if (data.valor && !modeloSeleccionado.value) modeloSeleccionado.value = data.valor;
    }
  } catch {}
}

export async function guardarModelo(modelo) {
  modeloSeleccionado.value = modelo;
  try {
    await fetch(`${BASE}/db/ajustes/${scopeUIKey('local_modelo')}`, {
      method: 'PUT',
      headers: hdrs(),
      body: JSON.stringify({ valor: modelo }),
    });
  } catch {}
}
