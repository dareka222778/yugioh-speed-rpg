'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const tag=require('../dist/tagDuel');
const {getEnabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {swapTeamSeat}=require('../dist/teamRotation');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/stealthBirdTagAdapter');

const enabled=getEnabledCardIds();
function unique(kind,count){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);
  return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',8);
const spellIds=unique('spell',20).filter(id=>engineCard(id)?.field!==true).slice(0,6);
const fieldSpellIds=enabled.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const trapIds=unique('trap',6);
const fusionIds=enabled.filter(id=>!!engineCard(id)?.fusion).slice(0,6);
assert.equal(monsterIds.length,8);
assert.equal(spellIds.length,6);
assert.equal(fieldSpellIds.length,1);
assert.equal(trapIds.length,6);
assert.equal(fusionIds.length,6);
const deck=[...monsterIds,...spellIds.slice(0,5),fieldSpellIds[0],...trapIds];
assert.equal(deck.length,20);
const fixture={bird:monsterIds[0],other:monsterIds[1],monsters:monsterIds};
const lookup=id=>id===fixture.bird?'stealth-bird':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0;
function scenario(name,fn){
 scenarioCount++;
 test(name,()=>{fn();completed++;});
}
function game(first=0){
 const players=[0,1,2,3].map(i=>({
  id:'m743-'+i,name:'M743 '+i,cards:[...deck],extra:fusionIds.slice(0,5)
 }));
 return tag.createTagDuel(players,{seed:'m743-stealth-'+first,first,classic:true});
}
function holder(duel,seat){
 const team=seat%2;
 const value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);
 return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const zone of ['hand','deck','extra']){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(duel,ownerSeat,controllerTeam,{id=fixture.bird,faceUp=true,position='atk'}={}){
 const card=take(duel,ownerSeat,id),turn=duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function assertInventorySame(before,duel){
 assert.deepEqual(inventory(duel),before,'O adapter não pode mover nem conceder cartas.');
 inventoryChecks++;
}
function plan(duel,source,phase='main1',usage={},options={}){
 const before=inventory(duel);
 const result=adapter.planStealthBirdSetDown(duel,source.uid,phase,usage,{lookup,...options});
 assertInventorySame(before,duel);
 return result;
}
function flipEvent(duel,source,overrides={}){
 source.faceUp=true;source.position='atk';source.changed=duel.core.turn;
 synchronizeCardLifetimes(duel.core);
 return {kind:'flip-summon',sourceUid:source.uid,turn:duel.core.turn,
  wasFaceDown:true,faceUp:true,position:'atk',...overrides};
}
function capture(duel,event,options={}){
 const before=inventory(duel);
 const result=adapter.captureStealthBirdFlipSummon(duel,event,{lookup,...options});
 assertInventorySame(before,duel);
 return result;
}
function resolve(duel,trigger,options={}){
 const before=inventory(duel);
 const result=adapter.resolveStealthBirdFlipSummon(duel,trigger,options);
 assertInventorySame(before,duel);
 return result;
}
function moveToGrave(duel,source){
 const team=duel.core.players.findIndex(player=>player.monsters.some(card=>card.uid===source.uid));
 if(team<0)throw new Error('Fonte não está no campo.');
 const [card]=duel.core.players[team].monsters.splice(duel.core.players[team].monsters.findIndex(item=>item.uid===source.uid),1);
 duel.core.players[team].grave.push(card);
 synchronizeCardLifetimes(duel.core);
}
function validTrigger(duel,source){
 return capture(duel,flipEvent(duel,source));
}

scenario('identidade oficial e isolamento: Stealth Bird continua fora do registry e das certificações',()=>{
 assert.equal(adapter.STEALTH_BIRD_ID,'03510565');
 assert.equal(adapter.STEALTH_BIRD_KONAMI_CID,5882);
 assert.equal(adapter.STEALTH_BIRD_BASE_ATK,700);
 assert.equal(adapter.STEALTH_BIRD_BASE_DEF,1700);
 assert.equal(adapter.STEALTH_BIRD_FLIP_DAMAGE,1000);
 assert.equal(enabled.includes(adapter.STEALTH_BIRD_ID),false);
 assert.equal(getDuelCard(adapter.STEALTH_BIRD_ID),undefined);
});
scenario('lookup exato reconhece apenas o passcode Stealth Bird',()=>{
 const exact=adapter.createExactStealthBirdLookup();
 assert.equal(exact(adapter.STEALTH_BIRD_ID),'stealth-bird');
 assert.equal(exact(fixture.other),undefined);
});
scenario('Main Phase 1 planeja face-down Defense sem mutar o duelo',()=>{
 const duel=game(),source=deploy(duel,0,0),before=inventory(duel);
 const result=plan(duel,source,'main1');
 assert.equal(result.status,'applied');
 assert.deepEqual(result.action,{faceUp:false,position:'def'});
 assert.equal(result.controllerTeam,0);assert.equal(result.activeSeat,0);
 assert.deepEqual(inventory(duel),before);
 assert.equal(source.faceUp,true);assert.equal(source.position,'atk');
});
scenario('Main Phase 2 também permite o efeito Ignition',()=>{
 const duel=game(),source=deploy(duel,0,0);
 assert.equal(plan(duel,source,'main2').status,'applied');
});
scenario('fora da Main Phase o efeito de set-down não é aplicável',()=>{
 const duel=game(),source=deploy(duel,0,0);
 for(const phase of ['draw','standby','battle','end'])assert.equal(plan(duel,source,phase).status,'not-applicable');
});
scenario('o efeito não pode ser ativado durante o turno da equipe adversária',()=>{
 const duel=game(1),source=deploy(duel,0,0);
 assert.equal(duel.core.current,1);
 assert.equal(plan(duel,source,'main1').status,'not-applicable');
});
scenario('monstro já face-down não pode usar o efeito para se colocar face-down',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 assert.equal(plan(duel,source,'main1').status,'not-applicable');
});
scenario('carta proxy que não corresponde a Stealth Bird não recebe o efeito',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:fixture.other});
 assert.equal(plan(duel,source,'main1').status,'not-applicable');
});
scenario('UID ausente no campo não gera ação',()=>{
 const duel=game();
 const result=adapter.planStealthBirdSetDown(duel,'m0:missing','main1',{}, {lookup});
 assert.equal(result.status,'not-applicable');
});
scenario('efeito contínuo negado impede a ativação do set-down',()=>{
 const duel=game(),source=deploy(duel,0,0);
 assert.equal(plan(duel,source,'main1',{}, {isNegated:()=>true}).status,'negated');
});
scenario('a mesma instância só usa o set-down uma vez no turno',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const first=plan(duel,source,'main1');
 const second=plan(duel,source,'main2',first.nextUsage);
 assert.equal(first.status,'applied');assert.equal(second.status,'already-used');
 assert.equal(second.usageKey,first.usageKey);
});
scenario('a restrição de uma vez por turno expira no turno seguinte',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const first=plan(duel,source,'main1');
 duel.core.turn++;
 assert.equal(plan(duel,source,'main1',first.nextUsage).status,'applied');
});
scenario('registro de uso sobrevive à serialização JSON',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const first=plan(duel,source,'main1');
 const restored=JSON.parse(JSON.stringify(first.nextUsage));
 assert.equal(plan(duel,source,'main2',restored).status,'already-used');
});
scenario('nova epoch física permite novo uso após sair e retornar ao campo',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const first=plan(duel,source,'main1');
 moveToGrave(duel,source);
 const [card]=duel.core.players[0].grave.splice(duel.core.players[0].grave.findIndex(item=>item.uid===source.uid),1);
 card.faceUp=true;card.position='atk';duel.core.players[0].monsters.push(card);
 synchronizeCardLifetimes(duel.core);
 const next=plan(duel,card,'main2',first.nextUsage);
 assert.equal(next.status,'applied');
 assert.notEqual(next.usageKey,first.usageKey);
});
scenario('o registro de uso recebido não é mutado pelo planejamento',()=>{
 const duel=game(),source=deploy(duel,0,0),usage={};
 plan(duel,source,'main1',usage);
 assert.deepEqual(usage,{});
});
scenario('registro de uso com protótipo externo é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0);
 assert.throws(()=>plan(duel,source,'main1',Object.create({bad:1})),/Protótipo/);
});
scenario('registro de uso com turno futuro é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const first=plan(duel,source,'main1');
 const future={...first.nextUsage,[first.usageKey]:duel.core.turn+1};
 assert.throws(()=>plan(duel,source,'main2',future),/futuro/);
});
scenario('UID malformado é rejeitado',()=>{
 const duel=game();
 assert.throws(()=>adapter.planStealthBirdSetDown(duel,'bad uid','main1',{}, {lookup}),/UID/);
});
scenario('deck físico 20–30 e Extra 5 aceitam o estado válido',()=>{
 const duel=game(),source=deploy(duel,0,0);
 assert.equal(plan(duel,source).status,'applied');
});
scenario('deck físico abaixo de 20 bloqueia o adapter',()=>{
 const duel=game(),source=deploy(duel,0,0);
 duel.core.players[0].deck.pop();
 assert.throws(()=>plan(duel,source),/20–30/);
});
scenario('quatro monstros excedem as três Monster Zones compartilhadas',()=>{
 const duel=game(),source=deploy(duel,0,0);
 for(let i=1;i<4;i++)deploy(duel,0,0,{id:fixture.monsters[i]});
 assert.throws(()=>plan(duel,source),/limite de zonas/);
});
scenario('quatro cartas na backrow excedem as três Spell/Trap Zones',()=>{
 const duel=game(),source=deploy(duel,0,0);
 for(let i=0;i<4;i++){
  const card=take(duel,0,spellIds[i]);
  duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:0});
 }
 assert.throws(()=>plan(duel,source),/limite de zonas/);
});
scenario('seis cartas no Extra Deck físico excedem o limite cinco',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const card=take(duel,0,fixture.other);
 duel.core.players[0].extra.push(card);
 assert.throws(()=>plan(duel,source),/limite de zonas/);
});
scenario('Field Zone permanece independente das três Spell/Trap Zones',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const field=take(duel,0,fieldSpellIds[0]);
 duel.core.players[0].field={...field,faceUp:true,activated:true};
 for(let i=0;i<3;i++){
  const card=take(duel,0,spellIds[i]);
  duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:0});
 }
 assert.equal(plan(duel,source).status,'applied');
});
scenario('Flip Summon válido captura dano obrigatório de 1000 ao time adversário',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 assert.equal(trigger.status,'captured');assert.equal(trigger.damage,1000);
 assert.equal(trigger.controllerTeam,0);assert.equal(trigger.activeSeat,0);
 const result=resolve(duel,trigger);
 assert.equal(result.status,'resolved');assert.equal(result.opponentTeam,1);assert.equal(result.damage,1000);
});
scenario('Invocação-Normal não gera o Trigger de Flip Summon',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const event={kind:'normal-summon',sourceUid:source.uid,turn:duel.core.turn,wasFaceDown:false,faceUp:true,position:'atk'};
 assert.equal(capture(duel,event).status,'not-applicable');
});
scenario('transição que não veio de face-down não gera Trigger',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const event=flipEvent(duel,source,{wasFaceDown:false});
 assert.equal(capture(duel,event).status,'not-applicable');
});
scenario('Flip Summon ainda face-down não gera Trigger',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const event={kind:'flip-summon',sourceUid:source.uid,turn:duel.core.turn,wasFaceDown:true,faceUp:false,position:'def'};
 assert.equal(capture(duel,event).status,'not-applicable');
});
scenario('Flip Summon em posição que não seja Attack não gera Trigger',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const event=flipEvent(duel,source,{position:'def'});
 assert.equal(capture(duel,event).status,'not-applicable');
});
scenario('outro monstro não gera o Trigger de Stealth Bird',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:fixture.other,faceUp:false,position:'def'});
 assert.equal(validTrigger(duel,source).status,'not-applicable');
});
scenario('Trigger é negado se o efeito do monstro já estiver negado',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=capture(duel,flipEvent(duel,source),{isNegated:()=>true});
 assert.equal(trigger.status,'negated');assert.equal(trigger.damage,0);
});
scenario('negação da ativação impede o dano na resolução',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 const result=resolve(duel,trigger,{activationNegated:true});
 assert.equal(result.status,'negated');assert.equal(result.damage,0);
});
scenario('negação do efeito impede o dano na resolução',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 const result=resolve(duel,trigger,{effectNegated:true});
 assert.equal(result.status,'negated');assert.equal(result.damage,0);
});
scenario('remoção da fonte após ativar não cancela o Trigger já capturado',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 moveToGrave(duel,source);
 const result=resolve(duel,trigger);
 assert.equal(result.status,'resolved');assert.equal(result.damage,1000);
 assert.equal(result.opponentTeam,1);
});
scenario('mudança de controle após ativação preserva o time adversário original',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 const [card]=duel.core.players[0].monsters.splice(duel.core.players[0].monsters.findIndex(item=>item.uid===source.uid),1);
 duel.core.players[1].monsters.push(card);synchronizeCardLifetimes(duel.core);
 const result=resolve(duel,trigger);
 assert.equal(result.controllerTeam,0);assert.equal(result.opponentTeam,1);
});
scenario('rotação física depois da ativação não troca o time que recebe o dano',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 swapTeamSeat(duel,0);
 const result=resolve(duel,trigger);
 assert.equal(result.opponentTeam,1);assert.equal(result.damage,1000);
});
scenario('o Trigger não possui alvo nem seleção de carta',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const result=resolve(duel,validTrigger(duel,source));
 assert.equal(Object.hasOwn(result,'target'),false);
 assert.equal(Object.hasOwn(result,'targets'),false);
});
scenario('o dano é atribuído ao LP compartilhado da equipe, não a um assento',()=>{
 const duel=game(),source=deploy(duel,2,0,{faceUp:false,position:'def'});
 const result=resolve(duel,validTrigger(duel,source));
 assert.equal(result.opponentTeam,1);
 assert.equal(Object.hasOwn(result,'opponentSeat'),false);
});
scenario('fingerprint do mesmo evento é determinístico',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const event=flipEvent(duel,source);
 const first=capture(duel,event),second=capture(duel,event);
 assert.equal(first.fingerprint,second.fingerprint);
});
scenario('evento de Flip Summon com turno antigo não dispara',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const event=flipEvent(duel,source,{turn:duel.core.turn-1});
 assert.equal(capture(duel,event).status,'not-applicable');
});
scenario('token de Trigger adulterado é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 assert.throws(()=>resolve(duel,{...trigger,controllerTeam:2}),/Snapshot/);
});
scenario('set-down continua uma vez por turno após rotação para o parceiro',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const first=plan(duel,source,'main1');
 swapTeamSeat(duel,0);
 assert.equal(plan(duel,source,'main2',first.nextUsage).status,'already-used');
});
scenario('carta do parceiro físico pode ser controlada pela equipe ativa sem misturar assentos',()=>{
 const duel=game(),source=deploy(duel,2,0);
 const result=plan(duel,source);
 assert.equal(result.status,'applied');assert.equal(result.controllerTeam,0);
 assert.equal(result.activeSeat,0);assert.equal(source.owner,0);
});
scenario('plano não concede cartas e preserva todas as identidades físicas',()=>{
 const duel=game(),source=deploy(duel,0,0),before=inventory(duel);
 plan(duel,source);
 assert.deepEqual(inventory(duel),before);
});
scenario('resolução não concede cartas e preserva todas as identidades físicas',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'}),trigger=validTrigger(duel,source);
 const before=inventory(duel);
 resolve(duel,trigger);
 assert.deepEqual(inventory(duel),before);
});
scenario('status not-applicable não produz dano',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const event={kind:'normal-summon',sourceUid:source.uid,turn:duel.core.turn,wasFaceDown:false,faceUp:true,position:'atk'};
 const trigger=capture(duel,event);
 const result=resolve(duel,trigger);
 assert.equal(result.status,'not-applicable');assert.equal(result.damage,0);
});
scenario('turno futuro não pode ser usado por token de Trigger',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false,position:'def'});
 const trigger=validTrigger(duel,source);
 duel.core.turn++;
 assert.throws(()=>resolve(duel,trigger),/expirado/);
});

after(()=>{
 fs.mkdirSync('artifacts',{recursive:true});
 fs.writeFileSync('artifacts/m743-stealth-bird-results.json',JSON.stringify({
  mission:'M743',cardId:adapter.STEALTH_BIRD_ID,scenarioCount,passed:completed,inventoryChecks,
  ownerRules:{mainDeck:'20-30 per physical seat',extraDeck:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'}
 },null,2)+'\n');
});
