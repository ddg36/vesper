"""Google Gemini OAuth 2.1 DCR + PKCE, with explicit localhost Vesper owner consent."""
import base64
import hashlib
import hmac
import html
import json
import secrets
import urllib.parse
from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from starlette.routing import Route
import auth

LOCAL_PORT = int(__import__("os").environ.get("VESPER_GEMINI_CONSENT_PORT", "18004"))
LOCAL_ORIGIN = f"http://127.0.0.1:{LOCAL_PORT}"

def json_out(data, status=200):
    return JSONResponse(data, status_code=status,
                        headers={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"})

def error(code, status=400):
    return json_out({"error":code}, status)

def html_out(body, status=200):
    return HTMLResponse(body, status_code=status, headers={
        "Cache-Control":"no-store",
        "Referrer-Policy":"no-referrer",
        "X-Frame-Options":"DENY",
        "Content-Security-Policy":"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
    })

async def discovery(request):
    return json_out({
        "issuer": auth.PUBLIC,
        "authorization_endpoint": auth.PUBLIC + "/authorize",
        "token_endpoint": auth.PUBLIC + "/token",
        "registration_endpoint": auth.PUBLIC + "/register",
        "revocation_endpoint": auth.PUBLIC + "/revoke",
        "response_types_supported": ["code"],
        "response_modes_supported": ["query"],
        "grant_types_supported": ["authorization_code","refresh_token"],
        "token_endpoint_auth_methods_supported": ["none"],
        "code_challenge_methods_supported": ["S256"],
        "scopes_supported": ["vesper:full","mcp"],
    })

async def protected_resource(request):
    resource = (auth.ALTERNATE_RESOURCE if request.url.path.endswith("/vesper/mcp")
                else auth.RESOURCE)
    return json_out({"resource":resource,
                     "authorization_servers":[auth.PUBLIC],
                     "scopes_supported":["vesper:full"],
                     "bearer_methods_supported":["header"]})

async def register(request):
    try:
        if int(request.headers.get("content-length","0")) > 8192:
            return error("invalid_client_metadata",413)
        body=await request.body()
        if len(body)>8192:
            return error("invalid_client_metadata",413)
        data=json.loads(body)
        redirects=data.get("redirect_uris")
        if (not isinstance(redirects,list) or not 1<=len(redirects)<=8 or
                any(not auth.check_redirect(uri) for uri in redirects) or
                len(set(redirects))!=len(redirects) or
                data.get("token_endpoint_auth_method","none")!="none"):
            return error("invalid_client_metadata")
        cid="gem_"+secrets.token_urlsafe(25)
        with auth.connect() as db:
            db.execute("DELETE FROM clients WHERE created < ?",(auth.now()-90*86400,))
            count=db.execute("SELECT COUNT(*) FROM clients WHERE created > ?",
                             (auth.now()-86400,)).fetchone()[0]
            if count>=80:
                return error("temporarily_unavailable",429)
            db.execute("INSERT INTO clients VALUES(?,?,?)",
                       (cid,json.dumps(redirects),auth.now()))
        return json_out({
            "client_id":cid,"client_id_issued_at":auth.now(),
            "redirect_uris":redirects,"token_endpoint_auth_method":"none",
            "grant_types":["authorization_code","refresh_token"],
            "response_types":["code"],
            "client_name":str(data.get("client_name") or "Google")[:120]
        },201)
    except (ValueError,TypeError,KeyError,AttributeError):
        return error("invalid_client_metadata")

async def authorize(request):
    q=request.query_params
    cid,callback=q.get("client_id",""),q.get("redirect_uri","")
    challenge=q.get("code_challenge","")
    state=q.get("state","")
    scope=q.get("scope","vesper:full")
    resource=q.get("resource")
    if (len(q)>20 or q.get("response_type")!="code" or
            q.get("code_challenge_method")!="S256" or
            not auth.VALID_CHALLENGE.fullmatch(challenge) or
            not isinstance(state,str) or len(state)>4096 or
            (resource and resource not in auth.ALLOWED_RESOURCES) or
            not scope or not set(scope.split()).issubset({"vesper:full","mcp"}) or
            not auth.check_redirect(callback)):
        return error("invalid_request")
    with auth.connect() as db:
        row=db.execute("SELECT callback FROM clients WHERE id=?",(cid,)).fetchone()
        if row is None or callback not in json.loads(row[0]):
            return error("unauthorized_client",401)
        db.execute("DELETE FROM requests WHERE expires < ?",(auth.now(),))
        if db.execute("SELECT COUNT(*) FROM requests").fetchone()[0]>=300:
            return error("temporarily_unavailable",429)
        rid=secrets.token_urlsafe(30)
        db.execute("INSERT INTO requests VALUES(?,?,?,?,?,?)",
                   (rid,cid,callback,state,challenge,auth.now()+300))
    url=LOCAL_ORIGIN+"/approve?r="+urllib.parse.quote(rid)
    page=f"""<!doctype html><html lang="es"><head><meta charset="utf-8">
    <meta name="referrer" content="no-referrer"><title>Vesper Unified · Gemini</title></head>
    <body style="font:17px system-ui;max-width:680px;margin:55px auto;line-height:1.65">
    <h1>Conectar Gemini con Vesper Unified</h1>
    <p>Gemini solicita controlar las herramientas disponibles en Vesper Unified,
    incluidas terminal, archivos y navegador. Esta conexión da acceso completo
    al usuario local autorizado. Las confirmaciones por acción se configuran en Gemini.</p>
    <p>Para aprobar, abre este enlace <strong>en tu laptop, donde tienes Vesper abierto y
    has iniciado sesión</strong>.</p>
    <p><a href="{html.escape(url,quote=True)}">Revisar y autorizar desde esta PC</a></p>
    <p>La solicitud vence en 5 minutos. No continúes si no has solicitado esta conexión.</p>
    </body></html>"""
    return html_out(page)

def local_host_ok(request):
    return request.headers.get("host","").lower() in (
        f"127.0.0.1:{LOCAL_PORT}",f"localhost:{LOCAL_PORT}")

async def approve_get(request):
    if not local_host_ok(request):
        return error("bad_host",403)
    rid=request.query_params.get("r","")
    with auth.connect() as db:
        row=db.execute("SELECT expires FROM requests WHERE id=?",(rid,)).fetchone()
    if not row or row[0] <= auth.now():
        return html_out("<h1>Solicitud caducada. Reinicia la conexión en Gemini.</h1>",410)
    nonce=secrets.token_urlsafe(24)
    signature=hmac.new(auth.KEY_PATH.read_bytes(),
                       (rid+":"+nonce).encode(),hashlib.sha256).hexdigest()
    page=f"""<!doctype html><html lang="es"><head><meta charset="utf-8">
    <meta name="referrer" content="no-referrer"><title>Aprobar Gemini · Vesper</title></head>
    <body style="font:17px system-ui;max-width:650px;margin:55px auto;line-height:1.6">
    <h1>Autorizar a Gemini a utilizar Vesper Unified</h1>
    <p><strong>Control completo:</strong> las 90 herramientas disponibles pueden
    leer y editar archivos, ejecutar terminal, controlar navegador e iniciar tareas.
    Autoriza únicamente si deseas dar estas capacidades a tu cuenta de Gemini.</p>
    <p>Los tokens caducan, y al cerrar la sesión de Vesper se revoca el acceso.</p>
    <form method="POST" action="/approve">
    <input type="hidden" name="r" value="{html.escape(rid,quote=True)}">
    <input type="hidden" name="proof" value="{signature}">
    <button style="font-size:18px;padding:12px" type="submit">Autorizar control completo</button>
    </form></body></html>"""
    response=html_out(page)
    response.set_cookie("vesper_gemini_csrf",nonce,path="/approve",httponly=True,
                        samesite="strict",max_age=300)
    return response

async def approve_post(request):
    if not local_host_ok(request) or request.headers.get("origin")!=LOCAL_ORIGIN:
        return error("invalid_origin",403)
    try:
        form=auth.form_data(await request.body())
        rid=form.get("r","")
        csrf=request.cookies.get("vesper_gemini_csrf","")
        actual=hmac.new(auth.KEY_PATH.read_bytes(),
                        (rid+":"+csrf).encode(),hashlib.sha256).hexdigest()
        if not csrf or not hmac.compare_digest(actual,form.get("proof","")):
            return error("invalid_csrf",403)
        cookie=request.cookies.get("vesper_session","")
        if not auth.owner_session(cookie):
            return html_out("<h1>No se encontró una sesión válida del propietario en Vesper. "
                            "Abre Vesper e inicia sesión en esta laptop.</h1>",401)
        with auth.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row=db.execute("SELECT client,callback,state,challenge,expires FROM requests WHERE id=?",
                           (rid,)).fetchone()
            if not row or row[4]<=auth.now():
                return error("expired_request",410)
            db.execute("DELETE FROM requests WHERE id=?",(rid,))
            code=secrets.token_urlsafe(48)
            db.execute("INSERT INTO codes VALUES(?,?,?,?,?,?,?)",
                       (auth.hash_token(code),row[0],row[1],row[3],auth.OWNER_ID,
                        auth.encrypt_cookie(cookie),auth.now()+120))
        response=RedirectResponse(auth.callback_url(row[1],code=code,state=row[2]),
                                  status_code=303)
        response.delete_cookie("vesper_gemini_csrf",path="/approve")
        response.headers["Cache-Control"]="no-store"
        response.headers["Referrer-Policy"]="no-referrer"
        return response
    except (ValueError,TypeError,UnicodeError):
        return error("invalid_request")

async def token(request):
    try:
        form=auth.form_data(await request.body())
        cid=form.get("client_id","")
        grant=form.get("grant_type","")
        with auth.connect() as db:
            if not db.execute("SELECT 1 FROM clients WHERE id=?",(cid,)).fetchone():
                return error("invalid_client",401)
            if form.get("resource") is not None and form["resource"] not in auth.ALLOWED_RESOURCES:
                return error("invalid_target")
            reuse_refresh = None
            if grant=="authorization_code":
                code,verifier=form.get("code",""),form.get("code_verifier","")
                callback=form.get("redirect_uri","")
                if not auth.VALID_VERIFIER.fullmatch(verifier):
                    return error("invalid_grant")
                db.execute("BEGIN IMMEDIATE")
                row=db.execute("SELECT client,callback,challenge,uid,session,expires "
                               "FROM codes WHERE digest=?",(auth.hash_token(code),)).fetchone()
                if not row or row[0]!=cid or row[1]!=callback or row[5]<=auth.now():
                    return error("invalid_grant")
                expected=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
                if not hmac.compare_digest(expected,row[2]):
                    return error("invalid_grant")
                encrypted=row[4]
                if not auth.owner_session(auth.decrypt_cookie(encrypted)):
                    return error("invalid_grant")
                db.execute("DELETE FROM codes WHERE digest=?",(auth.hash_token(code),))
            elif grant=="refresh_token":
                old=form.get("refresh_token","")
                db.execute("BEGIN IMMEDIATE")
                row=db.execute("SELECT client,uid,session,expires FROM tokens "
                               "WHERE digest=? AND refresh=1",(auth.hash_token(old),)).fetchone()
                if not row or row[0]!=cid or row[1]!=auth.OWNER_ID or row[3]<=auth.now():
                    return error("invalid_grant")
                encrypted=row[2]
                if not auth.owner_session(auth.decrypt_cookie(encrypted)):
                    return error("invalid_grant")
                reuse_refresh = old
            else:
                return error("unsupported_grant_type")
            result=auth.issue_tokens(db,cid,encrypted,reuse_refresh)
            db.execute("DELETE FROM tokens WHERE expires < ?",(auth.now(),))
        return json_out(result)
    except (ValueError,TypeError,KeyError,UnicodeError):
        return error("invalid_request")

async def revoke(request):
    try:
        form=auth.form_data(await request.body())
        cid=form.get("client_id","")
        value=form.get("token","")
        if value:
            with auth.connect() as db:
                if cid:
                    db.execute("DELETE FROM tokens WHERE digest=? AND client=?",
                               (auth.hash_token(value),cid))
                else:
                    db.execute("DELETE FROM tokens WHERE digest=?",
                               (auth.hash_token(value),))
    except (ValueError,TypeError,UnicodeError):
        pass
    return Response(status_code=200,headers={"Cache-Control":"no-store"})

PUBLIC_ROUTES=[
    Route("/.well-known/oauth-authorization-server",discovery),
    Route("/.well-known/oauth-protected-resource",protected_resource),
    Route("/.well-known/oauth-protected-resource/mcp",protected_resource),
    Route("/.well-known/oauth-protected-resource/vesper/mcp",protected_resource),
    Route("/register",register,methods=["POST"]),
    Route("/authorize",authorize),
    Route("/token",token,methods=["POST"]),
    Route("/revoke",revoke,methods=["POST"]),
]
LOCAL_ROUTES=[Route("/approve",approve_get),Route("/approve",approve_post,methods=["POST"])]
