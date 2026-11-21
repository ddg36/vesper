"""End-to-end Vesper Unified browser relay smoke test with an isolated fake server.

Tests Aurora Hub's Vesper bridge + real tab capture,
without involving production pairing credentials or modifying the user's browser.
"""
import asyncio
from contextlib import closing
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
from urllib.request import urlopen

from aiohttp import web
import websocket

PACKAGE = Path(__file__).resolve().parents[1] / 'extensions' / 'aihub'
BROWSER = Path(os.environ['LOCALAPPDATA']) / 'imput' / 'Helium' / 'Application' / 'chrome.exe'
CDP_PORT = 9335
MOCK_PORT = 17885
TEST_TOKEN = 'LOCAL_ONLY_TEST_TOKEN_NOT_A_SECRET'
MARKER = 'VESPER_CAPTURE_E2E_2026'


def cdp_eval(target, expr, timeout=8):
    with closing(websocket.create_connection(target['webSocketDebuggerUrl'],timeout=timeout,suppress_origin=True)) as s:
        s.send(json.dumps({'id':42,'method':'Runtime.evaluate','params':{'expression':expr,'returnByValue':True,'awaitPromise':True}}))
        while True:
            item=json.loads(s.recv())
            if item.get('id')!=42: continue
            result=item.get('result',{})
            if 'error' in item: raise RuntimeError('CDP '+str(item['error'])[:140])
            if result.get('exceptionDetails'):
                raise RuntimeError('JS '+str(result['exceptionDetails'].get('text',''))[:140])
            return result.get('result',{}).get('value')


def targets():
    with urlopen(f'http://127.0.0.1:{CDP_PORT}/json',timeout=2) as r:
        return json.load(r)


