'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createTagDuel,stepTagDuel,tagInventory,publicTagDuel}=require('../dist/tagDuel');
const {enabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {bindTarget,synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {rulesFor}=require('../dist/rulesProfile');
const adapter=require('../dist/battleModifierTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||(kind==='spell'&&card.field))return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const allMonsters=unique('monster',100);
const sourceIds=allMonsters.slice(0,3);
const targetDragon=allMonsters.find(id=>!sourceIds.includes(id)&&engineCard(id)?.race==='Dragon');
const targetWarrior=allMonsters.find(id=>!sourceIds.includes(id)&&engineCard(id)?.race==='Warrior');
assert.ok(sourceIds.length===3&&targetDragon&&targetWarrior,'fixtures de monstro suficientes');
const deckMonsters=[...new Set([...sourceIds,targetDragon,targetWarrior,...allMonsters])].slice(0,12);
const spellIds=unique('spell',8).slice(0,4),trapIds=unique('trap',4).slice(0,3);
const fieldSpell=enabledCardIds.find(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field);
const extraIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.ok(fieldSpell&&spellIds.length===4&&trapIds.length===3&&extraIds.length===5);
const mainDeck=[...deckMonsters,...spellIds,...trapIds,fieldSpell];
assert.equal(mainDeck.length,20);
const fixture={hunter:sourceIds[0],amazoness:sourceIds[1],rocket:sourceIds[2],dragon:targetDragon,warrior:targetWarrior};
const definitions={
 [fixture.hunter]:{id:adapter.HUNTER_WITH_7_WEAPONS_ID,name:'The Hunter with 7 Weapons',kind:'monster',effect:'hunter-seven-weapons'},
 [fixture.amazoness]:{id:adapter.AMAZONESS_SWORDS_WOMAN_ID,name:'Amazoness Swords Woman',kind:'monster',effect:'amazoness-swords-woman'},
 [fixture.rocket]:{id:adapter.ROCKET_WARRIOR_ID,name:'Rocket Warrior',kind:'monster',effect:'rocket-warrior'}
};
function lookup(id){return definitions[id];}
function playersWithDecks(){
 return [0,1,2,3].map(i=>({id:'m'+i,name:'Member '+i,cards:[...mainDeck],extra:[...extraIds]}));
}
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function setup(options={}){
 const duel=createTagDuel(playersWithDecks(),{classic:true,first:options.first??0,seed:'m715-battle-modifier'});
 return adapter.createBattleModifierSession(duel,lookup,options.isNegated??(()=>false));
}
function takeCard(session,seat,id){
 const held=holder(session.duel,seat);
 let pool=held.deck,index=pool.findIndex(card=>card.id===id);
 if(index<0){pool=held.hand;index=pool.findIndex(card=>card.id===id);}
 assert.ok(index>=0,'Carta física indisponível: '+seat+'/'+id);
 const [card]=pool.splice(index,1);
 return card;
}
function addMonster(session,seat,team,id,options={}){
 const card=takeCard(session,seat,id),turn=session.duel.core.turn;
 const monster={...card,position:options.position??'atk',faceUp:options.faceUp??true,
  entered:options.entered??turn,lastSummonedTurn:options.lastSummonedTurn??turn,
  changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:team};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);
 return monster;
}
function binding(session,monster){
 const result=bindTarget(session.duel.core,monster.uid);
 assert.ok(result,'binding físico ausente');
 return result;
}
function moveToGrave(session,team,monster){
 const player=session.duel.core.players[team],index=player.monsters.findIndex(card=>card.uid===monster.uid);
 assert.ok(index>=0);
 const [card]=player.monsters.splice(index,1);player.grave.push(card);
 synchronizeCardLifetimes(session.duel.core);return card;
}
function restoreFromGrave(session,team,card){
 const player=session.duel.core.players[team],index=player.grave.findIndex(item=>item.uid===card.uid);
 assert.ok(index>=0);
 const [restored]=player.grave.splice(index,1);
 player.monsters.push({...restored,position:'atk',faceUp:true});
 synchronizeCardLifetimes(session.duel.core);
 return player.monsters.find(item=>item.uid===card.uid);
}
function setBattle(session,team=0){
 session.duel.core.current=team;session.duel.core.phase='battle';session.duel.core.resume='battle';
}
function hunterDeclaration(session,source,options={}){
 const sourceBinding=options.sourceBinding??binding(session,source);
 return {eventId:options.eventId??'hunter-declare',sequence:options.sequence??1,
  turn:session.duel.core.turn,summonType:options.summonType??'normal',
  sourceUid:source.uid,sourceBinding,declaredRace:options.declaredRace??'Dragon'};
}
function hunterBattle(session,source,target,options={}){
 return {eventId:options.eventId??'hunter-calc',sequence:options.sequence??2,
  turn:session.duel.core.turn,phase:'damage-calculation',sourceUid:source.uid,
  sourceBinding:options.sourceBinding??binding(session,source),targetUid:target.uid,
  targetBinding:options.targetBinding??binding(session,target)};
}
function rocketProtection(session,source,target,options={}){
 return {sourceUid:source.uid,sourceBinding:options.sourceBinding??binding(session,source),
  battleCardUids:options.battleCardUids??[source.uid,target.uid],
  damageToTeam:options.damageToTeam??0,damage:options.damage??700};
}
function rocketAfterDamage(session,source,target,options={}){
 return {eventId:options.eventId??'rocket-after-damage',sequence:options.sequence??1,
  turn:session.duel.core.turn,phase:'after-damage-calculation',sourceUid:source.uid,
  sourceBinding:options.sourceBinding??binding(session,source),
  attackerUid:options.attackerUid??source.uid,targetUid:target.uid,
  targetBinding:options.targetBinding??binding(session,target)};
}
function amazonessDamage(session,source,target,options={}){
 return {eventId:options.eventId??'amazoness-damage',sequence:options.sequence??1,
  turn:session.duel.core.turn,phase:'battle-damage',
  battleCards:options.battleCards??[
   {uid:source.uid,binding:binding(session,source)},
   {uid:target.uid,binding:binding(session,target)}
  ],
  damageToTeam:options.damageToTeam??0,damage:options.damage??800};
}
function inventory(session){
 return tagInventory(session.duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}

test('IDs, CIDs e candidatos oficiais permanecem fora do catálogo jogável',()=>{
 const cards=[
  [adapter.HUNTER_WITH_7_WEAPONS_ID,5324],
  [adapter.AMAZONESS_SWORDS_WOMAN_ID,5284],
  [adapter.ROCKET_WARRIOR_ID,5067]
 ];
 for(const [id,cid] of cards){
  assert.equal(typeof id,'string');assert.ok(cid>0);
  assert.equal(enabledCardIds.includes(id),false);
  assert.equal(engineCard(id),undefined);
  assert.equal(getDuelCard(id),undefined);
 }
});

test('o lookup padrão contém exatamente as três definições históricas',()=>{
 assert.equal(adapter.defaultBattleModifierLookup(adapter.HUNTER_WITH_7_WEAPONS_ID).effect,'hunter-seven-weapons');
 assert.equal(adapter.defaultBattleModifierLookup(adapter.AMAZONESS_SWORDS_WOMAN_ID).effect,'amazoness-swords-woman');
 assert.equal(adapter.defaultBattleModifierLookup(adapter.ROCKET_WARRIOR_ID).effect,'rocket-warrior');
 assert.equal(adapter.defaultBattleModifierLookup('00000000'),undefined);
});

test('a sessão respeita Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5',()=>{
 const session=setup(),rules=rulesFor(session.duel.core);
 assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');
 assert.equal(rules.monsterZones,3);assert.equal(rules.spellTrapZones,3);assert.equal(rules.extraDeckMax,5);
 assert.equal(session.duel.core.players[0].monsters.length,0);
 assert.equal(session.duel.core.players[0].backrow.length,0);
 assert.ok(Array.isArray(session.duel.core.players[0].extra));
});

test('a Field Zone continua separada das três zonas de Magia/Armadilha',()=>{
 const session=setup(),player=session.duel.core.players[0];
 assert.equal(player.field??null,null);
 assert.notEqual(player.backrow,player.field);
 assert.equal(player.backrow.length,0);
 assert.equal(player.monsters.length,0);
});

test('The Hunter declara uma Raça após Invocação-Normal válida',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 const result=adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source));
 assert.equal(result.status,'declared');assert.equal(result.declaredRace,'Dragon');
});

