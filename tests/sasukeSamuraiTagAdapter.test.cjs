'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createTagDuel,assertTagDuel,tagInventory}=require('../dist/tagDuel');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {
  SASUKE_SAMURAI_ID,SASUKE_SAMURAI_2_ID,assertSasukeSamuraiRules,
  sasukeSamuraiDamageStepDecision,resolveSasukeSamuraiDamageStep,
  sasukeSamurai2ActivationDecision,sasukeSamurai2SpellTrapLockDecision
}=require('../dist/sasukeSamuraiTagAdapter');

function unique(kind,count){
  const seen=new Set();
  return enabledCardIds.filter(id=>{
    const card=engineCard(id);
    if(!card||card.kind!==kind||card.fusion)return false;
    const name=card.englishName||card.name;
    if(seen.has(name))return false;
    seen.add(name);return true;
  }).slice(0,count);
}
const FIELD_SPELL='22702055';
const monsterIds=unique('monster',15);
const spellIds=[FIELD_SPELL,...unique('spell',5).filter(id=>id!==FIELD_SPELL).slice(0,2)];
const trapIds=unique('trap',2);
const fusionIds=enabledCardIds.filter(id=>engineCard(id)?.fusion).slice(0,5);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
assert.equal(new Set(deck).size,20);
assert.equal(monsterIds.length,15);
assert.equal(spellIds.length,3);
assert.equal(trapIds.length,2);
assert.equal(fusionIds.length,5);
assert.ok(getDuelCard(FIELD_SPELL));

