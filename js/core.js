/* Financial domain: pure functions; all monetary arithmetic uses integer cents. */
(function(root){
'use strict';
const C={};
C.uid=()=>globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
C.money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
C.monthValid=m=>typeof m==='string'&&/^(19\d{2}|[2-9]\d{3})-(0[1-9]|1[0-2])$/.test(m);
C.dateMonth=(d=new Date())=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
C.shift=(m,n)=>{const [y,mo]=m.split('-').map(Number);return C.dateMonth(new Date(y,mo-1+n,1))};
C.days=m=>{const [y,mo]=m.split('-').map(Number);return new Date(y,mo,0).getDate()};
C.monthLabel=m=>new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric'}).format(new Date(m+'-15T12:00:00'));
C.dateLabel=(m,d)=>d?String(d).padStart(2,'0')+'/'+m.slice(5):'Sem data';
C.cents=v=>Math.round(Number(v)*100);
C.sum=rows=>rows.reduce((a,r)=>a+r.cents,0);
C.categories=['Alimentação','Moradia','Transporte','Empréstimos','Cartão','Compras','Telefonia','Família','Saúde','Lazer','Educação','Serviços','Salário','Comissão','Reserva','Outros'];
C.blank=()=>({version:3,records:[],rules:[],debts:[],goals:[],skipped:[]});
const validMoney=v=>Number.isSafeInteger(v)&&v>0&&v<=100000000000;
const validTxt=v=>typeof v==='string'&&v.trim().length>0&&v.length<=200;
const validId=v=>typeof v==='string'&&v.length>0&&v.length<=240;
const dayValid=v=>v===null||Number.isInteger(v)&&v>=1&&v<=31;
const recValid=r=>r&&validId(r.id)&&validTxt(r.desc)&&validTxt(r.category)&&validMoney(r.cents)&&C.monthValid(r.month)&&dayValid(r.day)&&(r.day===null||r.day<=C.days(r.month))&&['income','expense'].includes(r.type)&&typeof r.paid==='boolean';
const ruleValid=r=>r&&validId(r.id)&&validTxt(r.desc)&&validTxt(r.category)&&validMoney(r.cents)&&C.monthValid(r.start)&&dayValid(r.day)&&r.day!==null&&['income','expense'].includes(r.type)&&['repeat','loan'].includes(r.kind)&&(r.end===null||C.monthValid(r.end)&&r.end>=r.start)&&(r.kind!=='loan'||r.type==='expense'&&Number.isInteger(r.installments)&&r.installments>=1&&r.installments<=600&&r.end===C.shift(r.start,r.installments-1));
const debtValid=d=>d&&validId(d.id)&&validTxt(d.desc)&&validMoney(d.cents)&&typeof d.status==='string'&&['open','negotiating','settled'].includes(d.status);
const goalValid=g=>g&&validId(g.id)&&validTxt(g.desc)&&validMoney(g.target)&&Number.isSafeInteger(g.current)&&g.current>=0&&g.current<=100000000000&&(g.deadline===null||C.monthValid(g.deadline));
C.normalize=data=>{
 const obj=Array.isArray(data)?{version:1,records:data}:data;
 if(!obj||!Array.isArray(obj.records))throw Error('Backup sem lista de lançamentos.');
 if(obj.version!==undefined&&![1,2,3].includes(obj.version))throw Error('Versão de backup não suportada.');
 const s={...C.blank(),records:obj.records,rules:obj.rules??[],debts:obj.debts??[],goals:obj.goals??[],skipped:obj.skipped??[]};
 for(const [key,validator] of [['records',recValid],['rules',ruleValid],['debts',debtValid],['goals',goalValid]]){
  const a=s[key];if(!Array.isArray(a)||a.length>30000||!a.every(validator)||new Set(a.map(x=>x.id)).size!==a.length)throw Error('Dados inválidos em '+key+'.');
 }
 if(!Array.isArray(s.skipped)||s.skipped.length>30000||!s.skipped.every(validId))throw Error('Lista de exclusões inválida.');
 return s;
};
C.occId=(r,m)=>'occ:'+r.id+':'+m;
C.active=(r,m)=>r.start<=m&&(!r.end||r.end>=m);
C.rows=(s,m)=>{
 const explicit=s.records.filter(r=>r.month===m); const allIds=new Set(s.records.map(r=>r.id));const skipped=new Set(s.skipped);
 for(const r of s.rules)if(C.active(r,m)){
  const id=C.occId(r,m);if(!allIds.has(id)&&!skipped.has(id))explicit.push({id,desc:r.desc,cents:r.cents,type:r.type,category:r.category,month:m,day:Math.min(r.day,C.days(m)),paid:false,ruleId:r.id});
 }
 return explicit.sort((a,b)=>(a.day??32)-(b.day??32)||a.desc.localeCompare(b.desc,'pt-BR'));
};
C.totals=rows=>{const inc=rows.filter(r=>r.type==='income'),exp=rows.filter(r=>r.type==='expense');const income=C.sum(inc),expense=C.sum(exp),received=C.sum(inc.filter(r=>r.paid)),paid=C.sum(exp.filter(r=>r.paid));return {income,expense,received,paid,balance:income-expense,realized:received-paid,ratio:income?expense/income*100:null,paidPercent:expense?paid/expense*100:0,remaining:expense-paid}};
C.put=(list,row)=>{const index=list.findIndex(x=>x.id===row.id);if(index<0)list.push(row);else list[index]=row;};
C.remove=(list,id)=>list.filter(x=>x.id!==id);
C.timeline=rows=>{let balance=0;return [...new Set(rows.map(r=>r.day??32))].sort((a,b)=>a-b).map(day=>{const q=rows.filter(r=>(r.day??32)===day),t=C.totals(q);balance+=t.balance;return {day,income:t.income,expense:t.expense,balance};});};
C.categoriesFor=rows=>{let map=new Map();for(const r of rows.filter(r=>r.type==='expense'))map.set(r.category,(map.get(r.category)||0)+r.cents);return [...map].map(([name,cents])=>({name,cents})).sort((a,b)=>b.cents-a.cents);};
C.loanStats=(s,r)=>{let total=0,paid=0,excluded=0;for(let i=0;i<r.installments;i++){const m=C.shift(r.start,i),id=C.occId(r,m),override=s.records.find(x=>x.id===id);if(s.skipped.includes(id)&&!override){excluded++;continue;}total+=override?.cents??r.cents;if(override?.paid)paid+=override.cents;}return {total,paid,remaining:total-paid,confirmed:s.records.filter(x=>x.ruleId===r.id&&x.paid&&x.id===C.occId(r,x.month)&&C.active(r,x.month)).length,excluded};};
C.forecast=(s,m,n=12)=>Array.from({length:n},(_,i)=>{let month=C.shift(m,i),rows=C.rows(s,month);return {month,count:rows.length,...C.totals(rows)};});
C.status=(r,today=new Date())=>r.paid?'done':r.day&&r.month+'-'+String(r.day).padStart(2,'0')<C.dateMonth(today)+'-'+String(today.getDate()).padStart(2,'0')?'late':'pending';
C.escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
if(typeof module!=='undefined'&&module.exports)module.exports=C;else root.FluxoCore=C;
})(globalThis);
