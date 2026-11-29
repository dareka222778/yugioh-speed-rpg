'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/chaosEnvoyTagAdapter');

function uniqueMonsters(count,attribute){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!=='monster'||card.fusion||!card.attribute)return false;
  if(attribute&&card.attribute!==attribute)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const lightIds=uniqueMonsters(8,'LIGHT');
const darkIds=uniqueMonsters(8,'DARK');
const monsterIds=[...new Set([...lightIds.slice(0,2),...darkIds.slice(0,2),...uniqueMonsters(20)])].slice(0,11);
const spellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field!==true).slice(0,4);
const trapIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='trap').slice(0,4);
const fieldSpellIds=enabledCardIds.filter(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.field===true).slice(0,1);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
assert.ok(lightIds.length>=2&&darkIds.length>=2&&monsterIds.length===11);
assert.ok(spellIds.length===4&&trapIds.length===4&&fieldSpellIds.length===1&&fusionIds.length===5);
const mainDeck=[...monsterIds,...spellIds,...trapIds,...fieldSpellIds];
assert.equal(mainDeck.length,20);
const fixture={
 light:lightIds[0],dark:darkIds[0],wrongDark:darkIds[1],wrongLight:lightIds[1],
 chaos:monsterIds[4],bls:monsterIds[5],target:monsterIds[6],other:monsterIds[7]
};
const definitions={
 [fixture.chaos]:{kind:'monster',effect:'chaos-sorcerer'},
 [fixture.bls]:{kind:'monster',effect:'black-luster-soldier'}
};
function lookup(id){return definitions[id];}
function holder(duel,seat){
 const team=seat%2;return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function setup(first=2,isNegated=()=>false,canAffect=()=>true){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...mainDeck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m729-chaos-envoy'});
 return adapter.createChaosSession(duel,lookup,isNegated,canAffect);
}
function take(duel,seat,id,zones=['hand','deck']){
 const held=holder(duel,seat);
 for(const zone of zones){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function putInGrave(session,seat,id){
 const card=take(session.duel,seat,id,['hand','deck']);
 session.duel.core.players[seat%2].grave.push(card);synchronizeCardLifetimes(session.duel.core);return card;
}
function putInHand(session,seat,id){
 const card=take(session.duel,seat,id,['hand','deck']);holder(session.duel,seat).hand.push(card);return card;
}
function deploy(session,ownerSeat,team,id,position='atk',faceUp=true){
 const card=take(session.duel,ownerSeat,id,['hand','deck']);
 const turn=session.duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,lastSummonedTurn:turn,changed:turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function base(session,eventId,sequence=1,activeSeat=session.duel.cursor){
 return {eventId,sequence,turn:session.duel.core.turn,activeSeat};
}
function summon(session,source,light,dark,eventId='m729-summon',sequence=1,overrides={}){
 return adapter.executeChaosSummon(session,{
  ...base(session,eventId,sequence),sourceUid:source.uid,lightUid:light.uid,darkUid:dark.uid,...overrides
 });
}
function activate(session,source,target,eventId='m729-banish',sequence=1,overrides={}){
 return adapter.activateChaosBanish(session,{
  ...base(session,eventId,sequence),sourceUid:source.uid,targetUid:target.uid,...overrides
 });
}
function resolve(session,activationEventId='m729-banish',resolutionEventId='m729-resolve',sequence=2,overrides={}){
 return adapter.resolveChaosBanish(session,{
  eventId:resolutionEventId,activationEventId,sequence,turn:session.duel.core.turn,
  activeSeat:session.duel.cursor,...overrides
 });
}
function secondAttack(session,source,defenderUid,eventId='m729-second-attack',sequence=1,overrides={}){
 session.duel.core.phase='battle';session.duel.core.resume='battle';
 return adapter.executeBlackLusterSecondAttack(session,{
  ...base(session,eventId,sequence),sourceUid:source.uid,defenderUid,
  defenderTeam:1,destroyedByBattle:true,accepted:true,...overrides
 });
}
function inventory(duel){
 return tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>card.uid+'|'+card.id).sort();
}
function findMonster(duel,uid){
 return duel.core.players.flatMap(player=>player.monsters).find(card=>card.uid===uid);
}
function privateHands(duel){
 const result={};for(let seat=0;seat<4;seat++)result[seat]=holder(duel,seat).hand.map(card=>card.uid).sort();return result;
}

test('lookup padrão reconhece somente Chaos Sorcerer e Black Luster Soldier - Envoy',()=>{
 assert.deepEqual(adapter.defaultChaosLookup('09596126'),{kind:'monster',effect:'chaos-sorcerer'});
 assert.deepEqual(adapter.defaultChaosLookup('72989439'),{kind:'monster',effect:'black-luster-soldier'});
 assert.equal(adapter.defaultChaosLookup('99999999'),undefined);
});

test('regras do proprietário aceitam Deck 20, Extra 5, zonas 3+3 e Field Zone separada',()=>{
 const session=setup(),player=session.duel.core.players[0];
 for(let i=0;i<3;i++){
  const card=take(session.duel,2,spellIds[i],['hand','deck']);
  player.backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 const field=take(session.duel,2,fieldSpellIds[0],['hand','deck']);
 player.field={...field,setTurn:session.duel.core.turn,faceUp:true};
 adapter.assertChaosRules(session.duel);
 assert.equal(player.backrow.length,3);assert.ok(player.field);
});

test('mão com sete cartas na Main Phase não é descartada antes da End Phase',()=>{
 const session=setup(),held=holder(session.duel,2);
 for(let i=0;i<3;i++){const card=held.deck.pop();assert.ok(card);held.hand.push(card);}
 assert.equal(held.hand.length,7);adapter.assertChaosRules(session.duel);
});

test('regra rejeita Deck Principal abaixo de vinte',()=>{
 const session=setup();holder(session.duel,2).deck.pop();
 assert.throws(()=>adapter.assertChaosRules(session.duel),/deck/i);
});

test('regra rejeita quarta Monster Zone',()=>{
 const session=setup();
 for(let i=0;i<4;i++)deploy(session,2,0,monsterIds[i]);
 assert.throws(()=>adapter.assertChaosRules(session.duel),/monster|zona|zone/i);
});

test('regra rejeita quarta Spell/Trap Zone',()=>{
 const session=setup(),player=session.duel.core.players[0];
 for(let i=0;i<4;i++){
  const card=take(session.duel,2,spellIds[i],['hand','deck']);
  player.backrow.push({...card,setTurn:session.duel.core.turn,faceUp:false});
 }
 assert.throws(()=>adapter.assertChaosRules(session.duel),/spell|trap|backrow|zona|zone/i);
});

test('regra rejeita sexto card físico no Extra Deck',()=>{
 const session=setup(),held=holder(session.duel,2),card=held.extra[0];
 held.extra.push({...card,uid:'m2:overflow-extra'});
 assert.throws(()=>adapter.assertChaosRules(session.duel),/extra|adicional|deck|limite|zonas/i);
});

test('Chaos Sorcerer é Invocado da mão após banir LIGHT e DARK do Cemitério da equipe',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 const before=inventory(session.duel),hands=privateHands(session.duel);
 const result=summon(session,source,light,dark,'m729-chaos-summon');
 assert.equal(result.status,'summoned');assert.equal(findMonster(session.duel,source.uid).position,'atk');
 assert.ok(session.duel.core.players[0].banished.some(card=>card.uid===light.uid));
 assert.ok(session.duel.core.players[0].banished.some(card=>card.uid===dark.uid));
 assert.deepEqual(inventory(session.duel),before);
 const after=privateHands(session.duel);
 for(const seat of [0,1,3])assert.deepEqual(after[seat],hands[seat]);
});

test('Black Luster Soldier usa o mesmo procedimento físico de Invocação',()=>{
 const session=setup(),source=putInHand(session,2,fixture.bls);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 const result=summon(session,source,light,dark,'m729-bls-summon',1,{position:'def'});
 assert.equal(result.status,'summoned');
 assert.equal(findMonster(session.duel,source.uid).owner,0);
 assert.equal(findMonster(session.duel,source.uid).position,'def');
});

test('custos podem pertencer fisicamente ao parceiro, pois o Cemitério é compartilhado',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 assert.equal(light.uid.startsWith('m0:'),true);assert.equal(dark.uid.startsWith('m2:'),true);
 assert.equal(summon(session,source,light,dark,'m729-shared-gy').status,'summoned');
});

test('não usa dois LIGHT como custos',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),wrong=putInGrave(session,2,fixture.wrongLight);
 assert.equal(summon(session,source,light,wrong,'m729-wrong-attributes').status,'insufficient-costs');
 assert.ok(holder(session.duel,2).hand.some(card=>card.uid===source.uid));
});

