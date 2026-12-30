# What this does, in plain English:
# Asks Linear what changed on a shared team since the last check, and
# prints JSON {"pings": [...], "issues": [...], "answered": {...}}: the changes worth a ping,
# every open issue (for the mod's pane), and, for each issue that changed, when your own side
# last commented on it (so the pane can clear a card that was answered elsewhere). A ping is:
#   1. a comment by anyone other than the person signed in, or
#   2. an issue moving into your "waiting on us" status (--waiting).
# Read-only on Linear. Two ways in (--server):
#   - Linear's own MCP server (default https://mcp.linear.app/mcp), signed in as you once with
#     --login (browser sign-in). Tokens live in ~/.marexec-ping/auth.json, encrypted for your
#     Windows login (DPAPI), or readable only by you on Mac/Linux. Refreshed by itself.
#   - Aperture (any http:// address, e.g. http://aperture/v1/mcp): no keys, Aperture trusts this
#     machine's Tailscale identity. --connector names its Linear connection (e.g. "Linear" or
#     "Linearjoe"); its tools are then called "<connector>_list_issues" and so on.
# An empty --connector (the default) calls the tools by their bare names (list_issues, ...).
# Remembers what it saw in ~/.marexec-ping/state.json (or $MAREXEC_PING_HOME). The first run only
# records what is there now and prints []. A failed call exits 1, logs to errors.log and does
# NOT move the "last checked" time, so nothing is skipped. Two copies never run at once.
# It also does the two writes the pane's buttons ask for, only when called for them:
#   --post MAREXEC-7   posts the text it reads on stdin as a comment (as the signed-in login) and
#                    prints {"ok": true, "commentId": ...} only once a fresh read shows that comment
#   --move MAREXEC-7 --status "Waiting on Marco's Team"   moves the issue to that status and prints
#                    the status Linear shows after it ({"ok": true, "status", "statusType"})
# And one read for Build it: --comment MAREXEC-7 --comment-id <id|description> prints that comment's
# text (or the issue description), so the pane can freeze the approved change by hash.
# Usage: python3 marexec_ping.py --login        (once: opens Linear in the browser, click Authorize)
#        python3 marexec_ping.py --team "Marco - Exec" --waiting "Waiting on Joe's Team"
#        python3 marexec_ping.py --selftest   (offline checks, no network)
# Exit 2 = the Linear sign-in is missing or expired: run --login again.
import argparse, base64, hashlib, http.server, json, os, re, secrets, sys, time, urllib.error, urllib.parse, urllib.request, webbrowser
from datetime import datetime, timedelta, timezone

HOME = os.environ.get("MAREXEC_PING_HOME") or os.path.join(os.path.expanduser("~"), ".marexec-ping")
STATE = os.path.join(HOME, "state.json")
LOCK = os.path.join(HOME, "lock")
ERRLOG = os.path.join(HOME, "errors.log")
LINEAR_MCP = "https://mcp.linear.app/mcp"
SIGN_IN_AGAIN = "Linear sign-in needed: run /marexec-login (or marexec_ping.py --login), then try again."
UA = {"User-Agent": "marexec-ping/0.3", "Accept": "application/json"}


class AuthError(Exception):
    pass


def tool(connector, name):
    """Aperture prefixes each tool with its connection name; Linear's own server does not."""
    return f"{connector}_{name}" if connector else name


def s256(verifier):
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()


def pkce():
    v = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    return v, s256(v)


def _get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def _post(url, data, as_json=False):
    body = json.dumps(data).encode() if as_json else urllib.parse.urlencode(data).encode()
    ct = "application/json" if as_json else "application/x-www-form-urlencoded"
    req = urllib.request.Request(url, body, dict(UA, **{"Content-Type": ct}), method="POST")
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))


def _dpapi(data, protect):
    """Windows DPAPI: only this Windows login on this machine can decrypt."""
    import ctypes
    from ctypes import wintypes

    class Blob(ctypes.Structure):
        _fields_ = [("n", wintypes.DWORD), ("p", ctypes.POINTER(ctypes.c_char))]
    buf = ctypes.create_string_buffer(data, len(data))
    src, out = Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), Blob()
    fn = ctypes.windll.crypt32.CryptProtectData if protect else ctypes.windll.crypt32.CryptUnprotectData
    if not fn(ctypes.byref(src), None, None, None, None, 0x1, ctypes.byref(out)):  # 0x1: never show UI
        raise OSError("DPAPI failed")
    try:
        return ctypes.string_at(out.p, out.n)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.cast(out.p, ctypes.c_void_p))


def _seal(b):
    return b"dpapi:" + base64.b64encode(_dpapi(b, True)) if os.name == "nt" else b


def _unseal(b):
    return _dpapi(base64.b64decode(b[6:]), False) if b.startswith(b"dpapi:") else b


def _write_private(path, b):
    """Owner-only file (chmod 600 on Mac/Linux), swapped in whole so a crash never leaves half a file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0), 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(b)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


class Auth:
    """The Linear sign-in: {server, client_id, token_endpoint, refresh_token, access_token, expires_at}."""
    path = os.path.join(HOME, "auth.json")

    def __init__(self, d, post=None):
        self.d, self.post = d, post or _post

    @classmethod
    def load(cls, server):
        try:
            d = json.loads(_unseal(open(cls.path, "rb").read()))
        except Exception:
            raise AuthError(SIGN_IN_AGAIN) from None
        if d.get("server") != server:
            raise AuthError(SIGN_IN_AGAIN)
        return cls(d)

    def save(self):
        _write_private(self.path, _seal(json.dumps(self.d).encode()))

    def take(self, t):
        if not t.get("access_token"):
            raise AuthError(SIGN_IN_AGAIN)
        self.d.update(access_token=t["access_token"], expires_at=time.time() + float(t.get("expires_in") or 3600))
        if t.get("refresh_token"):  # the server may rotate it
            self.d["refresh_token"] = t["refresh_token"]

    def token(self):
        if time.time() > self.d.get("expires_at", 0) - 60:
            self.refresh()
        return self.d["access_token"]

    def refresh(self):
        if not self.d.get("refresh_token"):
            raise AuthError(SIGN_IN_AGAIN)
        try:
            t = self.post(self.d["token_endpoint"], {"grant_type": "refresh_token", "refresh_token": self.d["refresh_token"],
                                                     "client_id": self.d["client_id"], "resource": self.d["server"]})
        except urllib.error.HTTPError as e:
            if e.code in (400, 401):  # refresh token revoked or expired; anything else is an ordinary failed check
                raise AuthError(SIGN_IN_AGAIN) from None
            raise
        self.take(t)
        self.save()


# 0.3.1: Linear serves two sets of tool names, and a connection gets one of them. Every call site
# here keeps the old snake_case names. Names.uses_new() asks the connection once which tools it has:
# any old name listed means the old set, sent unchanged (exactly as before). A connection that lists
# only the new PascalCase set goes through NewSet (ported from arrex-ping 0.4.2): issues are reached
# by their uuid, comments are read through the issue, a status move needs the state's id. A new-set
# tool this script needs that is missing is refused before anything is sent.
OLD_OPS = ("whoami", "list_issues", "list_comments", "get_issue", "save_comment", "save_issue")
NEEDS = {"whoami": ["GetCurrentUser"], "list_issues": ["SearchEntities", "ListIssues"],
         "list_comments": ["RetrieveEntities"], "get_issue": ["RetrieveEntities"],
         "save_comment": ["RetrieveEntities", "PostComment"], "save_issue": ["RetrieveEntities", "UpdateIssue"]}


def split(name):
    """A tool name back into (connector, old name): "Linear_list_issues" or, on Linear's own server, "list_issues"."""
    for op in OLD_OPS:
        if name == op:
            return "", op
        if name.endswith("_" + op):
            return name[:-len(op) - 1], op
    return "", name


class Names:
    def __init__(self, list_tools):
        self._list, self._tools = list_tools, None

    def tools(self):
        if self._tools is None:
            try:
                self._tools = {t["name"] for t in self._list()}
            except Exception:
                self._tools = set()  # no tool list: behave exactly as before (old names)
        return self._tools

    def uses_new(self, name):
        """True when this call must go through NewSet. Raises (nothing sent) when the connection shows
        the new set but lacks a tool this call needs."""
        conn, op = split(name)
        tools = self.tools()
        if op not in OLD_OPS or not tools or name in tools:
            return False
        if any(tool(conn, o) in tools for o in OLD_OPS):
            return False  # old names listed: a missing one is a cut list, not a switch
        if not any(tool(conn, n) in tools for need in NEEDS.values() for n in need):
            return False  # no sign of the new set either: send the old name as before
        missing = [n for n in NEEDS[op] if tool(conn, n) not in tools]
        if missing:
            raise RuntimeError(f"new Linear tools: {', '.join(missing)} not on this connection: nothing was sent")
        return True


def _new_comment(c):
    """A new-set comment in the old shape; the duplicate check and Post's confirm need id, time, author."""
    if not (isinstance(c, dict) and c.get("id") and c.get("createdAt") and (c.get("author") or {}).get("id")):
        raise RuntimeError("a new-set comment came without its id, createdAt or author id")
    return {"id": c["id"], "body": _stored(c.get("body")), "createdAt": c["createdAt"],
            "author": {"id": c["author"]["id"], "name": c["author"].get("name")}, "quotedText": c.get("quotedText")}


def _new_issue(i):
    if not isinstance(i, dict) or not i.get("identifier"):
        raise RuntimeError("a new-set issue came without its identifier")
    if isinstance(i.get("status"), dict):
        s = i["status"]
        i = dict(i, status=s.get("name"), statusType=i.get("statusType") or s.get("type"))
    if "status" in i and not (isinstance(i["status"], str) and i.get("statusType")):
        raise RuntimeError("the new set gave a status with no name or type: a closed issue could read as open")
    out = dict(i, id=i["identifier"], uuid=i.get("id"))
    if isinstance(i.get("creator"), dict):
        out["createdById"] = i["creator"].get("id")
    return out


def _since_date(v):
    """ListIssues filters by day or duration, not by time: widen an ISO time to the day before."""
    if not v or str(v).startswith(("-P", "P")):
        return v
    d = datetime.fromisoformat(str(v).replace("Z", "+00:00")) - timedelta(days=1)
    return d.date().isoformat()


