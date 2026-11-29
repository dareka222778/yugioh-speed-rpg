'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTagDuel,tagInventory}=require('../dist/tagDuel');
const {enabledCardIds,engineCard}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {namedCard}=require('../dist/cardIdentity');
const adapter=require('../dist/legendaryFishermanTagAdapter');

function unique(kind,count){
 const seen=new Set();
 return enabledCardIds.filter(id=>{
  const card=engineCard(id);
  if(!card||card.kind!==kind||card.fusion||card.field)return false;
  if(kind==='monster'&&(!Number.isSafeInteger(card.level)||card.level<1))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;
  seen.add(name);return true;
 }).slice(0,count);
}
const monsterIds=unique('monster',12);
const spellIds=unique('spell',6);
const trapIds=unique('trap',6);
const fusionIds=enabledCardIds.filter(id=>!!engineCard(id)?.fusion).slice(0,5);
const umiId=adapter.UMI_ID;
assert.equal(engineCard(umiId)?.kind,'spell');
assert.equal(engineCard(umiId)?.field,true);
assert.equal(fusionIds.length,5);
const deck=[...monsterIds.slice(0,8),...spellIds.slice(0,5),umiId,...trapIds.slice(0,6)];
assert.equal(deck.length,20);
const fixture={fisherman:monsterIds[0],ally:monsterIds[1],enemy:monsterIds[2]};
const definitions={[fixture.fisherman]:{kind:'monster',effect:'legendary-fisherman'}};
const lookup=id=>definitions[id];
function holder(duel,seat){
 const team=seat%2;
 return duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
}
function take(duel,seat,id,zones=['hand','deck']){
 const held=holder(duel,seat);
 for(const zone of zones){
  const list=held[zone]||[],index=list.findIndex(card=>card.id===id);
  if(index>=0)return list.splice(index,1)[0];
 }
 throw new Error('Fixture card not found: '+seat+'/'+id);
}
function setup(first=2,isNegated=()=>false){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[...fusionIds]}));
 const duel=createTagDuel(players,{classic:true,first,seed:'m731-legendary-fisherman'});
 return adapter.createLegendaryFishermanSession(duel,lookup,isNegated);
}
function deploy(session,ownerSeat,team,id,faceUp=true,position='atk'){
 const card=take(session.duel,ownerSeat,id,['hand','deck']);
 const turn=session.duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);
 return monster;
}
function setUmi(session,team=0,faceUp=true){
 const seat=session.duel.active[team],card=take(session.duel,seat,umiId,['hand','deck']);
 session.duel.core.players[team].field={...card,faceUp,setTurn:session.duel.core.turn};
 synchronizeCardLifetimes(session.duel.core);
 return card;
}
function inventory(session){
 return tagInventory(session.duel).filter(card=>card.entityKind!=='token')
  .map(card=>card.uid+'|'+card.id).sort();
}
function privateState(duel){
 const result={};
 for(let seat=0;seat<4;seat++){
  const held=holder(duel,seat);
  result[seat]={deck:held.deck.map(c=>c.uid).sort(),hand:held.hand.map(c=>c.uid).sort(),extra:(held.extra||[]).map(c=>c.uid).sort()};
 }
 return result;
}

test('lookup padrão reconhece apenas The Legendary Fisherman e seu CID',()=>{
 assert.deepEqual(adapter.defaultLegendaryFishermanLookup(adapter.LEGENDARY_FISHERMAN_ID),{kind:'monster',effect:'legendary-fisherman'});
 assert.equal(adapter.defaultLegendaryFishermanLookup('99999999'),undefined);
 assert.equal(adapter.LEGENDARY_FISHERMAN_KONAMI_CID,5069);
});

test('Umi face-up protege Fisherman contra Spell e o remove dos alvos de ataque',()=>{
 const session=setup();
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 assert.equal(adapter.hasFaceUpUmi(session),true);
 assert.equal(adapter.isLegendaryFishermanProtected(session,fisherman.uid),true);
 assert.equal(adapter.isUnaffectedBySpellEffect(session,fisherman.uid),true);
 assert.equal(adapter.canBeAffectedBySpellEffect(session,fisherman.uid),false);
 assert.equal(adapter.canBeAffectedByTrapOrMonsterEffect(session,fisherman.uid),true);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),false);
});