function setup(first=0){
  const players=[0,1,2,3].map(i=>({id:'m761-seat-'+i,name:'M761 Seat '+i,cards:[...deck],extra:[...fusionIds]}));
  const duel=createTagDuel(players,{seed:'m761-sasuke-'+first,first,classic:true});
  makeMain(duel);assertSasukeSamuraiRules(duel);return duel;
}
function holder(duel,seat){
  const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[seat];
}
function take(duel,seat,id){
  const source=holder(duel,seat);
  for(const zone of ['hand','deck','extra']){
    const list=source[zone]||[],index=list.findIndex(card=>card.id===id);
    if(index>=0)return list.splice(index,1)[0];
  }
  throw new Error('Fixture card not found: '+id+' for seat '+seat);
}
function placeMonster(duel,team,id,{faceUp=true,position='atk'}={}){
  const seat=duel.active[team],card=take(duel,seat,id);
  const monster={...card,position,faceUp,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
  duel.core.players[team].monsters.push(monster);return monster;
}
function placeSasuke(duel,team=duel.core.current){return placeMonster(duel,team,monsterIds[0],{faceUp:true,position:'atk'});}
function placeSasuke2(duel,team=duel.core.current){return placeMonster(duel,team,monsterIds[1],{faceUp:true,position:'atk'});}
function placeTarget(duel,team=1-duel.core.current,{faceUp=false,position='def'}={}){return placeMonster(duel,team,monsterIds[2],{faceUp,position});}
function attackEvent(duel,attacker,target,window='damage-step-start'){
  const attackerBinding=bindTarget(duel.core,attacker.uid),targetBinding=bindTarget(duel.core,target.uid);
  assert.ok(attackerBinding);assert.ok(targetBinding);
  return {window,turn:duel.core.turn,attackingTeam:duel.core.current,attackerUid:attacker.uid,targetUid:target.uid,attackerBinding,targetBinding};
}
function makeMain(duel){
  duel.core.phase='main';duel.core.resume='main';duel.core.priority=duel.core.current;
  duel.core.pending={kind:'none'};duel.core.chain=[];duel.core.passes=0;
  duel.core.damageStep=false;duel.core.turnEnding=false;duel.core.pendingNegated=false;
}
function advanceTurn(duel){
  const nextCursor=(duel.cursor+1)%4,team=nextCursor%2;
  if(duel.active[team]!==nextCursor){
    const outgoing=duel.active[team],player=duel.core.players[team];
    duel.reserves[outgoing]={deck:player.deck,hand:player.hand,extra:player.extra??[]};
    const incoming=duel.reserves[nextCursor];
    player.deck=incoming.deck;player.hand=incoming.hand;player.extra=incoming.extra;
    delete duel.reserves[nextCursor];duel.active[team]=nextCursor;
  }
  duel.cursor=nextCursor;duel.core.turn++;duel.core.current=team;duel.core.priority=team;
  duel.core.phase='main';duel.core.resume='main';duel.core.pending={kind:'none'};duel.core.chain=[];duel.core.passes=0;
  duel.core.damageStep=false;duel.core.turnEnding=false;duel.core.pendingNegated=false;
  duel.core.teamRotation.cursor=duel.cursor;duel.core.teamRotation.active=duel.active;duel.core.teamRotation.reserves=duel.reserves;
  assertTagDuel(duel);
}
function moveMonsterToGrave(duel,team,uid){
  const list=duel.core.players[team].monsters,index=list.findIndex(card=>card.uid===uid);assert.ok(index>=0);
  const [card]=list.splice(index,1);duel.core.players[team].grave.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function returnMonsterFromGrave(duel,team,uid){
  const list=duel.core.players[team].grave,index=list.findIndex(card=>card.uid===uid);assert.ok(index>=0);
  const [card]=list.splice(index,1);duel.core.players[team].monsters.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function inventory(duel){return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();}
function sasuke2Activation(duel,team=duel.core.current,used=[]){
  const source=placeSasuke2(duel,team),binding=bindTarget(duel.core,source.uid);assert.ok(binding);
  return {source,binding,decision:sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,used,{sasukeSamurai2CardId:monsterIds[1]})};
}
function lockEvent(duel,source,team=duel.core.current,overrides={}){
  const binding=bindTarget(duel.core,source.uid);assert.ok(binding);
  return {cardId:monsterIds[1],sourceUid:source.uid,sourceEpoch:binding.epoch,controllerTeam:team,activatedTurn:duel.core.turn,resolved:true,...overrides};
}

test('baseline TagDuel preserves 20-card Main Deck, Extra 5, zones 3+3 and separate Field Zone',()=>{
  const duel=setup();for(let seat=0;seat<4;seat++)assert.equal(holder(duel,seat).extra.length,5);assertSasukeSamuraiRules(duel);
});
test('both real passcodes remain outside metadata, registry, certificates and release allowlist',()=>{
  const cert=fs.readFileSync('src/cardCertifications.ts','utf8'),release=fs.readFileSync('src/releasedCardIds.ts','utf8');
  for(const id of [SASUKE_SAMURAI_ID,SASUKE_SAMURAI_2_ID]){
    assert.equal(getDuelCard(id),undefined);assert.equal(enabledCardIds.includes(id),false);
    assert.equal(cert.includes(id),false);assert.equal(release.includes(id),false);
  }
});
test('Sasuke Samurai destroys only the exact face-down Defense target at Damage Step start',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
  const result=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
  assert.equal(result.allowed,true);assert.equal(result.reason,'ready');assert.equal(result.destroyTarget,true);
  assert.equal(result.revealTarget,false);assert.equal(result.calculateDamage,false);assert.equal(result.targetUid,target.uid);
});
test('Sasuke Samurai does not reveal the target or calculate battle damage',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
  const result=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
  assert.equal(result.revealTarget,false);assert.equal(result.calculateDamage,false);assert.equal(Object.hasOwn(result,'targetCardId'),false);
});
test('Sasuke Samurai does not trigger outside the Damage Step start window',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
  const result=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target,'battle-start'),{sasukeSamuraiCardId:monsterIds[0]});
  assert.equal(result.allowed,false);assert.equal(result.reason,'wrong-window');
});
test('Sasuke Samurai requires the current global turn and attacking team',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1),event=attackEvent(duel,attacker,target);
  assert.equal(sasukeSamuraiDamageStepDecision(duel,{...event,turn:event.turn-1},{sasukeSamuraiCardId:monsterIds[0]}).reason,'wrong-turn');
  assert.equal(sasukeSamuraiDamageStepDecision(duel,{...event,attackingTeam:1},{sasukeSamuraiCardId:monsterIds[0]}).reason,'wrong-turn');
});
test('Sasuke Samurai source must be the configured card and face-up in Attack Position',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1),event=attackEvent(duel,attacker,target);
  assert.equal(sasukeSamuraiDamageStepDecision(duel,event,{sasukeSamuraiCardId:monsterIds[3]}).reason,'source-not-sasuke');
  attacker.position='def';assert.equal(sasukeSamuraiDamageStepDecision(duel,event,{sasukeSamuraiCardId:monsterIds[0]}).reason,'source-not-face-up-attack');
  attacker.position='atk';attacker.faceUp=false;
  assert.equal(sasukeSamuraiDamageStepDecision(duel,event,{sasukeSamuraiCardId:monsterIds[0]}).reason,'source-not-face-up-attack');
});
test('Sasuke Samurai ignores face-up Defense and face-down Attack targets',()=>{
  for(const state of [{faceUp:true,position:'def'},{faceUp:false,position:'atk'}]){
    const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1,state);
    const result=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
    assert.equal(result.allowed,false);assert.equal(result.reason,'target-not-face-down-defense');
  }
});
test('Sasuke Samurai respects explicit source negation and target monster-effect immunity',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1),event=attackEvent(duel,attacker,target);
  assert.equal(sasukeSamuraiDamageStepDecision(duel,event,{sasukeSamuraiCardId:monsterIds[0],negatedSourceUids:[attacker.uid]}).reason,'source-negated');
  assert.equal(sasukeSamuraiDamageStepDecision(duel,event,{sasukeSamuraiCardId:monsterIds[0],immuneTargetUids:[target.uid]}).reason,'target-immune');
});
test('Sasuke Samurai rejects stale UID/epoch bindings before creating a decision',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1),event=attackEvent(duel,attacker,target);
  moveMonsterToGrave(duel,1,target.uid);returnMonsterFromGrave(duel,1,target.uid);
  const result=sasukeSamuraiDamageStepDecision(duel,event,{sasukeSamuraiCardId:monsterIds[0]});
  assert.equal(result.allowed,false);assert.equal(result.reason,'stale-binding');
});
test('Sasuke Samurai resolution destroys the same bound target without retargeting',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
  const decision=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
  const result=resolveSasukeSamuraiDamageStep(duel,decision);
  assert.equal(result.destroyTarget,true);assert.equal(result.targetUid,target.uid);assert.equal(result.revealTarget,false);assert.equal(result.calculateDamage,false);
});
test('Sasuke Samurai resolution stops if the target leaves the field',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
  const decision=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
  moveMonsterToGrave(duel,1,target.uid);
  const result=resolveSasukeSamuraiDamageStep(duel,decision);assert.equal(result.destroyTarget,false);assert.equal(result.reason,'stale-target');
});
test('Sasuke Samurai resolution stops if the target leaves and re-enters with a new epoch',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
  const decision=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
  moveMonsterToGrave(duel,1,target.uid);returnMonsterFromGrave(duel,1,target.uid);
  const result=resolveSasukeSamuraiDamageStep(duel,decision);assert.equal(result.destroyTarget,false);assert.equal(result.reason,'stale-target');
});
test('Sasuke Samurai resolution does not destroy a target that flipped face-up or changed position',()=>{
  for(const change of [target=>{target.faceUp=true;},target=>{target.position='atk';}]){
    const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
    const decision=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
    change(target);const result=resolveSasukeSamuraiDamageStep(duel,decision);
    assert.equal(result.destroyTarget,false);assert.equal(result.reason,'target-changed');
  }
});
test('Sasuke Samurai effect still resolves after its source leaves, unless negated',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1);
  const decision=sasukeSamuraiDamageStepDecision(duel,attackEvent(duel,attacker,target),{sasukeSamuraiCardId:monsterIds[0]});
  moveMonsterToGrave(duel,0,attacker.uid);
  assert.equal(resolveSasukeSamuraiDamageStep(duel,decision).destroyTarget,true);
  assert.equal(resolveSasukeSamuraiDamageStep(duel,decision,{negatedSourceUids:[attacker.uid]}).reason,'source-negated');
});
test('Sasuke Samurai does not mutate state, expose private zones or grant inventory',()=>{
  const duel=setup(),attacker=placeSasuke(duel,0),target=placeTarget(duel,1),event=attackEvent(duel,attacker,target);
  const before=JSON.stringify(duel),items=inventory(duel),decision=sasukeSamuraiDamageStepDecision(duel,event,{sasukeSamuraiCardId:monsterIds[0]});
  resolveSasukeSamuraiDamageStep(duel,decision);
  assert.equal(JSON.stringify(duel),before);assert.deepEqual(inventory(duel),items);
  assert.equal(Object.hasOwn(decision,'hand'),false);assert.equal(Object.hasOwn(decision,'deck'),false);
});
test('Sasuke Samurai #2 offers its 800 LP Ignition effect only in the active Main Phase',()=>{
  const duel=setup(),team=duel.core.current,{decision}=sasuke2Activation(duel,team);
  assert.equal(decision.canActivate,true);assert.equal(decision.reason,'ready');assert.equal(decision.costLP,800);
  assert.equal(decision.turn,duel.core.turn);assert.equal(decision.consumeUsageOnActivation,true);assert.equal(decision.lockUntil,'end-phase');assert.ok(decision.usageKey);
});
test('Sasuke Samurai #2 cannot activate outside Main Phase',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),binding=bindTarget(duel.core,source.uid);
  duel.core.phase='battle';
  const result=sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,[],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.canActivate,false);assert.equal(result.reason,'wrong-phase');
});
test('Sasuke Samurai #2 requires the current team and priority',()=>{
  const duel=setup(),team=duel.core.current,{source,binding}=sasuke2Activation(duel,team);
  const result=sasukeSamurai2ActivationDecision(duel,1-team,source.uid,binding,[],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.canActivate,false);assert.equal(result.reason,'wrong-turn-or-priority');
});
test('Sasuke Samurai #2 requires a face-up copy on the shared team field',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team);source.faceUp=false;
  const binding=bindTarget(duel.core,source.uid);
  const result=sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,[],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.canActivate,false);assert.equal(result.reason,'source-not-face-up');
});
test('Sasuke Samurai #2 pays from shared team LP and does not mutate LP in the adapter',()=>{
  const duel=setup(),team=duel.core.current;duel.core.players[team].lp=800;
  const {decision}=sasuke2Activation(duel,team);
  assert.equal(decision.canActivate,true);assert.equal(decision.costLP,800);assert.equal(duel.core.players[team].lp,800);
});
test('Sasuke Samurai #2 cannot pay the 800 LP cost with only 799 shared LP',()=>{
  const duel=setup(),team=duel.core.current;duel.core.players[team].lp=799;
  const {decision}=sasuke2Activation(duel,team);
  assert.equal(decision.canActivate,false);assert.equal(decision.reason,'insufficient-lp');
});
test('Sasuke Samurai #2 consumes a per-copy UID/epoch/turn usage key',()=>{
  const duel=setup(),team=duel.core.current,{source,binding,decision}=sasuke2Activation(duel,team);
  const second=sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,[decision.usageKey],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(second.canActivate,false);assert.equal(second.reason,'already-used');
});
test('Sasuke Samurai #2 usage key resets on a later global turn',()=>{
  const duel=setup(),team=duel.core.current,{source,decision}=sasuke2Activation(duel,team);
  advanceTurn(duel);advanceTurn(duel);
  const binding=bindTarget(duel.core,source.uid);
  const next=sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,[decision.usageKey],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(next.canActivate,true);assert.notEqual(next.usageKey,decision.usageKey);
});
test('Sasuke Samurai #2 usage key resets after the same physical UID leaves and re-enters',()=>{
  const duel=setup(),team=duel.core.current,{source,binding,decision}=sasuke2Activation(duel,team);
  moveMonsterToGrave(duel,team,source.uid);returnMonsterFromGrave(duel,team,source.uid);
  const newBinding=bindTarget(duel.core,source.uid);
  const next=sasukeSamurai2ActivationDecision(duel,team,source.uid,newBinding,[decision.usageKey],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(next.canActivate,true);assert.notEqual(next.usageKey,decision.usageKey);
});
test('Sasuke Samurai #2 rejects a stale source binding after movement and return',()=>{
  const duel=setup(),team=duel.core.current,{source,binding}=sasuke2Activation(duel,team);
  moveMonsterToGrave(duel,team,source.uid);returnMonsterFromGrave(duel,team,source.uid);
  const result=sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,[],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.canActivate,false);assert.equal(result.reason,'stale-binding');
});
test('Sasuke Samurai #2 locks Spell Card activations for both teams after resolution',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),event=lockEvent(duel,source,team);
  const result=sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',[event],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.allowed,false);assert.equal(result.reason,'sasuke-samurai-2-lock');
  assert.deepEqual(result.blockedBy,[source.uid]);assert.equal(result.expiresAfterTurn,duel.core.turn);
});
test('Sasuke Samurai #2 locks Trap Card activations for both teams',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),event=lockEvent(duel,source,team);
  const result=sasukeSamurai2SpellTrapLockDecision(duel,'trap-card',[event],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.allowed,false);assert.equal(result.blockedActivationKind,'trap-card');
});
test('Sasuke Samurai #2 does not block monster effects or already-active Spell/Trap effects',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),event=lockEvent(duel,source,team);
  for(const kind of ['monster-effect','spell-effect','trap-effect']){
    const result=sasukeSamurai2SpellTrapLockDecision(duel,kind,[event],{sasukeSamurai2CardId:monsterIds[1]});
    assert.equal(result.allowed,true);assert.equal(result.reason,'not-card-activation');
  }
});
test('Sasuke Samurai #2 does not lock while the effect is unresolved or negated',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team);
  const events=[lockEvent(duel,source,team,{resolved:false}),lockEvent(duel,source,team,{activationNegated:true}),lockEvent(duel,source,team,{effectNegated:true})];
  assert.equal(sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',events,{sasukeSamurai2CardId:monsterIds[1]}).allowed,true);
});
test('Sasuke Samurai #2 lock survives source removal after successful resolution',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),event=lockEvent(duel,source,team);
  moveMonsterToGrave(duel,team,source.uid);
  assert.equal(sasukeSamurai2SpellTrapLockDecision(duel,'trap-card',[event],{sasukeSamurai2CardId:monsterIds[1]}).allowed,false);
});
test('Sasuke Samurai #2 lock remains active through the current End Phase and expires next turn',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),event=lockEvent(duel,source,team);
  duel.core.phase='end';duel.core.resume='end';
  assert.equal(sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',[event],{sasukeSamurai2CardId:monsterIds[1]}).allowed,false);
  advanceTurn(duel);
  assert.equal(sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',[event],{sasukeSamurai2CardId:monsterIds[1]}).allowed,true);
});
test('multiple Sasuke Samurai #2 copies create independent locks in the same turn',()=>{
  const duel=setup(),team=duel.core.current,first=placeSasuke2(duel,team);
  const partnerSeat=(duel.active[team]+2)%4,secondCard=take(duel,partnerSeat,monsterIds[1]);
  const second={...secondCard,position:'atk',faceUp:true,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
  duel.core.players[team].monsters.push(second);
  const events=[lockEvent(duel,first,team),lockEvent(duel,second,team)];
  const result=sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',events,{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.allowed,false);assert.equal(new Set(result.blockedBy).size,2);
});
test('Sasuke Samurai #2 lock expires when its activation belongs to a previous turn',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),event=lockEvent(duel,source,team);
  advanceTurn(duel);
  const result=sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',[event],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(result.allowed,true);assert.equal(result.reason,'no-active-lock');
});
test('Sasuke Samurai #2 rejects future or malformed resolution events',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),event=lockEvent(duel,source,team);
  assert.throws(()=>sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',[{...event,activatedTurn:duel.core.turn+1}],{sasukeSamurai2CardId:monsterIds[1]}),/Evento de resolução/);
  assert.throws(()=>sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',[{...event,controllerTeam:3}],{sasukeSamurai2CardId:monsterIds[1]}),/Equipe física inválida/);
});
test('Sasuke Samurai #2 decision is read-only and exposes no private hand/deck',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),binding=bindTarget(duel.core,source.uid);
  const before=JSON.stringify(duel),items=inventory(duel);
  const result=sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,[],{sasukeSamurai2CardId:monsterIds[1]});
  const lock=sasukeSamurai2SpellTrapLockDecision(duel,'spell-card',[lockEvent(duel,source,team)],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(JSON.stringify(duel),before);assert.deepEqual(inventory(duel),items);
  assert.equal(Object.hasOwn(result,'hand'),false);assert.equal(Object.hasOwn(result,'deck'),false);
  assert.equal(Object.hasOwn(lock,'hand'),false);assert.equal(Object.hasOwn(lock,'deck'),false);
});
test('hand overflow is preserved mid-turn and is not discarded by these adapters',()=>{
  const duel=setup(),team=duel.core.current,source=placeSasuke2(duel,team),binding=bindTarget(duel.core,source.uid),player=duel.core.players[team];
  while(player.hand.length<7)player.hand.push(player.deck.pop());
  const before=player.hand.length;
  sasukeSamurai2ActivationDecision(duel,team,source.uid,binding,[],{sasukeSamurai2CardId:monsterIds[1]});
  assert.equal(player.hand.length,before);assert.equal(player.hand.length,7);
});
test('all four opening-seat rotations use the active physical seat while LP remains team-shared',()=>{
  for(const first of [0,1,2,3]){
    const duel=setup(first),team=first%2,{source,decision}=sasuke2Activation(duel,team);
    assert.equal(decision.canActivate,true);assert.ok(source.uid.startsWith('m'+first+':'));assert.equal(duel.core.players[team].lp,4000);
  }
});
test('three Monster Zones and three Spell/Trap Zones are accepted with a separate Field Zone',()=>{
  const duel=setup(),team=duel.core.current,seat=duel.active[team],player=duel.core.players[team];
  for(let i=0;i<3;i++)placeMonster(duel,team,monsterIds[i]);
  for(const id of [spellIds[1],spellIds[2],trapIds[0]]){
    const card=take(duel,seat,id);player.backrow.push({...card,faceUp:true,setTurn:0});
  }
  const field=take(duel,seat,FIELD_SPELL);player.field={...field,faceUp:true,setTurn:0};
  assert.doesNotThrow(()=>assertSasukeSamuraiRules(duel));
});
test('a fourth Monster Zone or Spell/Trap Zone is rejected',()=>{
  const monsters=setup(),team=monsters.core.current;
  for(let i=0;i<4;i++)placeMonster(monsters,team,monsterIds[i]);
  assert.throws(()=>assertSasukeSamuraiRules(monsters),/limite de zonas/);
  const backrow=setup(),seat=backrow.active[backrow.core.current],player=backrow.core.players[backrow.core.current];
  for(const id of [spellIds[1],spellIds[2],trapIds[0],trapIds[1]]){
    const card=take(backrow,seat,id);player.backrow.push({...card,faceUp:true,setTurn:0});
  }
  assert.throws(()=>assertSasukeSamuraiRules(backrow),/limite de zonas/);
});
test('a nineteenth physical Main Deck card and a sixth Extra Deck card are rejected',()=>{
  const short=setup(),team=short.core.current;short.core.players[team].deck.pop();
  assert.throws(()=>assertSasukeSamuraiRules(short),/Deck Principal físico fora de 20–30/);
  const extra=setup(),card=extra.core.players[0].extra[0];
  extra.core.players[0].extra.push({...card,uid:'m0:synthetic-extra-overflow'});
  assert.throws(()=>assertSasukeSamuraiRules(extra),/limite de zonas|Deck Adicional físico excedeu cinco/);
});
test('a valid 30-card physical Main Deck remains within the owner profile',()=>{
  const thirty=[...monsterIds.slice(0,10),...monsterIds.slice(0,10),...monsterIds.slice(0,10)];
  const players=[0,1,2,3].map(i=>({id:'m761-thirty-'+i,name:'Thirty '+i,cards:[...thirty],extra:[...fusionIds]}));
  const duel=createTagDuel(players,{seed:'m761-thirty',classic:true});makeMain(duel);
  assert.doesNotThrow(()=>assertSasukeSamuraiRules(duel));
});
