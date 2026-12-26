/* daftar.js — the family notebook: a door with a code, a book of recipes whose
   pages turn, and a fridge door for dated notes. Text always goes in through
   textContent, never as HTML. */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var root = document.documentElement, body = document.body, bookEl = $("#book");
  var CALM = matchMedia("(prefers-reduced-motion: reduce)");

  /* ------------------------------------------------------------ helpers */
  function h(tag, attrs) {
    var e = document.createElement(tag), k;
    for (k in attrs || {}) {
      if (attrs[k] == null || attrs[k] === false) continue;
      if (k === "text") e.textContent = attrs[k];
      else if (k === "svg") e.innerHTML = attrs[k];        /* our own drawings only */
      else e.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) e.append(arguments[i]);
    return e;
  }
  function fa(s) {
    return String(s).replace(/[0-9]/g, function (d) { return "۰۱۲۳۴۵۶۷۸۹"[d]; })
      .replace(/[٠-٩]/g, function (d) { return "۰۱۲۳۴۵۶۷۸۹"["٠١٢٣٤٥٦٧٨٩".indexOf(d)]; })
      .replace(/ي/g, "ی").replace(/ك/g, "ک");
  }
  var dateFmt = new Intl.DateTimeFormat("fa-IR-u-ca-persian", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  function when(iso) {
    var p = {}; dateFmt.formatToParts(new Date(iso)).forEach(function (x) { p[x.type] = x.value; });
    return p.weekday + " " + p.day + " " + p.month + " " + p.year;
  }
  function lines(t) { return fa(t || "").split("\n").map(function (x) { return x.replace(/^[\s\-•*]+/, "").trim(); }).filter(Boolean); }
  function newId(kind) {
    var a = crypto.getRandomValues(new Uint32Array(3));
    return kind[0] + Array.prototype.map.call(a, function (n) { return n.toString(36); }).join("").padEnd(10, "0").slice(0, 24);
  }
  var mem = {
    get: function (k) { try { return JSON.parse(localStorage.getItem("daftar." + k)); } catch (e) { return null; } },
    set: function (k, v) { try { v == null ? localStorage.removeItem("daftar." + k) : localStorage.setItem("daftar." + k, JSON.stringify(v)); } catch (e) { /* private window */ } }
  };
  var sayT;
  function say(t) { var s = $("#say"); s.textContent = t; s.classList.add("on"); clearTimeout(sayT); sayT = setTimeout(function () { s.classList.remove("on"); }, 4200); }

  /* ------------------------------------------------------------ state and storage */
  var KEY = decodeURIComponent(location.hash.slice(1)) || mem.get("key") || "";
  var token = mem.get("token"), me = mem.get("me"), members = mem.get("members") || [], items = mem.get("items") || [];
  var LOST = "به دفتر نرسیدیم. اینترنت را بررسی کنید و دوباره بزنید.";

  function api(q) {
    q.key = KEY; if (token) q.token = token;
    if (window.DAFTAR.preview) return window.DAFTAR.preview(q);
    if (!window.DAFTAR.endpoint) return Promise.reject(new Error("no endpoint"));
    var stop = new AbortController(), t = setTimeout(function () { stop.abort(); }, 40000);
    /* a plain-text body keeps this a simple request, which Apps Script needs */
    return fetch(window.DAFTAR.endpoint, { method: "POST", body: JSON.stringify(q), signal: stop.signal, credentials: "omit" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .finally(function () { clearTimeout(t); });
  }
  function recipes() { return items.filter(function (x) { return x.kind === "recipe"; }).sort(function (a, b) { return a.created < b.created ? -1 : 1; }); }
  function notes() { return items.filter(function (x) { return x.kind === "note"; }).sort(function (a, b) { return a.created > b.created ? -1 : 1; }); }
  function mark(id) { return window.Ornament.mark(members.findIndex(function (m) { return m.id === id; })); }
  function keep() { mem.set("items", items); mem.set("members", members); mem.set("me", me); mem.set("token", token); }
  function sync() {
    return api({ do: "list" }).then(function (r) {
      if (r.error === "session" || r.error === "key") { leave(r.error); return false; }
      if (r.error) throw new Error(r.error);
      var changed = JSON.stringify([r.items, r.members, r.me]) !== JSON.stringify([items, members, me]);
      items = r.items; members = r.members; me = r.me; keep();
      return changed;
    });
  }
  function leave(why) {
    if (token && why === "out") api({ do: "logout" }).catch(function () {});
    token = null; me = null; items = []; keep();
    if (why === "key") { mem.set("key", null); KEY = ""; }
    if (why === "out") mem.set("draft", null);
    body.dataset.state = "closed"; $("#bar").hidden = true; $("#turn").hidden = true;
    show("book"); door();
  }

  /* ------------------------------------------------------------ measuring the page */
  var single = false, PW = 0, PH = 0, N = 8;
  function measure() {
    var vw = root.clientWidth, vh = window.innerHeight, w, hgt;
    single = vw < 900 && vw < vh * 1.25;
    body.classList.toggle("single", single);
    if (single) {
      w = Math.min(vw - 34, 520); hgt = Math.min(vh - 54 - 10 - 82 - 12, w * 1.95);
      hgt = Math.max(hgt, 460); w = Math.min(w, hgt * 0.78);
    } else {
      hgt = Math.max(460, Math.min(vh - 60 - 14 - 90 - 12, 860)); w = Math.min(hgt * 0.7, (vw - 70) / 2);
    }
    PW = Math.floor(w / N) * N; PH = Math.floor(hgt);
    root.style.setProperty("--pw", PW + "px"); root.style.setProperty("--ph", PH + "px"); root.style.setProperty("--sw", PW / N + "px");
    root.style.setProperty("--fs", Math.max(17.5, Math.min(21, PW * 0.038)).toFixed(1) + "px");
  }

  /* ------------------------------------------------------------ composing pages */
  var pages = [], at = 0;            /* at: index of the page on the right (or the only page) */
  function lachaks() { return [h("i", { class: "lachak" }), h("i", { class: "lachak" }), h("i", { class: "lachak" }), h("i", { class: "lachak" })]; }
  function page(cls) {
    var text = h("div", { class: "text" }), el = h("article", { class: "page " + (cls || "") }, h("div", { class: "frame" }, text));
    return { el: el, text: text };
  }
  function doublure() {
    var inn = h("div", { class: "in" }); inn.append.apply(inn, lachaks());
    return { el: h("div", { class: "page doublure", "aria-hidden": "true" }, inn), key: "doublure" };
  }
  function homePage() {
    var p = page("home"), rs = recipes(), ns = notes(), last = rs[rs.length - 1];
    p.text.remove();
    var entry = function (act, title, sub) { return h("li", {}, h("button", { type: "button", "data-act": act }, h("b", { text: title }), h("span", { text: sub }))); };
    $(".frame", p.el).append(
      h("div", { class: "sarlowh" }, h("h1", { text: "دفتر خانه" })),
      h("div", { class: "under" },
        h("p", { class: "salam", text: "سلام، " + me.name }),
        h("ul", { class: "menu" },
          entry("toc", "دستورهای پخت", rs.length ? fa(rs.length) + " دستور؛ تازه‌ترین: " + fa(last.title) : "هنوز دستوری نوشته نشده"),
          entry("board", "یادداشت‌های یخچال", ns.length ? "تازه‌ترین از " + ns[0].name + "، " + when(ns[0].created) : "هنوز یادداشتی روی یخچال نیست"),
          entry("write", "چیزی بنویسید", "دستور پخت، یا یادداشتی برای همه"))));
    bench.replaceChildren(p.el);
    var u = $(".under", p.el); if (u.scrollHeight > u.clientHeight) u.classList.add("tight");
    p.key = "home"; return p;
  }

  var bench;                          /* an unseen page on which text is measured */
  function flow(blocks, cls, key) {
    var out = [], p, i;
    var fresh = function () { p = page(cls); p.key = key; out.push(p); bench.replaceChildren(p.el); };
    var fits = function () {
      var last = p.text.lastElementChild; if (!last) return true;
      return last.getBoundingClientRect().bottom <= p.text.getBoundingClientRect().bottom + 0.5;
    };
    fresh();
    for (i = 0; i < blocks.length; i++) {
      var b = blocks[i]; p.text.append(b);
      if (fits()) continue;
      b.remove();
      var words = b.dataset.split != null ? b.dataset.split.split(" ") : null, rest = null;
      /* a step moves whole to the next page unless it is long: nobody turns a page mid-stir */
      p.text.append(b); var tall = b.offsetHeight > p.text.clientHeight * 0.38; b.remove();
      if (words && words.length > 8 && tall) {
        var lo = 0, hi = words.length, tryN = function (n) { var q = step(words.slice(0, n).join(" ")); p.text.append(q); var ok = fits(); q.remove(); return ok; };
        while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (tryN(mid)) lo = mid; else hi = mid - 1; }
        if (words.length - lo < 4) lo = words.length - 4;
        if (lo >= 6) {
          var head = step(words.slice(0, lo).join(" "), b.dataset.cont); head.classList.add("cut"); p.text.append(head);
          rest = step(words.slice(lo).join(" "), true);
        }
      }
      var pull = [];                  /* a heading never stays alone at the foot of a page */
      if (!rest) while (p.text.lastElementChild && p.text.lastElementChild.dataset.keep != null && p.text.childElementCount > 1) { pull.unshift(p.text.lastElementChild); pull[0].remove(); }
      if (!p.text.childElementCount) { p.text.append.apply(p.text, pull.concat(b)); continue; }   /* taller than a page: let it be */
      fresh(); p.text.append.apply(p.text, pull);
      if (rest) blocks.splice(i + 1, 0, rest); else i--;
    }
    return out;
  }
  function step(t, cont) {
    var s = h("p", { class: "step", "data-split": t, "data-cont": cont ? "1" : null }, cont ? null : h("i"));
    s.append(t); return s;
  }
  function textWidth(list) {
    var s = h("span", { style: "position:absolute;white-space:nowrap;font-size:var(--fs)" }); bench.append(s);
    var w = Math.max.apply(null, list.map(function (t) { s.textContent = t; return s.getBoundingClientRect().width; }));
    s.remove(); return w;
  }
  function recipePages(r) {
    var b = [], mine = me && r.who === me.id, ing = lines(r.ingredients), i;
    /* a long name shrinks to fit its cartouche; a very long one is written out without it */
    var size = Math.min(1.42, PW * (single ? 0.755 : 0.73) * 0.66 / (textWidth([fa(r.title)]) * 1.08));
    b.push(h("div", { class: size < 0.95 ? "onvan" : "katibe", "data-keep": "" }, h("h2", { text: fa(r.title), style: size < 0.95 ? null : "font-size:" + size.toFixed(2) + "em" })));
    var facts = h("p", { class: "facts", "data-keep": "" }, h("span", { text: "به قلم " + r.name }));
    if (r.serves) facts.append(h("span", { text: "برای " + fa(r.serves) + (/^[\d۰-۹٠-٩\s]+$/.test(r.serves) ? " نفر" : "") }));
    if (r.time) facts.append(h("span", { text: fa(r.time) }));
    b.push(facts);
    if (ing.length) {
      b.push(h("h3", { class: "rubric", text: "مواد لازم", "data-keep": "" }));
      var fsz = parseFloat(root.style.getPropertyValue("--fs")), room2 = PW * (single ? 0.377 : 0.365) - fsz * 0.7, wide = textWidth(ing);
      var two = wide * 0.92 < room2, tight = two && wide > room2, k = two ? 2 : 1;
      for (i = 0; i < ing.length; i += k) {
        var row = h("div", { class: "beyt" + (two ? "" : " one") + (tight ? " tight" : "") + (i ? "" : " first") }, h("span", { text: ing[i] }));
        if (two) row.append(h("span", { text: ing[i + 1] || "" }));
        b.push(row);
      }
    }
    var st = lines(r.steps);
    if (st.length) { b.push(h("h3", { class: "rubric", text: "طرز تهیه", "data-keep": "" })); st.forEach(function (t) { b.push(step(t)); }); }
    b.push(h("div", { class: "colophon" }, h("span", { svg: mark(r.who) }), h("p", { text: "نوش جان" }), h("p", { text: when(r.created) })));
    if (mine) b.push(ownTools(r));
    var out = flow(b, "kar", r.id);
    out.forEach(function (p, j) {
      if (j < out.length - 1) p.el.append(h("span", { class: "rekabe", "aria-hidden": "true", text: firstWord(out[j + 1].text) }));
    });
    return out;
  }
  function firstWord(t) {                             /* rekabe: the next page's first word, as in old manuscripts */
    var s = (t.textContent || "").trim().split(/\s+/)[0] || ""; return s.length > 14 ? "" : s;
  }
  function ownTools(x) {
    return h("div", { class: "own", "data-id": x.id },
      h("button", { type: "button", "data-act": "edit", text: "ویرایش" }),
      h("button", { type: "button", "data-act": "ask-remove", text: x.kind === "recipe" ? "برداشتن از کتاب" : "برداشتن" }));
  }
  function compose() {
    $("#who").replaceChildren(h("i", { svg: mark(me.id) }), h("b", { text: me.name }));
    bench = bench || h("div", { "aria-hidden": "true", style: "position:absolute;visibility:hidden;top:0;left:0;pointer-events:none" });
    if (!bench.parentNode) body.append(bench);
    bench.className = single ? "single" : "";
    pages = [];
    if (!single) pages.push(doublure());
    pages.push(homePage());
    var rs = recipes();
    if (rs.length) {
      var toc = rs.map(function (r) { return h("button", { type: "button", class: "toc", "data-act": "open", "data-id": r.id }, h("span", {}, h("b", { text: fa(r.title) }), " ", h("small", { text: r.name })), h("i"), h("span", { class: "num" })); });
      toc.unshift(h("h2", { text: "فهرست", "data-keep": "" }));
      var tp = flow(toc, "fehrest", "toc"); pages = pages.concat(tp);
      rs.forEach(function (r) {
        var rp = recipePages(r);
        /* a recipe that needs two pages opens on a right-hand page, so both face the cook */
        if (!single && rp.length > 1 && pages.length % 2) { var f = page("filler"); f.el.setAttribute("aria-hidden", "true"); f.key = "filler"; pages.push(f); }
        pages = pages.concat(rp);
      });
      tp.forEach(function (p) {
        p.el.querySelectorAll(".toc").forEach(function (b) { $(".num", b).textContent = fa(folio(find(b.dataset.id))); });
      });
    }
    var end = page("blank"); end.key = "end";
    end.text.append(h("p", { text: rs.length ? "این برگ سفید چشم‌به‌راه دستور بعدی است." : "این کتاب هنوز خالی است. نخستین دستور را شما بنویسید." }), h("button", { type: "button", class: "btn", "data-act": "write-recipe", text: "نوشتن دستور پخت" }));
    pages.push(end);
    if (!single && pages.length % 2) pages.push(doublure());
    pages.forEach(function (p, i) {
      p.el.classList.add(single || i % 2 ? "l" : "r");
      if (p.key !== "doublure" && p.key !== "home") p.el.append(h("span", { class: "folio", text: fa(folio(i)) }));
    });
    bench.replaceChildren();
  }
  function folio(i) { return single ? i + 1 : i; }
  function find(key) { return pages.findIndex(function (p) { return p.key === key; }); }

  /* ------------------------------------------------------------ the open book */
  var halfL, halfR, stackL, stackR;
  function frameBook() {
    halfL = h("div", { class: "half l" }); halfR = h("div", { class: "half r" });
    stackL = h("i", { class: "stack l" }); stackR = h("i", { class: "stack r" });
    bookEl.replaceChildren(h("i", { class: "boards r" }), h("i", { class: "boards l" }), halfR, halfL);
  }
  function norm(i) { return single ? i : i - i % 2; }
  function put(half, i, stack) { half.replaceChildren(stack, pages[i] ? pages[i].el : doublure().el, h("i", { class: "cast" })); }
  function thick(a) {
    var n = pages.length - (single ? 1 : 2), t = n > 0 ? a / n : 0, max = single ? 6 : 9;
    stackL.style.setProperty("--n", (2 + (max - 2) * (1 - t)).toFixed(1) + "px"); stackR.style.setProperty("--n", (2 + (max - 2) * t).toFixed(1) + "px");
  }
  function lay(i) {
    at = norm(Math.max(0, Math.min(i, pages.length - 1)));
    if (single) put(halfL, at, stackL); else { put(halfR, at, stackR); put(halfL, at + 1, stackL); }
    thick(at); controls();
  }
  function stepSize() { return single ? 1 : 2; }
  function controls() {
    $('[data-act="next"]', $("#turn")).disabled = at + stepSize() >= pages.length;
    $('[data-act="prev"]', $("#turn")).disabled = at === 0;
    var a = single ? at : Math.max(1, at), b = Math.min(at + 1, pages.length - 1), t = "صفحهٔ " + fa(folio(a)) + (!single && at ? " و " + fa(folio(b)) : "");
    $("#folio").textContent = t;
  }

  var leaf = null;                    /* {to, dir, t, strips, ...} while a page is in the air */
  function copy(i, side) {
    var el = i == null || !pages[i] ? h("div", { class: "page" }) : pages[i].el.cloneNode(true);
    el.classList.remove("l", "r"); el.classList.add(side); return el;
  }
  function lift(to) {
    to = norm(to); if (leaf || to === at || to < 0 || to >= pages.length) return false;
    var fwd = to > at, lo = fwd ? at : to, hi = fwd ? to : at;
    var front = single ? lo : lo + 1, back = single ? null : hi;
    var el = h("div", { class: "leaf", "aria-hidden": "true" }), parent = el, strips = [], w = PW / N;
    for (var k = 0; k < N; k++) {
      var f = copy(front, "l"), b = copy(back, single ? "l" : "r");
      f.style.left = -(PW - (k + 1) * w) + 0.4 + "px"; b.style.left = -k * w + 0.4 + "px";
      var s = h("div", { class: "strip" }, h("div", { class: "face" }, f), h("div", { class: "face back" }, b));
      parent.append(s); strips.push(s); parent = s;
    }
    leaf = { el: el, strips: strips, to: to, fwd: fwd, t: 0 };
    bend(0);
    /* what lies underneath */
    if (single) put(halfL, hi, stackL); else { put(halfR, lo, stackR); put(halfL, hi + 1, stackL); }
    bookEl.append(el);
    return true;
  }
  function ss(x) { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); }
  function bend(t) {
    leaf.t = t;
    /* the free edge runs ahead of the spine, which bows the paper */
    var base = 180 * ss(Math.pow(t, 1.45)), edge = 180 * ss(Math.pow(t, 0.72));
    if (!leaf.fwd) { base = 180 - base; edge = 180 - edge; }
    var inc = (edge - base) / (N - 1);
    var dim = function (deg) { return 0.28 * Math.max(0, Math.sin(Math.max(0, Math.min(180, deg)) * Math.PI / 180)); };
    leaf.strips.forEach(function (s, k) {
      s.style.transform = "rotateY(" + (k ? inc : base).toFixed(3) + "deg)";
      var a = base + inc * k, near = dim(a - inc / 2).toFixed(3), far = dim(a + inc / 2).toFixed(3);
      [s.children[0], s.children[1]].forEach(function (f) { f.style.setProperty("--s0", near); f.style.setProperty("--s1", far); });
    });
    var up = Math.sin(base * Math.PI / 180);
    halfL.style.setProperty("--cast", (base < 90 ? 0.9 * up : 0.4 * up).toFixed(3));
    halfR.style.setProperty("--cast", (base > 90 ? 0.9 * up : 0.2 * up).toFixed(3));
  }
  function settle(done) {
    var L = leaf, from = L.t, dest = done ? 1 : 0, T = Math.max(180, 820 * Math.abs(dest - from)), t0;
    if (CALM.matches) T = 1;
    L.busy = true;
    var tick = function (now) {
      if (leaf !== L) return;
      t0 = t0 || now; var u = Math.min(1, (now - t0) / T);
      bend(from + (dest - from) * (from > 0.02 ? 1 - Math.pow(1 - u, 2.4) : (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2)));
      if (u < 1) return requestAnimationFrame(tick);
      drop(done);
    };
    requestAnimationFrame(tick);
    /* a background tab gets no frames: finish anyway */
    L.fail = setTimeout(function () { if (leaf === L) drop(done); }, T + 700);
  }
  function drop(done) {
    var L = leaf; clearTimeout(L.fail); leaf = null;
    halfL.style.removeProperty("--cast"); halfR.style.removeProperty("--cast");
    lay(done ? L.to : at); L.el.remove();
  }
  function turnTo(i) { if (lift(i)) settle(true); }
  function next() { turnTo(at + stepSize()); }
  function prev() { turnTo(at - stepSize()); }

  /* dragging a page: pull it rightwards to go on, leftwards to go back */
  var drag = null;
  bookEl.addEventListener("pointerdown", function (e) {
    if (body.dataset.state !== "open" || leaf || (e.pointerType === "mouse" && e.button)) return;
    drag = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
  });
  bookEl.addEventListener("pointermove", function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dx) < 9 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if (!lift(dx > 0 ? at + stepSize() : at - stepSize())) { drag = null; return; }
      drag.on = true; drag.s = dx > 0 ? 1 : -1; drag.moved = true; bookEl.setPointerCapture(e.pointerId);
    }
    bend(Math.max(0, Math.min(0.97, dx * drag.s / (PW * (single ? 1.05 : 1.7)))));
  });
  function letGo(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag; drag = null;
    if (!d.on || !leaf) return;
    var v = (e.clientX - d.x) * d.s / Math.max(1, e.timeStamp - d.t);
    settle(e.type !== "pointercancel" && (leaf.t > 0.32 || v > 0.45));
    bookEl.addEventListener("click", function (c) { c.stopPropagation(); }, { capture: true, once: true });
    setTimeout(function () { bookEl.dispatchEvent(new MouseEvent("click")); }, 0);   /* clears the guard if no click follows */
  }
  bookEl.addEventListener("pointerup", letGo); bookEl.addEventListener("pointercancel", letGo);

  /* ------------------------------------------------------------ the door */
  var pin = "", who = null, waiting = false;
  function door(message) {
    if (!halfL) frameBook();
    var lid = $(".lid", bookEl);
    if (!lid) {
      put(halfL, -1, stackL); halfL.replaceChildren(h("div", { class: "page l" }));
      lid = h("div", { class: "lid" }); bookEl.append(lid);
      var cover = h("div", { class: "cover" }, h("div", { class: "gilt" }), h("div", { class: "toranj" }), h("div", { class: "door" }));
      $(".gilt", cover).append.apply($(".gilt", cover), lachaks());
      var ins = doublure().el; ins.classList.add("r");
      lid.append(cover, h("div", { class: "inside" }, ins));
    }
    var d = $(".door", lid), title = h("h1", { text: "دفتر خانه" });
    who = null; pin = "";
    if (!KEY) { d.replaceChildren(title, h("p", { class: "shut", text: "این دفتر فقط با پیوند خودش باز می‌شود. پیوند را از صاحب دفتر بگیرید." })); return; }
    if (message) {
      d.replaceChildren(title, h("p", { class: "shut", text: message }), h("button", { type: "button", class: "btn", "data-act": "retry", text: "دوباره" })); return;
    }
    if (!members.length) { d.replaceChildren(title, h("p", { class: "hint", text: "در حال آوردن دفتر…" })); return; }
    var ul = h("ul", { class: "names" });
    members.forEach(function (m) { ul.append(h("li", {}, h("button", { type: "button", "data-act": "me", "data-id": m.id, text: m.name }))); });
    d.replaceChildren(title, h("p", { class: "ask", text: "شما که هستید؟" }), ul);
  }
  function pad(m) {
    who = m; pin = "";
    var grid = h("div", { class: "pad" });
    "1234567890".split("").forEach(function (n) { grid.append(h("button", { type: "button", "data-act": "digit", "data-n": n, class: n === "0" ? "z" : null, text: fa(n) })); });
    grid.append(h("button", { type: "button", "data-act": "rub", class: "w", text: "پاک" }));
    $(".door", bookEl).replaceChildren(
      h("p", { class: "me", text: m.name }),
      h("p", { class: "hint", id: "hint", role: "status", text: "رمز چهار رقمی" }),
      h("div", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i"), h("i")),
      grid, h("button", { type: "button", class: "back", "data-act": "names", text: "برگشت" }));
  }
  function dots() { document.querySelectorAll(".dots i").forEach(function (d, i) { d.classList.toggle("on", i < pin.length); }); }
  function later(min) {
    if (min > 1200) return "فردا همین ساعت";
    return min > 60 ? fa(Math.ceil(min / 60)) + "\u00a0ساعت دیگر" : min === 60 ? "یک ساعت دیگر" : fa(min) + "\u00a0دقیقهٔ دیگر";
  }
  function hint(t, bad) { var e = $("#hint"); e.textContent = t; e.classList.toggle("bad", !!bad); }
  function digit(n) {
    if (waiting || !who || pin.length >= 4) return;
    pin += n; dots(); hint("رمز چهار رقمی");
    if (pin.length === 4) knock();
  }
  function knock() {
    var m = who; waiting = true; hint("در حال باز کردن…");
    document.querySelectorAll(".pad button").forEach(function (b) { b.disabled = true; });
    api({ do: "login", who: m.id, code: pin }).then(function (r) {
      if (r.error === "key") return leave("key");
      if (r.error) {
        var d = $(".dots"); d.classList.remove("no"); void d.offsetWidth; d.classList.add("no");
        pin = ""; dots();
        if (r.error === "locked") {
          who = null;
          return $(".door", bookEl).replaceChildren(h("p", { class: "me", text: m.name }),
            h("p", { class: "shut", role: "alert", text: "رمز چند بار اشتباه زده شد. " + later(r.minutes) + " دوباره امتحان کنید." }),
            h("button", { type: "button", class: "back", "data-act": "names", text: "برگشت" }));
        }
        if (r.error === "code") return hint(r.left <= 2 ? "درست نبود. " + (r.left === 1 ? "یک" : "دو") + " بار دیگر می‌شود زد." : "رمز درست نبود. دوباره بزنید.", true);
        throw new Error(r.error);
      }
      token = r.token; me = r.me; keep();
      return sync().then(function () { if (token) open(true); });
    }).catch(function () { pin = ""; dots(); if ($("#hint")) hint("اینترنت نرسید. دوباره بزنید.", true); })
      .then(function () { waiting = false; document.querySelectorAll(".pad button").forEach(function (b) { b.disabled = false; }); });
  }
  function open(slow) {
    var lid = $(".lid", bookEl);
    compose(); lay(0);
    var done = function () {
      if (lid) lid.remove();
      body.dataset.state = "open"; $("#bar").hidden = false; $("#turn").hidden = false; tabs();
      measure(); compose(); lay(at);
    };
    if (!slow || !lid || CALM.matches) return done();
    body.dataset.state = "opening"; setTimeout(done, 1520);
  }

  /* ------------------------------------------------------------ the fridge */
  var TINT = ["#fbe9dc", "#e9f0dc", "#e2eef0", "#fbefc9", "#fbe6c8"];
  function board(fresh) {
    var ns = notes(), ul = h("ul", { class: "slips" });
    ns.forEach(function (n) {
      var i = Math.max(0, members.findIndex(function (m) { return m.id === n.who; }));
      var turn = ((n.id.charCodeAt(4) + n.id.charCodeAt(6)) % 9 - 4) * 0.45;
      var paper = h("div", { class: "paper", style: "--tint:" + TINT[i % TINT.length] + ";--rot:" + turn.toFixed(2) + "deg" }, h("p", { text: fa(n.text) }),
        h("footer", {}, h("b", { text: n.name }), "، " + when(n.created)));
      if (n.who === me.id) paper.append(ownTools(n));
      ul.append(h("li", { class: "slip" + (n.id === fresh ? " new" : "") }, h("span", { class: "magnet", svg: mark(n.who) }), paper));
    });
    $("#scene-board").replaceChildren(h("div", { class: "fridge" },
      h("div", { class: "fdoor freezer" }, h("h1", { text: "یادداشت‌های یخچال" }),
        h("button", { type: "button", class: "fresh", "data-act": "write-note" }, h("span", { class: "magnet", svg: mark(me.id) }), "یادداشت تازه")),
      h("div", { class: "fdoor lower" }, ns.length ? ul : h("p", { class: "bare", text: "هنوز یادداشتی اینجا نیست. اولین یادداشت را شما بچسبانید." }))));
  }

  /* ------------------------------------------------------------ writing */
  var ART = {
    recipe: '<svg viewBox="0 0 84 84" aria-hidden="true"><path d="M42 20C34 13 20 13 8 17V66C20 62 34 62 42 69C50 62 64 62 76 66V17C64 13 50 13 42 20Z" fill="#fbf4e2" stroke="#c8963a" stroke-width="2.500" stroke-linejoin="round"/><path d="M42 20V69" stroke="#c8963a" stroke-width="2.500"/><path d="M50 26C57 23 64 23 70 24V33C64 32 57 32 50 35Z" fill="#1d3a78"/><path d="M50 43C57 40 64 40 70 41M50 51C57 48 64 48 70 49M14 26C20 24 28 25 34 27M14 34C20 32 28 33 34 35M14 42C20 40 28 41 34 43M14 50C20 48 28 49 34 51" fill="none" stroke="#6a4a30" stroke-width="2" stroke-linecap="round"/></svg>',
    note: '<svg viewBox="0 0 84 84" aria-hidden="true"><path d="M18 18L68 14L71 66L22 71Z" fill="#fbf4e2" stroke="#c8963a" stroke-width="2.500" stroke-linejoin="round"/><path d="M29 37L60 34.500M30 46L61 43.500M31 55L50 53.500" fill="none" stroke="#6a4a30" stroke-width="2" stroke-linecap="round"/><circle cx="43" cy="17" r="9.500" fill="#b23a26"/><circle cx="40.500" cy="14.500" r="2.800" fill="#ecb9a6"/></svg>'
  };
  var form = null;
  function choose() {
    form = null;
    var kind = function (k, t, s) { return h("button", { type: "button", "data-act": "write-" + k }, h("span", { svg: ART[k] }), h("b", { text: t }), h("span", { text: s })); };
    $("#scene-write").replaceChildren(h("div", { class: "sheet" }, h("h1", { text: "چه می‌نویسید؟" }),
      h("div", { class: "kinds" }, kind("recipe", "دستور پخت", "به نام شما در کتاب نوشته می‌شود"), kind("note", "یادداشت", "با تاریخ امروز روی یخچال می‌ماند"))));
  }
  function field(name, label, note, o) {
    var id = "f-" + name, inp = h(o.rows ? "textarea" : "input", { id: id, name: name, maxlength: o.max, class: o.tall ? "tall" : null, autocomplete: "off", enterkeyhint: o.rows ? null : "next" });
    inp.value = form.data[name] || "";
    return h("div", { class: "field" }, h("label", { for: id }, h("span", { text: label }), note ? h("small", { text: note }) : null), inp);
  }
  function grow(t) { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }
  function write(kind, item) {
    var drafts = mem.get("draft") || {};
    form = { kind: kind, id: item ? item.id : newId(kind), edit: !!item, data: item || drafts[kind] || {} };
    var rec = kind === "recipe", f = h("form", { class: "sheet", novalidate: true });
    f.append(h("h1", { text: item ? "ویرایش" : rec ? "دستور پخت" : "یادداشت" }));
    if (rec) f.append(field("title", "نام غذا", "", { max: 120 }),
      h("div", { class: "pair" }, field("serves", "برای چند نفر", "", { max: 60 }), field("time", "زمان پخت", "", { max: 60 })),
      field("ingredients", "مواد لازم", "هر قلم در یک خط", { rows: 1, max: 4000 }),
      field("steps", "طرز تهیه", "هر مرحله در یک خط", { rows: 1, max: 14000, tall: true }));
    else f.append(field("text", "برای همهٔ خانه", when(new Date().toISOString()), { rows: 1, max: 1200, tall: true }));
    f.append(h("p", { class: "bad-line", id: "bad", role: "alert" }), h("div", { class: "done" },
      h("button", { type: "submit", class: "btn", text: item ? "همین را بنویس" : rec ? "در کتاب بنویس" : "بچسبان به یخچال" }),
      h("small", { text: rec ? "به نام " + me.name + " در کتاب می‌آید" : "به نام " + me.name + " و با تاریخ روی یخچال می‌ماند" }),
      item ? null : h("button", { type: "button", class: "link", "data-act": "write", text: rec ? "دستور پخت نیست، یادداشت است" : "یادداشت نیست، دستور پخت است", "data-swap": rec ? "note" : "recipe" })));
    $("#scene-write").replaceChildren(f);
    f.querySelectorAll("textarea").forEach(grow);
    f.addEventListener("input", function (e) {
      if (e.target.tagName === "TEXTAREA") grow(e.target);
      form.data[e.target.name] = e.target.value; $("#bad").textContent = "";
      if (!form.edit) { var d = mem.get("draft") || {}; d[kind] = form.data; mem.set("draft", d); }
    });
    f.addEventListener("submit", function (e) { e.preventDefault(); send(f); });
    var first = $("input, textarea", f); if (matchMedia("(hover: hover)").matches) first.focus();
  }
  function send(f) {
    if (form.busy) return;
    var d = form.data, rec = form.kind === "recipe", has = function (k) { return !!(d[k] || "").trim(); };
    var bad = function (t, k) { $("#bad").textContent = t; if (k) $("#f-" + k).focus(); };
    if (rec && !has("title")) return bad("نام غذا را بنویسید.", "title");
    if (rec && !has("ingredients") && !has("steps")) return bad("مواد لازم یا طرز تهیه را بنویسید.", "ingredients");
    if (!rec && !has("text")) return bad("یادداشت هنوز خالی است.", "text");
    var btn = $(".btn", f), label = btn.textContent, mine = form;
    form.busy = true; btn.disabled = true; btn.textContent = "در حال نوشتن…";
    api({ do: "save", kind: form.kind, id: form.id, title: d.title, serves: d.serves, time: d.time, ingredients: d.ingredients, steps: d.steps, text: d.text }).then(function (r) {
      if (r.error === "session" || r.error === "key") { leave(r.error); say("برای ادامه دوباره رمزتان را بزنید. نوشته‌تان نگه داشته شد."); return; }
      if (r.error) throw new Error(r.error);
      items = items.filter(function (x) { return x.id !== r.item.id; }).concat(r.item); keep();
      if (!mine.edit) { var dr = mem.get("draft") || {}; delete dr[mine.kind]; mem.set("draft", dr); }
      form = null; compose();
      if (rec) { var i = find(r.item.id); lay(0); go("book"); setTimeout(function () { turnTo(i); }, CALM.matches ? 0 : 350); say(mine.edit ? "دستور تازه شد." : "در کتاب نوشته شد، به نام " + me.name + "."); }
      else { lay(0); go("board", { fresh: r.item.id }); say(mine.edit ? "یادداشت تازه شد." : "به یخچال چسبید."); }
    }).catch(function () { if (form === mine) { mine.busy = false; btn.disabled = false; btn.textContent = label; bad("نوشته نشد. اینترنت را بررسی کنید و دوباره بزنید."); } });
  }
  function removeItem(id) {
    var it = items.find(function (x) { return x.id === id; }); if (!it) return;
    api({ do: "remove", id: id }).then(function (r) {
      if (r.error === "session" || r.error === "key") return leave(r.error);
      if (r.error) throw new Error(r.error);
      items = items.filter(function (x) { return x.id !== id; }); keep(); redraw(it.kind === "recipe" ? "toc" : null); say("برداشته شد.");
    }).catch(function () { say(LOST); });
  }

  /* ------------------------------------------------------------ moving between the scenes */
  function redraw(key) {
    var k = key || (pages[single ? at : at + 1] || {}).key; compose();
    var i = find(k); lay(i < 0 ? Math.min(at, pages.length - 1) : i);
    if (body.dataset.scene === "board") board();
  }
  function show(name) {
    body.dataset.scene = name;
    ["book", "board", "write"].forEach(function (s) { $("#scene-" + s).hidden = s !== name; });
    tabs();
  }
  function tabs() { document.querySelectorAll("#bar [data-go]").forEach(function (b) { b.dataset.go === body.dataset.scene ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"); }); }
  function go(name, o) {
    o = o || {};
    if (name === "board") board(o.fresh);
    if (name === "write") o.kind ? write(o.kind, o.item) : choose();
    show(name); window.scrollTo(0, 0);
    /* the phone's back button walks back through the notebook */
    if (!o.quiet) history.pushState({ scene: name, kind: o.item ? null : o.kind }, "");
  }
  window.addEventListener("popstate", function (e) {
    if (body.dataset.state !== "open") return;
    var s = e.state || {}; go(s.scene || "book", { kind: s.kind, quiet: true });
  });

  document.addEventListener("click", function (e) {
    var g = e.target.closest("[data-go]");
    if (g) { if (g.dataset.go === "book" && body.dataset.scene === "book") return turnTo(0); return go(g.dataset.go); }
    var b = e.target.closest("[data-act]"); if (!b || leaf) return;
    var holder = b.closest("[data-id]"), id = holder && holder.dataset.id;
    var item = items.find(function (x) { return x.id === id; });
    switch (b.dataset.act) {
      case "me": pad(members.find(function (m) { return m.id === id; })); break;
      case "names": door(); break;
      case "digit": digit(b.dataset.n); break;
      case "rub": if (!waiting) { pin = pin.slice(0, -1); dots(); } break;
      case "retry": begin(); break;
      case "logout": leave("out"); break;
      case "next": next(); break;
      case "prev": prev(); break;
      case "toc": turnTo(find("toc") < 0 ? find("end") : find("toc")); break;
      case "open": turnTo(find(id)); break;
      case "board": go("board"); break;
      case "write": if (b.dataset.swap) go("write", { kind: b.dataset.swap }); else go("write"); break;
      case "write-recipe": go("write", { kind: "recipe" }); break;
      case "write-note": go("write", { kind: "note" }); break;
      case "edit": if (item) go("write", { kind: item.kind, item: Object.assign({}, item) }); break;
      case "ask-remove":
        holder.replaceChildren(h("span", { class: "q", text: "برداشته شود؟" }), h("button", { type: "button", "data-act": "remove", text: "بله، بردار" }), h("button", { type: "button", "data-act": "keep", text: "نه، بماند" })); break;
      case "keep": holder.replaceWith(ownTools(item)); break;
      case "remove": holder.querySelectorAll("button").forEach(function (x) { x.disabled = true; }); removeItem(id); break;
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (body.dataset.state === "closed" && who) {
      var i = "۰۱۲۳۴۵۶۷۸۹".indexOf(e.key), k = "٠١٢٣٤٥٦٧٨٩".indexOf(e.key);
      if (/^[0-9]$/.test(e.key)) digit(e.key); else if (i >= 0) digit(String(i)); else if (k >= 0) digit(String(k));
      else if (e.key === "Backspace" && !waiting) { pin = pin.slice(0, -1); dots(); }
      else if (e.key === "Escape") door();
    } else if (body.dataset.state === "open" && body.dataset.scene === "book") {
      if (e.key === "ArrowLeft" || e.key === "PageDown") next(); else if (e.key === "ArrowRight" || e.key === "PageUp") prev();
    }
  });

  var sizeT, lastW = 0, lastH = 0;
  window.addEventListener("resize", function () {
    /* a phone's address bar sliding away is not a new page size */
    if (Math.abs(root.clientWidth - lastW) < 2 && Math.abs(window.innerHeight - lastH) < 110) return;
    clearTimeout(sizeT); sizeT = setTimeout(function () {
      if (leaf) drop(true);
      lastW = root.clientWidth; lastH = window.innerHeight; measure();
      if (body.dataset.state === "open") redraw();
    }, 160);
  });

  /* ------------------------------------------------------------ begin */
  function begin() {
    door();
    if (!KEY) return;
    if (token && me && items) {                        /* this device already has the notebook */
      open(false);
      sync().then(function (changed) { if (changed && !leaf) redraw(); }).catch(function () { say("نسخهٔ آخرین بار را می‌بینید؛ اینترنت نرسید."); });
      return;
    }
    api({ do: "members" }).then(function (r) {
      if (r.error) return leave("key");
      members = r.members; mem.set("members", members); mem.set("key", KEY); if (!who) door();
    }).catch(function () { door(LOST); });
  }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden || body.dataset.state !== "open" || leaf || form) return;
    sync().then(function (c) { if (c && !leaf && !form) redraw(); }).catch(function () {});
  });

  window.Ornament.apply(root);
  lastW = root.clientWidth; lastH = window.innerHeight; measure();
  door();
  history.replaceState({ scene: "book" }, "");
  /* pages are measured in Nastaliq, so wait for the letters (but not forever) */
  Promise.race([
    Promise.all([document.fonts.load('400 20px "Noto Nastaliq Urdu"', "دفتر"), document.fonts.load('600 20px "Noto Nastaliq Urdu"', "دفتر")]).catch(function () {}),
    new Promise(function (r) { setTimeout(r, 4000); })
  ]).then(begin);
  document.fonts.addEventListener("loadingdone", function () { if (body.dataset.state === "open" && !leaf) redraw(); });
})();
