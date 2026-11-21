"""Owner-bound OAuth state. Secrets and Vesper cookies never leave this process."""
import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PUBLIC = os.environ.get("VESPER_GEMINI_ORIGIN", "https://talon-monastery-batch.ngrok-free.dev").rstrip("/")
if not PUBLIC.startswith("https://") or "/" in PUBLIC[8:]:
    raise RuntimeError("Configure a public HTTPS origin, without path or userinfo")
RESOURCE = PUBLIC + "/mcp"
ALTERNATE_RESOURCE = PUBLIC + "/vesper/mcp"
ALLOWED_RESOURCES = frozenset((RESOURCE, ALTERNATE_RESOURCE))
OWNER_ID = int(os.environ.get("VESPER_GEMINI_OWNER_ID", "1"))
BASE = Path(os.environ.get("VESPER_GEMINI_DATA", str(Path.home() / "AppData/Local/vesper/secrets/gemini-full")))
BASE.mkdir(parents=True, exist_ok=True)
DB_PATH = BASE / "oauth.sqlite"
KEY_PATH = BASE / "owner-session.key"
if not KEY_PATH.exists():
    with os.fdopen(os.open(KEY_PATH, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as file:
        file.write(AESGCM.generate_key(bit_length=256))
AES = AESGCM(KEY_PATH.read_bytes())
REDIRECT_HOSTS = frozenset({
    "oauth-redirect.googleusercontent.com",
    "oauth-redirect-sandbox.googleusercontent.com",
    "oauth-redirect-test.googleusercontent.com",
})
VALID_VERIFIER = re.compile(r"^[A-Za-z0-9._~-]{43,128}$")
VALID_CHALLENGE = re.compile(r"^[A-Za-z0-9_-]{43}$")
NO_REDIRECT = urllib.request.build_opener(urllib.request.ProxyHandler({}),
                                         type("NoRedirect", (urllib.request.HTTPRedirectHandler,),
                                              {"redirect_request": lambda self, *args: None})())

def now():
    return int(time.time())

def hash_token(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()

def check_redirect(uri):
    if not isinstance(uri, str) or len(uri) > 2048:
        return False
    try:
        p = urllib.parse.urlsplit(uri)
        return (p.scheme == "https" and p.hostname in REDIRECT_HOSTS and
                p.username is None and p.password is None and p.port is None and
                (p.path.startswith("/r/") or p.path.startswith("/a/")) and
                not p.query and not p.fragment)
    except ValueError:
        return False

@contextmanager
def connect():
    db = sqlite3.connect(DB_PATH, timeout=5)
    try:
        db.execute("PRAGMA busy_timeout = 5000")
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()

def initialize():
    with connect() as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS clients(
                id TEXT PRIMARY KEY, callback TEXT NOT NULL, created INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS requests(
                id TEXT PRIMARY KEY, client TEXT NOT NULL, callback TEXT NOT NULL,
                state TEXT, challenge TEXT NOT NULL, expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS codes(
                digest TEXT PRIMARY KEY, client TEXT NOT NULL, callback TEXT NOT NULL,
                challenge TEXT NOT NULL, uid INTEGER NOT NULL, session BLOB NOT NULL,
                expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS tokens(
                digest TEXT PRIMARY KEY, client TEXT NOT NULL,
                uid INTEGER NOT NULL, session BLOB NOT NULL,
                refresh INTEGER NOT NULL, expires INTEGER NOT NULL);
        """)
    os.chmod(DB_PATH, 0o600)

initialize()

def encrypt_cookie(cookie):
    nonce = secrets.token_bytes(12)
    return nonce + AES.encrypt(nonce, cookie.encode(), b"vesper-gemini-owner")

def decrypt_cookie(data):
    return AES.decrypt(data[:12], data[12:], b"vesper-gemini-owner").decode()

def owner_session(cookie):
    """Only an actual Vesper app session for the configured owner may grant control."""
    if not isinstance(cookie, str) or len(cookie) > 512 or not re.fullmatch(r"[A-Za-z0-9._~%-]+", cookie):
        return False
    req = urllib.request.Request(
        "http://127.0.0.1:7785/api/auth/me",
        headers={"Cookie": "vesper_session=" + cookie, "Accept": "application/json"})
    try:
        with NO_REDIRECT.open(req, timeout=3) as response:
            payload = json.loads(response.read(2049))
        return (type(payload) is dict and payload.get("user_id") == OWNER_ID and
                payload.get("client") == "app")
    except (ValueError, OSError, urllib.error.URLError, UnicodeError):
        return False

def issue_tokens(db, client, encrypted, reuse_refresh=None):
    access = secrets.token_urlsafe(48)
    refresh = reuse_refresh or secrets.token_urlsafe(48)
    db.execute("INSERT INTO tokens VALUES (?,?,?,?,?,?)",
               (hash_token(access), client, OWNER_ID, encrypted, 0, now() + 900))
    if reuse_refresh:
        updated = db.execute(
            "UPDATE tokens SET expires=? WHERE digest=? AND client=? AND refresh=1",
            (now() + 2592000, hash_token(refresh), client))
        if updated.rowcount != 1:
            raise ValueError("refresh token no longer valid")
    else:
        db.execute("INSERT INTO tokens VALUES (?,?,?,?,?,?)",
                   (hash_token(refresh), client, OWNER_ID, encrypted, 1, now() + 2592000))
    return {"access_token": access, "token_type": "Bearer", "expires_in": 900,
            "refresh_token": refresh, "scope": "vesper:full"}

def check_access(value):
    if not value or len(value) > 200:
        return False
    with connect() as db:
        row = db.execute(
            "SELECT uid, session, expires FROM tokens WHERE digest=? AND refresh=0",
            (hash_token(value),)).fetchone()
    if not row or row[0] != OWNER_ID or row[2] <= now():
        return False
    try:
        return owner_session(decrypt_cookie(row[1]))
    except (ValueError, UnicodeError):
        return False

def callback_url(uri, **params):
    import urllib.parse
    return uri + "?" + urllib.parse.urlencode(params)

def form_data(data):
    import urllib.parse
    if len(data) > 8192:
        raise ValueError("form too large")
    parsed = urllib.parse.parse_qs(data.decode("utf-8"), keep_blank_values=True,
                                   max_num_fields=20, strict_parsing=False)
    if any(len(values) != 1 for values in parsed.values()):
        raise ValueError("duplicate form parameter")
    return {key: values[0] for key, values in parsed.items()}
