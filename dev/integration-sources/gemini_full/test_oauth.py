"""Isolated OAuth integration regression: no real owner session is captured."""
import asyncio
import base64
import hashlib
import json
import os
import re
import sys
import tempfile
import urllib.parse
from pathlib import Path
from unittest.mock import patch
import httpx

sys.path.insert(0,str(Path(__file__).resolve().parent))
tmp=tempfile.TemporaryDirectory(prefix="vesper-gemini-oauth-tests-")
os.environ["VESPER_GEMINI_DATA"]=tmp.name
import auth
import oauth
import server

CALLBACK="https://oauth-redirect.googleusercontent.com/r/integration-test"

async def main():
    transport=httpx.ASGITransport(app=server.public_app)
    local=httpx.ASGITransport(app=server.local_app)
    async with httpx.AsyncClient(transport=transport,base_url=auth.PUBLIC,follow_redirects=False) as client:
        async with httpx.AsyncClient(transport=local,base_url=oauth.LOCAL_ORIGIN,follow_redirects=False) as owner:
            meta=await client.get("/.well-known/oauth-authorization-server")
            assert meta.status_code==200
            assert meta.json()["code_challenge_methods_supported"]==["S256"]
            resource=await client.get("/.well-known/oauth-protected-resource/mcp")
            assert resource.json()["resource"]==auth.RESOURCE
            alternate=await client.get("/.well-known/oauth-protected-resource/vesper/mcp")
            assert alternate.status_code==200
            assert alternate.json()["resource"]==auth.ALTERNATE_RESOURCE
            alternate_unauth=await client.post("/vesper/mcp",json={"jsonrpc":"2.0","id":15,"method":"tools/list"})
            assert alternate_unauth.status_code==401
            assert "/.well-known/oauth-protected-resource/vesper/mcp" in alternate_unauth.headers["www-authenticate"]
            legacy=await client.post("/status/mcp",json={"jsonrpc":"2.0","id":14,"method":"tools/list"})
            assert legacy.status_code==200 and len(legacy.json()["result"]["tools"])==2
            print("PASS legacy diagnostic MCP preserved")
            print("PASS discovery / PKCE / resource metadata / alternate fresh URL")

            deny=await client.post("/register",json={"redirect_uris":["https://not-google.example/callback"]})
            assert deny.status_code==400
            reg=await client.post("/register",json={"redirect_uris":[CALLBACK],
                              "token_endpoint_auth_method":"none"})
            assert reg.status_code==201,reg.text
            cid=reg.json()["client_id"]
            print("PASS dynamic registration and callback allowlist")

            unauth=await client.post("/mcp",json={"jsonrpc":"2.0","id":1,"method":"tools/list"})
            assert unauth.status_code==401 and "resource_metadata" in unauth.headers.get("www-authenticate","")
            badtoken=await client.post("/mcp",headers={"Authorization":"Bearer invalid"},
                                json={"jsonrpc":"2.0","id":1,"method":"tools/list"})
            assert badtoken.status_code==401
            print("PASS default deny / bearer challenge")

            verifier="V"*64
            challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
            q={"response_type":"code","client_id":cid,"redirect_uri":CALLBACK,
               "state":"state-123","code_challenge":challenge,
               "code_challenge_method":"S256","resource":auth.RESOURCE,"scope":"vesper:full"}
            auth_start=await client.get("/authorize",params=q)
            assert auth_start.status_code==200,auth_start.text[:150]
            rid=re.search(r"approve\?r=([\w-]+)",auth_start.text).group(1)
            invalid=await client.get("/authorize",params={**q,"code_challenge_method":"plain"})
            assert invalid.status_code==400
            # Gemini's OAuth state may exceed 1,400 characters; do not reject it.
            long_state=await client.get("/authorize",params={**q,"state":"x"*1600, "resource":auth.ALTERNATE_RESOURCE})
            assert long_state.status_code==200,long_state.text[:250]
            too_long=await client.get("/authorize",params={**q,"state":"x"*4200})
            assert too_long.status_code==400
            print("PASS authorize validates PKCE + resource + client + Google long state")

            view=await owner.get("/approve",params={"r":rid})
            assert view.status_code==200
            proof=re.search(r'name="proof" value="([a-f0-9]+)"',view.text).group(1)
            csrf=view.cookies["vesper_gemini_csrf"]
            bad_origin=await owner.post("/approve",data={"r":rid,"proof":proof},
                                        headers={"Cookie":"vesper_gemini_csrf="+csrf+"; vesper_session=ownertest"})
            assert bad_origin.status_code==403
            with patch.object(auth,"owner_session",lambda cookie: cookie=="ownertest"):
                not_owner=await owner.post("/approve",data={"r":rid,"proof":proof},
                               headers={"Origin":oauth.LOCAL_ORIGIN,"Cookie":"vesper_gemini_csrf="+csrf})
                assert not_owner.status_code==401

                allowed=await owner.post("/approve",data={"r":rid,"proof":proof},
                               headers={"Origin":oauth.LOCAL_ORIGIN,
                                        "Cookie":"vesper_gemini_csrf="+csrf+"; vesper_session=ownertest"})
                assert allowed.status_code==303,allowed.text[:90]
                redirect=urllib.parse.urlsplit(allowed.headers["location"])
                params=urllib.parse.parse_qs(redirect.query)
                code=params["code"][0]
                assert params["state"]==["state-123"] and redirect.hostname=="oauth-redirect.googleusercontent.com"
                print("PASS local owner consent / CSRF / no-owner denial")

                form={"grant_type":"authorization_code","client_id":cid,
                      "code":code,"redirect_uri":CALLBACK,"code_verifier":"Z"*64}
                wrong=await client.post("/token",data=form)
                assert wrong.status_code==400
                correct=await client.post("/token",data={**form,"code_verifier":verifier})
                assert correct.status_code==200,correct.text[:130]
                tokens=correct.json()
                replay=await client.post("/token",data={**form,"code_verifier":verifier})
                assert replay.status_code==400
                print("PASS PKCE exchange, one-use code, token issue")

                headers={"Authorization":"Bearer "+tokens["access_token"]}
                listed=await client.post("/mcp",headers=headers,json={
                    "jsonrpc":"2.0","id":3,"method":"tools/list","params":{}})
                assert listed.status_code==200,listed.text[:380]
                result=listed.json()["result"]["tools"]
                names={t["name"] for t in result}
                assert len(names)>=80 and "bash" in names and "write" in names
                print("PASS authenticated real Vesper gateway catalog:",len(names),"tools")

                wrongtool=await client.post("/mcp",headers={"Authorization":"Bearer not-a-token"},
                                            json={"jsonrpc":"2.0","id":4,"method":"tools/call",
                                                  "params":{"name":"bash","arguments":{"command":"pwd"}}})
                assert wrongtool.status_code==401
                print("PASS unauthenticated shell invocation denied")

                refresh=await client.post("/token",data={"grant_type":"refresh_token",
                                           "client_id":cid,"refresh_token":tokens["refresh_token"]})
                assert refresh.status_code==200,refresh.text[:150]
                assert refresh.json()["refresh_token"] == tokens["refresh_token"]
                again=await client.post("/token",data={"grant_type":"refresh_token",
                                           "client_id":cid,"refresh_token":tokens["refresh_token"]})
                assert again.status_code==200
                assert again.json()["refresh_token"] == tokens["refresh_token"]
                print("PASS persistent refresh-token renewal")

                revoked=await client.post("/revoke",data={"client_id":cid,"token":tokens["access_token"]})
                assert revoked.status_code==200
                denied=await client.post("/mcp",headers=headers,json={
                    "jsonrpc":"2.0","id":5,"method":"tools/list"})
                assert denied.status_code==401
                print("PASS token revocation")

            last=refresh.json()["access_token"]
            expired=await client.post("/mcp",headers={"Authorization":"Bearer "+last},json={
                "jsonrpc":"2.0","id":6,"method":"tools/list"})
            assert expired.status_code==401
            print("PASS session revocation immediately invalidates access")

    tmp.cleanup()

if __name__=="__main__":
    asyncio.run(main())
