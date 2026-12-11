/* Site behaviour: theme, mobile menu, table of contents, search, and the live demo.
   Everything is local. The file loads nothing from other hosts. */
(function () {
  "use strict";
  var root = document.documentElement;
  var base = root.getAttribute("data-root") || "";

  // ---- theme ----
  var themeBtn = document.querySelector(".theme-btn");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("clippy-theme", next); } catch (e) { /* private mode */ }
    });
  }

  // ---- mobile menu ----
  var menuBtn = document.querySelector(".menu-btn");
  var scrim = document.querySelector(".scrim");
  function menu(open) {
    document.body.classList.toggle("menu-open", open);
    if (menuBtn) menuBtn.setAttribute("aria-expanded", String(open));
    if (scrim) scrim.hidden = !open;
  }
  if (menuBtn) {
    menuBtn.addEventListener("click", function () {
      if (!document.getElementById("sidebar")) { location.href = base + "index.html"; return; }
      menu(!document.body.classList.contains("menu-open"));
    });
  }
  if (scrim) scrim.addEventListener("click", function () { menu(false); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && document.body.classList.contains("menu-open")) {
      menu(false);
      if (menuBtn) menuBtn.focus();
    }
  });

  // ---- heading anchors and the table of contents ----
  var heads = document.querySelectorAll(".prose h2[id], .prose h3[id]");
  heads.forEach(function (h) {
    var a = document.createElement("a");
    a.className = "anchor";
    a.href = "#" + h.id;
    a.setAttribute("aria-label", "Link to this section");
    a.textContent = "#";
    h.appendChild(a);
  });
  var tocLinks = document.querySelectorAll(".toc a");
  if (tocLinks.length && "IntersectionObserver" in window) {
    var byId = {};
    tocLinks.forEach(function (l) { byId[l.getAttribute("href").slice(1)] = l; });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting && byId[e.target.id]) {
          tocLinks.forEach(function (l) { l.classList.remove("on"); });
          byId[e.target.id].classList.add("on");
        }
      });
    }, { rootMargin: "-70px 0px -70% 0px" });
    heads.forEach(function (h) { io.observe(h); });
  }

  // ---- search ----
  var input = document.getElementById("q");
  var list = document.getElementById("results");
  var index = null;
  var loading = null;
  var sel = -1;
  function load() {
    if (index) return Promise.resolve(index);
    if (!loading) {
      loading = fetch(base + "search-index.json").then(function (r) { return r.json(); })
        .then(function (j) { index = j; return j; })
        .catch(function () { index = []; return index; });
    }
    return loading;
  }
  function esc(s) { return s.replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function mark(text, words) {
    var out = esc(text);
    words.forEach(function (w) {
      out = out.replace(new RegExp("(" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig"), "<mark>$1</mark>");
    });
    return out;
  }
  function score(e, words) {
    var s = 0, t = e.title.toLowerCase(), h = (e.heads || []).join(" ").toLowerCase(), x = e.text.toLowerCase();
    for (var i = 0; i < words.length; i++) {
      var w = words[i], hit = 0;
      if (t.indexOf(w) >= 0) hit += 10;
      if (h.indexOf(w) >= 0) hit += 5;
      if (x.indexOf(w) >= 0) hit += 1;
      if (!hit) return 0; // every word must match somewhere
      s += hit;
    }
    return s;
  }
  function snippet(e, words) {
    var x = e.text, lx = x.toLowerCase(), at = -1;
    for (var i = 0; i < words.length && at < 0; i++) at = lx.indexOf(words[i]);
    if (at < 0) return x.slice(0, 110);
    var from = Math.max(0, at - 40);
    return (from ? "…" : "") + x.slice(from, from + 130) + "…";
  }
  function render(q) {
    var words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) { list.hidden = true; return; }
    var hits = index.map(function (e) { return { e: e, s: score(e, words) }; })
      .filter(function (h) { return h.s > 0; })
      .sort(function (a, b) { return b.s - a.s; }).slice(0, 8);
    list.innerHTML = "";
    if (!hits.length) {
      list.innerHTML = '<li class="none">No page matches.</li>';
    }
    hits.forEach(function (h, i) {
      var li = document.createElement("li");
      li.innerHTML = '<a href="' + base + esc(h.e.url) + '"><strong>' + mark(h.e.title, words) + "</strong><small>" +
        mark(snippet(h.e, words), words) + "</small></a>";
      if (i === 0) li.setAttribute("aria-selected", "true");
      list.appendChild(li);
    });
    sel = hits.length ? 0 : -1;
    list.hidden = false;
  }
  function move(d) {
    var items = list.querySelectorAll("li:not(.none)");
    if (!items.length) return;
    items.forEach(function (li) { li.removeAttribute("aria-selected"); });
    sel = (sel + d + items.length) % items.length;
    items[sel].setAttribute("aria-selected", "true");
    items[sel].scrollIntoView({ block: "nearest" });
  }
  if (input && list) {
    input.addEventListener("focus", load);
    input.addEventListener("input", function () { load().then(function () { render(input.value); }); });
    input.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { move(1); e.preventDefault(); }
      else if (e.key === "ArrowUp") { move(-1); e.preventDefault(); }
      else if (e.key === "Enter") {
        var a = list.querySelector('li[aria-selected="true"] a');
        if (a) location.href = a.href;
      } else if (e.key === "Escape") { list.hidden = true; input.blur(); }
    });
    document.addEventListener("click", function (e) {
      if (!list.contains(e.target) && e.target !== input) list.hidden = true;
    });
    document.addEventListener("keydown", function (e) {
      var tag = (e.target.tagName || "").toLowerCase();
      if (e.key === "/" && tag !== "input" && tag !== "textarea" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        input.focus();
      }
    });
  }

  // ---- copy buttons on code blocks ----
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
    return new Promise(function (res, rej) {
      var t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); t.style.cssText = "position:fixed;left:-999px;top:0";
      document.body.appendChild(t); t.select();
      try { document.execCommand("copy") ? res() : rej(new Error("copy failed")); } catch (e) { rej(e); }
      document.body.removeChild(t);
    });
  }
  function copyButton(getText) {
    var b = document.createElement("button");
    b.type = "button"; b.className = "copy"; b.textContent = "Copy";
    b.addEventListener("click", function () {
      copyText(getText()).then(function () { b.textContent = "Copied"; }, function () { b.textContent = "Press Ctrl+C"; })
        .then(function () { setTimeout(function () { b.textContent = "Copy"; }, 1600); });
    });
    return b;
  }
  document.querySelectorAll(".prose pre").forEach(function (pre) {
    var wrap = document.createElement("div");
    wrap.className = "codebox";
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    var b = copyButton(function () { return pre.innerText.replace(/\n$/, ""); });
    b.setAttribute("aria-label", "Copy this code");
    wrap.appendChild(b);
  });

  // ---- what Clippy does when a user clicks it ----
  // A click opens a text prompt. These pages answer with a pointer to a doc page.
  var topics = [
    { re: /\b(install|build|compile|setup|set up|first|begin|beginning|get started|getting started)\b/, page: "getting-started.html", title: "Getting started",
      say: "Build it with go build, then run clippy show." },
    { re: /\b(setting|settings|option|options|menu|policy|control|opacity|theme|corner|quiet)\b/, page: "settings.html", title: "Settings",
      say: "The right-click menu opens the settings. A page can limit them." },
    { re: /\b(tree|trees|decision|branch|branching)\b/, page: "decision-trees.html", title: "Decision trees",
      say: "A tree is a JSON file. Each answer picks the next node." },
    { re: /\b(browser|web|webpage|javascript|js|wasm|webassembly|embed|script|scripting|promise|async)\b/, page: "browser.html", title: "Browser",
      say: "Load clippy.js, then call Clippy.create. Every call gives a promise." },
    { re: /\b(protocol|socket|json|daemon|api|pipe|send|nc|socat)\b/, page: "protocol.html", title: "Protocol",
      say: "Any process can write JSON lines to the socket." },
    { re: /\b(character|characters|pip|art|skin|animation|animations|microsoft|idle)\b/, page: "characters.html", title: "Characters",
      say: "Pip is the built-in character. You can install more art." },
    { re: /\b(package|packages|arch|alpine|apk|pacman|tablet|install it)\b/, page: "packaging.html", title: "Packaging",
      say: "There are Arch and Alpine packages." },
    { re: /\b(desktop|command|commands|cli|terminal|exit|window)\b/, page: "desktop.html", title: "Desktop",
      say: "One binary is the daemon and the client." },
    { re: /\b(architecture|core|design|how does|how it works)\b/, page: "architecture.html", title: "Architecture",
      say: "One portable core. Each host only shows pixels and sends input." }
  ];
  function answerFor(text) {
    var q = String(text || "").toLowerCase();
    if (/^\s*(hi|hello|hey|hola)\b/.test(q)) return { say: "Hello! Ask me about install, settings, trees, the browser, or characters." };
    if (/\b(thanks|thank you|cheers)\b/.test(q)) return { say: "You are welcome." };
    for (var i = 0; i < topics.length; i++) if (topics[i].re.test(q)) return topics[i];
    return { say: "I do not know that one yet. Try the search box. Press the slash key to open it." };
  }
  // The onPrompt option of Clippy.create. A topic gets a short answer and an offer to open the page.
  function onPrompt(text, c) {
    var a = answerFor(text);
    if (!a.page) return a.say;
    return c.choose(a.say + " Read the page " + a.title + "?", ["Open it", "Not now"], { title: a.title }).then(function (pick) {
      if (pick !== "Open it") return;
      var url = base + a.page;
      if (document.body.classList.contains("page-playground")) window.open(url, "_blank", "noopener");
      else location.href = url;
    });
  }
  window.ClippySite = { base: base, onPrompt: onPrompt, answerFor: answerFor, copyButton: copyButton };

  // ---- live demo on the start page ----
  var buttons = document.querySelectorAll("[data-demo]");
  if (!buttons.length) return;
  var logEl = document.getElementById("demo-log");
  var clippy = null;
  var starting = null;
  var lines = [];
  function log() {
    var text = Array.prototype.slice.call(arguments).map(function (a) {
      return typeof a === "string" ? a : JSON.stringify(a);
    }).join(" ");
    if (!logEl) return;
    lines.push(text);
    logEl.textContent = lines.slice(-40).join("\n");
    logEl.scrollTop = logEl.scrollHeight;
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error("Could not load " + src + ". Build the web bundle first.")); };
      document.head.appendChild(s);
    });
  }
  function wake() {
    if (clippy) return clippy.show().then(function () { return clippy; });
    if (!starting) {
      starting = loadScript(base + "assets/clippy.js")
        .then(function () { return window.Clippy.create({ show: true, onPrompt: onPrompt }); })
        .then(function (c) {
          clippy = c;
          c.on("answer", function (e) { if (e.id !== "click") log("answer:", e.kind, JSON.stringify(e.value)); });
          c.on("prompt", function (e) { log("prompt:", JSON.stringify(e.text)); });
          c.on("closed", function (e) { log("closed:", e.reason); });
          c.on("done", function (e) { log("tree done:", e.reason || "completed", JSON.stringify(e.vars || {})); });
          log("Clippy is awake.");
          return c;
        })
        .catch(function (err) { starting = null; log("Error: " + err.message); throw err; });
    }
    return starting;
  }
  var demos = {
    wake: function () { return wake(); },
    say: function (c) { return c.say("Hello! I am a Go core that runs in your browser.", { mood: "happy" }); },
    yesno: function (c) { return c.yesNo("Do you like small helpers?"); },
    choose: function (c) { return c.choose("Which branch should I deploy?", ["main", "next", "hotfix", "Cancel"], { title: "Deploy" }); },
    // clippy.input() is the short form. ask() with kind "text" works the same way.
    input: function (c) {
      return c.ask("What should I call this release?", { kind: "text", placeholder: "Release name", title: "Name" })
        .then(function (a) { return a && a.text; });
    },
    tree: function (c) {
      return fetch(base + "assets/sample-tree.json").then(function (r) { return r.json(); })
        .then(function (t) { return c.runTree(t); });
    },
    hide: function (c) { return c.hide(); }
  };
  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      var name = b.getAttribute("data-demo");
      var run = demos[name];
      if (!run) return;
      (name === "hide" && !clippy ? Promise.resolve(null) : wake())
        .then(function (c) { return c ? run(c) : null; })
        .then(function (r) { if (r !== undefined && r !== null && name !== "wake") log(name + " ->", r); })
        .catch(function (err) { log("Error: " + err.message); });
    });
  });
})();
