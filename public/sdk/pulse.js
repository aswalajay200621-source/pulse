/*!
 * Pulse browser SDK v1.1.0 — error tracking with breadcrumbs, plus basic performance
 * (page-load speed / Web Vitals and API call timings). No dependencies.
 *
 * Easiest setup (one line, always the latest v1):
 *   <script src="https://pulse-woad-nine.vercel.app/sdk/v1/pulse.js?key=pk_..."></script>
 *   Optional: &release=1.4.2&env=production  (or data-key / data-release / data-environment)
 *   Turn performance off: &perf=0  (or data-performance="off")
 *
 * Check setup: open any page with ?pulse_verify=1 — a test event is sent (no alert emails).
 *
 * Or manual:
 *   Pulse.init({ key: "pk_...", release: "1.4.2", environment: "production",
 *                performance: true, perfSampleRate: 1 });
 *   Pulse.captureException(err);   Pulse.addBreadcrumb("auth", "User signed in");
 *
 * The ingest key (pk_) is browser-safe: it can only send reports.
 */
(function (w, d) {
  "use strict";
  if (w.Pulse && w.Pulse.__v) return;

  var VERSION = "1.1.0";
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
    return cfg && String(url).indexOf(cfg.base + "/api/ingest/") === 0;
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
        var started = perfNow();
        var p = origFetch.apply(this, arguments);
        if (isOwnRequest(url)) return p;
        return p.then(function (res) {
          addCrumb("http", method.toUpperCase() + " " + stripQuery(url) + " -> " + res.status, res.status >= 400 ? "error" : "info");
          recordApi(method, url, perfNow() - started, res.status);
          return res;
        }, function (err) {
          addCrumb("http", method.toUpperCase() + " " + stripQuery(url) + " -> network error", "error");
          recordApi(method, url, perfNow() - started, 0);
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
          var started = perfNow();
          x.addEventListener("loadend", function () {
            addCrumb("http", String(x.__pulse.m).toUpperCase() + " " + stripQuery(x.__pulse.u) + " -> " + (x.status || "network error"), x.status >= 400 || !x.status ? "error" : "info");
            recordApi(x.__pulse.m, x.__pulse.u, perfNow() - started, x.status || 0);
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


  // ---------------------------------------------------------------------------
  // Performance: Web Vitals for this page load + API call timings.
  // Sent once when the page is hidden/closed (sendBeacon, text/plain: no preflight).
  // ---------------------------------------------------------------------------
  var MAX_API_BUFFER = 30;
  var perfOn = false;
  var perfStarted = false;
  var pageSent = false;
  var pageRoute = "";
  var apiBuffer = [];
  var vitals = { lcp: null, cls: 0, inp: null, fcp: null };
  var clsSession = 0, clsFirst = 0, clsLast = 0;
  var interactions = {}; // interactionId -> longest duration
  var interactionCount = 0;
  var longest = []; // top 10 interaction durations

  function perfNow() {
    try { return w.performance.now(); } catch (_) { return now(); }
  }

  function relativeUrl(url) {
    try {
      var u = new URL(String(url), w.location.href);
      if (u.origin === w.location.origin) return u.pathname;
      return u.origin + u.pathname;
    } catch (_) { return ""; }
  }

  function recordApi(method, url, ms, status) {
    if (!perfOn || !isFinite(ms) || ms < 0) return;
    var u = relativeUrl(url);
    if (!u) return;
    apiBuffer.push({ m: String(method || "GET").toUpperCase().slice(0, 10), u: u.slice(0, 300), d: Math.round(ms), s: status || 0 });
    if (apiBuffer.length >= MAX_API_BUFFER) flushPerf(false);
  }

  function observe(type, cb, opts) {
    try {
      if (!w.PerformanceObserver || (PerformanceObserver.supportedEntryTypes || []).indexOf(type) === -1) return;
      var o = new PerformanceObserver(function (list) { list.getEntries().forEach(cb); });
      var options = { type: type, buffered: true };
      for (var k in opts || {}) options[k] = opts[k];
      o.observe(options);
    } catch (_) {}
  }

  function startVitals() {
    observe("largest-contentful-paint", function (e) { vitals.lcp = e.startTime; });
    observe("paint", function (e) { if (e.name === "first-contentful-paint") vitals.fcp = e.startTime; });
    observe("layout-shift", function (e) {
      if (e.hadRecentInput) return;
      if (clsSession && e.startTime - clsLast < 1000 && e.startTime - clsFirst < 5000) {
        clsSession += e.value;
      } else {
        clsSession = e.value; clsFirst = e.startTime;
      }
      clsLast = e.startTime;
      if (clsSession > vitals.cls) vitals.cls = clsSession;
    });
    observe("event", function (e) {
      if (!e.interactionId) return;
      var prev = interactions[e.interactionId];
      if (prev === undefined) interactionCount++;
      if (prev === undefined || e.duration > prev) {
        interactions[e.interactionId] = e.duration;
        longest.push(e.duration);
        longest.sort(function (a, b) { return b - a; });
        if (longest.length > 10) longest.length = 10;
      }
    }, { durationThreshold: 40 });
  }

  function currentInp() {
    if (!longest.length) return null;
    // ~98th percentile: skip one of the slowest interactions per 50
    var i = Math.min(longest.length - 1, Math.floor(interactionCount / 50));
    return longest[i];
  }

  function navTiming() {
    var out = {};
    try {
      var nav = w.performance.getEntriesByType("navigation")[0];
      if (nav) {
        var start = nav.activationStart || 0;
        out.ttfb = Math.max(0, nav.responseStart - start);
        if (nav.loadEventEnd > 0) out.load = Math.max(0, nav.loadEventEnd - start);
      }
    } catch (_) {}
    return out;
  }

  function round(v) { return v == null ? undefined : Math.round(v); }

  function flushPerf(includePage) {
    if (!cfg || !perfOn) return;
    var payload = { key: cfg.key, release: cfg.release || undefined, environment: cfg.environment || undefined, sdk: "pulse-browser/" + VERSION };
    if (includePage && !pageSent) {
      var nav = navTiming();
      payload.page = {
        route: pageRoute,
        lcp: round(vitals.lcp), fcp: round(vitals.fcp), ttfb: round(nav.ttfb), load: round(nav.load),
        inp: round(currentInp()), cls: Math.round(vitals.cls * 1000) / 1000,
      };
      pageSent = true;
    }
    if (apiBuffer.length) { payload.api = apiBuffer; apiBuffer = []; }
    if (!payload.page && !payload.api) return;
    var body = JSON.stringify(payload);
    var url = cfg.base + "/api/ingest/perf";
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: "text/plain" }))) return;
    } catch (_) {}
    try { w.fetch(url, { method: "POST", keepalive: true, headers: { "Content-Type": "text/plain" }, body: body }).catch(function () {}); } catch (_) {}
  }

  function startPerf() {
    if (perfStarted) return;
    perfStarted = true;
    pageRoute = w.location.pathname;
    startVitals();
    d.addEventListener("visibilitychange", function () { if (d.visibilityState === "hidden") flushPerf(true); });
    w.addEventListener("pagehide", function () { flushPerf(true); });
  }

  var instrumented = false;

  function init(options) {
    options = options || {};
    if (!options.key) { if (w.console) w.console.warn("[Pulse] init() needs a key (pk_...)"); return; }
    var origin = (options.endpointOrigin || scriptOrigin || "https://pulse-woad-nine.vercel.app").replace(/\/$/, "");
    cfg = {
      key: options.key,
      base: origin,
      release: options.release ? String(options.release).slice(0, 100) : "",
      environment: options.environment ? String(options.environment).slice(0, 40) : "",
      endpoint: origin + "/api/ingest/error",
      ignoreErrors: options.ignoreErrors || [],
      beforeSend: options.beforeSend,
      sampleRate: typeof options.sampleRate === "number" ? options.sampleRate : 1,
    };
    var perfRate = typeof options.perfSampleRate === "number" ? options.perfSampleRate : 1;
    perfOn = options.performance !== false && Math.random() < perfRate;
    if (!instrumented) { instrument(); instrumented = true; }
    if (perfOn) startPerf();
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
      performance: !/^(off|false|0)$/i.test(attr("data-performance") || param("perf")),
    });
    // Setup check from the Pulse dashboard: yoursite.com/?pulse_verify=1
    try {
      if (/[?&]pulse_verify=1(&|$)/.test(w.location.search)) {
        send(syntheticError("Pulse browser setup verified", "PulseVerify"), { handled: true, isTest: true });
      }
    } catch (_) {}
  }
})(window, document);
