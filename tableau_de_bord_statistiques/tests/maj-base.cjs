/* Test synthétique du module « Mise à jour base GRIST » (aucune donnée réelle). */
const assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const dir=path.join(__dirname,'..','maj_base');
const box={console};box.window=box;vm.createContext(box);vm.runInContext(fs.readFileSync(path.join(dir,'synapse-engine.js'),'utf8'),box);const E=box.SynapseEngine;
const col=['Niveau administratif','Zone','Date','État',"Type d'exercice",'Type de risque','Risque','Nom','Nombre de plastrons','Financement demandé','Acteurs'];
const mk=(niv,date,etat,nom,extra={})=>Object.assign(Object.fromEntries(col.map(c=>[c,''])),{'Niveau administratif':niv,Date:date,'État':etat,"Type d'exercice":'Cadre','Type de risque':'Risques naturels',Risque:'Inondation',Nom:nom},extra);
const g=(r,k)=>Object.assign({Cle_SYNCHRO:k},r);
const G=[
 g(mk('01 - Ain','10/03/2026','Programmé','Alpha'),'1'),                     // identique (formats numériques différents)
 g(mk('02 - Aisne','11/03/2026','Programmé','Beta'),'2'),                    // devient Réalisé
 g(mk('03 - Allier','12/03/2026','Programmé','Gamma'),'3'),                  // reportée en 2027 (année suivie) => mise à jour
 g(mk('04 - Alpes','13/03/2026','Programmé','Delta'),'4'),                   // absente de SYNAPSE => suppression
 g(mk('05 - Hautes-Alpes','','Programmé',''),'5'),                           // sans date : hors périmètre
 g(mk('06 - Maritimes','10/10/2025','Réalisé','Ancienne'),'6'),              // 2025 : hors périmètre
 g(mk('07 - Ardèche','15/04/2026','Programmé','Exercice PPI Rockwool'),'7'), // nom proche, date décalée
 g(mk('08 - Ardennes','05/05/2026','Programmé','',{'Risque':'Inondations',"Type d'exercice":''}),'8') // squelette
];
G[0]['Nombre de plastrons']='7';G[0]['Financement demandé']='0';
const S=[
 mk('01 - Ain','10/03/2026','Programmé','Alpha',{'Nombre de plastrons':'7.0','Financement demandé':'0.00'}),
 mk('02 - Aisne','11/03/2026','Réalisé','Beta'),
 mk('03 - Allier','12/01/2027','Programmé','Gamma'),
 mk('09 - Ariège','20/06/2026','Programmé','Nouvelle'),
 mk('10 - Aube','20/06/2027','Programmé','Nouvelle 2027'),
 mk('07 - Ardèche','18/04/2026','Programmé','PPI Rockwool 2026')
];
const n=x=>JSON.parse(JSON.stringify(x));
const r=E.compare(G,S,{years:[2026,2027],columns:col});
assert.equal(r.stats.identical,1,'identique malgré 7/7.0 et 0/0.00');
assert.equal(r.pairs.find(p=>p.g.Cle_SYNCHRO==='2').diffs[0].to,'Réalisé');
const p3=r.pairs.find(p=>p.g.Cle_SYNCHRO==='3');assert.ok(p3.changed&&!p3.moved,'report 2026 -> 2027 = mise à jour quand 2027 est suivie');
assert.ok(r.pairs.find(p=>p.g.Cle_SYNCHRO==='7'),'rapprochement par nom proche');
assert.deepEqual(n(r.removed.map(x=>x.g.Cle_SYNCHRO).sort()),['4','8']);assert.equal(r.removed.find(x=>x.g.Cle_SYNCHRO==='8').stub,true);
assert.equal(r.added.length,2);assert.ok(r.added.every(a=>/^SYNAPSE20(26|27)-[0-9a-f]{24}$/.test(a.key)));
assert.equal(r.noDateGrist.length,1);
const r26=E.compare(G,S,{years:[2026],columns:col});
assert.ok(r26.pairs.find(p=>p.g.Cle_SYNCHRO==='3').moved,'2027 non suivie : fiche reportée hors périmètre');
assert.equal(r26.stats.outOfScopeNew,1);
assert.deepEqual(n(E.compare(G,S,{years:[2026,2027],columns:col}).added.map(a=>a.key)),n(r.added.map(a=>a.key)),'clés déterministes');
// CSV : guillemets, séparateurs et retours à la ligne
const csv=E.toCSV(['a','b'],[{a:'x,"y"',b:'l1\nl2'}]);assert.deepEqual(n(E.parseCSV(csv).rows),[['x,"y"','l1\nl2']]);
// Adaptateur GRIST : conversions de types et actions
const sandbox={window:{SynapseEngine:E},document:{createElement(){return{}}},console,Blob:function(){},URL:{}};vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(dir,'maj-base.js'),'utf8'),sandbox);
const {GA}=sandbox.window.MajBase._internals;
assert.equal(GA.toText(1773273600,'Date'),'12/03/2026');assert.equal(GA.fromText('12/03/2026','Date'),1773273600);
assert.equal(GA.toText(['L','A','B'],'ChoiceList'),'A,B');assert.deepEqual(n(GA.fromText('A,B','ChoiceList')),['L','A','B']);
assert.equal(GA.fromText('','Numeric'),null);assert.equal(GA.fromText('7.0','Numeric'),7);
assert.equal(GA.unsupported('Ref:NIVEAUX'),true);assert.equal(GA.unsupported('Text'),false);
console.log('maj-base : rapprochement, multi-années, clés, CSV et conversions GRIST vérifiés.');

