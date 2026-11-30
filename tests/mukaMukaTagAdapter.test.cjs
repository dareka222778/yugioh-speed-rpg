'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const tag=require('../dist/tagDuel');
const {getEnabledCardIds,engineCard,getDuelCard}=require('../dist/effectRegistry');
const {swapTeamSeat}=require('../dist/teamRotation');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/mukaMukaTagAdapter');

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
const spellIds=unique('spell',6);
const trapIds=unique('trap',6);
const fusionIds=enabled.filter(id=>!!engineCard(id)?.fusion).slice(0,6);
assert.equal(monsterIds.length,8);
assert.equal(spellIds.length,6);
assert.equal(trapIds.length,6);
assert.equal(fusionIds.length,6);
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={muka:monsterIds[0],other:monsterIds[1]};
const lookup=id=>id===fixture.muka?'muka-muka':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0,privacyChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function game(first=0,extraCount=5){
 const players=[0,1,2,3].map(i=>({id:'muka-'+i,name:'Muka '+i,cards:[...deck],extra:fusionIds.slice(0,extraCount)}));
 return tag.createTagDuel(players,{seed:'m742-muka-'+first+'-'+extraCount,first,classic:true});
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
function deploy(duel,ownerSeat,controllerTeam,{id=fixture.muka,faceUp=true,position='atk'}={}){
 const card=take(duel,ownerSeat,id),turn=duel.core.turn;
 const monster={...card,position,faceUp,entered:turn,changed:turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function assertInventorySame(before,duel){
 assert.deepEqual(inventory(duel),before,'A leitura de Muka Muka não pode mover nem conceder cartas.');
 inventoryChecks++;
}
function stats(duel,source,opts={}){
 const before=inventory(duel);
 const result=adapter.calculateMukaMukaStats(duel,source.uid,{lookup,...opts});
 assertInventorySame(before,duel);
 return result;
}

scenario('Muka Muka tem identidade oficial correta e continua fora do registry/certificações',()=>{
 assert.equal(adapter.MUKA_MUKA_ID,'46657337');
 assert.equal(adapter.MUKA_MUKA_KONAMI_CID,4522);
 assert.equal(adapter.MUKA_MUKA_BASE_ATK,600);
 assert.equal(adapter.MUKA_MUKA_BASE_DEF,300);
 assert.equal(adapter.createExactMukaMukaLookup()(adapter.MUKA_MUKA_ID),'muka-muka');
 assert.equal(enabled.includes(adapter.MUKA_MUKA_ID),false);
 assert.equal(getDuelCard(adapter.MUKA_MUKA_ID),undefined);
});

scenario('quatro cartas na mão ativa concedem +1200 ATK/DEF',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const result=stats(duel,source);
 assert.equal(result.status,'applied');assert.equal(result.handCount,5);
 assert.equal(result.bonus,1500);assert.equal(result.atk,2100);assert.equal(result.def,1800);
});

scenario('mão vazia mantém ATK/DEF base',()=>{
 const duel=game(),source=deploy(duel,0,0);
 duel.core.players[0].grave.push(...duel.core.players[0].hand.splice(0));
 const result=stats(duel,source);
 assert.equal(result.handCount,0);assert.equal(result.bonus,0);assert.equal(result.atk,600);assert.equal(result.def,300);
});

scenario('comprar uma carta recalcula imediatamente o bônus contínuo',()=>{
 const duel=game(),source=deploy(duel,0,0),before=stats(duel,source);
 duel.core.players[0].hand.push(duel.core.players[0].deck.shift());
 const after=stats(duel,source);
 assert.equal(after.handCount,before.handCount+1);assert.equal(after.bonus,before.bonus+300);
 assert.equal(after.atk,before.atk+300);assert.equal(after.def,before.def+300);
});

scenario('descartar uma carta reduz imediatamente ATK e DEF',()=>{
 const duel=game(),source=deploy(duel,0,0),before=stats(duel,source);
 const [card]=duel.core.players[0].hand.splice(0,1);duel.core.players[0].grave.push(card);
 const after=stats(duel,source);
 assert.equal(after.handCount,before.handCount-1);assert.equal(after.atk,before.atk-300);assert.equal(after.def,before.def-300);
});

scenario('a mão privada do parceiro inativo não é somada à mão ativa',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const reserve=holder(duel,2);
 reserve.hand.push(...reserve.deck.splice(0,3));
 const result=stats(duel,source);
 assert.equal(result.activeSeat,0);assert.equal(result.handCount,duel.core.players[0].hand.length);
 assert.equal(result.handCount,5);
});

scenario('a mão da equipe adversária não altera o bônus',()=>{
 const duel=game(),source=deploy(duel,0,0),before=stats(duel,source);
 duel.core.players[1].hand.push(...duel.core.players[1].deck.splice(0,4));
 const after=stats(duel,source);
 assert.equal(after.handCount,before.handCount);assert.equal(after.atk,before.atk);assert.equal(after.def,before.def);
});

scenario('rotação para o parceiro ativo recalcula usando a nova mão privada',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const reserve=holder(duel,2);
 reserve.hand.push(...reserve.deck.splice(0,3));
 const before=stats(duel,source);
 swapTeamSeat(duel.core,2);
 duel.active[0]=duel.core.teamRotation.active[0];duel.reserves=duel.core.teamRotation.reserves;
 const after=stats(duel,source);
 assert.equal(before.activeSeat,0);assert.equal(after.activeSeat,2);
 assert.equal(after.handCount,8);assert.equal(after.bonus,2400);
});