test('The Hunter não declara Raça após Invocação-Especial ou Flip Summon',()=>{
 for(const summonType of ['special','flip']){
  const session=setup(),source=addMonster(session,0,0,fixture.hunter);
  assert.equal(adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source,{summonType})).status,'not-normal-summon');
 }
});

test('The Hunter rejeita Raça fora da lista histórica tipada',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 assert.throws(()=>adapter.prepareHunterDeclaration(session,{...hunterDeclaration(session,source),declaredRace:'Cyberse'}),/Raça declarada/);
});

test('The Hunter exige a própria instância face-up no campo',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter,{faceUp:false});
 assert.equal(adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source)).status,'source-not-face-up');
});

test('The Hunter não aceita outro monstro como fonte',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.warrior);
 assert.equal(adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source)).status,'wrong-source');
});

test('The Hunter não declara quando o efeito está negado',()=>{
 const session=setup({isNegated:()=>true}),source=addMonster(session,0,0,fixture.hunter);
 assert.equal(adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source)).status,'effect-negated');
});

test('The Hunter exige Invocação-Normal neste turno',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 session.duel=stepTagDuel(session.duel,'m0',{kind:'end'});
 assert.notEqual(session.duel.core.turn,source.lastSummonedTurn);
 assert.equal(adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source)).status,'not-summoned-this-turn');
});