class NewSet:
    """The old calls, answered with Linear's newer tools and given back in the old shapes."""
    def __init__(self, conn, raw):
        self.conn, self.raw, self._team, self._uuid = conn, raw, {}, {}

    def t(self, name, args, lenient=False):
        return self.raw(tool(self.conn, name), args, lenient)

    def retrieve(self, ident, select):
        r = self.t("RetrieveEntities", {"entities": [{"type": "Issue", "id": ident}], "selectByType": {"Issue": select}})
        es = (r or {}).get("entities") or []
        if len(es) != 1 or es[0].get("trashed"):
            raise RuntimeError(f"issue {ident} not found")
        if es[0].get("identifier") and str(es[0]["identifier"]).upper() != str(ident).upper():
            raise RuntimeError(f"asked for {ident}, Linear gave {es[0]['identifier']}")
        if es[0].get("id"):
            self._uuid[ident] = es[0]["id"]
        return es[0]

    def uuid(self, ident):
        return self._uuid.get(ident) or self.retrieve(ident, {"identifier": True})["id"]

    def team_id(self, name):
        if name not in self._team:
            r = self.t("SearchEntities", {"entityType": "Team", "queries": [name]})
            hits = [x for x in (r or {}).get("results") or []
                    if x.get("name") == name or str(x.get("name", "")).endswith(f" \u203a {name}") or x.get("key") == name]
            if len(hits) != 1:
                raise RuntimeError(f"team {name!r}: {len(hits)} matches on the new tools")
            self._team[name] = hits[0]["id"]
        return self._team[name]

    def run(self, op, args):
        if op == "whoami":
            uid = ((self.t("GetCurrentUser", {}) or {}).get("user") or {}).get("id")
            if not uid:
                raise RuntimeError("GetCurrentUser gave no user id")
            return {"user": {"id": uid}}
        if op == "list_issues":
            skip = int(args.get("cursor") or 0)
            q = {"view": {"type": "Team", "teamId": self.team_id(args["team"]), "facet": "all"},
                 "limit": min(int(args.get("limit") or 50), 50), "skip": skip, "orderBy": "updatedAt",
                 "select": {"identifier": True, "title": True, "status": True, "statusType": True,
                            "updatedAt": True, "createdAt": True, "creator": True}}
            if args.get("updatedAt"):
                q["filter"] = {"updatedAt": {"$after": _since_date(args["updatedAt"])}}
            r = self.t("ListIssues", q) or {}
            items, total, page = r.get("issues"), r.get("totalCount"), r.get("page") or {}
            if page.get("offset", skip) != skip:
                raise RuntimeError("ListIssues ignored skip: refusing a page that would repeat")
            nxt = skip + len(items) if isinstance(items, list) else skip
            # 0.4.3: Linear dropped totalCount for page.hasMore (12-23). Either one says if more follow;
            # with neither, refuse: a board read in part would look like closed issues.
            more = page.get("hasMore")
            if not isinstance(more, bool):
                more = nxt < total if isinstance(total, int) else None
            if not isinstance(items, list) or more is None:
                raise RuntimeError("the ListIssues reply has no issues list, or neither page.hasMore nor totalCount")
            if more and not items:
                raise RuntimeError("ListIssues says more follow but gave none: refusing a part of the board")
            return {"issues": [_new_issue(i) for i in items], "hasNextPage": more, "cursor": str(nxt)}
        if op == "list_comments":
            # Comments come oldest first, in windows: read them all, then give the newest first.
            out, off = [], 0
            while True:
                e = self.retrieve(args["issueId"], {"comments": {"offset": off, "limit": 50, "select": {
                    "id": True, "body": True, "createdAt": True, "author": True, "quotedText": True}}})
                w = e.get("comments") or {}
                items, page = w.get("items"), w.get("page") or {}
                if not isinstance(items, list):
                    raise RuntimeError("the comments reply has no items list")
                out += [_new_comment(c) for c in items]
                if not page.get("hasMore") or not items:
                    break
                if off > 5000:
                    raise RuntimeError(f"{args['issueId']}: more than 5000 comments; not read in part")
                off += len(items)
            out.sort(key=lambda c: c["createdAt"], reverse=True)
            lim = args.get("limit") if args.get("orderBy") else None  # a scan pages through all of them
            return {"comments": out[:lim] if lim else out, "hasNextPage": False, "cursor": None}
        if op == "get_issue":
            fields = args.get("fields") or ["title", "description", "status", "statusType"]
            sel = {("creator" if f == "createdById" else f): True for f in ["identifier", "title", *fields]}
            return _new_issue(self.retrieve(args["id"], sel))
        if op == "save_comment":
            if set(args) != {"issueId", "body"}:
                raise RuntimeError("only a new comment is translated, never an edit: nothing was sent")
            self.t("PostComment", {"target": {"type": "Issue", "id": self.uuid(args["issueId"])}, "body": args["body"]}, lenient=True)
            return {}  # its reply is not trusted as the comment's id: Post confirms on a re-read
        if op == "save_issue":
            if set(args) != {"id", "state"}:
                raise RuntimeError("only a status move is translated: nothing was sent")
            e = self.retrieve(args["id"], {"identifier": True, "team": {"select": {"issueStates": {"select": {"id": True, "name": True}}}}})
            states = [s for s in ((e.get("team") or {}).get("issueStates") or []) if s.get("name") == args["state"]]
            if len(states) != 1:
                raise RuntimeError(f"status {args['state']!r}: {len(states)} matches on this team: nothing was sent")
            self.t("UpdateIssue", {"issue": {"id": e["id"]}, "state": {"id": states[0]["id"]}}, lenient=True)
            return {}
        raise RuntimeError(f"{op} is not mapped")


class Mcp:
    """MCP over Streamable HTTP. auth=None is Aperture mode: no header, Aperture trusts the tailnet."""
    def __init__(self, url, auth=None, opener=None):
        self.url, self.auth, self.sid, self.proto = url, auth, None, None
        self.open = opener or urllib.request.urlopen
        r = self._rpc({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
            "protocolVersion": "2025-06-18", "capabilities": {},
            "clientInfo": {"name": "marexec-ping", "version": "0.3"}}})
        self.proto = ((r or {}).get("result") or {}).get("protocolVersion")
        self._rpc({"jsonrpc": "2.0", "method": "notifications/initialized"})
        self.names = Names(self.list_tools)

    def list_tools(self):
        out, cursor = [], None
        while True:
            res = self._rpc({"jsonrpc": "2.0", "id": 2, "method": "tools/list",
                             "params": {"cursor": cursor} if cursor else {}})
            out += res["result"]["tools"]
            cursor = res["result"].get("nextCursor")
            if not cursor or len(out) > 5000:  # a cursor that never ends must not hang the check
                return out

    def _rpc(self, obj, retry=True):
        h = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": UA["User-Agent"]}
        if self.sid:
            h["Mcp-Session-Id"] = self.sid
        if self.proto:
            h["MCP-Protocol-Version"] = self.proto
        if self.auth:
            h["Authorization"] = "Bearer " + self.auth.token()
        req = urllib.request.Request(self.url, json.dumps(obj).encode(), h, method="POST")
        try:
            with self.open(req, timeout=60) as r:
                self.sid = r.headers.get("Mcp-Session-Id") or self.sid
                t = r.read().decode("utf-8")
        except urllib.error.HTTPError as e:
            if e.code == 401 and self.auth and retry:  # token went stale early: refresh once, try again
                self.auth.refresh()
                return self._rpc(obj, False)
            if e.code == 401 and self.auth:
                raise AuthError(SIGN_IN_AGAIN) from None
            raise
        if "data:" in t:
            t = [l[5:] for l in t.splitlines() if l.startswith("data:")][-1]
        return json.loads(t) if t.strip() else None

    def call(self, name, args, lenient=False):
        """lenient: an answer that is not JSON comes back as None instead of raising (a tool error still raises)."""
        if self.names.uses_new(name):
            conn, op = split(name)
            return NewSet(conn, self.raw).run(op, args)
        return self.raw(name, args, lenient)

    def raw(self, tool, args, lenient=False):
        res = self._rpc({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                         "params": {"name": tool, "arguments": args}})
        if res.get("error") or res["result"].get("isError"):
            raise RuntimeError(f"{tool} failed")  # no response text: it may hold data
        # On the MCP version this script speaks, the newer tools send the JSON here and only YAML as text.
        if isinstance(res["result"].get("structuredContent"), dict):
            return res["result"]["structuredContent"]
        try:
            parts = [c.get("text", "") for c in res["result"]["content"]]
            # 0.3.1: the newer tools send each reply twice, a YAML copy then a JSON one: take the JSON part.
            js = [p for p in parts if p.lstrip()[:1] in ("{", "[")] if len(parts) > 1 else []
            try:
                out = json.loads(js[-1]) if js else json.loads("".join(parts))
            except ValueError:
                out = json.loads("".join(parts))
        except ValueError:
            if lenient:
                return None
            raise
        return out

    def all_pages(self, tool, args, key):
        out, cursor = [], None
        while True:
            page = self.call(tool, dict(args, **({"cursor": cursor} if cursor else {})))
            out += page[key]
            if not page.get("hasNextPage"):
                return out
            cursor = page["cursor"]


def connect(a, opener=None):
    # A Bearer token only ever goes over https. Plain http is Aperture on the tailnet: no token at all.
    return Mcp(a.server, Auth.load(a.server) if a.server.startswith("https://") else None, opener)


class _Catch(http.server.BaseHTTPRequestHandler):
    """Catches the browser coming back from Linear with ?code=... on 127.0.0.1."""
    def do_GET(self):
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(self.path).query))
        if "code" in q or "error" in q:
            self.server.got = q
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.end_headers()
        self.wfile.write(b"Signed in. You can close this tab and go back to Claude Code." if "code" in q
                         else b"Sign-in did not finish. Go back to Claude Code.")

    def log_message(self, *args):  # never print the code
        pass


def login(a):
    """OAuth 2.1 sign-in: discover the server's sign-in endpoints, register this copy (DCR) unless
    --client-id is given, open the browser, catch the code on 127.0.0.1, swap it (with PKCE) for tokens."""
    if not a.server.startswith("https://"):
        print("This address is Aperture: it needs no sign-in.")
        return
    u = urllib.parse.urlsplit(a.server)
    origin = f"{u.scheme}://{u.netloc}"
    try:
        prm = _get(f"{origin}/.well-known/oauth-protected-resource{u.path}")
    except urllib.error.HTTPError:
        prm = _get(f"{origin}/.well-known/oauth-protected-resource")
    issuer = prm["authorization_servers"][0].rstrip("/")
    asm = _get(f"{issuer}/.well-known/oauth-authorization-server")
    srv = http.server.HTTPServer(("127.0.0.1", a.port), _Catch)
    srv.timeout, srv.got = 5, None
    redirect = f"http://127.0.0.1:{srv.server_port}/callback"
    client_id = a.client_id
    if not client_id:
        if not asm.get("registration_endpoint"):
            raise SystemExit("This server does not let apps register themselves. Ask Joe for a client id, "
                             "then run --login --client-id <id> --port <its redirect port>.")
        client_id = _post(asm["registration_endpoint"], {
            "client_name": "marexec-ping", "redirect_uris": [redirect], "token_endpoint_auth_method": "none",
            "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"]}, as_json=True)["client_id"]
    verifier, challenge = pkce()
    state = secrets.token_urlsafe(24)
    url = asm["authorization_endpoint"] + "?" + urllib.parse.urlencode({
        "response_type": "code", "client_id": client_id, "redirect_uri": redirect, "state": state,
        "code_challenge": challenge, "code_challenge_method": "S256", "resource": a.server,
        "scope": " ".join(prm.get("scopes_supported") or ["read", "write"])})
    print("Opening Linear in your browser. Click Authorize there within 4 minutes.", flush=True)
    if not webbrowser.open(url):
        print("No browser opened. Open this address yourself:\n" + url, flush=True)
    end = time.time() + 240  # under the mod's 5-minute limit on the script
    try:
        while srv.got is None and time.time() < end:
            srv.handle_request()
    finally:
        srv.server_close()
    q = srv.got or {}
    if q.get("state") != state or "code" not in q:
        raise SystemExit("Sign-in did not finish (no answer, denied, or a mismatched reply). Run it again.")
    if q.get("iss") and q["iss"].rstrip("/") != asm.get("issuer", issuer).rstrip("/"):
        raise SystemExit("Sign-in answer came from the wrong server. Run it again.")
    t = _post(asm["token_endpoint"], {"grant_type": "authorization_code", "code": q["code"], "redirect_uri": redirect,
                                      "client_id": client_id, "code_verifier": verifier, "resource": a.server})
    auth = Auth({"server": a.server, "client_id": client_id, "token_endpoint": asm["token_endpoint"],
                 "refresh_token": t.get("refresh_token")})
    auth.take(t)
    auth.save()
    me = Mcp(a.server, auth).call(tool(a.connector, "whoami"), {})["user"]
    print(f"Signed in to Linear as {me.get('name') or me.get('email') or 'you'}.")


