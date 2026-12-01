'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const tag=require('../dist/tagDuel');
const {getDuelCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {targetBindingValid,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {swapTeamSeat}=require('../dist/teamRotation');
const adapter=require('../dist/battleLpRetaliationTagAdapter');

const enabled=getEnabledCardIds();
function unique(kind,count){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=getDuelCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',8),trapIds=unique('trap',6);
const fieldId=enabled.find(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field);
const spellIds=unique('spell',20).filter(id=>id!==fieldId).slice(0,5);
if(fieldId)spellIds.unshift(fieldId);
const extraIds=enabled.filter(id=>getDuelCard(id)?.fusion).slice(0,5);
assert.equal(monsterIds.length,8);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(extraIds.length,5);assert.ok(fieldId);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={amazoness:monsterIds[0],reflect:monsterIds[1],attacker:monsterIds[2],other:monsterIds[3]};
const lookup=id=>id===fixture.amazoness?'amazoness-swords-woman':id===fixture.reflect?'reflect-bounder':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0,handChecks=0;
function scenario(name,fn){
 scenarioCount++;test(name,()=>{fn();completed++;});
}
function game(first=0){
 const players=[0,1,2,3].map(i=>({id:'m745-'+i,name:'M745 '+i,cards:[...deck],extra:[...extraIds]}));
 return tag.createTagDuel(players,{seed:'m745-retaliation-'+first,first,classic:true});
}
function setup(first=0,isNegated=()=>false){return adapter.createBattleLpRetaliationSession(game(first),lookup,isNegated);}
function holder(duel,seat){
 const team=seat%2,value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const index=pool.findIndex(card=>card.id===id);if(index>=0)return pool.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(session,ownerSeat,controllerTeam,{id=fixture.other,faceUp=true,position='atk'}={}){
 const card=take(session.duel,ownerSeat,id);
 const monster={...card,position,faceUp,entered:session.duel.core.turn,changed:session.duel.core.turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function locateTeam(duel,uid){
 for(const team of [0,1])if(duel.core.players[team].monsters.some(m=>m.uid===uid))return team;
 throw new Error('Participante de batalha ausente: '+uid);
}
function battle(session,attacker,defender,{eventId='battle-event',battleId='battle-1',sequence=1,activeSeat,turn}={}){
 const duel=session.duel,attackerTeam=locateTeam(duel,attacker.uid);
 duel.core.phase='response';duel.core.resume='battle';duel.core.priority=1-attackerTeam;
 duel.core.passes=0;duel.core.damageStep=true;
 duel.core.pending={kind:'attack',actor:attackerTeam,card:attacker.uid,target:defender.uid,stage:'calculation',defenders:[defender.uid]};
 return {eventId,battleId,sequence,turn:turn??duel.core.turn,activeSeat:activeSeat??duel.active[attackerTeam],
  attackerUid:attacker.uid,defenderUid:defender.uid};
}
function amazonessEvent(session,source,attacker,defender,options={}){
 const base=battle(session,attacker,defender,options),sourceTeam=locateTeam(session.duel,source.uid);
 return {...base,damageToTeam:options.damageToTeam??sourceTeam,damageKind:options.damageKind??'battle',amount:options.amount??500};
}
function reflectEvent(session,source,attacker,defender,options={}){
 const base=battle(session,attacker,defender,options);
 return {...base,timing:options.timing??'before-damage-calculation',
  attackerAtkSnapshot:options.attackerAtkSnapshot??1800,
  sourceFaceUpAttackAtDamageStepStart:options.sourceFaceUpAttackAtDamageStepStart??true};
}
function inventory(duel){
 return tag.tagInventory(duel).filter(c=>c.entityKind!=='token')
  .map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function hands(duel){
 return JSON.stringify(duel.members.map(m=>tag.tagMemberHand(duel,m.id)
  .map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(beforeInventory,beforeHands,duel){
 assert.deepEqual(inventory(duel),beforeInventory);inventoryChecks++;
 assert.equal(hands(duel),beforeHands);handChecks++;
}
function moveToGrave(duel,uid){
 const team=locateTeam(duel,uid),list=duel.core.players[team].monsters,index=list.findIndex(m=>m.uid===uid);
 const [card]=list.splice(index,1);duel.core.players[team].grave.push(card);synchronizeCardLifetimes(duel.core);
 return card;
}
function moveToOtherTeam(duel,uid,toTeam){
 const from=locateTeam(duel,uid),list=duel.core.players[from].monsters,index=list.findIndex(m=>m.uid===uid);
 const [card]=list.splice(index,1);duel.core.players[toTeam].monsters.push(card);synchronizeCardLifetimes(duel.core);
 return card;
}

scenario('Amazoness redireciona dano positivo quando ataca e a própria equipe seria atingida',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1,{id:fixture.attacker});
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-attack'}),before=s.duel.core.players.map(p=>p.lp);
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'triggered');
 const result=adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId);
 assert.equal(result.status,'redirected');assert.equal(s.duel.core.players[0].lp,before[0]);
 assert.equal(s.duel.core.players[1].lp,before[1]-500);
});
scenario('Amazoness redireciona dano quando é atacada por monstro mais forte',()=>{
 const s=setup(),attacker=deploy(s,0,0,{id:fixture.attacker}),source=deploy(s,1,1,{id:fixture.amazoness});
 const e=amazonessEvent(s,source,attacker,source,{eventId:'a-defend',damageToTeam:1,amount:700});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'triggered');
 const r=adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId);
 assert.equal(r.status,'redirected');assert.equal(s.duel.core.players[0].lp,3300);assert.equal(s.duel.core.players[1].lp,4000);
});
scenario('Amazoness não redireciona dano que já pertence à equipe adversária',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-opponent-damage',damageToTeam:1});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'not-triggered');
});
scenario('Amazoness não redireciona dano de efeito',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-effect',damageKind:'effect'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'not-triggered');
});
scenario('Amazoness não dispara para zero dano',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-zero',amount:0});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'not-triggered');
});
scenario('Amazoness precisa ser um dos participantes da batalha',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),attacker=deploy(s,0,0,{id:fixture.attacker}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,attacker,defender,{eventId:'a-not-participant'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'not-triggered');
});
scenario('Amazoness face-down não aplica substituição contínua',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness,faceUp:false}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-face-down'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'not-triggered');
});
scenario('identidade diferente não é confundida com Amazoness',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.other}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-wrong-id'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'not-triggered');
});
scenario('efeito Amazoness já negado não prepara substituição',()=>{
 const s=setup(0,()=>true),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-negated'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'not-triggered');
});
scenario('Amazoness rejeita turno obsoleto e assento ativo incorreto',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-stale'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,{...e,turn:e.turn+1},source.uid).status,'not-triggered');
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,{...e,eventId:'a-seat',activeSeat:2},source.uid).status,'not-triggered');
});
scenario('Amazoness rejeita evento com ID malformado e quantidade negativa',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-invalid'});
 assert.throws(()=>adapter.prepareAmazonessSwordsWomanDamage(s,{...e,eventId:'bad id'},source.uid),/ID de evento/);
 assert.throws(()=>adapter.prepareAmazonessSwordsWomanDamage(s,{...e,amount:-1,eventId:'a-negative'},source.uid),/Quantidade/);
});
scenario('Amazoness exige sequência crescente por família de efeito',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const first=amazonessEvent(s,source,source,defender,{eventId:'a-seq-2',sequence:2});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,first,source.uid).status,'triggered');
 const late=amazonessEvent(s,source,source,defender,{eventId:'a-seq-1',sequence:1});
 assert.throws(()=>adapter.prepareAmazonessSwordsWomanDamage(s,late,source.uid),/fora de sequência/);
});
scenario('preparação Amazoness idêntica é idempotente e colisão é rejeitada',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-replay'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'triggered');
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'duplicate');
 assert.throws(()=>adapter.prepareAmazonessSwordsWomanDamage(s,{...e,amount:501},source.uid),/fatos diferentes/);
});
scenario('negação na resolução Amazoness preserva ambos os LP',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-resolve-negated'});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);
 const lp=s.duel.core.players.map(p=>p.lp);
 assert.equal(adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId,{effectNegated:true}).status,'effect-negated');
 assert.deepEqual(s.duel.core.players.map(p=>p.lp),lp);
});
scenario('remoção da Amazoness antes da substituição impede redirecionamento',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-left'});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);moveToGrave(s.duel,source.uid);
 assert.equal(adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId).status,'source-left-field');
});
scenario('troca de controle da Amazoness entre preparação e aplicação invalida a equipe original',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-control'});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);moveToOtherTeam(s.duel,source.uid,1);
 assert.equal(adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId).status,'source-control-changed');
});
scenario('replay Amazoness não aplica dano duas vezes',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-resolve-replay'});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);
 const first=adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId),lp=s.duel.core.players[1].lp;
 const replay=adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId);
 assert.equal(first.status,'redirected');assert.equal(replay.status,'duplicate');assert.equal(replay.lpDamage,0);
 assert.equal(s.duel.core.players[1].lp,lp);
});
scenario('binding Amazoness preserva UID, zona e epoch',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-binding'});
 const prepared=adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);
 assert.equal(prepared.plan.sourceBinding.uid,source.uid);assert.equal(prepared.plan.sourceBinding.zone,'monsters');
 assert.ok(Number.isSafeInteger(prepared.plan.sourceBinding.epoch));
});
scenario('Amazoness usa LP compartilhado da equipe e não um LP por participante',()=>{
 const s=setup(2),source=deploy(s,2,0,{id:fixture.amazoness}),defender=deploy(s,3,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-shared-lp',activeSeat:2,amount:900});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);
 adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId);
 assert.equal(s.duel.core.players[0].lp,4000);assert.equal(s.duel.core.players[1].lp,3100);
});
scenario('dano redirecionado não reduz LP original e limita LP adversário a zero',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 s.duel.core.players[1].lp=300;
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-lethal',amount:9000});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);
 const r=adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId);
 assert.equal(r.lpAfter,0);assert.equal(r.lpDamage,300);assert.equal(s.duel.core.players[0].lp,4000);
});
scenario('Amazoness mantém mãos privadas e inventário físico após aplicação',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const inv=inventory(s.duel),hand=hands(s.duel),e=amazonessEvent(s,source,source,defender,{eventId:'a-conservation'});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId);
 assertConserved(inv,hand,s.duel);
});
scenario('Amazoness continua sem impor descarte antes da End Phase',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 while(s.duel.core.players[0].hand.length<7)s.duel.core.players[0].hand.push(s.duel.core.players[0].deck.shift());
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-hand-seven'});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);
 assert.equal(s.duel.core.players[0].hand.length,7);
});

