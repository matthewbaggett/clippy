/* Playground: runs a script or a decision tree on the real WebAssembly core. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var out = $("out"), script = $("script"), tree = $("tree"), status = $("tree-status");
  var clippy = null, starting = null, lines = [];

  function log() {
    var text = Array.prototype.slice.call(arguments).map(function (a) {
      return typeof a === "string" ? a : JSON.stringify(a);
    }).join(" ");
    lines.push(text);
    out.textContent = lines.slice(-200).join("\n");
    out.scrollTop = out.scrollHeight;
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error("Could not load " + src + ". Build the web bundle first.")); };
      document.head.appendChild(s);
    });
  }
  function get() {
    if (clippy) return Promise.resolve(clippy);
    if (!starting) {
      starting = loadScript("assets/clippy.js")
        .then(function () { return window.Clippy.create(createOptions()); })
        .then(function (c) {
          clippy = c;
          c.on("*", function (e) {
            if (e.event === "ok" || e.event === "state") return;
            if (e.event === "prompt") { log("[prompt] " + JSON.stringify(e.text)); return; }
            if (e.event === "answer" && e.id === "click") return; // the prompt line says it
            var d = e.value !== undefined ? " " + JSON.stringify(e.value) : e.reason ? " " + e.reason : "";
            log("[event] " + e.event + d);
          });
          log("Core ready. Protocol " + window.clippyCore.protocol + ".");
          return c;
        })
        .catch(function (err) { starting = null; log("Error: " + err.message); throw err; });
    }
    return starting;
  }


  // ---- policy: what the user may do ----
  var group = function (name) {
    return Array.prototype.slice.call(document.querySelectorAll('input[data-group="' + name + '"]'));
  };
  var clickBox = $("p-click"), clickText = $("p-click-text"), codeEl = $("policy-code");
  // An option is true when every box is set, false when none is, and a list otherwise.
  function listOf(name) {
    var all = group(name), on = all.filter(function (b) { return b.checked; }).map(function (b) { return b.value; });
    return on.length === all.length ? true : on.length === 0 ? false : on;
  }
  function policyState() {
    var click = !clickBox.checked ? false : (clickText.value.trim() && clickText.value.trim() !== "What would you like to say?" ?
      { text: clickText.value.trim() } : true);
    return { settings: listOf("settings"), menu: listOf("menu"), click: click };
  }
  // The options for Clippy.create. A true value is the default, so the code leaves it out.
  function createOptions() {
    var st = policyState(), o = { show: true, onPrompt: window.ClippySite.onPrompt };
    if (st.settings !== true) o.settings = st.settings;
    if (st.menu !== true) o.menu = st.menu;
    if (st.click !== true) o.click = st.click;
    return o;
  }
  function showCode() {
    var st = policyState(), l = ["Clippy.create({", "  show: true,"];
    if (st.settings !== true) l.push("  settings: " + JSON.stringify(st.settings).replace(/,/g, ", ") + ",");
    if (st.menu !== true) l.push("  menu: " + JSON.stringify(st.menu).replace(/,/g, ", ") + ",");
    if (st.click !== true) l.push("  click: " + JSON.stringify(st.click).replace(/"(\w+)":/g, "$1: ") + ",");
    if (st.click !== false) l.push("  onPrompt: (text, clippy) => \"You said: \" + text,");
    l.push("});");
    codeEl.textContent = l.join("\n");
  }
  function applyPolicy() {
    showCode();
    if (!clippy) return;
    var st = policyState();
    try {
      clippy.setPolicy({ settings: st.settings, menu: st.menu, click: st.click });
      $("policy-status").textContent = "Applied.";
      $("policy-status").className = "status ok";
    } catch (err) {
      $("policy-status").textContent = err.message;
      $("policy-status").className = "status bad";
    }
  }
  document.querySelectorAll(".policy input").forEach(function (el) { el.addEventListener("input", applyPolicy); });
  $("policy-reset").addEventListener("click", function () {
    document.querySelectorAll(".policy input[type=checkbox]").forEach(function (b) { b.checked = true; });
    clickText.value = "What would you like to say?";
    applyPolicy();
  });
  $("open-menu").addEventListener("click", function () {
    get().then(function (c) { return c.show().then(function () { return c.openMenu(); }); }).catch(function () {});
  });
  $("open-settings").addEventListener("click", function () {
    get().then(function (c) { return c.show().then(function () { return c.openSettings(); }); }).catch(function () {});
  });
  // site.js runs after this file. It gives the copy button once the page is parsed.
  document.addEventListener("DOMContentLoaded", function () {
    var slot = $("policy-copy-slot");
    if (slot && window.ClippySite) slot.appendChild(window.ClippySite.copyButton(function () { return codeEl.textContent; }));
  });
  showCode();

  function setExample(id) {
    script.value = $(id).textContent.replace(/^\n/, "");
  }
  $("example").addEventListener("change", function () { setExample(this.value); });
  setExample("ex-hello");

  // A tab in a code box inserts two spaces. Escape then Tab leaves the box.
  [script, tree].forEach(function (box) {
    var escaped = false;
    box.addEventListener("keydown", function (e) {
      if (e.key === "Escape") { escaped = true; return; }
      if (e.key === "Tab" && !escaped && !e.shiftKey) {
        e.preventDefault();
        var a = box.selectionStart, b = box.selectionEnd;
        box.value = box.value.slice(0, a) + "  " + box.value.slice(b);
        box.selectionStart = box.selectionEnd = a + 2;
      }
      escaped = false;
    });
  });

  var AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  $("run-script").addEventListener("click", function () {
    get().then(function (c) {
      var fn;
      try {
        fn = new AsyncFunction("clippy", "sleep", "log", script.value);
      } catch (err) { log("Syntax error: " + err.message); return; }
      log("--- script start");
      return fn(c, c.sleep, log).then(function (r) {
        log("--- script end" + (r !== undefined ? " (" + JSON.stringify(r) + ")" : ""));
      }, function (err) { log("Script error: " + err.message); });
    }).catch(function () {});
  });
  $("stop").addEventListener("click", function () {
    get().then(function (c) { return c.hide(); }).then(function () { log("Hidden. Balloons closed."); }).catch(function () {});
  });
  $("toggle").addEventListener("click", function () {
    get().then(function (c) { return c.toggle(); }).catch(function () {});
  });
  $("clear").addEventListener("click", function () { lines = []; out.textContent = ""; });

  function say(ok, text) {
    status.className = "status " + (ok ? "ok" : "bad");
    status.textContent = text;
  }
  $("check-tree").addEventListener("click", function () {
    status.textContent = "";
    loadScript("assets/clippy.js").catch(function () {}).then(function () {
      return window.Clippy.checkTree(tree.value);
    }).then(function (r) {
      say(r.ok, r.ok ? "The tree is valid." : r.error);
      log(r.ok ? "Tree check: ok" : "Tree check: " + r.error);
    }).catch(function (err) { say(false, err.message); });
  });
  $("run-tree").addEventListener("click", function () {
    var t;
    try { t = JSON.parse(tree.value); } catch (err) { say(false, "Bad JSON: " + err.message); return; }
    status.textContent = "";
    get().then(function (c) {
      log("--- tree start");
      return c.runTree(t, { onStep: function (e) { log("[node] " + e.node); } });
    }).then(function (r) {
      log("--- tree end", r);
      say(r.completed, r.completed ? "The tree finished." : "The tree ended: " + r.reason);
    }).catch(function (err) { say(false, err.message); log("Tree error: " + err.message); });
  });
})();
