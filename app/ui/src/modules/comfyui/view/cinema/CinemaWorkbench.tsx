// Native, non-Canvas video tools shared by Cinema output and source videos.
import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { captureVideoFrame, captureVideoStoryboard, recordVideoClip, videoCropRect, type VideoCrop } from '../../scripts/video-tools.ts';

type Props = {
  outputUrl: string | null; sourceUrl: string | null;
  onUseVideo: (url: string, mode: 'v2v' | 'inpaint') => void;
  onUseFrame: (png: string, destination: 'i2v' | 'atelier') => void;
  onUseClip: (clip: Blob) => Promise<void>;
  onNotice: (message: string) => void;
};
const clock = (seconds: number) => Number.isFinite(seconds) ?
  Math.floor(Math.max(0, seconds)/60) + ':' + String(Math.floor(Math.max(0,seconds)%60)).padStart(2,'0') + '.' + Math.floor(Math.max(0,seconds)%1*10) : '0:00.0';
function save(url: string, filename: string, revoke = false) {
  const link = document.createElement('a');
  link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
  if (revoke) setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

export function CinemaWorkbench({outputUrl, sourceUrl, onUseVideo, onUseFrame, onUseClip, onNotice}: Props) {
  // En pantallas bajas priorizar el reproductor, como el escenario de Atelier.
  // Las herramientas siguen disponibles al desplegar este panel.
  const [expanded, setExpanded] = useState(() => window.innerHeight >= 850);
  const [pick, setPick] = useState<'output'|'source'>('output');
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [crop, setCrop] = useState<VideoCrop>('original');
  const [speed, setSpeed] = useState(1);
  const [loopRange, setLoopRange] = useState(false);
  const [bookmarks, setBookmarks] = useState<number[]>([]);
  const [storyboardCount, setStoryboardCount] = useState(4);
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState('');
  const player = useRef<HTMLVideoElement>(null);
  const src = pick === 'source' && sourceUrl ? sourceUrl : (outputUrl || sourceUrl);

  useEffect(() => {
    setTime(0); setStart(0); setEnd(0); setDuration(0);
    setSpeed(1); setLoopRange(false); setBookmarks([]); setNotice('');
    // Cached videos can emit loadedmetadata before the effect resets the
    // timeline, leaving every time-based control disabled indefinitely.
    const video = player.current;
    if (video?.readyState && Number.isFinite(video.duration) && video.duration > 0) {
      setDuration(video.duration);
      setEnd(Math.min(video.duration, 30));
    }
  }, [src]);
  useEffect(() => {
    if (!outputUrl && sourceUrl) setPick('source');
    else if (outputUrl && !sourceUrl) setPick('output');
  }, [outputUrl, sourceUrl]);

  function message(value: string, error = false) {
    const text = (error ? '❌ ' : '✓ ') + value;
    setNotice(text); onNotice(text);
  }
  function seek(next: number) {
    if (!player.current || !duration) return;
    const value = Math.max(0, Math.min(duration - .02, next));
    player.current.currentTime = value; setTime(value);
  }
  async function frame(at: number, target: 'download'|'clipboard'|'i2v'|'atelier') {
    if (!player.current || !player.current.videoWidth) { message('Carga el vídeo antes de capturar.', true); return; }
    setWorking(true);
    try {
      const png = await captureVideoFrame(player.current, at, crop);
      setTime(player.current.currentTime);
      if (target === 'download') save(png, 'cinema-fotograma-' + Math.round(at*1000) + '.png');
      else if (target === 'clipboard') {
        if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('El portapapeles de imágenes no está disponible.');
        const blob = await (await fetch(png)).blob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      } else onUseFrame(png, target);
      message(target === 'atelier' ? 'Fotograma enviado a Atelier.' : target === 'i2v' ? 'Fotograma listo para animar en I2V.' : target === 'clipboard' ? 'Fotograma PNG copiado.' : 'PNG guardado.');
    } catch(e) { message(e instanceof Error ? e.message : String(e), true); }
    finally { setWorking(false); }
  }
  async function exportStoryboard() {
    if (!src || !duration) return;
    setWorking(true); setProgress(0);
    try {
      const png = await captureVideoStoryboard(src, start, end || duration, crop, storyboardCount);
      save(png, 'cinema-storyboard-' + storyboardCount + '-frames.png');
      message('Storyboard PNG guardado.');
    } catch (e) { message(e instanceof Error ? e.message : String(e), true); }
    finally { setWorking(false); }
  }
  async function copyTimecode() {
    try { await navigator.clipboard.writeText(clock(time)); message('Código de tiempo copiado.'); }
    catch (e) { message(e instanceof Error ? e.message : String(e), true); }
  }
  async function exportClip(useAsSource: boolean) {
    if (!src) return;
    setWorking(true); setProgress(0);
    try {
      const clip = await recordVideoClip(src, start, end || duration, crop, setProgress);
      if (useAsSource) {
        if (clip.size > 65*1048576) throw new Error('El clip supera 65 MB. Reduce las marcas.');
        await onUseClip(clip);
        message('Recorte listo como fuente V2V.');
      } else {
        save(URL.createObjectURL(clip), 'cinema-recorte-' + Date.now() + '.webm', true);
        message('Recorte WebM guardado (' + (clip.size/1048576).toFixed(1) + ' MB).');
      }
    } catch(e) { message(e instanceof Error ? e.message : String(e), true); }
    finally { setWorking(false); setProgress(0); }
  }
  const cropSize = () => {
    const video = player.current;
    if (!video?.videoWidth) return '—';
    const rect = videoCropRect(video.videoWidth,video.videoHeight,crop);
    return rect.width + '×' + rect.height;
  };

  return <div className="vesper-cinema-workbench">
    <Row gap={2} align="center" className="vesper-cinema-tools-heading">
      <Button size="xs" variant="ghost" onClick={() => setExpanded(v=>!v)}
        icon={expanded?'chevronDown':'chevronRight'}>Herramientas de vídeo</Button>
      <Badge variant="outline">Recorte · Fotogramas · Referencias</Badge>
      {working && <Badge variant="outline">Procesando {progress ? progress + '%' : '…'}</Badge>}
    </Row>
    {expanded && (src ? <div className="vesper-cinema-tools-body">
      <div className="vesper-cinema-tools-preview">
        <Row gap={1} align="center" wrap>
          {outputUrl && <Button size="xs" variant={pick==='output'?'primary':'ghost'} onClick={()=>setPick('output')}>Toma</Button>}
          {sourceUrl && <Button size="xs" variant={pick==='source'||!outputUrl?'primary':'ghost'} onClick={()=>setPick('source')}>Fuente</Button>}
          <TypographyMuted>{src===outputUrl&&outputUrl?'Toma seleccionada':'Vídeo fuente'}</TypographyMuted>
        </Row>
        <video key={src} ref={player} src={src} preload="metadata" controls playsInline
          className="vesper-cinema-tool-video" onLoadedMetadata={e=>{
            const v=e.currentTarget; const d=Number.isFinite(v.duration)?v.duration:0;
            setDuration(d); setEnd(Math.min(d,30));
          }} onTimeUpdate={e=>{
            const current = e.currentTarget.currentTime;
            if (loopRange && end > start + .25 && current >= end - .045) {
              e.currentTarget.currentTime = start;
              setTime(start);
            } else setTime(current);
          }} />
        <Row gap={1} align="center" wrap>
          <TypographyMuted>{clock(time)} / {clock(duration)}</TypographyMuted>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>seek(time-1)}>−1 s</Button>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>seek(time+1)}>+1 s</Button>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>seek(time-1/24)}>−1 fr</Button>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>seek(time+1/24)}>+1 fr</Button>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>void copyTimecode()}>Copiar tiempo</Button>
          <Button size="xs" variant="ghost" onClick={()=>{
            const s=speed===1?1.5:speed===1.5?2:speed===2?.5:1;
            setSpeed(s); if(player.current)player.current.playbackRate=s;
          }}>{speed}×</Button>
        </Row>
      </div>
      <Stack gap={2} className="vesper-cinema-tools-actions">
        <Row gap={1} wrap>
          <Button size="xs" disabled={working} onClick={()=>onUseVideo(src,'v2v')}>Usar vídeo → V2V</Button>
          <Button size="xs" disabled={working} onClick={()=>onUseVideo(src,'inpaint')}>Usar → Inpaint</Button>
        </Row>
        <Row gap={2} align="center" wrap>
          <span>Encuadre</span>
          <NativeSelect value={crop} onChange={e=>setCrop(e.currentTarget.value as VideoCrop)} aria-label="Recorte de encuadre">
            <option value="original">Original</option><option value="16:9">16:9</option>
            <option value="9:16">9:16</option><option value="1:1">1:1</option><option value="4:5">4:5</option>
          </NativeSelect>
          <TypographyMuted>{cropSize()}</TypographyMuted>
        </Row>
        <Row gap={1} wrap>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(time,'i2v')}>Fotograma → I2V</Button>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(time,'atelier')}>Editar en Atelier</Button>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(time,'download')}>Guardar PNG</Button>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(time,'clipboard')}>Copiar PNG</Button>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(start,'i2v')}>IN → I2V</Button>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(end||duration,'i2v')}>OUT → I2V</Button>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(0,'i2v')}>Primer fotograma</Button>
          <Button size="xs" disabled={working||!duration} onClick={()=>void frame(duration-.05,'i2v')}>Último fotograma</Button>
        </Row>
        <Row gap={2} align="center" wrap>
          <span>IN {clock(start)}</span>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>setStart(Math.min(time,Math.max(0,end-.25)))}>Marcar</Button>
          <span>OUT {clock(end)}</span>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>setEnd(Math.max(time,start+.25))}>Marcar</Button>
        </Row>
        <Row gap={1} align="center" wrap>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>seek(start)}>Ir a IN</Button>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>seek(end||duration)}>Ir a OUT</Button>
          <Button size="xs" variant={loopRange?'primary':'ghost'} disabled={!duration} onClick={()=>setLoopRange(v=>!v)}>Bucle IN–OUT</Button>
          <Button size="xs" variant="ghost" disabled={!duration||bookmarks.length>=12} onClick={()=>setBookmarks(old=>[...old,time].sort((a,b)=>a-b))}>Marcar momento</Button>
          {bookmarks.map((moment,index)=><Button key={index} size="xs" variant="outline" onClick={()=>seek(moment)}
            title="Ir al momento marcado">{clock(moment)}</Button>)}
          {bookmarks.length>0 && <Button size="xs" variant="ghost" onClick={()=>setBookmarks([])}>Borrar marcas</Button>}
        </Row>
        <Slider min={0} max={duration||1} step={.1} value={[start,end||duration||1]} disabled={!duration||working}
          label="Marcas de entrada y salida" onValueChange={([a,b])=>{setStart(a);setEnd(b);}} />
        <Row gap={1} wrap>
          <Button size="xs" disabled={!duration||working} onClick={()=>void exportClip(false)}>Recortar y descargar WebM</Button>
          <Button size="xs" disabled={!duration||working} onClick={()=>void exportClip(true)}>Recortar → V2V</Button>
          <Button size="xs" variant="ghost" disabled={!duration} onClick={()=>{setStart(0);setEnd(Math.min(30,duration));}}>Restablecer</Button>
        </Row>
        <Row gap={2} align="center" wrap>
          <span>Storyboard</span>
          <NativeSelect value={storyboardCount} aria-label="Número de fotogramas del storyboard"
            onChange={e=>setStoryboardCount(Number(e.currentTarget.value))}>
            {[3,4,6,9].map(value=><option key={value} value={value}>{value} fotogramas</option>)}
          </NativeSelect>
          <Button size="xs" disabled={!duration||working} onClick={()=>void exportStoryboard()}>Exportar hoja de contactos PNG</Button>
        </Row>
        <TypographyMuted>Recorte local de hasta 30 s, sin modificar el original. El audio del WebM depende del navegador.</TypographyMuted>
        {notice && <TypographyMuted role="status">{notice}</TypographyMuted>}
      </Stack>
    </div> : <TypographyMuted>Carga o selecciona un vídeo para activar captura, recorte y referencias.</TypographyMuted>)}
  </div>;
}