def _after(a, b):
    """True only when ISO time a is clearly later than ISO time b. Anything unreadable is False."""
    try:
        p = lambda t: datetime.fromisoformat(t.replace("Z", "+00:00"))
        return p(a) > p(b)
    except Exception:
        return False


def plain(s):
    """Text as an agent tag reads: no markdown or escape marks, straight apostrophes, no leading space."""
    return re.sub(r"[\\*_`]", "", s or "").replace("\u2018", "'").replace("\u2019", "'").lstrip()


def is_before_change(body, tag):
    # The post says so in its first line ("[Joe's agent] Before-change ...", "[Joe's agent] MAREXEC-58
    # before-change: ..."), not a reply that mentions one further down.
    p = plain(body)
    return p.startswith(tag) and re.search(r"before[- ]change", p.split("\n", 1)[0], re.I) is not None


def ship_candidate(desc, comments, me, tag):
    """0.3.1: a hint, never a verdict. Our side's newest tagged before-change (a comment by this login,
    or the description) that has at least one comment from the other side after it. The start-work
    skill reads it and judges whether that reply is a go."""
    # Inline description comments (quotedText) are notes on the text, not replies.
    cs = sorted((c for c in comments if not c.get("quotedText")), key=lambda c: c.get("createdAt") or "")
    pick = ("description", "") if is_before_change(desc, tag) else None
    for c in cs:
        if (c.get("author") or {}).get("id") == me and is_before_change(c.get("body"), tag):
            pick = (c["id"], c.get("createdAt") or "")
    if not pick:
        return None
    after = [c for c in cs if (c.get("createdAt") or "") > pick[1]]
    replies = [c for c in after if (c.get("author") or {}).get("id") != me]
    # Only while the other side spoke last: once we have answered their reply (or shipped and posted
    # the after), it is no longer a fresh go waiting on us, and it would crowd the shortlist.
    if not replies or (after[-1].get("author") or {}).get("id") == me:
        return None
    return {"comment": pick[0], "replies": len(replies)}


def scan_column(ap, L, mine, cache, me, tag, known=None, log=None, read=None):
    """Ship candidates for the issues in our column. Re-reads only issues whose updatedAt moved; one
    issue that fails keeps its old cache entry and is logged, so it never breaks the whole check.
    read (0.4.0): gets the comments of each issue it read, for Latest."""
    ready, out = {}, {}
    for i in mine:
        hit = cache.get(i["id"])
        if not hit or hit.get("updatedAt") != i["updatedAt"]:
            try:
                cs = (known or {}).get(i["id"])
                if cs is None:
                    cs = ap.all_pages(tool(L, "list_comments"), {"issueId": i["id"], "limit": 250}, "comments")
                    if read is not None:
                        read[i["id"]] = cs
                got = ap.call(tool(L, "get_issue"), {"id": i["id"], "fields": ["description"]})
                desc = (got.get("issue", got) or {}).get("description") or ""
                hit = {"updatedAt": i["updatedAt"], "cand": ship_candidate(desc, cs, me, tag)}
            except Exception as e:
                if log:
                    log(f"scan {i['id']} {type(e).__name__}: {str(e)[:120]}")
                if not hit:
                    continue
        out[i["id"]] = hit
        if hit["cand"]:
            ready[i["id"]] = hit["cand"]
    return ready, out


CLOSED = ("completed", "canceled")


def find_pings(issues, state, me, waiting, closed_out=None):
    """issues: [{id, title, status, comments:[{id, author:{id,name}}]}]. Returns (pings, new_state).
    closed_out (0.4.0): gets {id, title, status} for each issue closed since the last check, by anyone."""
    seen = set(state.get("seen_comments", []))
    status = dict(state.get("status", {}))
    types = dict(state.get("status_type", {}))
    first = not state.get("last_run")
    pings = []
    for i in issues:
        # 0.4.0 (D1): a comment on an issue that is already closed wakes the session like any other;
        # the flag tells the mod and the prompt that the issue is closed.
        closed = i.get("statusType") in CLOSED
        # Closed since the last check. A state saved before 0.4.0 has no types: then only a status
        # name we saw before, now different, counts (so the upgrade doesn't report every closed issue).
        was = types.get(i["id"])
        if closed_out is not None and not first and closed and \
                (was not in CLOSED if was else status.get(i["id"]) not in (None, i["status"])):
            closed_out.append({"id": i["id"], "title": i["title"], "status": i["status"]})
        types[i["id"]] = i.get("statusType") or ""
        # An issue the signed-in login just created straight into your own Waiting status is not
        # a hand-back, so it gets no "moved" ping. Only that one case is skipped, and only when the
        # issue was created since the last check: an older issue this state file has simply never
        # seen (fresh install, deleted state, untouched for 14 days) still pings, whoever moved it.
        own_new = bool(me) and i.get("createdById") == me and i["id"] not in status \
            and _after(i.get("createdAt"), state.get("last_run"))
        if not first and not own_new and i["status"] == waiting and status.get(i["id"]) != waiting:
            pings.append({"id": i["id"], "text": f'{i["id"]} moved to {waiting}: {i["title"]}'})
        status[i["id"]] = i["status"]
        for c in i["comments"]:
            if c["id"] in seen:
                continue
            seen.add(c["id"])
            who = c.get("author") or {}
            if not first and who.get("id") != me:
                pings.append({"id": i["id"], "closed": closed, "who": who.get("name", "someone"), "title": i["title"],
                              "text": f'{i["id"]} new comment from {who.get("name", "someone")}: {i["title"]}'})
    return pings, {"seen_comments": sorted(seen), "status": status, "status_type": types}


AGENT = re.compile(r"^\[([^\]\n]+)'s agent\]")
# The note's leading phrase: right after the tag and an optional issue id, as in
# "[Marco's agent] MAREXEC-101 after-post: ...". A mention further into the line never counts.
LEAD = r"^\[[^\]\n]+'s agent\]\s*(?:[A-Z][A-Z0-9]*-\d+\W*)?"
AFTER_POST = re.compile(LEAD + r"(after[- ]post|shipped|applied|installed)\b", re.I)
UNDONE = re.compile(LEAD + r"(undone|rolled back|reverted)\b", re.I)
ISSUE_ID = re.compile(r"\b[A-Z][A-Z0-9]*-\d+\b", re.I)
# A full-looking hash (12+ hex characters, at least one letter, so a date or an id isn't one).
HASH = re.compile(r"\b(?=[0-9a-f]*[a-f])[0-9a-f]{12,64}\b", re.I)
# A line that names a file: a path with a slash, or a name with an extension.
PATH = re.compile(r"[\w.-]*[/\\][\w./\\-]+|\b[\w-]+\.[a-z][a-z0-9]{0,4}\b", re.I)


def is_after_post(body):
    """An after-post: line 1 leads with After-post / Shipped / Applied / Installed, is no
    before-change and asks nothing, and the body has an Undo: line and a full-looking hash on a
    Files: line or a line naming a path."""
    lines = body.split("\n")
    first = lines[0]
    if not AFTER_POST.match(first) or re.search(r"before[- ]change", first, re.I) or "?" in first:
        return False
    if not re.search(r"^\s*(?:[-•]\s*)?Undo\s*:", body, re.I | re.M):
        return False
    return any(HASH.search(l) and (re.match(r"\s*(?:[-•]\s*)?Files\s*:", l, re.I) or PATH.search(l)) for l in lines)


def agent_news(issues, state, me, tag):
    """0.4.0, for History's Shipped list: among comments new since the last check (none on the
    first run), the other side's after-posts and any agent's undo notes.
    after_posts: by someone else, tagged as another side's agent, and is_after_post. undos: any
    agent-tagged first line leading with Undone, Rolled back or Reverted (an undo note is never
    also an after-post)."""
    if not state.get("last_run"):
        return [], []
    seen = set(state.get("seen_comments", []))
    after, undos = [], []
    for i in issues:
        for c in i["comments"]:
            if c["id"] in seen or c.get("quotedText"):
                continue
            body = plain(c.get("body"))
            first = body.split("\n", 1)[0]
            m = AGENT.match(first)
            if not m:
                continue
            if UNDONE.match(first):
                # A note whose first line names another issue first ("MAREXEC-99 undone" on MAREXEC-101) is about that one.
                named = ISSUE_ID.search(first)
                if not named or named.group(0).upper() == i["id"].upper():
                    undos.append({"issue": i["id"], "commentId": c["id"], "at": c.get("createdAt") or ""})
            elif (c.get("author") or {}).get("id") != me and f"[{m.group(1)}'s agent]" != tag and is_after_post(body):
                after.append({"issue": i["id"], "commentId": c["id"], "at": c.get("createdAt") or "", "body": c.get("body") or ""})
    return after, undos


def latest_of(comments_by_issue):
    """0.4.0: the newest comment of each issue whose comments were read: {id: {who, at, text<=200}}.
    0.4.1: "auto": True when it carries the auto-post mark ("-- posted by Claude"), which the cut text can lose."""
    out = {}
    for iid, cs in comments_by_issue.items():
        cs = [c for c in cs or [] if not c.get("quotedText")]
        if not cs:
            continue
        c = max(cs, key=lambda c: c.get("createdAt") or "")
        out[iid] = {"who": (c.get("author") or {}).get("name") or "someone", "at": c.get("createdAt") or "",
                    "text": " ".join((c.get("body") or "").split())[:200],
                    **({"auto": True} if re.search(r"posted\s+by\s+claude", c.get("body") or "", re.I) else {})}
    return out


