/*!
 * clippy.js: drive the Clippy core from a web page.
 *
 * The core is Go, compiled to WebAssembly. It is the same code the desktop daemon runs.
 * This file loads it, paints its frames on a canvas, forwards the pointer and the keys, and
 * wraps the requests in promises, so a page can script Clippy with async and await.
 *
 *   const clippy = await Clippy.create();
 *   await clippy.show();
 *   if (await clippy.yesNo("Want a tour?")) await clippy.say("Here we go.");
 *
 * Right click Clippy (or press and hold on a touch screen) for the menu. The menu opens the
 * settings panel. The panel saves the choices of the user to localStorage["clippy.settings"].
 * Use clippy.openSettings(), clippy.configure({...}) and clippy.settings() from a script.
 *
 * Voice. Clippy can babble while a balloon types its text, like the talk of a game villager.
 * The voice is off by default. Turn it on with clippy.voice(true), or let the user turn it on
 * in the settings panel. The core makes the sound from code, so no audio file is loaded. A
 * browser keeps audio locked until the user acts on the page, so the first click, tap or key
 * unlocks it, and a line that starts before that is dropped. Call clippy.unlockAudio() from
 * your own click handler to unlock it earlier. Settings: voice, voiceVolume (0 to 1),
 * voicePreset (clippy, pip, robot, villager, speech), typewriter. Event: speak.
 *
 * A release bundle ships the Microsoft art as separate files, one folder for each character.
 * The library loads the one in use, and no other. A page owner can also pass the files of a
 * Clippy.JS character with the "characters" option. See Clippy.create.
 */
