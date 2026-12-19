/* Fluxo 3.1 — Controle financeiro com sincronização Supabase. */

(function(){
'use strict';

const C=FluxoCore,S=FluxoStorage,$=id=>document.getElementById(id),e=C.escape,money=C.money,ic=name=>'<span data-icon="'+name+'"></span>';

const titles={
dashboard:'Visão geral',
transactions:'Lançamentos',
recurring:'Recorrências',
loans:'Dívidas e empréstimos',
forecast:'Projeção e metas',
settings:'Configurações'
};

let state=C.blank(),month=C.dateMonth(),view='dashboard',editing=null,query='',filter='all',typeFilter='all',toastTimer,saveQueue=Promise.resolve(),ready=false;

const dialog=$('dialog'),screen=$('screen');

function toast(msg){
$('toast').textContent=msg;
$('toast').classList.add('show');
clearTimeout(toastTimer);
toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500)
}

// ==========================================
// SINCRONIZAÇÃO COM SUPABASE
// ==========================================

const CLOUD_META_KEY='fluxo.cloud.baseline.v1';

let cloudUser=null,cloudBusy=false,cloudApplying=false,cloudTimer=null;
let cloudChoice=false,cloudHasRemote=false;
let cloudStatus='Dados locais. Entre na conta em Configurações.';
let localEpoch=0,localOK=false,baseline=readBaseline(),otherTab=false;

function cloneState(s){
return JSON.parse(JSON.stringify(s))
}

function readBaseline(){
try{
const m=JSON.parse(localStorage.getItem(CLOUD_META_KEY)||'null');
return m&&typeof m.userId==='string'&&
Number.isSafeInteger(m.revision)&&m.revision>=1&&
typeof m.hash==='string'&&/^[a-f0-9]{64}$/.test(m.hash)?m:null;
}catch{return null}
}

function rememberBaseline(userId,revision,hash){
baseline={userId,revision,hash};
try{
localStorage.setItem(CLOUD_META_KEY,JSON.stringify(baseline))
}catch{}
}

function canonical(v){
if(v===null||typeof v!=='object')return JSON.stringify(v);
if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}

async function digest(s){
if(!globalThis.crypto?.subtle)throw Error('A sincronização exige HTTPS.');
const bytes=new TextEncoder().encode(canonical(cloneState(s)));
const buf=await crypto.subtle.digest('SHA-256',bytes);
return [...new Uint8Array(buf)].map(n=>n.toString(16).padStart(2,'0')).join('');
}

function isEmpty(s){
return ['records','rules','debts','goals','skipped'].every(k=>
Array.isArray(s[k])&&s[k].length===0);
}

function paintCloud(){
if(!ready)return;

const label=$('storageLabel');

if(label)label.textContent=otherTab?'Outra aba ativa · recarregue':
cloudUser?(cloudBusy?'Nuvem · sincronizando':cloudChoice?'Nuvem · atenção':
navigator.onLine===false?'Local · offline':
cloudStatus.startsWith('Sincronizado')?'Nuvem · sincronizado':'Nuvem · pendente'):
S.mode()==='memory'?'Dados não persistentes':'Dados locais · Fluxo 3.0';

const status=$('cloudStatus');
if(status)status.textContent=cloudStatus;

const choices=$('cloudConflict');
if(choices)choices.hidden=!cloudChoice;

const pull=$('cloudPull');
if(pull)pull.disabled=cloudBusy||!cloudHasRemote||otherTab;

const remoteBackup=$('cloudRemoteBackup');
if(remoteBackup)remoteBackup.disabled=cloudBusy||!cloudHasRemote;

for(const b of document.querySelectorAll('[data-cloud-busy]')){
b.disabled=cloudBusy||(otherTab&&['cloud-sync','cloud-push'].includes(b.dataset.action));
}
}

function setCloudStatus(msg){
cloudStatus=msg;
paintCloud()
}

function accountInfo(){
if(view==='settings')render();
else paintCloud()
}

function cloudPanel(){

const controls=cloudUser?

'<p>Conectado como <strong>'+e(cloudUser.email||'usuário')+'</strong></p>'+

'<div class="actions">'+
button('cloud-sync','Sincronizar agora','repeat','primary','data-cloud-busy')+
button('cloud-logout','Sair da conta','','secondary','data-cloud-busy')+
'</div>'+

'<div id="cloudConflict" class="callout" hidden>'+
'<strong>Escolha qual versão usar</strong>'+
'<p>Confira as versões e faça um backup antes de substituir dados. Nenhuma mesclagem automática é realizada.</p>'+

'<div class="actions">'+
button('backup','Backup deste aparelho','download')+
button('cloud-remote-backup','Backup da nuvem','download','secondary','id="cloudRemoteBackup"')+
button('cloud-push','Enviar dados deste aparelho','','primary','data-cloud-busy')+
button('cloud-pull','Baixar dados da nuvem','','secondary','id="cloudPull"')+
'</div></div>':

'<form id="cloudLogin" class="form-grid">'+
'<label class="full">E-mail<input type="email" name="email" autocomplete="username" required></label>'+
'<label class="full">Senha<input type="password" name="password" autocomplete="current-password" required></label>'+
'<div class="actions full" style="grid-column:1/-1">'+
'<button type="submit" class="primary" data-cloud-busy>Entrar</button>'+
'</div></form>';

return '<section class="panel">'+
head('Sincronização na nuvem','Acesse suas contas no computador e no iPhone')+
'<p id="cloudStatus" role="status" aria-live="polite">'+e(cloudStatus)+'</p>'+
controls+
'<p><small>O aplicativo continua funcionando com os dados locais. O logout não apaga o histórico deste aparelho.</small></p>'+
'</section>';
}

function scheduleCloud(delay=600){
if(!cloudUser||otherTab)return;
clearTimeout(cloudTimer);
cloudTimer=setTimeout(()=>syncCloud('auto'),delay);
}

function requireChoice(remote,msg){
cloudChoice=true;
cloudHasRemote=!!remote?.state;
setCloudStatus(msg);
}

function syncDecision(local,remote,localHash,remoteHash,meta,canUseLocal){

if(!canUseLocal)return 'choose';
if(!remote.state)return 'choose';
if(localHash===remoteHash)return 'same';

if(meta&&meta.userId===remote.userId){

if(localHash===meta.hash)return 'pull';
if(remoteHash===meta.hash)return 'push';

return 'choose';
}

if(isEmpty(local))return 'pull';

return 'choose';
}

function usable(epoch,userId){
return ready&&!otherTab&&localEpoch===epoch&&
cloudUser?.id===userId&&!dialog.open;
}

async function applyCloudState(remote,hash,epoch){

if(!usable(epoch,remote.userId))return false;

cloudApplying=true;

try{

const next=C.normalize(cloneState(remote.state));

await S.save(next);

if(otherTab)return false;

state=next;
localEpoch++;
localOK=true;

rememberBaseline(remote.userId,remote.revision,hash);

cloudChoice=false;

render();

return true;

}finally{

cloudApplying=false;

}
}

async function syncCloud(choice='auto'){

const manual=choice!=='auto';

if(!ready||!cloudUser||cloudBusy||otherTab)return;

if(dialog.open){
if(manual)toast('Feche a edição antes de sincronizar.');
return;
}

if(navigator.onLine===false){
setCloudStatus('Offline. Suas alterações continuam neste aparelho.');
return;
}

const userId=cloudUser.id;

cloudBusy=true;

setCloudStatus('Comparando versões…');

let retry=false;

try{

await saveQueue;

if(cloudUser?.id!==userId||otherTab||dialog.open)return;

const epoch=localEpoch,local=cloneState(state);

const localHash=await digest(local);

const remote=await S.cloud.read(userId);

const remoteHash=remote.state?await digest(remote.state):null;

if(!usable(epoch,userId)){
retry=true;
return;
}

cloudHasRemote=!!remote.state;

let direction=syncDecision(
local,remote,localHash,remoteHash,baseline,localOK
);

if(choice==='push'){

if(!localOK){
requireChoice(remote,'Armazenamento local não confirmado. Exporte um backup antes de continuar.');
return;
}

if(!confirm(remote.state?
'Substituir o histórico da nuvem pelos dados deste aparelho? Exporte as duas versões antes, se precisar preservá-las.':
'Enviar os dados deste aparelho à sua conta e ativar a sincronização?')){

requireChoice(remote,'Envio cancelado. Nenhum dado foi substituído.');
return;

}

direction='push';

}else if(choice==='pull'){

if(!remote.state){
requireChoice(remote,'Não há dados na nuvem para baixar.');
return;
}

if(!confirm('Substituir os dados deste aparelho pelos da nuvem? Exporte o backup local antes, se precisar preservá-lo.')){

requireChoice(remote,'Download cancelado. Nenhum dado foi substituído.');
return;

}

direction='pull';

}

if(!usable(epoch,userId)){
retry=true;
return;
}

if(direction==='choose'){

requireChoice(remote,!localOK?
'Verifique o armazenamento local. Se houver backup na nuvem, você poderá restaurá-lo.':
remote.state?
'Há versões diferentes. Escolha quais dados devem ser mantidos.':
'Primeira sincronização: envie o histórico deste aparelho para a nuvem.');

return;
}

if(direction==='same'){

rememberBaseline(userId,remote.revision,localHash);
cloudChoice=false;

}else if(direction==='pull'){

if(!await applyCloudState(remote,remoteHash,epoch)){
retry=true;
return;
}

}else if(direction==='push'){

const saved=await S.cloud.write(local,remote);

if(otherTab||cloudUser?.id!==userId)return;

rememberBaseline(userId,saved.revision,localHash);

cloudChoice=false;
cloudHasRemote=true;

retry=localEpoch!==epoch;
}

setCloudStatus(
retry?
'Alterações novas aguardando envio.':
'Sincronizado · '+new Date().toLocaleTimeString(
'pt-BR',{hour:'2-digit',minute:'2-digit'}
)
);

if(manual&&!retry)toast('Dados sincronizados.');

}catch(err){

if(err.code==='FLUXO_CONFLICT'){

cloudChoice=true;
cloudHasRemote=true;

setCloudStatus('Outro dispositivo alterou a nuvem. Sincronize novamente para comparar.');

}else{

try{

const user=await S.cloud.session();

if(!user||user.id!==userId){

cloudUser=null;
cloudChoice=false;
accountInfo();

}

}catch{}

setCloudStatus(cloudUser?
'Falha na sincronização. Seus dados locais foram mantidos.':
'Sessão indisponível. Entre novamente em Configurações.');

}

}finally{

cloudBusy=false;
paintCloud();

if(retry)scheduleCloud();

}
}

async function restoreCloud(){

if(!ready||cloudBusy||cloudUser||otherTab)return;

try{

if(!S.cloud)throw Error('Atualize os arquivos do aplicativo.');

cloudUser=await S.cloud.session();
cloudChoice=false;

setCloudStatus(cloudUser?
'Conectado. Verificando versões…':
'Dados locais. Entre na sua conta para sincronizar.');

accountInfo();

if(cloudUser)await syncCloud();

}catch{

setCloudStatus('Conexão indisponível. Se estiver online, recarregue o aplicativo.');

}
}

async function loginCloud(form){

if(cloudBusy||cloudUser||otherTab)return;

const fields=new FormData(form);

const email=String(fields.get('email')||'').trim();
const password=String(fields.get('password')||'');

if(!email||!password)return;

cloudBusy=true;

setCloudStatus('Entrando na sua conta…');

try{

cloudUser=await S.cloud.signIn(email,password);

cloudChoice=false;

setCloudStatus('Conectado. Verificando versões…');

form.reset();

accountInfo();

}catch{

setCloudStatus('Não foi possível entrar. Confira o e-mail, a senha e a conexão.');

}finally{

cloudBusy=false;
paintCloud();

}

if(cloudUser)await syncCloud();
}

async function logoutCloud(){

if(cloudBusy||!cloudUser)return;

if(!confirm('Sair apenas deste aparelho? Seus dados locais continuarão disponíveis neste navegador.'))return;

cloudBusy=true;

clearTimeout(cloudTimer);

paintCloud();

try{
await S.cloud.signOut()
}catch{}

try{

const remaining=await S.cloud.session();

if(remaining){
setCloudStatus('Não foi possível sair. Tente novamente.');
return;
}

cloudUser=null;
cloudChoice=false;
cloudHasRemote=false;

setCloudStatus('Sessão encerrada. Seus dados locais foram preservados.');

accountInfo();

}catch{

setCloudStatus('Não foi possível confirmar a saída. Verifique sua conexão.');

}finally{

cloudBusy=false;
paintCloud();

}
}

async function backupCloud(){

if(!cloudUser||cloudBusy)return;

cloudBusy=true;
paintCloud();

try{

const remote=await S.cloud.read(cloudUser.id);

if(!remote.state)throw Error('Sem backup na nuvem.');

download(
'fluxo-backup-nuvem-'+C.dateMonth()+'.json',
JSON.stringify(remote.state,null,2),
'application/json'
);

toast('Backup da nuvem preparado.');

}catch{

toast('Não foi possível baixar o backup da nuvem.');

}finally{

cloudBusy=false;
paintCloud();

}
}

function localPersisted(epoch){

if(epoch===localEpoch){
localOK=true;
scheduleCloud();
}
}

function localFailed(epoch){

if(epoch===localEpoch){

localOK=false;

setCloudStatus('Gravação local não confirmada. Exporte um backup.');

}
}

function setupCloud(){

document.addEventListener('submit',ev=>{

if(ev.target.id==='cloudLogin'){

ev.preventDefault();
loginCloud(ev.target);

}

});

dialog.addEventListener('close',()=>scheduleCloud());

window.addEventListener('online',()=>cloudUser?syncCloud():restoreCloud());

window.addEventListener('offline',()=>
setCloudStatus('Offline. Seus dados ficam neste aparelho.')
);

window.addEventListener('focus',()=>cloudUser?syncCloud():restoreCloud());

window.addEventListener('storage',ev=>{

if(ev.key===CLOUD_META_KEY){

otherTab=true;

clearTimeout(cloudTimer);

setCloudStatus('Outra aba sincronizou neste navegador. Feche as outras abas e recarregue antes de continuar.');

}

});

setInterval(()=>{

if(document.visibilityState!=='hidden'&&cloudUser)syncCloud();

},30000);

restoreCloud();

}

// ==========================================
// PERSISTÊNCIA E COMPONENTES DA INTERFACE
// ==========================================

function persist(message){

const epoch=++localEpoch;

localOK=false;

const snapshot=cloneState(state);

saveQueue=saveQueue.catch(()=>{})

.then(()=>S.save(snapshot))

.then(()=>{

localPersisted(epoch);

if(message)toast(message);

})

.catch(()=>{

localFailed(epoch);

toast('Alteração em memória. Não foi possível salvar; exporte um backup.');

});

return saveQueue;
}

function button(action,text,icon='',cls='secondary',extra=''){
return '<button type="button" class="'+cls+'" data-action="'+action+'" '+extra+'>'+(icon?ic(icon):'')+e(text)+'</button>';
}

function iconButton(action,icon,label,id){
return '<button type="button" class="icon-btn" data-action="'+action+'" data-id="'+e(id)+'" aria-label="'+e(label)+'" title="'+e(label)+'">'+ic(icon)+'</button>';
}

function empty(text,body,action='',label=''){
return '<div class="empty">'+ic('wallet')+'<strong>'+e(text)+'</strong><p>'+e(body)+'</p>'+(action?button(action,label,'plus','secondary'):'')+'</div>';
}

function head(title,subtitle='',right=''){
return '<div class="panel-head"><div><h2>'+e(title)+'</h2>'+(subtitle?'<p>'+e(subtitle)+'</p>':'')+'</div>'+right+'</div>';
}

function prog(percent){
return '<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+Math.round(Math.max(0,Math.min(percent,100)))+'"><span class="'+(percent>100?'over':'')+'" style="width:'+Math.min(100,Math.max(0,percent))+'%"></span></div>';
}

function status(r){

let s=C.status(r);

return '<span class="badge '+(s==='late'?'late':s==='done'?'done':'')+'">'+(s==='done'?(r.type==='income'?'Recebido':'Pago'):s==='late'?'Atrasado':'Pendente')+'</span>';

}

function catIcon(r){

if(r.type==='income')return 'income';

return ({
Moradia:'home',
Transporte:'car',
Cartão:'card',
Alimentação:'food',
Telefonia:'phone',
Empréstimos:'bank',
Reserva:'wallet'
})[r.category]||'money';

}

function row(r,compact=false){

return '<div class="list-row '+(r.paid?'completed':'')+'">'+

'<button type="button" class="check '+(r.paid?'checked':'')+'" aria-pressed="'+r.paid+'" aria-label="'+e((r.paid?'Desmarcar ':'Confirmar ')+r.desc)+'" data-action="toggle" data-id="'+e(r.id)+'">'+(r.paid?ic('check'):'')+'</button>'+

(compact?'':'<span class="category-icon">'+ic(catIcon(r))+'</span>')+

'<div class="info"><b>'+e(r.desc)+'</b><small>'+C.dateLabel(r.month,r.day)+' · '+e(r.category)+(r.ruleId?' · Recorrente':'')+'</small>'+(compact?'':status(r))+'</div>'+

'<span class="amount '+(r.type==='income'?'positive':'')+'">'+(r.type==='income'?'+':'')+money(r.cents)+'</span>'+

(compact?'':'<div class="mini-actions">'+iconButton('edit','edit','Editar '+r.desc,r.id)+iconButton('delete','trash','Excluir '+r.desc,r.id)+'</div>')+

'</div>';

}

function rowsList(rows,compact=false){

return rows.length?
rows.map(r=>row(r,compact)).join(''):
empty('Tudo em dia por aqui','Nenhum lançamento nesta seleção.');

}

function timeline(rows){

let a=C.timeline(rows);

return a.length?

'<div class="horizontal-scroll"><table class="data-table"><thead><tr><th>Dia</th><th>Entradas</th><th>Saídas</th><th>Saldo previsto</th></tr></thead><tbody>'+

a.map(d=>
'<tr><td>'+(d.day===32?'Sem data':String(d.day).padStart(2,'0'))+'</td><td class="positive">'+money(d.income)+'</td><td>'+money(d.expense)+'</td><td class="'+(d.balance<0?'negative':'positive')+'"><b>'+money(d.balance)+'</b></td></tr>'
).join('')+

'</tbody></table></div><p><small>Valores sem data aparecem ao final. O saldo é acumulado dentro do mês.</small></p>':

empty('Sem movimento','Adicione receitas e despesas para acompanhar os vencimentos.');

}

function chart(rows){

const dates=C.timeline(rows);

if(!dates.length)return empty('Sem movimentações','Os gráficos aparecem com seus lançamentos.');

const max=Math.max(1,...dates.flatMap(d=>[d.income,d.expense]));

return '<div class="legend"><span><i style="background:var(--green)"></i>Entradas</span><span><i style="background:var(--red)"></i>Saídas</span></div><div class="bars">'+

dates.map(d=>
'<div class="bar-slot"><div class="bar-chart">'+

(d.income?'<button class="income" style="height:'+100*d.income/max+'%" data-action="bar" data-label="'+e('Entradas · '+(d.day===32?'Sem data':'Dia '+d.day)+' · '+money(d.income))+'" title="'+e(money(d.income))+'" aria-label="'+e('Entradas '+money(d.income))+'"></button>':'')+

(d.expense?'<button class="expense" style="height:'+100*d.expense/max+'%" data-action="bar" data-label="'+e('Saídas · '+(d.day===32?'Sem data':'Dia '+d.day)+' · '+money(d.expense))+'" title="'+e(money(d.expense))+'" aria-label="'+e('Saídas '+money(d.expense))+'"></button>':'')+

'</div><small>'+(d.day===32?'S/d':d.day)+'</small></div>'

).join('')+

'</div><small>Toque nas barras para ver os valores.</small>';

}

// ==========================================
// DASHBOARD
// ==========================================

function dashboard(){

const rows=C.rows(state,month),
t=C.totals(rows),
cats=C.categoriesFor(rows),
pending=rows.filter(r=>r.type==='expense'&&!r.paid),
late=pending.filter(r=>C.status(r)==='late');

return `

<div class="hero">

<div>
<small>Saldo previsto do período</small>
<div class="balance ${t.balance<0?'negative':''}">${money(t.balance)}</div>

<p>${rows.length?(t.balance<0?'Despesas acima das entradas previstas.':'Após todas as entradas e despesas cadastradas.'):'Cadastre suas entradas e despesas.'}</p>
</div>

<div class="hero-grid">

<div class="hero-stat">
<small>${ic('income')} Entradas previstas</small>
<strong>${money(t.income)}</strong>
</div>

<div class="hero-stat">
<small>${ic('expense')} Despesas previstas</small>
<strong>${money(t.expense)}</strong>
</div>

</div>
</div>

<div class="metrics">

<div class="panel metric">
<div class="metric-top">Caixa realizado ${ic('wallet')}</div>
<strong class="${t.realized<0?'negative':''}">${money(t.realized)}</strong>
<small>Recebido menos pago</small>
</div>

<div class="panel metric">
<div class="metric-top">Ainda a pagar ${ic('clock')}</div>
<strong>${money(t.remaining)}</strong>
<small>${pending.length} pendentes · ${late.length} atrasadas</small>
</div>

<div class="panel metric">
<div class="metric-top">Renda comprometida ${ic('percent')}</div>
<strong>${t.ratio===null?'—':t.ratio.toFixed(1).replace('.',',')+'%'}</strong>

${prog(t.ratio??0)}

<small>${t.income?'Despesas / entradas cadastradas':'Cadastre entradas para calcular'}</small>
</div>

</div>

<div class="quick">

${button('new-income','Nova receita','income','secondary')}
${button('new-expense','Nova despesa','expense','secondary')}
${button('new-rule','Conta recorrente','repeat','secondary')}
${button('new-loan','Novo empréstimo','bank','secondary')}

</div>

<div class="columns">

<section class="panel">
${head('Movimentação por dia','Receitas e despesas previstas')}
${chart(rows)}
</section>

<section class="panel">

${head('Pagamentos do mês',Math.round(t.paidPercent)+'% do valor confirmado')}
${prog(t.paidPercent)}

<div class="row section">
<small>Pago</small>
<b class="positive">${money(t.paid)}</b>
</div>

<div class="row">
<small>A pagar</small>
<b>${money(t.remaining)}</b>
</div>

<div class="row section">
<small>Recebido</small>
<b class="positive">${money(t.received)}</b>
</div>

<div class="row">
<small>A receber</small>
<b>${money(t.income-t.received)}</b>
</div>

</section>
</div>

<div class="columns">

<section class="panel">

${head('Próximas contas',pending.length+' despesas pendentes',button('all-pending','Ver todas','right','quiet'))}

${pending.length?rowsList(pending.slice(0,5),true):empty('Tudo em dia','Não há despesas pendentes no mês.')}

</section>

<section class="panel">

${head('Despesas por categoria','Distribuição dos gastos previstos')}

${cats.length?cats.map(c=>'<div class="category-bar"><div class="row"><b>'+e(c.name)+'</b><small>'+money(c.cents)+' · '+Math.round(c.cents/t.expense*100)+'%</small></div>'+prog(c.cents/t.expense*100)+'</div>').join(''):empty('Nenhuma despesa','As categorias serão exibidas quando você cadastrar gastos.')}

</section>
</div>

<section class="panel section">
${head('Calendário de caixa','Entradas e saídas por vencimento')}
${timeline(rows)}
</section>

`;

}

// ==========================================
// LANÇAMENTOS
// ==========================================

function filtered(){

return C.rows(state,month).filter(r=>

(typeFilter==='all'||r.type===typeFilter)&&

(filter==='all'||filter==='paid'&&r.paid||filter==='pending'&&!r.paid||filter==='late'&&C.status(r)==='late')&&

(r.desc+' '+r.category).toLowerCase().includes(query.toLowerCase())

);

}

function transactions(){

let a=filtered();

return '<section class="panel">'+

head('Contas do mês',C.monthLabel(month),button('new','Novo','plus','primary'))+

'<div class="filters">'+

'<input id="search" type="search" placeholder="Buscar conta ou categoria" aria-label="Buscar lançamento" value="'+e(query)+'">'+

'<select id="typeFilter" aria-label="Tipo"><option value="all">Todos os tipos</option><option value="income">Receitas</option><option value="expense">Despesas</option></select>'+

'<select id="statusFilter" aria-label="Status"><option value="all">Todos os status</option><option value="pending">Pendentes</option><option value="paid">Concluídos</option><option value="late">Atrasados</option></select>'+

'</div><div id="txList">'+rowsList(a)+'</div>'+

'<div class="row section"><small id="txCount">'+a.length+' registros</small>'+button('csv','Exportar mês CSV','download','quiet')+'</div></section>';

}

// ==========================================
// RECORRÊNCIAS
// ==========================================

function recurring(){

const rules=state.rules.filter(r=>r.kind==='repeat');

return '<section class="panel">'+

head('Receitas e contas recorrentes','Gera lançamentos mensais automaticamente, sem duplicar.',button('new-rule','Nova recorrência','plus','primary'))+

'<div class="callout">As recorrências geram contas pendentes. Confirme cada pagamento ou recebimento na aba Lançamentos. Alterações na regra não substituem ocorrências editadas ou confirmadas.</div>'+

(rules.length?

rules.map(r=>

'<div class="list-row"><span class="category-icon">'+ic('repeat')+'</span>'+

'<div class="info"><b>'+e(r.desc)+'</b><small>Dia '+r.day+' · '+C.monthLabel(r.start)+' até '+(r.end?C.monthLabel(r.end):'sem data final')+'</small>'+

'<span class="badge">'+(r.type==='income'?'Receita':'Despesa')+'</span></div>'+

'<span class="amount">'+money(r.cents)+'</span>'+

'<div class="mini-actions">'+iconButton('edit-rule','edit','Editar recorrência',r.id)+iconButton('delete-rule','trash','Excluir recorrência',r.id)+'</div></div>'

).join(''):

empty('Nada recorrente ainda','Cadastre aluguel, salário e contas mensais.','new-rule','Criar recorrência'))+

'</section>';

}

// ==========================================
// EMPRÉSTIMOS E DÍVIDAS
// ==========================================

function loans(){

const rules=state.rules.filter(r=>r.kind==='loan'),

stats=rules.map(r=>({r,...C.loanStats(state,r)})),

over=state.debts.filter(d=>d.status!=='settled');

return '<div class="metrics" style="margin-top:0">'+

'<div class="panel metric"><small>Parcelas restantes (soma)</small><strong>'+money(stats.reduce((a,r)=>a+r.remaining,0))+'</strong><small>Não é cotação de quitação</small></div>'+

'<div class="panel metric"><small>Dívidas sem parcelamento</small><strong>'+money(C.sum(over))+'</strong><small>Fora do calendário mensal</small></div>'+

'<div class="panel metric"><small>Parcelas no mês</small><strong>'+money(C.sum(C.rows(state,month).filter(r=>rules.some(l=>l.id===r.ruleId))))+'</strong><small>'+C.monthLabel(month)+'</small></div></div>'+

'<section class="panel section">'+

head('Empréstimos parcelados','Parcelas geradas mês a mês',button('new-loan','Novo empréstimo','plus','primary'))+

(rules.length?

'<div class="loan-grid">'+

stats.map(({r,remaining,total,paid,confirmed,excluded})=>

'<div class="panel loan-card"><div class="row"><h3>'+e(r.desc)+'</h3><div class="mini-actions">'+

iconButton('edit-rule','edit','Editar empréstimo',r.id)+

iconButton('delete-rule','trash','Excluir empréstimo',r.id)+

'</div></div><span class="amount">'+money(r.cents)+'<small> / mês</small></span>'+

'<small>'+confirmed+' de '+r.installments+' parcelas confirmadas'+(excluded?' · '+excluded+' excluídas':'')+'</small>'+

prog(total?paid/total*100:0)+

'<div class="row"><small>Restante cadastrado</small><b>'+money(remaining)+'</b></div>'+

'<div class="row"><small>Última parcela prevista</small><b>'+C.monthLabel(r.end)+'</b></div></div>'

).join('')+'</div>':

empty('Sem empréstimos parcelados','Cadastre o valor e a quantidade de parcelas restantes.','new-loan','Cadastrar empréstimo'))+

'</section><section class="panel section">'+

head('Dívidas para renegociar','Saldos anotados, sem gerar parcelas',button('new-debt','Nova dívida','plus','primary'))+

(state.debts.length?

state.debts.map(d=>

'<div class="list-row"><span class="category-icon">'+ic('bank')+'</span>'+

'<div class="info"><b>'+e(d.desc)+'</b><small>'+({open:'Em aberto',negotiating:'Em negociação',settled:'Quitada'})[d.status]+'</small></div>'+

'<b class="amount">'+money(d.cents)+'</b>'+

'<div class="mini-actions">'+iconButton('edit-debt','edit','Editar dívida',d.id)+iconButton('delete-debt','trash','Excluir dívida',d.id)+'</div></div>'

).join(''):

empty('Nenhuma dívida anotada','Registre dívidas separadamente para negociar depois.','new-debt','Registrar dívida'))+

'</section>';

}

// ==========================================
// PROJEÇÕES E METAS
// ==========================================

function forecast(){

const a=C.forecast(state,month);

return '<section class="panel">'+

head('Projeção dos próximos 12 meses','A partir de '+C.monthLabel(month))+

'<div class="callout">A projeção usa somente os lançamentos e recorrências cadastrados. Meses sem registros ficam sem previsão. O saldo é mensal, sem transferir automaticamente reservas.</div>'+

'<div class="horizontal-scroll"><table class="data-table"><thead><tr><th>Mês</th><th>Entradas</th><th>Despesas</th><th>Saldo mensal</th></tr></thead><tbody>'+

a.map(r=>

'<tr><td><button class="quiet" data-action="goto-month" data-month="'+r.month+'" style="padding:3px">'+C.monthLabel(r.month)+'</button></td>'+

(r.count?

'<td>'+money(r.income)+'</td><td>'+money(r.expense)+'</td><td class="'+(r.balance<0?'negative':'positive')+'"><b>'+money(r.balance)+'</b></td>':

'<td colspan="3" class="muted">Sem previsão</td>')+

'</tr>'

).join('')+

'</tbody></table></div></section>'+

'<section class="panel section">'+

head('Metas financeiras','Acompanhe objetivos e valores guardados',button('new-goal','Nova meta','plus','primary'))+

(state.goals.length?

'<div class="loan-grid">'+

state.goals.map(g=>

'<div class="panel loan-card"><div class="row"><h3>'+e(g.desc)+'</h3>'+

'<div class="mini-actions">'+

iconButton('edit-goal','edit','Editar meta',g.id)+

iconButton('delete-goal','trash','Excluir meta',g.id)+

'</div></div><span class="amount">'+money(g.current)+'<small> / '+money(g.target)+'</small></span>'+

prog(g.current/g.target*100)+

'<div class="row"><small>'+Math.round(g.current/g.target*100)+'% concluído</small><small>'+(g.deadline?C.monthLabel(g.deadline):'Sem prazo')+'</small></div></div>'

).join('')+'</div>':

empty('Nenhuma meta cadastrada','Defina uma meta e acompanhe o progresso manualmente.','new-goal','Criar meta'))+

'</section>';

}

// ==========================================
// CONFIGURAÇÕES
// ==========================================

function settings(){

return '<div class="settings-grid">'+

cloudPanel()+

'<section class="panel">'+

head('Personalização','Escolha o visual do aplicativo')+

'<div class="actions">'+

button('theme-light','Branco','','secondary')+

button('theme-dark','Preto','','secondary')+

button('theme-navy','Azul-marinho','','secondary')+

'</div></section>'+

'<section class="panel">'+

head('Contas recorrentes','Automatize os próximos meses')+

button('go-recurring','Gerenciar recorrências','repeat','secondary')+

'</section>'+

'<section class="panel">'+

head('Backup e exportação','Leve seus dados entre dispositivos')+

'<div class="actions">'+

button('backup','Exportar backup JSON','download','primary')+

button('import','Importar backup','upload')+

button('csv','Exportar mês CSV','download')+

'</div><p>Compatível com backups do Fluxo antigo. A importação substitui os dados locais; exporte antes se necessário.</p></section>'+

'<section class="panel">'+

head('Privacidade e dados',S.mode()==='indexeddb'?'Armazenamento local IndexedDB':S.mode()==='local'?'Armazenamento local compatível':'Armazenamento temporário')+

'<p>Seus registros são salvos neste navegador e, quando você ativa a sincronização, na sua conta Supabase. O código público do GitHub não contém suas informações financeiras. O aplicativo não aplica criptografia ponta a ponta.</p>'+

'<p>Faça um backup regularmente. Limpar dados do navegador pode apagar os registros.</p></section>'+

'<section class="panel">'+

head('Instalar no iPhone','Aplicativo web instalável')+

'<p>No Safari, acesse o endereço do GitHub Pages. Abra Compartilhar → Adicionar à Tela de Início. Após o primeiro carregamento, os arquivos do app podem funcionar offline.</p>'+

'<p>Fluxo 3.1 · sincronização com Supabase.</p></section></div>';

}

// ==========================================
// NAVEGAÇÃO E TEMAS
// ==========================================

const screens={
dashboard,
transactions,
recurring,
loans,
forecast,
settings
};

function render(){

if(!ready)return;

$('pageTitle').textContent=titles[view];

$('dateLabel').textContent=C.monthLabel(month).toUpperCase();

$('month').value=month;

$('periodHint').textContent='Valores em reais (BRL)';

$('period').hidden=['recurring','settings'].includes(view);

document.querySelectorAll('[data-view]').forEach(b=>{

b.classList.toggle('active',b.dataset.view===view||view==='recurring'&&b.closest('.mobile-nav')&&b.dataset.view==='settings');

b.setAttribute('aria-current',b.classList.contains('active')?'page':'false');

});

screen.innerHTML=screens[view]();

if(view==='transactions'){

$('typeFilter').value=typeFilter;
$('statusFilter').value=filter;

}

fillIcons();

paintCloud();

}

function go(v){

if(!screens[v])return;

view=v;

render();

window.scrollTo({
top:0,
behavior:'instant'
});

}

function applyTheme(t){

if(!['light','dark','navy'].includes(t))t='light';

document.documentElement.dataset.theme=t;

try{

localStorage.setItem('fluxo.theme',t)

}catch{}

document.querySelectorAll('[data-theme-choice]').forEach(b=>

b.setAttribute('aria-pressed',String(b.dataset.themeChoice===t))

);

document.querySelector('meta[name=theme-color]').content=({

light:'#f2f5f4',
dark:'#090a0a',
navy:'#081321'

})[t];

}

// ==========================================
// FORMULÁRIOS
// ==========================================

function options(values,v){

return values.map(([value,label])=>'<option value="'+e(value)+'" '+(value===v?'selected':'')+'>'+e(label)+'</option>').join('');

}

function input(name,label,type,value='',extra='',full=false){

return '<label class="'+(full?'full':'')+'">'+e(label)+'<input name="'+name+'" type="'+type+'" value="'+e(value)+'" '+extra+'></label>';

}

function select(name,label,values,value,full=false){

return '<label class="'+(full?'full':'')+'">'+e(label)+'<select name="'+name+'">'+options(values,value)+'</select></label>';

}

function category(v){

let a=[...new Set([...C.categories,v].filter(Boolean))];

return select('category','Categoria',a.map(x=>[x,x]),v||'Outros',true);

}

function open(kind,data={},preset='expense'){

editing={kind,data:{...data}};

const isEdit=!!data.id;

const label={

tx:'lançamento',
repeat:'recorrência',
loan:'empréstimo',
debt:'dívida',
goal:'meta'

}[kind];

$('dialogTitle').textContent=(isEdit?'Editar ':'Novo ')+label;

$('formError').textContent='';

let f='';

const desc=input(
'desc',
kind==='goal'?'Nome da meta':'Descrição',
'text',
data.desc||'',
'required maxlength="120"',
true
);

const amount=input(

'amount',

kind==='loan'?'Valor da parcela (R$)':kind==='debt'?'Saldo da dívida (R$)':'Valor (R$)',

'number',

data.cents!=null?data.cents/100:'',

'required min="0.01" max="1000000000" step="0.01"'

);

if(kind==='tx'){

f=desc+

select('type','Tipo',[['expense','Despesa'],['income','Receita']],data.type||preset)+

amount+

input('month','Mês','month',data.month||month,'required')+

input('day','Dia (opcional)','number',data.day??'','min="1" max="31" step="1"')+

category(data.category||'Outros')+

'<label class="check-label"><input name="paid" type="checkbox" '+(data.paid?'checked':'')+'> Pago / recebido</label>';

}else if(kind==='repeat'||kind==='loan'){

f=desc+

(kind==='repeat'?select('type','Tipo',[['expense','Despesa'],['income','Receita']],data.type||'expense'):'')+

amount+

input('start',kind==='loan'?'Mês da primeira parcela cadastrada':'Mês inicial','month',data.start||month,'required')+

input('day','Dia de vencimento','number',data.day??5,'required min="1" max="31" step="1"')+

(kind==='loan'?input('installments','Quantidade de parcelas','number',data.installments??'','required min="1" max="600" step="1"'):input('end','Mês final (opcional)','month',data.end||''))+

category(data.category||(kind==='loan'?'Empréstimos':'Outros'))+

'<div class="callout full" style="grid-column:1/-1">'+(kind==='loan'?'Use somente as parcelas que deseja acompanhar. Não duplique contas já cadastradas manualmente.':'Dias acima do último dia do mês são ajustados automaticamente.')+'</div>';

}else if(kind==='debt'){

f=desc+amount+

select('status','Situação',[['open','Em aberto'],['negotiating','Em negociação'],['settled','Quitada']],data.status||'open');

}else if(kind==='goal'){

f=desc+

input('target','Valor alvo (R$)','number',data.target!=null?data.target/100:'','required min="0.01" max="1000000000" step="0.01"')+

input('current','Já reservado (R$)','number',data.current!=null?data.current/100:0,'required min="0" max="1000000000" step="0.01"')+

input('deadline','Prazo (opcional)','month',data.deadline||'','',true);

}

$('fields').innerHTML='<div class="form-grid">'+f+'</div>';

fillIcons();

dialog.showModal();

}

// ==========================================
// SALVAR LANÇAMENTOS
// ==========================================

$('editor').addEventListener('submit',ev=>{

ev.preventDefault();

if(cloudApplying||otherTab){

toast('Aguarde a sincronização ou recarregue após fechar outras abas.');

return;

}

if(!editing)return;

const {kind,data}=editing,

f=new FormData(ev.target),

get=k=>String(f.get(k)||'').trim(),

id=data.id||C.uid(),

desc=get('desc'),

amount=C.cents(get('amount'));

const fail=msg=>{

$('formError').textContent=msg;

};

if(!desc)return fail('Informe a descrição.');

if(kind!=='goal'&&(!Number.isSafeInteger(amount)||amount<=0))return fail('Informe um valor válido.');

let next=JSON.parse(JSON.stringify(state)),selectedMonth=month;

try{

if(kind==='tx'){

const m=get('month'),

d=get('day')?Number(get('day')):null;

if(!C.monthValid(m)||d!==null&&(!Number.isInteger(d)||d<1||d>C.days(m)))return fail('Informe um dia válido para o mês.');

if(data.ruleId&&get('type')!==data.type)return fail('O tipo de uma ocorrência recorrente deve seguir a regra original.');

if(data.ruleId&&m!==data.month)return fail('Para mover uma ocorrência recorrente, exclua esta conta e crie um lançamento manual no outro mês.');

const r={

id,
desc,
cents:amount,
month:m,
day:d,
category:get('category'),
type:get('type'),
paid:f.has('paid'),
...(data.ruleId?{ruleId:data.ruleId}:{})

};

C.put(next.records,r);

selectedMonth=m;

}else if(kind==='repeat'||kind==='loan'){

let start=get('start'),

end=get('end')||null,

day=Number(get('day')),

installments=Number(get('installments'));

if(!C.monthValid(start)||day<1||day>31||!Number.isInteger(day))return fail('Verifique o mês e o dia.');

if(kind==='loan'){

if(!Number.isInteger(installments)||installments<1||installments>600)return fail('Informe de 1 a 600 parcelas.');

end=C.shift(start,installments-1);

}

if(end&&(!C.monthValid(end)||end<start))return fail('O mês final deve ser igual ou posterior ao inicial.');

const r={

id,
desc,
cents:amount,
start,
end,
day,
category:get('category'),
type:kind==='loan'?'expense':get('type'),
kind,
...(kind==='loan'?{installments}:{})

};

C.put(next.rules,r);

}else if(kind==='debt'){

C.put(next.debts,{
id,
desc,
cents:amount,
status:get('status')
});

}else if(kind==='goal'){

C.put(next.goals,{
id,
desc,
target:C.cents(get('target')),
current:C.cents(get('current')),
deadline:get('deadline')||null
});

}

state=C.normalize(next);

month=selectedMonth;

dialog.close();

render();

persist('Alteração salva');

}catch(err){

fail(err.message);

}

});

// ==========================================
// BACKUP E EXPORTAÇÃO
// ==========================================

function download(name,content,mime){

const url=URL.createObjectURL(new Blob([content],{type:mime})),

a=document.createElement('a');

a.href=url;
a.download=name;

document.body.appendChild(a);

a.click();

a.remove();

setTimeout(()=>URL.revokeObjectURL(url),3000);

}

function backup(){

download(
'fluxo-backup-'+C.dateMonth()+'.json',
JSON.stringify(state,null,2),
'application/json'
);

}

function csv(){

const quote=v=>{

let s=String(v??'');

if(/^[=+\-@\t\r]/.test(s))s="'"+s;

return '"'+s.replace(/"/g,'""')+'"';

};

const lines=[

['Descrição','Tipo','Valor','Mês','Dia','Categoria','Confirmado'],

...C.rows(state,month).map(r=>[

r.desc,

r.type==='income'?'Receita':'Despesa',

(r.cents/100).toFixed(2).replace('.',','),

r.month,

r.day??'',

r.category,

r.paid?'Sim':'Não'

])

];

download(
'fluxo-'+month+'.csv',
'\ufeff'+lines.map(r=>r.map(quote).join(';')).join('\n'),
'text/csv;charset=utf-8'
);

}

$('importFile').addEventListener('change',async ev=>{

const file=ev.target.files[0];

if(!file)return;

try{

if(file.size>15*1024*1024)throw Error('Arquivo muito grande.');

const candidate=C.normalize(JSON.parse(await file.text()));

if(cloudApplying||otherTab)throw Error('Aguarde a sincronização ou recarregue após fechar outras abas.');

if(confirm('Substituir os dados atuais por '+candidate.records.length+' lançamentos e '+candidate.rules.length+' recorrências do backup?')){

state=candidate;

const all=[

...state.records.map(r=>r.month),

...state.rules.map(r=>r.start)

].sort();

if(all.length&&!C.rows(state,month).length)month=all[0];

render();

persist('Backup restaurado.');

}

}catch(err){

toast('Não foi possível importar: '+err.message);

}finally{

ev.target.value='';

}

});

// ==========================================
// FILTROS
// ==========================================

document.addEventListener('input',ev=>{

if(ev.target.id==='search'){

query=ev.target.value;

const rows=filtered();

$('txList').innerHTML=rowsList(rows);

$('txCount').textContent=rows.length+' registros';

fillIcons();

}

});

document.addEventListener('change',ev=>{

if(ev.target.id==='month'&&C.monthValid(ev.target.value)){

month=ev.target.value;

render();

}

if(ev.target.id==='typeFilter'){

typeFilter=ev.target.value;

render();

}

if(ev.target.id==='statusFilter'){

filter=ev.target.value;

render();

}

});

// ==========================================
// AÇÕES E BOTÕES
// ==========================================

document.addEventListener('click',ev=>{

const nav=ev.target.closest('[data-view]'),

theme=ev.target.closest('[data-theme-choice]'),

b=ev.target.closest('[data-action]');

if(theme){

applyTheme(theme.dataset.themeChoice);

return;

}

if(!ready)return;

if(nav){

go(nav.dataset.view);

return;

}

if(!b)return;

const action=b.dataset.action,

id=b.dataset.id,

r=id?C.rows(state,month).find(x=>x.id===id):null;

if((cloudApplying||otherTab)&&![

'close',
'prev',
'next',
'today',
'backup',
'csv',
'cloud-logout',
'cloud-remote-backup',
'go-recurring',
'all-pending',
'goto-month',
'bar',
'theme-light',
'theme-dark',
'theme-navy'

].includes(action)){

toast('Aguarde a sincronização ou recarregue após fechar outras abas.');

return;

}

switch(action){

case 'close':

dialog.close();

break;

case 'prev':

month=C.shift(month,-1);

render();

break;

case 'next':

month=C.shift(month,1);

render();

break;

case 'today':

month=C.dateMonth();

render();

break;

case 'new':

case 'new-expense':

open('tx');

break;

case 'new-income':

open('tx',{},'income');

break;

case 'new-rule':

open('repeat');

break;

case 'new-loan':

open('loan');

break;

case 'new-debt':

open('debt');

break;

case 'new-goal':

open('goal');

break;

case 'toggle':

if(r){

C.put(state.records,{
...r,
paid:!r.paid
});

render();

persist(r.paid?'Confirmação desfeita.':'Pagamento ou recebimento confirmado.');

}

break;

case 'edit':

if(r)open('tx',r);

break;

case 'delete':

if(r&&confirm('Excluir '+r.desc+' deste mês?')){

state.records=C.remove(state.records,id);

if(id.startsWith('occ:')&&!state.skipped.includes(id))state.skipped.push(id);

render();

persist('Lançamento excluído.');

}

break;

case 'edit-rule':{

const rule=state.rules.find(x=>x.id===id);

if(rule)open(rule.kind,rule);

break;

}

case 'delete-rule':

if(confirm('Excluir esta regra e suas ocorrências não confirmadas automaticamente? Os lançamentos já editados ou confirmados serão mantidos.')){

state.rules=C.remove(state.rules,id);

render();

persist('Regra excluída.');

}

break;

case 'edit-debt':{

const d=state.debts.find(x=>x.id===id);

if(d)open('debt',d);

break;

}

case 'delete-debt':

if(confirm('Excluir esta dívida anotada?')){

state.debts=C.remove(state.debts,id);

render();

persist('Dívida excluída.');

}

break;

case 'edit-goal':{

const g=state.goals.find(x=>x.id===id);

if(g)open('goal',g);

break;

}

case 'delete-goal':

if(confirm('Excluir esta meta?')){

state.goals=C.remove(state.goals,id);

render();

persist('Meta excluída.');

}

break;

case 'all-pending':

query='';
filter='pending';
typeFilter='expense';

go('transactions');

break;

case 'go-recurring':

go('recurring');

break;

case 'goto-month':

month=b.dataset.month;

query='';
filter='all';
typeFilter='all';

go('transactions');

break;

case 'cloud-sync':

syncCloud('manual');

break;

case 'cloud-push':

syncCloud('push');

break;

case 'cloud-pull':

syncCloud('pull');

break;

case 'cloud-logout':

logoutCloud();

break;

case 'cloud-remote-backup':

backupCloud();

break;

case 'backup':

backup();

break;

case 'csv':

csv();

break;

case 'import':

$('importFile').click();

break;

case 'bar':

toast(b.dataset.label);

break;

case 'theme-light':
case 'theme-dark':
case 'theme-navy':

applyTheme(action.slice(6));

break;

}

});

// ==========================================
// INICIALIZAÇÃO DO FLUXO
// ==========================================

(async()=>{

let theme='light';

try{

theme=localStorage.getItem('fluxo.theme')||'light';

}catch{}

applyTheme(theme);

fillIcons();

const result=await S.init();

state=result.state;

const populated=[

...state.records.map(r=>r.month),

...state.rules.map(r=>r.start)

].sort();

if(populated.length&&!C.rows(state,month).length){

month=populated.find(m=>m>=month)||populated[populated.length-1];

}

localOK=result.mode!=='memory'&&!result.warning;

ready=true;

$('storageLabel').textContent=

result.mode==='memory'?

'Dados não persistentes':

'Dados locais · Fluxo 3.0';

render();

if(result.warning)toast(result.warning);

setupCloud();

})();

})();
