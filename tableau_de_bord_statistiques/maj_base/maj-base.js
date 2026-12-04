/* Onglet « Mise à jour base GRIST » du widget statistiques.
   Compare l'export SYNAPSE (CSV) à la table BDD_SYNAPSE_2026 et applique mises à jour, ajouts et suppressions.
   SYNAPSE fait foi. Nécessite synapse-engine.js et l'accès complet au document GRIST. */
(function () {
  'use strict';
  var E = window.SynapseEngine, C = E.C;
  var TABLE = 'BDD_SYNAPSE_2026', KEY = 'Cle_SYNCHRO';
  var root = null, opts = null;
  var $ = function (id) { return root.querySelector('#mb-' + id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(n) { return Number(n).toLocaleString('fr-FR'); }
  var state = { sFile: null, S: null, G: null, res: null, items: [], gristMeta: null, years: [2026], yl: '2026', notes: [] };

  /* =================== Adaptateur GRIST =================== */
  var GA = {
    api: null,
    timed: function (p) { return Promise.race([p, new Promise(function (_, ko) { setTimeout(function () { ko(new Error('GRIST ne répond pas : vérifier l’accès complet au document dans les options du widget.')); }, 20000); })]); },
    rows: function (t) { var ids = t.id || [], out = []; for (var i = 0; i < ids.length; i++) { var o = {}; for (var k in t) o[k] = t[k][i]; out.push(o); } return out; },
    meta: async function (api) {
      var tabs = GA.rows(await GA.timed(api.fetchTable('_grist_Tables'))), cols = GA.rows(await GA.timed(api.fetchTable('_grist_Tables_column')));
      var t = tabs.filter(function (r) { return r.tableId === TABLE; })[0];
      if (!t) throw new Error('La table ' + TABLE + ' est introuvable dans ce document GRIST.');
      var byLabel = {}, byId = {};
      cols.filter(function (c) { return c.parentId === t.id && String(c.colId).indexOf('gristHelper_') !== 0; }).forEach(function (c) {
        var m = { colId: c.colId, label: c.label || c.colId, type: c.type || 'Any', formula: !!c.isFormula && !!c.formula, widgetOptions: c.widgetOptions };
        byLabel[m.label] = m; byId[m.colId] = m;
      });
      return { byLabel: byLabel, byId: byId };
    },
    pad: function (n) { return (n < 10 ? '0' : '') + n; },
    toText: function (v, type) {
      if (v == null) return '';
      if (type === 'Date' || type === 'DateTime') {
        if (typeof v === 'number') { var d = new Date(v * 1000); return GA.pad(d.getUTCDate()) + '/' + GA.pad(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear(); }
        return String(v);
      }
      if (type === 'ChoiceList') return Array.isArray(v) ? v.slice(1).join(',') : String(v);
      if (type === 'Bool') return v ? 'Oui' : 'Non';
      if (Array.isArray(v)) return v.join(',');
      return String(v);
    },
    fromText: function (txt, type) {
      txt = txt == null ? '' : String(txt);
      if (type === 'Numeric') return txt === '' ? null : Number(txt.replace(',', '.'));
      if (type === 'Int') return txt === '' ? null : Math.round(Number(txt.replace(',', '.')));
      if (type === 'Date') { var d = E.parseDate(txt); return d === null ? null : d * 86400; }
      if (type === 'ChoiceList') return txt === '' ? null : ['L'].concat(txt.split(',').map(function (x) { return x.trim(); }).filter(Boolean));
      return txt;
    },
    unsupported: function (type) { return /^Ref/.test(type) || type === 'Attachments' || type === 'Bool' || type === 'DateTime'; },
    load: async function (api, headers) {
      var meta = await GA.meta(api); state.gristMeta = meta;
      var missing = [], formulas = [], unsupported = [], cmp = [];
      headers.forEach(function (h) {
        var m = meta.byLabel[h];
        if (!m) { missing.push(h); return; }
        if (m.formula) { formulas.push(h); return; }
        if (GA.unsupported(m.type)) { unsupported.push(h + ' (' + m.type + ')'); return; }
        cmp.push(h);
      });
      if (!meta.byLabel[KEY]) throw new Error('La colonne ' + KEY + ' est absente de ' + TABLE + '.');
      var t = await GA.timed(api.fetchTable(TABLE)), n = (t.id || []).length, recs = [];
      for (var i = 0; i < n; i++) {
        var o = { __id: t.id[i] };
        Object.keys(meta.byLabel).forEach(function (lab) {
          var m = meta.byLabel[lab]; if (t[m.colId]) o[lab] = GA.toText(t[m.colId][i], m.type);
        });
        recs.push(o);
      }
      return { records: recs, columns: cmp, missing: missing, formulas: formulas, unsupported: unsupported };
    },
    apply: async function (api, plan) {
      var meta = state.gristMeta, actions = [];
      function colsFor(recs, cols) {
        var out = {}; cols.forEach(function (lab) { var m = meta.byLabel[lab]; out[m.colId] = recs.map(function (r) { return GA.fromText(r[lab], m.type); }); }); return out;
      }
      var cols = state.res.columns;
      var groups = {};
      plan.updates.forEach(function (p) { var c = (p.cols || cols).slice().sort(), k = c.join('\u0001'); (groups[k] = groups[k] || { cols: c, ups: [] }).ups.push(p); });
      Object.keys(groups).forEach(function (k) { var g = groups[k]; actions.push(['BulkUpdateRecord', TABLE, g.ups.map(function (p) { return p.g.__id; }), colsFor(g.ups.map(function (p) { return p.s; }), g.cols)]); });
      if (plan.adds.length) {
        var allCols = [KEY].concat(cols.filter(function (c) { return c !== KEY; })), recs = plan.adds.map(function (a) { var r = Object.assign({}, a.s); r[KEY] = a.key; return r; });
        actions.push(['BulkAddRecord', TABLE, recs.map(function () { return null; }), colsFor(recs, allCols)]);
      }
      if (plan.removes.length) actions.push(['BulkRemoveRecord', TABLE, plan.removes.map(function (r) { return r.g.__id; })]);
      if (!actions.length) return 0;
      await api.applyUserActions(actions);
      return actions.length;
    }
  };

  /* =================== Éléments de revue =================== */
  function itemKey(i) { return i.kind === 'update' ? 'u:' + i.p.g.__id : i.kind === 'add' ? 'a:' + i.a.key : 'r:' + i.x.g.__id; }
  function buildItems() {
    var r = state.res, it = [], prev = {};
    (state.items || []).forEach(function (i) { prev[itemKey(i)] = i; });
    r.pairs.forEach(function (p, i) {
      if (!p.changed) return;
      it.push({ id: 'u' + i, kind: 'update', p: p, on: true, keep: {} });
    });
    r.added.forEach(function (a, i) { it.push({ id: 'a' + i, kind: 'add', a: a, on: true }); });
    r.removed.forEach(function (x, i) { it.push({ id: 'r' + i, kind: x.stub ? 'stub' : 'remove', x: x, on: true }); });
    it.forEach(function (i) { var o = prev[itemKey(i)]; if (o) { i.on = o.on; if (o.keep) i.keep = o.keep; } }); // les choix déjà faits sont conservés après une application
    state.items = it;
  }
  function sel(kind) { return state.items.filter(function (i) { return i.kind === kind && i.on; }); }
  function applied(i) { return i.p.diffs.filter(function (d) { return !i.keep[d.col]; }); }
  /* Plan d'écriture d'un seul onglet : kind = update | add | remove | stub */
  function planFor(kind) {
    var p = { updates: [], adds: [], removes: [] };
    if (kind === 'update') sel('update').forEach(function (i) {
      var ds = applied(i); if (!ds.length) return;
      var s = Object.assign({}, i.p.g); ds.forEach(function (d) { s[d.col] = i.p.s[d.col]; });
      p.updates.push({ g: i.p.g, s: s, cols: ds.map(function (d) { return d.col; }), nb: ds.length });
    });
    else if (kind === 'add') p.adds = sel('add').map(function (i) { return i.a; });
    else if (kind === 'remove' || kind === 'stub') p.removes = sel(kind).map(function (i) { return i.x; });
    return p;
  }
  var ACT = {
    update: { btn: 'Appliquer les mises à jour', unit: 'fiche(s) à mettre à jour', done: 'fiche(s) mise(s) à jour' },
    add: { btn: 'Ajouter les nouvelles fiches', unit: 'fiche(s) à ajouter', done: 'fiche(s) ajoutée(s)' },
    remove: { btn: 'Supprimer les fiches de GRIST', unit: 'fiche(s) à supprimer de GRIST', done: 'fiche(s) supprimée(s)' },
    stub: { btn: 'Supprimer les squelettes de GRIST', unit: 'squelette(s) à supprimer de GRIST', done: 'squelette(s) supprimé(s)' }
  };
  function countFor(kind) { var p = planFor(kind); return p.updates.length + p.adds.length + p.removes.length; }


  /* =================== Lecture et comparaison =================== */
  function readFile(f) { return new Promise(function (ok, ko) { var r = new FileReader(); r.onload = function () { ok(r.result); }; r.onerror = function () { ko(r.error); }; r.readAsText(f, 'utf-8'); }); }
  function setStatus(msg, bad) { var el = $('status'); el.textContent = msg || ''; el.className = 'mb-status' + (bad ? ' bad' : ''); }
  function selectedYears() { return Array.prototype.slice.call(root.querySelectorAll('.mb-yr:checked')).map(function (x) { return Number(x.value); }).sort(); }

  async function run() {
    setStatus('Lecture de GRIST et comparaison en cours…'); $('go').disabled = true;
    try {
      if (!state.sFile) throw new Error('Choisissez l’export SYNAPSE (CSV).');
      var sp = E.parseCSV(await readFile(state.sFile));
      if (sp.headers.indexOf(C.date) < 0 || sp.headers.indexOf(C.niv) < 0) throw new Error('Le fichier ne contient pas les colonnes attendues (« ' + C.niv + ' », « ' + C.date + ' »).');
      state.years = selectedYears();
      if (!state.years.length) throw new Error('Cochez au moins une année à mettre à jour.');
      state.yl = state.years.join('-');
      var S = E.toRecords(sp), notes = [];
      var r = await GA.load(GA.api, sp.headers);
      if (r.missing.length) notes.push('Colonnes SYNAPSE absentes de GRIST (non comparées) : ' + r.missing.join(', '));
      if (r.formulas.length) notes.push('Colonnes de formule GRIST (non modifiées) : ' + r.formulas.join(', '));
      if (r.unsupported.length) notes.push('Colonnes de type non géré (non comparées) : ' + r.unsupported.join(', '));
      var cols = r.columns.filter(function (c) { return c !== KEY; });
      state.S = S; state.G = r.records;
      state.res = E.compare(r.records, S, { years: state.years, columns: cols, keyCol: KEY });
      state.res.perYear.forEach(function (y) {
        if (y.grist && y.removedNamed > 0.25 * y.grist) notes.push('Attention ' + y.year + ' : ' + y.removedNamed + ' fiches GRIST sur ' + y.grist + ' sont absentes de SYNAPSE (plus de 25 %). Vérifier que l’export SYNAPSE couvre bien cette année avant toute suppression.');
        if (y.grist && !y.synapse) notes.push('Attention ' + y.year + ' : aucune fiche ' + y.year + ' dans l’export SYNAPSE ; toutes les fiches GRIST de cette année seraient supprimées.');
      });
      state.notes = notes; buildItems(); render(); setStatus('');
      $('results').hidden = false;
    } catch (e) { setStatus(e.message || String(e), true); }
    finally { $('go').disabled = false; }
  }


  /* =================== Rendu =================== */
  var TABS = [['update', 'À mettre à jour'], ['add', 'Nouvelles fiches'], ['remove', 'Absentes de SYNAPSE'], ['stub', 'Squelettes de programmation'], ['other', 'Hors périmètre']];
  var curTab = 'update', filterTxt = '';
  function label(r) { return esc(r[C.niv]) + ' — ' + esc(r[C.nom] || '(sans nom)'); }
  function chips(p) {
    var h = '';
    if (p.moved) h += '<span class="mb-chip mb-chip-b">Reportée en ' + (p.toYear || '?') + '</span>';
    var e = p.diffs.filter(function (d) { return d.col === C.etat; })[0];
    if (e) h += '<span class="mb-chip">' + esc(e.from || '∅') + ' → ' + esc(e.to || '∅') + '</span>';
    var d = p.diffs.filter(function (d) { return d.col === C.date; })[0];
    if (d && !p.moved) h += '<span class="mb-chip">Date ' + esc(d.from || '∅') + ' → ' + esc(d.to) + '</span>';
    return h;
  }
  function tierTxt(t) { return t === 'certain' ? 'Certaine' : t === 'probable' ? 'Probable' : 'À valider'; }
  function render() {
    var r = state.res, st = r.stats;
    var cards = [
      ['Fiches GRIST (' + state.yl + ')', st.gristYear, ''], ['Fiches SYNAPSE (' + state.yl + ')', st.synapseYear, ''],
      ['Identiques', st.identical, 'Aucune action'], ['À mettre à jour', st.modified, st.moved + ' reportée(s) hors périmètre'],
      ['Nouvelles fiches', st.added, 'Absentes de GRIST'], ['Absentes de SYNAPSE', st.removed, st.removedStubs + ' squelette(s) de programmation']
    ];
    $('cards').innerHTML = cards.map(function (c) { return '<div class="mb-card"><div class="mb-n">' + fmt(c[1]) + '</div><div class="mb-l">' + esc(c[0]) + '</div><div class="mb-s">' + esc(c[2]) + '</div></div>'; }).join('');
    $('peryear').innerHTML = '<div class="mb-wrap"><table class="mb-t"><thead><tr><th>Année</th><th>GRIST</th><th>SYNAPSE</th><th>Identiques</th><th>À mettre à jour</th><th>À ajouter</th><th>À supprimer</th></tr></thead><tbody>' + r.perYear.map(function (y) { return '<tr><th>' + y.year + '</th><td>' + fmt(y.grist) + '</td><td>' + fmt(y.synapse) + '</td><td>' + fmt(y.identical) + '</td><td>' + fmt(y.modified) + '</td><td>' + fmt(y.added) + '</td><td>' + fmt(y.removed) + '</td></tr>'; }).join('') + '</tbody></table></div><p class="mb-muted">Mises à jour comptées selon l’année de la fiche GRIST avant modification ; ajouts selon l’année SYNAPSE.</p>';
    $('notes').innerHTML = state.notes.map(function (n) { return '<p class="mb-note">' + esc(n) + '</p>'; }).join('');
    var counts = { update: 0, add: 0, remove: 0, stub: 0, other: r.outOfScopeNew.length + r.noDateGrist.length };
    state.items.forEach(function (i) { counts[i.kind]++; });
    $('tabs').innerHTML = TABS.map(function (t) { return '<button type="button" role="tab" class="mb-tab' + (t[0] === curTab ? ' on' : '') + '" data-tab="' + t[0] + '" aria-selected="' + (t[0] === curTab) + '">' + t[1] + ' <span class="mb-cnt">' + fmt(counts[t[0]]) + '</span></button>'; }).join('');
    renderList(); renderActions();
  }
  function renderList() {
    var r = state.res, el = $('list'), f = filterTxt.toLowerCase(), html = '';
    var ft = function (s) { return !f || s.toLowerCase().indexOf(f) >= 0; };
    if (curTab === 'other') {
      html += '<p class="mb-muted">Éléments hors du périmètre (' + state.yl + ') : aucune action n’est proposée.</p><ul>';
      r.outOfScopeNew.forEach(function (s) { html += '<li>SYNAPSE — ' + label(s) + ' — ' + esc(s[C.date]) + ' (nouvelle fiche d’une autre année, non intégrée)</li>'; });
      r.noDateGrist.forEach(function (g) { html += '<li>GRIST — ' + esc(g[C.niv]) + ' — ' + esc(g[C.etat]) + ' — sans date, ' + esc(g[KEY]) + ' (hors année, non modifiée)</li>'; });
      html += '</ul><p class="mb-muted">' + fmt(r.stats.ignored) + ' fiche(s) SYNAPSE d’autres années sont déjà rattachées à des fiches GRIST hors périmètre.</p>';
      el.innerHTML = html; return;
    }
    var items = state.items.filter(function (i) { return i.kind === curTab; });
    var hints = {
      update: 'Fiches GRIST rapprochées d’une fiche SYNAPSE dont le contenu a changé. Par défaut, toutes les corrections de SYNAPSE sont retenues. Décocher une fiche pour ne pas la mettre à jour ; ouvrir « Choisir les corrections » pour retenir, champ par champ, la valeur de SYNAPSE ou conserver celle de GRIST. Les rapprochements « À valider » restent à contrôler.',
      add: 'Fiches SYNAPSE (' + state.yl + ') sans équivalent dans GRIST. Une clé ' + KEY + ' est générée. Décocher une fiche pour ne pas l’ajouter.',
      remove: 'Fiches (' + state.yl + ') présentes dans GRIST et absentes de SYNAPSE (supprimées, ou saisies hors SYNAPSE). SYNAPSE faisant foi, elles sont cochées pour suppression ; décocher une fiche pour la conserver dans GRIST.',
      stub: 'Fiches prévisionnelles de GRIST sans nom ni type, sans équivalent dans SYNAPSE. SYNAPSE faisant foi, elles sont cochées pour suppression ; décocher une fiche pour la conserver dans GRIST.'
    };
    html += '<p class="mb-muted">' + hints[curTab] + '</p><div class="mb-bar"><button type="button" class="mb-btn-s" data-all="1">Tout cocher</button><button type="button" class="mb-btn-s" data-all="0">Tout décocher</button></div>';
    items.forEach(function (i) {
      var line, sub = '', body = '';
      if (i.kind === 'update') {
        var p = i.p; line = label(p.s); if (!ft(line + ' ' + p.s[C.date] + ' ' + p.diffs.map(function (d) { return d.col; }).join(' '))) return;
        sub = esc(p.s[C.date]) + ' · ' + chips(p) + ' <span class="mb-muted">' + p.diffs.length + ' champ(s) modifié(s) · rapprochement ' + tierTxt(p.tier) + (p.tier === 'certain' ? '' : ' (' + esc(p.how) + ', ' + p.score + ' %)') + '</span>';
        body = '<div class="mb-wrap"><table class="mb-t"><thead><tr><th>Champ</th><th>GRIST (actuel)</th><th>SYNAPSE</th><th>Correction à apporter</th></tr></thead><tbody>' + p.diffs.map(function (d) { var k = i.keep[d.col]; return '<tr><th>' + esc(d.col) + '</th><td>' + esc(d.from) + '</td><td>' + esc(d.to) + '</td><td><select data-id="' + i.id + '" data-col="' + esc(d.col) + '" aria-label="Correction pour ' + esc(d.col) + '"><option value="s"' + (k ? '' : ' selected') + '>Valeur SYNAPSE</option><option value="g"' + (k ? ' selected' : '') + '>Conserver GRIST</option></select></td></tr>'; }).join('') + '</tbody></table></div>';
      } else if (i.kind === 'add') {
        var s = i.a.s; line = label(s); if (!ft(line + ' ' + s[C.date])) return;
        sub = esc(s[C.date]) + ' · ' + esc(s[C.etat]) + ' · ' + esc(s[C.type]) + ' · ' + esc(s[C.risque]) + ' <span class="mb-muted">clé ' + esc(i.a.key) + '</span>';
      } else {
        var g = i.x.g; line = esc(g[C.niv]) + ' — ' + esc(g[C.nom] || '(sans nom)'); if (!ft(line + ' ' + g[C.date])) return;
        sub = esc(g[C.date]) + ' · ' + esc(g[C.etat]) + ' · ' + esc(g[C.type] || 'type non renseigné') + ' · ' + esc(g[C.risque]) + ' <span class="mb-muted">' + esc(g[KEY]) + '</span>';
      }
      html += '<div class="mb-it"><label class="mb-row"><input type="checkbox" data-id="' + i.id + '"' + (i.on ? ' checked' : '') + '><span class="mb-tt"><b>' + line + '</b><br>' + sub + '</span></label>' + (body ? '<details><summary><span>Choisir les corrections — <span class="mb-nf">' + nfText(i) + '</span></span></summary>' + body + '</details>' : '') + '</div>';
    });
    if (!items.length) html += '<p class="mb-muted">Aucun élément.</p>';
    el.innerHTML = html;
  }
  function nfText(i) { return applied(i).length + ' champ(s) retenu(s) sur ' + i.p.diffs.length; }
  function renderActions() {
    var k = curTab, a = ACT[k];
    $('confirmBox').hidden = true;
    if (!a) { $('summary').textContent = 'Aucune action d’écriture n’est proposée pour cet onglet.'; $('apply').hidden = true; return; }
    $('apply').hidden = false;
    var total = state.items.filter(function (i) { return i.kind === k; }).length, n = countFor(k);
    var extra = '';
    if (k === 'update') { var p = planFor('update'), nb = 0; p.updates.forEach(function (u) { nb += u.nb; }); extra = ' (' + fmt(nb) + ' champ(s))'; }
    $('summary').innerHTML = '<b>' + fmt(n) + '</b> ' + a.unit + ' sur ' + fmt(total) + extra + ' — onglet « ' + esc(TABS.filter(function (t) { return t[0] === k; })[0][1]) + ' »';
    $('apply').textContent = a.btn + (n ? ' (' + fmt(n) + ')' : '');
    $('apply').disabled = !n;
  }

  /* =================== Exports et application =================== */
  function download(name, text) {
    var b = new Blob([text], { type: 'text/csv;charset=utf-8' }), u = URL.createObjectURL(b), a = document.createElement('a');
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 1500);
  }
  function stamp() { var d = new Date(), p2 = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()); }
  function exportReport() {
    var cols = ['Action', 'Statut', 'Confiance', 'Cle_SYNCHRO', 'Département', 'Date GRIST', 'Date SYNAPSE', 'État GRIST', 'État SYNAPSE', 'Nom GRIST', 'Nom SYNAPSE', 'Champs modifiés', 'Retenue', 'Champs retenus'], rows = [];
    state.res.pairs.forEach(function (p, i) {
      var it = state.items.filter(function (x) { return x.id === 'u' + i; })[0];
      rows.push({ Action: p.changed ? 'Mise à jour' : 'Aucune', Statut: p.changed ? 'Modifiée' : 'Identique', Confiance: tierTxt(p.tier), Cle_SYNCHRO: p.g[KEY], 'Département': p.s[C.niv], 'Date GRIST': p.g[C.date], 'Date SYNAPSE': p.s[C.date], 'État GRIST': p.g[C.etat], 'État SYNAPSE': p.s[C.etat], 'Nom GRIST': p.g[C.nom], 'Nom SYNAPSE': p.s[C.nom], 'Champs modifiés': p.diffs.map(function (d) { return d.col; }).join(' | '), Retenue: it ? (it.on && applied(it).length ? 'Oui' : 'Non') : '', 'Champs retenus': it ? applied(it).map(function (d) { return d.col; }).join(' | ') : '' });
    });
    state.items.forEach(function (i) {
      if (i.kind === 'add') rows.push({ Action: 'Ajout', Statut: 'Nouvelle', Cle_SYNCHRO: i.a.key, 'Département': i.a.s[C.niv], 'Date SYNAPSE': i.a.s[C.date], 'État SYNAPSE': i.a.s[C.etat], 'Nom SYNAPSE': i.a.s[C.nom], Retenue: i.on ? 'Oui' : 'Non' });
      if (i.kind === 'remove' || i.kind === 'stub') rows.push({ Action: 'Suppression', Statut: i.kind === 'stub' ? 'Squelette absent de SYNAPSE' : 'Absente de SYNAPSE', Cle_SYNCHRO: i.x.g[KEY], 'Département': i.x.g[C.niv], 'Date GRIST': i.x.g[C.date], 'État GRIST': i.x.g[C.etat], 'Nom GRIST': i.x.g[C.nom], Retenue: i.on ? 'Oui' : 'Non' });
    });
    download('rapport_comparaison_' + state.yl + '_' + stamp() + '.csv', E.toCSV(cols, rows));
  }
  function backupCsv(p) {
    var ids = {}; p.updates.concat(p.removes).forEach(function (x) { ids[x.g[KEY]] = 1; });
    return E.toCSV([KEY].concat(state.res.columns), state.G.filter(function (g) { return ids[g[KEY]]; }));
  }
  /* Date de l'export SYNAPSE lue dans le nom du fichier (export_exercices_2026-12-04.csv ou 20261204) ; null sinon */
  function exportDate(name) {
    var m = /(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/.exec(String(name || ''));
    if (!m) return null; var mo = +m[2], d = +m[3];
    return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? m[1] + '-' + m[2] + '-' + m[3] : null;
  }
  async function applyGrist() {
    var kind = state.pending, a = ACT[kind], p = planFor(kind), btn = $('apply'), nb = p.updates.length + p.adds.length + p.removes.length;
    btn.disabled = true; $('confirmBox').hidden = true;
    $('applyMsg').className = 'mb-status'; $('applyMsg').textContent = 'Sauvegarde puis écriture en cours…';
    try {
      if (p.updates.length || p.removes.length) { try { download('sauvegarde_avant_' + kind + '_' + state.yl + '_' + stamp() + '.csv', backupCsv(p)); } catch (e) { /* téléchargement bloqué : l'historique GRIST fait foi */ } }
      var n = await GA.apply(GA.api, p);
      var sp = E.parseCSV(await readFile(state.sFile)), r = await GA.load(GA.api, sp.headers);
      var cols = r.columns.filter(function (c) { return c !== KEY; });
      var res2 = E.compare(r.records, E.toRecords(sp), { years: state.years, columns: cols, keyCol: KEY });
      $('applyMsg').textContent = 'Terminé : ' + fmt(nb) + ' ' + a.done + ' (' + n + ' opération(s) GRIST, annulables dans l’historique de GRIST). Reste à traiter : ' + fmt(res2.stats.modified) + ' mise(s) à jour, ' + fmt(res2.stats.added) + ' ajout(s), ' + fmt(res2.stats.removed) + ' suppression(s) — ce qui n’a pas été retenu ou relève d’un autre onglet.';
      state.G = r.records; state.res = res2; buildItems(); render();
      if (opts && typeof opts.onApplied === 'function') {
        try { await opts.onApplied({ kind: kind, count: nb, years: state.years.slice(), exportDate: exportDate(state.sFile && state.sFile.name) }); }
        catch (e) { $('applyMsg').textContent += ' Attention : la date de mise à jour n’a pas pu être enregistrée dans la table PARAMETRES (' + (e.message || e) + ').'; }
      }
    } catch (e) { $('applyMsg').className = 'mb-status bad'; $('applyMsg').textContent = 'Échec : ' + (e.message || e) + ' — vérifier l’état de la table ; l’historique de GRIST permet d’annuler les opérations déjà passées.'; renderActions(); }
  }

  /* =================== Montage =================== */
  var CSS = '#viewUpdate .mb-panel{background:#fff;border:1px solid var(--line);padding:22px;margin-bottom:20px}' +
    '#viewUpdate .mb-files{display:flex;gap:18px;align-items:flex-end;flex-wrap:wrap}' +
    '#viewUpdate fieldset.mb-yrs{border:1px solid var(--line);margin:0;padding:6px 12px 8px}#viewUpdate .mb-yrs legend{font-size:12px;color:var(--muted)}#viewUpdate .mb-yrs label{margin-right:14px}' +
    '#viewUpdate .mb-btn{background:#000091;color:#fff;border:1px solid #000091;padding:9px 18px;font-weight:600;cursor:pointer}#viewUpdate .mb-btn:disabled{background:#eee;color:#666;border-color:#eee;cursor:not-allowed}' +
    '#viewUpdate .mb-btn-o,#viewUpdate .mb-btn-s{background:#fff;color:#000091;border:1px solid #000091;padding:9px 16px;font-weight:600;cursor:pointer}#viewUpdate .mb-btn-s{padding:4px 10px;font-weight:400;font-size:13px}' +
    '#viewUpdate .mb-status{margin-top:12px;color:#3a3a3a;min-height:1.2em}#viewUpdate .mb-status.bad{font-weight:700;color:#161616;border-left:4px solid #000091;background:#f5f5fe;padding:8px 12px}' +
    '#viewUpdate .mb-cards{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:14px}@media(max-width:760px){#viewUpdate .mb-cards{grid-template-columns:repeat(2,1fr)}}' +
    '#viewUpdate .mb-card{background:#f5f5fe;border-top:3px solid #000091;padding:12px 14px}#viewUpdate .mb-n{font-size:28px;font-weight:700;color:#000091;line-height:1.1}#viewUpdate .mb-l{font-weight:600}#viewUpdate .mb-s,#viewUpdate .mb-muted{color:#666;font-size:12.5px}' +
    '#viewUpdate .mb-note{background:#f6f6f6;border-left:4px solid #000091;padding:8px 12px;margin:10px 0;font-size:13px}' +
    '#viewUpdate .mb-tabs{display:flex;flex-wrap:wrap;border-bottom:1px solid #000091;margin:10px 0}#viewUpdate .mb-tab{background:#fff;border:1px solid #eee;border-bottom:0;padding:9px 14px;cursor:pointer;margin-right:2px}#viewUpdate .mb-tab.on{border-color:#000091;color:#000091;font-weight:700;margin-bottom:-1px;border-bottom:2px solid #fff}' +
    '#viewUpdate .mb-cnt{display:inline-block;background:#f5f5fe;color:#000091;padding:0 7px;border-radius:10px;font-size:12px;margin-left:4px}#viewUpdate .mb-bar{display:flex;gap:8px;margin:8px 0 10px;flex-wrap:wrap;align-items:center}' +
    '#viewUpdate .mb-it{border-bottom:1px solid #eee;padding:8px 0}#viewUpdate .mb-row{display:flex;gap:10px;align-items:flex-start;cursor:pointer}#viewUpdate .mb-row input{margin-top:4px;width:17px;height:17px;accent-color:#000091}#viewUpdate .mb-tt{flex:1}' +
    '#viewUpdate .mb-chip{display:inline-block;background:#f5f5fe;border:1px solid #000091;color:#000091;padding:0 7px;font-size:12px;margin-right:4px}#viewUpdate .mb-chip-b{background:#000091;color:#fff}' +
    '#viewUpdate details{margin:6px 0 0 27px}#viewUpdate summary{cursor:pointer;color:#000091;font-size:13px}' +
    '#viewUpdate .mb-wrap{overflow:auto}#viewUpdate .mb-t{border-collapse:collapse;width:100%;font-size:12.5px}#viewUpdate .mb-t th,#viewUpdate .mb-t td{border:1px solid #eee;padding:4px 8px;text-align:left;vertical-align:top;word-break:break-word}#viewUpdate .mb-t thead th,#viewUpdate .mb-t tbody th{background:#f6f6f6}' +
    '#viewUpdate .mb-actbox{background:#f5f5fe;border-left:4px solid #000091;padding:12px 14px;margin:0 0 12px}#viewUpdate .mb-actbox .mb-status{margin-top:8px;min-height:0}#viewUpdate .mb-sum{font-size:15px;margin:0 0 10px}#viewUpdate select{padding:3px 6px;border:1px solid #666;background:#fff}#viewUpdate summary{font-weight:600}#viewUpdate .mb-acts{display:flex;gap:10px;flex-wrap:wrap}#viewUpdate .mb-confirm{background:#f5f5fe;border-left:4px solid #000091;padding:12px 14px;margin:12px 0}' +
    '#viewUpdate button:focus-visible,#viewUpdate input:focus-visible,#viewUpdate summary:focus-visible{outline:3px solid #0a76f6;outline-offset:2px}';
  function html() {
    return '<style>' + CSS + '</style>' +
      '<div class="detail-heading"><h2 id="mbHeading">Mise à jour de la base GRIST</h2><p>Compare l’export des exercices de SYNAPSE à la table ' + TABLE + ' et aligne GRIST sur SYNAPSE (mises à jour, ajouts, suppressions), pour une ou plusieurs années. Le traitement s’effectue dans ce navigateur.</p></div>' +
      '<div class="mb-panel"><h3>1. Source SYNAPSE</h3><div class="mb-files">' +
      '<label>Export SYNAPSE (CSV)<br><input id="mb-fS" type="file" accept=".csv,text/csv"></label>' +
      '<fieldset class="mb-yrs"><legend>Années à mettre à jour</legend><label><input type="checkbox" class="mb-yr" value="2025"> 2025</label><label><input type="checkbox" class="mb-yr" value="2026" checked> 2026</label><label><input type="checkbox" class="mb-yr" value="2027" checked> 2027</label></fieldset>' +
      '<button type="button" id="mb-go" class="mb-btn">Comparer</button></div><div id="mb-status" class="mb-status" role="status" aria-live="polite"></div></div>' +
      '<section id="mb-results" hidden><div class="mb-panel"><h3>2. Synthèse du rapprochement</h3><div id="mb-cards" class="mb-cards"></div><div id="mb-peryear"></div><div id="mb-notes"></div></div>' +
      '<div class="mb-panel"><h3>3. Revue des écarts et application dans GRIST</h3><div id="mb-tabs" class="mb-tabs" role="tablist"></div>' +
      '<div id="mb-actbox" class="mb-actbox"><div id="mb-summary" class="mb-sum"></div><div class="mb-acts"><button type="button" id="mb-apply" class="mb-btn">Appliquer</button><button type="button" id="mb-rep" class="mb-btn-o">Rapport de comparaison (CSV)</button></div>' +
      '<div id="mb-confirmBox" class="mb-confirm" hidden><b id="mb-confirmTitle">Confirmer l’écriture dans GRIST ?</b><br><span id="mb-confirmTxt"></span><br><br><button type="button" id="mb-confirmOk" class="mb-btn">Confirmer</button> <button type="button" id="mb-confirmNo" class="mb-btn-o">Annuler</button></div>' +
      '<div id="mb-applyMsg" class="mb-status" role="status" aria-live="polite"></div></div>' +
      '<div class="mb-bar"><label>Filtrer <input id="mb-filter" type="text" placeholder="département, nom, date, champ…"></label></div><div id="mb-list"></div></div>' +
      '</section>';
  }
  function bind() {
    $('fS').addEventListener('change', function (e) { state.sFile = e.target.files[0] || null; });
    $('go').addEventListener('click', run);
    $('tabs').addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) { curTab = b.dataset.tab; $('applyMsg').textContent = ''; render(); } });
    $('list').addEventListener('change', function (e) {
      var t = e.target, id = t.dataset && t.dataset.id; if (!id) return;
      var it = state.items.filter(function (i) { return i.id === id; })[0]; if (!it) return;
      if (t.dataset.col) { if (t.value === 'g') it.keep[t.dataset.col] = true; else delete it.keep[t.dataset.col]; var sp = t.closest('.mb-it').querySelector('.mb-nf'); if (sp) sp.textContent = nfText(it); }
      else it.on = t.checked;
      renderActions();
    });
    $('list').addEventListener('click', function (e) { var b = e.target.closest('[data-all]'); if (!b) return; var on = b.dataset.all === '1'; state.items.forEach(function (i) { if (i.kind === curTab) i.on = on; }); renderList(); renderActions(); });
    $('filter').addEventListener('input', function (e) { filterTxt = e.target.value; renderList(); });
    $('rep').addEventListener('click', exportReport);
    $('apply').addEventListener('click', function () {
      var k = curTab, a = ACT[k]; if (!a) return;
      var p = planFor(k); state.pending = k;
      var txt = 'Table ' + TABLE + ' — années ' + state.years.join(', ') + ' : ';
      if (k === 'update') { var nb = 0; p.updates.forEach(function (u) { nb += u.nb; }); txt += fmt(p.updates.length) + ' fiche(s) mise(s) à jour (' + fmt(nb) + ' champ(s) corrigé(s) ; les champs réglés sur « Conserver GRIST » ne sont pas modifiés).'; }
      else if (k === 'add') txt += fmt(p.adds.length) + ' fiche(s) ajoutée(s).';
      else txt += fmt(p.removes.length) + ' fiche(s) supprimée(s) de GRIST.';
      $('confirmTitle').textContent = a.btn + ' ?';
      $('confirmTxt').textContent = txt + ' L’opération est enregistrée dans l’historique de GRIST (annulation possible). Les autres onglets ne sont pas concernés.';
      $('confirmOk').textContent = 'Confirmer : ' + a.btn.charAt(0).toLowerCase() + a.btn.slice(1);
      $('confirmBox').hidden = false; $('confirmOk').focus();
    });
    $('confirmOk').addEventListener('click', applyGrist);
    $('confirmNo').addEventListener('click', function () { $('confirmBox').hidden = true; });
  }
  window.MajBase = {
    mount: function (el, options) {
      if (root === el) return; root = el; opts = options || {}; GA.api = opts.docApi;
      root.innerHTML = html(); bind();
    },
    _internals: { exportDate: exportDate, GA: GA, state: state, planFor: planFor, buildItems: buildItems, applied: applied }
  };
})();