test('não usa custos do Cemitério da equipe adversária',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),opponentDark=putInGrave(session,3,fixture.wrongDark);
 const result=summon(session,source,light,opponentDark,'m729-opponent-gy');
 assert.equal(result.status,'insufficient-costs');
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===light.uid));
 assert.ok(session.duel.core.players[1].grave.some(card=>card.uid===opponentDark.uid));
});

test('a Invocação negada mantém os dois custos banidos e envia a fonte ao Cemitério',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 const result=summon(session,source,light,dark,'m729-summon-negated',1,{summonNegated:true});
 assert.equal(result.status,'summon-negated');
 assert.ok(session.duel.core.players[0].banished.some(card=>card.uid===light.uid));
 assert.ok(session.duel.core.players[0].banished.some(card=>card.uid===dark.uid));
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===source.uid));
});

test('não paga custos se a equipe não tem três Monster Zones livres',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 for(let i=0;i<3;i++)deploy(session,0,0,monsterIds[i+8]);
 assert.equal(summon(session,source,light,dark,'m729-zone-full').status,'zone-full');
 assert.ok(session.duel.core.players[0].grave.some(card=>card.uid===light.uid));
 assert.ok(holder(session.duel,2).hand.some(card=>card.uid===source.uid));
});

test('a mão do parceiro não é usada como fonte do procedimento',()=>{
 const session=setup(),source=putInHand(session,0,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 assert.equal(summon(session,source,light,dark,'m729-partner-hand').status,'source-lost');
 assert.ok(holder(session.duel,0).hand.some(card=>card.uid===source.uid));
});

test('o procedimento rejeita a mesma instância como os dois custos',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light);
 assert.throws(()=>summon(session,source,light,light,'m729-same-cost'),/distintas/i);
});

