// Home Aurora - fixed scroll + accesos no recortado
import { useMemo, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { ButtonGroup, ButtonGroupSeparator } from '/ui/components/basics/button-group/ButtonGroup.tsx';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '/ui/components/basics/input-group/InputGroup.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle, ItemGroup } from '/ui/components/basics/item/Item.tsx';
import { Kbd, KbdGroup } from '/ui/components/basics/kbd/Kbd.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Avatar, AvatarFallback } from '/ui/components/basics/avatar/Avatar.tsx';
import { navigate } from '../../../navigate';
import { api } from '../../../api';
import { useHome, useSearch } from '../scripts/home';
function host(url:string){try{return new URL(url).host.replace(/^www\./,'');}catch{return url;}}
function initial(s:string){return (s.trim()[0]||'?').toUpperCase();}

export function Home(){
 const home=useHome();
 const [q,setQ]=useState('');
 const found=useSearch(q);
 const links=home.data?.links??[];
 const reminders=home.data?.reminders??[];
 const launchers=home.data?.launchers??[];
 const [nlTitle,setNlTitle]=useState('');
 const [nlUrl,setNlUrl]=useState('');
 const [nrText,setNrText]=useState('');
 const results=useMemo(()=>{
 if(!found) return [] as any[];
 const r:any[]=[];
 found.chats.forEach((c:any)=>r.push({id:c.id,title:c.title||'Untitled chat',desc:'chat',icon:'bot',badge:'chat',go:()=>navigate({view:'ai-chat',id:c.id})}));
 found.sessions.forEach((s:any)=>r.push({id:s.file,title:s.snippet.slice(0,60),desc:s.cwd,icon:'terminal',badge:'pi',go:()=>api<{id:string}>('/ai-chat/pi-sessions/open',{file:s.file}).then(ch=>navigate({view:'ai-chat',id:ch.id}))}));
 found.notes.forEach((n:any)=>r.push({id:n.note_id,title:n.note_title||'Untitled',desc:'note',icon:'note',badge:'note',go:()=>navigate({view:'scratchpad',id:n.note_id})}));
 found.wiki.forEach((w:any)=>r.push({id:w.path,title:w.path,desc:w.text.slice(0,80),icon:'book',badge:'wiki',go:()=>navigate({view:'wiki',id:w.path})}));
 return r.slice(0,8);
 },[found]);
 return (
 <Stack gap={4} h="fill" overflow="scroll-y" className="vesper-home" style="padding:16px;box-sizing:border-box;">
 <Stack gap={2}>
 <Row gap={2} wrap>
 <Stack gap={0}><h2>¿Qué quieres hacer?</h2><CardDescription>Busca tabs, chats, notas y web — todo desde aquí</CardDescription></Stack>
 <Spacer />
 <KbdGroup><Kbd>⌘</Kbd><Kbd>K</Kbd></KbdGroup>
 <ButtonGroup variant="toolbar" ariaLabel="quick nav">
 <Button variant="ghost" size="sm" icon="bot" onClick={()=>navigate({view:'ai-chat'})}>agent</Button>
 <ButtonGroupSeparator />
 <Button variant="ghost" size="sm" icon="note" onClick={()=>navigate({view:'scratchpad'})}>nota</Button>
 <Button variant="ghost" size="sm" icon="book" onClick={()=>navigate({view:'wiki'})}>wiki</Button>
 </ButtonGroup>
 </Row>
 <form onSubmit={(e:Event)=>{e.preventDefault(); const f=results[0]; if(f) f.go(); else if(q.trim()) window.open(`https://duckduckgo.com/?q=${encodeURIComponent(q)}`,'_blank');}}>
 <InputGroup><InputGroupAddon icon="search" /><InputGroupInput value={q} placeholder="Buscar tabs, apps, comandos, URL o web" aria-label="Buscar" onInput={(e:any)=>setQ(e.currentTarget.value)} />{q ? <InputGroupButton onClick={()=>setQ('')}><Icon name="close" size={14} /></InputGroupButton> : <InputGroupAddon><Kbd>↵</Kbd></InputGroupAddon>}</InputGroup>
 </form>
 {q.trim().length>=2 && (<Card size="sm" style="overflow:visible"><CardHeader><CardTitle>Resultados</CardTitle><CardDescription>{results.length} coincidencias</CardDescription><CardAction><Badge variant="secondary">{q}</Badge></CardAction></CardHeader><CardContent style="overflow:visible">{results.length===0 ? (<Empty><EmptyHeader><EmptyMedia icon="search" /><EmptyTitle>Sin resultados</EmptyTitle><EmptyDescription>Prueba con otro término</EmptyDescription></EmptyHeader></Empty>) : (<ItemGroup>{results.map(x=>(<Item key={x.id} onClick={x.go} title={x.title}><ItemMedia icon={x.icon} /><ItemContent><Row gap={1} wrap><ItemTitle>{x.title}</ItemTitle><Badge variant="outline">{x.badge}</Badge></Row><ItemDescription>{x.desc}</ItemDescription></ItemContent><ItemActions><Kbd>↵</Kbd></ItemActions></Item>))}</ItemGroup>)}</CardContent></Card>)}
 </Stack>
 <Separator />
 <Card size="sm" style="overflow:visible"><CardHeader><CardTitle>Accesos</CardTitle><CardDescription>Sitios y herramientas frecuentes</CardDescription><CardAction><Badge variant="secondary">{links.length} guardados</Badge></CardAction></CardHeader><CardContent style="overflow:visible"><Stack gap={3}>
 {links.length===0 ? (<Empty style="width:100%;box-sizing:border-box;"><EmptyHeader><EmptyMedia icon="globe" /><EmptyTitle>Sin accesos</EmptyTitle><EmptyDescription>Añade tus sitios del screenshot para tenerlos a un click</EmptyDescription></EmptyHeader><EmptyContent><Button variant="outline" icon="plus">Añadir primer acceso</Button></EmptyContent></Empty>) : (<Grid gap={2} min="220px">{links.map((l:any)=>(<Item key={l.id} variant="outline" onClick={()=>window.open(l.url,'_blank')} title={l.url}><Avatar><AvatarFallback>{initial(l.title)}</AvatarFallback></Avatar><ItemContent><Row gap={1} wrap><ItemTitle>{l.title}</ItemTitle><Badge variant="blue">{host(l.url)}</Badge></Row><ItemDescription>{l.url.slice(0,48)}</ItemDescription></ItemContent><ItemActions><ButtonGroup variant="attached"><Button iconOnly size="sm" variant="ghost" icon="externalLink" onClick={(e:Event)=>{e.stopPropagation(); window.open(l.url,'_blank');}} /><Button iconOnly size="sm" variant="ghost" icon="close" onClick={(e:Event)=>{e.stopPropagation(); home.removeLink(l.id);}} /></ButtonGroup></ItemActions></Item>))}</Grid>)}
 <Separator />
 <Row as="form" gap={2} wrap onSubmit={(e:Event)=>{e.preventDefault(); if(!nlTitle.trim()||!nlUrl.trim()) return; home.addLink(nlTitle.trim(),nlUrl.trim()).then(()=>{setNlTitle(''); setNlUrl('');});}}><Input value={nlTitle} placeholder="Título" aria-label="Título" onInput={(e:any)=>setNlTitle(e.currentTarget.value)} /><Input value={nlUrl} placeholder="https://..." aria-label="URL" onInput={(e:any)=>setNlUrl(e.currentTarget.value)} /><Button type="submit" icon="plus" disabled={!nlTitle.trim()||!nlUrl.trim()}>Añadir</Button></Row>
 </Stack></CardContent></Card>
 <Card size="sm" style="overflow:visible"><CardHeader><CardTitle>Bookmarks</CardTitle><CardDescription>Rápidos — arrastra para ver más</CardDescription><CardAction><KbdGroup><Kbd>⌘</Kbd><Kbd>B</Kbd></KbdGroup></CardAction></CardHeader><CardContent style="overflow:visible">
 <div class="vesper-overflow-scroll-x" style="padding-bottom:4px;">
 <ButtonGroup variant="attached" ariaLabel="bookmarks"><Button variant="outline" size="sm" icon="globe" onClick={()=>window.open('https://youtube.com','_blank')}>YouTube</Button><Button variant="outline" size="sm" icon="search" onClick={()=>window.open('https://x.com','_blank')}>X</Button><Button variant="outline" size="sm" icon="code" onClick={()=>window.open('https://github.com','_blank')}>GitHub</Button><Button variant="outline" size="sm" icon="folder" onClick={()=>window.open('https://drive.google.com','_blank')}>Drive</Button><ButtonGroupSeparator /><Button variant="ghost" size="sm" icon="plus">Más</Button></ButtonGroup>
 </div>
 </CardContent></Card>
 <Grid gap={3} min="300px">
 <Card size="sm" style="overflow:visible"><CardHeader><CardTitle>Aurora</CardTitle><CardDescription>Navega rápido</CardDescription><CardAction><Badge variant="purple">6 módulos</Badge></CardAction></CardHeader><CardContent style="overflow:visible"><ItemGroup><Item onClick={()=>navigate({view:'productivity'})}><ItemMedia icon="split" /><ItemContent><Row gap={1}><ItemTitle>Split View</ItemTitle><Badge variant="blue">pro</Badge></Row><ItemDescription>Dos AIs lado a lado</ItemDescription></ItemContent><ItemActions><KbdGroup><Kbd>⌘</Kbd><Kbd>1</Kbd></KbdGroup></ItemActions></Item><Item onClick={()=>navigate({view:'ai-chat'})}><ItemMedia icon="bot" /><ItemContent><ItemTitle>AI Chat</ItemTitle><ItemDescription>Agente local</ItemDescription></ItemContent><ItemActions><Kbd>⌘2</Kbd></ItemActions></Item><Item onClick={()=>navigate({view:'toolkit'})}><ItemMedia icon="prompt" /><ItemContent><ItemTitle>Prompts</ItemTitle><ItemDescription>Biblioteca</ItemDescription></ItemContent><ItemActions><Kbd>⌘3</Kbd></ItemActions></Item><Item onClick={()=>navigate({view:'wiki'})}><ItemMedia icon="book" /><ItemContent><ItemTitle>Wiki</ItemTitle><ItemDescription>Base conocimiento</ItemDescription></ItemContent><ItemActions><Kbd>⌘4</Kbd></ItemActions></Item><Item onClick={()=>navigate({view:'scratchpad'})}><ItemMedia icon="note" /><ItemContent><ItemTitle>Notas</ItemTitle><ItemDescription>Bloques</ItemDescription></ItemContent><ItemActions><Kbd>⌘5</Kbd></ItemActions></Item><Item onClick={()=>navigate({view:'detective-tokens'})}><ItemMedia icon="search" /><ItemContent><ItemTitle>Detective</ItemTitle><ItemDescription>Tokens</ItemDescription></ItemContent><ItemActions><Badge variant="sky">debug</Badge></ItemActions></Item></ItemGroup></CardContent></Card>
 <Card size="sm" style="overflow:visible"><CardHeader><CardTitle>Recientes</CardTitle><CardDescription>Actividad reciente</CardDescription><CardAction>{results.length>0 && <Badge variant="secondary">{results.length}</Badge>}</CardAction></CardHeader><CardContent style="overflow:visible">{results.length>0 ? (<ItemGroup>{results.slice(0,6).map((r:any)=>(<Item key={r.id} onClick={r.go}><ItemMedia icon={r.icon} /><ItemContent><Row gap={1}><ItemTitle>{r.title}</ItemTitle><Badge variant="outline">{r.badge}</Badge></Row><ItemDescription>{r.desc}</ItemDescription></ItemContent></Item>))}</ItemGroup>) : (<Empty><EmptyHeader><EmptyMedia icon="clock" /><EmptyTitle>Sin recientes</EmptyTitle><EmptyDescription>Busca algo arriba y aparecerá aquí</EmptyDescription></EmptyHeader></Empty>)}</CardContent></Card>
 </Grid>
 <Grid gap={3} min="300px">
 <Card size="sm" style="overflow:visible"><CardHeader><CardTitle>Reminders</CardTitle><CardDescription>Lo pendiente</CardDescription><CardAction><Badge variant={reminders.length? 'red':'secondary'}>{reminders.length}</Badge></CardAction></CardHeader><CardContent style="overflow:visible"><Stack gap={2}>{reminders.length===0 ? (<Empty><EmptyHeader><EmptyMedia icon="clock" /><EmptyTitle>Todo al día</EmptyTitle><EmptyDescription>Sin recordatorios</EmptyDescription></EmptyHeader></Empty>) : (<ItemGroup>{reminders.map((r:any)=>(<Item key={r.id}><ItemMedia icon="clock" /><ItemContent><ItemTitle>{r.text}</ItemTitle>{r.due_at && <ItemDescription><Badge variant="outline">{new Date(r.due_at).toLocaleString()}</Badge></ItemDescription>}</ItemContent><ItemActions><ButtonGroup variant="attached"><Button iconOnly size="sm" variant="ghost" icon="trash" onClick={()=>home.removeReminder(r.id)} /></ButtonGroup></ItemActions></Item>))}</ItemGroup>)}<Row as="form" gap={2} onSubmit={(e:Event)=>{e.preventDefault(); if(!nrText.trim()) return; home.addReminder(nrText.trim(),null).then(()=>setNrText(''));}}><Input value={nrText} placeholder="Nuevo recordatorio" aria-label="Nuevo recordatorio" onInput={(e:any)=>setNrText(e.currentTarget.value)} /><Button type="submit" icon="plus" disabled={!nrText.trim()}>Añadir</Button></Row></Stack></CardContent></Card>
 <Card size="sm" style="overflow:visible"><CardHeader><CardTitle>Launchpad</CardTitle><CardDescription>Procesos</CardDescription><CardAction><Badge variant={launchers.some((l:any)=>l.running)? 'green':'secondary'}>{launchers.filter((l:any)=>l.running).length} activos</Badge></CardAction></CardHeader><CardContent style="overflow:visible">{launchers.length===0 ? (<Empty><EmptyHeader><EmptyMedia icon="package" /><EmptyTitle>Launchpad vacío</EmptyTitle><EmptyDescription>Inicia un proceso desde aquí</EmptyDescription></EmptyHeader></Empty>) : (<ItemGroup>{launchers.map((l:any)=>(<Item key={l.id}><ItemMedia icon={l.running?'play':'package'} /><ItemContent><Row gap={1}><ItemTitle>{l.name}</ItemTitle><Badge variant={l.running?'green':'secondary'}>{l.running?'running':'stopped'}</Badge></Row><ItemDescription>{l.command}</ItemDescription></ItemContent><ItemActions><ButtonGroup variant="attached"><Button size="sm" variant={l.running?'outline':'ghost'} onClick={()=>api(`/home/launchers/${l.id}/${l.running?'stop':'start'}`,{},'POST')}>{l.running?'Stop':'Start'}</Button><Button iconOnly size="sm" variant="ghost" icon="trash" onClick={()=>home.removeLauncher(l.id)} /></ButtonGroup></ItemActions></Item>))}</ItemGroup>)}</CardContent></Card>
 </Grid>
 <Stack h={24} />
 </Stack>
 );
}
