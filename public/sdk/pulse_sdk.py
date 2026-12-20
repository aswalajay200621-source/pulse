"""
Pulse Python SDK v1.0.0 - server-side error reporting. Python 3.8+, no dependencies.

Download it into your project (next to your app code):
    curl -o pulse_sdk.py https://pulse-woad-nine.vercel.app/sdk/v1/pulse_sdk.py

Basic use (any Python app):
    import pulse_sdk
    pulse_sdk.init(key="pk_...", release="1.4.2", environment="production")
    try:
        ...
    except Exception:
        pulse_sdk.capture_exception()   # reports the exception being handled

Uncaught exceptions (main thread and other threads) are reported automatically.

Frameworks:
    Flask:    pulse_sdk.init_flask(app)
    Django:   add "pulse_sdk.DjangoMiddleware" to MIDDLEWARE and call pulse_sdk.init(...) in settings.py
    FastAPI / Starlette:  app.add_middleware(pulse_sdk.ASGIMiddleware)

Check setup:
    PULSE_INGEST_KEY=pk_... python pulse_sdk.py --verify

The key (pk_) can only send error reports. Pulse removes emails, tokens and other
secrets before storing. Local variables, request bodies, headers and cookies are never sent.
"""

import atexit
import json
import linecache
import os
import queue
import sys
import threading
import time
import traceback
import urllib.request

__all__ = [
    "init", "capture_exception", "capture_message", "add_breadcrumb", "flush", "verify_from_health",
    "init_flask", "DjangoMiddleware", "ASGIMiddleware",
]

VERSION = "1.0.0"
_DEFAULT_ORIGIN = "https://pulse-woad-nine.vercel.app"
_MAX_CRUMBS = 30
_MAX_PER_MINUTE = 60
_DEDUPE_SECONDS = 5.0
_CONTEXT_FRAMES = 5  # source line shown for the 5 newest frames

_cfg = None
_crumbs = []
_lock = threading.Lock()
_queue = queue.Queue(maxsize=100)
_worker = None
_recent = {}
_sent_times = []


# ---------------------------------------------------------------------------
# Setup
# ---------------------------------------------------------------------------

def init(key=None, release=None, environment=None, endpoint_origin=None,
         capture_unhandled=True, before_send=None):
    """Start reporting. key defaults to the PULSE_INGEST_KEY environment variable."""
    global _cfg
    key = key or os.environ.get("PULSE_INGEST_KEY") or os.environ.get("PULSE_KEY")
    if not key:
        sys.stderr.write("[Pulse] init() needs a key (pk_...)\n")
        return
    origin = (endpoint_origin or os.environ.get("PULSE_ENDPOINT") or _DEFAULT_ORIGIN).rstrip("/")
    release = release or os.environ.get("PULSE_RELEASE")
    environment = environment or os.environ.get("PULSE_ENVIRONMENT")
    _cfg = {
        "key": str(key).strip(),
        "release": str(release)[:100] if release else None,
        "environment": str(environment)[:40] if environment else None,
        "endpoint": origin + "/api/ingest/error",
        "before_send": before_send,
    }
    _start_worker()
    if capture_unhandled:
        _install_hooks()


def _install_hooks():
    prev = sys.excepthook

    def excepthook(exc_type, exc, tb):
        if not issubclass(exc_type, KeyboardInterrupt):
            capture_exception(exc, route="process:uncaught")
            flush(2.0)
        prev(exc_type, exc, tb)

    sys.excepthook = excepthook

    if hasattr(threading, "excepthook"):
        prev_thread = threading.excepthook

        def thread_hook(args):
            if args.exc_type is not SystemExit and args.exc_value is not None:
                capture_exception(args.exc_value, route="thread:" + str(getattr(args.thread, "name", "?")))
            prev_thread(args)

        threading.excepthook = thread_hook


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def add_breadcrumb(type, message, level="info"):
    """Record something that happened (the last 30 are sent with the next error)."""
    with _lock:
        _crumbs.append({
            "t": int(time.time() * 1000),
            "type": str(type)[:20],
            "message": str(message)[:300],
            "level": level if level in ("info", "warning", "error") else "info",
        })
        if len(_crumbs) > _MAX_CRUMBS:
            del _crumbs[0]