(function (root) {
  "use strict";

  var here = (function () {
    var s = document.currentScript;
    return s && s.src ? s.src.replace(/[^/]*$/, "") : "";
  })();

  var corePromise = null;

  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = url;
      s.onload = resolve;
      s.onerror = function () { reject(new Error("could not load " + url)); };
      document.head.appendChild(s);
    });
  }

  // Loads the WebAssembly core once for the page.
  function loadCore(opts) {
    if (corePromise) return corePromise;
    corePromise = (async function () {
      if (typeof Go === "undefined") await loadScript(opts.exec || here + "wasm_exec.js");
      var go = new Go();
      var url = opts.wasm || here + "clippy.wasm";
      var ready = new Promise(function (r) { root.addEventListener("clippy-core-ready", r, { once: true }); });
      var result;
      if (WebAssembly.instantiateStreaming) {
        try {
          result = await WebAssembly.instantiateStreaming(fetch(url), go.importObject);
        } catch (e) { /* a server may send the wrong MIME type. Fall back. */ }
      }
      if (!result) {
        var buf = await (await fetch(url)).arrayBuffer();
        result = await WebAssembly.instantiate(buf, go.importObject);
      }
      go.run(result.instance); // runs for ever. Do not await it.
      await ready;
      return root.clippyCore;
    })();
    corePromise.catch(function () { corePromise = null; });
    return corePromise;
  }

  // Reads the list of art characters that the bundle ships (characters/characters.json, next to
  // clippy.js). It gives { id: { name, agent, map, art } } with absolute URLs, or null when the
  // bundle has no art, so Clippy falls back to Pip. It fetches only the list. The sprite sheet
  // of a character loads when the core asks for it.
  async function loadArt(o) {
    if (o.art === false) return null;
    var base = o.artBase || here + "characters/";
    if (base.slice(-1) !== "/") base += "/";
    try {
      var r = await fetch(base + "characters.json");
      if (!r.ok) return null;
      var list = await r.json();
      var out = {};
      Object.keys(list).forEach(function (id) {
        var c = list[id];
        var abs = function (u) { return /^([a-z]+:)?\/\//i.test(u) || u.charAt(0) === "/" ? u : base + u; };
        out[id] = { name: c.name, agent: abs(c.agent), map: abs(c.map), art: c.art !== false };
      });
      return Object.keys(out).length ? out : null;
    } catch (e) {
      return null;
    }
  }

  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  function normButtons(list) {
    return (list || []).map(function (b) {
      return typeof b === "string" ? { id: b, label: b } : { id: b.id || b.label, label: b.label || b.id };
    });
  }

  // Base64 of a byte array, in chunks, so a large image does not overflow the stack.
  function bytesBase64(u8) {
    var out = "";
    for (var i = 0; i < u8.length; i += 0x8000) {
      out += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    }
    return btoa(out);
  }

  function blobData(blob) {
    if (blob.arrayBuffer) {
      return blob.arrayBuffer().then(function (b) { return bytesBase64(new Uint8Array(b)); });
    }
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }

  // imageData turns the image option of a balloon into the data the core reads: a data URI or
  // base64. It takes a data URI, a URL, a Blob or File, an ArrayBuffer or a typed array, or an
  // <img>, a <canvas>, an ImageBitmap or a <video>. A URL on another origin needs CORS.
  function imageData(src) {
    if (src == null || src === "") return Promise.resolve(undefined);
    if (typeof src === "string") {
      if (/^data:/i.test(src)) return Promise.resolve(src);
      return fetch(src).then(function (r) {
        if (!r.ok) throw new Error("could not load the image " + src + ": " + r.status);
        return r.blob ? r.blob().then(blobData) : r.arrayBuffer().then(function (b) { return bytesBase64(new Uint8Array(b)); });
      });
    }
    if (typeof Blob !== "undefined" && src instanceof Blob) return blobData(src);
    if (typeof src.byteLength === "number") {
      var u8 = src.buffer ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength) : new Uint8Array(src);
      return Promise.resolve(bytesBase64(u8));
    }
    var ready = src.decode ? src.decode().catch(function () {}) : Promise.resolve();
    return ready.then(function () {
      var c = src;
      if (!c.toDataURL) {
        c = document.createElement("canvas");
        c.width = src.naturalWidth || src.videoWidth || src.width;
        c.height = src.naturalHeight || src.videoHeight || src.height;
        c.getContext("2d").drawImage(src, 0, 0);
      }
      return c.toDataURL("image/png");
    });
  }

  function Clippy(core, o) {
    var self = this;
    this.core = core;
    this.o = o;
    this.scale = o.scale || Math.max(1, Math.min(3, root.devicePixelRatio || 1));
    this.pending = {};
    this.listeners = {};
    this.seq = 0;
    this.prompt = null; // { id, kind } of the open balloon
    this.visible = false;
    this.dragging = null;
    this.chars = o.characters || {};
    this.loading = {};
    this.storageKey = o.storageKey || "clippy.settings";
    this.persist = o.persist !== false;
    this.cur = null; // the last settings of the core, as an object
    this.holding = null; // the id of the first character, while the page fetches it
    this.hadChar = false; // true once the core has a character ready
    this.holdTimer = 0;
    this.canvas = null;
    this.audio = null; // the shared AudioContext, made on the first gesture
    this.voiceSrc = null; // the source node of the line that plays now

    var dark = root.matchMedia ? root.matchMedia("(prefers-color-scheme: dark)") : null;
    this.darkQuery = dark;
    var list = [];
    Object.keys(this.chars).forEach(function (id) {
      var ch = self.chars[id] || {};
      list.push({ id: id, name: ch.name || id, art: !!ch.art, source: ch.agent || "web" });
    });
    // The browser has no Quit and no always-on-top. It has the corner.
    this.agent = core.newAgent(function (json) { self._event(JSON.parse(json)); },
                               function (x, y) { self._moveTo(x, y); },
                               { settings: this._loadSettings(), features: ["corner"],
                                 characters: list, systemDark: !!(dark && dark.matches),
                                 policy: JSON.stringify(this._policy(o)) });

    var c = this.canvas = document.createElement("canvas");
    c.setAttribute("role", "img");
    c.setAttribute("aria-label", "Clippy, a small helper");
    var st = c.style;
    st.position = "fixed";
    st.zIndex = String(o.zIndex || 2147483000);
    st.display = "none";
    st.touchAction = "none";
    st.userSelect = "none";
    st.webkitUserSelect = "none";
    (o.parent || document.body).appendChild(c);
    this.ctx = c.getContext("2d");
    this.corner = null;
    // A saved "free" has no spot to return to, so it starts in the default corner.
    var cn = this.cur && this.cur.corner;
    this._applyCorner(cn && cn !== "free" ? cn : "bottom-right");
    if (dark) {
      this._onDark = function (e) { self.agent.setSystemDark(e.matches); };
      if (dark.addEventListener) dark.addEventListener("change", this._onDark);
      else if (dark.addListener) dark.addListener(this._onDark);
    }

    // A hidden input lets phones raise their keyboard.
    var inp = this.hiddenInput = document.createElement("input");
    inp.type = "text";
    inp.autocomplete = "off";
    inp.setAttribute("aria-hidden", "true");
    inp.tabIndex = -1;
    inp.style.cssText = "position:fixed;opacity:0;pointer-events:none;width:1px;height:1px;bottom:0;right:0;font-size:16px";
    (o.parent || document.body).appendChild(inp);

    this._bind();
    this.last = 0;
    this.stopped = false;
    this.fps = o.fps || 30;
    var tick = function (t) {
      if (self.stopped) return;
      if (!self.last) self.last = t;
      var dt = t - self.last;
      if (dt >= 1000 / self.fps - 2) {
        self.last = t;
        self.agent.update(Math.min(dt, 250));
        self._paint();
      }
      self.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  var P = Clippy.prototype;

  P._paint = function () {
    if (this.holding) {
      // The core draws Pip until the character it wants has loaded. Draw nothing meanwhile, so
      // the wrong character never flashes.
      this.canvas.style.display = "none";
      this.visible = false;
      return;
    }
    var r = this.agent.render(this.scale);
    if (!r.visible) {
      this.canvas.style.display = "none";
      this.visible = false;
      return;
    }
    if (!r.changed && this.visible) return;
    var c = this.canvas;
    if (c.width !== r.width || c.height !== r.height) {
      c.width = r.width;
      c.height = r.height;
      c.style.width = r.logicalWidth + "px";
      c.style.height = r.logicalHeight + "px";
    }
    if (r.data) this.ctx.putImageData(new ImageData(r.data, r.width, r.height), 0, 0);
    c.style.display = "block";
    this.visible = true;
  };

  // Pins the canvas by its bottom right corner.
  P._place = function (right, bottom) {
    var s = this.canvas.style;
    s.left = s.top = "auto";
    s.right = Math.max(0, right) + "px";
    s.bottom = Math.max(0, bottom) + "px";
  };

  P._moveTo = function (x, y) {
    var r = this.canvas.getBoundingClientRect();
    this._place(root.innerWidth - (x + r.width), root.innerHeight - (y + r.height));
  };

  // Puts the canvas in a corner of the viewport. "free" leaves it where the user dragged it.
  P._applyCorner = function (corner) {
    if (corner === this.corner) return;
    var was = this.corner;
    this.corner = corner;
    if (corner === "free") return;
    var s = this.canvas.style, off = this.o.offset || {};
    var ox = (off.x == null ? 16 : off.x) + "px", oy = (off.y == null ? 16 : off.y) + "px";
    s.left = s.right = s.top = s.bottom = "auto";
    if (/left/.test(corner)) s.left = ox; else s.right = ox;
    if (/top/.test(corner)) s.top = oy; else s.bottom = oy;
    if (was === "free") this.canvas.style.cursor = "default";
  };

  P._loadSettings = function () {
    var json = "";
    if (this.persist) {
      try { json = root.localStorage.getItem(this.storageKey) || ""; } catch (e) { /* blocked */ }
    }
    try { this.cur = json ? JSON.parse(json) : null; } catch (e2) { this.cur = null; json = ""; }
    return json;
  };

  P._saveSettings = function (st) {
    this.cur = st;
    if (!this.persist) return;
    try { root.localStorage.setItem(this.storageKey, JSON.stringify(st)); } catch (e) { /* full or blocked */ }
  };

  // The core asked for a character that the page has not given it yet. Fetch the two files.
  P._fetchCharacter = function (id) {
    var self = this, ch = this.chars[id];
    if (!ch || !ch.agent || !ch.map || this.loading[id]) return;
    this.loading[id] = true;
    Promise.all([
      fetch(ch.agent).then(function (r) { if (!r.ok) throw new Error(r.status + " " + ch.agent); return r.text(); }),
      fetch(ch.map).then(function (r) { if (!r.ok) throw new Error(r.status + " " + ch.map); return r.arrayBuffer(); }),
    ]).then(function (v) {
      if (self.stopped) return;
      var err = self.agent.loadCharacter(id, ch.name || id, v[0], new Uint8Array(v[1]));
      if (err) throw new Error(err);
    }).catch(function (err) {
      self._release(id);
      console.warn("clippy: character " + id + ": " + (err && err.message || err));
      self._emit({ event: "error", message: "character " + id + ": " + (err && err.message || err) });
    }).then(function () { delete self.loading[id]; });
  };

  // Holds the first picture until character id is ready, or the fetch fails, or the wait ends.
  // The core sends the loading event before it has any character, and it draws Pip meanwhile.
  P._hold = function (id) {
    var self = this, ch = this.chars[id];
    if (this.hadChar || !ch || !ch.agent || !ch.map) return;
    this.holding = id;
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(function () { self._release(id); }, this.o.characterWait || 4000);
  };

  // Stops holding the picture for character id.
  P._release = function (id) {
    if (this.holding !== id) return;
    this.holding = null;
    clearTimeout(this.holdTimer);
    this.holdTimer = 0;
  };

  // Turns the options of the page into the policy of the core. settings is true, false, or a
  // list of setting names. menu is true, false, or a list of item names. click is true, false,
  // or { text, placeholder }.
  P._policy = function (o) {
    var list = function (v) { return v === false ? [] : Array.isArray(v) ? v : null; };
    var click = o.click === false ? { off: true } : (o.click && typeof o.click === "object" ? o.click : null);
    return { allow: list(o.settings), menu: list(o.menu), click: click };
  };

  P._event = function (e) {
    if (e.event === "answer" && e.id === "click" && e.kind === "text") this._clicked(e.text);
    if (e.event === "shown") {
      this.prompt = { id: e.id, kind: e.kind };
      // A text prompt takes the keyboard at once, so a click on Clippy can be followed by typing.
      if (e.kind === "text" && this.hiddenInput) this.hiddenInput.focus({ preventScroll: true });
    }
    if (e.event === "answer" || e.event === "closed" || e.event === "done") {
      if (this.prompt && (e.event !== "done")) this.prompt = null;
    }
    if (e.event === "character" && e.reason === "ready") {
      this.hadChar = true;
      this._release(this.holding);
    }
    if (e.event === "settings" && e.settings) {
      this._saveSettings(e.settings);
      if (this.canvas) this._applyCorner(e.settings.corner);
    }
    if (e.event === "character" && e.reason === "loading") {
      // Do it later: the core can send this while newAgent has not returned yet.
      var self = this;
      this._hold(e.value); // at once: the first frame must not show Pip
      setTimeout(function () { self._fetchCharacter(e.value); }, 0);
    }
    // A speak event with blips starts a line. One with no blips (reason "skipped") means the
    // user skipped the typing, so the line stops.
    if (e.event === "speak") {
      if (e.speak) this._playSpeak(e.speak); else this._stopVoice();
    } else if (e.event === "answer" || e.event === "closed" || e.event === "done" ||
             (e.event === "visible" && e.state && !e.state.visible)) this._stopVoice();
    var p = e.id && this.pending[e.id];
    if (p) p(e);
    this._emit(e);
  };

  // ---- voice ----

  // Makes the AudioContext, or wakes it. A browser allows it only after a gesture of the user.
  P._voiceUnlock = function () {
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return Promise.resolve(false);
    try {
      if (!this.audio) this.audio = new AC();
      if (this.audio.state === "running") return Promise.resolve(true);
      var self = this;
      return Promise.resolve(this.audio.resume()).then(function () {
        return self.audio.state === "running";
      }, function () { return false; });
    } catch (err) {
      return Promise.resolve(false);
    }
  };

  P._stopVoice = function () {
    var src = this.voiceSrc;
    this.voiceSrc = null;
    if (!src) return;
    src.onended = null;
    try { src.stop(); } catch (err) { /* already stopped */ }
    try { src.disconnect(); } catch (err2) { /* already gone */ }
  };

  // Plays one line of blips. It never throws. A locked context drops the line.
  P._playSpeak = function (sp) {
    try {
      this._stopVoice();
      var ctx = this.audio;
      if (!ctx || ctx.state !== "running" || !this.core.synthesize) return;
      // synthSpeak handles every voice. An older module has only synthesize, which plays blips.
      var samples = this.core.synthSpeak ? this.core.synthSpeak(JSON.stringify(sp))
        : this.core.synthesize(sp.preset || "", JSON.stringify(sp.blips || []));
      if (!samples || !samples.length) return;
      var buf = ctx.createBuffer(1, samples.length, this.core.sampleRate || 22050);
      buf.copyToChannel(samples, 0);
      var src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      var self = this;
      src.onended = function () { if (self.voiceSrc === src) self.voiceSrc = null; };
      this.voiceSrc = src;
      src.start();
    } catch (err) {
      console.error("clippy voice", err);
    }
  };

  /**
   * Unlock the audio. Call it from a click or a key handler of your page. Resolves true when
   * the page can play sound. The first click on Clippy or the page does it too.
   */
  P.unlockAudio = function () { return this._voiceUnlock(); };

  /**
   * Turn the babble voice on or off. Call it from a click handler, so the audio unlocks.
   * Resolves with the settings.
   */
  P.voice = function (on) {
    on = on !== false;
    if (on) this._voiceUnlock();
    return this.configure({ voice: on });
  };

  /** The voices the user can pick: [{id, name}]. */
  P.voices = function () {
    return this.core.voicePresets ? JSON.parse(this.core.voicePresets()) : [];
  };

  P._emit = function (e) {
    var fs = (this.listeners[e.event] || []).slice();
    for (var i = 0; i < fs.length; i++) {
      try { fs[i](e); } catch (err) { console.error("clippy listener", err); }
    }
    var any = (this.listeners["*"] || []).slice();
    for (var j = 0; j < any.length; j++) {
      try { any[j](e); } catch (err2) { console.error("clippy listener", err2); }
    }
  };

  // Sends a request. The handler gets each event of the request until it returns true.
  P._send = function (req, handler) {
    var self = this;
    req.id = "c" + (++this.seq);
    return new Promise(function (resolve, reject) {
      self.pending[req.id] = function (e) {
        if (e.event === "error") { delete self.pending[req.id]; reject(new Error(e.message)); return; }
        var out = handler(e);
        if (out !== undefined) { delete self.pending[req.id]; resolve(out); }
      };
      self.agent.do(JSON.stringify(req));
    });
  };

  var ack = function (e) { return e.event === "ok" || e.event === "state" ? e : undefined; };

  // ---- the API ----

  /** Make Clippy appear. */
  P.show = function () { return this._send({ op: "show" }, ack).then(function () {}); };
  /** Make Clippy go away. Open balloons close. */
  P.hide = function () { return this._send({ op: "hide" }, ack).then(function () {}); };
  P.toggle = function () { return this._send({ op: "toggle" }, ack).then(function () {}); };
  /** Play an animation: Wave, Happy, Alert, Sad, Think, Blink, Look. */
  P.play = function (name) { return this._send({ op: "play", animation: name }, ack).then(function () {}); };
  /** Move to a spot of the viewport. */
  P.move = function (x, y) { return this._send({ op: "move", x: x | 0, y: y | 0 }, ack).then(function () {}); };
  /** Close the open balloon. */
  P.dismiss = function () { return this._send({ op: "dismiss" }, ack).then(function () {}); };
  P.state = function () { return JSON.parse(this.agent.state()); };
  P.sleep = sleep;

  /**
   * Say something. Resolves when the balloon closes, with the reason. Pass {wait:false} to resolve at once.
   * opts.image shows a picture in the balloon, with the text or in its place. The balloon crops
   * it to its frame. It may be a data URI, a URL, a Blob, bytes, an <img> or a <canvas>.
   * opts.imageAlt says what the picture shows, for a screen reader.
   */
  P.say = function (text, opts) {
    opts = opts || {};
    var self = this;
    return imageData(opts.image).then(function (image) {
      var req = { op: "say", text: text || undefined, title: opts.title, mood: opts.mood, timeout: opts.timeout,
                  voice: opts.voice, personality: opts.personality, image: image, image_alt: opts.imageAlt,
                  buttons: opts.buttons ? normButtons(opts.buttons) : undefined };
      if (opts.wait === false) return self._send(req, ack).then(function () {});
      return self._send(req, function (e) {
        if (e.event === "closed") return e.reason;
        if (e.event === "answer") return e.value;
      });
    });
  };

  /** Ask a question. Takes the same image and imageAlt options as say. */
  P.ask = function (text, opts) {
    opts = opts || {};
    var self = this;
    return imageData(opts.image).then(function (image) {
      var req = { op: "ask", text: text || undefined, kind: opts.kind, title: opts.title, mood: opts.mood, voice: opts.voice, personality: opts.personality,
                  timeout: opts.timeout, placeholder: opts.placeholder, image: image, image_alt: opts.imageAlt,
                  buttons: opts.buttons ? normButtons(opts.buttons) : undefined };
      return self._send(req, function (e) {
        if (e.event === "answer") return { value: e.value, button: e.button, text: e.text };
        if (e.event === "closed") return null;
      });
    });
  };

  /** Up to 4 buttons. Resolves with the id of the button, or null. */
  P.choose = function (text, options, opts) {
    return this.ask(text, Object.assign({}, opts, { kind: "buttons", buttons: options }))
      .then(function (a) { return a && a.value; });
  };
  /** Resolves true, false, or null when the user closed the balloon. */
  P.yesNo = function (text, opts) {
    return this.ask(text, Object.assign({}, opts, { kind: "yesno" }))
      .then(function (a) { return a ? a.value === "yes" : null; });
  };
  /** Resolves with the text, or null. */
  P.input = function (text, opts) {
    return this.ask(text, Object.assign({}, opts, { kind: "text" }))
      .then(function (a) { return a ? a.text : null; });
  };

  /**
   * Walk a decision tree. The tree is an object, a JSON string, or the selector of a
   * <script type="application/clippy+json"> tag. Resolves with { completed, path, vars, reason }.
   */
  P.runTree = function (tree, opts) {
    opts = opts || {};
    var t = Clippy.resolveTree(tree);
    return this._send({ op: "tree", tree: t }, function (e) {
      if (e.event === "shown" && opts.onStep) opts.onStep(e);
      if (e.event === "answer" && opts.onAnswer) opts.onAnswer(e);
      if (e.event === "done") {
        return { completed: !e.reason, reason: e.reason || null, path: e.path || [], vars: e.vars || {} };
      }
    });
  };

  /** Open the right click menu, as if the user had right clicked Clippy. */
  P.openMenu = function () { return this._send({ op: "menu" }, ack).then(function () {}); };
  /** Open the settings panel. */
  P.openSettings = function () { return this._send({ op: "settings" }, ack).then(function () {}); };
  /** The settings now: character, scale, opacity, idle, balloonTime, theme, quiet, corner. */
  P.settings = function () { return JSON.parse(this.agent.settings()); };
  /**
   * Change settings. patch is an object with the keys to change. Resolves with all the
   * settings. Rejects when a key or a value is not valid. The new settings are saved.
   */
  P.configure = function (patch) {
    return this._send({ op: "config", config: patch || {} }, function (e) {
      return e.event === "settings" ? e.settings : undefined;
    });
  };
  /**
   * Change what the user may do. Takes the same keys as the options of Clippy.create:
   * { settings, menu, click }. Absent keys stay. An open panel or menu closes.
   */
  P.setPolicy = function (patch) {
    var cur = this._policyNow || {};
    var next = {};
    var has = function (k) { return patch && Object.prototype.hasOwnProperty.call(patch, k); };
    var pol = this._policy({ settings: has("settings") ? patch.settings : undefined,
                             menu: has("menu") ? patch.menu : undefined,
                             click: has("click") ? patch.click : undefined });
    if (has("settings")) next.allow = pol.allow;
    if (has("menu")) next.menu = pol.menu;
    if (has("click")) next.click = pol.click;
    var err = this.agent.policy(JSON.stringify(next));
    if (err) throw new Error(err);
    this._policyNow = Object.assign(cur, next);
    return this;
  };

  // A click on Clippy opens a text prompt. The text goes to the onPrompt option, and to
  // the "prompt" event. An onPrompt that returns text, or a promise of text, makes Clippy say it.
  P._clicked = function (text) {
    var self = this;
    this._emit({ event: "prompt", id: "click", text: text });
    var fn = this.o.onPrompt;
    if (typeof fn !== "function") return;
    Promise.resolve().then(function () { return fn(text, self); }).then(function (reply) {
      if (typeof reply === "string" && reply) return self.say(reply);
    }).catch(function (err) { console.error("clippy onPrompt", err); });
  };

  /** The characters the user can pick: [{id, name, source, art}]. Art characters come first. */
  P.characters = function () { return JSON.parse(this.agent.characters()); };

  /** Run a function as a script: clippy.script(async c => { ... }). */
  P.script = function (fn) { return Promise.resolve(fn(this, this.sleep)); };

  P.on = function (name, fn) {
    (this.listeners[name] = this.listeners[name] || []).push(fn);
    return this;
  };
  P.off = function (name, fn) {
    this.listeners[name] = (this.listeners[name] || []).filter(function (f) { return f !== fn; });
    return this;
  };

  /** Remove Clippy from the page. */
  P.destroy = function () {
    this.stopped = true;
    cancelAnimationFrame(this.raf);
    this._unbind();
    var q = this.darkQuery;
    if (q && this._onDark) {
      if (q.removeEventListener) q.removeEventListener("change", this._onDark);
      else if (q.removeListener) q.removeListener(this._onDark);
    }
    this._stopVoice();
    if (this.audio && this.audio.close) { try { this.audio.close(); } catch (err) { /* closed */ } }
    this.audio = null;
    this.canvas.remove();
    this.hiddenInput.remove();
  };

  // ---- input ----

  P._bind = function () {
    var self = this, c = this.canvas;
    var pos = function (e) {
      var r = c.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    var cursor = function (hit) {
      c.style.cursor = hit === "button" || hit === "close" ? "pointer" : hit === "field" ? "text" :
        hit === "character" ? "grab" : "default";
    };
    this._h = {
      down: function (e) {
        var p = pos(e);
        if (e.button === 2) { // right button: the menu
          self.agent.pointer("context", p[0], p[1]);
          e.preventDefault();
          return;
        }
        if (e.button !== 0) return;
        var hit = self.agent.pointer("down", p[0], p[1]);
        c.setPointerCapture(e.pointerId);
        if (hit === "field") self.hiddenInput.focus({ preventScroll: true });
        var r = c.getBoundingClientRect();
        var d = { x: e.clientX, y: e.clientY, right: root.innerWidth - r.right,
                  bottom: root.innerHeight - r.bottom, moved: false, drag: false, long: false, timer: 0 };
        if (self.o.draggable !== false && (hit === "character" || hit === "balloon")) d.drag = true;
        if (e.pointerType !== "mouse" && (hit === "character" || hit === "balloon")) {
          // A long press is the right click of a touch screen.
          d.timer = setTimeout(function () {
            d.timer = 0;
            if (self.dragging !== d || d.moved) return;
            d.long = true;
            self.agent.pointer("context", p[0], p[1]);
          }, 550);
        }
        self.dragging = d;
        e.preventDefault();
      },
      move: function (e) {
        var p = pos(e), d = self.dragging;
        if (d) {
          var dx = e.clientX - d.x, dy = e.clientY - d.y;
          if (d.long) return;
          if (d.moved || Math.abs(dx) + Math.abs(dy) > 5) {
            if (d.timer) { clearTimeout(d.timer); d.timer = 0; }
            if (!d.drag) return;
            if (!d.moved && self.corner !== "free") {
              self.corner = "free"; // the user left the corner. The core saves the choice.
              self.agent.config('{"corner":"free"}');
            }
            d.moved = true;
            self._place(d.right - dx, d.bottom - dy);
            c.style.cursor = "grabbing";
          }
          return;
        }
        cursor(self.agent.pointer("move", p[0], p[1]));
      },
      up: function (e) {
        var p = pos(e), d = self.dragging;
        self.dragging = null;
        if (d && d.timer) clearTimeout(d.timer);
        try { c.releasePointerCapture(e.pointerId); } catch (x) { /* already free */ }
        cursor(self.agent.pointer(d && (d.moved || d.long) ? "cancel" : "up", p[0], p[1]));
      },
      leave: function () { self.agent.pointer("leave", -1, -1); },
      ctx: function (e) { e.preventDefault(); },
      key: function (e) {
        var p = self.prompt;
        if (!p || e.ctrlKey || e.metaKey || e.altKey) return;
        var typing = e.target === self.hiddenInput;
        var other = !typing && e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || "") || (e.target && e.target.isContentEditable);
        if (other) return;
        var used = false;
        var named = { Backspace: 1, Delete: 1, Enter: 1, Escape: 1, ArrowLeft: 1, ArrowRight: 1, Home: 1, End: 1 };
        if (named[e.key]) used = self.agent.key(e.key);
        // A letter goes straight to the core, and the key press is cancelled, so the hidden
        // input never sees it. A phone keyboard and an input method send no single letter:
        // their text arrives as an input event instead. Cancel a letter only when the core took
        // it. If the core did not, an input event may still deliver it.
        else if (e.key.length === 1 && !e.isComposing) used = self.agent.text(e.key);
        if (used) e.preventDefault();
      },
      inputev: function () {
        var v = self.hiddenInput.value;
        self.hiddenInput.value = "";
        if (v) self.agent.text(v);
      },
      paste: function (e) {
        if (!self.prompt || self.prompt.kind !== "text") return;
        var t = (e.clipboardData || root.clipboardData).getData("text");
        if (t) { self.agent.text(t.replace(/[\r\n]+/g, " ")); e.preventDefault(); }
      },
    };
    var h = this._h;
    c.addEventListener("pointerdown", h.down);
    c.addEventListener("pointermove", h.move);
    c.addEventListener("pointerup", h.up);
    c.addEventListener("pointercancel", h.up);
    c.addEventListener("pointerleave", h.leave);
    c.addEventListener("contextmenu", h.ctx); // the page menu must not cover ours
    h.unlock = function () { self._voiceUnlock(); };
    document.addEventListener("keydown", h.key, true);
    document.addEventListener("paste", h.paste, true);
    document.addEventListener("pointerdown", h.unlock, { capture: true, passive: true });
    document.addEventListener("keydown", h.unlock, { capture: true, passive: true });
    this.hiddenInput.addEventListener("input", h.inputev);
  };

  P._unbind = function () {
    var h = this._h, c = this.canvas;
    c.removeEventListener("pointerdown", h.down);
    c.removeEventListener("pointermove", h.move);
    c.removeEventListener("pointerup", h.up);
    c.removeEventListener("pointercancel", h.up);
    c.removeEventListener("pointerleave", h.leave);
    c.removeEventListener("contextmenu", h.ctx);
    document.removeEventListener("keydown", h.key, true);
    document.removeEventListener("paste", h.paste, true);
    document.removeEventListener("pointerdown", h.unlock, true);
    document.removeEventListener("keydown", h.unlock, true);
  };

  // ---- static helpers ----

  /** Trees found in <script type="application/clippy+json" id="..."> tags, by id. */
  Clippy.trees = {};

  Clippy.resolveTree = function (tree) {
    if (typeof tree === "string") {
      if (tree.charAt(0) === "#") {
        var el = document.querySelector(tree);
        if (!el) throw new Error("no element " + tree);
        return JSON.parse(el.textContent);
      }
      return JSON.parse(tree);
    }
    return tree;
  };

  /** Check a tree without a page agent. Resolves { ok, error }. */
  Clippy.checkTree = async function (tree, opts) {
    var core = await loadCore(opts || {});
    try {
      var err = core.checkTree(JSON.stringify(Clippy.resolveTree(tree)));
      return err ? { ok: false, error: err } : { ok: true };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  };

  /**
   * Make Clippy. Options:
   *   wasm, exec     where clippy.wasm and wasm_exec.js are. Default: next to clippy.js
   *   parent         the element that gets the canvas. Default: body
   *   offset         {x, y} gap from the corner. Default 16, 16
   *   scale          pixels for each CSS pixel. Default: the device pixel ratio
   *   draggable      false to pin it
   *   show           true to show at once
   *   persist        false to keep the settings of the user out of localStorage
   *   storageKey     the localStorage key. Default "clippy.settings"
   *   settings       what the user may change in the settings panel. true (default) is every
   *                  setting. false is none, so there is no panel. Or a list of names:
   *                  character, scale, opacity, idle, balloonTime, theme, quiet, corner.
   *   menu           the items of the right click menu. true (default) is every item that
   *                  fits. false turns the menu off. Or a list: settings, animate, quiet, hide.
   *   click          what a click on Clippy does. Default is a text prompt. false turns it off.
   *                  { text, placeholder } sets the words of the prompt.
   *   onPrompt       function(text, clippy). Gets the text the user typed in the click prompt.
   *                  Return text, or a promise of text, and Clippy says it.
   *   characters     characters to add, as { id: { name, agent, map, art } }. agent is the
   *                  URL of an agent.js, map is the URL of the map.png, both in the
   *                  Clippy.JS layout. Set art to true for third party art such as the
   *                  Microsoft set. The page fetches the files when the character is picked,
   *                  or at once when art makes it the default. With no characters option,
   *                  the library reads characters/characters.json next to clippy.js. A
   *                  bundle that ships art lists it there, one sprite sheet for each
   *                  character, and Clippy is the default. A bundle with no art has no
   *                  list, and Clippy is Pip, an original character.
   *   art            false to skip the list of art characters and use Pip.
   *   artBase        the URL of the folder that holds characters.json. Default: characters/
   *                  next to clippy.js.
   *
   * Events for on(): shown, answer, closed, done, settings, character, prompt, speak, error.
   * The prompt event has the text of a click prompt.
   */
  Clippy.create = async function (opts) {
    opts = opts || {};
    if (document.readyState === "loading") {
      await new Promise(function (r) { document.addEventListener("DOMContentLoaded", r, { once: true }); });
    }
    var o = Object.assign({}, opts);
    var loaded = await Promise.all([loadCore(o), o.characters ? null : loadArt(o)]);
    var core = loaded[0];
    if (!o.characters && loaded[1]) o.characters = loaded[1];
    var c = new Clippy(core, o);
    if (o.show) await c.show();
    return c;
  };

  /**
   * Declarative use. <script type="application/clippy+json" id="tour" data-autorun>
   * holds a tree. data-autorun runs it when the page loads. data-trigger="#button"
   * runs it when that element is clicked.
   */
  Clippy.autoload = async function (opts) {
    var tags = document.querySelectorAll('script[type="application/clippy+json"]');
    if (!tags.length) return null;
    var clippy = await Clippy.create(opts);
    tags.forEach(function (tag) {
      var tree = JSON.parse(tag.textContent);
      if (tag.id) Clippy.trees[tag.id] = tree;
      if (tag.hasAttribute("data-autorun")) clippy.runTree(tree);
      var sel = tag.getAttribute("data-trigger");
      if (sel) document.querySelectorAll(sel).forEach(function (el) {
        el.addEventListener("click", function () { clippy.runTree(tree); });
      });
    });
    return clippy;
  };

  Clippy.version = "1";
  root.Clippy = Clippy;

  var self = document.currentScript;
  if (self && self.hasAttribute("data-autoload")) {
    Clippy.autoload({ wasm: self.getAttribute("data-wasm") || undefined })
      .then(function (c) { root.clippy = c; });
  }
})(window);
