/* Moteur de rapprochement SYNAPSE -> GRIST (BDD_SYNAPSE_2026). Sans dépendance. */
(function (root) {
  'use strict';

  /* ---------- CSV ---------- */
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    var firstLine = text.split(/\r?\n/, 1)[0] || '';
    var semi = (firstLine.match(/;/g) || []).length, comma = (firstLine.match(/,/g) || []).length;
    var tab = (firstLine.match(/\t/g) || []).length;
    var d = tab > semi && tab > comma ? '\t' : (semi > comma ? ';' : ',');
    var rows = [], row = [], cur = '', q = false, i = 0, n = text.length;
    while (i < n) {
      var c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i += 2; continue; } q = false; i++; continue; }
        cur += c; i++; continue;
      }
      if (c === '"') { q = true; i++; continue; }
      if (c === d) { row.push(cur); cur = ''; i++; continue; }
      if (c === '\r') { i++; continue; }
      if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; i++; continue; }
      cur += c; i++;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    rows = rows.filter(function (r) { return !(r.length === 1 && r[0] === ''); });
    var headers = rows.shift() || [];
    return { headers: headers, rows: rows, delimiter: d };
  }
  function toRecords(p) {
    return p.rows.map(function (r) {
      var o = {};
      for (var j = 0; j < p.headers.length; j++) o[p.headers[j]] = r[j] === undefined ? '' : r[j];
      return o;
    });
  }
  function csvEscape(v, d) {
    v = v == null ? '' : String(v);
    return (v.indexOf(d) >= 0 || v.indexOf('"') >= 0 || v.indexOf('\n') >= 0 || v.indexOf('\r') >= 0) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCSV(headers, records, d) {
    d = d || ',';
    var out = [headers.map(function (h) { return csvEscape(h, d); }).join(d)];
    records.forEach(function (r) { out.push(headers.map(function (h) { return csvEscape(r[h], d); }).join(d)); });
    return '﻿' + out.join('\r\n') + '\r\n';
  }

  /* ---------- Normalisation ---------- */
  var NUM = /^-?\d+([.,]\d+)?$/;
  function cv(v) { // valeur comparable
    if (v == null) return '';
    v = String(v).replace(/ /g, ' ').replace(/\r\n?/g, '\n').trim();
    if (v === '') return '';
    if (NUM.test(v)) { var f = Number(v.replace(',', '.')); return String(f); }
    return v.replace(/[ \t]+/g, ' ');
  }
  function fold(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function foldRisk(s) { return fold(s).split(' ').map(function (w) { return w.length > 3 ? w.replace(/s$/, '') : w; }).join(' '); }
  function parseDate(s) {
    var m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || '').trim());
    if (!m) { m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '').trim()); if (!m) return null; return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5; }
    return Date.UTC(+m[3], +m[2] - 1, +m[1]) / 864e5;
  }
  function yearOf(s) { var m = /(\d{4})\s*$/.exec(String(s || '')); if (m) return +m[1]; m = /^(\d{4})-/.exec(String(s || '')); return m ? +m[1] : null; }
  function bigrams(s) { s = s.replace(/ /g, ''); var o = {}, n = 0; for (var i = 0; i < s.length - 1; i++) { var b = s.substr(i, 2); o[b] = (o[b] || 0) + 1; n++; } return { m: o, n: n }; }
  function dice(a, b) {
    if (!a || !b) return 0; if (a === b) return 1;
    var A = bigrams(a), B = bigrams(b); if (!A.n || !B.n) return 0;
    var inter = 0; for (var k in A.m) if (B.m[k]) inter += Math.min(A.m[k], B.m[k]);
    return 2 * inter / (A.n + B.n);
  }
  function nameSim(a, b) {
    a = fold(a).replace(/\b20\d\d\b/g, '').trim(); b = fold(b).replace(/\b20\d\d\b/g, '').trim();
    if (!a || !b) return null; if (a === b) return 1;
    var ta = a.split(' '), tb = b.split(' '), sb = {}; tb.forEach(function (t) { sb[t] = 1; });
    var common = ta.filter(function (t) { return sb[t]; }).length;
    var cont = common / Math.min(ta.length, tb.length) * 0.9;
    return Math.max(dice(a, b), cont);
  }

  /* ---------- Clé & contenu ---------- */
  var C = { niv: 'Niveau administratif', date: 'Date', etat: 'État', type: "Type d'exercice", trisque: 'Type de risque', risque: 'Risque', nom: 'Nom', empl: 'Emplacement' };
  function exactKey(r) { return [fold(r[C.niv]), cv(r[C.date]), fold(r[C.nom]), fold(r[C.type])].join('|'); }
  function contentSim(g, s, cols) {
    var eq = 0, tot = 0;
    for (var i = 0; i < cols.length; i++) {
      var a = cv(g[cols[i]]), b = cv(s[cols[i]]);
      if (a === '' && b === '') continue; tot++; if (a === b) eq++;
    }
    return tot ? eq / tot : 1;
  }
  function diffs(g, s, cols) {
    var out = [];
    cols.forEach(function (c) { if (cv(g[c]) !== cv(s[c])) out.push({ col: c, from: g[c] == null ? '' : g[c], to: s[c] == null ? '' : s[c] }); });
    return out;
  }
  function hash24(str) { // 96 bits, déterministe (cyrb128)
    var h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (var i = 0, k; i < str.length; i++) {
      k = str.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    function hx(x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }
    return (hx(h1 ^ h2 ^ h3 ^ h4) + hx(h2 ^ h1) + hx(h3 ^ h1)).slice(0, 24);
  }
  function newKey(s, year, taken) {
    var base = [fold(s[C.niv]), cv(s[C.date]), fold(s[C.nom]), fold(s[C.type]), fold(s[C.risque])].join('|');
    var k = 'SYNAPSE' + year + '-' + hash24(base), n = 1;
    while (taken[k]) { k = 'SYNAPSE' + year + '-' + hash24(base + '#' + (n++)); }
    taken[k] = 1; return k;
  }

  /* ---------- Score fuzzy ---------- */
  function score(g, s) {
    var w = 0, t = 0, info = {};
    var ns = nameSim(g[C.nom], s[C.nom]); info.name = ns;
    if (ns !== null) { w += 45; t += 45 * ns; }
    var dg = parseDate(g[C.date]), ds = parseDate(s[C.date]); info.dd = null;
    if (dg !== null && ds !== null) {
      var dd = Math.abs(dg - ds); info.dd = dd;
      var f = dd === 0 ? 1 : dd <= 3 ? 0.9 : dd <= 14 ? 0.7 : dd <= 45 ? 0.45 : dd <= 130 ? 0.2 : (Math.abs(dd - 365) <= 20 ? 0.2 : 0);
      w += 25; t += 25 * f;
    }
    var rg = foldRisk(g[C.risque]), rs = foldRisk(s[C.risque]);
    if (rg && rs) { w += 15; var rf = rg === rs ? 1 : (fold(g[C.trisque]) && fold(g[C.trisque]) === fold(s[C.trisque]) ? 0.3 : 0); t += 15 * rf; info.risk = rf; }
    if (fold(g[C.type]) && fold(s[C.type])) { w += 8; t += 8 * (fold(g[C.type]) === fold(s[C.type]) ? 1 : 0); }
    var eg = fold(g[C.empl]), es = fold(s[C.empl]);
    if (eg && es) { w += 4; t += 4 * dice(eg, es); }
    info.score = w ? 100 * t / w : 0; info.w = w;
    return info;
  }

  /* ---------- Rapprochement ---------- */
  function compare(gRecs, sRecs, opt) {
    opt = opt || {}; var years = opt.years || [opt.year || 2026], KEY = opt.keyCol || 'Cle_SYNCHRO';
    var cols = opt.columns || Object.keys(sRecs[0] || {});
    function inS(y) { return y !== null && years.indexOf(y) >= 0; }
    var gm = gRecs.map(function (r, i) { return { r: r, i: i, y: yearOf(r[C.date]), used: false }; });
    var sm = sRecs.map(function (r, i) { return { r: r, i: i, y: yearOf(r[C.date]), used: false }; });
    var pairs = [], ignored = [], taken = {};
    gm.forEach(function (x) { if (x.r[KEY]) taken[x.r[KEY]] = 1; });
    function mk(g, s, tier, sc, how) {
      g.used = s.used = true;
      var d = diffs(g.r, s.r, cols);
      return { g: g.r, s: s.r, gi: g.i, si: s.i, tier: tier, score: sc, how: how, diffs: d, changed: d.length > 0,
        fromYear: g.y, toYear: s.y, moved: inS(g.y) && !inS(s.y) };
    }
    /* A. clé exacte (département, date, nom, type) — toutes années */
    var gk = {}, sk = {};
    gm.forEach(function (x) { (gk[exactKey(x.r)] = gk[exactKey(x.r)] || []).push(x); });
    sm.forEach(function (x) { (sk[exactKey(x.r)] = sk[exactKey(x.r)] || []).push(x); });
    Object.keys(sk).forEach(function (k) {
      var G = (gk[k] || []).slice(), S = sk[k].slice(); if (!G.length) return;
      var cand = [];
      G.forEach(function (g) { S.forEach(function (s) { cand.push([contentSim(g.r, s.r, cols), g, s]); }); });
      cand.sort(function (a, b) { return b[0] - a[0] || a[1].i - b[1].i || a[2].i - b[2].i; });
      cand.forEach(function (c) {
        if (c[1].used || c[2].used) return;
        if (inS(c[1].y)) pairs.push(mk(c[1], c[2], 'certain', 100, 'clé exacte'));
        else { c[1].used = c[2].used = true; ignored.push({ s: c[2].r, why: 'déjà rapprochée hors périmètre' }); }
      });
    });
    /* B. fuzzy par département */
    var gByN = {}; gm.forEach(function (x) { if (!x.used) (gByN[fold(x.r[C.niv])] = gByN[fold(x.r[C.niv])] || []).push(x); });
    var cands = [];
    sm.forEach(function (s) {
      if (s.used) return;
      (gByN[fold(s.r[C.niv])] || []).forEach(function (g) {
        if (g.used) return;
        var gDate = parseDate(g.r[C.date]);
        if (!inS(g.y) && g.y !== null) { // ligne d'une autre année : leurre seulement si date proche
          var ds = parseDate(s.r[C.date]); if (gDate === null || ds === null || Math.abs(gDate - ds) > 90) return;
        }
        var inf = score(g.r, s.r), stub = inf.name === null;
        var nameExact = inf.name === 1;
        var ok = stub ? (inf.dd !== null && inf.dd <= 31 && inf.risk === 1 && inf.score >= 80)
          : (nameExact || (inf.name >= 0.6 && inf.score >= 62) || (inf.name >= 0.35 && inf.dd !== null && inf.dd <= 14 && inf.risk === 1 && inf.score >= 70));
        if (!ok) return;
        cands.push({ g: g, s: s, inf: inf, stub: stub, sc: inf.score + (nameExact ? 20 : 0) });
      });
    });
    cands.sort(function (a, b) { return b.sc - a.sc || a.g.i - b.g.i; });
    cands.forEach(function (c) {
      if (c.g.used || c.s.used) return;
      if (!inS(c.g.y) && c.g.y !== null) { c.g.used = c.s.used = true; ignored.push({ s: c.s.r, why: 'rattachée à une fiche hors périmètre' }); return; }
      var tier = c.stub ? 'valider' : (c.inf.name === 1 || c.inf.score >= 80) ? 'probable' : 'valider';
      if (tier === 'probable' && c.inf.dd !== null && c.inf.dd > 60 && inS(c.s.y)) tier = 'valider';
      pairs.push(mk(c.g, c.s, tier, Math.round(c.inf.score), c.stub ? 'squelette (département + risque + date)' : (c.inf.name === 1 ? 'même nom' : 'nom proche')));
    });
    /* C. restes */
    var added = [], addedOther = [], removed = [], keyless = [];
    sm.forEach(function (s) {
      if (s.used) return;
      if (inS(s.y)) added.push({ s: s.r, key: newKey(s.r, s.y, taken) });
      else addedOther.push(s.r);
    });
    gm.forEach(function (g) {
      if (g.used) return;
      if (inS(g.y)) removed.push({ g: g.r, stub: !g.r[C.type] && !g.r[C.nom] });
      else if (g.y === null) keyless.push(g.r);
    });
    var perYear = years.map(function (y) {
      var gy = gm.filter(function (x) { return x.y === y; }).length, sy = sm.filter(function (x) { return x.y === y; }).length;
      return { year: y, grist: gy, synapse: sy,
        identical: pairs.filter(function (p) { return p.fromYear === y && !p.changed; }).length,
        modified: pairs.filter(function (p) { return p.fromYear === y && p.changed; }).length,
        added: added.filter(function (a) { return yearOf(a.s[C.date]) === y; }).length,
        removed: removed.filter(function (a) { return yearOf(a.g[C.date]) === y; }).length,
        removedNamed: removed.filter(function (a) { return !a.stub && yearOf(a.g[C.date]) === y; }).length };
    });
    return { years: years, perYear: perYear, columns: cols, pairs: pairs, added: added, removed: removed, ignored: ignored, outOfScopeNew: addedOther, noDateGrist: keyless,
      stats: {
        gristYear: gm.filter(function (x) { return inS(x.y); }).length,
        synapseYear: sm.filter(function (x) { return inS(x.y); }).length,
        pairs: pairs.length, identical: pairs.filter(function (p) { return !p.changed; }).length,
        modified: pairs.filter(function (p) { return p.changed; }).length,
        moved: pairs.filter(function (p) { return p.moved; }).length,
        certain: pairs.filter(function (p) { return p.tier === 'certain'; }).length,
        probable: pairs.filter(function (p) { return p.tier === 'probable'; }).length,
        valider: pairs.filter(function (p) { return p.tier === 'valider'; }).length,
        added: added.length, removed: removed.length, removedStubs: removed.filter(function (r) { return r.stub; }).length,
        outOfScopeNew: addedOther.length, ignored: ignored.length
      } };
  }

  root.SynapseEngine = { parseCSV: parseCSV, toRecords: toRecords, toCSV: toCSV, compare: compare, cv: cv, fold: fold, parseDate: parseDate, yearOf: yearOf, hash24: hash24, C: C, csvEscape: csvEscape };
  if (typeof module !== 'undefined') module.exports = root.SynapseEngine;
})(typeof window !== 'undefined' ? window : globalThis);
