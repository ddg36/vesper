#!/usr/bin/env python3
"""Canjea un código de emparejamiento legítimo de Vesper (Settings -> Devices -> MCP).

Uso:
  python scripts/vesper_pair_redeem.py <code>
"""
import argparse
import json
import sys
import urllib.request
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
CONFIG_DIR = REPO_ROOT / "user" / "config"
TOKEN_FILE = CONFIG_DIR / "vesper-mcp-token.txt"
VESPER_URL = "http://127.0.0.1:7780"

def main():
    parser = argparse.ArgumentParser(description="Canjear código de emparejamiento Vesper MCP")
    parser.add_argument("code", help="Código de un solo uso generado en Vesper Settings -> Devices -> MCP")
    parser.add_argument("--label", default="Aurora MCP Bridge", help="Etiqueta para identificar este cliente en Vesper")
    args = parser.parse_args()

    code = args.code.strip()
    if not code:
        print("[ERROR] Código no puede estar vacío.", file=sys.stderr)
        sys.exit(1)

    print(f"[*] Canjeando código '{code}' en {VESPER_URL}/api/pair/redeem...")
    payload = json.dumps({"code": code, "label": args.label}).encode("utf-8")
    req = urllib.request.Request(
        f"{VESPER_URL}/api/pair/redeem",
        data=payload,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST"
    )

    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        error_body = e.read().decode("utf-8", errors="replace")
        print(f"[ERROR] HTTP {e.code}: {error_body}", file=sys.stderr)
        sys.exit(1)
    except Exception as e:
        print(f"[ERROR] Conexión fallida: {e}", file=sys.stderr)
        sys.exit(1)

    token = data.get("token")
    if not token:
        print(f"[ERROR] Respuesta no incluyó token de sesión: {data}", file=sys.stderr)
        sys.exit(1)

    # Guardar en archivo protegido
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    TOKEN_FILE.write_text(token.strip(), encoding="utf-8")
    print(f"[OK] Emparejamiento exitoso!")
    print(f"     Cliente: {data.get('client')}")
    print(f"     User ID: {data.get('user_id')}")
    print(f"     Session ID: {data.get('session_id')}")
    print(f"     Token guardado de forma segura en: {TOKEN_FILE}")

    # Probar conexión inmediata con Vesper MCP
    print(f"[*] Verificando acceso a {VESPER_URL}/api/mcp...")
    mcp_body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}).encode()
    mcp_req = urllib.request.Request(
        f"{VESPER_URL}/api/mcp",
        data=mcp_body,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST"
    )
    try:
        with urllib.request.urlopen(mcp_req, timeout=10) as mcp_resp:
            mcp_data = json.loads(mcp_resp.read().decode("utf-8"))
            tools = [t.get("name") for t in mcp_data.get("result", {}).get("tools", [])]
            print(f"[OK] Vesper MCP respondió correctamente. Total herramientas: {len(tools)}")
            print(f"     Herramientas de notas disponibles: {[t for t in tools if 'notes.' in t]}")
    except Exception as e:
        print(f"[WARN] Error al verificar catálogo Vesper MCP: {e}", file=sys.stderr)

if __name__ == "__main__":
    main()