test('o procedimento é idempotente para o mesmo evento',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 const first=summon(session,source,light,dark,'m729-idempotent');
 const second=summon(session,source,light,dark,'m729-idempotent');
 assert.equal(first.status,'summoned');assert.equal(second.replayed,true);
 assert.equal(session.duel.core.players[0].monsters.filter(card=>card.uid===source.uid).length,1);
});

test('reutilizar ID de evento com payload diferente é rejeitado',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 summon(session,source,light,dark,'m729-event-collision');
 assert.throws(()=>summon(session,source,light,dark,'m729-event-collision',2,{position:'def'}),/reutilizado/i);
});

test('Chaos Sorcerer ativa banimento de alvo face-up e fica impedido de atacar',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 const result=activate(session,source,target,'m729-chaos-activate');
 assert.equal(result.status,'activated');
 assert.equal(source.effectUsedTurn,session.duel.core.turn);
 assert.equal(source.attacked,session.duel.core.turn);
 const resolved=resolve(session,'m729-chaos-activate','m729-chaos-resolve');
 assert.equal(resolved.status,'banished');
 assert.ok(session.duel.core.players[1].banished.some(card=>card.uid===target.uid));
});

test('Black Luster Soldier pode escolher o banimento em vez do segundo ataque',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls),target=deploy(session,1,1,fixture.target);
 const activated=activate(session,source,target,'m729-bls-banish');
 assert.equal(activated.status,'activated');
 assert.equal(resolve(session,'m729-bls-banish','m729-bls-banish-resolve').status,'banished');
 assert.equal(source.effectUsedTurn,session.duel.core.turn);
});