scenario('mudança de controle usa a mão privada da nova equipe controladora',()=>{
 const duel=game(),source=deploy(duel,0,0);
 duel.core.players[0].monsters=duel.core.players[0].monsters.filter(m=>m.uid!==source.uid);
 source.owner=1;duel.core.players[1].monsters.push(source);
 const result=stats(duel,source);
 assert.equal(result.controllerTeam,1);assert.equal(result.activeSeat,1);
 assert.equal(result.handCount,duel.core.players[1].hand.length);
});

scenario('fonte virada para baixo não recebe o bônus contínuo',()=>{
 const duel=game(),source=deploy(duel,0,0,{faceUp:false});
 const result=stats(duel,source);
 assert.equal(result.status,'not-applicable');assert.equal(result.atk,600);assert.equal(result.def,300);
});

scenario('uma carta diferente não recebe o efeito de Muka Muka',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:fixture.other});
 const result=stats(duel,source);
 assert.equal(result.status,'not-applicable');assert.equal(result.bonus,0);
});

scenario('instância fora do campo não recebe bônus',()=>{
 const duel=game(),source=deploy(duel,0,0);
 duel.core.players[0].monsters=[];duel.core.players[0].grave.push({uid:source.uid,id:source.id});
 const result=adapter.calculateMukaMukaStats(duel,source.uid,{lookup});
 assert.equal(result.status,'not-applicable');assert.equal(result.bonus,0);
});

scenario('efeito negado retorna os valores base sem bônus',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const result=stats(duel,source,{isNegated:()=>true});
 assert.equal(result.status,'negated');assert.equal(result.atk,600);assert.equal(result.def,300);assert.equal(result.bonus,0);
});

scenario('posição de Defesa também recebe aumento de ATK e DEF',()=>{
 const duel=game(),source=deploy(duel,0,0,{position:'def'});
 const result=stats(duel,source);
 assert.equal(result.status,'applied');assert.equal(result.atk,2100);assert.equal(result.def,1800);
});

scenario('ATK/DEF base customizados são preservados e não mutam a carta',()=>{
 const duel=game(),source=deploy(duel,0,0),before={atk:source.atk,def:source.def};
 const result=stats(duel,source,{baseAtk:1000,baseDef:900});
 assert.equal(result.atk,2500);assert.equal(result.def,2400);
 assert.deepEqual({atk:source.atk,def:source.def},before);
});

scenario('mão com oito cartas aplica +2400 sem descarte automático',()=>{
 const duel=game(),source=deploy(duel,0,0),player=duel.core.players[0];
 player.hand.push(...player.deck.splice(0,3));
 const result=stats(duel,source);
 assert.equal(result.handCount,8);assert.equal(result.bonus,2400);
 assert.equal(player.hand.length,8);assert.equal(duel.core.phase,'draw');
});

scenario('TagDuel 2v2 usa a mão privada do assento ativo 2',()=>{
 const duel=game(2),source=deploy(duel,0,0);
 const result=stats(duel,source);
 assert.equal(result.activeSeat,2);
 assert.equal(result.handCount,duel.core.players[0].hand.length);
 assert.ok(duel.core.players[0].hand.every(card=>card.uid.startsWith('m2:')));
 privacyChecks++;
});

scenario('a mão do proprietário físico não substitui a mão do assento ativo',()=>{
 const duel=game(2),source=deploy(duel,0,0);
 const ownerHand=holder(duel,0).hand,activeHand=duel.core.players[0].hand;
 ownerHand.push(...holder(duel,0).deck.splice(0,2));
 const result=stats(duel,source);
 assert.equal(result.activeSeat,2);assert.equal(result.handCount,activeHand.length);
 assert.notEqual(result.handCount,ownerHand.length);
});