test('Umi na Field Zone da equipe adversária também ativa a proteção',()=>{
 const session=setup();
 setUmi(session,1,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 assert.equal(adapter.isLegendaryFishermanProtected(session,fisherman.uid),true);
});

test('sem Umi face-up o Fisherman pode receber Spell e ser alvo de ataque',()=>{
 const session=setup();
 const fisherman=deploy(session,0,0,fixture.fisherman);
 assert.equal(adapter.hasFaceUpUmi(session),false);
 assert.equal(adapter.isLegendaryFishermanProtected(session,fisherman.uid),false);
 assert.equal(adapter.canBeAffectedBySpellEffect(session,fisherman.uid),true);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),true);
});

test('Umi face-down não ativa imunidade nem proteção de ataque',()=>{
 const session=setup();
 setUmi(session,0,false);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 assert.equal(adapter.hasFaceUpUmi(session),false);
 assert.equal(adapter.canBeAffectedBySpellEffect(session,fisherman.uid),true);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),true);
});

test('Fisherman face-down não aplica o efeito contínuo mesmo com Umi',()=>{
 const session=setup();
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman,false,'def');
 assert.equal(adapter.isLegendaryFishermanProtected(session,fisherman.uid),false);
 assert.equal(adapter.canBeAffectedBySpellEffect(session,fisherman.uid),true);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),true);
});

test('negação dos efeitos do Fisherman desativa as duas proteções',()=>{
 let negatedUid='';
 const session=setup(2,(duel,uid)=>uid===negatedUid);
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 negatedUid=fisherman.uid;
 assert.equal(adapter.isLegendaryFishermanProtected(session,fisherman.uid),false);
 assert.equal(adapter.canBeAffectedBySpellEffect(session,fisherman.uid),true);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),true);
});

test('somente Fisherman protegido deixa o ataque direto disponível',()=>{
 const session=setup();
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 assert.deepEqual(adapter.getAttackableMonsterUids(session,0),[]);
 assert.equal(adapter.canDirectAttackAgainstTeam(session,0),true);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),false);
});

test('outro monstro continua sendo alvo e impede ataque direto normal',()=>{
 const session=setup();
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 const ally=deploy(session,2,0,fixture.ally);
 assert.deepEqual(adapter.getAttackableMonsterUids(session,0),[ally.uid]);
 assert.equal(adapter.canDirectAttackAgainstTeam(session,0),false);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),false);
});

test('o efeito não remove monstros da equipe adversária da seleção de alvos',()=>{
 const session=setup();
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 const enemy=deploy(session,1,1,fixture.enemy);
 assert.equal(adapter.canBeAttackTarget(session,enemy.uid),true);
 assert.deepEqual(adapter.getAttackableMonsterUids(session,1),[enemy.uid]);
 assert.equal(adapter.canBeAttackTarget(session,fisherman.uid),false);
});

test('identidade de regras reconhece A Legendary Ocean como Umi quando o catálogo declara o alias',()=>{
 assert.equal(namedCard({englishName:'A Legendary Ocean',alwaysTreatedAs:'Umi'},'Umi'),true);
 assert.equal(namedCard({englishName:'Umi'},'Umi'),true);
 assert.equal(namedCard({englishName:'Umiiruka'},'Umi'),false);
});

test('Field Zone é separada da backrow e consultas não alteram inventário nem mãos privadas',()=>{
 const session=setup();
 const before=inventory(session),privateBefore=privateState(session.duel);
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 const afterSetup=inventory(session),privateAfter=privateState(session.duel);
 const backrowBefore=session.duel.core.players[0].backrow.length;
 for(let i=0;i<10;i++){
  adapter.isLegendaryFishermanProtected(session,fisherman.uid);
  adapter.canBeAffectedBySpellEffect(session,fisherman.uid);
  adapter.canBeAttackTarget(session,fisherman.uid);
  adapter.getAttackableMonsterUids(session,0);
  adapter.canDirectAttackAgainstTeam(session,0);
 }
 assert.equal(session.duel.core.players[0].field.id,umiId);
 assert.equal(session.duel.core.players[0].backrow.length,backrowBefore);
 assert.deepEqual(inventory(session),afterSetup);
 assert.deepEqual(privateState(session.duel),privateAfter);
 assert.equal(before.length,afterSetup.length);
 assert.equal(privateBefore[1].hand.length,privateAfter[1].hand.length);
 assert.doesNotThrow(()=>adapter.assertLegendaryFishermanRules(session));
});