def run(a):
    now = datetime.now(timezone.utc)
    state = json.load(open(STATE, encoding="utf-8")) if os.path.exists(STATE) else {}
    # 5-minute overlap so a change landing mid-run is never missed (seen ids stop repeats).
    since = (datetime.fromisoformat(state["last_run"]) - timedelta(minutes=5)).isoformat() if state.get("last_run") else "-P14D"
    ap = connect(a)
    L = a.connector
    # "me" belongs to the connection's workspace: ask again when the connector or server changes.
    here = state.get("connector", "Linear") == L and state.get("server", a.server) == a.server
    me = state.get("me") if here else None
    me = me or ap.call(tool(L, "whoami"), {})["user"]["id"]
    issues = ap.all_pages(tool(L, "list_issues"), {"team": a.team, "updatedAt": since, "limit": 250,
                                                 "fields": ["id", "title", "status", "statusType", "updatedAt", "createdById", "createdAt"]}, "issues")
    for i in issues:
        i["comments"] = ap.all_pages(tool(L, "list_comments"), {"issueId": i["id"], "limit": 250}, "comments")
    after_posts, undos = agent_news(issues, state, me, a.agent_tag)
    closed = []
    pings, new_state = find_pings(issues, state, me, a.waiting, closed)
    read = {i["id"]: i["comments"] for i in issues}
    open_ = [{k: i[k] for k in ("id", "title", "status", "updatedAt")}
             for i in ap.all_pages(tool(L, "list_issues"), {"team": a.team, "limit": 250,
                                   "fields": ["id", "title", "status", "statusType", "updatedAt"]}, "issues")
             if i.get("statusType") not in ("completed", "canceled")]
    answered = {}
    for i in issues:
        mine = [c["createdAt"] for c in i["comments"] if (c.get("author") or {}).get("id") == me]
        if mine:
            answered[i["id"]] = int(datetime.fromisoformat(max(mine).replace("Z", "+00:00")).timestamp() * 1000)
    if not open_:
        # A shared board always has open issues; none means the wrong connector or team, never "quiet".
        raise RuntimeError(f"no open issues on team {a.team!r} via connector {L!r}: wrong connector or team?")
    # 0.3.1: ship candidates across the whole of our column, re-read only for issues that changed.
    # A different connector or agent tag starts the cache over.
    same = here and state.get("agent_tag") == a.agent_tag
    cache, ready = (state.get("ship_cache", {}) if same else {}), {}
    if a.agent_tag:
        mine = [i for i in open_ if i["status"] == a.waiting]
        swept = {i["id"]: i["comments"] for i in issues}
        def log(line):
            try:  # a locked errors.log must not fail the check either
                with open(ERRLOG, "a", encoding="utf-8") as f:
                    f.write(f"{datetime.now().isoformat()} {line}\n")
            except OSError:
                pass
        ready, cache = scan_column(ap, L, mine, cache, me, a.agent_tag, swept, log, read)
    new_state.update(me=me, connector=L, server=a.server, last_run=now.isoformat(), ship_cache=cache, agent_tag=a.agent_tag)
    save_state(new_state)
    print(json.dumps({"pings": pings, "issues": open_, "answered": answered, "ready": ready,
                      "closed": closed, "latest": latest_of(read), "after_posts": after_posts, "undos": undos}))


def save_state(obj, replace=os.replace, tries=10):
    """Writes state.json. On Windows the swap fails with PermissionError while another process
    (a second session's watch, the indexer, antivirus) holds the file, so it retries for ~2 s
    before giving up; giving up raises, which logs and leaves "last checked" where it was."""
    tmp = f"{STATE}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=1)
    for n in range(tries):
        try:
            return replace(tmp, STATE)
        except PermissionError:
            if n == tries - 1:
                try:
                    os.remove(tmp)
                except OSError:
                    pass
                raise
            time.sleep(0.2)


def own_duplicate(comments, body, me):
    """0.4.0: the same text counts as already posted (a double click, a second session) only when
    this login wrote it and nobody else has commented after it. A repeated reply ("Thanks", the
    same OK, a closing note) after someone else spoke is a new comment. A time we can't read never
    counts as a duplicate: posting twice is safer than a post that looks done when nothing landed."""
    if not me:
        return None
    mine = [c for c in comments if (c.get("author") or {}).get("id") == me and c.get("createdAt") and same_text(c.get("body"), body)]
    if not mine:
        return None
    d = max(mine, key=lambda c: c["createdAt"])
    others = [c for c in comments if (c.get("author") or {}).get("id") != me]
    return None if any(not c.get("createdAt") or c["createdAt"] > d["createdAt"] for c in others) else d


def posted_id(answer, newest, body, issue, old=(), me=None):
    """0.4.0: the new comment's id, confirmed. The id comes from Linear's answer to save_comment, or,
    if the answer has none, from a newest comment with this exact text. Then a fresh read of the
    issue's newest comments must hold that id; anything less raises, so a Post never looks done
    when nothing landed."""
    a = answer if isinstance(answer, dict) else {}
    cid = a.get("id") or (a.get("comment") or {}).get("id")
    if not cid:
        # old: ids already there before the post, so an earlier comment with the same text never confirms it.
        cs = newest()
        cid = next((c.get("id") for c in cs if c.get("id") and c.get("id") not in old and same_text(c.get("body"), body)), None)
        if not cid and me:
            # 0.4.2: Linear may store the text changed in a way we don't undo. Exactly one new comment
            # by this login since the read before the post is ours; zero or two is never guessed.
            uid = me() if callable(me) else me
            new = [c.get("id") for c in cs if c.get("id") and c.get("id") not in old and (c.get("author") or {}).get("id") == uid]
            cid = new[0] if len(new) == 1 else None
        if not cid:
            raise RuntimeError(f"Linear did not confirm the comment on {issue}")
    if not any(c.get("id") == cid for c in newest()):
        raise RuntimeError(f"posted but not found on re-read ({issue})")
    return cid


def _stored(s):
    """Text as Linear stores it, undone: issue mentions back to their id, markdown escapes removed."""
    s = re.sub(r'<(?:issue|user|project|document)\b[^>]*\blabel="([^"]*)"[^>]*/>', r"\1", s or "")
    return re.sub(r"\\([\\`*_{}\[\]()#+\-.!>|~])", r"\1", s)


def same_text(a, b):
    """Equal once spacing and line breaks are ignored (Linear may tidy whitespace in a stored comment),
    and once Linear's own escapes and issue tags are undone (0.4.2)."""
    return " ".join(_stored(a).split()) == " ".join(_stored(b).split())


def write(a, ap=None):
    ap = ap or connect(a)
    if a.post:
        body = sys.stdin.read().strip()
        if not body:
            raise ValueError("empty comment")
        # The same text already on the issue by this login, with nobody after it (a double click, a
        # second session), is not posted twice: it counts as posted, with the comment already there.
        newest = lambda: ap.call(tool(a.connector, "list_comments"),
                                 {"issueId": a.post, "limit": 20, "orderBy": "createdAt"})["comments"]
        cs = newest()
        dup = None
        if any(same_text(c.get("body"), body) for c in cs):
            dup = own_duplicate(cs, body, ap.call(tool(a.connector, "whoami"), {})["user"]["id"])
        if dup:
            if not dup.get("id"):
                raise RuntimeError(f"the same text is on {a.post} but Linear gave no comment id")
            print(json.dumps({"ok": True, "duplicate": True, "commentId": dup["id"]}))
            return
        answer = ap.call(tool(a.connector, "save_comment"), {"issueId": a.post, "body": body}, lenient=True)
        me = lambda: ap.call(tool(a.connector, "whoami"), {})["user"]["id"]  # asked only if the text doesn't match
        print(json.dumps({"ok": True, "commentId": posted_id(answer, newest, body, a.post, {c.get("id") for c in cs}, me)}))
    else:
        ap.call(tool(a.connector, "save_issue"), {"id": a.move, "state": a.status})
        # 0.4.0: say what Linear shows now, read back, not what was asked for. The move already
        # happened, so a read that fails or isn't JSON still answers ok, with no status, and is logged.
        try:
            i = ap.call(tool(a.connector, "get_issue"), {"id": a.move, "fields": ["status", "statusType"]}, lenient=True)
            if not isinstance(i, dict):
                raise ValueError("answer is not JSON")
            i = i.get("issue", i) if isinstance(i.get("issue", i), dict) else {}
        except Exception as e:
            log_line(f"move {a.move}: moved, but the re-read failed: {type(e).__name__}: {str(e)[:120]}")
            i = {}
        print(json.dumps({"ok": True, "status": i.get("status") or "", "statusType": i.get("statusType") or ""}))


def log_line(line):
    """One line in errors.log; a locked or missing log never fails the caller."""
    try:
        with open(ERRLOG, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now().isoformat()} {line}\n")
    except OSError:
        pass


def answered_after(comments, writer, at):
    """True when someone other than writer commented after at. An unknown writer or time is never answered,
    and a note on the description's text (quotedText) is not a reply."""
    return bool(writer and at) and any(
        (c.get("author") or {}).get("id") not in (None, writer) and (c.get("createdAt") or "") > at
        for c in comments if not c.get("quotedText"))


def read_comment(a, ap=None):
    """Read-only: prints {"id", "body", "title", "answered"} for one comment on an issue, or for the
    issue's description when --comment-id is "description" (many before-changes live there).
    answered: someone other than its writer commented after it. The pane builds nothing without that."""
    ap = ap or connect(a)
    L = a.connector
    comments = lambda: ap.all_pages(tool(L, "list_comments"), {"issueId": a.comment, "limit": 250}, "comments")
    if a.comment_id == "description":
        i = ap.call(tool(L, "get_issue"), {"id": a.comment, "fields": ["title", "description", "createdById", "createdAt"]})
        i = i.get("issue", i)
        print(json.dumps({"id": "description", "body": i.get("description") or "", "title": i.get("title") or "",
                          "answered": answered_after(comments(), i.get("createdById"), i.get("createdAt"))}))
        return
    cs = comments()
    for c in cs:
        if c.get("id") == a.comment_id:
            print(json.dumps({"id": c["id"], "body": c.get("body") or "", "title": "",
                              "answered": answered_after(cs, (c.get("author") or {}).get("id"), c.get("createdAt"))}))
            return
    raise RuntimeError(f"comment {a.comment_id} not found on {a.comment}")