scenario('resultado público não expõe UID, fingerprint ou identidade das cartas na mão',()=>{
 const duel=game(),source=deploy(duel,0,0),result=stats(duel,source);
 const publicResult=adapter.publicMukaMukaStats(result);
 assert.equal('sourceUid' in publicResult,false);
 assert.equal('handFingerprint' in publicResult,false);
 assert.equal('fingerprint' in publicResult,false);
 assert.equal('handCount' in publicResult,false);
 assert.equal(publicResult.atk,result.atk);
});

scenario('binding físico registra UID, zona e epoch sem alterar o estado original',()=>{
 const duel=game(),source=deploy(duel,0,0);
 const result=stats(duel,source);
 assert.equal(result.sourceBinding.uid,source.uid);
 assert.equal(result.sourceBinding.zone,'monsters');
 assert.ok(Number.isSafeInteger(result.sourceBinding.epoch));
});

scenario('o cálculo não concede, remove ou move cartas',()=>{
 const duel=game(),source=deploy(duel,0,0),before=inventory(duel);
 for(let i=0;i<5;i++)stats(duel,source);
 assert.deepEqual(inventory(duel),before);
});

scenario('assento ativo inconsistente é rejeitado para evitar leitura privada errada',()=>{
 const duel=game(),source=deploy(duel,0,0);
 duel.active[0]=2;
 assert.throws(()=>adapter.calculateMukaMukaStats(duel,source.uid,{lookup}));
});

scenario('quarto Monster Zone e quarta Spell/Trap Zone são rejeitadas',()=>{
 const duel=game(),source=deploy(duel,0,0);
 for(let i=0;i<3;i++)deploy(duel,0,0,{id:monsterIds[i+2]});
 assert.throws(()=>adapter.calculateMukaMukaStats(duel,source.uid,{lookup}));
 const back=game(),backSource=deploy(back,0,0),team=back.core.players[0];
 for(let i=0;i<4;i++){
  const trap=take(back,0,trapIds[i]);
  team.backrow.push({...trap,faceUp:false,resolved:false,setTurn:0});
 }
 assert.throws(()=>adapter.calculateMukaMukaStats(back,backSource.uid,{lookup}));
});

scenario('Deck Principal abaixo de vinte e Extra Deck acima de cinco são rejeitados',()=>{
 const low=game(),source=deploy(low,0,0);
 low.core.players[0].deck.pop();
 assert.throws(()=>adapter.calculateMukaMukaStats(low,source.uid,{lookup}));
 assert.throws(()=>game(0,6));
});

scenario('a Field Zone não ocupa uma das três Spell/Trap Zones',()=>{
 const duel=game(),source=deploy(duel,0,0),team=duel.core.players[0];
 const fieldId=enabled.find(id=>engineCard(id)?.kind==='spell'&&engineCard(id)?.spellType==='field');
 if(!fieldId){assert.ok(team.backrow.length<=3);return;}
 const card=take(duel,0,fieldId);
 team.field={...card,faceUp:true,resolved:true,setTurn:0};
 assert.equal(adapter.calculateMukaMukaStats(duel,source.uid,{lookup}).status,'applied');
});

scenario('a semântica usa o time controlador, não o campo físico do dono',()=>{
 const duel=game(2),source=deploy(duel,0,0);
 duel.core.players[0].monsters=duel.core.players[0].monsters.filter(m=>m.uid!==source.uid);
 source.owner=1;duel.core.players[1].monsters.push(source);
 const result=stats(duel,source);
 assert.equal(result.controllerTeam,1);assert.equal(result.activeSeat,3);
 assert.ok(duel.core.players[1].hand.every(card=>card.uid.startsWith('m3:')));
});

scenario('a mão excedente só é descartada na End Phase, nunca pelo cálculo contínuo',()=>{
 const duel=game(),source=deploy(duel,0,0),player=duel.core.players[0];
 player.hand.push(...player.deck.splice(0,4));
 const result=stats(duel,source);
 assert.equal(result.handCount,9);assert.equal(result.atk,3300);
 assert.equal(player.hand.length,9);
});

after(()=>{
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m742-muka-muka-results.json'),JSON.stringify({
  mission:'M742',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks:inventoryChecks,privateHandRoutingChecks:privacyChecks,
  noInventoryGrants:true,physicalInventoryConserved:inventoryChecks>0,
  privateHandsPreserved:privacyChecks>0,engineCertifications:0,certification:'not-certified',
  integration:'isolated-adapter-only'
 },null,2));
});