test('mão temporária acima de seis é preservada antes da End Phase',()=>{
 const session=setup();
 const held=holder(session.duel,0);
 while(held.hand.length<7)held.hand.push(held.deck.pop());
 assert.equal(held.hand.length,7);
 assert.doesNotThrow(()=>adapter.assertLegendaryFishermanRules(session));
});

test('quarto monstro e quarta Spell/Trap Zone são rejeitados sem misturar Field Zone',()=>{
 const session=setup();
 for(let i=0;i<3;i++)deploy(session,i%2===0?0:2,0,monsterIds[i+3]);
 const fourth=deploy(session,0,0,monsterIds[6]);
 assert.throws(()=>adapter.assertLegendaryFishermanRules(session),/três Monster Zones|limite de zonas/);
 session.duel.core.players[0].monsters.pop();
 setUmi(session,0,true);
 session.duel.core.players[0].backrow.push(take(session.duel,0,spellIds[0],['hand','deck']));
 session.duel.core.players[0].backrow.push(take(session.duel,0,spellIds[1],['hand','deck']));
 session.duel.core.players[0].backrow.push(take(session.duel,0,spellIds[2],['hand','deck']));
 session.duel.core.players[0].backrow.push(take(session.duel,2,spellIds[3],['hand','deck']));
 assert.throws(()=>adapter.assertLegendaryFishermanRules(session),/três Spell\/Trap Zones|limite de zonas/);
 assert.ok(session.duel.core.players[0].field);
});

test('Deck Principal 20–30 e Extra 5 são invariantes; sem concessão de cartas',()=>{
 const session=setup();
 assert.equal(inventory(session).length,100);
 const held=holder(session.duel,0);
 while(held.hand.length<7)held.hand.push(held.deck.pop());
 assert.doesNotThrow(()=>adapter.assertLegendaryFishermanRules(session));
 assert.equal(inventory(session).length,100);
});


test('remover Umi do campo encerra imediatamente a proteção sem perder a carta',()=>{
 const session=setup();
 setUmi(session,0,true);
 const fisherman=deploy(session,0,0,fixture.fisherman);
 const field=session.duel.core.players[0].field;
 assert.equal(adapter.isLegendaryFishermanProtected(session,fisherman.uid),true);
 session.duel.core.players[0].field=undefined;
 session.duel.core.players[0].grave.push(field);
 synchronizeCardLifetimes(session.duel.core);
 assert.equal(adapter.isLegendaryFishermanProtected(session,fisherman.uid),false);
 assert.equal(adapter.canBeAffectedBySpellEffect(session,fisherman.uid),true);
 assert.equal(inventory(session).length,100);
});

test('Field Zone rejeita uma Magia normal e permanece separada da backrow',()=>{
 const session=setup();
 const held=holder(session.duel,0);
 const normalSpell=take(session.duel,0,spellIds[0],['hand','deck']);
 session.duel.core.players[0].field={...normalSpell,faceUp:true,setTurn:session.duel.core.turn};
 assert.throws(()=>adapter.assertLegendaryFishermanRules(session),/Estado do duelo inválido|Magias de Campo/);
});

test('Deck Principal abaixo de 20 e Extra Deck acima de cinco são rejeitados',()=>{
 const session=setup();
 const held=holder(session.duel,0);
 const removed=held.deck.pop();
 assert.throws(()=>adapter.assertLegendaryFishermanRules(session),/Estado do duelo inválido|Deck Principal físico fora de 20–30/);
 held.deck.push(removed);
 const duplicate={...held.extra[0],uid:'m0:extra-overflow-m731'};
 held.extra.push(duplicate);
 assert.throws(()=>adapter.assertLegendaryFishermanRules(session),/Estado do duelo inválido|Deck Adicional físico excedeu cinco|copias/);
 held.extra.pop();
 assert.doesNotThrow(()=>adapter.assertLegendaryFishermanRules(session));
});
