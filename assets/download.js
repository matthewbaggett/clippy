// The download page. It reads the latest release from the GitHub API and lists its files.
// It loads data, never code, and it fails soft: the page keeps a link to the release page.
(function () {
  "use strict";
  var root = document.getElementById("dl");
  if (!root) return;
  var repo = root.getAttribute("data-repo");
  var status = document.getElementById("dl-status");
  var main = document.getElementById("dl-main");
  var table = document.getElementById("dl-table");
  var notes = document.getElementById("dl-notes");
  var releasesURL = "https://github.com/" + repo + "/releases/latest";

  var SYSTEMS = [
    { os: "darwin", arch: "arm64", label: "macOS, Apple silicon" },
    { os: "darwin", arch: "amd64", label: "macOS, Intel" },
    { os: "windows", arch: "amd64", label: "Windows, 64 bit" },
    { os: "linux", arch: "amd64", label: "Linux, 64 bit" },
    { os: "linux", arch: "arm64", label: "Linux, ARM 64 bit" }
  ];

  // detect guesses the system of the visitor. It returns an os and an arch, or null.
  function detect() {
    var ua = (navigator.userAgent || "").toLowerCase();
    var plat = ((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "").toLowerCase();
    var os = null;
    if (/^win/.test(plat) || /windows/.test(ua)) os = "windows";
    else if (/^mac/.test(plat) || /mac os/.test(ua)) os = "darwin";
    else if (/linux|x11/.test(plat) || /linux/.test(ua)) os = "linux";
    if (!os) return null;
    // A browser hides the chip. Apple silicon Macs report Intel, so guess arm64 for a Mac.
    var arch = os === "darwin" ? "arm64" : (/arm|aarch64/.test(ua + plat) ? "arm64" : "amd64");
    return { os: os, arch: arch };
  }

  function size(n) {
    if (n >= 1048576) return (n / 1048576).toFixed(1) + " MB";
    return Math.max(1, Math.round(n / 1024)) + " KB";
  }

  // classify maps an asset name to a row of SYSTEMS, or to "web" or "sums".
  function classify(name) {
    if (/^SHA256SUMS$/.test(name)) return "sums";
    if (/^clippy-web-/.test(name)) return "web";
    var m = /-(darwin|linux|windows)-(arm64|amd64)(\.exe)?$/.exec(name);
    return m ? m[1] + "/" + m[2] : null;
  }

  function link(asset) {
    var a = document.createElement("a");
    a.href = asset.browser_download_url;
    a.textContent = asset.name;
    return a;
  }

  function row(label, asset, mine) {
    var tr = document.createElement("tr");
    if (mine) tr.className = "mine";
    var th = document.createElement("th");
    th.scope = "row";
    th.textContent = label + (mine ? " (your system)" : "");
    var td1 = document.createElement("td");
    td1.appendChild(link(asset));
    var td2 = document.createElement("td");
    td2.textContent = size(asset.size);
    tr.appendChild(th);
    tr.appendChild(td1);
    tr.appendChild(td2);
    return tr;
  }

  function fail(msg) {
    status.textContent = msg;
    var a = document.createElement("a");
    a.href = releasesURL;
    a.textContent = "Open the release page";
    status.appendChild(document.createTextNode(" "));
    status.appendChild(a);
    status.appendChild(document.createTextNode("."));
  }

  fetch("https://api.github.com/repos/" + repo + "/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
    .then(function (r) {
      if (r.status === 404) throw new Error("none");
      if (!r.ok) throw new Error("http " + r.status);
      return r.json();
    })
    .then(function (rel) {
      var by = {};
      (rel.assets || []).forEach(function (a) {
        var k = classify(a.name);
        if (k) by[k] = a;
      });
      var me = detect();
      var myKey = me ? me.os + "/" + me.arch : null;
      var body = table.querySelector("tbody");
      var first = null;
      SYSTEMS.forEach(function (s) {
        var key = s.os + "/" + s.arch;
        if (!by[key]) return;
        if (key === myKey) first = by[key];
        body.appendChild(row(s.label, by[key], key === myKey));
      });
      if (by.web) body.appendChild(row("Browser bundle", by.web, false));
      if (by.sums) body.appendChild(row("Checksums", by.sums, false));
      if (!body.children.length) {
        var err = new Error("empty");
        err.url = rel.html_url;
        throw err;
      }

      document.getElementById("dl-title").textContent = "Clippy " + (rel.name || rel.tag_name);
      var when = rel.published_at ? new Date(rel.published_at).toISOString().slice(0, 10) : "";
      document.getElementById("dl-meta").textContent = (rel.tag_name || "") + (when ? ", released " + when : "");
      var pick = document.getElementById("dl-pick");
      if (first) {
        pick.href = first.browser_download_url;
        pick.textContent = "Download for your system";
      } else {
        pick.href = rel.html_url || releasesURL;
        pick.textContent = "See all files";
      }
      main.hidden = false;
      table.hidden = false;
      status.hidden = true;
      if (rel.html_url) {
        notes.textContent = "";
        var a = document.createElement("a");
        a.href = rel.html_url;
        a.textContent = "Release notes and older versions";
        notes.appendChild(a);
        notes.hidden = false;
      }
    })
    .catch(function (e) {
      if (e && e.message === "none") fail("There is no release yet. Read the integration guide, or watch the release page.");
      else if (e && e.message === "empty") fail("The latest release has no files for this page.");
      else fail("The list of files did not load.");
    });
})();
