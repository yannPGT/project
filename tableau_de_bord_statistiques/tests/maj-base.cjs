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
