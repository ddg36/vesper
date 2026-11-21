# Gestor de descargas Aurora · PC SSH y laptop Windows

## Dónde se abre (Helium)

- **Clic derecho en el icono de Aurora Hub → Abrir pop-up → Gestor de descargas · Progreso y cola**.
- O en el **panel lateral de Aurora, esquina inferior derecha → ↓ Gestor de descargas**.
- Se abre `downloads.html`, la pantalla completa del gestor, con DOS pestañas de equipos que nunca se mezclan: **PC · SSH / Linux (192.168.100.7)** y **Laptop · Windows / Helium**.

## Descarga individual sin interceptar el navegador

1. En la página del modelo, copia el enlace **directo** de descarga (no la página descriptiva del modelo).
2. En el gestor, pega el enlace en «AGREGAR DESCARGA · URL DIRECTA».
3. Selecciona el equipo **PC · SSH** o **Laptop · Windows** antes de pulsar «Explorar carpeta y descargar».
4. Se abre un selector de confirmación: para la PC, explora sus carpetas reales por SSH y cambia el nombre si es necesario. Para la laptop, se utiliza el diálogo nativo «Guardar como».
5. Confirma. La lista muestra el progreso. La opción manual funciona incluso con «Interceptar descargas del navegador» apagada.

## Lotes para la PC

Abre «Agregar varias URLs a la cola de la PC (lote)» dentro del gestor. Pega hasta 100 URL HTTPS directas, una por línea. Se abrirá un selector de UNA carpeta de destino de Linux. Al confirmar, el gestor detecta nombres individuales, evita colisiones dentro del lote y añade los trabajos al historial de la PC. Si falla algún enlace, puedes repetir únicamente los pendientes. Los lotes sólo están disponibles para la PC: el navegador no ofrece un selector nativo único de carpeta para múltiples descargas por extensión.

## Qué muestra cada dispositivo

- **PC SSH:** cola persistente, progreso real, velocidad y ETA cuando se conoce tamaño, SHA-256 después de verificar, espacio libre del disco Linux, estados, detalles, prioridad de trabajos pendientes, pausa/reanudación/cancelación, reintentos, limpieza de registros y archivos parciales, controles de concurrencia 1–6 y límite por descarga desde 512 KB/s hasta 20 MB/s.
- **Laptop Windows:** historial y progreso del navegador, pausa/reanudación/cancelación, mostrar archivo descargado, limpiar historial sin borrar los archivos, búsqueda y filtrado exclusivos del equipo.
- **Ambas:** contadores separados, búsqueda por nombre/carpeta, filtros por estado, ordenación, copiar rutas, copiar enlaces, detalles, exportación CSV explícita a laptop, acciones por archivo y operaciones masivas cuando corresponden.
- **Avisos:** interruptor «Notificar al terminar», apagado por defecto. Si lo activas, el navegador revisa trabajos remotos con una alarma aproximadamente cada minuto y notifica completados/fallidos mientras Helium esté funcionando.

## Conexión del puente SSH

El puente Python de la laptop escucha **sólo** en `127.0.0.1:17876` (no accesible desde la LAN). Lánzalo desde Windows con:

```
C:\Users\Administrator\Downloads\core_instruction\aurora\extensions\aihub\download-bridge\start-windows.cmd
```

La configuración se crea en `C:\Users\Administrator\.aurora-download-bridge.json`:

```json
{
  "host": "192.168.100.7",
  "user": "deml",
  "root": "/home/deml"
}
```

El acceso es por clave OpenSSH ya autorizada, comprobando la host key. En la PC Linux se requiere `python3` con módulos estándar. El puente de Windows manda un pequeño programa de control por SSH, mientras que **todos los bytes del modelo llegan directamente de Internet a la PC**, sin pasar por Windows.

**Destino general de la PC:** la raíz predeterminada es ahora `/home/deml`, no ComfyUI. Desde el selector puedes entrar a `models`, `gguf-inbox`, proyectos o cualquier carpeta de esa raíz donde el usuario SSH tenga permiso de escritura. Las carpetas de solo lectura se muestran para navegar, pero no se pueden seleccionar como destino de descarga. Para otra raíz autorizada, configura `root` en `~/.aurora-download-bridge.json`. No es necesario reiniciar el bridge cuando cambia ese archivo: cada petición lee la configuración vigente. El explorador no puede salir de la raíz configurada ni atravesar enlaces simbólicos hacia fuera.

**Nota sobre migración:** los trabajos antiguos están guardados en la anterior raíz, por lo que el historial no se mueve ni se borra automáticamente al cambiar `root`.

## Resiliencia y límites

- Los trabajos están guardados en `<root>/.aurora-downloads/*.json` de Linux. La cola tiene un máximo configurable de trabajos simultáneos; otros esperan. El motor reintenta dos veces los fallos de conexión transitorios con espera creciente. Un trabajo fallido se puede relanzar manualmente desde el gestor.
- Si existe un `.part`, al reintentar se solicita `HTTP Range` y se comprueba `Content-Range`; si el servidor no permite reanudar, se reinicia desde cero para evitar archivos corruptos. Se verifica el tamaño anunciado y se calcula el SHA-256 antes de renombrar el archivo definitivo.
- Al cancelar, se elimina el `.part`; al borrar un registro terminado NO se borra el archivo final. Los archivos `.part` de trabajos fallidos se conservan hasta reintentar o eliminar su registro.
- Un enlace que requiera cookies de sesión o un token Civitai caducado puede devolver HTTP 401/403. Aurora no transfiere cookies del navegador ni el contenido descargado de la laptop a la PC. Usar enlace HTTPS público/directo, o una URL de descarga autorizada vigente.
- Los porcentajes y ETA pueden no conocerse si el servidor no anuncia `Content-Length`. La velocidad se estima con bytes realmente recibidos en la PC.
- Una pausa muy larga puede terminar la conexión HTTP; el motor intentará reiniciar desde el `.part` cuando sea posible. Si la PC Linux se reinicia, los procesos anteriores terminan y los trabajos interrumpidos pasan a error al consultar el historial; desde ahí se pueden reintentar.
- La opción «Preguntar dónde guardar antes de descargar» del navegador puede interferir con la **intercepción automática**, no con el flujo de pegar una URL en Aurora. Para el flujo manual puedes dejar esa opción del navegador como prefieras y desactivar la intercepción en la parte superior del gestor.
- Las descargas remotas están restringidas a carpetas debajo de la raíz configurada. El explorador bloquea rutas que salgan de ella y enlaces simbólicos exteriores. No se aceptan destinos de red locales/privados ni HTTP sin cifrar para descargas remotas.

La instalación del puente NO configura arranque automático en Windows. Después de reiniciar la laptop tendrás que abrir `start-windows.cmd` nuevamente para ver/controlar la cola remota, aunque las descargas de Linux ya lanzadas pueden seguir ejecutándose solas.
