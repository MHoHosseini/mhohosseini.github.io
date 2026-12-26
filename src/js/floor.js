/* =========================================================================
   The tutoring floor.
   A small software renderer: isometric pixel art drawn cell by cell into a
   colour buffer with a depth buffer, so people can walk behind walls, glass
   can tint what is behind it, and every wall screen can show live maths.
   Vanilla JS, no dependencies, no image files.

   World axes: x runs down-right, y runs down-left, z runs up.
   One world cell is exactly one art pixel.
   ========================================================================= */
(function () {
  "use strict";

  var stage = document.querySelector(".floor-stage");
  var canvas = document.getElementById("floor");
  var dataEl = document.getElementById("floor-data");
  if (!stage || !canvas || !dataEl) return;
  var ctx = canvas.getContext("2d");
  if (!ctx) return;
  var DATA = JSON.parse(dataEl.textContent);
  var NAME = DATA.title.replace(/^the /i, "").toUpperCase();   // the lobby sign follows the page title
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------------------------------------------------------- *
   *  Buffers
   * ---------------------------------------------------------------- */
  var RW = 120, FX = 600, FY = 440;             // room pitch, floor size
  var ROW_A = 0, HALL_1 = 112, ROW_B = 176, HALL_2 = 288, ROW_C = 328;
  var ROOM_D = 112, WALL = 34;
  var OX = 460, OY = 74, W = 1080, H = 626, N = W * H;

  var baseC = new Uint32Array(N), baseD = new Float32Array(N).fill(-1e6), baseI = new Uint8Array(N);
  var frameC = new Uint32Array(N), frameD = new Float32Array(N), frameI = new Uint8Array(N);
  var C = baseC, D = baseD, I = baseI;          // current target
  var gx = 0, gy = 0, cid = 0;   // origin, room id
  var glass = [];

  var scene = document.createElement("canvas");
  scene.width = W; scene.height = H;
  var sctx = scene.getContext("2d");
  var img = sctx.createImageData(W, H);
  var img32 = new Uint32Array(img.data.buffer);

  /* ---------------------------------------------------------------- *
   *  Colour
   * ---------------------------------------------------------------- */
  function hex(s) {
    var n = parseInt(s.slice(1), 16);
    return (0xff000000 | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0;
  }
  function mul(c, f) {
    var r = Math.min(255, (c & 255) * f), g = Math.min(255, ((c >> 8) & 255) * f), b = Math.min(255, ((c >> 16) & 255) * f);
    return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
  }
  function mix(a, b, t) {                       // t in 0..1
    var k = (t * 256) | 0, j = 256 - k;
    var rb = (((a & 0xff00ff) * j + (b & 0xff00ff) * k) / 256) & 0xff00ff;
    var g = (((a & 0xff00) * j + (b & 0xff00) * k) / 256) & 0xff00;
    return (0xff000000 | rb | g) >>> 0;
  }
  function rgb(r, g, b) { return (0xff000000 | (b << 16) | (g << 8) | r) >>> 0; }

  var CYAN = hex("#38e1d6"), BLUE = hex("#4c8dff"), VIOLET = hex("#a689fb"), GOLD = hex("#e2b567");
  var INK = hex("#0a0f22"), NIGHT = hex("#0c1326"), WHITE = hex("#f2f5ff"), PAPER = hex("#e6e9f7");
  var STEEL = hex("#8fa0c8"), SLATE = hex("#4a5a86"), WOOD = hex("#9a6b48"), LEAF = hex("#3fae7c");
  var ROSE = hex("#e8798f");
  var RING = [CYAN, BLUE, VIOLET, CYAN];
  function ring(t) {                            // the site gradient, closed into a loop
    t = (t - Math.floor(t)) * 3; var i = t | 0;
    return mix(RING[i], RING[i + 1], t - i);
  }

  function hash(a, b, c) {
    var h = (a * 374761393 + b * 668265263 + (c || 0) * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  var seed = 7;
  function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
  function rndn() { return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(6.28318 * rnd()); }

  /* ---------------------------------------------------------------- *
   *  Plotting
   * ---------------------------------------------------------------- */
  function raw(sx, sy, d, c) {
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) return;
    var i = sy * W + sx;
    if (d >= D[i]) { D[i] = d; C[i] = c; I[i] = cid; }
  }
  function P(x, y, z, c, b) {
    x += gx; y += gy;
    raw(x - y + OX, ((x + y) >> 1) - z + OY, x + y + z + (b || 0), c);
  }
  function dith(i, j) { return (i - j + ((i + j) >> 1)) & 1; }
  function shadow(x, y, w, d, f) {              // darken the floor under something
    f = f || 0.62;
    for (var i = 0; i < w; i++) for (var j = 0; j < d; j++) {
      var X = x + i + gx, Y = y + j + gy, k = (((X + Y) >> 1) + OY) * W + X - Y + OX;
      if (D[k] <= X + Y + 0.6) C[k] = mul(C[k], f);
    }
  }
  function blob(x, y, r, f) {
    x = Math.round(x); y = Math.round(y);
    for (var i = -r; i <= r; i++) for (var j = -r; j <= r; j++) if (i * i + j * j <= r * r) {
      var X = x + i + gx, Y = y + j + gy, k = (((X + Y) >> 1) + OY) * W + X - Y + OX;
      if (k >= 0 && k < N && D[k] <= X + Y + 0.9) C[k] = mul(C[k], f || 0.6);
    }
  }

  /* A cuboid with three lit faces. o.t / o.l / o.r are optional textures. */
  function box(x, y, z, w, d, h, c, o) {
    x = Math.round(x); y = Math.round(y); z = Math.round(z); h = Math.round(h);
    o = o || {};
    var i, j, k, t, top = mul(c, 1.06), edge = mul(c, 1.3), L = mul(c, 0.8), R = mul(c, 0.6), b = o.b || 0;
    for (i = 0; i < w; i++) for (j = 0; j < d; j++) {
      t = o.t && o.t(i, j);
      P(x + i, y + j, z + h, t || (i === w - 1 || j === d - 1 ? edge : top), b);
    }
    for (i = 1; i <= w; i++) for (k = 1; k <= h; k++) {
      t = o.l && o.l(i - 1, k);
      P(x + i, y + d, z + k, t || L, b);
    }
    for (j = 1; j < d; j++) for (k = 1; k <= h; k++) {
      t = o.r && o.r(j - 1, k);
      P(x + w, y + j, z + k, t || R, b);
    }
  }

  function sphere(x, y, z, r, c) {              // z is the centre height
    x = Math.round(x) + gx; y = Math.round(y) + gy; z = Math.round(z);
    var cx = x - y + OX, cy = ((x + y) >> 1) - z + OY, r2 = r * r + r * 0.6;
    for (var j = -r; j <= r; j++) for (var i = -r; i <= r; i++) {
      var q = i * i + j * j; if (q > r2) continue;
      var n = Math.sqrt(Math.max(0, r2 - q)) / r, l = 0.45 + 0.5 * n - 0.28 * i / r - 0.34 * j / r;
      var f = l > 1.12 ? 1.45 : l > 0.85 ? 1.08 : l > 0.55 ? 0.84 : 0.6;
      raw(cx + i, cy + j, x + y + z + n * r * 1.4 - j * 0.4, mul(c, f));
    }
  }
  function cyl(x, y, z, r, h, c, topc) {
    x = Math.round(x) + gx; y = Math.round(y) + gy;
    var cx = x - y + OX, cy = ((x + y) >> 1) - z + OY, i, j, ry = r / 2;
    for (i = -r; i <= r; i++) {
      var e = Math.round(ry * Math.sqrt(Math.max(0, 1 - (i * i) / (r * r + 1))));
      var f = i < -r * 0.5 ? 0.9 : i < r * 0.1 ? 1.05 : i < r * 0.6 ? 0.8 : 0.6;
      for (j = 0; j < h; j++) raw(cx + i, cy + e - j, x + y + z + j + e * 2, mul(c, f));
      for (j = -e; j <= e; j++) raw(cx + i, cy + j - h, x + y + z + h + j * 2 + 0.5, j === e ? mul(topc || c, 1.3) : (topc || mul(c, 1.12)));
    }
  }
  function line3(x0, y0, z0, x1, y1, z1, c, b, thick) {
    x0 += gx; x1 += gx; y0 += gy; y1 += gy;
    var ax = x0 - y0 + OX, ay = (x0 + y0) / 2 - z0 + OY, bx = x1 - y1 + OX, by = (x1 + y1) / 2 - z1 + OY;
    var n = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1) | 0;
    for (var i = 0; i <= n; i++) {
      var t = i / n, sx = Math.round(ax + (bx - ax) * t), sy = Math.round(ay + (by - ay) * t);
      var d = x0 + y0 + z0 + (x1 + y1 + z1 - x0 - y0 - z0) * t + (b === undefined ? 1.5 : b);
      raw(sx, sy, d, c); if (thick) raw(sx, sy + 1, d, c);
    }
  }

  /* Flat drawing surfaces: a wall facing down-left, one facing down-right, the floor. */
  function sY(x0, y, zt, b) { b = b === undefined ? 0.7 : b; return function (u, v, c) { P(x0 + u, y, zt - v, c, b); }; }
  function sX(y1, x, zt, b) { b = b === undefined ? 0.7 : b; return function (u, v, c) { P(x, y1 - u, zt - v, c, b); }; }
  function sF(x0, y0, z, b) { b = b === undefined ? 0.5 : b; return function (u, v, c) { P(x0 + u, y0 + v, z || 0, c, b); }; }
  function rect(s, u, v, w, h, c) { for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) s(u + i, v + j, c); }
  function frame(s, u, v, w, h, c) {
    for (var i = 0; i < w; i++) { s(u + i, v, c); s(u + i, v + h - 1, c); }
    for (var j = 1; j < h - 1; j++) { s(u, v + j, c); s(u + w - 1, v + j, c); }
  }
  function line(s, u0, v0, u1, v1, c) {
    var n = Math.max(Math.abs(u1 - u0), Math.abs(v1 - v0), 1);
    for (var i = 0; i <= n; i++) s(Math.round(u0 + (u1 - u0) * i / n), Math.round(v0 + (v1 - v0) * i / n), c);
  }

  /* ---------------------------------------------------------------- *
   *  Lettering
   * ---------------------------------------------------------------- */
  // 5x7 capitals, one byte per column, low bit at the top; starts at "A"
  var F5 = "7C1211127C7F494949363E414141227F4141413E7F494949417F090909013E414151737F0808087F00417F4100" +
           "2040413F017F081422417F404040407F021C027F7F0408107F3E4141413E7F090909063E4151215E7F09192946" +
           "264949493203017F01033F4040403F1F2040201F3F4038403F63140814630304780403615949 4D43".replace(/ /g, "");
  var F5N = "3E5149453E00427F4000724949494621 41494D331814127F1027454545393C4A494931412111090736494949364649 49291E".replace(/ /g, "");
  function cols5(ch) {
    var c = ch.charCodeAt(0), src = null, i = 0;
    if (c >= 65 && c <= 90) { src = F5; i = c - 65; } else if (c >= 48 && c <= 57) { src = F5N; i = c - 48; }
    else if (ch === "+") return [8, 8, 62, 8, 8]; else if (ch === "&") return [54, 73, 86, 32, 80]; else if (ch === "?") return [2, 1, 81, 9, 6];
    else return [0, 0, 0, 0, 0];
    var o = []; for (var k = 0; k < 5; k++) o.push(parseInt(src.substr(i * 10 + k * 2, 2), 16)); return o;
  }
  function text5(s, str, u, v, c, k) {
    k = k || 1;
    for (var i = 0; i < str.length; i++) {
      var g = cols5(str[i]), w = str[i] === " " ? 3 : 6;
      for (var a = 0; a < 5; a++) for (var r = 0; r < 7; r++) if (g[a] >> r & 1) rect(s, u + a * k, v + r * k, k, k, c);
      u += w * k;
    }
    return u;
  }
  function width5(str) { var w = 0; for (var i = 0; i < str.length; i++) w += str[i] === " " ? 3 : 6; return w - 1; }

  var F3 = {
    A: "25755", B: "65656", C: "34443", D: "65556", E: "74647", F: "74644", G: "34553", H: "55755", I: "72227", J: "11152",
    K: "55655", L: "44447", M: "57755", N: "65555", O: "25552", P: "65644", Q: "25563", R: "65655", S: "34216", T: "72222",
    U: "55557", V: "55552", W: "55775", X: "55255", Y: "55222", Z: "71247", 0: "75557", 1: "26227", 2: "61247", 3: "61216",
    4: "55711", 5: "74616", 6: "34757", 7: "71222", 8: "75757", 9: "75716", "-": "00700", "+": "02720", ".": "00002",
    "=": "07070", "(": "12221", ")": "42224", "/": "11244", "<": "12421", ">": "42124", ":": "02020", "?": "61202", "!": "22202"
  };
  function text3(s, str, u, v, c) {
    for (var i = 0; i < str.length; i++, u += 4) {
      var g = F3[str[i]]; if (!g) continue;
      for (var r = 0; r < 5; r++) for (var a = 0; a < 3; a++) if (+g[r] >> (2 - a) & 1) s(u + a, v + r, c);
    }
  }
  /* Rasterise a real font to 1-bit, for formulas. */
  function bitmap(str, font) {
    var cv = document.createElement("canvas"); cv.width = 220; cv.height = 60;
    var x = cv.getContext("2d", { willReadFrequently: true });
    x.font = font; x.textBaseline = "middle"; x.textAlign = "center"; x.fillStyle = "#fff"; x.fillText(str, 110, 30);
    var d = x.getImageData(0, 0, 220, 60).data, pts = [], a = 999, b = 999, e = 0, f = 0, i, j;
    for (j = 0; j < 60; j++) for (i = 0; i < 220; i++) if (d[(j * 220 + i) * 4 + 3] > 115) {
      pts.push([i, j]); a = Math.min(a, i); b = Math.min(b, j); e = Math.max(e, i); f = Math.max(f, j);
    }
    return { w: e - a + 1, h: f - b + 1, p: pts.map(function (q) { return [q[0] - a, q[1] - b]; }) };
  }
  function stamp(s, bm, u, v, c) { bm.p.forEach(function (q) { s(u + q[0], v + q[1], c); }); }

  /* ---------------------------------------------------------------- *
   *  People
   * ---------------------------------------------------------------- */
  var cache = {};
  function sprite(o, pose, back, flip) {
    var key = o.key + "|" + pose + "|" + (back ? 1 : 0) + (flip ? 1 : 0);
    if (cache[key]) return cache[key];
    var GW = 24, GH = 36, g = new Uint32Array(GW * GH), M = 2;
    function r(x, y, w, h, c) {
      for (var j = 0; j < h; j++) for (var i = 0; i < w; i++) {
        var X = x + i + M, Y = y + j + 2; if (X >= 0 && Y >= 0 && X < GW && Y < GH) g[Y * GW + X] = c;
      }
    }
    var skin = hex(o.skin), skd = mul(skin, 0.8), hair = hex(o.hair), hrd = mul(hair, 0.72);
    var top = hex(o.top), tpd = mul(top, 0.76), pant = hex(o.pants || "#2c3760"), pad = mul(pant, 0.74);
    var shoe = hex(o.shoes || "#1a2038"), sit = pose === "sit" || pose === "type0" || pose === "type1" || pose === "sip";
    var dy = sit ? 3 : 0, st = pose === "w1" ? 1 : pose === "w3" ? -1 : 0;
    if (pose === "w0" || pose === "w2") dy = 0; else if (st) dy = 1;

    // legs
    if (o.gown) {
      r(6, 21 + dy, 8, sit ? 6 : 9, top); r(5, 25 + dy, 10, sit ? 4 : 5 - (st ? 1 : 0), top); r(12, 21 + dy, 3, sit ? 8 : 9 - (st ? 1 : 0), tpd);
      if (!sit) { r(7 + st, 30, 3, 1, shoe); r(11 - st, 30, 3, 1, shoe); }
    } else if (sit) {
      r(7, 24, 8, 3, pant); r(7, 26, 8, 1, pad); r(12, 26, 3, 4, pad); r(12, 30, 4, 1, shoe);
    } else {
      r(7 + st * 2, 22 + dy, 3, 8 - dy, pant); r(11 - st * 2, 22 + dy, 3, 8 - dy, pad);
      r(7, 21 + dy, 7, 2, pant); r(7 + st * 2, 29, 4, 2, shoe); r(11 - st * 2, 29, 4, 2, shoe);
    }
    // torso
    r(6, 13 + dy, 8, 9, top); r(12, 13 + dy, 2, 9, tpd); r(7, 12 + dy, 6, 1, top);
    if (!back) {
      if (o.suit) { r(9, 12 + dy, 4, 5, WHITE); r(10, 13 + dy, 2, 6, hex(o.tie || "#a83c4c")); r(8, 13 + dy, 1, 3, tpd); }
      else if (o.tie) r(10, 13 + dy, 2, 7, hex(o.tie));
      if (o.stripe) r(6, 16 + dy, 8, 2, hex(o.stripe));
      if (o.jabot) { r(9, 12 + dy, 4, 5, WHITE); r(10, 15 + dy, 2, 3, PAPER); }
    }
    if (o.pack && back) { r(7, 14 + dy, 6, 7, hex(o.pack)); r(7, 14 + dy, 6, 1, mul(hex(o.pack), 1.3)); }
    if (o.belt) r(6, 21 + dy, 8, 1, hex(o.belt));
    // arms
    var slv = o.sleeve ? skin : top, sl2 = o.sleeve ? skd : tpd;
    function arm(x, dyy, c) { r(x, 13 + dy, 2, 3, c === slv ? top : tpd); r(x, 16 + dy, 2, 4 + (dyy || 0), c); r(x, 19 + dy + (dyy || 0), 2, 2, skin); }
    if (pose === "up") { arm(4, 0, slv); r(14, 11, 2, 4, tpd); r(15, 8, 2, 4, sl2); r(16, 6, 2, 3, skin); }
    else if (pose === "wave0" || pose === "wave1") { arm(4, 0, slv); r(14, 11, 2, 4, tpd); r(pose === "wave0" ? 15 : 14, 7, 2, 4, sl2); r(pose === "wave0" ? 16 : 14, 5, 2, 3, skin); }
    else if (pose === "type0" || pose === "type1") { r(4, 13 + dy, 2, 5, slv); r(13, 16 + dy, 4, 2, sl2); r(16, (pose === "type0" ? 15 : 16) + dy, 3, 2, skin); r(8, 18 + dy, 7, 2, slv); r(15, (pose === "type0" ? 18 : 17) + dy, 2, 2, skin); }
    else if (pose === "sip") { r(4, 13 + dy, 2, 6, slv); r(13, 14 + dy, 2, 2, sl2); r(14, 11 + dy, 2, 3, skin); r(14, 9 + dy, 3, 3, GOLD); }
    else { arm(4, st ? -1 : 0, slv); arm(14, st ? -1 : 0, sl2); }
    // head
    r(7, 3 + dy, 6, 10, skin); r(6, 4 + dy, 8, 8, skin); r(12, 4 + dy, 2, 7, skd); r(9, 12 + dy, 3, 1, skd);
    if (!back) {
      r(9, 7 + dy, 1, 2, INK); r(12, 7 + dy, 1, 2, INK);
      if (o.brow !== 0) { r(9, 6 + dy, 1, 1, hrd); r(12, 6 + dy, 1, 1, hrd); }
      r(10, 10 + dy, 2, 1, skd);
      if (o.beard) { var bd = hex(o.beard); r(7, 9 + dy, 2, 3, bd); r(9, 9 + dy, 5, 1, bd); r(8, 11 + dy, 6, 2, bd); r(13, 9 + dy, 1, 3, bd); if (o.long) r(8, 13 + dy, 5, 3, bd); }
      if (o.stache) r(9, 9 + dy, 4, 1, hex(o.stache));
      if (o.glasses) { r(8, 7 + dy, 3, 2, hex("#bfe9ff")); r(12, 7 + dy, 2, 2, hex("#bfe9ff")); r(9, 7 + dy, 1, 2, INK); r(12, 7 + dy, 1, 2, INK); r(6, 7 + dy, 2, 1, INK); r(11, 7 + dy, 1, 1, INK); }
    }
    // hair and hats
    var hs = o.style || "short";
    if (hs !== "bald") {
      r(7, 2 + dy, 6, 2, hair); r(6, 3 + dy, 8, 2, hair); r(12, 3 + dy, 2, 2, hrd); r(5, 4 + dy, 3, 4, hair);
      if (back) { r(6, 3 + dy, 8, 7, hair); r(12, 4 + dy, 2, 6, hrd); }
    } else if (back) r(6, 8 + dy, 8, 2, hair);
    if (hs === "quiff") { r(8, 1 + dy, 6, 2, hair); r(11, 0 + dy, 3, 2, hair); }
    if (hs === "long") { r(4, 5 + dy, 3, 10, hair); r(6, 9 + dy, 1, 6, hrd); if (back) r(5, 5 + dy, 9, 11, hair); }
    if (hs === "bob") { r(5, 4 + dy, 2, 7, hair); r(13, 4 + dy, 1, 5, hrd); if (back) r(5, 4 + dy, 9, 8, hair); }
    if (hs === "bun") { r(4, 1 + dy, 5, 4, hair); r(4, 2 + dy, 1, 2, hrd); }
    if (hs === "afro") { r(5, 0 + dy, 10, 5, hair); r(4, 2 + dy, 4, 7, hair); r(13, 2 + dy, 2, 5, hrd); if (back) r(4, 1 + dy, 11, 9, hair); }
    if (hs === "wig") { r(5, 1 + dy, 9, 4, hair); r(3, 4 + dy, 4, 13, hair); r(4, 7 + dy, 1, 9, hrd); r(13, 4 + dy, 2, 12, hrd); if (back) r(4, 2 + dy, 10, 15, hair); }
    if (hs === "tail") { r(3, 5 + dy, 2, 8, hair); if (back) r(9, 9 + dy, 2, 7, hrd); }
    if (o.hat === "bicorne") { var hc = hex("#20284e"); r(3, 1 + dy, 14, 3, hc); r(5, -1 + dy, 10, 2, hc); r(3, 3 + dy, 14, 1, GOLD); r(9, 0 + dy, 2, 2, ROSE); }
    if (o.hat === "turban") { r(5, 0 + dy, 10, 5, WHITE); r(6, -1 + dy, 8, 1, WHITE); r(5, 2 + dy, 10, 1, hex("#c9d2ec")); r(12, 0 + dy, 3, 5, hex("#c9d2ec")); r(9, 1 + dy, 2, 2, CYAN); }
    if (o.hat === "cap") { var cc = hex(o.hatc || "#4c8dff"); r(6, 1 + dy, 8, 3, cc); if (!back) r(12, 4 + dy, 5, 1, mul(cc, 0.7)); }
    if (o.scarf) { var sc = hex(o.scarf); r(6, 1 + dy, 8, 3, sc); r(5, 3 + dy, 3, 11, sc); r(13, 4 + dy, 1, 9, mul(sc, 0.75)); r(7, 12 + dy, 7, 3, sc); if (back) r(5, 3 + dy, 9, 11, sc); }
    if (o.phones) { r(6, 1 + dy, 8, 1, hex(o.phones)); r(5, 6 + dy, 2, 4, hex(o.phones)); }

    // ink outline, so people read against any floor
    var out = [], x, y, k;
    for (y = 0; y < GH; y++) for (x = 0; x < GW; x++) {
      k = g[y * GW + x];
      if (!k) {
        var nb = (x > 0 && g[y * GW + x - 1]) || (x < GW - 1 && g[y * GW + x + 1]) || (y > 0 && g[y * GW + x - GW]) || (y < GH - 1 && g[y * GW + x + GW]);
        if (!nb) continue; k = INK;
      }
      var dx = x - M - 10; out.push(flip ? -dx : dx, y - 2 - 30, k);
    }
    return (cache[key] = out);
  }
  function person(o, x, y, z, dir, pose) {
    var back = dir === "-x" || dir === "-y", flip = dir === "+y" || dir === "-x";
    var s = sprite(o, pose || "w0", back, flip);
    if (!z) blob(x, y, 5, 0.58);
    x = Math.round(x) + gx; y = Math.round(y) + gy; z = Math.round(z || 0);
    var cx = x - y + OX, cy = ((x + y) >> 1) - z + OY, d = x + y + z + 3;
    for (var i = 0; i < s.length; i += 3) raw(cx + s[i], cy + s[i + 1], d - s[i + 1], s[i + 2]);
  }
  var lookN = 0;
  function look(o) { o.key = "k" + lookN++; return o; }

  var ME = look({ skin: "#e3ab82", hair: "#33251f", style: "quiff", beard: "#3a2a23", top: "#f0f2fb", tie: "#24418f", pants: "#22305c", belt: "#141a30" });
  var FAMOUS = {
    leibniz: look({ skin: "#edc3a0", hair: "#3a2a24", style: "wig", top: "#7a3f4a", jabot: 1, pants: "#3a2a3a" }),
    cayley: look({ skin: "#efc7a8", hair: "#d9dcea", top: "#2f3a5c", suit: 1, tie: "#1a2038", pants: "#2a3350" }),
    kolmogorov: look({ skin: "#efc7a8", hair: "#b9bfd2", top: "#7d6246", suit: 1, tie: "#2f4a86", pants: "#4b4a5c" }),
    ito: look({ skin: "#eec39a", hair: "#1f2230", glasses: 1, top: "#5b678c", suit: 1, tie: "#24418f", pants: "#3b4568" }),
    mirzakhani: look({ skin: "#ecc09c", hair: "#2c2230", style: "short", top: "#2f9c9a", pants: "#26305a" }),
    monge: look({ skin: "#efc7a8", hair: "#e6e9f7", hat: "bicorne", top: "#2f52a8", jabot: 1, belt: "#e2b567", pants: "#e6e0cc" }),
    rosenblatt: look({ skin: "#efc09c", hair: "#2a2430", glasses: 1, top: "#6a7396", suit: 1, tie: "#38a89f", pants: "#3b4568" }),
    turing: look({ skin: "#f0c8aa", hair: "#33262a", top: "#7c5a42", suit: 1, tie: "#3f6b4e", pants: "#51525f" }),
    langevin: look({ skin: "#efc4a2", hair: "#4a3a35", style: "quiff", stache: "#4a3a35", top: "#262c44", suit: 1, tie: "#8c7bd8", pants: "#262c44" }),
    bellman: look({ skin: "#eebf98", hair: "#8a8fa6", top: "#4a7fd0", tie: "#e2b567", pants: "#3a4366" }),
    lovelace: look({ skin: "#f3cfb6", hair: "#38262a", style: "bun", top: "#7c5bd0", gown: 1, belt: "#e2b567" }),
    johnson: look({ skin: "#eebf9c", hair: "#b9a68c", style: "wig", top: "#6d4a34", jabot: 1, pants: "#4a3a34", belt: "#4a3226" }),
    khayyam: look({ skin: "#d9a47c", hair: "#dfe3f2", hat: "turban", beard: "#e3e6f4", long: 1, top: "#2a8f8c", gown: 1, belt: "#e2b567" })
  };
  var SKINS = ["#f1cbb0", "#e3ab82", "#c98a62", "#9a6243", "#6f4330", "#eec39a"], HAIRS = ["#2a2230", "#4a3027", "#7a4a2c", "#c99852", "#1b1d2a", "#a8553a"];
  var TOPS = ["#38b8b0", "#4c8dff", "#a689fb", "#e2b567", "#e8798f", "#5fc492", "#d9deef", "#e68a5c"], STY = ["short", "long", "bun", "afro", "bob", "tail", "quiff", "short"];
  function student(i, extra) {
    var o = {
      skin: SKINS[(i * 5 + 1) % 6], hair: HAIRS[(i * 7 + 2) % 6], style: STY[(i * 3 + 1) % 8], top: TOPS[(i * 5 + 3) % 8],
      pants: ["#2c3760", "#3d3358", "#28505e", "#4a4458"][i % 4], shoes: i % 3 ? "#d9deef" : "#1a2038", pack: TOPS[(i * 3 + 6) % 8], sleeve: i % 2
    };
    if (i % 7 === 3) o.glasses = 1; if (i % 9 === 4) o.scarf = "#a689fb"; if (i % 8 === 6) { o.hat = "cap"; o.hatc = TOPS[(i + 2) % 8]; }
    if (i % 6 === 5) o.phones = "#e8798f";
    for (var k in extra || {}) o[k] = extra[k];
    return look(o);
  }

  /* ---------------------------------------------------------------- *
   *  Rooms: shells, furniture
   * ---------------------------------------------------------------- */
  var ROOMS = {}, ORDER = [], live = [], cast = [], T = 0;
  function room(id, sign, x, y, w, d, col, floorTex, wall, trim) {
    var r = { id: id, n: ORDER.length + 1, sign: sign, x: x, y: y, w: w, d: d, trim: trim };
    ROOMS[id] = r; ORDER.push(r); gx = x; gy = y; cid = r.n;
    var lx = w * 0.42, ly = d * 0.5, sx = Math.max(1, w / 120), i, j;
    for (i = 0; i < w; i++) for (j = 0; j < d; j++) {
      var c = floorTex(i, j), e = Math.min(i, j) - 4, q = Math.sqrt((i - lx) * (i - lx) / (sx * sx) + (j - ly) * (j - ly));
      var l = wall ? 1.42 - q / 118 : 1.08; l = Math.round((l + (dith(i, j) - 0.5) * 0.06) * 9) / 9;
      if (e < 3) l *= 0.66; else if (e < 7) l *= 0.84;
      P(i, j, 0, mul(c, l));
    }
    if (wall) {
      // back wall, panelled, with a lit skirting line
      box(0, 0, 0, w, 4, WALL, wall, {
        l: function (u, z) {
          var c = mul(wall, 0.78 + 0.32 * (1 - u / w));
          if (z === 3) return mix(trim, c, 0.25); if (z < 3) return mul(wall, 0.5);
          if (z > WALL - 2) return mul(c, 1.25); if (u % 30 === 0) return mul(c, 0.8); if (u % 30 === 1) return mul(c, 1.12);
          return c;
        }
      });
    }
    return r;
  }
  function sign(r, str, x, c) {                 // a lit shop sign standing on the wall
    gx = r.x; gy = r.y; cid = r.n;
    var w = width5(str), dk = mul(c, 0.55), bg = mix(INK, c, 0.1);
    box(x - 4, 1, WALL, w + 7, 3, 12, bg, {
      t: function () { return dk; }, l: function (u, z) { return z === 1 || z === 12 || u === 0 || u === w + 6 ? dk : bg; }
    });
    text5(sY(x, 4, WALL + 10, 0.6), str, 0, 0, c);
    r.sx = x; r.str = str;
  }
  function outerX(y0, y1, wall, trim) {         // solid outer wall on the far left
    gx = 0; gy = 0;
    box(0, y0, 0, 4, y1 - y0, WALL, wall, {
      r: function (v, z) {
        var c = mul(wall, 0.62 + 0.2 * v / (y1 - y0));
        if (z === 3) return mix(trim, c, 0.25); if (z < 3) return mul(wall, 0.42); if (z > WALL - 2) return mul(c, 1.3);
        if (v % 28 === 0) return mul(c, 0.8); return c;
      }
    });
  }
  function pane(x, y, len, axis, z0, z1, tint) { // tinted glass, composited after people
    for (var i = 0; i < len; i++) for (var z = z0; z <= z1; z++) {
      var X = axis === "x" ? x : x + i, Y = axis === "x" ? y + i : y, st = ((i + z * 2) % 46), a = st < 5 || (st > 8 && st < 11) ? 0.3 : 0.13;
      glass.push([(((X + Y) >> 1) - z + OY) * W + X - Y + OX, X + Y + z + 0.4, a, tint]);
    }
  }
  function glassWall(x, y0, len, tint) {        // partition between two rooms
    gx = 0; gy = 0;
    box(x, y0, 0, 3, len, 5, SLATE);
    pane(x + 3, y0 + 1, len - 1, "x", 6, 28, tint);
    box(x, y0 + 4, 28, 3, len - 4, 2, STEEL);
    for (var i = 26; i < len; i += 28) box(x, y0 + i, 5, 3, 3, 24, STEEL);
  }
  function rail(x, y, len, axis) {
    gx = 0; gy = 0;
    pane(x, y, len, axis, 1, 9, hex("#9fd8ff"));
    if (axis === "x") { box(x - 2, y, 10, 2, len, 2, STEEL); for (var i = 0; i < len; i += 40) box(x - 2, y + i, 0, 2, 2, 11, STEEL); }
    else { box(x, y - 2, 10, len, 2, 2, STEEL); for (var j = 0; j < len; j += 40) box(x + j, y - 2, 0, 2, 2, 11, STEEL); }
  }

  var BOOKS = ["#38b8b0", "#4c8dff", "#a689fb", "#e2b567", "#e8798f", "#d9deef", "#2f6ea8", "#6b4fb0"].map(hex);
  function books(u, z) {
    var row = z % 9; if (row === 0 || row === 1) return hex("#5a3c2c");
    var k = Math.floor(u / 2), hh = hash(k, (z / 9) | 0, 3); if (row > 6 + hh * 2.4) return hex("#23182a");
    return mul(BOOKS[(hh * 80 | 0) % 8], u % 2 ? 0.95 : 0.75);
  }
  function shelfX(y, len, h) { shadow(4, y, 12, len); box(4, y, 0, 7, len, h, WOOD, { r: books }); }
  function shelfY(x, len, h) { shadow(x, 4, len, 12); box(x, 4, 0, len, 7, h, WOOD, { l: books }); }
  function table(x, y, w, d, h, c) {
    shadow(x - 1, y, w + 3, d + 4);
    var l = mul(c, 0.7); box(x, y, 0, 2, 2, h, l); box(x + w - 2, y, 0, 2, 2, h, l); box(x, y + d - 2, 0, 2, 2, h, l); box(x + w - 2, y + d - 2, 0, 2, 2, h, l);
    box(x, y, h, w, d, 2, c);
  }
  function chair(x, y, dir, c) {
    shadow(x, y, 10, 10); c = c || BLUE;
    box(x, y, 0, 2, 2, 6, SLATE); box(x + 6, y + 6, 0, 2, 2, 6, SLATE); box(x + 6, y, 0, 2, 2, 6, SLATE); box(x, y + 6, 0, 2, 2, 6, SLATE); box(x, y, 6, 8, 8, 2, c);
    if (dir === "+x") box(x - 1, y, 6, 2, 8, 11, c); if (dir === "+y") box(x, y - 1, 6, 8, 2, 11, c);
  }
  function plant(x, y, s) {
    s = s || 1; blob(x, y, 6); cyl(x, y, 0, 5, 7, hex("#c9d2ec"), hex("#4a3630"));
    for (var i = 0; i < 26 * s; i++) { var a = rnd() * 6.28, q = rnd() * 6 * s; sphere(x + Math.cos(a) * q, y + Math.sin(a) * q, 11 + rnd() * 13 * s, 2, mul(LEAF, 0.7 + rnd() * 0.6)); }
  }
  function monitor(x, y, z, face, c) {          // face "l" looks down-left, "r" down-right
    box(x, y, z, 3, 3, 2, SLATE);
    function scr(u, k) { if (k < 2 || k > 9 || u < 1 || u > 11) return hex("#1a2240"); return (k % 2 && hash(u >> 1, k, x) > 0.35) ? c : NIGHT; }
    if (face === "l") box(x - 5, y, z + 2, 13, 2, 10, hex("#2a3560"), { l: scr }); else box(x, y - 5, z + 2, 2, 13, 10, hex("#2a3560"), { r: function (u, k) { return scr(12 - u, k); } });
  }
  function board(s, w, h, bg, fr) { rect(s, 0, 0, w, h, bg); frame(s, 0, 0, w, h, fr); }
  function put(o, x, y, dir, pose, extra) {     // register someone standing still
    var p = { o: o, x: x + gx, y: y + gy, z: 0, dir: dir, pose: pose || "w0", ph: cast.length * 5, n: cid };
    for (var k in extra || {}) p[k] = extra[k]; cast.push(p); return p;
  }
  function star(id, x, y, dir, pose, z) { return put(FAMOUS[id], x, y, dir, pose, { who: id, z: z || 0 }); }
  function walk(o, pts, sp) {                   // someone on a closed route: [x, y, wait]
    var seg = [], tot = 0, i;
    for (i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length], l = (Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1])) / sp;
      if (a[2]) { seg.push({ t: tot, a: a, b: a, l: a[2], d: a[3] || "+y", w: 1 }); tot += a[2]; }
      if (l < 0.5) continue;
      seg.push({ t: tot, a: a, b: b, l: l, d: b[0] > a[0] ? "+x" : b[0] < a[0] ? "-x" : b[1] > a[1] ? "+y" : "-y" }); tot += l;
    }
    cast.push({ o: o, seg: seg, tot: tot, off: rnd() * tot, x: 0, y: 0, z: 0, dir: "+x", pose: "w0", ph: 0 });
  }
  function anim(r, fn) { live.push([r, fn]); }

  function planks(a, b, n) { a = hex(a); b = hex(b); n = n || 10; return function (i, j) { var k = (j / n) | 0; return j % n === 0 || (i + k * 37) % 48 === 0 ? mul(b, 0.82) : mix(a, b, hash(k, ((i + k * 37) / 48) | 0, 1)); }; }
  function checks(a, b, n) { a = hex(a); b = hex(b); return function (i, j) { return (((i / n) | 0) + ((j / n) | 0)) & 1 ? a : b; }; }
  function tiles(a, l, n) { a = hex(a); l = hex(l); return function (i, j) { return i % n === 0 || j % n === 0 ? l : mul(a, 0.96 + 0.08 * hash((i / n) | 0, (j / n) | 0, 5)); }; }

  /* ================================================================ *
   *  Build the floor
   * ================================================================ */
  // ---- corridors first, so rooms sit on top
  var hallTex = tiles("#3a4674", "#2c3660", 16);
  var OT = room("optimal-transport", "", 0, HALL_1, FX, ROW_B - HALL_1, 0, function (i, j) {
    if (j === 2 || j === 61) return GOLD; return hallTex(i, j);
  });
  (function () { gx = 0; gy = HALL_2; cid = 0; for (var i = 0; i < FX; i++) for (var j = 0; j < ROW_C - HALL_2; j++) P(i, j, 0, mul(hallTex(i, j), j === 1 ? 1.5 : 0.95)); })();

  /* ---- 1 · Calculus ------------------------------------------------ */
  var r = room("calculus", "CALCULUS", 0, ROW_A, RW, ROOM_D, 0, planks("#37548f", "#2e477d"), hex("#4d72bd"), CYAN);
  outerX(ROW_A, HALL_1, hex("#4d72bd"), CYAN);
  sign(r, "CALCULUS", 12, CYAN);
  (function (r) {
    gx = r.x; gy = r.y;
    board(sY(16, 5, 30, 0.8), 74, 23, hex("#16323a"), WOOD);
    shelfX(18, 36, 28); shelfX(58, 30, 20);
    var bm = bitmap("∫", "italic 700 30px Georgia, serif"); stamp(sX(96, 5, 33), bm, 0, 1, GOLD);
    plant(106, 14); chair(68, 92, "+x", VIOLET); table(82, 86, 14, 18, 9, hex("#c79a6b"));
    shadow(22, 50, 70, 24); box(22, 50, 0, 68, 18, 2, hex("#c9d2ec"));
    star("leibniz", 100, 44, "+y", "w0");
    put(student(1), 40, 88, "-y", "w0"); put(student(4), 56, 94, "-y", "up"); put(student(8), 74, 97, "+x", "type");
    var f = function (u) { return 13 + 9 * Math.sin(u / 9 - 0.6) + u * 0.09; };
    anim(r, function () {
      var c = (T / 26 | 0) % 5, n = [4, 8, 16, 32, 64][c], w = 64 / n, i, u;
      for (i = 0; i < n; i++) { var h = f((i + 0.5) * w); box(24 + i * w, 53, 2, w, 11, h, mix(CYAN, BLUE, i / n), n > 16 ? { b: 0.01 * i } : 0); }
      for (u = 0; u < 64; u++) { P(24 + u, 65, 3 + Math.round(f(u)), GOLD, 2); P(24 + u, 65, 4 + Math.round(f(u)), GOLD, 2); }
      // moving tangent on the blackboard
      var s = sY(18, 5, 28, 1.2), g = function (q) { return 10 - 7 * Math.sin(q / 10) - q * 0.03; }, a = 34 + 28 * Math.sin(T / 28), m = g(a + 0.5) - g(a - 0.5);
      for (u = 0; u < 70; u++) s(u, Math.round(g(u)), WHITE);
      for (u = -13; u <= 13; u++) { var v = Math.round(g(a) + m * u); if (v > -1 && v < 19) s(Math.round(a + u), v, GOLD); }
      rect(s, Math.round(a) - 1, Math.round(g(a)) - 1, 3, 3, CYAN);
    });
  })(r);

  /* ---- 2 · Linear algebra ------------------------------------------ */
  r = room("linear-algebra", "LINEAR ALGEBRA", RW, ROW_A, RW, ROOM_D, 0, tiles("#262f63", "#34407c", 10), hex("#4a56a8"), BLUE);
  sign(r, "LINEAR ALGEBRA", 10, hex("#8ab4ff"));
  glassWall(RW, ROW_A, ROOM_D, hex("#8fc8ff"));
  (function (r) {
    gx = r.x; gy = r.y;
    board(sY(8, 5, 30, 0.8), 40, 21, NIGHT, STEEL); var eig = bitmap("Av=λv", "italic 600 12px Georgia, serif"); board(sY(53, 5, 29, 0.8), eig.w + 8, eig.h + 8, PAPER, SLATE);
    stamp(sY(57, 5, 25, 1), eig, 0, 0, hex("#24306a"));
    plant(12, 100, 0.8); plant(108, 14, 0.8);
    star("cayley", 14, 62, "+x", "up"); put(student(2), 104, 40, "-x", "w0"); put(student(11), 104, 56, "-x", "up");
    var rider = student(6, { hat: "cap" });
    anim(r, function () {
      var ph = (Math.sin(T / 22) + 1) / 2, a = 1 + ph, b = ph * 1, c = ph * 1, d = 1 + ph * 0.4, k, cx = 44, cy = 44, U = 11;
      function m(x, y) { return [cx + (a * x + b * y) * U, cy + (c * x + d * y) * U]; }
      function seg(p, q, col, th) { line3(p[0], p[1], 0, q[0], q[1], 0, col, 1, th); }
      function clip(p, q, col) { // keep the lattice on the floor of this room
        for (var t = 0, n = 34, prev = null; t <= n; t++) {
          var x = p[0] + (q[0] - p[0]) * t / n, y = p[1] + (q[1] - p[1]) * t / n, ok = x > 8 && y > 14 && x < 112 && y < 108;
          if (ok && prev) seg(prev, [x, y], col); prev = ok ? [x, y] : null;
        }
      }
      for (k = -5; k <= 5; k++) { clip(m(k, -5), m(k, 5), hex("#6d7fe0")); clip(m(-5, k), m(5, k), hex("#5564bd")); }
      // image of the unit square, scaled up
      for (var i = 0; i < 40; i++) for (var j = 0; j < 40; j++) { var q = m(i / 20, j / 20), qx = Math.round(q[0]), qy = Math.round(q[1]); if (dith(qx, qy)) P(qx, qy, 0, VIOLET, 0.8); }
      var e1 = m(2, 0), e2 = m(0, 2);
      [[e1, CYAN], [e2, GOLD]].forEach(function (q) { line3(cx, cy, 0, q[0][0], q[0][1], 0, q[1], 3, 1); line3(cx, cy, 1, q[0][0], q[0][1], 1, q[1], 3); }); sphere(e2[0], e2[1], 3, 3, GOLD); sphere(cx, cy, 2, 2, WHITE);
      person(rider, e1[0], e1[1], 1, "+y", "up");
      var s = sY(10, 5, 28, 1.2), n = function (v) { return v.toFixed(1); };
      text3(s, n(a), 9, 3, CYAN); text3(s, n(b), 23, 3, GOLD); text3(s, n(c), 9, 11, CYAN); text3(s, n(d), 23, 11, GOLD);
      line(s, 5, 1, 5, 17, WHITE); line(s, 5, 1, 7, 1, WHITE); line(s, 5, 17, 7, 17, WHITE); line(s, 36, 1, 36, 17, WHITE); line(s, 34, 1, 36, 1, WHITE); line(s, 34, 17, 36, 17, WHITE);
    });
  })(r);

  /* ---- 3 · Probability --------------------------------------------- */
  r = room("probability", "PROBABILITY", RW * 2, ROW_A, RW, ROOM_D, 0, checks("#453a7e", "#3a3069", 14), hex("#6a58b8"), VIOLET);
  sign(r, "PROBABILITY", 12, VIOLET);
  glassWall(RW * 2, ROW_A, ROOM_D, hex("#c4b4ff"));
  (function (r) {
    gx = r.x; gy = r.y;
    shadow(12, 30, 64, 14); box(12, 28, 0, 62, 8, 3, WOOD); box(12, 30, 3, 3, 3, 46, WOOD); box(71, 30, 3, 3, 3, 46, WOOD); box(12, 30, 48, 62, 3, 2, GOLD);
    rect(sY(15, 32, 48, 0.2), 0, 0, 56, 45, hex("#141b3c"));
    function pips(n) { return function (u, v) { u = (u / 4) | 0; v = ((v - 1) / 4) | 0; var c = u === 1 && v === 1, d = (u === 0 && v === 0) || (u === 2 && v === 2), e = (u === 0 && v === 2) || (u === 2 && v === 0), f = v === 1 && u !== 1; return (n % 2 && c) || (n > 1 && d) || (n > 3 && e) || (n === 6 && f) ? INK : 0; }; }
    shadow(80, 78, 16, 16); box(82, 78, 0, 13, 13, 13, WHITE, { t: pips(5), l: pips(3), r: pips(6) });
    board(sY(82, 5, 29, 0.8), 32, 19, NIGHT, VIOLET); var i; for (i = 0; i < 28; i++) { var hh = 14 * Math.exp(-(i - 14) * (i - 14) / 44); rect(sY(84, 5, 27, 1), i, 15 - Math.round(hh), 1, Math.round(hh) + 1, i > 7 && i < 21 ? CYAN : BLUE); }
    star("kolmogorov", 90, 42, "-x", "w0"); put(student(3), 34, 62, "-y", "up"); put(student(9), 52, 66, "-y", "w0");
    var tosser = put(student(5), 26, 92, "+x", "up"), rollers = student(12); put(rollers, 66, 98, "+x", "w0");
    var paths = [], bins = [], q; for (q = 0; q < 90; q++) { var row = []; for (i = 0; i < 9; i++) row.push(rnd() < 0.5 ? 0 : 1); paths.push(row); }
    anim(r, function () {
      var s = sY(15, 33, 48, 0.6), R0, k, every = 8, step = 3, cyc = 90 * every + 60, t = T % cyc;
      for (R0 = 0; R0 < 9; R0++) for (k = 0; k <= R0; k++) s(28 + (2 * k - R0) * 3, 5 + R0 * 3, STEEL);
      bins = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (k = 0; k < 90; k++) {
        var age = t - k * every; if (age < 0) break;
        var st = Math.min(9, Math.floor(age / step)), pos = 0; for (i = 0; i < st; i++) pos += paths[k][i];
        if (st >= 9) bins[pos]++; else { var u = 28 + (2 * pos - st) * 3 - (paths[k][st] ? -1 : 1), v = 3 + st * 3 + (age % step); rect(s, u, v - 1, 2, 2, GOLD); }
      }
      for (k = 0; k < 10; k++) { var h = Math.min(15, Math.round(bins[k] * 0.62)); rect(s, 28 + (2 * k - 9) * 3 - 2, 45 - h, 5, h, mix(CYAN, VIOLET, k / 9)); }
      var a = (T % 22) / 22, z = 26 + 60 * a * (1 - a); sphere(38, 88, z, 2 + ((T >> 1) & 1), GOLD); tosser.pose = a < 0.12 || a > 0.9 ? "up" : "w0";
      var hop = Math.abs(Math.sin(T / 9)) * 9 | 0, n = 1 + ((T / 28) | 0) % 6; blob(60, 82, 6); box(55, 77, hop, 13, 13, 13, GOLD, { t: pips(n), l: pips(7 - n > 3 ? 2 : 4), r: pips(n > 3 ? 1 : 5) });
    });
  })(r);

  /* ---- 4 · Stochastic calculus ------------------------------------- */
  r = room("stochastics", "STOCHASTICS", RW * 3, ROW_A, RW, ROOM_D, 0, function (i, j) {
    var k = (j / 7) | 0, o = (k & 1) * 6; if (j % 7 === 0 || (i + o) % 12 === 0) return hex("#121a3c"); return mul(hex("#233063"), 0.85 + 0.3 * hash(((i + o) / 12) | 0, k, 2));
  }, hex("#2c3c7c"), GOLD);
  sign(r, "STOCHASTICS", 12, GOLD);
  glassWall(RW * 3, ROW_A, ROOM_D, hex("#8fc8ff"));
  (function (r) {
    gx = r.x; gy = r.y; var i, j;
    for (i = 6; i < 70; i++) for (j = 12; j < 76; j++) { var q = Math.sqrt((i - 34) * (i - 34) + (j - 44) * (j - 44)); if (q < 30) { var k = (((i + gx + j + gy) >> 1) + OY) * W + i + gx - j - gy + OX; C[k] = mix(C[k], GOLD, (q < 14 ? 0.34 : q < 22 ? 0.22 : 0.11) * (dith(i, j) ? 1 : 0.8)); } }
    cyl(34, 40, 0, 4, 3, SLATE); cyl(34, 40, 3, 1, 34, STEEL); sphere(34, 40, 42, 5, hex("#ffe3a3")); box(31, 37, 47, 7, 7, 2, SLATE);
    board(sY(48, 5, 32, 0.8), 66, 26, hex("#0b1130"), STEEL);
    shadow(88, 60, 18, 26); box(88, 60, 0, 14, 24, 7, WOOD); pane(gx + 102, gy + 61, 23, "x", 8, 24, CYAN); pane(gx + 89, gy + 84, 14, "y", 8, 24, CYAN); box(88, 60, 24, 14, 24, 1, STEEL, { t: function (u, v) { return u > 1 && v > 1 && u < 12 && v < 22 ? hex("#2f7f9f") : 0; } });
    star("ito", 62, 26, "+y", "w0"); put(student(7), 18, 98, "+x", "sit", { z: 1 }); box(12, 92, 0, 10, 14, 6, WOOD);
    var P0 = [], x = 50, y = 72, n = 620; for (i = 0; i < n; i++) { x += rndn() * 2.6; y += rndn() * 2.6; if (x < 14) x = 28 - x; if (x > 84) x = 168 - x; if (y < 52) y = 104 - y; if (y > 106) y = 212 - y; P0.push([x, y]); }
    var paths = []; for (j = 0; j < 7; j++) { var p = [], v = 0; for (i = 0; i < 62; i++) { p.push(v); v += 0.06 + rndn() * 0.95; } paths.push(p); }
    var drunk = student(10, { style: "short", top: "#e68a5c" }), fish = []; for (i = 0; i < 9; i++) fish.push([rnd() * 6, rnd() * 6, rnd() * 6]);
    anim(r, function () {
      var t = (T >> 1) % n, len = 130, a, b, i;
      for (i = Math.max(1, t - len); i <= t; i++) { a = P0[i - 1]; b = P0[i]; line3(a[0], a[1], 0, b[0], b[1], 0, mix(hex("#3b2f6a"), i > t - 40 ? GOLD : VIOLET, 1 - (t - i) / len), 1); }
      person(drunk, P0[t][0], P0[t][1], 0, P0[t][0] > P0[Math.max(0, t - 3)][0] ? "+x" : "+y", (T >> 2) & 1 ? "w1" : "w3");
      var s = sY(50, 5, 30, 1.2), m = Math.min(62, (T % 110)), cols = [CYAN, BLUE, VIOLET, ROSE, hex("#7fd0ff"), hex("#c4b4ff"), LEAF];
      for (i = 0; i < 62; i += 4) s(i, 12 - Math.round(i * 0.06), SLATE);
      paths.forEach(function (p, k) { for (var u = 1; u < m; u++) line(s, u - 1, Math.max(0, Math.min(21, Math.round(12 - p[u - 1]))), u, Math.max(0, Math.min(21, Math.round(12 - p[u]))), cols[k]); });
      fish.forEach(function (f, k) { sphere(95 + 4 * Math.sin(f[0] + T / 7 + 2 * Math.sin(T / 5 + k)), 72 + 9 * Math.sin(f[1] + T / 11 + Math.sin(T / 3 + k)), 16 + 5 * Math.sin(f[2] + T / 9), 1, k % 2 ? WHITE : GOLD); });
    });
  })(r);

  /* ---- 5 · Geometry ------------------------------------------------ */
  r = room("geometry", "GEOMETRY", RW * 4, ROW_A, RW, ROOM_D, 0, function (i, j) {
    var a = (i / 14) | 0, b = (j / 14) | 0, t = (i % 14) + (j % 14) > 13; return i % 14 === 0 || j % 14 === 0 ? hex("#1b4c5c") : mul(hex("#2a6b7c"), t ? 1.05 : 0.86 + 0.06 * ((a + b) & 1));
  }, hex("#3c8a98"), CYAN);
  sign(r, "GEOMETRY", 12, CYAN);
  glassWall(RW * 4, ROW_A, ROOM_D, hex("#9af0e8"));
  (function (r) {
    gx = r.x; gy = r.y; var i;
    blob(60, 46, 17); cyl(60, 46, 0, 13, 4, hex("#dfe6fa")); cyl(60, 46, 4, 9, 6, hex("#c2cdec"));
    board(sY(76, 5, 30, 0.8), 36, 22, NIGHT, CYAN);
    var s = sY(78, 5, 28, 1), k; for (k = 0; k < 64; k++) { var a = k / 64 * 6.283; s(16 + Math.round(9 * Math.cos(a)), 9 + Math.round(9 * Math.sin(a)), STEEL); if (Math.sin(a) > 0 || k % 2) s(16 + Math.round(9 * Math.cos(a)), 9 + Math.round(3 * Math.sin(a)), SLATE); }
    for (k = 0; k <= 10; k++) { s(16 + Math.round(k * 0.62), 0 + k, GOLD); s(16 - Math.round(k * 0.62), 0 + k, GOLD); s(10 + Math.round(k * 1.2), 11 + (k > 2 && k < 8 ? 1 : 0), GOLD); }
    shelfX(20, 26, 24); table(80, 72, 22, 14, 10, hex("#d8c3a0"));
    // a mug and the doughnut it secretly is
    cyl(86, 78, 12, 4, 7, ROSE, hex("#5a3324")); for (i = 0; i < 20; i++) { var q = i / 20 * 6.283; raw(86 + gx - 78 - gy + OX + 5 + Math.round(2.4 * Math.cos(q)), ((164 + gx + gy) >> 1) + OY - 15 + Math.round(2.6 * Math.sin(q)), 164 + gx + gy + 22, ROSE); }
    // paper on the floor
    [[20, 84, 26, 20], [38, 70, 20, 16]].forEach(function (p, m) { for (var a = 0; a < p[2]; a++) for (var b = 0; b < p[3]; b++) P(p[0] + a, p[1] + b, 0, a === 0 || b === 0 ? hex("#b9c2de") : PAPER, 0.3 + m * 0.05); });
    for (i = 0; i < 90; i++) { var t = i / 90 * 6.283; P(Math.round(33 + 8 * Math.cos(t) + 2 * Math.cos(2 * t)), Math.round(94 + 5 * Math.sin(t)), 0, BLUE, 0.6); P(Math.round(48 + 6 * Math.sin(t)), Math.round(78 + 4 * Math.sin(2 * t)), 0, VIOLET, 0.6); }
    star("mirzakhani", 28, 80, "+y", "sit", 0); star("khayyam", 24, 56, "+x", "w0"); put(student(13), 92, 40, "-x", "up"); put(student(14), 70, 92, "-x", "w0"); plant(110, 100, 0.9);
    var A = [], B = []; for (i = 0; i < 110; i++) A.push([Math.cos(i / 110 * 6.2832), Math.sin(i / 110 * 6.2832)]); for (i = 0; i < 44; i++) B.push([Math.cos(i / 44 * 6.2832), Math.sin(i / 44 * 6.2832)]);
    anim(r, function () {
      var a = T / 26, b = 0.95 + 0.35 * Math.sin(T / 40), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), X = 60 + gx, Y = 46 + gy, cx = X - Y + OX, cy = ((X + Y) >> 1) + OY - 36, i, j;
      for (i = 0; i < 110; i++) for (j = 0; j < 44; j++) {
        var rr = 17 + 7.4 * B[j][0], x = rr * A[i][0], y = rr * A[i][1], z = 7.4 * B[j][1], nx = B[j][0] * A[i][0], ny = B[j][0] * A[i][1], nz = B[j][1];
        var y1 = y * cb - z * sb, z1 = y * sb + z * cb, x2 = x * ca - y1 * sa, y2 = x * sa + y1 * ca, my = ny * cb - nz * sb, mz = ny * sb + nz * cb, m2 = nx * sa + my * ca, l = 0.5 + 0.35 * mz - 0.3 * (nx * ca - my * sa) + 0.3 * m2;
        var band = ((i / 11) | 0) & 1 ? ring(i / 110) : mul(ring(i / 110), 0.78); if (j % 11 === 0) band = WHITE;
        raw(cx + Math.round(x2), cy + Math.round(y2 * 0.45 - z1 * 0.9), X + Y + 36 + y2 + z1 * 0.4, mul(band, l > 1 ? 1.2 : l > 0.7 ? 1 : l > 0.4 ? 0.74 : 0.5));
      }
    });
  })(r);

  /* ---- Hall · Optimal transport ------------------------------------ */
  (function (r) {
    gx = r.x; gy = r.y; cid = r.n; r.sc = GOLD;
    text5(sF(196, 5, 0, 0.5), "OPTIMAL TRANSPORT", 0, 0, hex("#a88b58"), 2);
    var A = [1, 2, 4, 5, 4, 2, 1], B = [3, 4, 2, 1, 2, 4, 3], src = [], dst = [], i, k, n = 19, bw = 11;
    A.forEach(function (c, q) { for (k = 0; k < c; k++) src.push([40 + q * bw, k]); }); B.forEach(function (c, q) { for (k = 0; k < c; k++) dst.push([474 + q * bw, k]); });
    shadow(38, 10, 82, 18, 0.7); shadow(472, 10, 82, 18, 0.7);
    star("monge", 158, 24, "+x", "up"); put(student(15), 438, 24, "+x", "w0");
    var gap = 40, tau = 170, cyc = n * gap + tau * 2 + 60;
    // monotone coupling: the k-th box from the left goes to the k-th place from the left
    anim(r, function () {
      var t = T % (cyc * 2), rev = t >= cyc; if (rev) t -= cyc;
      var S = rev ? dst : src, E = rev ? src : dst, left = S.slice(), hs = {}, he = {}, k;
      for (k = 0; k < n; k++) {
        var j = rev ? k : n - 1 - k, t0 = k * gap, a = t - t0, s = S[j], e = E[j];
        // take from the top of a column, add to the top of a column
        if (a < 0) hs[s[0]] = (hs[s[0]] || 0) + 1; else if (a >= tau) he[e[0]] = (he[e[0]] || 0) + 1;
        if (a >= 0 && a < tau * 2) {
          var loaded = a < tau, f = loaded ? a / tau : 2 - a / tau, x = s[0] + (e[0] - s[0]) * f, z = (loaded ? 24 : 40) + 14 * Math.min(1, Math.sin(Math.PI * Math.min(1, Math.max(0, f))) * 3) - (loaded ? 0 : 6), y = 13;
          blob(x + 5, y + 5, 4, 0.72); if (loaded) box(x, y, z - 9, 10, 10, 8, mix(CYAN, VIOLET, j / n));
          box(x + 2, y + 2, z, 6, 6, 3, WHITE); var w = T & 1; [[-1, -1], [8, -1], [-1, 8], [8, 8]].forEach(function (q) { box(x + q[0] + 1, y + q[1] + 1, z + 3, 1, 1, 1, SLATE); line3(x + q[0] - (w ? 3 : 0), y + q[1] + (w ? 0 : 3), z + 5, x + q[0] + 3 + (w ? 1 : 0), y + q[1] + (w ? 3 : 0), z + 5, STEEL, 2); });
        }
      }
      [hs, he].forEach(function (h, side) { for (var x in h) for (var q = 0; q < h[x]; q++) { var near = side === 0 ? !rev : rev, base = near ? 40 : 474; box(+x, 13, q * 8, 10, 10, 8, mix(near ? CYAN : BLUE, near ? BLUE : VIOLET, (x - base) / 77)); } });
    });
  })(OT);

  /* ---- 6 · Machine learning ---------------------------------------- */
  r = room("machine-learning", "MACHINE LEARNING", 0, ROW_B, RW, ROOM_D, 0, tiles("#352f6b", "#443d82", 12), hex("#5d51b0"), VIOLET);
  outerX(ROW_B, HALL_2, hex("#5d51b0"), VIOLET); outerX(HALL_1, ROW_B, hex("#46548c"), GOLD); outerX(HALL_2, ROW_C, hex("#46548c"), CYAN);
  gx = r.x; gy = r.y; cid = r.n;
  sign(r, "MACHINE LEARNING", 10, hex("#c4b4ff"));
  (function (r) {
    gx = r.x; gy = r.y; var i, pts = [], a, b;
    board(sY(12, 5, 31, 0.8), 42, 25, NIGHT, VIOLET);
    // first place
    blob(106, 16, 8); box(100, 10, 0, 12, 12, 14, hex("#dfe6fa"), { l: function (u, z) { return z > 5 && z < 11 && u > 3 && u < 7 ? (u === 4 && z < 10 && z > 6 ? 0 : (u === 5 || z === 6) ? INK : 0) : 0; } }); cyl(106, 16, 14, 3, 2, GOLD); cyl(106, 16, 16, 1, 4, GOLD); cyl(106, 16, 19, 5, 7, GOLD, hex("#9a7434"));
    // a decision tree, potted
    blob(20, 30, 7); cyl(20, 30, 0, 6, 8, hex("#c9d2ec"), hex("#4a3630")); line3(20, 30, 8, 20, 30, 18, WOOD, 4, 1);
    [[20, 30, 18, 12, 38, 27], [20, 30, 18, 28, 22, 27], [12, 38, 27, 6, 44, 35], [12, 38, 27, 18, 32, 36], [28, 22, 27, 24, 26, 36], [28, 22, 27, 35, 15, 35]].forEach(function (q, k) { line3(q[0], q[1], q[2], q[3], q[4], q[5], WOOD, 4, 1); if (k > 1) sphere(q[3], q[4], q[5] + 2, 4, k % 2 ? CYAN : VIOLET); else sphere(q[3], q[4], q[5], 2, WHITE); }); sphere(20, 30, 18, 2, WHITE);
    while (pts.length < 34) { a = 18 + rnd() * 74; b = 48 + rnd() * 56; var m = (a - 56) * 0.75 - (b - 76) * 0.66; if (Math.abs(m) > 8 && pts.every(function (p) { return (p[0] - a) * (p[0] - a) + (p[1] - b) * (p[1] - b) > 80; })) pts.push([a, b, m > 0]); else if (rnd() < 0.002) break; }
    star("rosenblatt", 104, 62, "-x", "up"); put(student(16), 70, 24, "+y", "w0"); put(student(17), 104, 100, "-x", "w0");
    var cl = [], cc = [[9, 6], [30, 9], [17, 18]]; for (i = 0; i < 42; i++) { var g = i % 3; cl.push([cc[g][0] + rndn() * 3, cc[g][1] + rndn() * 2]); }
    anim(r, function () {
      // the boundary swings until nothing is on the wrong side
      var t = T % 150, k = Math.min(1, t / 95), e = 1 - Math.pow(1 - k, 3), th = -0.72 + 2.2 * (1 - e) * Math.cos(k * 5), nx = Math.cos(th), ny = Math.sin(th), bias = 14 * (1 - e) * Math.sin(k * 7), cx = 56 + nx * bias, cy = 76 + ny * bias, wrong = 0;
      pts.forEach(function (p) { var s = (p[0] - cx) * nx + (p[1] - cy) * ny > 0, bad = s !== p[2]; if (bad) wrong++; blob(p[0], p[1], 3, 0.65); sphere(p[0], p[1], 4 + (bad && (T >> 1) & 1 ? 3 : 0), 4, bad ? GOLD : p[2] ? CYAN : VIOLET); });
      function edge(off, z, c) { var L = 44, x0 = cx + nx * off - ny * L, y0 = cy + ny * off + nx * L, x1 = cx + nx * off + ny * L, y1 = cy + ny * off - nx * L, n = 60, prev = null; for (var i = 0; i <= n; i++) { var x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n, ok = x > 10 && x < 100 && y > 42 && y < 109; if (ok && prev && (!off || i % 4 < 2)) line3(prev[0], prev[1], z, x, y, z, c, 1.5); prev = ok ? [x, y] : null; } }
      edge(0, 0, WHITE); edge(0, 1, WHITE); edge(0, 9, wrong ? GOLD : CYAN); edge(0, 10, wrong ? GOLD : CYAN); if (!wrong) { edge(8, 0, STEEL); edge(-8, 0, STEEL); }
      var s = sY(14, 5, 29, 1.2), q = Math.min(1, (T % 120) / 80), st = [[20, 3], [23, 16], [6, 18]].map(function (z, j) { return [z[0] + (cc[j === 0 ? 1 : j === 1 ? 2 : 0][0] - z[0]) * q, z[1] + (cc[j === 0 ? 1 : j === 1 ? 2 : 0][1] - z[1]) * q]; }), col = [CYAN, VIOLET, ROSE];
      cl.forEach(function (p) { var bi = 0, bd = 1e9; st.forEach(function (c, j) { var d = (c[0] - p[0]) * (c[0] - p[0]) + (c[1] - p[1]) * (c[1] - p[1]); if (d < bd) { bd = d; bi = j; } }); s(Math.max(0, Math.min(37, Math.round(p[0]))), Math.max(0, Math.min(20, Math.round(p[1]))), col[bi]); });
      st.forEach(function (c) { var u = Math.round(c[0]), v = Math.round(c[1]); s(u, v, WHITE); s(u - 1, v, WHITE); s(u + 1, v, WHITE); s(u, v - 1, WHITE); s(u, v + 1, WHITE); });
    });
  })(r);

  /* ---- 7 · Deep learning ------------------------------------------- */
  r = room("deep-learning", "DEEP LEARNING", RW, ROW_B, RW, ROOM_D, 0, tiles("#283a72", "#32468a", 16), hex("#3f5fb4"), BLUE);
  sign(r, "DEEP LEARNING", 12, hex("#8ab4ff"));
  glassWall(RW, ROW_B, ROOM_D, hex("#c4b4ff"));
  (function (r) {
    gx = r.x; gy = r.y; var i, j, z, TX = 22, TY = 32, TW = 62, TD = 56;
    board(sY(14, 5, 32, 0.8), 60, 27, NIGHT, BLUE);
    function h(u, v) { return Math.max(2, 23 - 17 * Math.exp(-((u - 42) * (u - 42) + (v - 38) * (v - 38)) / 260) - 9 * Math.exp(-((u - 14) * (u - 14) + (v - 12) * (v - 12)) / 90) + 3.4 * Math.sin(u / 8) * Math.cos(v / 9)); }
    var ramp = [hex("#2a2f86"), hex("#3557c9"), hex("#3f8ee8"), CYAN, hex("#9be5a0"), GOLD, hex("#f0d9a2")];
    shadow(TX - 2, TY, TW + 8, TD + 8);
    for (i = 0; i < TW; i++) for (j = 0; j < TD; j++) {
      var q = h(i, j), Z = Math.round(q), c = ramp[Math.min(6, Math.max(0, (q / 4.4) | 0))], sl = (h(i + 1, j) - h(i - 1, j)) - (h(i, j + 1) - h(i, j - 1)), f = 1 + Math.max(-0.3, Math.min(0.3, sl * 0.22));
      if (((q / 2.2) | 0) !== ((h(i + 1, j + 1) / 2.2) | 0)) f *= 1.28;
      for (z = (i === TW - 1 || j === TD - 1) ? 0 : Math.max(0, Z - 5); z <= Z; z++) P(TX + i, TY + j, z, z === Z ? mul(c, f) : (i === TW - 1 || j === TD - 1) ? mul(c, i === TW - 1 ? 0.5 : 0.68) : mul(c, 0.8), 0.2);
    }
    // rack of GPUs
    shadow(4, 60, 16, 30); box(5, 58, 0, 11, 26, 30, hex("#222b52"), { r: function (u, k) { if (k % 6 === 0) return hex("#3d4a80"); if (k % 6 === 3 && u % 4 === 1) return hash(u, k, 9) > 0.4 ? CYAN : GOLD; return 0; } });
    table(88, 84, 14, 20, 10, hex("#c79a6b")); monitor(98, 94, 12, "r", CYAN);
    put(student(18), 84, 98, "+x", "type", { z: 1 }); box(79, 93, 0, 8, 8, 7, SLATE);
    put(student(19, { hat: "cap", hatc: "#e2b567" }), 30, 82, "+x", "up", { z: Math.round(h(8, 50)) }); put(student(20), 98, 30, "-x", "w0"); plant(108, 14, 0.8);
    function descend(u, v) { var path = [], du = 0, dv = 0; for (var i = 0; i < 110; i++) { path.push([u, v]); du = du * 0.86 - 0.34 * (h(u + 1, v) - h(u - 1, v)); dv = dv * 0.86 - 0.34 * (h(u, v + 1) - h(u, v - 1)); u = Math.max(2, Math.min(TW - 4, u + du)); v = Math.max(2, Math.min(TD - 4, v + dv)); } return path; }
    var runs = [[descend(6, 24), ROSE], [descend(57, 8), WHITE]];
    var lay = [3, 5, 5, 4, 2], nodes = []; lay.forEach(function (n, a) { for (var b = 0; b < n; b++) nodes.push([6 + a * 11, 11 + Math.round((b - (n - 1) / 2) * 5), a]); });
    anim(r, function () {
      var t = Math.min(109, (T % 150)), k; runs.forEach(function (R) {
        var path = R[0]; for (k = 1; k <= t; k++) { var a = path[k - 1], b = path[k]; line3(TX + a[0], TY + a[1], h(a[0], a[1]) + 1, TX + b[0], TY + b[1], h(b[0], b[1]) + 1, R[1], 2); }
        var p = path[t]; sphere(TX + p[0], TY + p[1], Math.round(h(p[0], p[1])) + 5, 4, R[1]);
      });
      var s = sY(16, 5, 30, 1.2), wv = (T / 5) % 7;
      nodes.forEach(function (n) { nodes.forEach(function (m) { if (m[2] === n[2] + 1) line(s, n[0], n[1], m[0], m[1], Math.abs(wv - n[2]) < 0.8 && hash(n[1], m[1], T >> 3) > 0.5 ? CYAN : hex("#26346a")); }); });
      nodes.forEach(function (n) { rect(s, n[0] - 1, n[1] - 1, 3, 3, Math.abs(wv - n[2]) < 0.9 ? WHITE : BLUE); });
      if ((T >> 2) & 1) for (k = 0; k < 4; k++) P(16, 60 + 6 * k, 9 + 6 * ((k + (T >> 3)) % 3), WHITE, 1);
    });
  })(r);

  /* ---- 8 · Transformers -------------------------------------------- */
  r = room("transformers", "TRANSFORMERS", RW * 2, ROW_B, RW, ROOM_D, 0, planks("#573568", "#4a2c5b", 8), hex("#7a4aa4"), ROSE);
  sign(r, "TRANSFORMERS", 12, hex("#ff9fb2"));
  glassWall(RW * 2, ROW_B, ROOM_D, hex("#c4b4ff"));
  (function (r) {
    gx = r.x; gy = r.y; var i, words = ["THE", "CAT", "SAT", "ON", "THE", "MAT"], TWD = 14;
    // stage curtain
    for (i = 6; i < 66; i++) for (var z = 5; z < 33; z++) P(i, 5, z, mul(hex("#b8486a"), 0.72 + 0.28 * Math.sin(i * 0.9) + (z > 29 ? 0.2 : 0)), 0.5);
    board(sY(72, 5, 32, 0.8), 30, 27, NIGHT, ROSE);
    shadow(6, 44, 92, 22); box(6, 42, 0, 90, 20, 4, hex("#8a5a3e"));
    star("turing", 100, 84, "-y", "w0"); [[24, 84, 21], [44, 88, 22], [64, 84, 23], [34, 100, 24], [56, 102, 25]].forEach(function (q) { chair(q[0] - 4, q[1] - 4, "", VIOLET); put(student(q[2]), q[0], q[1], "-y", "sit", { z: 1 }); });
    var W8 = [[8, 2, 1, 1, 1, 1], [3, 7, 3, 1, 1, 2], [1, 8, 4, 2, 1, 5], [1, 1, 6, 4, 2, 5], [1, 1, 1, 2, 5, 7], [1, 3, 5, 4, 3, 6]];
    var CAT = ["..x..x....", "..xxxx....", "..xoxo....", "..xxxx...x", "...xxxxx.x", "...xxxxxxx", "...xxxxxx.", "...x.xx.x.", "...x.xx.x."];
    anim(r, function () {
      var q = ((T / 34) | 0) % 6, k;
      words.forEach(function (w, i) {
        var on = i === q, up = on ? 4 : 0, x = 8 + i * TWD, c = on ? CYAN : mix(hex("#3a3f7c"), VIOLET, W8[q][i] / 9);
        box(x, 46, 4, TWD - 1, 10, 9 + up, c, { l: function (u, z) { return u === 0 || u === TWD - 2 ? mul(c, 0.55) : 0; } });
        text3(sY(x + 1 + ((TWD - 1 - w.length * 4) >> 1), 56, 12 + up, 1.4), w, 0, 0, on ? INK : WHITE);
      });
      for (k = 0; k < 6; k++) if (k !== q) {
        var a = 14 + q * TWD, b = 14 + k * TWD, w = W8[q][k], H0 = 8 + Math.abs(a - b) * 0.32, px = a, pz = 18, n = 16;
        for (var i = 1; i <= n; i++) { var t = i / n, x = a + (b - a) * t, z = 16 + 4 * H0 * t * (1 - t); line3(px, 51, pz, x, 51, z, mix(hex("#5a4a8c"), GOLD, w / 8), 6, w > 4); px = x; pz = z; }
        var tt = (T % 17) / 17; if (w > 2) sphere(a + (b - a) * tt, 51, 16 + 4 * H0 * tt * (1 - tt), 1, WHITE);
      }
      // the cat, on the mat
      var X = 86 + gx, Y = 50 + gy, up = q === 5 ? 4 : 0, cx = X - Y + OX - 5, cy = ((X + Y) >> 1) + OY - 13 - up - 9;
      CAT.forEach(function (row, j) { for (var i = 0; i < 10; i++) { var ch = row[i]; if (ch === ".") continue; if (j < 5 && i > 8 && (T >> 3) & 1) continue; raw(cx + i, cy + j, X + Y + 30 - j, ch === "o" ? ((T % 50) < 3 ? hex("#f0a45c") : INK) : hex(j > 3 && i % 3 === 0 ? "#d9833c" : "#f0a45c")); } });
      var s = sY(75, 5, 29, 1.2); for (k = 0; k < 36; k++) { var a2 = k % 6, b2 = (k / 6) | 0; rect(s, a2 * 4, b2 * 3 + 1, 4, 3, b2 === q ? mix(NIGHT, CYAN, W8[b2][a2] / 8) : mix(NIGHT, VIOLET, W8[b2][a2] / 11)); }
    });
  })(r);

  /* ---- 9 · Generative models --------------------------------------- */
  r = room("generative-models", "GENERATIVE MODELS", RW * 3, ROW_B, RW, ROOM_D, 0, tiles("#1f3560", "#264173", 20), hex("#346aa6"), CYAN);
  sign(r, "GENERATIVE MODELS", 8, CYAN);
  glassWall(RW * 3, ROW_B, ROOM_D, hex("#9fd8ff"));
  (function (r) {
    gx = r.x; gy = r.y; var i, PW = 48, PH = 26, pic = [], u, v;
    for (v = 0; v < PH; v++) for (u = 0; u < PW; u++) {
      var c = v < 16 ? mix(mix(hex("#1b2468"), VIOLET, v / 16), hex("#ffc58a"), Math.max(0, v - 8) / 9) : mix(hex("#ffb98a"), hex("#26307c"), (v - 16) / 9);
      var m1 = 15 - 7 * Math.max(0, 1 - Math.abs(u - 12) / 11) - 1.5 * hash(u, 1, 1), m2 = 15 - 9.5 * Math.max(0, 1 - Math.abs(u - 34) / 15) - hash(u, 2, 1); if (v < 16 && (v > m1 || v > m2)) c = v > m2 && v < m2 + 3 ? WHITE : mix(hex("#2f3a82"), hex("#1c2458"), v / 16);
      if ((u - 24) * (u - 24) + (v - 6) * (v - 6) * 1.2 < 13) c = hex("#fff2cf"); if (v > 16 && Math.abs(u - 24) < 4 - (v & 1) && v % 2) c = hex("#ffe3b0"); pic.push(c);
    }
    box(28, 5, 3, PW + 4, 2, PH + 4, hex("#c9a56a")); star("langevin", 14, 26, "+x", "up");
    put(student(26), 96, 42, "-x", "w0"); put(student(27), 22, 98, "+x", "w0"); put(student(28), 98, 96, "-x", "up"); plant(108, 14, 0.8);
    // easel, paint pots
    blob(100, 24, 5); [ROSE, GOLD, CYAN, VIOLET].forEach(function (c, k) { cyl(88 + (k % 2) * 8, 18 + (k >> 1) * 8, 0, 3, 5, hex("#dfe6fa"), c); });
    var ps = []; for (i = 0; i < 230; i++) { var arm = i & 1, th = 0.5 + 9.2 * Math.sqrt((i >> 1) / 115), rr = 3.6 * Math.exp(0.235 * th), a = th + arm * Math.PI; ps.push([rndn() * 14, rndn() * 14, rr * Math.cos(a) + rndn() * 0.5, rr * Math.sin(a) + rndn() * 0.5, arm]); }
    anim(r, function () {
      var t = T % 150, k = t < 18 ? 0 : t < 78 ? (t - 18) / 60 : t < 126 ? 1 : 1 - (t - 126) / 24, cx = 60, cy = 70;
      ps.forEach(function (p, i) { var x = cx + p[0] * (1 - k) + p[2] * k, y = cy + p[1] * (1 - k) + p[3] * k, z = 1 + Math.round(7 * Math.sin(Math.PI * k) * (0.6 + 0.4 * hash(i, 1, 1))), c = p[4] ? VIOLET : CYAN; P(Math.round(x), Math.round(y), z, c, 1); P(Math.round(x), Math.round(y), z + 1, mul(c, 1.3), 1); if (i % 3 === 0) P(Math.round(x) + 1, Math.round(y), z, WHITE, 1); });
      sphere(cx, cy, 3, 2, WHITE);
      var d = T % 130, al = d < 75 ? d / 75 : d < 112 ? 1 : 1 - (d - 112) / 18; al = al * al * (3 - 2 * al); var s = sY(30, 7, 3 + PH + 2, 1.2), i, u, v;
      for (i = 0, v = 0; v < PH; v++) for (u = 0; u < PW; u++, i++) { if (al >= 0.999) { s(u, v, pic[i]); continue; } var n = hash(u, v, T >> 1), c = rgb((n * 255) | 0, (hash(v, u, T >> 1) * 255) | 0, (hash(u + 90, v, T >> 1) * 255) | 0); s(u, v, mix(c, pic[i], al)); }
    });
  })(r);

  /* ---- 10 · Reinforcement learning --------------------------------- */
  r = room("reinforcement-learning", "REINFORCEMENT", RW * 4, ROW_B, RW, ROOM_D, 0, tiles("#22505c", "#2a606c", 14), hex("#37808a"), LEAF);
  sign(r, "REINFORCEMENT", 12, hex("#7fe3a8"));
  glassWall(RW * 4, ROW_B, ROOM_D, hex("#9af0e8"));
  (function (r) {
    gx = r.x; gy = r.y; var n = 7, S = 12, X0 = 12, Y0 = 20, V = [], pit = { "2,2": 1, "3,2": 1, "4,4": 1, "1,5": 1, "5,1": 1, "2,4": 1 }, i, j, k, goal = "6,6", D4 = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    // value iteration, sweeps kept so the floor can show them spreading
    var cur = {}; for (i = 0; i < n; i++) for (j = 0; j < n; j++) cur[i + "," + j] = i + "," + j === goal ? 1 : pit[i + "," + j] ? -0.6 : 0; V.push(cur);
    for (k = 0; k < 16; k++) { var nx = {}; for (i = 0; i < n; i++) for (j = 0; j < n; j++) { var key = i + "," + j; if (key === goal || pit[key]) { nx[key] = cur[key]; continue; } var best = -9; D4.forEach(function (d) { var o = cur[(i + d[0]) + "," + (j + d[1])]; if (o !== undefined) best = Math.max(best, o); }); nx[key] = 0.9 * best; } V.push(nx); cur = nx; }
    var route = [[0, 0]]; while (route.length < 30) { var p = route[route.length - 1]; if (p[0] + "," + p[1] === goal) break; var bd = null, bv = -9; D4.forEach(function (d) { var q = [p[0] + d[0], p[1] + d[1]], o = cur[q[0] + "," + q[1]]; if (o !== undefined && o > bv + 1e-9) { bv = o; bd = q; } }); route.push(bd); }
    shadow(X0 - 2, Y0 - 1, n * S + 8, n * S + 6); box(X0 - 2, Y0 - 2, 0, n * S + 4, n * S + 4, 2, hex("#1a3a46"));
    var bel = bitmap("V=max(r+γV′)", "italic 600 11px Georgia, serif"); board(sY(12, 5, 29, 0.8), bel.w + 8, bel.h + 8, PAPER, SLATE); stamp(sY(16, 5, 25, 1), bel, 0, 0, hex("#24306a"));
    star("bellman", 108, 56, "-x", "up"); put(student(29), 106, 84, "-x", "w0"); plant(110, 14, 0.8);
    anim(r, function () {
      var t = T % 260, sw = Math.min(16, (t / 6) | 0), val = V[sw], i, j;
      for (i = 0; i < n; i++) for (j = 0; j < n; j++) { var q = i + "," + j, v = val[q], c = pit[q] ? ((T >> 2) + i & 1 ? hex("#ff7a5c") : hex("#e85a4c")) : q === goal ? GOLD : mix(hex("#20405a"), CYAN, Math.max(0, v)); box(X0 + i * S, Y0 + j * S, 2, S - 1, S - 1, pit[q] ? 0 : 2, c, { b: 0.5 }); }
      var gxx = X0 + 6 * S + 5, gyy = Y0 + 6 * S + 5; line3(gxx, gyy, 4, gxx, gyy, 24, WHITE, 4); for (i = 0; i < 9; i++) for (j = 0; j < 6; j++) raw(gxx + gx - gyy - gy + OX + 1 + i, ((gxx + gx + gyy + gy) >> 1) + OY - 24 + j + Math.round(Math.sin(T / 3 + i / 2) * 0.8), gxx + gyy + gx + gy + 40, ((i / 3 | 0) + (j / 2 | 0)) & 1 ? INK : WHITE);
      // the robot waits for the values to settle, then walks greedily
      var a = Math.max(0, Math.min(route.length - 1, (t - 100) / 9)), k = Math.floor(a), f = a - k, p = route[k], s = route[Math.min(route.length - 1, k + 1)], x = X0 + (p[0] + (s[0] - p[0]) * f) * S + 2, y = Y0 + (p[1] + (s[1] - p[1]) * f) * S + 2, bob = f > 0 && (T & 1) ? 1 : 0;
      box(x, y, 4, 7, 7, 3, SLATE, { b: 3 }); box(x + 1, y + 1, 7 + bob, 6, 6, 6, WHITE, { b: 3, l: function (u, z) { return z === 3 && (u === 1 || u === 4) ? CYAN : 0; }, r: function (u, z) { return z === 3 && (u === 1 || u === 3) ? CYAN : 0; } }); line3(x + 4, y + 4, 13 + bob, x + 4, y + 4, 17 + bob, STEEL, 6); sphere(x + 4, y + 4, 18 + bob, 1, (T >> 2) & 1 ? ROSE : GOLD);
    });
  })(r);

  /* ---- 11 · Python ------------------------------------------------- */
  r = room("python", "PYTHON", 0, ROW_C, RW, ROOM_D, 0, tiles("#23505c", "#2b606c", 14), hex("#3a8f98"), CYAN);
  outerX(ROW_C, FY, hex("#3a8f98"), CYAN); gx = r.x; gy = r.y; cid = r.n;
  sign(r, "PYTHON", 12, hex("#7fe3a8"));
  (function (r) {
    gx = r.x; gy = r.y; board(sY(16, 5, 32, 0.8), 66, 27, hex("#0b1130"), CYAN); shelfX(16, 30, 24);
    [[44, 38, 30], [44, 74, 31]].forEach(function (q, k) { table(q[0], q[1], 16, 24, 10, hex("#c9d2ec")); monitor(q[0] + 4, q[1] + 12, 12, "r", k ? GOLD : CYAN); box(q[0] + 24, q[1] + 7, 0, 8, 8, 7, SLATE); put(student(q[2]), q[0] + 28, q[1] + 12, "-x", "type", { z: 1 }); });
    star("lovelace", 98, 30, "-x", "w0"); put(student(32), 26, 98, "+x", "w0"); plant(110, 14, 0.8);
    var code = []; for (var i = 0; i < 40; i++) { var ind = [0, 2, 4, 4, 2, 0, 0, 2][i % 8], seg = []; for (var u = ind * 2, k = 0; k < 4 && u < 54; k++) { var l = 4 + (hash(i, k, 4) * 10 | 0); seg.push([u, l, [CYAN, VIOLET, WHITE, GOLD, LEAF][(hash(i, k, 8) * 5) | 0]]); u += l + 2; if (hash(i, k, 2) > 0.7) break; } code.push(seg); }
    var g1 = hex("#3fc08a"), g2 = hex("#e2c65f");
    anim(r, function () {
      var s = sY(18, 5, 30, 1.2), off = (T / 3) | 0, k, i; for (k = 0; k < 9; k++) { var ln = code[(k + ((off / 3) | 0)) % 40], v = k * 3 - (off % 3); if (v < 0 || v > 22) continue; ln.forEach(function (q) { rect(s, 1 + q[0], v, q[1], 1, q[2]); }); }
      if ((T >> 2) & 1) rect(s, 2, 21, 3, 2, WHITE);
      // the class pet does laps of the desks
      function at(q) { var a = q / 30; return [58 + 42 * Math.cos(a) + 2 * Math.sin(q / 3.4), 67 + 38 * Math.sin(a) + 2 * Math.cos(q / 3.4)]; }
      for (i = 0; i < 74; i++) { var p = at(T * 0.9 - i * 1.5), rr = i < 60 ? 3 : i < 68 ? 2 : 1; if (i % 3 === 0) blob(p[0], p[1], 3, 0.8); sphere(p[0], p[1], rr, rr, i % 8 < 2 ? g2 : g1); }
      var h = at(T * 0.9 + 2); sphere(h[0], h[1], 6, 4, g1); sphere(h[0] + 3, h[1] + 1, 8, 1, INK); sphere(h[0] + 1, h[1] + 3, 8, 1, INK); if (T % 14 < 4) { var h2 = at(T * 0.9 + 9); line3(h[0], h[1], 4, h2[0], h2[1], 3, ROSE, 5); }
    });
  })(r);

  /* ---- 12 · Java --------------------------------------------------- */
  r = room("java", "JAVA", RW, ROW_C, RW, ROOM_D, 0, planks("#6b4a3a", "#5c3f32", 9), hex("#9a6d4c"), GOLD);
  sign(r, "JAVA", 12, GOLD);
  glassWall(RW, ROW_C, ROOM_D, hex("#ffe0a8"));
  (function (r) {
    gx = r.x; gy = r.y; board(sY(50, 5, 32, 0.8), 62, 27, NIGHT, GOLD);
    shelfY(12, 28, 26); shadow(10, 28, 60, 16); box(10, 26, 0, 58, 12, 13, hex("#7a4e36"), { l: function (u, z) { return u % 8 === 0 ? hex("#4a2e22") : z === 13 ? GOLD : 0; }, t: function () { return hex("#e8d3b0"); } });
    box(16, 28, 13, 12, 8, 11, hex("#c9d2ec"), { l: function (u, z) { return z > 6 && z < 10 && u > 1 && u < 10 ? (u % 3 ? NIGHT : ROSE) : z < 4 && u > 3 && u < 8 ? INK : 0; } }); [[36, 32], [44, 31], [52, 33]].forEach(function (q) { cyl(q[0], q[1], 13, 2, 3, WHITE, hex("#5a3324")); });
    put(look({ skin: "#c98a62", hair: "#2a2230", style: "bun", top: "#e6e9f7", pants: "#5a3c2c", belt: "#e2b567", stripe: "#e2b567" }), 40, 19, "+y", "w0"); [[24, 50, 33], [46, 50, 34]].forEach(function (q) { cyl(q[0], q[1], 0, 2, 8, STEEL); cyl(q[0], q[1], 8, 5, 2, ROSE); put(student(q[2]), q[0], q[1], "-y", "sit", { z: 3 }); });
    // the big cup
    blob(48, 86, 20); cyl(48, 86, 0, 21, 2, WHITE); cyl(48, 86, 2, 13, 16, hex("#e8ecfb"), hex("#4a2a1c")); for (var i = 0; i < 40; i++) { var a = i / 40 * 6.283; for (var w = 0; w < 2; w++) raw(48 + gx - 86 - gy + OX + 17 + Math.round((5 + w) * Math.cos(a)), ((134 + gx + gy) >> 1) + OY - 10 + Math.round((5 + w) * Math.sin(a)), 134 + gx + gy + 14, hex("#c9d2ec")); }
    put(student(35), 86, 92, "-x", "w0"); put(student(36), 96, 60, "-y", "up"); plant(110, 102, 0.8);
    var n = 18, arr = [], steps = [], b; for (i = 0; i < n; i++) arr.push(i + 1); for (i = n - 1; i > 0; i--) { var j = (rnd() * (i + 1)) | 0; b = arr[i]; arr[i] = arr[j]; arr[j] = b; } steps.push([arr.slice(), -1]); for (i = 0; i < n; i++) for (j = 0; j < n - 1 - i; j++) if (arr[j] > arr[j + 1]) { b = arr[j]; arr[j] = arr[j + 1]; arr[j + 1] = b; steps.push([arr.slice(), j + 1]); }
    anim(r, function () {
      var s = sY(53, 5, 30, 1.2), st = steps[Math.min(steps.length - 1, (T >> 1) % (steps.length + 30))], k; st[0].forEach(function (v, i) { rect(s, 1 + i * 3, 22 - v, 2, v + 1, i === st[1] ? WHITE : mix(CYAN, VIOLET, v / 18)); });
      for (k = 0; k < 7; k++) { var t = ((T + k * 7) % 48) / 48, X = 48 + gx, Y = 86 + gy, sx = X - Y + OX + Math.round(-7 + (k % 4) * 5 + 3 * Math.sin(t * 7 + k)), sy = ((X + Y) >> 1) + OY - 22 - Math.round(t * 30); if (t < 0.85) for (var q = 0; q < (t < 0.4 ? 3 : 2); q++) raw(sx + (q & 1), sy - q, X + Y + 60, mix(WHITE, hex("#8a6a5a"), t)); }
    });
  })(r);

  /* ---- 13 · Lobby -------------------------------------------------- */
  r = room("lobby", NAME, RW * 2, ROW_C, RW * 2, ROOM_D, 0, checks("#34407c", "#2d386e", 20), hex("#4a5cb0"), CYAN);
  glassWall(RW * 2, ROW_C, ROOM_D, hex("#ffe0a8")); sign(r, NAME, Math.max(66, 128 - (width5(NAME) >> 1)), WHITE);
  (function (r) {
    gx = r.x; gy = r.y; r.sc = WHITE;
    // elevator
    box(22, 4, 0, 40, 4, 33, STEEL); rect(sY(27, 9, 28, 0.6), 0, 0, 30, 28, hex("#141b3c"));
    // front desk
    shadow(148, 30, 56, 34); box(148, 44, 0, 54, 11, 14, hex("#2c3a78"), { l: function (u, z) { return z === 4 || z === 5 ? ring(u / 54) : u % 9 === 0 ? hex("#24306a") : 0; }, t: function () { return hex("#e6e9f7"); } }); box(148, 24, 0, 10, 20, 14, hex("#2c3a78"), { t: function () { return hex("#e6e9f7"); } });
    text3(sY(158, 55, 12, 1.6), "TUTORING", 4, 0, WHITE);
    monitor(192, 48, 14, "l", CYAN); cyl(166, 50, 14, 2, 3, WHITE, hex("#5a3324")); box(176, 47, 14, 9, 6, 1, PAPER);
    r.me = put(ME, 176, 36, "+y", "wave", { me: 1 });
    // directory board, sofa, plants
    board(sY(112, 5, 31, 0.8), 56, 25, NIGHT, STEEL); [[CYAN, "MATHS"], [VIOLET, "ML"], [GOLD, "CODE"]].forEach(function (q, k) { rect(sY(115, 5, 28, 1), 0, k * 7, 4, 5, q[0]); text3(sY(115, 5, 28, 1), q[1], 7, k * 7, WHITE); line(sY(115, 5, 28, 1), 30, 2 + k * 7, 48, 2 + k * 7, SLATE); });
    shadow(14, 84, 18, 28); box(12, 78, 0, 14, 28, 7, VIOLET); box(12, 78, 7, 4, 28, 9, VIOLET); box(12, 76, 0, 14, 3, 11, VIOLET); box(12, 105, 0, 14, 3, 11, VIOLET);
    put(student(37), 23, 88, "+x", "sit", { z: 3 }); put(student(38), 23, 99, "+x", "sip", { z: 3 });
    plant(72, 14); plant(230, 14); plant(228, 100); put(student(39), 160, 72, "-y", "w0"); put(student(40), 176, 78, "-y", "w0");
    anim(r, function () {
      // rug: the site's cyclone mark, turning, inside a gradient ring
      var cx = 100, cy = 66, R = 34, i, j, q = T / 60, col1, a, d; for (i = -R; i <= R; i++) for (j = -R; j <= R; j++) { d = Math.sqrt(i * i + j * j); if (d > R) continue; a = Math.atan2(j, i); if (d > R - 3) { P(cx + i, cy + j, 0, ring(a / 6.2832 - q), 0.5); continue; } if (d > R - 5) { P(cx + i, cy + j, 0, INK, 0.5); continue; } var ph = (a - Math.log(d + 1.2) * 1.9 + T / 40) / 6.2832 * 2; ph -= Math.floor(ph); col1 = d < 3 ? CYAN : ph < 0.3 ? mix(CYAN, VIOLET, d / R) : hex("#111938"); P(cx + i, cy + j, 0, col1, 0.5); }
      // elevator doors
      var t = T % 170, o = t < 20 ? t / 20 : t < 70 ? 1 : t < 90 ? 1 - (t - 70) / 20 : 0, w = Math.round(15 * (1 - o)), s = sY(27, 9, 28, 1.4); if (o > 0) rect(sY(27, 9, 28, 1), 0, 0, 30, 28, hex("#fff0cc")); rect(s, 0, 0, w, 28, STEEL); rect(s, 30 - w, 0, w, 28, STEEL); if (w) { line(s, w - 1, 0, w - 1, 27, SLATE); line(s, 30 - w, 0, 30 - w, 27, SLATE); }
      var e = sY(34, 9, 33, 1.4); rect(e, 0, 0, 15, 4, INK); var up = t > 120, ar = sY(34, 9, 33, 1.6); for (var k = 0; k < 3; k++) rect(ar, 7 - (up ? k : 2 - k), k + 0, 1 + 2 * (up ? k : 2 - k), 1, o > 0 ? GOLD : CYAN);
      if (o > 0.6) person(LIFT, 42, 14 + Math.min(10, Math.max(0, t - 24) * 0.5), 0, "+y", t < 46 ? ["w0", "w1", "w2", "w3"][(T >> 1) & 3] : "w0");
    });
  })(r);
  var LIFT = student(41);

  /* ---- 14 · TOEFL test centre -------------------------------------- */
  r = room("toefl", "TOEFL", RW * 4, ROW_C, RW, ROOM_D, 0, planks("#7a4b3c", "#6a4034", 9), hex("#b07a4e"), GOLD);
  glassWall(RW * 4, ROW_C, ROOM_D, hex("#ffe0a8")); sign(r, "TOEFL", 10, GOLD);
  (function (r) {
    gx = r.x; gy = r.y; var i, j, k, SK = [["READ", CYAN], ["LISTEN", BLUE], ["SPEAK", VIOLET], ["WRITE", GOLD]], BW = 26;
    // on the wall: the score to aim past, and the clock
    board(sY(8, 5, 32, 0.8), 60, 20, hex("#1d2f6b"), GOLD); text5(sY(8, 5, 32, 1), "113", 4, 3, WHITE, 2); text3(sY(8, 5, 32, 1), "/120", 41, 12, hex("#ffdf9a"));
    board(sY(74, 5, 31, 0.8), 38, 15, NIGHT, SLATE);
    // four booths, one for each section of the test
    shadow(7, 26, 106, 16);
    SK.forEach(function (q, n) {
      var x = 7 + n * BW, c = q[1], w = q[0].length * 4 - 1;
      box(x, 24, 0, BW - 1, 2, 31, mix(c, NIGHT, 0.45), { l: function (u, z) { return z > 29 || u === 0 || u === BW - 2 ? mul(c, 0.8) : 0; } });
      text3(sY(x + 1 + ((BW - 1 - w) >> 1), 26, 28, 1.2), q[0], 0, 0, WHITE);
      box(x, 26, 9, BW - 1, 12, 2, hex("#d9c3a4")); box(x + 5, 33, 11, 12, 3, 1, hex("#eef1ff"));
      put(student(42 + n * 2, { phones: n % 2 ? "#f2f5ff" : "#e8798f", scarf: 0, hat: 0, style: ["short", "bob", "quiff", "short"][n] }), x + 14, 48, "-y", n === 3 ? "type" : "sit", { z: 1 });
      box(x + 10, 46, 0, 8, 8, 6, SLATE);
    });
    for (i = 0; i < 5; i++) box(6 + i * BW, 24, 0, 1, 13, 15, hex("#e9d9bf"));
    // rug
    var CW = 106, CD = 30; for (i = 0; i < CW; i++) for (j = 0; j < CD; j++) { var e = Math.min(i, j, CW - 1 - i, CD - 1 - j); P(7 + i, 74 + j, 0, e < 1 ? hex("#f0d9a2") : e < 3 ? hex("#24418f") : e < 4 ? GOLD : (i + j) % 8 === 0 || (i - j + 40) % 8 === 0 ? hex("#22356f") : hex("#1b2a5c"), 0.4); }
    // the dictionary, on its lectern, with its author
    blob(38, 66, 7); box(36, 64, 0, 4, 4, 11, WOOD); box(31, 61, 11, 14, 10, 2, WOOD); box(32, 62, 13, 12, 8, 2, PAPER, { t: function (u, v) { return u === 6 ? hex("#a9b2cf") : v % 2 && u > 0 && u < 11 ? hex("#b9c2de") : 0; } });
    star("johnson", 20, 66, "+x", "w0"); put(student(46), 80, 68, "+y", "up"); put(student(45), 115, 70, "+y", "sip"); plant(113, 14, 0.6);
    // "Build a sentence": the words arrive scrambled and have to be put in order
    var words = ["HOW", "WAS", "THE", "TEST?"], wide = [22, 22, 22, 32], hue = [CYAN, BLUE, VIOLET, GOLD], MIXED = [2, 0, 3, 1], lift = [0, 24, 12, 0], from = [], to = [], u = 9, v = 9;
    for (k = 0; k < 4; k++) { from[MIXED[k]] = u; u += wide[MIXED[k]] + 2; to[k] = v; v += wide[k] + 2; }
    var clamp01 = function (t) { return t < 0 ? 0 : t > 1 ? 1 : t; }, ease = function (t) { return t * t * (3 - 2 * t); };
    anim(r, function () {
      var t = T % 160, m = t < 146 ? clamp01((t - 24) / 24) : clamp01((160 - t) / 14), done = t >= 48 && t < 146, i, z;
      var slide = ease(clamp01((m - 0.25) / 0.5)), up = ease(clamp01(Math.min(m, 1 - m) * 4));
      words.forEach(function (w, n) {
        var x = Math.round(from[n] + (to[n] - from[n]) * slide), h = Math.round(lift[n] * up) + (done && ((t - 48) >> 1) === n * 2 ? 2 : 0), c = done ? hue[n] : mix(hue[n], SLATE, 0.55), ww = wide[n];
        box(x, 82, h, ww, 10, 11, c, { l: function (a, b) { return a === 0 || a === ww - 1 || b === 1 ? mul(c, 0.5) : 0; } });
        text5(sY(x + 1 + ((ww - width5(w)) >> 1), 92, 9 + h, 1.6), w, 0, 0, done ? INK : WHITE);
      });
      // booth screens: a page being read, a voice, a microphone level, a reply being typed
      var s = sY(12, 26, 21, 1.4), o; for (o = 0; o < 4; o++) rect(sY(11 + o * BW, 26, 22, 1.2), 0, 0, 17, 10, NIGHT);
      for (i = 0; i < 4; i++) rect(s, 0, i * 2 + 1, 15 - (i * 5) % 4, 1, i === ((T >> 4) & 3) ? CYAN : hex("#3a5a78"));
      for (i = 0; i < 15; i++) { z = Math.round(1 + 2.6 * Math.abs(Math.sin(i * 0.8 + T / 5) * Math.sin(i * 0.37 - T / 9))); rect(s, BW + i, 4 - z, 1, z * 2, BLUE); }
      for (i = 0; i < 5; i++) { z = 1 + Math.round(6 * Math.abs(Math.sin(T / 6 + i * 1.9))); rect(s, 2 * BW + 4 + i * 2, 8 - z, 1, z, VIOLET); } if (T & 8) rect(s, 2 * BW, 1, 2, 2, ROSE);
      var typed = (T >> 1) % 52; for (i = 0; i < 4; i++) rect(s, 3 * BW, i * 2 + 1, Math.max(0, Math.min(13, typed - i * 13)), 1, GOLD);
      // the clock runs down
      var left = 1799 - (((T / 12) | 0) % 1800), mm = (left / 60) | 0, ss = left % 60; text5(sY(80, 5, 27, 1.2), (mm < 10 ? "0" : "") + mm, 0, 0, ROSE); text5(sY(97, 5, 27, 1.2), (ss < 10 ? "0" : "") + ss, 0, 0, ROSE); var dt = sY(92, 5, 27, 1.2), dc = (T % 12) < 7 ? ROSE : hex("#6b3a48"); rect(dt, 0, 1, 2, 2, dc); rect(dt, 0, 5, 2, 2, dc);
    });
  })(r);

  /* ---- Platform edge and rails ------------------------------------- */
  (function () {
    gx = 0; gy = 0; cid = 0; var i, z, c;
    function side(u, z, L) {
      var c = mul(hex("#2a3568"), 1 - z / 40); if (z === 1) return hex("#7f92cc"); if (z === 4 || z === 5) return ring(u / L * 0.66); if (u % 44 === 0) return mul(c, 0.6);
      if (z > 9 && z < 14 && u % 11 > 2 && u % 11 < 8) return hash((u / 11) | 0, L, 6) > 0.45 ? hex("#ffe0a0") : hex("#1a2248"); return c;
    }
    for (i = 1; i <= FX; i++) for (z = 0; z < 20; z++) P(i, FY, -z, side(i, z, FX), 0.1);
    for (i = 1; i < FY; i++) for (z = 0; z < 20; z++) { c = side(FY - i, z, FY); P(FX, i, -z, mul(c, z === 4 || z === 5 ? 1 : 0.74), 0.1); }
    rail(FX - 1, 2, FY - 4, "x"); rail(2, FY - 1, FX - 4, "y");
  })();

  /* ---- People on the move ------------------------------------------ */
  gx = gy = 0;
  walk(student(50), [[30, 152], [560, 152, 30, "-y"], [560, 160], [30, 160, 20]], 1.1);
  walk(student(51), [[420, 156, 40, "-y"], [140, 156], [140, 166], [420, 166]], 0.9);
  walk(student(52), [[20, 302], [580, 302], [580, 310, 20], [20, 310]], 1.2);
  walk(student(53), [[330, 306], [330, 418, 50, "-x"], [430, 418], [430, 306]], 0.9);
  walk(student(54), [[210, 300], [90, 300, 24, "-y"], [90, 296], [210, 296]], 0.8);
  walk(student(55), [[250, 424], [470, 424, 60, "-y"], [470, 432], [250, 432]], 0.9);
  walk(student(56), [[590, 120], [590, 300, 30, "-x"], [582, 300], [582, 120]], 1);
  walk(student(57), [[360, 154], [360, 160], [480, 160, 30, "+x"], [480, 154]], 0.8);

  glass.sort(function (a, b) { return a[1] - b[1]; });
  var gN = glass.length, gI = new Int32Array(gN), gD = new Float32Array(gN), gA = new Float32Array(gN), gC = new Uint32Array(gN);
  glass.forEach(function (g, i) { gI[i] = g[0]; gD[i] = g[1]; gA[i] = g[2]; gC[i] = g[3]; }); glass = null;
  seed = 99;

  /* ================================================================ *
   *  Frame
   * ================================================================ */
  var hover = 0, focus = 0;
  function render() {
    var i, k;
    frameC.set(baseC); frameD.set(baseD); frameI.set(baseI); C = frameC; D = frameD; I = frameI;
    for (k = 0; k < live.length; k++) { gx = live[k][0].x; gy = live[k][0].y; cid = live[k][0].n; live[k][1](); }
    gx = gy = 0;
    cast.forEach(function (p) {
      var pose = p.pose; cid = p.n || 0;
      if (p.seg) {
        var t = (T + p.off) % p.tot, s = p.seg[0]; for (i = 0; i < p.seg.length; i++) if (p.seg[i].t <= t) s = p.seg[i];
        var f = Math.min(1, (t - s.t) / s.l); p.x = s.a[0] + (s.b[0] - s.a[0]) * f; p.y = s.a[1] + (s.b[1] - s.a[1]) * f; p.dir = s.d; pose = s.w ? "w0" : ["w0", "w1", "w2", "w3"][((T + p.ph) >> 1) & 3];
      } else if (pose === "type") pose = ((T >> 1) + p.ph) % 5 < 2 ? "type0" : "type1";
      else if (pose === "wave") pose = (T % 60) < 26 ? ((T >> 2) & 1 ? "wave0" : "wave1") : "w0";
      else if (pose === "sip") pose = (T + p.ph * 3) % 50 < 18 ? "sip" : p.z ? "sit" : "w0";
      person(p.o, p.x, p.y, p.z, p.dir, pose);
      if (p.who || p.me) {                      // a small bobbing marker: this one can be clicked
        var b = Math.round(Math.sin(T / 5 + p.ph) * 1.4), X = Math.round(p.x), Y = Math.round(p.y), mx = X - Y + OX, my = ((X + Y) >> 1) - p.z + OY - 38 + b, md = X + Y + 90, c = p.me ? CYAN : found[p.who] ? LEAF : GOLD;
        for (var u = -2; u <= 2; u++) for (var v = -2; v <= 2; v++) if (Math.abs(u) + Math.abs(v) < 3) raw(mx + u, my + v, md, Math.abs(u) + Math.abs(v) === 2 ? mul(c, 0.7) : c);
      }
    });
    for (k = 0; k < gN; k++) { i = gI[k]; if (gD[k] >= frameD[i] && frameC[i]) frameC[i] = mix(frameC[i], gC[k], gA[k]); }
    var h = hover || focus;
    if (h) { // light the threshold of the room under the pointer
      var q = ORDER[h - 1], per = 2 * (q.w + q.d), u0; gx = q.x; gy = q.y;
      for (u0 = 0; u0 < per; u0++) { var x, y, w = q.w - 5, d = q.d - 5; if (u0 < q.w) { x = Math.min(u0 + 4, q.w - 1); y = 4; } else if (u0 < q.w + q.d) { x = q.w - 1; y = Math.min(u0 - q.w + 4, q.d - 1); } else if (u0 < 2 * q.w + q.d) { x = q.w - 1 - Math.min(u0 - q.w - q.d, w); y = q.d - 1; } else { x = 4; y = q.d - 1 - Math.min(u0 - 2 * q.w - q.d, d); } P(x, y, 0, ring(u0 / per - T / 40), 0.8); P(x, y, 1, ring(u0 / per - T / 40), 0.8); }
      if (q.str) text5(sY(q.sx, 4, WALL + 10, 0.8), q.str, 0, 0, WHITE);
      gx = gy = 0;
    }
    if (focus) { for (i = 0; i < N; i++) if (frameI[i] !== focus && frameC[i]) frameC[i] = ((frameC[i] >>> 1) & 0x7f7f7f) + ((frameC[i] >>> 3) & 0x1f1f1f) | 0xff000000; }
    img32.set(frameC); sctx.putImageData(img, 0, 0);
  }

  /* ================================================================ *
   *  Camera
   * ================================================================ */
  var big = document.createElement("canvas"), bctx = big.getContext("2d");
  var DPR = 1, CW = 0, CH = 0, cam = { x: 540, y: 330, z: 2 }, fly = null, dirty = true, home = { x: 540, y: 330, z: 2 };
  var panel = stage.querySelector(".floor-panel"), tag = stage.querySelector(".floor-tag"), intro = stage.querySelector(".floor-intro"), bubble = stage.querySelector(".floor-bubble");
  function small() { return stage.clientWidth < 760; }
  function inset() { // part of the stage covered by the open panel
    if (!focus) return { r: 0, b: 0 };
    return small() ? { r: 0, b: panel.offsetHeight } : { r: panel.offsetWidth + 24, b: 0 };
  }
  function resize() {
    DPR = window.devicePixelRatio || 1; var w = stage.clientWidth, h = stage.clientHeight;
    CW = Math.round(w * DPR); CH = Math.round(h * DPR); if (canvas.width !== CW || canvas.height !== CH) { canvas.width = CW; canvas.height = CH; }
    if (small()) home = { z: Math.max(1, Math.round(CH / 330)), x: OX + (RW * 3 - ROW_C - 60) + 8, y: OY + (RW * 3 + ROW_C + 60) / 2 - 38 };
    else { var z = Math.min(CW / 1056, (CH - 84 * DPR) / 592); home = { z: z, x: W / 2, y: 324 - 34 * DPR / z }; }
    if (!focus) { cam.x = home.x; cam.y = home.y; cam.z = home.z; } else if (!fly) aim(ORDER[focus - 1], true);
    dirty = true;
  }
  function clamp() { cam.x = Math.max(20, Math.min(W - 20, cam.x)); cam.y = Math.max(30, Math.min(H - 20, cam.y)); }
  function go(x, y, z, now) {
    if (now || reduce) { cam.x = x; cam.y = y; cam.z = z; fly = null; dirty = true; return; }
    fly = { x0: cam.x, y0: cam.y, z0: cam.z, x1: x, y1: y, z1: z, t0: performance.now(), d: 700 };
  }
  function aim(q, now) {
    var i = inset(), aw = CW - i.r * DPR, ah = CH - i.b * DPR - 68 * DPR, wide = q.w > 300;
    var need = wide ? 300 : (q.w + q.d) + 24, tall = (wide ? 150 : (q.w + q.d) / 2) + 56, z = Math.max(1, Math.min(8, Math.floor(Math.min(aw / need, ah / tall) * 4) / 4));
    var cx = wide ? 140 : q.x + q.w / 2, cy = q.y + (wide ? 24 : q.d / 2), sx = cx - cy + OX, sy = (cx + cy) / 2 + OY - 20;
    go(sx + i.r * DPR / 2 / z, sy + (i.b * DPR - 68 * DPR) / 2 / z, z, now);
  }
  function paint(now) {
    if (fly) {
      var t = Math.min(1, (now - fly.t0) / fly.d), e = 1 - Math.pow(1 - t, 4);
      cam.x = fly.x0 + (fly.x1 - fly.x0) * e; cam.y = fly.y0 + (fly.y1 - fly.y0) * e; cam.z = fly.z0 + (fly.z1 - fly.z0) * e; if (t >= 1) fly = null; dirty = true;
    }
    if (!dirty) return; dirty = false; clamp();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, CW, CH); 
    var src = scene, up = Math.ceil(cam.z - 0.001), whole = Math.abs(cam.z - Math.round(cam.z)) < 0.002;
    if (!whole && !fly && up <= 3) {              // enlarge by whole pixels first, then ease down: crisp at any zoom
      if (big.width !== W * up) { big.width = W * up; big.height = H * up; }
      bctx.imageSmoothingEnabled = false; bctx.clearRect(0, 0, big.width, big.height); bctx.drawImage(scene, 0, 0, big.width, big.height); src = big;
    }
    ctx.imageSmoothingEnabled = src === big; ctx.imageSmoothingQuality = "high";
    ctx.setTransform(cam.z, 0, 0, cam.z, Math.round(CW / 2 - cam.x * cam.z), Math.round(CH / 2 - cam.y * cam.z)); ctx.drawImage(src, 0, 0, W, H);
    if (bubble.who) placeBubble();
  }
  function toScene(e) { var b = canvas.getBoundingClientRect(); return [((e.clientX - b.left) * DPR - CW / 2) / cam.z + cam.x, ((e.clientY - b.top) * DPR - CH / 2) / cam.z + cam.y]; }
  function toStage(sx, sy) { return [((sx - cam.x) * cam.z + CW / 2) / DPR, ((sy - cam.y) * cam.z + CH / 2) / DPR]; }

  /* ---- clock: 12 frames a second, like hand-drawn animation ---- */
  var last = 0, playing = !reduce, seen = true;
  function loop(now) {
    requestAnimationFrame(loop); if (document.hidden || !seen) return;
    if (now - last > 82) { last = now; if (playing) T++; if (playing || stale) { render(); stale = false; dirty = true; } }
    paint(now);
  }
  var stale = true;
  if ("IntersectionObserver" in window) new IntersectionObserver(function (e) { seen = e[0].isIntersecting; }).observe(stage);

  /* ================================================================ *
   *  Rooms panel, visitors, controls
   * ================================================================ */
  var INFO = {}, found = {}, nVisitors = Object.keys(DATA.visitors).length, opener = null;
  INFO.lobby = DATA.lobby; DATA.wings.forEach(function (w) { w.rooms.forEach(function (q) { INFO[q.id] = q; }); });
  var TOUR = ["lobby"]; DATA.wings.forEach(function (w) { w.rooms.forEach(function (q) { if (ROOMS[q.id]) TOUR.push(q.id); }); });
  function el(t, c, txt) { var e = document.createElement(t); if (c) e.className = c; if (txt) e.textContent = txt; return e; }

  function open(id, viaKeyboard) {
    var q = ROOMS[id], d = INFO[id]; if (!q || !d) return;
    focus = q.n; hover = 0; tag.hidden = true; stale = true; hideBubble(); var body = panel.querySelector(".fp-body"); body.textContent = "";
    var h = el("h2", "", d.name); h.tabIndex = -1; body.appendChild(h);
    if (d.level) body.appendChild(el("p", "fp-level", d.level)); body.appendChild(el("p", "fp-lede", d.lede));
    var ul = el("ul", "fp-topics"); d.topics.forEach(function (t) { ul.appendChild(el("li", "", t)); }); body.appendChild(ul); body.appendChild(el("p", "fp-why", d.why));
    var k = TOUR.indexOf(id), prev = TOUR[(k + TOUR.length - 1) % TOUR.length], next = TOUR[(k + 1) % TOUR.length];
    panel.querySelector(".fp-prev").href = "#" + prev; panel.querySelector(".fp-prev").title = INFO[prev].name; panel.querySelector(".fp-next").href = "#" + next; panel.querySelector(".fp-next span").textContent = INFO[next].name;
    var cta = panel.querySelector(".fp-cta"); if (cta.dataset.mail) cta.href = cta.dataset.mail + encodeURIComponent(id === "lobby" ? "Tutoring" : "Tutoring: " + d.name);
    panel.hidden = false; stage.classList.add("is-open"); body.scrollTop = 0; aim(q); if (viaKeyboard) h.focus({ preventScroll: true });
    document.querySelectorAll(".dir-room").forEach(function (a) { a.classList.toggle("is-here", a.getAttribute("href") === "#" + id); });
  }
  function close(keep) {
    if (!focus) return; focus = 0; stale = true; panel.hidden = true; stage.classList.remove("is-open"); go(home.x, home.y, home.z);
    document.querySelectorAll(".dir-room.is-here").forEach(function (a) { a.classList.remove("is-here"); });
    if (!keep) history.replaceState(null, "", location.pathname + location.search); if (opener) { opener.focus({ preventScroll: true }); opener = null; }
  }
  function route() { var id = location.hash.slice(1); if (ROOMS[id]) { var b = stage.getBoundingClientRect(); if (b.top < -80 || b.top > 80) window.scrollTo({ top: stage.offsetTop, behavior: reduce ? "auto" : "smooth" }); open(id, true); } else if (!id) close(true); }
  window.addEventListener("hashchange", route);
  panel.querySelector(".fp-close").addEventListener("click", function () { close(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") { if (bubble.who) hideBubble(); else close(); } });
  document.querySelectorAll(".dir-room").forEach(function (a) { a.addEventListener("click", function (e) { opener = a; if (location.hash === a.getAttribute("href")) { e.preventDefault(); route(); } }); });

  function placeBubble() { var p = bubble.who, s = toStage(Math.round(p.x) - Math.round(p.y) + OX, (Math.round(p.x) + Math.round(p.y)) / 2 + OY - p.z - 42), w = bubble.offsetWidth / 2 + 10; bubble.style.transform = "translate(" + Math.round(Math.max(w, Math.min(stage.clientWidth - w, s[0]))) + "px," + Math.round(Math.max(90, s[1])) + "px) translate(-50%,-100%)"; }
  function showBubble(p) {
    var d = p.me ? { name: "Mamad", line: "That's me. Pick a room and I'll meet you there." } : DATA.visitors[p.who]; bubble.textContent = ""; bubble.appendChild(el("strong", "", d.name)); bubble.appendChild(el("span", "", d.line));
    if (!p.me) { found[p.who] = 1; stale = true; var n = Object.keys(found).length; bubble.appendChild(el("em", "", n === nVisitors ? "You found all " + nVisitors + " visitors." : n + " of " + nVisitors + " visitors found")); }
    bubble.who = p; bubble.hidden = false; placeBubble();
  }
  function hideBubble() { bubble.who = null; bubble.hidden = true; }

  function hit(s) {
    for (var i = cast.length - 1; i >= 0; i--) { var p = cast[i]; if (!p.who && !p.me) continue; var dx = s[0] - (p.x - p.y + OX), dy = s[1] - ((p.x + p.y) / 2 + OY - p.z); if (Math.abs(dx) < 10 && dy > -42 && dy < 4) return p; }
    return null;
  }
  function idAt(s) { var x = s[0] | 0, y = s[1] | 0; return x < 0 || y < 0 || x >= W || y >= H ? 0 : baseI[y * W + x]; }

  var ptr = {}, moved = 0, pinch = 0;
  function count() { return Object.keys(ptr).length; }
  function zoomBy(f, at) {
    var z = f > 1 ? Math.min(10, Math.floor(cam.z + 0.01) + 1) : Math.max(Math.min(1, home.z), Math.ceil(cam.z - 0.01) - 1); if (z === cam.z) return;
    var x = cam.x, y = cam.y; if (at) { x = at[0] - (at[0] - cam.x) * cam.z / z; y = at[1] - (at[1] - cam.y) * cam.z / z; } stage.classList.add("is-moved"); go(x, y, z, !!at);
  }
  canvas.addEventListener("pointerdown", function (e) { if (e.button) return; canvas.setPointerCapture(e.pointerId); ptr[e.pointerId] = [e.clientX, e.clientY]; if (count() === 1) moved = 0; pinch = 0; fly = null; });
  canvas.addEventListener("pointermove", function (e) {
    var p = ptr[e.pointerId];
    if (!p) {
      if (e.pointerType === "touch") return; var s = toScene(e), v = hit(s), n = idAt(s); if (n !== hover) { hover = n; stale = true; } canvas.style.cursor = v || n ? "pointer" : "grab";
      tag.hidden = !n || !!v; if (n) { tag.textContent = INFO[ORDER[n - 1].id].name; var b = stage.getBoundingClientRect(); tag.style.transform = "translate(" + Math.round(e.clientX - b.left + 16) + "px," + Math.round(e.clientY - b.top + 18) + "px)"; } return;
    }
    var dx = e.clientX - p[0], dy = e.clientY - p[1]; moved += Math.abs(dx) + Math.abs(dy); p[0] = e.clientX; p[1] = e.clientY;
    if (count() === 2) { var k = Object.keys(ptr), a = ptr[k[0]], c = ptr[k[1]], d = Math.hypot(a[0] - c[0], a[1] - c[1]); if (pinch) cam.z = Math.max(1, Math.min(10, cam.z * d / pinch)); pinch = d; }
    cam.x -= dx * DPR / cam.z / count(); cam.y -= dy * DPR / cam.z / count(); dirty = true; if (moved > 6) { if (bubble.who) hideBubble(); stage.classList.add("is-moved"); canvas.style.cursor = "grabbing"; tag.hidden = true; }
  });
  function up(e) {
    if (!ptr[e.pointerId]) return; delete ptr[e.pointerId]; canvas.style.cursor = "grab"; if (pinch && !count()) { cam.z = Math.round(cam.z); dirty = true; }
    if (e.type === "pointercancel" || moved > 6 || count()) return;
    var s = toScene(e), v = hit(s), n = idAt(s); if (v) { showBubble(v); return; } if (bubble.who) { hideBubble(); return; }
    if (n) { opener = null; history.replaceState(null, "", "#" + ORDER[n - 1].id); open(ORDER[n - 1].id); } else close();
  }
  canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointerleave", function () { tag.hidden = true; if (hover) { hover = 0; stale = true; } });
  canvas.addEventListener("wheel", function (e) { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); if (Date.now() - (zoomBy.t || 0) < 120) return; zoomBy.t = Date.now(); zoomBy(e.deltaY < 0 ? 2 : 0.5, toScene(e)); }, { passive: false });
  canvas.addEventListener("keydown", function (e) {
    var k = { ArrowLeft: [-40, 0], ArrowRight: [40, 0], ArrowUp: [0, -30], ArrowDown: [0, 30] }[e.key];
    if (k) { e.preventDefault(); stage.classList.add("is-moved"); go(cam.x + k[0], cam.y + k[1], cam.z); } else if (e.key === "+" || e.key === "=") zoomBy(2); else if (e.key === "-") zoomBy(0.5);
  });
  stage.querySelector("[data-act=in]").addEventListener("click", function () { zoomBy(2); });
  stage.querySelector("[data-act=out]").addEventListener("click", function () { zoomBy(0.5); });
  stage.querySelector("[data-act=home]").addEventListener("click", function () { stage.classList.remove("is-moved"); if (focus) close(); else go(home.x, home.y, home.z); });
  var pp = stage.querySelector("[data-act=play]");
  function setPlay(v) { playing = v; stale = true; pp.setAttribute("aria-label", v ? "Pause the animation" : "Play the animation"); pp.classList.toggle("is-paused", !v); }
  pp.addEventListener("click", function () { setPlay(!playing); }); setPlay(playing);

  /* ---- directory thumbnails: real crops of the floor ---- */
  function thumbs() {
    document.querySelectorAll(".dir-room canvas").forEach(function (c) {
      var q = ROOMS[c.dataset.room]; if (!q) return; var x = c.getContext("2d"), wide = q.w > 300, cx = wide ? 112 : q.x + q.w * 0.46, cy = q.y + (wide ? 16 : q.d * 0.42);
      x.imageSmoothingEnabled = false; x.drawImage(scene, Math.round(cx - cy + OX - c.width / 2), Math.round((cx + cy) / 2 + OY - 16 - c.height / 2), c.width, c.height, 0, 0, c.width, c.height);
    });
  }

  if (reduce) T = 64; else T = 70;
  resize(); window.addEventListener("resize", resize);
  if ("ResizeObserver" in window) new ResizeObserver(resize).observe(stage);
  render(); stale = false; thumbs(); stage.classList.add("is-ready");
  requestAnimationFrame(loop); if (location.hash) route();
})();