test('The Hunter não repete a escolha para a mesma instância e epoch',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 assert.equal(adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source)).status,'declared');
 assert.equal(adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source,{eventId:'hunter-second',sequence:2,declaredRace:'Warrior'})).status,'duplicate');
 assert.equal(session.declarations[source.uid].declaredRace,'Dragon');
});

test('The Hunter replaya o mesmo evento sem duplicar a declaração',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter),event=hunterDeclaration(session,source);
 assert.equal(adapter.prepareHunterDeclaration(session,event).status,'declared');
 const replay=adapter.prepareHunterDeclaration(session,event);
 assert.equal(replay.status,'declared');assert.equal(replay.replayed,true);
});

test('The Hunter rejeita reutilização do eventId com payload diferente',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter),event=hunterDeclaration(session,source);
 adapter.prepareHunterDeclaration(session,event);
 assert.throws(()=>adapter.prepareHunterDeclaration(session,{...event,declaredRace:'Warrior'}),/reutilizado/);
});

test('The Hunter não conserva declaração após a instância sair do campo',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 const sourceBinding=binding(session,source);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source,{sourceBinding}));
 moveToGrave(session,0,source);
 const target=addMonster(session,1,1,fixture.dragon);
 const result=adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target,{sourceBinding,sequence:2}));
 assert.equal(result.status,'stale-source');assert.equal(result.atkBonus,0);
});

test('The Hunter recebe +1000 ATK na Damage Calculation contra a Raça declarada',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source));
 const target=addMonster(session,1,1,fixture.dragon);
 const result=adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target));
 assert.equal(engineCard(target.id).race,'Dragon');
 assert.equal(result.status,'applied');assert.equal(result.atkBonus,1000);
});

test('The Hunter não recebe bônus contra Raça diferente',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source,{declaredRace:'Dragon'}));
 const target=addMonster(session,1,1,fixture.warrior);
 const result=adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target));
 assert.equal(engineCard(target.id).race,'Warrior');
 assert.equal(result.status,'no-match');assert.equal(result.atkBonus,0);
});

test('The Hunter não identifica a Raça de alvo face-down',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source));
 const target=addMonster(session,1,1,fixture.dragon,{faceUp:false});
 assert.equal(adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target)).status,'target-face-down');
});

test('The Hunter exige declaração válida antes da Damage Calculation',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter),target=addMonster(session,1,1,fixture.dragon);
 assert.equal(adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target)).status,'no-declaration');
});