test('não ativa o banimento contra alvo face-down',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target,'def',false);
 assert.equal(activate(session,source,target,'m729-face-down').status,'target-lost');
});


test('Black Luster Soldier pode banir alvo face-down, ao contrário de Chaos Sorcerer',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls),target=deploy(session,1,1,fixture.target,'def',false);
 assert.equal(activate(session,source,target,'m729-bls-face-down').status,'activated');
 assert.equal(resolve(session,'m729-bls-face-down','m729-bls-face-down-resolve').status,'banished');
 assert.ok(session.duel.core.players[1].banished.some(card=>card.uid===target.uid));
});

test('alvo que muda de zona antes da resolução não é substituído por outro',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 assert.equal(activate(session,source,target,'m729-stale-target').status,'activated');
 const team=session.duel.core.players[1];
 team.monsters=team.monsters.filter(card=>card.uid!==target.uid);team.grave.push({uid:target.uid,id:target.id});
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(resolve(session,'m729-stale-target','m729-stale-target-resolve').status,'target-lost');
 assert.equal(team.monsters.some(card=>card.uid===target.uid),false);
});

test('alvo que vira face-down antes da resolução não é banido',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 assert.equal(activate(session,source,target,'m729-flip-target').status,'activated');
 target.faceUp=false;target.position='def';target.changed=session.duel.core.turn;
 assert.equal(resolve(session,'m729-flip-target','m729-flip-target-resolve').status,'target-lost');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
});

test('efeito negado ainda consome o uso e impede ataque neste turno',()=>{
 const session=setup(2,()=>true),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 assert.equal(activate(session,source,target,'m729-negated-effect').status,'activated');
 assert.equal(resolve(session,'m729-negated-effect','m729-negated-effect-resolve').status,'effect-negated');
 assert.equal(source.effectUsedTurn,session.duel.core.turn);
 assert.equal(source.attacked,session.duel.core.turn);
});

test('ativação negada não consome o uso nem bloqueia o ataque',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 assert.equal(activate(session,source,target,'m729-negated-activation',1,{activationNegated:true}).status,'activation-negated');
 assert.equal(source.effectUsedTurn,undefined);
 assert.equal(source.attacked,0);
});

test('um efeito de banimento por cópia e por turno',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 assert.equal(activate(session,source,target,'m729-once').status,'activated');
 assert.equal(activate(session,source,target,'m729-once-again',3).status,'already-used');
});

test('BLS pode escolher o segundo ataque após destruir monstro adversário em batalha',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls);
 source.attacked=session.duel.core.turn;source.attackCount=1;
 const result=secondAttack(session,source,'m1:destroyed-target','m729-battle-second');
 assert.equal(result.status,'second-attack-granted');
 assert.equal(result.attackCountBefore,1);assert.equal(result.attackCountAfter,undefined);assert.equal(source.attacked,0);assert.equal(source.attackCount,undefined);
});

test('o segundo ataque é opcional e recusa não consome o uso',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls);
 source.attacked=session.duel.core.turn;source.attackCount=1;
 const result=secondAttack(session,source,'m1:destroyed-target','m729-battle-decline',1,{accepted:false});
 assert.equal(result.status,'second-attack-declined');
 assert.equal(source.effectUsedTurn,undefined);assert.equal(source.attackCount,1);
});

test('BLS não recebe segundo ataque se o alvo ainda permanece no campo',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls),target=deploy(session,1,1,fixture.target);
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(secondAttack(session,source,target.uid,'m729-battle-target-present').status,'not-battle-destruction');
});

test('BLS não pode usar banimento e segundo ataque no mesmo turno',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls),target=deploy(session,1,1,fixture.target);
 assert.equal(activate(session,source,target,'m729-bls-first').status,'activated');
 assert.equal(resolve(session,'m729-bls-first','m729-bls-first-resolve').status,'banished');
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(secondAttack(session,source,'m1:destroyed-target','m729-bls-second',3).status,'already-used');
});

test('BLS não recebe segundo ataque quando o próprio efeito está negado',()=>{
 const session=setup(2,()=>true),source=deploy(session,2,0,fixture.bls);
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(secondAttack(session,source,'m1:destroyed-target','m729-battle-negated').status,'effect-negated');
 assert.equal(source.attackCount,1);
});