def capture_exception(error=None, route=None, wait=False):
    """
    Send an exception to Pulse. Without an argument, sends the exception currently
    being handled (inside an `except` block). Never raises.
    wait=True blocks until it is sent (useful in serverless functions).
    """
    try:
        if _cfg is None:
            return
        if error is None:
            error = sys.exc_info()[1]
            if error is None:
                return
        if not isinstance(error, BaseException):
            error = Exception(_safe_str(error))
        payload = {
            "name": type(error).__name__[:200],
            "message": (_safe_str(error) or type(error).__name__)[:1000],
            "stack": format_stack(error)[:10000],
            "route": (route or "/server")[:500],
            "release": _cfg["release"],
            "environment": _cfg["environment"],
            "userAgent": "python/%d.%d" % sys.version_info[:2],
            "breadcrumbs": list(_crumbs),
            "handled": True,
            "sdk": "pulse-python/" + VERSION,
        }
        _enqueue(payload, wait)
    except Exception:
        pass


def capture_message(message, route=None, wait=False):
    """Send a plain message (shown like an error named "Message")."""
    try:
        if _cfg is None:
            return
        payload = {
            "name": "Message",
            "message": str(message)[:1000],
            "stack": "Message: " + str(message)[:200],
            "route": (route or "/server")[:500],
            "release": _cfg["release"],
            "environment": _cfg["environment"],
            "userAgent": "python/%d.%d" % sys.version_info[:2],
            "breadcrumbs": list(_crumbs),
            "handled": True,
            "sdk": "pulse-python/" + VERSION,
        }
        _enqueue(payload, wait)
    except Exception:
        pass


_last_verify = [0.0]


def verify_from_health():
    """For your /api/health route: when Pulse's "Verify setup" calls it with
    ?pulse_verify=1, send one test event (at most once a minute, no alert emails)."""
    if _cfg is None or time.time() - _last_verify[0] < 60:
        return
    _last_verify[0] = time.time()
    _enqueue({
        "name": "PulseVerify",
        "message": "Pulse server setup verified",
        "stack": "PulseVerify: Pulse server setup verified",
        "route": "/api/health",
        "release": _cfg["release"],
        "environment": _cfg["environment"],
        "userAgent": "python/%d.%d" % sys.version_info[:2],
        "handled": True,
        "isTest": True,
        "sdk": "pulse-python/" + VERSION,
    }, True)


def flush(timeout=2.0):
    """Wait (up to `timeout` seconds) for queued reports to be sent."""
    deadline = time.time() + timeout
    while _queue.unfinished_tasks and time.time() < deadline:
        time.sleep(0.02)


# ---------------------------------------------------------------------------
# Stack formatting: newest frame first, "at func (file.py:line)" like JavaScript,
# so Pulse groups and displays Python errors the same way as browser errors.
# ---------------------------------------------------------------------------

def _short_path(filename):
    f = filename.replace("\\", "/")
    for marker in ("/site-packages/", "/dist-packages/"):
        i = f.find(marker)
        if i != -1:
            return f[i + 1:]
    try:
        rel = os.path.relpath(filename).replace("\\", "/")
        if not rel.startswith("../"):
            return rel
    except ValueError:
        pass  # different drive on Windows
    parts = f.split("/")
    return "/".join(parts[-3:])


def format_stack(error):
    header = "%s: %s" % (type(error).__name__, _safe_str(error))
    frames = traceback.extract_tb(error.__traceback__) if error.__traceback__ else []
    lines = [header]
    for i, fr in enumerate(reversed(frames)):
        lines.append("    at %s (%s:%s)" % (fr.name, _short_path(fr.filename), fr.lineno))
        if i < _CONTEXT_FRAMES:
            src = (fr.line or linecache.getline(fr.filename, fr.lineno or 0) or "").strip()
            if src:
                lines.append("      > " + src[:200])
    return "\n".join(lines)


def _safe_str(v):
    try:
        return str(v)
    except Exception:
        return "<unprintable>"


# ---------------------------------------------------------------------------
# Sending (background thread, so your app never waits on Pulse)
# ---------------------------------------------------------------------------

