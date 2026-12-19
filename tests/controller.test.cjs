/* Smoke tests with a lightweight DOM adapter; no browser dependencies. */
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const source=name=>fs.readFileSync(path.join(__dirname,'..','js',name+'.js'),'utf8');
function setup(){
 const elements=new Map(),handlers={},local=new Map(),mockElement=()=>({textContent:'',innerHTML:'',value:'',hidden:false,dataset:{},classList:{add(){},remove(){},toggle(){},contains(){return false}},addEventListener(type,cb){this[type]=cb},setAttribute(){},showModal(){this.open=true},close(){this.open=false}});
 const document={getElementById(id){if(!elements.has(id))elements.set(id,mockElement());return elements.get(id)},documentElement:{dataset:{}},querySelectorAll(){return []},querySelector(){return {}},addEventListener(type,cb){handlers[type]=cb}};
 const context=vm.createContext({document,window:{scrollTo(){}},localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},Date,Intl,Map,Set,JSON,Math,Number,String,Array,Object,Promise,Error,console,confirm:()=>true,FormData:class{constructor(form){this.f=form.values||{}}get(k){return this.f[k]??null}has(k){return k in this.f}},setTimeout:()=>0,clearTimeout(){},fillIcons(){}});
 const old={id:'seed',desc:'Salário',cents:100000,category:'Salário',type:'income',month:'2027-01',day:5,paid:false};local.set('fluxo.records.v1',JSON.stringify([old]));for(const file of ['core','storage','app'])vm.runInContext(source(file),context);
 const el=id=>document.getElementById(id),click=(act,data={})=>handlers.click({target:{closest:q=>q==='[data-action]'?{dataset:{action:act,...data}}:null}}),nav=view=>handlers.click({target:{closest:q=>q==='[data-view]'?{dataset:{view}}:null}}),submit=values=>el('editor').submit({preventDefault(){},target:{values}}),settle=()=>new Promise(r=>setImmediate(r)),saved=()=>JSON.parse(local.get('fluxo.state.v3'));
 return {el,click,nav,submit,settle,saved,context,handlers};
}
test('controller: migration, form CRUD, loan, recurring and forecast screens',async()=>{
 const a=setup();await a.settle();assert.match(a.el('screen').innerHTML,/Saldo previsto/);assert.equal(a.saved().records.length,1);
 a.el('month').value='2027-01';a.handlers.change({target:{id:'month',value:'2027-01'}});assert.match(a.el('screen').innerHTML,/1.000,00/);
 a.click('new-expense');assert.equal(a.el('dialog').open,true);a.submit({desc:'Internet',amount:'100',month:'2027-01',day:'10',category:'Outros',type:'expense'});await a.settle();let rec=a.saved().records.find(r=>r.desc==='Internet');assert.equal(rec.cents,10000);assert.equal(a.el('dialog').open,false);
 a.nav('transactions');assert.match(a.el('screen').innerHTML,/Internet/);a.click('toggle',{id:rec.id});await a.settle();assert.equal(a.saved().records.find(r=>r.id===rec.id).paid,true);
 a.click('edit',{id:rec.id});a.submit({desc:'Internet',amount:'110',month:'2027-01',day:'10',category:'Outros',type:'expense',paid:'on'});await a.settle();assert.equal(a.saved().records.find(r=>r.id===rec.id).cents,11000);
 a.click('delete',{id:rec.id});await a.settle();assert.equal(a.saved().records.length,1);
 a.nav('loans');a.click('new-loan');a.submit({desc:'Empréstimo',amount:'300',start:'2027-01',day:'5',installments:'3',category:'Empréstimos'});await a.settle();assert.equal(a.saved().rules[0].end,'2027-03');
 a.nav('recurring');a.click('new-rule');a.submit({desc:'Internet recorrente',amount:'80',start:'2027-01',day:'31',end:'',category:'Outros',type:'expense'});await a.settle();assert.equal(a.saved().rules.length,2);
 a.nav('forecast');assert.match(a.el('screen').innerHTML,/abril de 2027/);assert.match(a.el('screen').innerHTML,/380,00/);
 a.click('new-goal');a.submit({desc:'Reserva',target:'1000',current:'100',deadline:'2027-04'});await a.settle();assert.equal(a.saved().goals[0].current,10000);
 a.nav('settings');assert.match(a.el('screen').innerHTML,/Backup/);
});