scenario('Reflect Bounder dispara quando é atacado face-up em Ataque',()=>{
 const s=setup(),attacker=deploy(s,0,0,{id:fixture.attacker}),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-trigger'});
 const p=adapter.prepareReflectBounderDamage(s,e);
 assert.equal(p.status,'triggered');assert.equal(p.plan.mandatory,true);assert.equal(p.plan.targeting,false);
});
scenario('Reflect Bounder não dispara quando ataca em vez de ser atacado',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.reflect}),defender=deploy(s,1,1);
 const e=reflectEvent(s,source,source,defender,{eventId:'r-attacker'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'not-triggered');
});
scenario('Reflect Bounder não dispara se estava face-down no início da Damage Step',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-face-down-start',sourceFaceUpAttackAtDamageStepStart:false});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'not-triggered');
});
scenario('Reflect Bounder exige posição de Ataque face-up atual',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect,position:'def'});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-defense'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'not-triggered');
});
scenario('Reflect Bounder não dispara contra atacante da mesma equipe',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,2,0,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-same-team'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'not-triggered');
});
scenario('identidade diferente não é confundida com Reflect Bounder',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.other});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-wrong-id'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'not-triggered');
});
scenario('Reflect Bounder negado não prepara Trigger Effect',()=>{
 const s=setup(0,()=>true),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-negated'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'not-triggered');
});
scenario('Reflect Bounder exige janela antes do cálculo de dano',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-wrong-window',timing:'after-damage-calculation'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'not-triggered');
});
scenario('Reflect Bounder rejeita snapshot de ATK negativo e IDs inválidos',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-invalid'});
 assert.throws(()=>adapter.prepareReflectBounderDamage(s,{...e,attackerAtkSnapshot:-1}),/Snapshot/);
 assert.throws(()=>adapter.prepareReflectBounderDamage(s,{...e,eventId:'bad id'}),/ID de evento/);
});
scenario('Reflect Bounder valida assento ativo e participantes do ataque',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-seat'});
 assert.equal(adapter.prepareReflectBounderDamage(s,{...e,activeSeat:2}).status,'not-triggered');
 s.duel.core.pending={kind:'attack',actor:0,card:'wrong-attacker',target:source.uid,stage:'calculation',defenders:[source.uid]};
 assert.equal(adapter.prepareReflectBounderDamage(s,{...e,eventId:'r-pending-mismatch'}).status,'not-triggered');
});
scenario('Reflect Bounder prepara sequência monotônica e rejeita evento atrasado',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const first=reflectEvent(s,source,attacker,source,{eventId:'r-seq-2',sequence:2});
 assert.equal(adapter.prepareReflectBounderDamage(s,first).status,'triggered');
 const late=reflectEvent(s,source,attacker,source,{eventId:'r-seq-1',sequence:1});
 assert.throws(()=>adapter.prepareReflectBounderDamage(s,late),/fora de sequência/);
});
scenario('preparação Reflect Bounder idêntica é idempotente e colisão é rejeitada',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-replay'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'triggered');
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'duplicate');
 assert.throws(()=>adapter.prepareReflectBounderDamage(s,{...e,attackerAtkSnapshot:1801}),/fatos diferentes/);
});
scenario('Reflect Bounder aplica o ATK snapshot ao LP compartilhado do atacante',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-damage',attackerAtkSnapshot:2400});
 adapter.prepareReflectBounderDamage(s,e);
 const r=adapter.resolveReflectBounderDamage(s,e.eventId);
 assert.equal(r.status,'damage-applied');assert.equal(r.lpDamage,2400);
 assert.equal(s.duel.core.players[0].lp,1600);assert.equal(s.duel.core.players[1].lp,4000);
});
scenario('Reflect Bounder usa snapshot mesmo que o ATK do atacante mude depois da janela',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-snapshot',attackerAtkSnapshot:1900});
 adapter.prepareReflectBounderDamage(s,e);attacker.atkBoost=5000;
 const r=adapter.resolveReflectBounderDamage(s,e.eventId);
 assert.equal(r.damageAmount,1900);assert.equal(r.lpDamage,1900);
});
scenario('negação da ativação Reflect Bounder não causa dano nem destruição',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-activation-negated'});
 adapter.prepareReflectBounderDamage(s,e);
 const lp=s.duel.core.players[0].lp;
 const r=adapter.resolveReflectBounderDamage(s,e.eventId,{activationNegated:true});
 assert.equal(r.status,'activation-negated');assert.equal(s.duel.core.players[0].lp,lp);
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'not-pending');
});
scenario('negação do efeito Reflect Bounder não causa dano nem destruição',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-effect-negated'});
 adapter.prepareReflectBounderDamage(s,e);
 const r=adapter.resolveReflectBounderDamage(s,e.eventId,{effectNegated:true});
 assert.equal(r.status,'effect-negated');assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'not-pending');
});
scenario('dano prevenido não satisfaz o "se você fizer" e não destrói Reflect Bounder',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-prevented'});
 adapter.prepareReflectBounderDamage(s,e);
 assert.equal(adapter.resolveReflectBounderDamage(s,e.eventId,{damagePrevented:true}).status,'damage-prevented');
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'not-pending');
});
scenario('ATK snapshot zero não causa dano nem destruição',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-zero',attackerAtkSnapshot:0});
 adapter.prepareReflectBounderDamage(s,e);
 assert.equal(adapter.resolveReflectBounderDamage(s,e.eventId).status,'zero-damage');
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'not-pending');
});
scenario('após o cálculo, Reflect Bounder é destruído e enviado ao Cemitério',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-destroy'});
 adapter.prepareReflectBounderDamage(s,e);adapter.resolveReflectBounderDamage(s,e.eventId);
 const result=adapter.completeReflectBounderDamageCalculation(s,e.eventId);
 assert.equal(result.status,'destroyed');assert.equal(s.duel.core.players[1].monsters.some(m=>m.uid===source.uid),false);
 assert.equal(s.duel.core.players[1].grave.some(c=>c.uid===source.uid),true);
});
scenario('Reflect Bounder que sai após o gatilho ainda resolve dano mas não destrói nova zona',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-source-leaves'});
 adapter.prepareReflectBounderDamage(s,e);moveToGrave(s.duel,source.uid);
 const r=adapter.resolveReflectBounderDamage(s,e.eventId);
 assert.equal(r.status,'damage-applied');assert.equal(s.duel.core.players[0].lp,2200);
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'source-no-longer-on-field');
});
scenario('uma instância que sai e retorna não é confundida com a instância original',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-epoch'});
 const before=adapter.prepareReflectBounderDamage(s,e).plan.sourceBinding;
 const returned=moveToGrave(s.duel,source.uid);
 const grave=s.duel.core.players[1].grave;grave.splice(grave.findIndex(c=>c.uid===source.uid),1);
 s.duel.core.players[1].monsters.push(returned);synchronizeCardLifetimes(s.duel.core);
 adapter.resolveReflectBounderDamage(s,e.eventId);
 const after=adapter.completeReflectBounderDamageCalculation(s,e.eventId);
 assert.ok(Number.isSafeInteger(before.epoch));
 assert.equal(targetBindingValid(s.duel.core,before),false,'o binding anterior deve ficar obsoleto após sair e retornar');
 assert.equal(after.status,'source-no-longer-on-field');
 assert.equal(s.duel.core.players[1].monsters.some(m=>m.uid===source.uid),true);
});
scenario('Reflect Bounder continua resolvendo o ATK snapshot se o atacante sair do campo',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-attacker-leaves',attackerAtkSnapshot:1600});
 adapter.prepareReflectBounderDamage(s,e);moveToGrave(s.duel,attacker.uid);
 assert.equal(adapter.resolveReflectBounderDamage(s,e.eventId).lpDamage,1600);
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'destroyed');
});
scenario('mudança de controle preserva identidade e destrói a instância no campo atual',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-control'});
 adapter.prepareReflectBounderDamage(s,e);moveToOtherTeam(s.duel,source.uid,0);
 adapter.resolveReflectBounderDamage(s,e.eventId);
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'destroyed');
 assert.equal(s.duel.core.players[1].grave.some(c=>c.uid===source.uid),true);
});
scenario('replay Reflect Bounder não aplica dano novamente',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-resolve-replay'});
 adapter.prepareReflectBounderDamage(s,e);
 const first=adapter.resolveReflectBounderDamage(s,e.eventId),lp=s.duel.core.players[0].lp;
 const replay=adapter.resolveReflectBounderDamage(s,e.eventId);
 assert.equal(first.status,'damage-applied');assert.equal(replay.status,'duplicate');assert.equal(s.duel.core.players[0].lp,lp);
});
scenario('destruição pós-cálculo é idempotente',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-destroy-replay'});
 adapter.prepareReflectBounderDamage(s,e);adapter.resolveReflectBounderDamage(s,e.eventId);
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'destroyed');
 assert.equal(adapter.completeReflectBounderDamageCalculation(s,e.eventId).status,'duplicate');
});
scenario('binding Reflect Bounder captura UID, zona e epoch',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-binding'});
 const p=adapter.prepareReflectBounderDamage(s,e).plan;
 assert.equal(p.sourceBinding.uid,source.uid);assert.equal(p.sourceBinding.zone,'monsters');
 assert.ok(Number.isSafeInteger(p.sourceBinding.epoch));
});
scenario('destruição conserva todo o inventário físico e as quatro mãos privadas',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const inv=inventory(s.duel),hand=hands(s.duel),e=reflectEvent(s,source,attacker,source,{eventId:'r-conservation'});
 adapter.prepareReflectBounderDamage(s,e);adapter.resolveReflectBounderDamage(s,e.eventId);
 adapter.completeReflectBounderDamageCalculation(s,e.eventId);assertConserved(inv,hand,s.duel);
});
scenario('Field Zone permanece separada do limite 3+3',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-field'});
 const fields= s.duel.core.players[0];
 const fieldId=enabled.find(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field);
 if(fieldId){
  const card=take(s.duel,0,fieldId);fields.field={...card,faceUp:true,setTurn:0,resolved:true};
 }
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'triggered');
});
scenario('o adaptador rejeita quatro Monster Zones e mantém três válidas',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 for(let i=0;i<2;i++)deploy(s,0,0,{id:monsterIds[i+4]});
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-three-zones'});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'triggered');
 deploy(s,0,0,{id:monsterIds[6]});
 assert.throws(()=>adapter.prepareAmazonessSwordsWomanDamage(s,{...e,eventId:'a-four-zones',sequence:2},source.uid),/limite de zonas/);
});
scenario('Extra Deck seis é rejeitado e o limite cinco é aceito',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-extra-five'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'triggered');
 const invalidPlayers=[0,1,2,3].map(i=>({id:'bad-extra-'+i,name:'Bad '+i,cards:[...deck],extra:[...extraIds,...extraIds.slice(0,1)]}));
 assert.throws(()=>adapter.createBattleLpRetaliationSession(tag.createTagDuel(invalidPlayers,{seed:'m745-extra-six',classic:true}),lookup));
});
scenario('mãos acima de seis não são descartadas antes da End Phase',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 while(s.duel.core.players[1].hand.length<7)s.duel.core.players[1].hand.push(s.duel.core.players[1].deck.shift());
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-hand-overflow'});
 assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'triggered');
 assert.equal(s.duel.core.players[1].hand.length,7);
});
scenario('resultado público não expõe UIDs ou mãos privadas',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-public'});
 adapter.prepareReflectBounderDamage(s,e);
 const r=adapter.resolveReflectBounderDamage(s,e.eventId);
 const pub=adapter.publicReflectBounderDamageResult(r);
 assert.equal('sourceUid' in pub,false);assert.equal('attackerUid' in pub,false);
 assert.equal(pub.damageAmount,1800);
});
scenario('resultado público Amazoness omite UID físico da fonte',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.amazoness}),defender=deploy(s,1,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-public'});
 adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid);
 const pub=adapter.publicAmazonessBattleDamageResult(adapter.resolveAmazonessSwordsWomanDamage(s,e.eventId));
 assert.equal('sourceUid' in pub,false);assert.equal(pub.replacement,true);
});
scenario('evento Reflect Bounder não permite replay com payload divergente',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-collision'});
 adapter.prepareReflectBounderDamage(s,e);
 assert.throws(()=>adapter.prepareReflectBounderDamage(s,{...e,attackerAtkSnapshot:2000}),/fatos diferentes/);
});
scenario('sessão mantém rotação física correta quando começa pelo assento 1',()=>{
 const s=setup(1),attacker=deploy(s,1,1),source=deploy(s,0,0,{id:fixture.reflect});
 const e=reflectEvent(s,source,attacker,source,{eventId:'r-first-one'});
 assert.equal(e.activeSeat,1);assert.equal(adapter.prepareReflectBounderDamage(s,e).status,'triggered');
});
scenario('Amazoness mantém rotação física correta quando começa pelo assento 2',()=>{
 const s=setup(2),source=deploy(s,2,0,{id:fixture.amazoness}),defender=deploy(s,3,1);
 const e=amazonessEvent(s,source,source,defender,{eventId:'a-first-two',activeSeat:2});
 assert.equal(adapter.prepareAmazonessSwordsWomanDamage(s,e,source.uid).status,'triggered');
});
scenario('não há concessão automática nem promoção de certificação do engine',()=>{
 const s=setup(),attacker=deploy(s,0,0),source=deploy(s,1,1,{id:fixture.reflect});
 const before=inventory(s.duel),e=reflectEvent(s,source,attacker,source,{eventId:'r-no-grant'});
 adapter.prepareReflectBounderDamage(s,e);adapter.resolveReflectBounderDamage(s,e.eventId);
 adapter.completeReflectBounderDamageCalculation(s,e.eventId);
 assert.deepEqual(inventory(s.duel),before);
 assert.equal(adapter.AMAZONESS_SWORDS_WOMAN_ID,'94004268');
 assert.equal(adapter.REFLECT_BOUNDER_ID,'02851070');
});

after(()=>{
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m745-battle-lp-retaliation-results.json'),JSON.stringify({
  mission:'M745',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks:inventoryChecks,privateHandConservationChecks:handChecks,
  behaviorVerifiedCardIds:['94004268','02851070'],engineCertifiedCardsAdded:0,
  noInventoryGrants:true,physicalInventoryConserved:inventoryChecks>0,
  privateHandsPreserved:handChecks>0,ownerRules:{mainDeck:'20-30',extraDeck:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'},
  integration:'isolated-adapter-only'
 },null,2));
});