def _allowed(payload):
    now = time.time()
    sig = payload["name"] + ":" + payload["message"] + ":" + payload["stack"][:300]
    with _lock:
        last = _recent.get(sig)
        if last and now - last < _DEDUPE_SECONDS:
            return False
        _recent[sig] = now
        if len(_recent) > 500:
            _recent.clear()
        while _sent_times and now - _sent_times[0] > 60:
            _sent_times.pop(0)
        if len(_sent_times) >= _MAX_PER_MINUTE:
            return False
        _sent_times.append(now)
    return True


def _enqueue(payload, wait):
    hook = _cfg.get("before_send")
    if callable(hook):
        try:
            result = hook(payload)
        except Exception:
            result = payload
        if not result:
            return
        payload = result
    if not payload.get("isTest") and not _allowed(payload):
        return
    payload = {k: v for k, v in payload.items() if v is not None}
    if wait:
        _post(payload)
        return
    try:
        _queue.put_nowait(payload)
    except queue.Full:
        pass


def _post(payload):
    try:
        body = json.dumps(payload).encode("utf-8")
        if len(body) > 60000:
            payload["breadcrumbs"] = payload.get("breadcrumbs", [])[-10:]
            body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            _cfg["endpoint"],
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "x-pulse-key": _cfg["key"],
                "User-Agent": "pulse-python/%s python/%d.%d" % ((VERSION,) + sys.version_info[:2]),
            },
        )
        with urllib.request.urlopen(req, timeout=5) as res:
            return res.status
    except Exception:
        return None


def _run():
    while True:
        payload = _queue.get()
        try:
            _post(payload)
        finally:
            _queue.task_done()


def _start_worker():
    global _worker
    if _worker is None or not _worker.is_alive():
        _worker = threading.Thread(target=_run, name="pulse-sdk", daemon=True)
        _worker.start()


atexit.register(lambda: flush(2.0))


# ---------------------------------------------------------------------------
# Framework integrations
# ---------------------------------------------------------------------------

def init_flask(app, **init_kwargs):
    """Flask: report unhandled exceptions in views. Call after init() (or pass init kwargs)."""
    if init_kwargs or _cfg is None:
        init(**init_kwargs)
    from flask import got_request_exception, request

    def _on_exception(sender, exception, **extra):
        try:
            rule = request.url_rule.rule if request.url_rule is not None else request.path
        except Exception:
            rule = None
        capture_exception(exception, route=rule)

    got_request_exception.connect(_on_exception, app, weak=False)
    return app


class DjangoMiddleware:
    """Django: add "pulse_sdk.DjangoMiddleware" to MIDDLEWARE (and call pulse_sdk.init in settings.py)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        return self.get_response(request)

    def process_exception(self, request, exception):
        route = None
        try:
            match = getattr(request, "resolver_match", None)
            route = "/" + match.route if match is not None and getattr(match, "route", None) else request.path
        except Exception:
            pass
        capture_exception(exception, route=route)
        return None  # let Django handle it as usual


class ASGIMiddleware:
    """FastAPI / Starlette (any ASGI app): app.add_middleware(pulse_sdk.ASGIMiddleware)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope.get("type") != "http":
            return await self.app(scope, receive, send)
        try:
            return await self.app(scope, receive, send)
        except Exception as exc:
            route = None
            try:
                r = scope.get("route")
                route = getattr(r, "path", None) or scope.get("path")
            except Exception:
                pass
            capture_exception(exc, route=route)
            raise


# ---------------------------------------------------------------------------
# python pulse_sdk.py --verify  -> sends one test event (no alert emails)
# ---------------------------------------------------------------------------

if __name__ == "__main__":
    if "--verify" not in sys.argv:
        print("Usage: PULSE_INGEST_KEY=pk_... python pulse_sdk.py --verify")
        sys.exit(0)
    init(capture_unhandled=False)
    if _cfg is None:
        sys.exit(1)
    _cfg["release"] = _cfg["release"] or None
    status = _post({
        "name": "PulseVerify",
        "message": "Pulse Python setup verified",
        "stack": "PulseVerify: Pulse Python setup verified",
        "route": "/pulse-verify",
        "userAgent": "python/%d.%d" % sys.version_info[:2],
        "handled": True,
        "isTest": True,
        "sdk": "pulse-python/" + VERSION,
    })
    if status in (200, 202):
        print("OK - Pulse received the test event. Open the Errors tab to see it.")
        sys.exit(0)
    print("Failed (status %s). Check the key and your internet connection." % status)
    sys.exit(1)