test('The Hunter não recebe bônus se estiver negado no cálculo de dano',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source));
 const target=addMonster(session,1,1,fixture.dragon);
 session.isNegated=()=>true;
 assert.equal(adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target)).status,'effect-negated');
});

test('The Hunter rejeita binding de alvo que saiu e voltou ao campo',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source));
 const target=addMonster(session,1,1,fixture.dragon),old=binding(session,target);
 const grave=moveToGrave(session,1,target);restoreFromGrave(session,1,grave);
 const result=adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target,{targetBinding:old}));
 assert.equal(result.status,'stale-target');
});

test('The Hunter não consome uma sequência de evento repetida com outro ID',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.hunter);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source));
 const target=addMonster(session,1,1,fixture.dragon);
 adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target,{sequence:2}));
 assert.throws(()=>adapter.calculateHunterAtkBonus(session,hunterBattle(session,source,target,{eventId:'hunter-other',sequence:2})),/Sequência/);
});

test('Rocket Warrior recebe proteção somente na própria Battle Phase',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 setBattle(session,0);
 const result=adapter.resolveRocketWarriorBattleProtection(session,rocketProtection(session,source,target));
 assert.equal(result.status,'protected');assert.equal(result.cannotBeDestroyedByBattle,true);
});

test('Rocket Warrior não recebe proteção durante a Battle Phase adversária',()=>{
 const session=setup({first:1}),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 setBattle(session,1);
 assert.equal(adapter.resolveRocketWarriorBattleProtection(session,rocketProtection(session,source,target)).status,'inactive');
});

test('Rocket Warrior não recebe proteção fora da Battle Phase',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 session.duel.core.current=0;session.duel.core.phase='main';session.duel.core.resume='main';
 assert.equal(adapter.resolveRocketWarriorBattleProtection(session,rocketProtection(session,source,target)).status,'inactive');
});

test('Rocket Warrior não aplica proteção quando não participa da batalha',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 setBattle(session,0);
 assert.equal(adapter.resolveRocketWarriorBattleProtection(session,rocketProtection(session,source,target,{battleCardUids:[target.uid,'other']})).status,'not-involved');
});

test('Rocket Warrior não aplica proteção face-down ou negado',()=>{
 const hidden=setup(),hiddenSource=addMonster(hidden,0,0,fixture.rocket,{faceUp:false}),hiddenTarget=addMonster(hidden,1,1,fixture.warrior);
 setBattle(hidden,0);
 assert.equal(adapter.resolveRocketWarriorBattleProtection(hidden,rocketProtection(hidden,hiddenSource,hiddenTarget)).status,'source-not-face-up');
 const negated=setup({isNegated:()=>true}),negatedSource=addMonster(negated,0,0,fixture.rocket),negatedTarget=addMonster(negated,1,1,fixture.warrior);
 setBattle(negated,0);
 assert.equal(adapter.resolveRocketWarriorBattleProtection(negated,rocketProtection(negated,negatedSource,negatedTarget)).status,'effect-negated');
});

test('Rocket Warrior zera somente o dano que sua equipe receberia',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 setBattle(session,0);
 const own=adapter.resolveRocketWarriorBattleProtection(session,rocketProtection(session,source,target,{damageToTeam:0,damage:700}));
 const opponent=adapter.resolveRocketWarriorBattleProtection(session,rocketProtection(session,source,target,{damageToTeam:1,damage:700}));
 assert.equal(own.damageAfter,0);assert.equal(own.damagePrevented,700);
 assert.equal(opponent.damageAfter,700);assert.equal(opponent.damagePrevented,0);
});

test('Rocket Warrior reduz em 500 ATK o monstro que ele atacou após o cálculo',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 const result=adapter.resolveRocketWarriorAfterDamage(session,rocketAfterDamage(session,source,target));
 assert.equal(result.status,'resolved');assert.equal(result.targetAtkDelta,-500);
 assert.equal(result.expiresTurn,session.duel.core.turn);
});

test('Rocket Warrior não reduz ATK quando foi o alvo do ataque',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 assert.equal(adapter.resolveRocketWarriorAfterDamage(session,rocketAfterDamage(session,source,target,{attackerUid:target.uid})).status,'not-attacking');
});

