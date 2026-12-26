/* ornament.js — Persian book illumination (tazhib), drawn in code.
   Every function returns an SVG string; Ornament.apply() exposes them to the
   stylesheet as CSS variables, so a turning page only repaints flat images. */
(function () {
  "use strict";
  var C = {
    gold: "#c8963a", goldHi: "#ecd08a", goldLo: "#8f6420",
    lapis: "#1d3a78", lapisLo: "#132a5c", verm: "#b23a26",
    leather: "#4a1119", paper: "#f4e8cc", green: "#4f7f6a", rose: "#d98f86"
  };
  var f = function (n) { return Math.round(n * 100) / 100; };
  var TAU = Math.PI * 2;

  /* closed or open outline whose edges bulge outward between the nodes */
  function lobes(nodes, bulge, open) {
    var tips = nodes.tips || [], full = bulge;
    var d = "M" + f(nodes[0][0]) + " " + f(nodes[0][1]);
    var n = nodes.length, last = open ? n - 1 : n;
    for (var i = 0; i < last; i++) {
      var a = nodes[i], b = nodes[(i + 1) % n];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      bulge = tips.indexOf(i) >= 0 || tips.indexOf((i + 1) % n) >= 0 ? full * 0.45 : full;
      d += "Q" + f((a[0] + b[0]) / 2 + dy * bulge) + " " + f((a[1] + b[1]) / 2 - dx * bulge) +
        " " + f(b[0]) + " " + f(b[1]);
    }
    return d + (open ? "" : "Z");
  }

  /* pointed almond (toranj): n lobes a side, clockwise from the top tip */
  function almond(cx, cy, a, b, n) {
    var S = 400, pts = [], len = [0], i;
    for (i = 0; i <= S; i++) {
      var y = -1 + 2 * i / S;
      pts.push([a * Math.pow(Math.cos(Math.PI / 2 * Math.pow(Math.abs(y), 1.35)), 0.92), b * y]);
      if (i) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    var side = [], j = 0;
    for (i = 0; i <= n; i++) {
      var want = len[S] * i / n;
      while (j < S && len[j] < want) j++;
      side.push(pts[j]);
    }
    var out = side.map(function (p) { return [cx + p[0], cy + p[1]]; });
    for (i = n - 1; i > 0; i--) out.push([cx - side[i][0], cy + side[i][1]]);
    /* draw both ends out to a point */
    out[0] = [cx, cy - b * 1.075]; out[n] = [cx, cy + b * 1.075]; out.tips = [0, n];
    return out;
  }

  function rosette(x, y, r, petals, fill, eye) {
    var s = "";
    for (var i = 0; i < petals; i++) {
      s += '<ellipse cx="0" cy="' + f(-r * 0.58) + '" rx="' + f(r * 0.3) + '" ry="' + f(r * 0.42) +
        '" transform="rotate(' + f(360 * i / petals) + ')"/>';
    }
    return '<g transform="translate(' + f(x) + " " + f(y) + ')" fill="' + fill + '">' + s +
      '<circle r="' + f(r * 0.24) + '" fill="' + eye + '"/></g>';
  }

  /* side-view flower (khatai) pointing along -y */
  function palmette(x, y, deg, s, fill, heart) {
    return '<g transform="translate(' + f(x) + " " + f(y) + ") rotate(" + f(deg) + ") scale(" + f(s) + ')" fill="' + fill + '">' +
      '<path d="M0 2C-9 1-12-5-9-11C-7-8-5-6-3-5C-5-10-3-15 0-19C3-15 5-10 3-5C5-6 7-8 9-11C12-5 9 1 0 2Z"/>' +
      '<path d="M0 0C-3-3-3-8 0-12C3-8 3-3 0 0Z" fill="' + heart + '"/></g>';
  }

  function leaf(x, y, deg, s, side, fill) {
    return '<path fill="' + fill + '" transform="translate(' + f(x) + " " + f(y) + ") rotate(" + f(deg) + ") scale(" + f(s) + " " + f(s * side) + ')" ' +
      'd="M0 0C3-6 10-8 17-4C13-4 11-2 10 0C7 2 3 2 0 0Z"/>';
  }

  /* one eslimi spiral: vine, leaves, flower in the eye */
  function scroll(cx, cy, R, start, turns, dir, o) {
    var N = 90, d = "", s = "", i, t, ang, r;
    var at = function (t) {
      r = R * (1 - 0.8 * t); ang = start + dir * turns * TAU * t;
      return [cx + r * Math.cos(ang), cy + r * Math.sin(ang)];
    };
    for (i = 0; i <= N; i++) { var p = at(i / N); d += (i ? "L" : "M") + f(p[0]) + " " + f(p[1]); }
    var k = o.leaves || Math.round(turns * 7);
    for (i = 1; i < k; i++) {
      t = i / k; var a = at(t), b = at(t + 0.004);
      var deg = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, side = i % 2 ? 1 : -1;
      s += leaf(a[0], a[1], deg - side * 34, (o.leaf || 0.6) * (1.05 - 0.45 * t), side, o.fill);
    }
    return '<path d="' + d + '" fill="none" stroke="' + o.fill + '" stroke-width="' + (o.w || 1.1) + '" stroke-linecap="round"/>' + s +
      rosette(cx, cy, R * (o.eye || 0.3), 6, o.flower || C.goldHi, o.heart || C.verm);
  }

  function svg(w, h, body, extra) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + " " + h + '"' + (extra || "") + '><defs>' +
      '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="' + C.goldHi + '"/><stop offset=".45" stop-color="' + C.gold +
      '"/><stop offset=".75" stop-color="' + C.goldHi + '"/><stop offset="1" stop-color="' + C.goldLo + '"/></linearGradient></defs>' + body + "</svg>";
  }

  /* ---- the centre medallion of the cover; its middle is left plain for text ---- */
  function toranj() {
    var W = 400, H = 660, cx = 200, cy = 330, n = 15, s = "";
    var outer = almond(cx, cy, 178, 262, n), inner = almond(cx, cy, 150, 226, n);
    s += '<path d="' + lobes(outer, 0.34) + '" fill="url(#g)"/>';
    s += '<path d="' + lobes(almond(cx, cy, 174, 257, n), 0.34) + '" fill="' + C.leather + '"/>';
    s += '<path d="' + lobes(almond(cx, cy, 171, 253, n), 0.34) + '" fill="url(#g)"/>';
    s += '<path d="' + lobes(inner, 0.3) + '" fill="' + C.lapisLo + '"/>';
    s += '<path d="' + lobes(almond(cx, cy, 145, 220, n), 0.3) + '" fill="' + C.lapis + '" stroke="' + C.goldHi + '" stroke-width="1"/>';
    var o2 = almond(cx, cy, 160, 238, n), m = o2.length;
    for (var i = 0; i < m; i++) {
      var a = o2[i], b = o2[(i + 1) % m], x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
      var deg = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
      var tip = i === 0 || i === n - 1 || i === n || i === m - 1;
      if (!tip) s += palmette(x, y, deg, i % 2 ? 0.62 : 0.78, i % 2 ? C.verm : C.lapis, C.goldHi);
    }
    [[-1, 1], [1, -1]].forEach(function (v) {
      var y0 = cy + v[0] * 279, y1 = y0 + v[0] * 17;
      s += '<path d="M200 ' + y0 + "V" + y1 + '" stroke="url(#g)" stroke-width="2.4"/>' +
        '<path d="M200 ' + (y0 + 1) + "V" + y1 + '" stroke="' + C.gold + '" stroke-width="2.4"/>' +
        '<g transform="translate(200 ' + (y0 + v[0] * 28) + ")\"><path d=\"" + lobes(almond(0, 0, 11, 17, 5), 0.36) + '" fill="' + C.gold + '"/><circle r="3.4" fill="' + C.verm + '"/></g>';
    });
    return svg(W, H, s);
  }

  /* quarter medallion for the corners (drawn for the top right) */
  function corner(ground) {
    var R = 150, n = 7, nodes = [], i, s = "";
    for (i = 0; i <= n; i++) {
      var t = Math.PI / 2 * i / n;
      nodes.push([200 - R * Math.pow(Math.sin(t), 0.8) , R * Math.pow(Math.cos(t), 0.8) * 1.16]);
    }
    var edge = lobes(nodes, 0.3, true), shape = edge + "L200 0Z";
    /* nodes run from (200, R) to (200-R, 0) */
    s += '<clipPath id="c"><path d="' + shape + '"/></clipPath>';
    s += '<path d="' + shape + '" fill="' + (ground || C.lapisLo) + '"/><g clip-path="url(#c)">';
    s += scroll(160, 46, 40, -0.4, 1.45, 1, { fill: C.gold, leaf: 0.62, eye: 0.34 });
    s += scroll(172, 122, 30, -2.0, 1.35, -1, { fill: C.gold, leaf: 0.5, eye: 0.34, flower: C.rose });
    s += scroll(88, 24, 28, 1.2, 1.35, -1, { fill: C.gold, leaf: 0.5, eye: 0.34, flower: C.rose });
    s += "</g><path d=\"" + edge + '" fill="none" stroke="url(#g)" stroke-width="3.4"/>';
    s += '<path d="' + edge + '" fill="none" stroke="' + C.verm + '" stroke-width=".9" transform="translate(5 -5)"/>';
    return svg(200, 200, s);
  }

  /* long cartouche behind a title */
  function katibe(ground, plate) {
    var W = 520, H = 104, s = "";
    s += '<rect x="1.5" y="1.5" width="517" height="101" fill="' + ground + '" stroke="url(#g)" stroke-width="3"/>';
    [[52, 1], [468, -1]].forEach(function (v) {
      s += scroll(v[0] - v[1] * 14, 28, 20, 0.6 * v[1], 1.2, v[1], { fill: C.gold, leaf: 0.42, eye: 0.36, w: 0.9 });
      s += scroll(v[0] - v[1] * 14, 77, 20, -0.6 * v[1], 1.2, -v[1], { fill: C.gold, leaf: 0.42, eye: 0.36, w: 0.9, flower: C.rose });
    });
    var d = "M96 12H424Q436 12 438 22Q452 24 454 36Q468 40 480 52Q468 64 454 68Q452 80 438 82Q436 92 424 92H96Q84 92 82 82Q68 80 66 68Q52 64 40 52Q52 40 66 36Q68 24 82 22Q84 12 96 12Z";
    s += '<path d="' + d + '" fill="' + plate + '" stroke="url(#g)" stroke-width="2.6"/>';
    s += '<path d="' + d + '" fill="none" stroke="' + C.verm + '" stroke-width=".8" transform="translate(260 52) scale(.972 .9) translate(-260 -52)"/>';
    return svg(W, H, s);
  }

  /* illuminated headpiece (sarlowh) with rays (sharafe) */
  function sarlowh() {
    var W = 520, H = 290, base = 288, s = "", i;
    var half = [[0, 176], [34, 170], [66, 156], [100, 150], [130, 132], [160, 122], [190, 100], [222, 84], [244, 62], [260, 40]];
    var nodes = half.concat(half.slice(0, -1).reverse().map(function (p) { return [W - p[0], p[1]]; }));
    var dome = lobes(nodes, 0.26, true);
    var shape = dome + "L" + W + " " + base + "L0 " + base + "Z";
    nodes.forEach(function (p, k) {
      if (k === 0 || k === nodes.length - 1) return;
      var mid = 1 - Math.abs(p[0] - 260) / 260, h = 15 + 20 * mid;
      if (p[0] === 260) h = 34;
      s += '<path d="M' + p[0] + " " + p[1] + "v" + f(-h) + '" stroke="' + C.lapis + '" stroke-width="1"/>' +
        '<circle cx="' + p[0] + '" cy="' + f(p[1] - h) + '" r="1.7" fill="' + C.lapis + '"/>' +
        '<path d="M' + (p[0] - 2.6) + " " + f(p[1] - h * 0.5) + "l2.6-4.6 2.6 4.6-2.6 4.6z\" fill=\"" + (k % 2 ? C.verm : C.gold) + '"/>';
    });
    s += '<clipPath id="c"><path d="' + shape + '"/></clipPath><path d="' + shape + '" fill="' + C.lapis + '"/><g clip-path="url(#c)">';
    [0, 1].forEach(function (m) {
      s += '<g transform="' + (m ? "translate(520 0) scale(-1 1)" : "") + '">' +
        scroll(212, 138, 33, 0.3, 1.5, 1, { fill: C.gold, leaf: 0.56, eye: 0.34 }) +
        scroll(146, 170, 29, 2.6, 1.4, -1, { fill: C.gold, leaf: 0.5, eye: 0.34, flower: C.rose }) +
        scroll(84, 184, 25, 0.2, 1.35, 1, { fill: C.gold, leaf: 0.44, eye: 0.34 }) +
        scroll(30, 192, 20, 2.8, 1.3, -1, { fill: C.gold, leaf: 0.4, eye: 0.36, flower: C.rose }) + "</g>";
    });
    s += palmette(260, 122, 0, 2.3, C.goldHi, C.verm) + palmette(260, 172, 180, 1.5, C.gold, C.verm);
    s += "</g><path d=\"" + dome + '" fill="none" stroke="url(#g)" stroke-width="4"/>';
    s += '<path d="' + dome + '" fill="none" stroke="' + C.verm + '" stroke-width="1" transform="translate(0 6)"/>';
    s += '<rect x="2" y="214" width="516" height="72" fill="' + C.lapisLo + '" stroke="url(#g)" stroke-width="4"/>';
    var d = "M70 222H450Q462 223 464 232Q480 236 492 250Q480 264 464 268Q462 277 450 278H70Q58 277 56 268Q40 264 28 250Q40 236 56 232Q58 223 70 222Z";
    s += '<path d="' + d + '" fill="' + C.paper + '" stroke="url(#g)" stroke-width="2.4"/>';
    return svg(W, H, s);
  }

  /* sunburst medallion (shamse) */
  function shamse(ground) {
    var c = 200, s = "", i, n = 16, ring = function (r, k, off) {
      var a = []; for (var j = 0; j < k; j++) { var t = TAU * (j + (off || 0)) / k - Math.PI / 2; a.push([c + r * Math.cos(t), c + r * Math.sin(t)]); } return a;
    };
    for (i = 0; i < n * 2; i++) {
      var t = TAU * i / (n * 2) - Math.PI / 2, r1 = i % 2 ? 176 : 192;
      s += '<path d="M' + f(c + 150 * Math.cos(t)) + " " + f(c + 150 * Math.sin(t)) + "L" + f(c + r1 * Math.cos(t)) + " " + f(c + r1 * Math.sin(t)) + '" stroke="' + C.gold + '" stroke-width="1"/>' +
        '<circle cx="' + f(c + r1 * Math.cos(t)) + '" cy="' + f(c + r1 * Math.sin(t)) + '" r="2" fill="' + C.goldHi + '"/>';
    }
    s += '<path d="' + lobes(ring(148, n, 0.5), 0.36) + '" fill="url(#g)"/>';
    s += '<path d="' + lobes(ring(143, n, 0.5), 0.36) + '" fill="' + (ground || C.leather) + '"/>';
    ring(138, n).forEach(function (p, k) { s += palmette(p[0], p[1], 360 * k / n, 1, k % 2 ? C.gold : C.goldHi, C.verm); });
    s += '<path d="' + lobes(ring(112, n), 0.32) + '" fill="url(#g)"/><path d="' + lobes(ring(108, n), 0.32) + '" fill="' + C.lapis + '"/>';
    for (i = 0; i < 8; i++) {
      var q = TAU * i / 8 - Math.PI / 2;
      s += scroll(c + 76 * Math.cos(q), c + 76 * Math.sin(q), 25, q + Math.PI, 1.2, i % 2 ? 1 : -1, { fill: C.gold, leaf: 0.42, eye: 0.38, w: 0.9, flower: i % 2 ? C.rose : C.goldHi });
    }
    s += '<path d="' + lobes(ring(46, 8), 0.34) + '" fill="url(#g)"/><path d="' + lobes(ring(42, 8), 0.34) + '" fill="' + C.verm + '"/>' + rosette(c, c, 38, 8, C.goldHi, C.lapis);
    return svg(400, 400, s);
  }

  /* gold flecks (zarafshan) for page margins */
  function flecks(seed, count, op) {
    var s = "", x = seed;
    var rnd = function () { x = (x * 16807) % 2147483647; return x / 2147483647; };
    for (var i = 0; i < count; i++) {
      var r = 0.4 + Math.pow(rnd(), 4) * 2.1, a = rnd() * 360;
      s += '<path transform="translate(' + f(rnd() * 240) + " " + f(rnd() * 240) + ") rotate(" + f(a) + ") scale(" + f(r) + ')" d="M-1-.6L.4-1L1 .3L-.2 1Z"/>';
    }
    return svg(240, 240, '<g fill="' + C.gold + '" opacity="' + op + '">' + s + "</g>");
  }

  /* small floret between lines */
  function gol() { return svg(24, 24, rosette(12, 12, 11, 8, C.gold, C.verm) + '<circle cx="12" cy="12" r="1.2" fill="' + C.lapis + '"/>'); }

  /* one mark per member of the family: the magnet, and the seal by the name */
  var MARKS = [
    /* anar */ '<path d="M20 11C10 11 5 18 5 25C5 33 12 38 20 38C28 38 35 33 35 25C35 18 30 11 20 11Z" fill="#b23a26"/><path d="M14 3L17 6L20 2L23 6L26 3L25 12C22 13.500 18 13.500 15 12Z" fill="#8c2a1c"/><path d="M20 19C25 19 29 22 29 27C26 32 22 33 18 32C14 30 14 22 20 19Z" fill="#f0c9a0"/><g fill="#8c1f1c"><circle cx="19" cy="24" r="1.800"/><circle cx="23.500" cy="24" r="1.800"/><circle cx="21" cy="28" r="1.800"/><circle cx="25.500" cy="27.600" r="1.600"/><circle cx="17.600" cy="28" r="1.500"/></g>',
    /* sarv */ '<path d="M22 2C31 12 32 22 28 31C25 36 15 36 12 31C8 22 11 11 22 2Z" fill="#2f6b57"/><path d="M21 8C24 16 24 24 20 32M20 26C16 24 14 21 14 18M20.500 21C24 20 26 17 26 14" fill="none" stroke="#a9d0b4" stroke-width="1.500" stroke-linecap="round"/><path d="M18.500 34H21.500V39H18.500Z" fill="#7a4a24"/>',
    /* setare */ '<path d="M20 2L25 8H32V15L38 20L32 25V32H25L20 38L15 32H8V25L2 20L8 15V8H15Z" fill="#1f8a97"/><circle cx="20" cy="20" r="8.500" fill="#f4e8cc"/><path d="M20 13L22 18L27 20L22 22L20 27L18 22L13 20L18 18Z" fill="#1d3a78"/>',
    /* bote */ '<path d="M29 4C35 10 30 14 31 21C32 31 26 38 18 38C10 38 5 32 6 25C8 14 22 15 25 9C26 6 25 4 29 4Z" fill="#c8963a"/><path d="M27 15C28 20 28 34 18 34C13 34 10 30 10 26C11 19 22 20 27 15Z" fill="#1d3a78"/><circle cx="18" cy="27" r="4.200" fill="#f4e8cc"/><circle cx="18" cy="27" r="1.800" fill="#b23a26"/>',
    /* narenj */ '<circle cx="20" cy="24" r="14.500" fill="#dd8a2b"/><path d="M20 24m-9.500 0a9.500 9.500 0 0 1 6-8.800" fill="none" stroke="#f6c98a" stroke-width="2" stroke-linecap="round"/><path d="M20 11C21 5 27 2 34 4C32 10 26 13 20 11Z" fill="#3f7a4c"/><path d="M20 12V7" stroke="#6b4a22" stroke-width="2" stroke-linecap="round"/>'
  ];
  function mark(i) { return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" aria-hidden="true">' + MARKS[((i % MARKS.length) + MARKS.length) % MARKS.length] + "</svg>"; }

  function uri(s) { return 'url("data:image/svg+xml,' + encodeURIComponent(s) + '")'; }

  window.Ornament = {
    mark: mark,
    apply: function (el) {
      var set = {
        toranj: toranj(), corner: corner(), "corner-red": corner("#3a0c13"), katibe: katibe(C.lapis, C.paper), "katibe-cover": katibe(C.lapisLo, C.lapis),
        sarlowh: sarlowh(), shamse: shamse(), flecks: flecks(77, 150, 0.8), gol: gol()
      };
      Object.keys(set).forEach(function (k) { el.style.setProperty("--orn-" + k, uri(set[k])); });
    }
  };
})();