test('ativação do segundo ataque negada não consome a opção',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls);
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(secondAttack(session,source,'m1:destroyed-target','m729-battle-activation-negated',1,{activationNegated:true}).status,'activation-negated');
 assert.equal(source.effectUsedTurn,undefined);
});

test('segundo ataque só pode ser usado uma vez por turno',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls);
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(secondAttack(session,source,'m1:destroyed-target','m729-battle-once').status,'second-attack-granted');
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(secondAttack(session,source,'m1:destroyed-target-2','m729-battle-once-again',2).status,'already-used');
});

test('segunda declaração consome a única permissão extra',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.bls);
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(secondAttack(session,source,'m1:destroyed-target','m729-one-extra').status,'second-attack-granted');
 source.attacked=session.duel.core.turn;source.attackCount=1;
 assert.equal(source.effectUsedTurn,session.duel.core.turn);
 assert.equal(source.attackCount,1);
});

test('banir alvo conserva owner físico e inventário',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 const before=inventory(session.duel);
 activate(session,source,target,'m729-owner-banish');
 assert.equal(resolve(session,'m729-owner-banish','m729-owner-banish-resolve').status,'banished');
 assert.ok(session.duel.core.players[1].banished.some(card=>card.uid===target.uid));
 assert.deepEqual(inventory(session.duel),before);
});

test('monstro roubado é banido para o Cemitério de banidos do proprietário original',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,0,1,fixture.target);
 assert.equal(target.owner,0);
 activate(session,source,target,'m729-stolen-target');
 assert.equal(resolve(session,'m729-stolen-target','m729-stolen-target-resolve').status,'banished');
 assert.ok(session.duel.core.players[0].banished.some(card=>card.uid===target.uid));
 assert.equal(session.duel.core.players[1].banished.some(card=>card.uid===target.uid),false);
});

test('o efeito aceita um monstro face-up da própria equipe como alvo',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,0,0,fixture.target);
 assert.equal(activate(session,source,target,'m729-own-target').status,'activated');
 assert.equal(resolve(session,'m729-own-target','m729-own-target-resolve').status,'banished');
 assert.ok(session.duel.core.players[0].banished.some(card=>card.uid===target.uid));
});

test('resolução repetida é idempotente',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 activate(session,source,target,'m729-resolution-replay');
 const first=resolve(session,'m729-resolution-replay','m729-resolution-replay-id',2);
 const second=resolve(session,'m729-resolution-replay','m729-resolution-replay-id',2);
 assert.equal(first.status,'banished');assert.equal(second.replayed,true);
});

test('alvo imune não é banido',()=>{
 const session=setup(2,()=>false,()=>false),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 assert.equal(activate(session,source,target,'m729-target-protection').status,'activated');
 assert.equal(resolve(session,'m729-target-protection','m729-target-protection-resolve').status,'target-protected');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
});

test('sequência não pode retroceder',()=>{
 const session=setup(),source=putInHand(session,2,fixture.chaos);
 const light=putInGrave(session,0,fixture.light),dark=putInGrave(session,2,fixture.dark);
 summon(session,source,light,dark,'m729-sequence',1);
 assert.throws(()=>summon(session,source,light,dark,'m729-sequence-old',1),/ativo|sequência|seq/i);
});

test('o adapter não concede cartas e mantém UID após banimento',()=>{
 const session=setup(),source=deploy(session,2,0,fixture.chaos),target=deploy(session,1,1,fixture.target);
 const before=inventory(session.duel);
 activate(session,source,target,'m729-no-grant');
 resolve(session,'m729-no-grant','m729-no-grant-resolve');
 assert.deepEqual(inventory(session.duel),before);
 assert.ok(session.duel.core.players[1].banished.some(card=>card.uid===target.uid));
});

test('o adapter rejeita formato 2v2 inválido',()=>{
 const session=setup();session.duel.mode='tag-normal-lab';
 assert.throws(()=>adapter.assertChaosRules(session.duel),/clássico|2v2/i);
});
