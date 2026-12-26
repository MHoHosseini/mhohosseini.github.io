/* Stand-ins for the Google services backend.gs uses, so the same code runs in
   the local preview and in the tests. Never part of the published site. */
function makeServices(store) {
  const load = (k, d) => { const v = store.getItem(k); return v ? JSON.parse(v) : d; };
  const put = (k, v) => store.setItem(k, JSON.stringify(v));
  const P = "preview_props", S = "preview_sheets";
  const cell = v => typeof v === "string" && v[0] === "'" ? v.slice(1) : v;
  const sheet = name => ({
    getMaxRows: () => 1000, setFrozenRows() {}, setRightToLeft() {},
    getLastRow: () => load(S, {})[name].length,
    getDataRange: () => ({ getValues: () => load(S, {})[name] }),
    getRange: (r, c, h, w) => ({
      setNumberFormat() { return this; },
      setValue(v) { this.setValues([[v]]); },
      setValues(vals) {
        const all = load(S, {}), g = all[name];
        vals.forEach((line, i) => {
          while (g.length < r + i) g.push([]);
          line.forEach((v, j) => { g[r - 1 + i][c - 1 + j] = cell(v); });
        });
        put(S, all);
      }
    })
  });
  return {
    PropertiesService: { getScriptProperties: () => ({
      getProperty: k => { const p = load(P, {}); return k in p ? p[k] : null; },
      setProperty: (k, v) => { const p = load(P, {}); p[k] = String(v); put(P, p); },
      deleteProperty: k => { const p = load(P, {}); delete p[k]; put(P, p); },
      getProperties: () => load(P, {})
    }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: { JSON: "json" }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) },
    Utilities: { getUuid: () => crypto.randomUUID() },
    SpreadsheetApp: { getActive: () => ({
      getSheetByName: n => n in load(S, {}) ? sheet(n) : null,
      insertSheet: n => { const a = load(S, {}); a[n] = []; put(S, a); return sheet(n); }
    }) }
  };
}
if (typeof module !== "undefined") module.exports = makeServices;
