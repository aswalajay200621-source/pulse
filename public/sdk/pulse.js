/*!
 * Pulse browser SDK v1.0.0 — error tracking with breadcrumbs. No dependencies.
 *
 * Easiest setup (one line, always the latest v1):
 *   <script src="https://pulse-woad-nine.vercel.app/sdk/v1/pulse.js?key=pk_..."></script>
 *   Optional: &release=1.4.2&env=production  (or data-key / data-release / data-environment)
 *
 * Check setup: open any page with ?pulse_verify=1 — a test event is sent (no alert emails).
 *
 * Or manual:
 *   Pulse.init({ key: "pk_...", release: "1.4.2", environment: "production" });
 *   Pulse.captureException(err);   Pulse.addBreadcrumb("auth", "User signed in");
 *
 * The ingest key (pk_) is browser-safe: it can only send reports.
 */
(function (w, d) {
  "use strict";
  if (w.Pulse && w.Pulse.__v) return;

  var VERSION = "1.0.0";
  var MAX_CRUMBS = 30;
  var MAX_EVENTS_PER_PAGE = 20;
  var DEDUPE_MS = 5000;
  var DEFAULT_IGNORE = [/ResizeObserver loop/i, /^Script error\.?$/i];

  var cfg = null;
  var crumbs = [];
  var sentCount = 0;
  var recent = {};
  var origConsole = {};

  function now() { return Date.now(); }

  function stripQuery(url) {
    try { return String(url).replace(/[?#].*$/, ""); } catch (_) { return ""; }
  }

  function addCrumb(type, message, level) {
    crumbs.push({ t: now(), type: String(type).slice(0, 20), message: String(message).slice(0, 300), level: level || "info" });
    if (crumbs.length > MAX_CRUMBS) crumbs.shift();
  }

  function describeElement(el) {
    if (!el || !el.tagName) return "";
    var s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    if (typeof el.className === "string" && el.className.trim()) {
      s += "." + el.className.trim().split(/\s+/).slice(0, 2).join(".");
    }
    var text = (el.getAttribute && (el.getAttribute("aria-label") || el.getAttribute("name"))) ||
      (el.innerText || el.value || "");
    text = String(text).replace(/\s+/g, " ").trim().slice(0, 40);
    // Never record what users type into inputs
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") text = el.getAttribute("name") || "";
    return text ? s + ' "' + text + '"' : s;
  }

  function isIgnored(message) {
    var list = DEFAULT_IGNORE.concat((cfg && cfg.ignoreErrors) || []);
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p instanceof RegExp ? p.test(message) : String(message).indexOf(p) !== -1) return true;
    }
    return false;
  }

  function isOwnRequest(url) {
    return cfg && String(url).indexOf(cfg.endpoint) === 0;
  }

  function send(err, opts) {
    if (!cfg || !cfg.key) return;
    opts = opts || {};
    var e = err instanceof Error ? err : syntheticError(typeof err === "string" ? err : safeString(err));
    var message = String(e.message || "Unknown error");
    if (isIgnored(message)) return;
    if (sentCount >= MAX_EVENTS_PER_PAGE) return;
    if (cfg.sampleRate < 1 && Math.random() > cfg.sampleRate) return;

    var stack = String(e.stack || "");
    var sig = e.name + ":" + message + ":" + stack.split("\n").slice(0, 3).join("|");
    if (recent[sig] && now() - recent[sig] < DEDUPE_MS) return;
    recent[sig] = now();

    var payload = {
      name: String(e.name || "Error").slice(0, 200),
      message: message.slice(0, 1000),
      stack: stack.slice(0, 10000) || (e.name + ": " + message),
      route: opts.route || w.location.pathname,
      release: cfg.release || undefined,
      environment: cfg.environment || undefined,
      userAgent: navigator.userAgent,
      breadcrumbs: crumbs.slice(-MAX_CRUMBS),
      handled: !!opts.handled,
      isTest: opts.isTest === true ? true : undefined,
      sdk: "pulse-browser/" + VERSION,
    };
    if (typeof cfg.beforeSend === "function") {
      try { payload = cfg.beforeSend(payload); } catch (_) {}
      if (!payload) return;
    }

    sentCount++;
    try {
      var body = JSON.stringify(payload);
      if (body.length > 60000) { payload.breadcrumbs = payload.breadcrumbs.slice(-10); body = JSON.stringify(payload); }
      w.fetch(cfg.endpoint, {
        method: "POST",
        keepalive: true,
        headers: { "Content-Type": "application/json", "x-pulse-key": cfg.key },
        body: body,
      }).catch(function () {});
    } catch (_) {}
    addCrumb("pulse", "Reported " + payload.name + ": " + message.slice(0, 80), "error");
  }

  // Errors the SDK creates itself: no stack, so traces never point into pulse.js
  function syntheticError(message, name) {
    var e = new Error(message);
    if (name) e.name = name;
    e.stack = e.name + ": " + e.message;
    return e;
  }

  function safeString(v) {
    try { return typeof v === "object" ? JSON.stringify(v).slice(0, 500) : String(v); } catch (_) { return String(v); }
  }

  function instrument() {
    // Uncaught errors (ignore resource-load errors like a broken <img>)
    w.addEventListener("error", function (ev) {
      if (!ev || (!ev.message && ev.target && ev.target !== w)) return;
      send(ev.error || new Error(ev.message || "Unknown error"));
    });
    w.addEventListener("unhandledrejection", function (ev) {
      var r = ev && ev.reason;
      var e = r instanceof Error ? r : syntheticError("Unhandled promise rejection: " + safeString(r), "UnhandledRejection");
      send(e);
    });

    // Clicks
    d.addEventListener("click", function (ev) {
      try { addCrumb("click", describeElement(ev.target)); } catch (_) {}
    }, true);

    // Navigation (SPA routers use pushState/replaceState)
    var lastPath = w.location.pathname;
    function onNav() {
      var p = w.location.pathname;
      if (p !== lastPath) { addCrumb("navigation", lastPath + " -> " + p); lastPath = p; }
    }
    ["pushState", "replaceState"].forEach(function (m) {
      var orig = w.history[m];
      if (!orig) return;
      w.history[m] = function () { var r = orig.apply(this, arguments); onNav(); return r; };
    });
    w.addEventListener("popstate", onNav);

    // fetch
    if (w.fetch) {
      var origFetch = w.fetch;
      w.fetch = function (input, init) {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        var method = (init && init.method) || (input && input.method) || "GET";
        var p = origFetch.apply(this, arguments);
        if (isOwnRequest(url)) return p;
        return p.then(function (res) {
          addCrumb("http", method.toUpperCase() + " " + stripQuery(url) + " -> " + res.status, res.status >= 400 ? "error" : "info");
          return res;
        }, function (err) {
          addCrumb("http", method.toUpperCase() + " " + stripQuery(url) + " -> network error", "error");
          throw err;
        });
      };
    }

    // XMLHttpRequest
    if (w.XMLHttpRequest) {
      var xp = w.XMLHttpRequest.prototype;
      var origOpen = xp.open, origSend = xp.send;
      xp.open = function (method, url) { this.__pulse = { m: method, u: url }; return origOpen.apply(this, arguments); };
      xp.send = function () {
        var x = this;
        if (x.__pulse && !isOwnRequest(x.__pulse.u)) {
          x.addEventListener("loadend", function () {
            addCrumb("http", String(x.__pulse.m).toUpperCase() + " " + stripQuery(x.__pulse.u) + " -> " + (x.status || "network error"), x.status >= 400 || !x.status ? "error" : "info");
          });
        }
        return origSend.apply(this, arguments);
      };
    }

    // console.error / console.warn
    ["error", "warn"].forEach(function (level) {
      if (!w.console || !w.console[level]) return;
      origConsole[level] = w.console[level];
      w.console[level] = function () {
        try {
          var parts = [];
          for (var i = 0; i < arguments.length; i++) parts.push(arguments[i] instanceof Error ? arguments[i].message : safeString(arguments[i]));
          addCrumb("console", parts.join(" "), level === "error" ? "error" : "warning");
        } catch (_) {}
        return origConsole[level].apply(w.console, arguments);
      };
    });
  }

  var instrumented = false;

  function init(options) {
    options = options || {};
    if (!options.key) { if (w.console) w.console.warn("[Pulse] init() needs a key (pk_...)"); return; }
    var origin = options.endpointOrigin || scriptOrigin || "https://pulse-woad-nine.vercel.app";
    cfg = {
      key: options.key,
      release: options.release ? String(options.release).slice(0, 100) : "",
      environment: options.environment ? String(options.environment).slice(0, 40) : "",
      endpoint: origin.replace(/\/$/, "") + "/api/ingest/error",
      ignoreErrors: options.ignoreErrors || [],
      beforeSend: options.beforeSend,
      sampleRate: typeof options.sampleRate === "number" ? options.sampleRate : 1,
    };
    if (!instrumented) { instrument(); instrumented = true; }
  }

  var scriptOrigin = "";
  var current = d.currentScript;
  try { if (current && current.src) scriptOrigin = new URL(current.src).origin; } catch (_) {}

  w.Pulse = {
    __v: VERSION,
    init: init,
    captureException: function (err, opts) { send(err, Object.assign({ handled: true }, opts || {})); },
    captureMessage: function (msg) { send(syntheticError(String(msg), "Message"), { handled: true }); },
    addBreadcrumb: function (type, message, level) { addCrumb(type || "custom", message, level); },
  };

  // Auto-init from the script tag: ?key=pk_... in the src, or data-key="pk_..."
  var params = null;
  try { if (current && current.src) params = new URL(current.src).searchParams; } catch (_) {}
  function attr(name) { return (current && current.getAttribute(name)) || ""; }
  function param(name) { return (params && params.get(name)) || ""; }
  var autoKey = attr("data-key") || param("key");
  if (autoKey) {
    init({
      key: autoKey,
      release: attr("data-release") || param("release"),
      environment: attr("data-environment") || param("env"),
    });
    // Setup check from the Pulse dashboard: yoursite.com/?pulse_verify=1
    try {
      if (/[?&]pulse_verify=1(&|$)/.test(w.location.search)) {
        send(syntheticError("Pulse browser setup verified", "PulseVerify"), { handled: true, isTest: true });
      }
    } catch (_) {}
  }
})(window, document);