def selftest():
    W = "Waiting on Joe's Team"
    iss = lambda st, cs: [{"id": "MAREXEC-1", "title": "t", "status": st, "comments": cs}]
    joe, den = {"id": "me", "name": "Joe"}, {"id": "d", "name": "Marco"}
    p, s = find_pings(iss("Todo", [{"id": "c1", "author": den}]), {}, "me", W)
    assert p == [], "first run must be silent"
    s["last_run"] = "x"
    p, s2 = find_pings(iss("Todo", [{"id": "c1", "author": den}, {"id": "c2", "author": joe}]), s, "me", W)
    assert p == [], "seen comment and my own comment must not ping"
    s2["last_run"] = "x"
    p, s3 = find_pings(iss(W, [{"id": "c3", "author": den}]), s2, "me", W)
    assert len(p) == 2 and "moved" in p[0]["text"] and "Marco" in p[1]["text"] and p[0]["id"] == "MAREXEC-1", p
    s3["last_run"] = "x"
    p, _ = find_pings(iss(W, [{"id": "c3", "author": den}]), s3, "me", W)
    assert p == [], "no repeat pings"
    done = [{"id": "MAREXEC-2", "title": "t", "status": "Done", "statusType": "completed", "comments": [{"id": "c9", "author": den}]}]
    p, _ = find_pings(done, s3, "me", W)
    assert len(p) == 1 and p[0]["closed"] is True, "a comment on a closed issue is flagged closed"
    p, _ = find_pings(iss("Todo", [{"id": "c8", "author": den}]), s3, "me", W)
    assert len(p) == 1 and p[0]["closed"] is False, "a comment on an open issue is not flagged closed"
    T0, T1, OLD = "2026-11-18T10:00:00+00:00", "2026-11-18T10:05:00.000Z", "2026-10-01T10:00:00.000Z"
    s3["last_run"] = T0
    new = lambda by, at=T1: [{"id": "MAREXEC-9", "title": "t", "status": W, "createdById": by, "createdAt": at, "comments": []}]
    p, s4 = find_pings(new("me"), s3, "me", W)
    assert p == [], "an issue I created since the last check in my own Waiting status must not ping"
    p, _ = find_pings(new("d"), s3, "me", W)
    assert len(p) == 1 and "moved" in p[0]["text"], "an issue the other side created in my Waiting status pings"
    p, _ = find_pings(new("me", OLD), s3, "me", W)
    assert len(p) == 1, "an OLD issue of mine this state never saw, now in my Waiting status, pings"
    for bad in (None, "", "not a date"):
        p, _ = find_pings(new("me", bad), s3, "me", W)
        assert len(p) == 1, "an unreadable created time must ping, never hide"
    p, _ = find_pings([{"id": "MAREXEC-9", "title": "t", "status": W, "comments": []}], s3, None, W)
    assert len(p) == 1, "no login and no creator must ping, never hide"
    s4["last_run"] = T0
    back = [{"id": "MAREXEC-1", "title": "t", "status": W, "createdById": "me", "comments": []}]
    gone = dict(s4, status=dict(s4["status"], **{"MAREXEC-1": "Waiting on Marco's Team"}))
    p, _ = find_pings(back, gone, "me", W)
    assert len(p) == 1 and "moved" in p[0]["text"], "an issue I created that is handed back to me still pings"
    # 0.4.0: Post confirms the new comment's id by a fresh re-read.
    def must_fail(f, why):
        try:
            f()
        except RuntimeError as e:
            assert why in str(e), e
            return
        raise AssertionError(f"expected a failure: {why}")
    there = lambda cs: (lambda: cs)
    assert posted_id({"id": "c"}, there([{"id": "c", "body": "hi"}]), "hi", "A-1") == "c", "an answer naming the comment, on the re-read"
    assert posted_id({"comment": {"id": "c"}}, there([{"id": "c"}]), "hi", "A-1") == "c", "a wrapped answer naming the comment too"
    assert posted_id({}, there([{"id": "c7", "body": "hi "}]), "hi", "A-1") == "c7", "no id in the answer: the id of the same text"
    assert posted_id(None, there([{"id": "c8", "body": "a\r\n\r\nb  c"}]), "a\n\nb c", "A-1") == "c8", "a non-JSON answer falls back to reading the issue"
    must_fail(lambda: posted_id({}, there([{"id": "x", "body": "other"}]), "hi", "A-1"), "did not confirm")
    must_fail(lambda: posted_id(None, there([]), "hi", "A-1"), "did not confirm")
    must_fail(lambda: posted_id({"id": "c"}, there([{"id": "old", "body": "hi"}]), "hi", "A-1"), "not found on re-read")

    must_fail(lambda: posted_id(None, there([{"id": "old", "body": "hi"}]), "hi", "A-1", {"old"}), "did not confirm")
    # write() end to end with a fake Aperture: what it posts, what it prints.
    import argparse as _ap, contextlib, io
    class FakeLinear:
        def __init__(self, comments, answer="id", status=("Done", "completed")):
            self.comments, self.answer, self.status, self.calls = list(comments), answer, status, []
        def call(self, tool, args, lenient=False):
            self.calls.append(tool.split("_", 1)[1])
            if tool.endswith("_list_comments"):
                return {"comments": list(reversed(self.comments))}
            if tool.endswith("_whoami"):
                return {"user": {"id": "me"}}
            if tool.endswith("_save_comment"):
                c = {"id": f"n{len(self.comments)}", "body": args["body"], "author": joe, "createdAt": "2026-12-16T12:00:00.000Z"}
                if self.answer not in ("lost", "lost-none"):
                    self.comments.append(c)
                return {"id": c["id"]} if self.answer in ("id", "lost") else None
            if tool.endswith("_save_issue"):
                return {}
            if tool.endswith("_get_issue"):
                return {"issue": {"id": args["id"], "status": self.status[0], "statusType": self.status[1]}}
            raise AssertionError(tool)
    def run_write(fake, post=None, move=None, status=None, body=""):
        args = _ap.Namespace(post=post, move=move, status=status, connector="Linear", server="")
        old, sys.stdin = sys.stdin, io.StringIO(body)
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                write(args, fake)
        finally:
            sys.stdin = old
        return json.loads(out.getvalue())
    f = FakeLinear([{"id": "c1", "body": "older"}])
    assert run_write(f, post="A-1", body="Reply") == {"ok": True, "commentId": "n1"}, "a confirmed post prints its id"
    assert f.calls.count("save_comment") == 1 and f.calls[-1] == "list_comments", "the id is checked by a fresh read after the post"
    f = FakeLinear([{"id": "c1", "body": "older"}], answer=None)
    assert run_write(f, post="A-1", body="Reply")["commentId"] == "n1", "no id in the answer: found by its text, then re-read"
    f = FakeLinear([{"id": "c1", "body": "older"}], answer="lost")
    must_fail(lambda: run_write(f, post="A-1", body="Reply"), "not found on re-read")
    at = lambda h: f"2026-12-16T{h:02d}:00:00.000Z"
    mine = lambda cid, body, h: {"id": cid, "body": body, "author": joe, "createdAt": at(h)}
    f = FakeLinear([mine("c5", "Reply\n", 9)])
    assert run_write(f, post="A-1", body="Reply") == {"ok": True, "duplicate": True, "commentId": "c5"}, "a duplicate prints the existing id"
    assert "save_comment" not in f.calls, "a duplicate is never posted again"
    f = FakeLinear([mine("c5", "Reply", 9), mine("c6", "And one more thing", 10)])
    assert run_write(f, post="A-1", body="Reply")["commentId"] == "c5" and "save_comment" not in f.calls, "only our own comments after it: still a duplicate"
    # 0.4.0 fix pass: the same text is a duplicate only when we wrote it and nobody else spoke after it.
    for why, cs in (("someone else commented after our same reply", [mine("c5", "Thanks", 9), dict(mine("d1", "Over to you", 10), author=den)]),
                    ("the same text is someone else's", [dict(mine("d1", "Thanks", 9), author=den)]),
                    ("our same reply has no time to compare", [dict(mine("c5", "Thanks", 9), createdAt=None)]),
                    ("another comment has no time", [mine("c5", "Thanks", 9), {"id": "d2", "body": "?", "author": den}])):
        f = FakeLinear(cs)
        assert run_write(f, post="A-1", body="Thanks") == {"ok": True, "commentId": f"n{len(cs)}"}, why
        assert f.calls.count("save_comment") == 1, why
    # No id in the answer and nothing landed: the older comment with the same text never confirms it.
    f = FakeLinear([mine("c5", "Thanks", 9), dict(mine("d1", "Over to you", 10), author=den)], answer="lost-none")
    must_fail(lambda: run_write(f, post="A-1", body="Thanks"), "did not confirm")
    f = FakeLinear([], status=("In Progress", "started"))
    assert run_write(f, move="A-1", status="Done") == {"ok": True, "status": "In Progress", "statusType": "started"}, "a move prints what Linear shows after it"
    assert f.calls == ["save_issue", "get_issue"], f.calls
    # 0.4.0: the move happened even when its re-read fails or isn't JSON: ok, no status, one log line.
    global STATE, ERRLOG
    import tempfile
    class BadRead(FakeLinear):
        def __init__(self, how):
            super().__init__([])
            self.how = how
        def call(self, tool, args, lenient=False):
            if tool.endswith("_get_issue"):
                self.calls.append("get_issue")
                if self.how == "raise":
                    raise RuntimeError("Linear_get_issue failed")
                return None  # what call(lenient=True) gives for an answer that is not JSON
            return super().call(tool, args, lenient)
    old_log = ERRLOG
    with tempfile.TemporaryDirectory() as d:
        ERRLOG = os.path.join(d, "errors.log")
        for how in ("raise", "not json"):
            f = BadRead(how)
            assert run_write(f, move="A-1", status="Done") == {"ok": True, "status": "", "statusType": ""}, how
            assert f.calls == ["save_issue", "get_issue"], f.calls
        with open(ERRLOG, encoding="utf-8") as lf:
            lines = lf.read().splitlines()
        assert len(lines) == 2 and all("moved, but the re-read failed" in l for l in lines), lines
    ERRLOG = old_log
    # 0.4.0: closed events. An issue closed since the last check (by anyone) is reported once.
    st = {"last_run": "x", "seen_comments": [], "status": {"MAREXEC-5": "In Progress"}, "status_type": {"MAREXEC-5": "started"}}
    shut = lambda st_, typ="completed", name="Done": find_pings([{"id": "MAREXEC-5", "title": "t5", "status": name, "statusType": typ, "comments": []}], st_, "me", W)
    got = []
    p, s5 = find_pings([{"id": "MAREXEC-5", "title": "t5", "status": "Done", "statusType": "completed", "comments": []}], st, "me", W, got)
    assert got == [{"id": "MAREXEC-5", "title": "t5", "status": "Done"}] and s5["status_type"]["MAREXEC-5"] == "completed", got
    got = []
    find_pings([{"id": "MAREXEC-5", "title": "t5", "status": "Done", "statusType": "completed", "comments": []}], dict(s5, last_run="x"), "me", W, got)
    assert got == [], "an issue already closed last time is not reported again"
    got = []
    find_pings([{"id": "MAREXEC-5", "title": "t5", "status": "Canceled", "statusType": "canceled", "comments": []}], {"status": {}}, "me", W, got)
    assert got == [], "the first run reports nothing"
    got = []
    find_pings([{"id": "MAREXEC-5", "title": "t5", "status": "Done", "statusType": "completed", "comments": []}],
               {"last_run": "x", "status": {"MAREXEC-5": "In Progress"}}, "me", W, got)
    assert len(got) == 1, "a state saved before 0.4.0 (no types): a known status name that changed counts"
    got = []
    find_pings([{"id": "MAREXEC-6", "title": "t6", "status": "Done", "statusType": "completed", "comments": []}],
               {"last_run": "x", "status": {}}, "me", W, got)
    assert got == [], "a closed issue this state never saw is not reported (no storm after an upgrade)"
    assert shut(st)[0] == [], "find_pings without closed_out still works"
    # D1: a comment on a closed issue still pings, flagged closed, with who and the title.
    p, _ = find_pings([{"id": "MAREXEC-5", "title": "t5", "status": "Done", "statusType": "completed",
                        "comments": [{"id": "k1", "author": den}]}], st, "me", W)
    assert p[0]["closed"] is True and p[0]["who"] == "Marco" and p[0]["title"] == "t5", p
    # 0.4.0: the other side's after-posts and any agent's undo notes, among new comments only.
    T = "[Joe's agent]"
    dc = lambda cid, body, by=den, at="2026-12-16T18:34:03Z": {"id": cid, "author": by, "createdAt": at, "body": body}
    h1, h2 = "1111aaaa2222", "3333bbbb4444"
    after_body = f"**[Marco's agent]** MAREXEC-101 after-post: one line changed.\nFiles: scripts/x-v2.mjs {h1} → {h2}\nUndo: cp -p x.bak x"
    cs = [dc("a1", after_body),
          dc("a2", "[Marco's agent] Thanks, looks good."),                                       # ordinary comment
          dc("a3", "[Marco's agent] After-post: done, details tomorrow."),                        # no hash, no Undo line
          dc("a4", f"[Joe's agent] After-post: x.mjs {h1} → {h2}\nUndo: x", by=den),             # our tag
          dc("a5", "[Marco's agent] after post\nUndo: restore the .bak"),                         # an Undo line alone is not enough
          dc("a6", "[Joe's agent] MAREXEC-101 rolled back: files back to before.", by=joe),          # undo by our agent
          dc("a7", "Marco: I reverted it by hand"),                                               # no agent tag
          dc("a8", f"[Marco's agent] MAREXEC-99 undone; after-post {h1}"),                         # an undo, never an after-post
          dc("a9", "[Marco's agent] after-post 20261216 only a date\nFiles: x.mjs 202612161834\nUndo: x"),  # a date is not a hash
          # 0.4.0 fix pass: the checker's 4 false positives, each with hashes and an Undo line.
          dc("f1", f"[Marco's agent] Got your after-post on MAREXEC-101; x-v2.mjs {h2} matches\nFiles: x-v2.mjs {h2}\nUndo: n/a"),
          dc("f2", f"[Marco's agent] Before-change for MAREXEC-101 (after-post follows once applied)\nFiles: scripts/x-v2.mjs {h1} → {h2}\nUndo: cp -p x.bak x"),
          dc("f3", f"[Marco's agent] No after-post yet, still testing.\nscripts/x-v2.mjs {h1}\nUndo: n/a"),
          dc("f4", f"[Marco's agent] Where is the after-post? See https://github.com/x/y/commit/{h1}{h2}\nUndo: ?"),
          dc("f5", f"[Marco's agent] MAREXEC-101: after-post? scripts/x.mjs {h1}\nUndo: x"),     # a question even when it leads
          dc("f6", f"[Marco's agent] Shipped: scripts/x.mjs {h1}\nUndo: cp x.bak x"),             # no Files: line, but a path
          dc("f7", f"[Marco's agent] MAREXEC-101 applied.\nFiles:\n- scripts/x.mjs {h1} → {h2}\n- Undo: cp x.bak x"),
          dc("f8", f"[Marco's agent] Installed, hash {h1}\nUndo: cp x.bak x"),                    # hash names no file
          dc("u1", "[Marco's agent] Checked: nothing needs to be undone."),                       # not an undo note
          dc("u2", "[Marco's agent] MAREXEC-101 - Reverted the bridge to its .bak"),
          dc("u3", "[Marco's agent] Reverted MAREXEC-99 per MAREXEC-101's note")]                        # another issue named first
    iss2 = [{"id": "MAREXEC-101", "title": "t", "status": W, "comments": cs}]
    after, undos = agent_news(iss2, {"last_run": "x", "seen_comments": ["a0"]}, "me", T)
    assert [x["commentId"] for x in after] == ["a1", "f6", "f7"], after
    assert after[0]["body"] == after_body and after[0]["issue"] == "MAREXEC-101" and after[0]["at"] == "2026-12-16T18:34:03Z"
    # a8 names MAREXEC-99 first on line 1, so it never flips an MAREXEC-101 row (0.4.0 fix pass).
    assert undos == [{"issue": "MAREXEC-101", "commentId": k, "at": "2026-12-16T18:34:03Z"} for k in ("a6", "u2")], undos
    assert agent_news(iss2, {"last_run": "x", "seen_comments": [c["id"] for c in cs]}, "me", T) == ([], []), "seen comments are not reported again"
    assert agent_news(iss2, {}, "me", T) == ([], []), "the first run reports nothing"
    # 0.4.0 Latest: the newest comment of each issue read, start of it only.
    lt = latest_of({"MAREXEC-1": [dc("o", "older", at="2026-12-15T10:00:00Z"), dc("n", "newest  one\n" + "x" * 300, at="2026-12-16T10:00:00Z"),
                                dict(dc("q", "inline note", at="2026-12-17T10:00:00Z"), quotedText="q")], "MAREXEC-2": []})
    assert lt == {"MAREXEC-1": {"who": "Marco", "at": "2026-12-16T10:00:00Z", "text": ("newest one " + "x" * 300)[:200]}}, lt
    # 0.4.1: a long auto-post keeps its mark past the 200-character cut.
    lt = latest_of({"MAREXEC-3": [dc("m", "y" * 300 + "\n\n-- posted by Claude", at="2026-12-17T10:00:00Z")]})
    assert lt["MAREXEC-3"]["auto"] is True and "Claude" not in lt["MAREXEC-3"]["text"], lt
    # scan_column hands back the comments it read, so Latest covers our column too.
    class Two:
        def all_pages(self, tool, args, key): return [dc("z", "from the scan")]
        def call(self, tool, args): return {"description": ""}
    got = {}
    scan_column(Two(), "Linear", [{"id": "MAREXEC-7", "updatedAt": "u"}], {}, "me", T, None, None, got)
    assert list(got) == ["MAREXEC-7"] and latest_of(got)["MAREXEC-7"]["text"] == "from the scan", got
    # 0.2.5: state.json saves retry while the file is busy.
    def load():
        with open(STATE, encoding="utf-8") as f:
            return json.load(f)
    def busy(src, dst):
        raise PermissionError("busy")
    with tempfile.TemporaryDirectory() as d:
        STATE = os.path.join(d, "state.json")
        fails = [PermissionError("busy"), PermissionError("busy")]
        def flaky(src, dst):
            if fails:
                raise fails.pop()
            os.replace(src, dst)
        save_state({"a": 1}, flaky)
        assert load() == {"a": 1} and os.listdir(d) == ["state.json"], "busy twice, then saved"
        try:
            save_state({"a": 2}, busy, tries=3)
            raise AssertionError("a file busy every try must raise")
        except PermissionError:
            pass
        assert load() == {"a": 1} and os.listdir(d) == ["state.json"], "still busy: old state kept, no tmp left"
    # 0.3.1 ship candidates: our tagged before-change + a later reply from the other side.
    T = "[Joe's agent]"
    bc = {"id": "c1", "createdAt": "2026-12-01", "author": joe, "body": "**[Joe\u2019s agent]** Before-change: pin store."}
    go = {"id": "c2", "createdAt": "2026-12-02", "author": den, "body": "[Marco's agent] Go."}
    assert ship_candidate("", [bc, go], "me", T) == {"comment": "c1", "replies": 1}
    assert ship_candidate("", [bc], "me", T) is None                       # no reply yet
    assert ship_candidate("", [dict(go, createdAt="2026-11-30"), bc], "me", T) is None  # reply came before it
    assert ship_candidate("", [dict(bc, author=den), go], "me", T) is None  # their before-change
    assert ship_candidate("", [dict(bc, body="[Joe's agent] OK to apply."), go], "me", T) is None
    assert ship_candidate("", [dict(bc, body="[Joe's agent] Joe's answers:\n\n(b): option 2. Run one more round, then post the before-change."), go], "me", T) is None
    # Known, accepted: a one-line answer that mentions "before-change" is a candidate. It is only a hint;
    # the start-work skill reads it and judges.
    assert ship_candidate("", [dict(bc, body="[Joe's agent] Joe's answers: then post the before-change."), go], "me", T) is not None
    assert ship_candidate("\\[Joe's agent\\] Before-change. Files...", [go], "me", T) == {"comment": "description", "replies": 1}
    assert ship_candidate("", [dict(bc, body="[Joe's agent] MAREXEC-58 before-change: pin store."), go], "me", T)["comment"] == "c1"
    ours_after = {"id": "c3", "createdAt": "2026-12-03", "author": joe, "body": "[Joe's agent] Shipped. Undo: ..."}
    assert ship_candidate("", [bc, go, ours_after], "me", T) is None          # we answered: not fresh
    assert ship_candidate("", [bc, dict(go, quotedText="pin store")], "me", T) is None  # inline note, not a reply
    # scan_column: one failing issue keeps its old entry and the rest still scan.
    class FakeAp:
        def all_pages(self, tool, args, key):
            if args["issueId"] == "MAREXEC-2":
                raise RuntimeError("boom")
            return [bc, go]
        def call(self, tool, args):
            return {"description": ""}
    col = [{"id": "MAREXEC-1", "updatedAt": "u1"}, {"id": "MAREXEC-2", "updatedAt": "u2"}, {"id": "MAREXEC-3", "updatedAt": "u3"}]
    old = {"MAREXEC-2": {"updatedAt": "u0", "cand": None}}
    seen = []
    ready, cache2 = scan_column(FakeAp(), "Linear", col, old, "me", T, None, seen.append)
    assert set(ready) == {"MAREXEC-1", "MAREXEC-3"} and cache2["MAREXEC-2"] == old["MAREXEC-2"] and len(seen) == 1
    # a cached entry with the same updatedAt is not read again
    calls = []
    class Counting:
        def all_pages(self, *a): calls.append(a); return []
        def call(self, *a): calls.append(a); return {}
    ready, _ = scan_column(Counting(), "Linear", col[:1], cache2, "me", T)
    assert calls == [] and ready == {"MAREXEC-1": {"comment": "c1", "replies": 1}}, "an unchanged issue was read again"
    # 0.3.0: tool names, PKCE, the token file, the Bearer header and refresh on 401 (all offline).
    assert tool("", "whoami") == "whoami" and tool("Linear", "list_issues") == "Linear_list_issues"
    assert s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk") == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", "RFC 7636 B"
    v, c = pkce()
    assert 43 <= len(v) <= 128 and c == s256(v) and "=" not in v + c and pkce()[0] != v
    import tempfile
    from types import SimpleNamespace as NS

    class Resp:
        def __init__(self, text):
            self.text, self.headers = text, {"Mcp-Session-Id": "s1"}

        def read(self):
            return self.text.encode()

        def __enter__(self):
            return self

        def __exit__(self, *e):
            pass
    sent = []

    def opener(req, timeout=None):  # a fake MCP server: tools/call answers over SSE; "Bearer old" gets 401
        body, bearer = json.loads(req.data), req.get_header("Authorization")
        sent.append((body["method"], bearer, req.get_header("Mcp-session-id")))
        if bearer == "Bearer old" and body["method"] == "tools/call":
            raise urllib.error.HTTPError(req.full_url, 401, "Unauthorized", {}, None)
        if "id" not in body:
            return Resp("")
        if body["method"] == "initialize":
            return Resp(json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"protocolVersion": "2025-06-18"}}))
        out = {"jsonrpc": "2.0", "id": 3, "result": {"content": [{"type": "text", "text": json.dumps({"user": {"id": "u1"}})}]}}
        return Resp("event: message\ndata: " + json.dumps(out) + "\n\n")
    old_path, srv = Auth.path, "https://mcp.example/mcp"
    with tempfile.TemporaryDirectory() as d:
        Auth.path = os.path.join(d, "auth.json")
        try:
            try:
                Auth.load(srv)
                assert False, "no auth file must ask for sign-in"
            except AuthError:
                pass
            secret = "refresh-secret-7f3a9c"
            Auth({"server": srv, "client_id": "cid", "token_endpoint": "https://mcp.example/token",
                  "refresh_token": secret, "access_token": "old", "expires_at": time.time() + 3600}).save()
            raw = open(Auth.path, "rb").read()
            if os.name == "nt":
                assert raw.startswith(b"dpapi:") and secret.encode() not in raw, "token file is DPAPI-encrypted"
            else:
                assert os.stat(Auth.path).st_mode & 0o777 == 0o600, "token file is owner-only"
            A = Auth.load(srv)
            assert A.d["refresh_token"] == secret and A.d["access_token"] == "old", "round trip"
            try:
                Auth.load("https://other.example/mcp")
                assert False, "a sign-in for another server is not used"
            except AuthError:
                pass
            posts = []
            A.post = lambda url, data: posts.append(data) or {"access_token": "new", "expires_in": 3600, "refresh_token": "r2"}
            m = Mcp(srv, A, opener)
            assert m.call("whoami", {})["user"]["id"] == "u1", "SSE answer read after refresh"
            assert posts and posts[0]["grant_type"] == "refresh_token" and posts[0]["refresh_token"] == secret
            assert sent[-1][:2] == ("tools/call", "Bearer new") and sent[-1][2] == "s1", "retried with the new token"
            assert all(b and b.startswith("Bearer ") for _, b, _ in sent), "Linear mode sends a Bearer on every request"
            B = Auth.load(srv)
            assert B.d["access_token"] == "new" and B.d["refresh_token"] == "r2", "refreshed tokens saved"

            def refused(url, data):
                raise urllib.error.HTTPError(url, 400, "invalid_grant", {}, None)
            B.post, B.d["expires_at"] = refused, 0
            try:
                B.token()
                assert False, "a refused refresh must ask for sign-in again"
            except AuthError as e:
                assert str(e) == SIGN_IN_AGAIN
            sent.clear()
            ap = connect(NS(server="http://aperture/v1/mcp"), opener)
            ap.call("Linear_whoami", {})
            assert ap.auth is None and sent and all(b is None for _, b, _ in sent), "Aperture mode sends no Bearer"
        finally:
            Auth.path = old_path
    names_selftest(must_fail)
    print("selftest ok")


