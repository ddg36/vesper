// Perfiles referenciales de precio de electricidad residencial por pais.
// Valores aproximados (tarifa domestica promedio, 2024) — el consumo real
// varia por franja/horario/subsidio; el usuario puede editar el precio a
// mano y esto solo sirve de punto de partida rapido.
export const PERFILES_ENERGIA = [
  { id: 'us', pais: 'Estados Unidos', moneda: 'USD', precio_kwh: 0.16 },
  { id: 'pe', pais: 'Perú', moneda: 'PEN', precio_kwh: 0.65 },
  { id: 'mx', pais: 'México', moneda: 'MXN', precio_kwh: 2.10 },
  { id: 'co', pais: 'Colombia', moneda: 'COP', precio_kwh: 750 },
  { id: 'cl', pais: 'Chile', moneda: 'CLP', precio_kwh: 150 },
  { id: 'ar', pais: 'Argentina', moneda: 'ARS', precio_kwh: 55 },
  { id: 'es', pais: 'España', moneda: 'EUR', precio_kwh: 0.18 },
  { id: 'br', pais: 'Brasil', moneda: 'BRL', precio_kwh: 0.85 },
  { id: 'custom', pais: 'Manual', moneda: 'USD', precio_kwh: 0 },
];

export function perfilPorId(id) {
  return PERFILES_ENERGIA.find(p => p.id === id) || null;
}
