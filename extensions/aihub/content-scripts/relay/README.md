# Relays de Vesper — intención antes que implementación

> Lee este documento antes de modificar `relay/` o `vigilia/`.

## La idea simple

Vesper permite que un chat web normal —ChatGPT, Gemini, Claude u otro— actúe
como agente sobre la máquina real del usuario.

El modelo escribe una solicitud de tool en su respuesta. Vesper la detecta
cuando ese turno termina, la ejecuta mediante sus tools/Pi, devuelve el
resultado al mismo chat y permite que el modelo continúe. Todo el código de
esta carpeta existe únicamente para proteger ese ciclo simple.

```text
chat web genera tool
→ termina SU turno
→ Vesper lee sólo ese turno nuevo
→ ejecuta una vez en la máquina real
→ inserta el resultado completo en ESE mismo chat
→ activa Send una vez
→ el chat continúa
```

No confundas la cantidad de código con la intención. Selectores, lifecycle,
serialización, idempotencia y recuperación existen para conservar ese flujo
cuando los proveedores cambian su DOM o virtualizan conversaciones.

## Dos capas, una responsabilidad cada una

### Provider Adapter (`relay/providers/`)

Conoce el DOM particular de un proveedor:

- dónde están sus turnos, composer, Send y Stop;
- cómo serializar fielmente markdown y code blocks;
- cómo insertar texto en su editor real (ProseMirror, Quill, textarea, etc.);
- qué señal confirma inicio y final de generación;
- cuáles son sus límites reales de tamaño.

El adapter no decide qué tool ejecutar ni deduplica solicitudes.

### Vigilia (`../vigilia/`)

Orquesta el ciclo agéntico común:

- Stop ON arma un ciclo nuevo y toma una marca temporal barata;
- durante streaming no lee texto ni busca JSON;
- la señal final consume sólo el turno nacido en ese ciclo;
- la tool se ejecuta una vez dentro de ese ciclo;
- el resultado completo se adopta en el composer antes de habilitar Send;
- el siguiente Stop ON confirma que la entrega entró.

Una Vigilia vive dentro de un documento/pestaña. Diez pestañas implican diez
ciclos independientes; nunca se enruta por "active tab" ni se roba foco.

## Invariantes que no deben romperse

1. **Nada histórico se ejecuta.** Una salida sin su entrada ON observada no existe.
2. **Misma tool en otro turno sí se ejecuta.** La idempotencia pertenece al
   ciclo/pestaña, nunca al JSON global.
3. **Un click, una vez.** Tras activar Send no se repite por una confirmación ambigua.
4. **Resultado completo antes de Send.** No enviar contenido parcial o truncado.
5. **Cero lectura durante streaming.** No escanear respuestas mientras crecen.
6. **Sin polling permanente.** Usar señales del proveedor y observers dirigidos.
7. **Sin foco global.** No seleccionar ventana, tab activa ni coordenadas.
8. **El editor manda.** Insertar por la API/modelo real del editor; mutar
   `innerText` no demuestra que React/Angular/ProseMirror/Quill lo adoptaron.
9. **Los saltos son por proveedor.** `\r` ayuda a ProseMirror de ChatGPT; Gemini
   usa Quill y normaliza a `\n`. Medir, no copiar una optimización a ciegas.
10. **Stop no siempre es autoridad final.** En Gemini puede quedar fantasma;
    el cierre exige StreamGenerate terminado y DOM final sin `.pending`.
11. **Stop humano cancela el turno.** Un click confiable del usuario produce
    `USER_CANCELLED`: no se lee, valida ni ejecuta el JSON parcial. Los clicks
    sintéticos internos de Vesper no representan esa intención.

## Cómo añadir o evolucionar un proveedor

1. Inspecciona el DOM vivo y mide las señales reales.
2. Implementa o corrige únicamente su Provider Adapter.
3. Crea un driver fino de Vigilia que reutilice `observe` y `act` del adapter.
4. Prueba Stop ON, final real, serialización, inserción, Send y pestaña sin foco.
5. Repite la misma tool en dos turnos: ambas deben ejecutarse.
6. Cancela manualmente una tool incompleta: no debe ejecutarse ni recibir error.
7. Prueba una salida grande y verifica longitud/hash, no sólo que "se vea texto".
8. Recarga la extensión: el puente ISOLATED debe recuperarse sin navegar la página.

Si una modificación hace más complejo el ciclo principal, primero pregunta si
esa complejidad protege una diferencia real del proveedor. Si no, pertenece al
driver o no pertenece al relay.