def names_selftest(must_fail):
    """0.3.1: both Linear tool sets, with a connector prefix and bare. Reply shapes mirror the real ones; the data is made up."""
    import argparse as _ap, io
    OLDT = [{"name": f"Linear_{o}"} for o in OLD_OPS]
    NEWN = ["GetCurrentUser", "SearchEntities", "ListIssues", "RetrieveEntities", "PostComment", "UpdateIssue", "ListTeams"]
    NEWT = [{"name": f"Linear_{x}"} for x in NEWN]
    n = lambda tools: Names(lambda: tools)
    # Which set: any old name means old; only new names means new; neither or no list means old.
    for op in OLD_OPS:
        assert not n(OLDT).uses_new(f"Linear_{op}") and not n(OLDT + NEWT).uses_new(f"Linear_{op}"), op
        assert n(NEWT).uses_new(f"Linear_{op}"), op
    assert not n([{"name": "Linear_list_issues"}] + NEWT).uses_new("Linear_save_comment"), "any old name: old set"
    assert not n([{"name": "Other_x"}]).uses_new("Linear_save_comment"), "no new set seen: as before"
    assert not n([{"name": "Linearjoe_PostComment"}]).uses_new("Linear_save_comment"), "another connection's names don't count"
    def broken():
        raise OSError("no list")
    assert not Names(broken).uses_new("Linear_save_comment"), "no tool list: as before"
    assert not n(NEWT).uses_new("Linear_list_teams"), "a call the pane never makes passes"
    must_fail(lambda: n([x for x in NEWT if x["name"] != "Linear_PostComment"]).uses_new("Linear_save_comment"), "nothing was sent")
    # A fake new-set connection whose replies have the real shapes.
    U, ME, MAR, TEAM = "issue-uuid", "me-uuid", "marco-uuid", "team-uuid"
    STATES = [{"id": "s-done", "name": "Done"}, {"id": "s-mar", "name": "Waiting on Marco's Team"}, {"id": "s-joe", "name": "Waiting on Joe's Team"}]
    stored = [{"id": f"c{k}", "createdAt": f"2026-12-{10 + k // 24:02d}T{k % 24:02d}:00:00.000Z", "author": {"id": MAR, "name": "Marco", "type": "User"},
               "body": f"\\[Marco's agent\\] note {k}", "quotedText": None, "replies": []} for k in range(60)]
    sent = []
    def raw(name, args, lenient=False):
        sent.append((name, args))
        if name == "Linear_GetCurrentUser":
            return {"user": {"id": ME, "name": "Joe", "status": "active"}}
        if name == "Linear_SearchEntities":
            return {"results": [{"id": TEAM, "key": "MAREXEC", "name": "Client Work \u203a Marco - Exec", "type": "Team"},
                                {"id": "other", "key": "JOE", "name": "Joe", "type": "Team"}]}
        if name == "Linear_ListIssues":
            sk, lim = args["skip"], args["limit"]
            allx = [{"id": f"u{k}", "identifier": f"MAREXEC-{k}", "title": "t", "status": "Waiting on Joe's Team", "statusType": "started",
                     "updatedAt": "2026-12-21T16:23:27.453Z", "createdAt": "2026-12-01T16:47:27.823Z", "creator": {"id": MAR, "name": "Marco"}} for k in range(70)]
            return {"issues": allx[sk:sk + lim], "page": {"count": len(allx[sk:sk + lim]), "offset": sk}, "totalCount": 70}
        if name == "Linear_RetrieveEntities":
            sel = args["selectByType"]["Issue"]
            e = {"entityName": "Issue", "id": U, "identifier": "MAREXEC-76", "type": "Issue"}
            if "comments" in sel:
                off, lim = sel["comments"]["offset"], sel["comments"]["limit"]
                w = stored[off:off + lim]
                e["comments"] = {"items": w, "page": {"count": len(w), "hasMore": off + lim < len(stored), "offset": off, "totalCount": len(stored)}}
            if "team" in sel:
                e["team"] = {"id": TEAM, "issueStates": STATES}
            if "status" in sel:
                e.update(status="Waiting on Joe's Team", statusType="started", title="T", description="D")
            return {"entities": [e]}
        if name == "Linear_PostComment":
            stored.append({"id": "c-new", "createdAt": "2026-12-21T18:00:00.000Z", "author": {"id": ME, "name": "Joe"},
                           "body": args["body"].replace("[", "\\[").replace("]", "\\]").replace("MAREXEC-5", '<issue id="x" label="MAREXEC-5" href="h" />'),
                           "quotedText": None})
            return {"id": "ISSUE-OR-COMMENT-UNKNOWN"}
        if name == "Linear_UpdateIssue":
            return {"issue": {"id": args["issue"]["id"]}}
        raise AssertionError(name)
    ns = NewSet("Linear", raw)
    assert ns.run("whoami", {}) == {"user": {"id": ME}}
    pages = []
    cur = None
    while True:
        pg = ns.run("list_issues", dict({"team": "Marco - Exec", "limit": 250, "updatedAt": "2026-12-21T16:00:00+00:00"}, **({"cursor": cur} if cur else {})))
        pages.append(pg)
        if not pg["hasNextPage"]:
            break
        cur = pg["cursor"]
    allis = [i for p in pages for i in p["issues"]]
    assert len(allis) == 70 and len(pages) == 2 and allis[0]["id"] == "MAREXEC-0" and allis[0]["createdById"] == MAR, (len(allis), len(pages))
    q = [a for nm, a in sent if nm == "Linear_ListIssues"][0]
    assert q["view"] == {"type": "Team", "teamId": TEAM, "facet": "all"} and q["filter"] == {"updatedAt": {"$after": "2026-12-20"}} and q["limit"] == 50
    must_fail(lambda: NewSet("Linear", lambda nm, a, l=False: {"results": []} if nm.endswith("SearchEntities") else {}).run(
        "list_issues", {"team": "Marco - Exec"}), "0 matches")
    # 0.4.3: the reply as Linear sends it since 12-23: page.hasMore, no totalCount. The whole board is read.
    def board(shape):
        def f(nm, a, l=False):
            r = raw(nm, a, l)
            return shape(r, a["skip"]) if nm == "Linear_ListIssues" else r
        s2, got, c2 = NewSet("Linear", f), [], None
        while True:
            pg = s2.run("list_issues", dict({"team": "Marco - Exec", "limit": 250}, **({"cursor": c2} if c2 else {})))
            got += [i["id"] for i in pg["issues"]]
            if not pg["hasNextPage"]:
                return got
            c2 = pg["cursor"]
    now = lambda r, sk: {"issues": r["issues"], "page": {**r["page"], "hasMore": sk + 50 < 70}}
    assert board(now) == [f"MAREXEC-{k}" for k in range(70)], "page.hasMore alone reads every page"
    must_fail(lambda: board(lambda r, sk: {"issues": r["issues"], "page": r["page"]}), "neither page.hasMore")
    must_fail(lambda: board(lambda r, sk: {"issues": [], "page": {"offset": sk, "hasMore": True}}), "gave none")
    cs = ns.run("list_comments", {"issueId": "MAREXEC-76", "limit": 20, "orderBy": "createdAt"})["comments"]
    assert len(cs) == 20 and cs[0]["id"] == "c59" and cs[0]["author"]["id"] == MAR, "all windows read, newest first"
    assert len(ns.run("list_comments", {"issueId": "MAREXEC-76", "limit": 250})["comments"]) == 60
    i = ns.run("get_issue", {"id": "MAREXEC-76", "fields": ["status", "statusType"]})
    assert (i["id"], i["status"], i["statusType"], i["uuid"]) == ("MAREXEC-76", "Waiting on Joe's Team", "started", U), i
    must_fail(lambda: _new_issue({"identifier": "A-1", "status": "Done"}), "no name or type")
    must_fail(lambda: _new_comment({"id": "c", "body": "b"}), "without its id, createdAt")
    sent.clear()
    assert ns.run("save_issue", {"id": "MAREXEC-76", "state": "Waiting on Marco's Team"}) == {}
    assert sent[-1] == ("Linear_UpdateIssue", {"issue": {"id": U}, "state": {"id": "s-mar"}}), sent[-1]
    must_fail(lambda: ns.run("save_issue", {"id": "MAREXEC-76", "state": "Waiting on Marco"}), "nothing was sent")  # no near-match guessing
    must_fail(lambda: ns.run("save_comment", {"issueId": "MAREXEC-76", "id": "c1", "body": "b"}), "nothing was sent")  # never an edit
    assert [nm for nm, _ in sent].count("Linear_UpdateIssue") == 1, "refused moves send nothing"
    # Linear's stored text: escapes and issue tags undone before comparing.
    assert same_text("\\[Joe's agent\\] MAREXEC-5: x", "[Joe's agent] MAREXEC-5: x")
    assert same_text('see <issue id="x" label="MAREXEC-5" href="h" /> now', "see MAREXEC-5 now")
    assert not same_text("[Joe's agent] a", "[Joe's agent] b")
    # posted_id: the one new comment by me, when the text was changed past undoing; never two, never someone else's.
    there = lambda cs: (lambda: cs)
    c_me = {"id": "n1", "body": "rewritten", "author": {"id": ME}}
    assert posted_id({}, there([c_me]), "hi", "A-1", set(), lambda: ME) == "n1"
    must_fail(lambda: posted_id({}, there([c_me, dict(c_me, id="n2")]), "hi", "A-1", set(), ME), "did not confirm")
    must_fail(lambda: posted_id({}, there([dict(c_me, author={"id": MAR})]), "hi", "A-1", set(), ME), "did not confirm")
    must_fail(lambda: posted_id({}, there([c_me]), "hi", "A-1", {"n1"}, ME), "did not confirm")
    # The doorway: a real Post on a new-set-only connection, through Mcp.call and write().
    calls = []
    ap = Mcp.__new__(Mcp)
    ap.names = Names(lambda: NEWT)
    ap.raw = lambda nm, a, l=False: (calls.append(nm), raw(nm, a, l))[1]
    old_in, old_out = sys.stdin, sys.stdout
    sys.stdin, sys.stdout = io.StringIO("[Joe's agent] MAREXEC-5: reply"), io.StringIO()
    try:
        write(_ap.Namespace(post="MAREXEC-76", move=None, status=None, connector="Linear", server=""), ap)
        printed = sys.stdout.getvalue()
    finally:
        sys.stdin, sys.stdout = old_in, old_out
    assert json.loads(printed) == {"ok": True, "commentId": "c-new"}, printed
    assert calls.count("Linear_PostComment") == 1, calls
    # The same text again (a double click): counted as posted, not posted twice.
    sys.stdin, sys.stdout = io.StringIO("[Joe's agent] MAREXEC-5: reply"), io.StringIO()
    try:
        write(_ap.Namespace(post="MAREXEC-76", move=None, status=None, connector="Linear", server=""), ap)
        printed = sys.stdout.getvalue()
    finally:
        sys.stdin, sys.stdout = old_in, old_out
    assert json.loads(printed).get("duplicate") is True and calls.count("Linear_PostComment") == 1, (printed, calls)
    # Review fixes: a non-JSON post reply still confirms; bodies come back cleaned; status objects flatten.
    assert _new_comment({"id": "c", "createdAt": "T", "author": {"id": "u"}, "body": '\\[Marco\'s agent\\] <issue id="x" label="MAREXEC-101" href="h" /> After-post'})["body"] \
        == "[Marco's agent] MAREXEC-101 After-post"
    assert _new_issue({"identifier": "A-1", "status": {"name": "Done", "type": "completed"}})["statusType"] == "completed"
    must_fail(lambda: _new_issue({"identifier": "A-1", "status": {"name": "Done"}}), "no name or type")
    assert len(ns.run("list_comments", {"issueId": "MAREXEC-76", "limit": 20})["comments"]) == 61, "a scan reads them all"
    bad = NewSet("Linear", lambda nm, a, l=False: {"results": [{"id": "T", "name": "Marco - Exec"}]} if nm.endswith("SearchEntities")
                 else {"issues": [], "page": {"offset": 0}, "totalCount": 9})
    must_fail(lambda: bad.run("list_issues", {"team": "Marco - Exec", "cursor": "5"}), "ignored skip")
    lenient = []
    ns2 = NewSet("Linear", lambda nm, a, l=False: (lenient.append((nm, l)), raw(nm, a, l))[1])
    ns2.run("save_comment", {"issueId": "MAREXEC-76", "body": "x"})
    ns2.run("save_issue", {"id": "MAREXEC-76", "state": "Done"})
    assert [l for nm, l in lenient if nm in ("Linear_PostComment", "Linear_UpdateIssue")] == [True, True], lenient
    # The newer tools answer with a YAML copy and then a JSON copy: raw() reads the JSON one.
    two = Mcp.__new__(Mcp)
    two._rpc = lambda obj: {"result": {"content": [{"type": "text", "text": "entities:\n -\n  id: u1"},
                                                    {"type": "text", "text": '{"entities": [{"id": "u1"}]}'}]}}
    assert two.raw("Linear_RetrieveEntities", {}) == {"entities": [{"id": "u1"}]}
    one = Mcp.__new__(Mcp)
    one._rpc = lambda obj: {"result": {"content": [{"type": "text", "text": '{"a": 1}'}]}}
    assert one.raw("Linear_list_issues", {}) == {"a": 1}, "a single-part reply reads as before"
    three = Mcp.__new__(Mcp)
    three._rpc = lambda obj: {"result": {"content": [{"type": "text", "text": "user:\n id: u1"}], "structuredContent": {"user": {"id": "u1"}}}}
    assert three.raw("Linear_GetCurrentUser", {}) == {"user": {"id": "u1"}}, "YAML text with structuredContent: the JSON is read"
    # answered: a reply by someone else after the before-change, never the writer's own, never an earlier one.
    say = lambda who, at, **k: dict({"id": at, "author": {"id": who}, "createdAt": at, "body": "b"}, **k)
    assert answered_after([say("m", "2")], "j", "1") and not answered_after([say("j", "2")], "j", "1")
    assert not answered_after([say("m", "1")], "j", "1") and not answered_after([say("m", "2", quotedText="q")], "j", "1")
    assert not answered_after([say("m", "2")], None, "1") and not answered_after([say("m", "2")], "j", None)
    def printed_by(cid, new):
        got = Mcp.__new__(Mcp)
        got.names = Names(lambda: NEWT if new else OLDT)
        desc = {"id": "u" if new else "MAREXEC-1", "identifier": "MAREXEC-1", "title": "T", "description": "D", "createdAt": "1",
                **({"creator": {"id": "j"}} if new else {"createdById": "j"})}
        cs = [say("j", "2"), say("m", "3")]
        def fake(nm, args, lenient=False):
            if not new:
                return {"issue": desc} if nm == "Linear_get_issue" else {"comments": cs, "hasNextPage": False}
            sel = args["selectByType"]["Issue"]
            assert "createdById" not in sel, "the new set has creator, not createdById"
            return {"entities": [dict(desc, comments={"items": cs, "page": {"hasMore": False}}) if "comments" in sel else desc]}
        got.raw = fake
        keep, sys.stdout = sys.stdout, io.StringIO()
        try:
            read_comment(_ap.Namespace(comment="MAREXEC-1", comment_id=cid, connector="Linear", server=""), got)
            return json.loads(sys.stdout.getvalue())
        finally:
            sys.stdout = keep
    for new in (True, False):
        assert printed_by("description", new) == {"id": "description", "body": "D", "title": "T", "answered": True}, new
        assert printed_by("2", new)["answered"] is True and printed_by("3", new)["answered"] is False, new
    # Linear's own server (no connector): the same tools by their bare names.
    BARE = [{"name": x} for x in NEWN]
    for op in OLD_OPS:
        assert n(BARE).uses_new(op) and not n([{"name": o} for o in OLD_OPS]).uses_new(op), op
        assert split(op) == ("", op) and split(f"Linear_{op}") == ("Linear", op), op
    must_fail(lambda: n([x for x in BARE if x["name"] != "PostComment"]).uses_new("save_comment"), "nothing was sent")
    bare_calls = []
    own = Mcp.__new__(Mcp)
    own.names = Names(lambda: BARE)
    own.raw = lambda nm, a, l=False: (bare_calls.append(nm), raw("Linear_" + nm, a, l))[1]
    assert own.call("whoami", {}) == {"user": {"id": ME}} and bare_calls == ["GetCurrentUser"], bare_calls
    own.call("save_issue", {"id": "MAREXEC-76", "state": "Done"})
    assert bare_calls[-1] == "UpdateIssue", bare_calls
    # A Post that Linear took but that is not on the issue must fail, never look done.
    lost = Mcp.__new__(Mcp)
    lost.names = Names(lambda: NEWT)
    lost.raw = lambda nm, a, l=False: {} if nm == "Linear_PostComment" else raw(nm, a, l)
    sys.stdin = io.StringIO("never lands")
    try:
        must_fail(lambda: write(_ap.Namespace(post="MAREXEC-76", move=None, status=None, connector="Linear", server=""), lost), "did not confirm")
    finally:
        sys.stdin = old_in


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--team", default="Marco - Exec")
    ap.add_argument("--waiting", default="Waiting on Joe's Team")
    # --aperture is the old name, kept so older callers still work.
    ap.add_argument("--server", "--aperture", dest="server", default=LINEAR_MCP,
                    help="MCP address: Linear's own (https, signed in with --login) or Aperture's (http)")
    ap.add_argument("--connector", default="", help="Aperture's name for its Linear connection; empty for Linear's own server")
    ap.add_argument("--login", action="store_true", help="sign in to Linear in the browser, once")
    ap.add_argument("--client-id", default="", help="only if the server has no self-registration: a client id Joe registered")
    ap.add_argument("--port", type=int, default=0, help="sign-in callback port on 127.0.0.1 (0 = any free port)")
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--post")
    ap.add_argument("--move")
    ap.add_argument("--status")
    ap.add_argument("--comment", help="issue id whose approved comment to print (read-only)")
    ap.add_argument("--comment-id", help='with --comment: the comment id, or "description"')
    ap.add_argument("--agent-tag", help="our agent's tag, e.g. \"[Joe's agent]\"; turns on ship candidates")
    a = ap.parse_args()
    a.server = a.server or LINEAR_MCP  # an empty setting means the default, not ""
    if a.selftest:
        selftest()
        sys.exit()
    os.makedirs(HOME, exist_ok=True)
    if a.login:
        try:
            login(a)
        except SystemExit:
            raise
        except Exception as e:
            print(f"Sign-in failed: {type(e).__name__} {getattr(e, 'code', '')}".strip(), file=sys.stderr)
            sys.exit(1)
        sys.exit()
    if a.post or a.move or a.comment:
        try:
            read_comment(a) if a.comment else write(a)
        except AuthError:
            print(SIGN_IN_AGAIN, file=sys.stderr)
            sys.exit(2)
        except Exception as e:
            with open(ERRLOG, "a", encoding="utf-8") as f:
                f.write(f"{datetime.now().isoformat()} write {type(e).__name__}: {str(e)[:200]}\n")
            print(f"error: {type(e).__name__}: {str(e)[:200]}", file=sys.stderr)
            sys.exit(1)
        sys.exit()
    try:  # one copy at a time; a lock older than 15 minutes is a crashed run
        if os.path.exists(LOCK) and time.time() - os.path.getmtime(LOCK) > 900:
            os.remove(LOCK)
        os.close(os.open(LOCK, os.O_CREAT | os.O_EXCL))
    except FileExistsError:
        print("[]")
        sys.exit()
    try:
        run(a)
    except AuthError:
        with open(ERRLOG, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now().isoformat()} {SIGN_IN_AGAIN}\n")
        print(SIGN_IN_AGAIN, file=sys.stderr)
        sys.exit(2)
    except Exception as e:
        with open(ERRLOG, "a", encoding="utf-8") as f:
            f.write(f"{datetime.now().isoformat()} {type(e).__name__}: {str(e)[:200]}\n")
        print(f"error: {type(e).__name__}", file=sys.stderr)
        sys.exit(1)
    finally:
        os.remove(LOCK)