// Choix par onglet et par champ
const I=sandbox.window.MajBase._internals,st=I.state;
const gm={byLabel:{}};col.forEach(c=>{gm.byLabel[c]={colId:c.replace(/\W/g,'_'),type:c==='Date'?'Date':c==='Nombre de plastrons'||c==='Financement demandé'?'Numeric':'Text'}});
gm.byLabel.Cle_SYNCHRO={colId:'Cle_SYNCHRO',type:'Text'};st.gristMeta=gm;st.res=n(r)&&r;st.items=[];
G.forEach((x,i)=>{x.__id=i+1});
const r2=E.compare(G,S,{years:[2026,2027],columns:col,keyCol:'Cle_SYNCHRO'});st.res=r2;I.buildItems();
assert.deepEqual(n(Object.keys(I.planFor('update'))),['updates','adds','removes']);
const ups=I.planFor('update').updates;assert.ok(ups.length>=3);
assert.equal(I.planFor('add').adds.length,2);assert.equal(I.planFor('remove').removes.length,1);assert.equal(I.planFor('stub').removes.length,1);
assert.equal(I.planFor('add').updates.length+I.planFor('add').removes.length,0,'un onglet n’applique que ses propres éléments');
// ne pas mettre à jour une fiche, ou conserver GRIST pour un champ
const it2=st.items.find(i=>i.kind==='update'&&i.p.g.Cle_SYNCHRO==='2');it2.on=false;
assert.ok(!I.planFor('update').updates.some(u=>u.g.Cle_SYNCHRO==='2'),'fiche décochée : non mise à jour');
it2.on=true;it2.keep['État']=true;
assert.ok(!I.planFor('update').updates.some(u=>u.g.Cle_SYNCHRO==='2'),'seul champ conservé : fiche sans écriture');
const it7=st.items.find(i=>i.kind==='update'&&i.p.g.Cle_SYNCHRO==='7');assert.ok(it7.p.diffs.length>=2);
it7.keep[it7.p.diffs[0].col]=true;
const u7=I.planFor('update').updates.find(u=>u.g.Cle_SYNCHRO==='7');assert.equal(u7.cols.length,it7.p.diffs.length-1);
assert.equal(u7.s[it7.p.diffs[0].col],it7.p.g[it7.p.diffs[0].col],'champ conservé = valeur GRIST');
// écriture : actions regroupées par jeu de champs, hors champs conservés
const calls=[];(async()=>{
 const nOps=await GA.apply({applyUserActions:async a=>{calls.push(a)}},I.planFor('update'));
 assert.equal(calls.length,1,'un seul envoi, annulable en bloc');
 const acts=calls[0];assert.ok(acts.every(a=>a[0]==='BulkUpdateRecord'));
 const a7=acts.find(a=>a[2].includes(7)),kc=gm.byLabel[it7.p.diffs[0].col].colId;
 assert.ok(!(kc in a7[3]),'le champ conservé n’est pas écrit');assert.ok(gm.byLabel['Nom'].colId in a7[3]);
 assert.ok(!acts.some(a=>a[2].includes(2)),'fiche sans champ retenu : aucune écriture');
 calls.length=0;await GA.apply({applyUserActions:async a=>{calls.push(a)}},I.planFor('remove'));
 assert.deepEqual(n(calls[0]),[['BulkRemoveRecord','BDD_SYNAPSE_2026',[4]]]);
 calls.length=0;await GA.apply({applyUserActions:async a=>{calls.push(a)}},I.planFor('add'));
 assert.equal(calls[0][0][0],'BulkAddRecord');
 console.log('maj-base : choix par onglet, par fiche et par champ vérifiés.');
})().catch(e=>{console.error(e);process.exit(1)});
const ed=sandbox.window.MajBase._internals.exportDate;
assert.equal(ed('export_exercices_2026-12-04.csv'),'2026-12-04');assert.equal(ed('export_20261204.csv'),'2026-12-04');assert.equal(ed('export.csv'),null);assert.equal(ed('x_2026-13-40.csv'),null);
