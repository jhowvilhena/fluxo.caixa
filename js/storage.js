/* Durable local data. IndexedDB is primary; localStorage is a compatibility fallback.
   Legacy key is read once when the new database is empty. */
(function(){
'use strict';
const C=globalThis.FluxoCore, KEY='fluxo.state.v3', LEGACY='fluxo.records.v1';
let db=null, mode='memory';
function openDB(){return new Promise((resolve,reject)=>{if(!globalThis.indexedDB)return reject(Error('Sem IndexedDB'));const req=indexedDB.open('fluxo-finance-v3',1);req.onupgradeneeded=()=>req.result.createObjectStore('app');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Banco em uso'));});}
function readDB(){return new Promise((resolve,reject)=>{const req=db.transaction('app','readonly').objectStore('app').get('state');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function writeDB(s){return new Promise((resolve,reject)=>{const tx=db.transaction('app','readwrite');tx.objectStore('app').put(s,'state');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||Error('Gravação cancelada'));});}
function localRead(k){try{return localStorage.getItem(k)}catch{return null}}
async function init(){let raw;let warning='';try{db=await openDB();raw=await readDB();mode='indexeddb'}catch{db=null;try{localStorage.setItem('fluxo.probe','1');localStorage.removeItem('fluxo.probe');mode='local'}catch{mode='memory'}}
 if(raw===undefined){const cached=localRead(KEY),old=localRead(LEGACY);try{if(cached!==null)raw=JSON.parse(cached);else if(old!==null)raw={version:1,records:JSON.parse(old)}}catch{warning='Dados antigos inválidos; restaure um backup.'}}
 let state;try{state=raw===undefined?C.blank():C.normalize(raw)}catch{state=C.blank();warning='Dados armazenados inválidos; restaure um backup.'}
 if(!warning&&mode!=='memory'){try{await save(state)}catch{warning='Não foi possível gravar os dados iniciais.'}}
 return {state,warning,mode};
}
async function save(state){if(mode==='indexeddb')return writeDB(state);if(mode==='local'){localStorage.setItem(KEY,JSON.stringify(state));return;}throw Error('Armazenamento indisponível');}
globalThis.FluxoStorage={init,save,mode:()=>mode};
})();
