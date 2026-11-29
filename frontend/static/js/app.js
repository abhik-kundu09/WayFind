/* ============================================================
   Wayfind — frontend
   Talks to:  POST   /api/travel  { message, thread_id }
              GET    /api/config          credential status
              POST   /api/config          set session keys
              DELETE /api/config          fall back to server .env
              GET    /health

   /api/travel answers once, at the end, with:
     success, thread_id, answer, flight_results, hotel_results,
     weather_results, itinerary, llm_calls
   `answer` is the assembled plan and is what gets rendered.
   `hotel_results` holds the raw hotel web search; its page titles and
   links are shown as sources. There is no progress stream, so the loading
   state shows elapsed time only and never claims a stage or a percentage.
   ============================================================ */
(function () {
  "use strict";

  /* ---------------- dom ---------------- */

  var $ = function (id) { return document.getElementById(id); };

  var root         = document.documentElement;
  var layout       = $("appLayout");
  var conversation = $("conversation");
  var messages     = $("messages");
  var hero         = $("hero");
  var input        = $("input");
  var composer     = $("composer");
  var sendBtn      = $("sendBtn");
  var toastEl      = $("toast");

  var composerWrap = document.querySelector(".composer-wrap");

  var statusBtn    = $("apiStatus");
  var statusText   = statusBtn.querySelector(".status-text");

  var setupGate    = $("setupGate");
  var gateCreds    = $("gateCreds");
  var gateSub      = $("gateSub");
  var gateSave     = $("gateSave");

  var settingsBtn    = $("settingsBtn");
  var settingsDrawer = $("settingsDrawer");
  var settingsScrim  = $("settingsScrim");
  var credList       = $("credList");
  var settingsSave   = $("settingsSave");

  var builder       = $("builder");
  var builderScrim  = $("builderScrim");
  var builderToggle = $("builderToggle");

  /* ---------------- state ---------------- */

  var THEME_KEY = "wayfind.theme";
  var BASE_TITLE = document.title;

  var threadId = null;       // LangGraph conversation thread for the current trip
  var busy = false;
  var config = null;         // last /api/config payload
  var savingConfig = false;
  var lastMessage = "";      // for "Try again"
  var controller = null;     // AbortController for the request in flight
  var planCount = 0;

  /* On phones, focusing a field opens the keyboard and covers the page, so
     only auto-focus where there is a mouse and a physical keyboard. */
  var finePointer = !!(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  var reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function focusInput() {
    if (finePointer && !input.disabled) input.focus();
  }

  /* ---------------- utils ---------------- */

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function icon(paths, cls) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    if (cls) svg.setAttribute("class", cls);
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", paths);
    svg.appendChild(p);
    return svg;
  }

  var toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    requestAnimationFrame(function () { toastEl.classList.add("show"); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove("show");
      setTimeout(function () { toastEl.hidden = true; }, 250);
    }, 2800);
  }

  function scrollToEnd(smooth) {
    requestAnimationFrame(function () {
      conversation.scrollTo({ top: conversation.scrollHeight, behavior: smooth ? "smooth" : "auto" });
    });
  }

  function formatElapsed(s) {
    return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + (s % 60) + "s";
  }

  /* ---------------- theme ---------------- */

  function applyTheme(theme) {
    root.setAttribute("data-theme", theme);
    var meta = $("themeColor");
    if (meta) meta.setAttribute("content", theme === "dark" ? "#0e1315" : "#eef6f5");
  }

  function initTheme() {
    var stored = null;
    try { stored = localStorage.getItem(THEME_KEY); } catch (e) {}
    var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    applyTheme(stored || (prefersDark ? "dark" : "light"));
  }

  $("themeToggle").addEventListener("click", function () {
    var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch (e) {}
  });

  /* ---------------- viewport ---------------- */

  /* Android Chrome resizes the layout for the on-screen keyboard (see the
     interactive-widget viewport hint). iOS Safari does not: it shrinks only
     the visual viewport. In that case pin the app shell to the visible area
     so the composer stays above the keyboard. */
  function syncViewport() {
    var vv = window.visualViewport;
    if (!vv) return;
    var keyboardOpen = window.innerHeight - vv.height > 120;
    root.classList.toggle("has-vv", keyboardOpen);
    if (keyboardOpen) {
      root.style.setProperty("--app-h", vv.height + "px");
      window.scrollTo(0, 0);
    }
  }

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewport);
    window.visualViewport.addEventListener("scroll", syncViewport);
  }

  /* ---------------- composer placeholder ---------------- */

  var narrowMq = window.matchMedia ? window.matchMedia("(max-width: 560px)") : null;

  var PLACEHOLDER = {
    start:  { wide: "Describe your trip — destination, dates, budget or anything else...", narrow: "Where to, when, what budget?" },
    refine: { wide: "Refine this plan — change the budget, dates, hotel area...",         narrow: "Refine this plan..." }
  };

  function updatePlaceholder() {
    var set = threadId ? PLACEHOLDER.refine : PLACEHOLDER.start;
    input.placeholder = narrowMq && narrowMq.matches ? set.narrow : set.wide;
  }

  if (narrowMq) {
    if (narrowMq.addEventListener) narrowMq.addEventListener("change", updatePlaceholder);
    else if (narrowMq.addListener) narrowMq.addListener(updatePlaceholder);
  }

  /* ============================================================
     credentials / settings
     ============================================================ */

  function isReady() {
    return !!(config && config.ready);
  }

  function isDrawerOpen() {
    return settingsDrawer.classList.contains("is-open");
  }

  /* True when the user has typed into a credentials list. The background
     refresh must not re-render over it and wipe their input. */
  function hasTyped(container) {
    var typed = false;
    container.querySelectorAll(".cred-input").forEach(function (box) {
      if (box.value) typed = true;
    });
    return typed;
  }

  function updateSendState() {
    sendBtn.disabled = !isReady() || busy || !input.value.trim();
  }

  /* The hero, the setup gate and the composer lock are all driven by one
     question: does the server have live credentials yet? */
  function updateEmptyState() {
    var hasMessages = messages.children.length > 0;
    var ready = isReady();

    setupGate.hidden = ready || hasMessages;
    hero.classList.toggle("is-hidden", !ready || hasMessages);

    composerWrap.classList.toggle("is-locked", !ready);
    // the box stays usable while a plan is generating, so a follow-up can be drafted
    input.disabled = !ready;
    updateSendState();
  }

  function setStatus(state, text, title) {
    statusBtn.setAttribute("data-state", state);
    statusText.textContent = text;
    statusBtn.title = title;
    statusBtn.setAttribute("aria-label", text + ". Open settings");
  }

  function applyConfig(data) {
    config = data;

    var missing = (data && data.missing) || [];

    if (data && data.ready) {
      setStatus("ok", "API connected", "All keys configured. Open settings");
    } else {
      setStatus("setup", "No live API", "No API keys configured. Open settings");

      var labels = missing.map(function (name) {
        return (data.credentials[name] && data.credentials[name].label) || name;
      });

      gateSub.textContent = labels.length
        ? "The server has no " + joinAnd(labels) + " configured, so the agents cannot run. Add " +
          (labels.length === 1 ? "it" : "them") + " below to start planning."
        : "The server has no API keys configured, so the agents cannot run.";

      if (!hasTyped(gateCreds)) renderCreds(gateCreds);
    }

    if (isDrawerOpen() && !hasTyped(credList)) renderCreds(credList);

    updateEmptyState();
  }

  function joinAnd(list) {
    if (list.length <= 1) return list[0] || "";
    return list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
  }

  function markUnreachable() {
    config = null;
    setStatus("down", "API unreachable", "Could not reach the server");
    updateEmptyState();
  }

  function refreshConfig() {
    return fetch("/api/config", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)); })
      .then(applyConfig)
      .catch(markUnreachable);
  }

  /* Renders one row per credential into the given container, showing where
     the value comes from and letting the user override it for this session.
     Used by both the setup gate and the settings drawer, so lookups are
     scoped to the container rather than done by global id. */
  function renderCreds(container) {
    container.innerHTML = "";

    if (!config || !config.credentials) {
      container.appendChild(el("p", "cred-loading", "Loading…"));
      return;
    }

    Object.keys(config.credentials).forEach(function (name) {
      var info = config.credentials[name];
      var inputId = container.id + "-" + name;

      var row = el("div", "cred");

      var head = el("div", "cred-head");
      var label = el("label", "cred-label", info.label);
      label.htmlFor = inputId;
      head.appendChild(label);

      var badgeText = info.source === "env" ? "From server .env"
                    : info.source === "session" ? "Set for this session"
                    : "Not configured";

      head.appendChild(el("span", "badge badge-" + (info.source || "missing"), badgeText));
      row.appendChild(head);

      row.appendChild(el("p", "cred-hint", info.hint));

      var field = el("div", "cred-field");
      var box = el("input", "cred-input");
      box.id = inputId;
      box.type = "password";
      box.placeholder = info.configured ? "•••••••• (leave blank to keep)" : info.placeholder;
      box.autocomplete = "off";
      box.spellcheck = false;
      box.setAttribute("data-cred", name);
      field.appendChild(box);

      var reveal = el("button", "icon-btn sm");
      reveal.type = "button";
      reveal.title = "Show / hide";
      reveal.setAttribute("aria-label", "Show or hide value");
      reveal.appendChild(icon("M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7ZM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z"));
      reveal.addEventListener("click", function () {
        box.type = box.type === "password" ? "text" : "password";
      });
      field.appendChild(reveal);

      row.appendChild(field);

      var err = el("p", "cred-error");
      err.setAttribute("data-error-for", name);
      err.setAttribute("role", "alert");
      err.hidden = true;
      row.appendChild(err);

      container.appendChild(row);
    });
  }

  var FIELD_BY_NAME = {
    GROQ_API_KEY: "groq_api_key",
    DATABASE_URL: "database_url"
  };

  var NAME_BY_FIELD = {
    groq_api_key: "GROQ_API_KEY",
    database_url: "DATABASE_URL"
  };

  /* The drawer is toggled by the gear: click to open, click again to close.
     Esc, the close button and the scrim also close it. While it is open the
     page behind is inert, so focus stays inside and nothing scrolls under it. */
  function openSettings() {
    if (isDrawerOpen()) return;

    setBuilder(false);
    settingsDrawer.classList.add("is-open");
    settingsScrim.classList.add("is-open");
    settingsBtn.setAttribute("aria-expanded", "true");
    layout.setAttribute("inert", "");

    renderCreds(credList);
    refreshConfig();

    var first = credList.querySelector(".cred-input");
    if (first && finePointer) first.focus();
    else settingsDrawer.focus();
  }

  function closeSettings() {
    if (!isDrawerOpen()) return;

    settingsDrawer.classList.remove("is-open");
    settingsScrim.classList.remove("is-open");
    settingsBtn.setAttribute("aria-expanded", "false");
    layout.removeAttribute("inert");

    settingsBtn.focus();
  }

  function toggleSettings() {
    if (isDrawerOpen()) closeSettings();
    else openSettings();
  }

  function setSavingConfig(state, button) {
    savingConfig = state;
    [settingsSave, gateSave].forEach(function (b) { b.disabled = state; });
    if (button) button.classList.toggle("is-busy", state);
  }

  function saveCredentials(container, button) {
    if (savingConfig) return;

    var payload = {};
    var anything = false;

    container.querySelectorAll(".cred-input").forEach(function (box) {
      var value = box.value.trim();
      if (!value) return;
      anything = true;
      payload[FIELD_BY_NAME[box.getAttribute("data-cred")]] = value;
    });

    container.querySelectorAll(".cred-error").forEach(function (n) { n.hidden = true; });

    if (!anything) {
      toast("Enter a key first.");
      var empty = container.querySelector(".cred-input");
      if (empty && finePointer) empty.focus();
      return;
    }

    setSavingConfig(true, button);

    fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    })
      .then(function (response) {
        return response.json().then(function (data) { return { ok: response.ok, data: data }; });
      })
      .then(function (out) {
        if (!out.ok || out.data.success === false) {
          var errors = out.data.errors || {};
          var shown = 0;

          Object.keys(errors).forEach(function (field) {
            var node = container.querySelector('[data-error-for="' + NAME_BY_FIELD[field] + '"]');
            if (node) {
              node.textContent = errors[field];
              node.hidden = false;
              shown++;
            }
          });

          toast(shown ? "Check the highlighted field." : (out.data.error || "Could not save."));
          return;
        }

        // saved: clear what was typed so the lists re-render with fresh status
        container.querySelectorAll(".cred-input").forEach(function (box) { box.value = ""; });

        applyConfig(out.data);
        toast(out.data.ready ? "Connected." : "Saved. One key still missing.");
      })
      .catch(function () {
        toast("Could not reach the server.");
      })
      .then(function () {
        setSavingConfig(false, button);
      });
  }

  function resetSettings() {
    if (savingConfig) return;
    setSavingConfig(true, settingsSave);

    fetch("/api/config", { method: "DELETE" })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        applyConfig(data);
        renderCreds(credList);
        toast("Session keys cleared.");
      })
      .catch(function () { toast("Could not reach the server."); })
      .then(function () { setSavingConfig(false, settingsSave); });
  }

  settingsBtn.addEventListener("click", toggleSettings);
  statusBtn.addEventListener("click", openSettings);
  $("settingsClose").addEventListener("click", closeSettings);
  settingsScrim.addEventListener("click", closeSettings);
  settingsSave.addEventListener("click", function () { saveCredentials(credList, settingsSave); });
  gateSave.addEventListener("click", function () { saveCredentials(gateCreds, gateSave); });
  $("settingsReset").addEventListener("click", resetSettings);

  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (isDrawerOpen()) closeSettings();
    else if (!builder.hidden) setBuilder(false, true);
  });

  /* ============================================================
     message rendering
     ============================================================ */

  function renderUser(text) {
    var wrap = el("div", "msg msg-user");
    wrap.appendChild(el("div", "bubble-user", text));
    messages.appendChild(wrap);
    return wrap;
  }

  /* Agent fields are not always strings: MCP tools return content blocks
     (arrays of {type,text}) and raw tool payloads (objects). Coerce anything
     into renderable text rather than assuming .trim() exists. */
  function toText(value) {
    if (value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);

    if (Array.isArray(value)) {
      return value.map(toText).filter(Boolean).join("\n\n");
    }

    if (typeof value === "object") {
      // LangChain / MCP content block shapes
      if (typeof value.text === "string") return value.text;
      if (typeof value.content === "string") return value.content;
      if (Array.isArray(value.content)) return toText(value.content);

      try {
        return "```json\n" + JSON.stringify(value, null, 2) + "\n```";
      } catch (e) {
        return String(value);
      }
    }

    return String(value);
  }

  /* On narrow screens tables are shown as stacked rows. Each cell needs its
     column name to label itself, so copy the header text onto the cells. */
  function labelTableCells(box) {
    box.querySelectorAll("table").forEach(function (table) {
      var heads = Array.prototype.map.call(table.querySelectorAll("thead th"), function (th) {
        return th.textContent.trim();
      });
      table.querySelectorAll("tbody tr").forEach(function (tr) {
        Array.prototype.forEach.call(tr.children, function (td, i) {
          if (heads[i]) td.setAttribute("data-label", heads[i]);
        });
      });
    });
  }

  function mdBlock(source, emptyText) {
    var box = el("div", "md");
    var text = toText(source).trim();

    if (!text) {
      var empty = el("div", "md-empty");
      empty.appendChild(icon("M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"));
      empty.appendChild(el("span", null, emptyText || "No data returned for this section."));
      box.appendChild(empty);
      return box;
    }

    box.innerHTML = window.MD.render(text);
    labelTableCells(box);
    return box;
  }

  function toolButton(label, pathD, handler) {
    var b = el("button", "icon-btn sm");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.appendChild(icon(pathD));
    b.addEventListener("click", handler);
    return b;
  }

  function plainTextOf(result) {
    return ["# " + (result.__query || "Trip plan"), "", toText(result.answer)].join("\n");
  }

  /* The plan usually opens with its own title line, either "# Title" or
     "**Title**". Lift it into the card header instead of repeating it. */
  function splitTitle(text) {
    var lines = text.split("\n");
    var i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    if (i >= lines.length) return { title: "", body: text };

    var m = lines[i].trim().match(/^(?:#{1,3}\s+(.+?)|\*\*(.+?)\*\*)$/);
    if (m) {
      var title = (m[1] || m[2]).replace(/\*+/g, "").trim();
      if (title && title.length <= 120) {
        return { title: title, body: lines.slice(i + 1).join("\n") };
      }
    }
    return { title: "", body: text };
  }

  /* Jump links come from the plan's own "##" headings, nothing else. */
  function buildPlanNav(md, prefix) {
    var heads = md.querySelectorAll("h2");
    if (heads.length < 3) return null;

    var nav = el("nav", "plan-nav");
    nav.setAttribute("aria-label", "Plan sections");

    heads.forEach(function (h, i) {
      h.id = prefix + "-" + i;
      var label = h.textContent.replace(/^\s*\d+[.)]\s*/, "").trim();
      var btn = el("button", "plan-nav-btn", label);
      btn.type = "button";
      btn.addEventListener("click", function () {
        h.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      });
      nav.appendChild(btn);
    });

    return nav;
  }

  /* hotel_results is the raw hotel web search. Pull out real page titles and
     links only; never anything the model wrote. */
  function hotelSources(result) {
    var raw = result.hotel_results;
    var blocks = Array.isArray(raw) ? raw : (raw ? [raw] : []);
    var out = [];
    var seen = {};

    blocks.forEach(function (block) {
      var text = typeof block === "string" ? block : (block && block.text);
      if (typeof text !== "string") return;

      try {
        var data = JSON.parse(text);
        (data.results || []).forEach(function (r) {
          if (!r || !r.title || !/^https?:\/\//i.test(r.url || "") || seen[r.url]) return;
          seen[r.url] = true;
          out.push({ title: String(r.title), url: r.url });
        });
      } catch (e) { /* not JSON: nothing to show */ }
    });

    return out.slice(0, 8);
  }

  function renderSources(list) {
    if (!list.length) return null;

    var details = el("details", "sources");
    details.appendChild(el("summary", null, "Pages the hotel search drew on (" + list.length + ")"));

    var ul = el("ul");
    list.forEach(function (s) {
      var li = el("li");
      var a = el("a", null, s.title);
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      li.appendChild(a);

      var host = "";
      try { host = new URL(s.url).hostname.replace(/^www\./, ""); } catch (e) {}
      if (host) li.appendChild(el("span", null, host));

      ul.appendChild(li);
    });
    details.appendChild(ul);
    return details;
  }

  var REFINEMENTS = [
    { label: "Make it cheaper",       prompt: "Make this trip cheaper." },
    { label: "Slower pace",           prompt: "Make the pace more relaxed with fewer activities per day." },
    { label: "Different hotel area",  prompt: "Suggest a different area to stay and update the plan." },
    { label: "Add a day trip",        prompt: "Add a day trip to the itinerary." }
  ];

  function removeRefine() {
    messages.querySelectorAll(".refine").forEach(function (n) { n.parentNode.remove(); });
  }

  function renderRefine() {
    var row = el("div", "refine");
    row.appendChild(el("span", "refine-label", "Refine:"));

    REFINEMENTS.forEach(function (r) {
      var btn = el("button", "quick");
      btn.type = "button";
      btn.appendChild(el("span", null, r.label));
      btn.addEventListener("click", function () { setPrompt(r.prompt); });
      row.appendChild(btn);
    });

    var wrap = el("div", "msg");
    wrap.appendChild(row);
    messages.appendChild(wrap);
  }

  function renderResult(result) {
    var card = el("article", "card");
    var text = toText(result.answer).trim();
    var parts = splitTitle(text);
    var prefix = "plan" + (++planCount);

    /* head: what this is, and the request it answers */
    var head = el("div", "card-head");

    var titleBox = el("div", "card-title");
    var title = el("strong", null, parts.title || "Your trip plan");
    title.title = parts.title || "";
    titleBox.appendChild(title);
    var sub = el("small", null, result.__query || "Wayfind");
    sub.title = result.__query || "";
    titleBox.appendChild(sub);
    head.appendChild(titleBox);

    var tools = el("div", "card-tools");

    tools.appendChild(toolButton("Copy plan", "M8 4h10a2 2 0 0 1 2 2v10M16 8H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2Z", function () {
      var copy = plainTextOf(result);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(copy).then(
          function () { toast("Plan copied to clipboard"); },
          function () { toast("Could not copy"); }
        );
      } else {
        toast("Clipboard not available");
      }
    }));

    tools.appendChild(toolButton("Download as Markdown", "M12 3v12m0 0 4-4m-4 4-4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2", function () {
      var blob = new Blob([plainTextOf(result)], { type: "text/markdown;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "wayfind-plan.md";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }));

    tools.appendChild(toolButton("Print", "M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M6 14h12v7H6z", function () {
      window.print();
    }));

    head.appendChild(tools);
    card.appendChild(head);

    var md = mdBlock(parts.body, "The agent returned an empty response.");

    var nav = buildPlanNav(md, prefix);
    if (nav) card.appendChild(nav);

    var body = el("div", "card-body");
    body.appendChild(md);

    var sources = renderSources(hotelSources(result));
    if (sources) body.appendChild(sources);

    body.appendChild(el("p", "plan-note",
      "Prices, schedules and availability are estimates from AI agents and web results. Check with the airline or hotel before you book."));
    card.appendChild(body);

    var wrap = el("div", "msg");
    wrap.appendChild(card);
    messages.appendChild(wrap);

    renderRefine();
    return wrap;
  }

  var ERROR_COPY = {
    server:  { title: "The planner could not finish",
               detail: "The request reached the server but the planning run failed. Try again in a moment." },
    network: { title: "Could not reach the server",
               detail: "The request never completed. Check your connection and that the server is running." },
    render:  { title: "The plan came back, but could not be displayed",
               detail: "The response was in an unexpected shape. This is a display problem, not a planning failure." },
    setup:   { title: "Missing credentials",
               detail: "Add the required keys in Settings, or set them in the server's .env file." }
  };

  function renderError(message, kind) {
    kind = ERROR_COPY[kind] ? kind : "server";
    var copy = ERROR_COPY[kind];

    var card = el("article", "card error-card");
    card.setAttribute("role", "alert");
    var body = el("div", "error-body");
    body.appendChild(icon("M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z", "error-ico"));

    var textBox = el("div", "error-copy");
    textBox.appendChild(el("strong", null, copy.title));
    textBox.appendChild(el("p", null, copy.detail));

    var detail = String(message || "");
    if (detail.length > 400) detail = detail.slice(0, 400) + "…";
    if (detail) textBox.appendChild(el("code", null, detail));

    var wrap = el("div", "msg");

    var actions = el("div", "error-actions");

    if (kind === "setup") {
      var open = el("button", "btn btn-soft btn-sm", "Open settings");
      open.type = "button";
      open.addEventListener("click", openSettings);
      actions.appendChild(open);
    }

    if ((kind === "server" || kind === "network" || kind === "setup") && lastMessage) {
      var retry = el("button", "btn btn-primary btn-sm", "Try again");
      retry.type = "button";
      retry.addEventListener("click", function () {
        wrap.remove();
        send(lastMessage, { retry: true });
      });
      actions.appendChild(retry);
    }

    if (actions.children.length) textBox.appendChild(actions);

    body.appendChild(textBox);
    card.appendChild(body);
    wrap.appendChild(card);
    messages.appendChild(wrap);
    return wrap;
  }

  /* ---------------- loading state ---------------- */

  /* The backend answers once, at the end, so there is no real progress to
     report. The animation is ambient: it shows the request is alive. The
     counter and the "taking longer" note are the only facts it states. */
  function renderPipeline(onStop) {
    var node = $("loaderTemplate").content.firstElementChild.cloneNode(true);
    var timer = node.querySelector("[data-timer]");
    var note  = node.querySelector("[data-note]");

    if (reducedMotion) {
      var motion = node.querySelector("animateMotion");
      var plane = node.querySelector(".route-plane");
      if (motion) motion.remove();
      if (plane) plane.setAttribute("transform", "translate(200 28)");
    }

    node.querySelector("[data-stop]").addEventListener("click", onStop);

    var wrap = el("div", "msg");
    wrap.appendChild(node);
    messages.appendChild(wrap);

    var started = Date.now();

    function tick() {
      var s = Math.floor((Date.now() - started) / 1000);
      timer.textContent = formatElapsed(s);
      document.title = "Planning… " + formatElapsed(s) + " · Wayfind";
      if (s >= 90) note.textContent = "This is taking longer than usual. You can keep waiting or stop.";
    }

    tick();
    var interval = setInterval(tick, 1000);

    return {
      node: wrap,
      finish: function () {
        clearInterval(interval);
        document.title = BASE_TITLE;
      }
    };
  }

  /* ---------------- sending ---------------- */

  function setBusy(state) {
    busy = state;
    sendBtn.classList.toggle("is-busy", state);
    conversation.setAttribute("aria-busy", state ? "true" : "false");
    updateSendState();
  }

  function stopWaiting() {
    if (controller) controller.abort();
  }

  function send(text, opts) {
    opts = opts || {};

    var message = String(text == null ? input.value : text).trim();
    if (!message) return;

    if (busy) {
      toast("Still planning your last trip.");
      return;
    }

    if (!isReady()) {
      toast("No live API. Add your keys first.");
      updateEmptyState();
      return;
    }

    lastMessage = message;

    if (!opts.retry) {
      input.value = "";
      autosize();
      renderUser(message);
    }

    setBusy(true);
    removeRefine();
    updateEmptyState();

    var pipeline = renderPipeline(stopWaiting);
    scrollToEnd(true);

    controller = new AbortController();

    fetch("/api/travel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message, thread_id: threadId }),
      signal: controller.signal
    })
      .catch(function (e) {
        if (e.name !== "AbortError") e.__kind = "network";
        throw e;
      })
      .then(function (response) {
        return response.json()
          .catch(function () { throw new Error("Server returned a non-JSON response (HTTP " + response.status + ")"); })
          .then(function (data) {
            if (!response.ok || data.success === false) {
              var err = new Error(data.error || ("Request failed with HTTP " + response.status));
              // 428 Precondition Required = a credential is missing.
              if (response.status === 428) err.__kind = "setup";
              throw err;
            }
            return data;
          });
      })
      .then(function (data) {
        pipeline.finish();
        pipeline.node.remove();

        data.__query = message;
        threadId = data.thread_id || threadId;
        updatePlaceholder();

        // A rendering bug here must not be reported as an agent failure.
        var shown;
        try {
          shown = renderResult(data);
        } catch (e) {
          console.error("renderResult failed", e);
          shown = renderError(e.message || String(e), "render");
        }

        // read a plan from its start, not its end
        shown.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      })
      .catch(function (err) {
        pipeline.finish();
        if (pipeline.node.parentNode) pipeline.node.remove();

        if (err.name === "AbortError") {
          toast("Stopped waiting. The server may still finish this plan.");
          return;
        }

        renderError(err.message || String(err), err.__kind || "server");
        scrollToEnd(true);
        refreshConfig();
      })
      .then(function () {
        controller = null;
        setBusy(false);
        focusInput();
      });
  }

  /* ---------------- trips ---------------- */

  function startNewTrip() {
    if (busy) { toast("Wait for the current plan to finish, or stop it first."); return; }
    threadId = null;
    lastMessage = "";
    messages.innerHTML = "";
    updatePlaceholder();
    updateEmptyState();
    if (isReady()) focusInput();
  }

  $("newTripBtn").addEventListener("click", startNewTrip);

  /* ---------------- composer ---------------- */

  function autosize() {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 160) + "px";
  }

  /* Suggestions and refinements fill the box so the request can be reviewed
     and sent on purpose. */
  function setPrompt(text) {
    input.value = text;
    autosize();
    updateSendState();
    focusInput();
  }

  input.addEventListener("input", function () {
    autosize();
    updateSendState();
  });

  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });

  composer.addEventListener("submit", function (e) {
    e.preventDefault();
    send();
  });

  document.querySelectorAll(".suggestion").forEach(function (btn) {
    btn.addEventListener("click", function () {
      setPrompt(btn.getAttribute("data-prompt"));
    });
  });

  /* ---------------- trip builder ---------------- */

  function todayString() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function setBuilder(show, returnFocus) {
    if (show === builder.hidden === false) return;   // already in that state

    builder.hidden = !show;
    builderScrim.hidden = !show;
    builderToggle.classList.toggle("is-on", show);
    builderToggle.setAttribute("aria-expanded", show ? "true" : "false");

    if (show) {
      $("fDate").min = todayString();
      if (finePointer) $("fFrom").focus();
      else builder.focus();
    } else if (returnFocus) {
      builderToggle.focus();
    }
  }

  builderToggle.addEventListener("click", function () { setBuilder(builder.hidden, true); });
  $("builderClose").addEventListener("click", function () { setBuilder(false, true); });
  builderScrim.addEventListener("click", function () { setBuilder(false, true); });

  function setChip(chip, on) {
    chip.classList.toggle("on", on);
    chip.setAttribute("aria-pressed", on ? "true" : "false");
  }

  document.querySelectorAll("#interestChips .chip").forEach(function (chip) {
    chip.addEventListener("click", function () { setChip(chip, !chip.classList.contains("on")); });
  });

  ["fFrom", "fTo", "fDate", "fDays", "fPeople", "fBudget"].forEach(function (id) {
    $(id).addEventListener("input", function () { this.removeAttribute("aria-invalid"); });
  });

  $("builderClear").addEventListener("click", function () {
    ["fFrom", "fTo", "fDate", "fDays", "fPeople", "fBudget"].forEach(function (id) {
      $(id).value = "";
      $(id).removeAttribute("aria-invalid");
    });
    document.querySelectorAll("#interestChips .chip").forEach(function (c) { setChip(c, false); });
  });

  function invalid(field, message) {
    field.setAttribute("aria-invalid", "true");
    field.focus();
    toast(message);
    return false;
  }

  function inRange(field, min, max) {
    var n = Number(field.value);
    return Number.isInteger(n) && n >= min && n <= max;
  }

  /* Only the destination is required. Optional fields are checked only when
     filled, against the same limits the inputs declare. */
  function validateBuilder() {
    var to = $("fTo"), date = $("fDate"), days = $("fDays"), people = $("fPeople");

    if (!to.value.trim())                          return invalid(to, "Add a destination first.");
    if (date.value && date.value < todayString())  return invalid(date, "Pick a departure date from today onward.");
    if (days.value && !inRange(days, 1, 60))       return invalid(days, "Days must be a whole number from 1 to 60.");
    if (people.value && !inRange(people, 1, 20))   return invalid(people, "Travellers must be a whole number from 1 to 20.");
    return true;
  }

  $("builderApply").addEventListener("click", function () {
    if (!validateBuilder()) return;

    var from    = $("fFrom").value.trim();
    var to      = $("fTo").value.trim();
    var date    = $("fDate").value;
    var days    = $("fDays").value.trim();
    var people  = $("fPeople").value.trim();
    var budget  = $("fBudget").value.trim();

    var interests = [];
    document.querySelectorAll("#interestChips .chip.on").forEach(function (c) {
      interests.push(c.getAttribute("data-value"));
    });

    var parts = ["Plan a"];
    if (days) parts.push(days + " day");
    parts.push("trip to " + to);
    if (from) parts.push("from " + from);

    if (date) {
      var d = new Date(date + "T00:00:00");
      if (!isNaN(d)) {
        parts.push("departing " + d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }));
      }
    }

    if (people) parts.push("for " + people + (people === "1" ? " traveller" : " travellers"));
    if (budget) parts.push("with a budget of " + budget);
    if (interests.length) parts.push("focused on " + interests.join(", "));

    var sentence = parts.join(" ") + ". Find flights, hotels, the weather outlook and a day-by-day itinerary.";

    setBuilder(false);
    setPrompt(sentence);
  });

  /* ---------------- boot ---------------- */

  initTheme();
  updatePlaceholder();
  updateEmptyState();
  refreshConfig().then(function () {
    if (isReady()) focusInput();
  });
  setInterval(refreshConfig, 60000);
  autosize();
})();