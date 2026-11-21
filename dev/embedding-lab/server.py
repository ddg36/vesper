import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from sentence_transformers import SentenceTransformer
import numpy as np
p = Path(__file__).parent
base = [
("Una ciudad futurista de noche bajo la lluvia, con luces de neón y reflejos cinematográficos.","00:12","video"),
("Uso Moonshine para transcribir voz en español sin mandar audio a la nube.","00:43","video"),
("La tarjeta gráfica y la memoria determinan el rendimiento de ComfyUI.","01:25","video"),
("Necesito comprar arroz, huevos, tomates y pan para esta semana.","02:03","nota"),
("A woman walks through Tokyo at night while the camera tracks her movements.","03:18","video"),
("Try cinematic lighting, natural motion and coherent camera movement for AI-generated video.","04:51","video")]
model=SentenceTransformer("hotchpotch/bekko-embedding-v1-a8m", device="cpu", local_files_only=True)
items=[{"text":t,"time":m,"kind":k} for t,m,k in base]
vectors=model.encode([x["text"] for x in items], normalize_embeddings=True)
class Handler(BaseHTTPRequestHandler):
 def reply(self, data):
  body=json.dumps(data,ensure_ascii=False).encode()
  self.send_response(200)
  self.send_header("Content-Type","application/json")
  self.send_header("Content-Length",str(len(body)))
  self.end_headers()
  self.wfile.write(body)
 def do_GET(self):
  if self.path=="/api/items": return self.reply({"items":items})
  body=(p/"index.html").read_bytes()
  self.send_response(200)
  self.send_header("Content-Type","text/html; charset=utf-8")
  self.end_headers()
  self.wfile.write(body)
 def do_POST(self):
  global items,vectors
  size=min(int(self.headers.get("Content-Length",0)),16000)
  data=json.loads(self.rfile.read(size)) if size else {}
  if self.path=="/api/search":
   query=data.get("query","")
   scores=vectors@model.encode(query,normalize_embeddings=True)
   order=np.argsort(-scores)
   return self.reply({"results":[{**items[int(i)],"score":float(scores[int(i)])} for i in order]})
  if self.path=="/api/add":
   text=data.get("text","")
   if text:
    items.append({"text":text[:3000],"time":"—","kind":"nota"})
    vectors=np.vstack([vectors,model.encode(text[:3000],normalize_embeddings=True)])
   return self.reply({"items":items})
  if self.path=="/api/reset":
   items=[{"text":t,"time":m,"kind":k} for t,m,k in base]
   vectors=model.encode([x["text"] for x in items],normalize_embeddings=True)
   return self.reply({"items":items})
  self.reply({})
 def log_message(self,*args): pass
print("Embedding lab listening on 127.0.0.1:8765",flush=True)
HTTPServer(("127.0.0.1",8765),Handler).serve_forever()