test('Rocket Warrior não reduz ATK de alvo que saiu e voltou',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 const old=binding(session,target),grave=moveToGrave(session,1,target);restoreFromGrave(session,1,grave);
 const result=adapter.resolveRocketWarriorAfterDamage(session,rocketAfterDamage(session,source,target,{targetBinding:old}));
 assert.equal(result.status,'stale-target');assert.equal(result.targetAtkDelta,0);
});

test('Rocket Warrior não reduz ATK de alvo face-down nem quando seu efeito é negado',()=>{
 const hidden=setup(),source=addMonster(hidden,0,0,fixture.rocket),target=addMonster(hidden,1,1,fixture.warrior,{faceUp:false});
 assert.equal(adapter.resolveRocketWarriorAfterDamage(hidden,rocketAfterDamage(hidden,source,target)).status,'target-face-down');
 const negated=setup({isNegated:()=>true}),negatedSource=addMonster(negated,0,0,fixture.rocket),negatedTarget=addMonster(negated,1,1,fixture.warrior);
 assert.equal(adapter.resolveRocketWarriorAfterDamage(negated,rocketAfterDamage(negated,negatedSource,negatedTarget)).status,'effect-negated');
});

test('Rocket Warrior replaya o pós-cálculo sem aplicar a penalidade duas vezes',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.warrior);
 const event=rocketAfterDamage(session,source,target);
 assert.equal(adapter.resolveRocketWarriorAfterDamage(session,event).targetAtkDelta,-500);
 const replay=adapter.resolveRocketWarriorAfterDamage(session,event);
 assert.equal(replay.targetAtkDelta,-500);assert.equal(replay.replayed,true);
});

test('Amazoness Swords Woman redireciona dano da própria equipe para a equipe adversária',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.amazoness),target=addMonster(session,1,1,fixture.warrior);
 const result=adapter.redirectAmazonessBattleDamage(session,amazonessDamage(session,source,target,{damageToTeam:0,damage:800}));
 assert.equal(result.status,'redirected');assert.equal(result.fromTeam,0);assert.equal(result.toTeam,1);assert.equal(result.amount,800);
});

test('Amazoness Swords Woman também redireciona corretamente para a equipe 0',()=>{
 const session=setup(),source=addMonster(session,1,1,fixture.amazoness),target=addMonster(session,0,0,fixture.warrior);
 const result=adapter.redirectAmazonessBattleDamage(session,amazonessDamage(session,source,target,{damageToTeam:1,damage:600}));
 assert.equal(result.status,'redirected');assert.equal(result.fromTeam,1);assert.equal(result.toTeam,0);
});

test('Amazoness Swords Woman só redireciona dano de uma batalha que a envolve',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.amazoness),target=addMonster(session,1,1,fixture.warrior);
 const other=addMonster(session,0,0,fixture.dragon);
 const result=adapter.redirectAmazonessBattleDamage(session,amazonessDamage(session,source,target,{
  battleCards:[{uid:target.uid,binding:binding(session,target)},{uid:other.uid,binding:binding(session,other)}]
 }));
 assert.equal(result.status,'not-involved');
});

test('Amazoness Swords Woman não redireciona dano que o adversário já receberia',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.amazoness),target=addMonster(session,1,1,fixture.warrior);
 assert.equal(adapter.redirectAmazonessBattleDamage(session,amazonessDamage(session,source,target,{damageToTeam:1})).status,'not-involved');
});

test('Amazoness Swords Woman não redireciona dano zero, face-down ou negado',()=>{
 const zero=setup(),zeroSource=addMonster(zero,0,0,fixture.amazoness),zeroTarget=addMonster(zero,1,1,fixture.warrior);
 assert.equal(adapter.redirectAmazonessBattleDamage(zero,amazonessDamage(zero,zeroSource,zeroTarget,{damage:0})).status,'no-damage');
 const hidden=setup(),hiddenSource=addMonster(hidden,0,0,fixture.amazoness,{faceUp:false}),hiddenTarget=addMonster(hidden,1,1,fixture.warrior);
 assert.equal(adapter.redirectAmazonessBattleDamage(hidden,amazonessDamage(hidden,hiddenSource,hiddenTarget)).status,'source-not-face-up');
 const negated=setup({isNegated:()=>true}),negatedSource=addMonster(negated,0,0,fixture.amazoness),negatedTarget=addMonster(negated,1,1,fixture.warrior);
 assert.equal(adapter.redirectAmazonessBattleDamage(negated,amazonessDamage(negated,negatedSource,negatedTarget)).status,'effect-negated');
});