async def main():
    setup = {'socket': None, 'hello': asyncio.Event(), 'result': asyncio.Future(),
             'ack': asyncio.Event(), 'connection_count': 0, 'auth_failed': False}
    async def bridge(request):
        if request.query.get('token')!=TEST_TOKEN:
            setup['auth_failed']=True
            return web.Response(status=403)
        ws=web.WebSocketResponse(heartbeat=10)
        await ws.prepare(request)
        setup['socket']=ws
        setup['connection_count']+=1
        async for msg in ws:
            if msg.type != web.WSMsgType.TEXT: continue
            try: data=json.loads(msg.data)
            except (TypeError,ValueError): continue
            if data.get('type')=='EXT_HELLO':
                setup['hello'].set()
                await ws.send_json({'type':'EXT_ACK','serverRuntimeId':'mock-e2e'})
            elif data.get('type')=='EXT_PING':
                await ws.send_json({'type':'EXT_PONG','ts':data.get('ts')})
            elif data.get('type')=='EXT_RESULT':
                if not setup['result'].done():setup['result'].set_result(data)
                await ws.send_json({'type':'EXT_RESULT_ACK','id':data.get('id')})
                setup['ack'].set()
        return ws
    app=web.Application()
    app.router.add_get('/api/extension/ws',bridge)
    app.router.add_get('/test',lambda req: web.Response(text='<html><title>Private Fixture</title><body>NEVER_READ_ME</body></html>',content_type='text/html'))
    runner=web.AppRunner(app)
    await runner.setup()
    site=web.TCPSite(runner,'127.0.0.1',MOCK_PORT)
    await site.start()

    temp=Path(tempfile.mkdtemp(prefix='vesper-unified-bridge-e2e-'))
    ext=temp/'extension'
    profile=temp/'profile'
    proc=None
    try:
        shutil.copytree(PACKAGE,ext)
        # Redirect only the WebSocket to our isolated mock. All capture logic remains identical.
        bg=ext/'background'/'vesper-bridge.js'
        original=bg.read_text(encoding='utf-8')
        old="const WS = 'ws://127.0.0.1:7785/api/extension/ws';"
        assert original.count(old)==1
        wrapped=original.replace(old,f"const WS = 'ws://127.0.0.1:{MOCK_PORT}/api/extension/ws';")
        assert wrapped.endswith('\n})();\n')
        wrapped=wrapped[:-len('\n})();\n')] + '\nglobalThis.__vesperBridgeTest = {connect, state: () => ({pending: commands.size, connected: socket?.readyState === WebSocket.OPEN})};\n})();\n'
        bg.write_text(wrapped,encoding='utf-8')
        assert (ext/'manifest.json').is_file()
        # The test page runs on 7785/health, already included in the production manifest.
        args=[str(BROWSER),'--headless=new','--no-first-run','--no-default-browser-check',
              '--disable-gpu','--disable-background-networking',f'--remote-debugging-port={CDP_PORT}',
              '--remote-allow-origins=*','--user-data-dir='+str(profile),
              '--disable-extensions-except='+str(ext),'--load-extension='+str(ext),
              'http://127.0.0.1:7785/health']
        with (temp/'ws-mock-browser.log').open('w') as log:
            proc=subprocess.Popen(args,stdout=log,stderr=subprocess.STDOUT)
        worker=page=None
        for _ in range(35):
            if proc.poll() is not None:break
            try:
                t=await asyncio.to_thread(targets)
                worker=next((x for x in t if x.get('type')=='service_worker' and x.get('url','').startswith('chrome-extension://') and 'background.js' in x.get('url','')),None)
                page=next((x for x in t if x.get('type')=='page' and x.get('url','').startswith('http://127.0.0.1:7785/health')),None)
                if worker and page:break
            except Exception:pass
            await asyncio.sleep(.25)
        if not worker or not page:raise RuntimeError('isolated_browser_failed_to_start')
        print('ISOLATED_BROWSER=PASS',flush=True)
        for _ in range(35):
            if await asyncio.to_thread(cdp_eval,page,'document.readyState') == 'complete':break
            await asyncio.sleep(.2)
        else:raise RuntimeError('TEST_PAGE_DOCUMENT_NOT_READY')
        fixture="""(()=>{document.title='Vesper Relay E2E';document.body.replaceChildren();let p=document.createElement('p');p.innerText='VESPER_CAPTURE_E2E_2026 served locally';document.body.appendChild(p);const range=document.createRange();range.selectNodeContents(p);const sel=getSelection();sel.removeAllRanges();sel.addRange(range);return document.body.innerText.includes('VESPER_CAPTURE_E2E_2026')})()"""
        assert await asyncio.to_thread(cdp_eval,page,fixture) is True
        print('TEST_PAGE=PASS',flush=True)
        js=f"(async()=>{{await chrome.storage.local.set({{vesperUnifiedSessionToken:{json.dumps(TEST_TOKEN)}, vesperUnifiedAllowedOrigins:['http://127.0.0.1:7785']}});await __vesperBridgeTest.connect();return true}})()"
        assert await asyncio.to_thread(cdp_eval,worker,js) is True
        await asyncio.wait_for(setup['hello'].wait(),timeout=10)
        print('PAIRED_WS_HELLO=PASS',flush=True)
        # Aurora Hub can finish restoring the tab after startup: inject the fixture only after pairing.
        assert await asyncio.to_thread(cdp_eval,page,fixture) is True
        before=await asyncio.to_thread(cdp_eval,page,'({title:document.title,bodyCanary:document.body.innerText.includes("VESPER_CAPTURE_E2E_2026"),selection:getSelection().toString().includes("VESPER_CAPTURE_E2E_2026")})')
        assert before['bodyCanary'] and before['selection'], 'TEST_FIXTURE_RELOADED_BEFORE_CAPTURE'
        active=await asyncio.to_thread(cdp_eval,worker,'chrome.tabs.query({active:true,lastFocusedWindow:true}).then(t=>t.map(x=>({url:x.url?.slice(0,55),title:x.title?.slice(0,60)})))')
        print('BEFORE_CAPTURE='+json.dumps({'page':before,'active':active},ensure_ascii=False),flush=True)
        await setup['socket'].send_json({'type':'EXT_CMD','id':'smoke-001','cmd':'capture_page_context','params':{}})
        result=await asyncio.wait_for(setup['result'],timeout=12)
        await asyncio.wait_for(setup['ack'].wait(),timeout=4)
        d=result.get('data',{})
        good=(result.get('ok') is True and result.get('id')=='smoke-001'
              and d.get('titulo')=='Vesper Relay E2E' and MARKER in d.get('contenido','')
              and MARKER in d.get('seleccion','')
              and d.get('url','').startswith('http://127.0.0.1:7785/health'))
        print('EXT_CMD_CAPTURE='+('PASS' if good else 'FAIL'),flush=True)
        print('EXT_RESULT_ACK=PASS',flush=True)
        print('RECEIVED_TITLE='+json.dumps(d.get('titulo'),ensure_ascii=False)+' RECEIVED_CONTENT_PREFIX='+json.dumps(d.get('contenido','')[:95],ensure_ascii=False),flush=True)
        print('CAPTURE_VALIDATION='+json.dumps({'ok':result.get('ok'), 'title_ok':d.get('titulo')=='Vesper Relay E2E', 'selected_ok':MARKER in d.get('seleccion',''), 'content_ok':MARKER in d.get('contenido',''), 'url_local':d.get('url','').startswith('http://127.0.0.1:7785/health'), 'bytes':len(d.get('contenido',''))}),flush=True)
        if not good:raise RuntimeError('EXT_RESULT_CAPTURE_CONTENT_INVALID')
        clean=await asyncio.to_thread(cdp_eval,worker,'__vesperBridgeTest.state()')
        print('ACK_CLEANUP='+('PASS' if clean.get('pending')==0 and clean.get('connected') else 'FAIL'),flush=True)
        assert clean.get('pending')==0
        # Aurora has broad browser permissions: explicit Vesper site grants still fail closed.
        setup['result']=asyncio.Future()
        setup['ack'].clear()
        await asyncio.to_thread(cdp_eval,worker,"chrome.storage.local.set({vesperUnifiedAllowedOrigins:[]})")
        await setup['socket'].send_json({'type':'EXT_CMD','id':'smoke-002','cmd':'capture_page_context','params':{}})
        denied=await asyncio.wait_for(setup['result'],timeout=9)
        gated=denied.get('ok') is False and denied.get('id')=='smoke-002' and 'access' in str(denied.get('error','')).lower()
        if not gated:print('DENIAL_INFO='+json.dumps({'ok':denied.get('ok'),'error':str(denied.get('error',''))[:190],'url':denied.get('data',{}).get('url','')},ensure_ascii=False),flush=True)
        print('SITE_PERMISSION_GATE='+('PASS' if gated else 'FAIL'),flush=True)
        if not gated:raise RuntimeError('SITE_PERMISSION_GATE_FAILED')
        # The same companion provides its pairing UI inside Aurora Hub.
        popup_url = worker['url'].rsplit('/', 1)[0] + '/vesper-pair.html'
        await asyncio.to_thread(cdp_eval, worker, "chrome.tabs.create({url:chrome.runtime.getURL('vesper-pair.html'),active:false}).then(t=>t.id)")
        popup = None
        for _ in range(30):
            popup = next((x for x in await asyncio.to_thread(targets) if x.get('type')=='page' and x.get('url')==popup_url), None)
            if popup: break
            await asyncio.sleep(.2)
        if not popup: raise RuntimeError('VESPER_PAIR_UI_NOT_OPENED')
        ui = {}
        for _ in range(24):
            ui = await asyncio.to_thread(cdp_eval, popup, "({ready:document.readyState,title:document.title,pair:!!document.getElementById('pair'),allow:!!document.getElementById('site-access'),revoke:!!document.getElementById('site-revoke'),body:document.body?.innerText.slice(0,120)})")
            if ui.get('ready')=='complete' and all(ui.get(k) for k in ('pair','allow','revoke')): break
            await asyncio.sleep(.2)
        status_reply = await asyncio.to_thread(cdp_eval, popup, "chrome.runtime.sendMessage({type:'vesper-status'})")
        ui_ok = (ui.get('ready')=='complete' and all(ui.get(k) for k in ('pair','allow','revoke'))
                 and isinstance(status_reply,dict) and 'paired' in status_reply and 'connected' in status_reply)
        if not ui_ok: print('SHARED_UI_DIAGNOSTIC='+json.dumps({'ui':ui,'reply':status_reply},ensure_ascii=False),flush=True)
        print('SHARED_PAIRING_UI='+('PASS' if ui_ok else 'FAIL'),flush=True)
        if not ui_ok: raise RuntimeError('SHARED_PAIRING_UI_BROKEN')
        print('RESULT=PASS',flush=True)
    finally:
        if proc and proc.poll() is None:
            subprocess.run(['taskkill','/PID',str(proc.pid),'/T','/F'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=8)
        await runner.cleanup()
        shutil.rmtree(temp,ignore_errors=True)


if __name__=='__main__':
    asyncio.run(main())