test('Amazoness Swords Woman rejeita binding obsoleto da instância envolvida',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.amazoness),target=addMonster(session,1,1,fixture.warrior);
 const old=binding(session,source),grave=moveToGrave(session,0,source);restoreFromGrave(session,0,grave);
 const result=adapter.redirectAmazonessBattleDamage(session,amazonessDamage(session,source,target,{
  battleCards:[{uid:source.uid,binding:old},{uid:target.uid,binding:binding(session,target)}]
 }));
 assert.equal(result.status,'stale-source');
});

test('Amazoness Swords Woman replaya o mesmo dano sem duplicar o redirecionamento',()=>{
 const session=setup(),source=addMonster(session,0,0,fixture.amazoness),target=addMonster(session,1,1,fixture.warrior);
 const event=amazonessDamage(session,source,target);
 assert.equal(adapter.redirectAmazonessBattleDamage(session,event).status,'redirected');
 const replay=adapter.redirectAmazonessBattleDamage(session,event);
 assert.equal(replay.status,'redirected');assert.equal(replay.replayed,true);
});

test('todos os adaptadores preservam inventário, estado público e mãos dos quatro assentos',()=>{
 const session=setup();
 const hunter=addMonster(session,0,0,fixture.hunter),amazoness=addMonster(session,0,0,fixture.amazoness);
 const rocket=addMonster(session,0,0,fixture.rocket),target=addMonster(session,1,1,fixture.dragon);
 setBattle(session,0);
 const beforeInventory=inventory(session),beforePublic=JSON.stringify(publicTagDuel(session.duel));
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,hunter));
 adapter.calculateHunterAtkBonus(session,hunterBattle(session,hunter,target,{sequence:2}));
 adapter.resolveRocketWarriorBattleProtection(session,rocketProtection(session,rocket,target));
 adapter.resolveRocketWarriorAfterDamage(session,rocketAfterDamage(session,rocket,target,{sequence:3}));
 adapter.redirectAmazonessBattleDamage(session,amazonessDamage(session,amazoness,target,{sequence:4}));
 assert.deepEqual(inventory(session),beforeInventory);
 assert.equal(JSON.stringify(publicTagDuel(session.duel)),beforePublic);
});

test('nenhum efeito altera LP, mão, Deck, zonas ou Field Zone por conta própria',()=>{
 const session=setup();
 const source=addMonster(session,0,0,fixture.amazoness),target=addMonster(session,1,1,fixture.warrior);
 const lp=session.duel.core.players.map(player=>player.lp);
 const hands=session.duel.core.players.map(player=>player.hand.map(card=>card.uid));
 const decks=session.duel.core.players.map(player=>player.deck.map(card=>card.uid));
 const fields=session.duel.core.players.map(player=>player.field?.uid??null);
 adapter.redirectAmazonessBattleDamage(session,amazonessDamage(session,source,target));
 assert.deepEqual(session.duel.core.players.map(player=>player.lp),lp);
 assert.deepEqual(session.duel.core.players.map(player=>player.hand.map(card=>card.uid)),hands);
 assert.deepEqual(session.duel.core.players.map(player=>player.deck.map(card=>card.uid)),decks);
 assert.deepEqual(session.duel.core.players.map(player=>player.field?.uid??null),fields);
});

test('a adaptação não usa aleatoriedade nem concede cartas automaticamente',()=>{
 const session=setup(),before=inventory(session);
 const source=addMonster(session,0,0,fixture.hunter);
 adapter.prepareHunterDeclaration(session,hunterDeclaration(session,source));
 assert.deepEqual(inventory(session).sort(),before.sort());
 assert.equal(session.duel.core.players[0].monsters.length,1);
});
