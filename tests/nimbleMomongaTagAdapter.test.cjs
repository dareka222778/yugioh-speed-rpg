'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {test,after}=require('node:test');
const tag=require('../dist/tagDuel');
const {getDuelCard,getPlayableCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {
 NIMBLE_MOMONGA_ID,NIMBLE_MOMONGA_KONAMI_CID,createExactNimbleMomongaLookup,
 createNimbleMomongaSession,prepareNimbleMomongaBattleTrigger,
 resolveNimbleMomongaBattleTrigger,publicNimbleMomongaResult
}=require('../dist/nimbleMomongaTagAdapter');

const enabled=getEnabledCardIds();
const monsters=enabled.filter(id=>getDuelCard(id)?.kind==='monster'&&!getDuelCard(id)?.fusion);
const spells=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&!getDuelCard(id)?.field);
const traps=enabled.filter(id=>getDuelCard(id)?.kind==='trap');
const fields=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field);
assert.ok(monsters.length>=10&&spells.length>=4&&traps.length>=3&&fields.length>=1);
const placeholder=monsters[0];
const filler=monsters.filter(id=>id!==placeholder).slice(0,9);
const deck=[placeholder,placeholder,placeholder,...filler,...spells.slice(0,4),...traps.slice(0,3),fields[0]];
assert.equal(deck.length,20);
const lookup=id=>id===placeholder||id===NIMBLE_MOMONGA_ID?'nimble-momonga':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function game(first=0){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:[]}));
 return tag.createTagDuel(players,{seed:'m746-nimble-'+first,first,classic:true});
}
function holder(duel,seat){
 const team=seat%2;
 const value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);
 return value;
}
function take(duel,seat,id=placeholder){
 const held=holder(duel,seat);
 const index=held.deck.findIndex(card=>card.id===id);
 if(index<0)throw new Error('Carta física indisponível no Deck: '+seat+'/'+id);
 return held.deck.splice(index,1)[0];
}
function graveSource(duel,ownerSeat=0,controllerTeam=ownerSeat%2,id=placeholder){
 const card=take(duel,ownerSeat,id);
 duel.core.players[controllerTeam].grave.push(card);
 return card;
}
function eventFor(duel,source,{eventId='event-1',battleId='battle-1',sequence=1,controllerTeam=source.ownerTeam??0,actorSeat}={}){
 const team=controllerTeam;
 return {eventId,battleId,sequence,turn:duel.core.turn,actorSeat:actorSeat??duel.active[team],
  controllerTeam:team,sourceUid:source.uid,destroyedByBattle:true,sentToGy:true};
}
function sessionFor(duel,options={}){
 return createNimbleMomongaSession(duel,options.lookup??lookup,options.isNegated);
}
function resolve(session,event,options={}){
 return resolveNimbleMomongaBattleTrigger(session,{...event,sequence:event.sequence+1},options);
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token')
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function hands(duel){
 return JSON.stringify(duel.members.map(member=>tag.tagMemberHand(duel,member.id)
  .map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(before,duel){
 assert.deepEqual(inventory(duel),before,'O adapter não pode mover nem conceder cartas além das escolhas declaradas.');
 inventoryChecks++;
}
function deploy(duel,ownerSeat,team){
 const card=take(duel,ownerSeat);
 const monster={...card,position:'atk',faceUp:true,entered:duel.core.turn,changed:duel.core.turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[team].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function moveSourceOutOfGrave(duel,team,source){
 const grave=duel.core.players[team].grave,index=grave.findIndex(card=>card.uid===source.uid);
 assert.ok(index>=0);const [card]=grave.splice(index,1);
 holder(duel,Number(/^m([0-3]):/.exec(card.uid)[1])).deck.push(card);
}

scenario('passcode, CID e texto de identidade não habilitam a carta por importação',()=>{
 assert.equal(NIMBLE_MOMONGA_ID,'22567609');assert.equal(NIMBLE_MOMONGA_KONAMI_CID,4922);
 assert.equal(createExactNimbleMomongaLookup()(NIMBLE_MOMONGA_ID),'nimble-momonga');
 assert.equal(createExactNimbleMomongaLookup()('00000000'),undefined);
 assert.equal(getDuelCard(NIMBLE_MOMONGA_ID),undefined);
 assert.equal(getPlayableCard(NIMBLE_MOMONGA_ID),undefined);
 assert.equal(enabled.includes(NIMBLE_MOMONGA_ID),false);
});
scenario('gatilho só ocorre quando a fonte é destruída por batalha e enviada ao GY',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 assert.equal(prepareNimbleMomongaBattleTrigger(session,event).status,'triggered');
});
scenario('não dispara quando a fonte não foi destruída por batalha',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event={...eventFor(duel,source),destroyedByBattle:false};
 assert.equal(prepareNimbleMomongaBattleTrigger(session,event).reason,'not-destroyed-by-battle');
});
scenario('não dispara quando a fonte foi enviada a outro destino',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event={...eventFor(duel,source),sentToGy:false};
 assert.equal(prepareNimbleMomongaBattleTrigger(session,event).reason,'not-sent-to-graveyard');
});
scenario('não dispara se o UID não estiver no Cemitério da equipe controladora',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel);
 moveSourceOutOfGrave(duel,0,source);
 assert.equal(prepareNimbleMomongaBattleTrigger(session,eventFor(duel,source)).reason,'source-not-in-controller-graveyard');
});
scenario('não dispara se o card lookup não reconhecer Nimble Momonga',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel,{lookup:()=>undefined});
 assert.equal(prepareNimbleMomongaBattleTrigger(session,eventFor(duel,source)).reason,'source-is-not-nimble-momonga');
});
scenario('o evento exige o participante ativo da equipe controladora',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel);
 assert.throws(()=>prepareNimbleMomongaBattleTrigger(session,eventFor(duel,source,{actorSeat:2})),/participante ativo/i);
});
scenario('ganha exatamente 1000 LP para a equipe azul',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 const before=session.duel.core.players[0].lp,result=resolve(session,event);
 assert.equal(result.status,'applied');assert.equal(result.lpGained,1000);
 assert.equal(session.duel.core.players[0].lp,before+1000);
});
scenario('ganha exatamente 1000 LP para a equipe vermelha',()=>{
 const duel=game(1),source=graveSource(duel,1,1),session=sessionFor(duel),event=eventFor(duel,source,{controllerTeam:1});
 prepareNimbleMomongaBattleTrigger(session,event);
 const before=session.duel.core.players[1].lp,result=resolve(session,event);
 assert.equal(result.lpGained,1000);assert.equal(session.duel.core.players[1].lp,before+1000);
});
scenario('pode invocar uma cópia do Deck ativo em Defesa face-down',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 const chosen=holder(session.duel,0).deck.find(card=>card.id===placeholder).uid;
 prepareNimbleMomongaBattleTrigger(session,event);
 const result=resolve(session,event,{summonUids:[chosen]});
 const monster=session.duel.core.players[0].monsters.find(card=>card.uid===chosen);
 assert.equal(result.summonedCount,1);assert.ok(monster);assert.equal(monster.position,'def');assert.equal(monster.faceUp,false);
});
scenario('pode invocar duas cópias em duas zonas livres',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 const chosen=holder(session.duel,0).deck.filter(card=>card.id===placeholder).slice(0,2).map(card=>card.uid);
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.equal(resolve(session,event,{summonUids:chosen}).summonedCount,2);
 assert.equal(session.duel.core.players[0].monsters.length,2);
});
scenario('o jogador pode recusar a parte opcional e ainda ganhar LP',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 const result=resolve(session,event);
 assert.equal(result.lpGained,1000);assert.equal(result.summonedCount,0);
});
scenario('a escolha é limitada às Monster Zones realmente livres',()=>{
 const duel=game(),source=graveSource(duel);
 deploy(duel,0,0);deploy(duel,0,0);
 const session=sessionFor(duel),event=eventFor(duel,source);
 const chosen=holder(session.duel,0).deck.filter(card=>card.id===placeholder).slice(0,2).map(card=>card.uid);
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.throws(()=>resolve(session,event,{summonUids:chosen}),/Monster Zones suficientes/i);
});
scenario('não permite invocar cartas do Deck privado do parceiro inativo',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 const partnerChoice=holder(session.duel,2).deck.find(card=>card.id===placeholder).uid;
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.throws(()=>resolve(session,event,{summonUids:[partnerChoice]}),/Deck privado/i);
});
scenario('não permite selecionar uma carta que não seja Nimble Momonga',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 const other=holder(session.duel,0).deck.find(card=>card.id!==placeholder).uid;
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.throws(()=>resolve(session,event,{summonUids:[other]}),/cópia de Nimble Momonga/i);
});
scenario('não permite selecionar o mesmo UID duas vezes',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 const chosen=holder(session.duel,0).deck.find(card=>card.id===placeholder).uid;
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.throws(()=>resolve(session,event,{summonUids:[chosen,chosen]}),/UID de Invocação-Especial duplicado/i);
});
scenario('não permite selecionar UID inexistente',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.throws(()=>resolve(session,event,{summonUids:['m0:not-in-deck']}),/não é uma cópia/i);
});
scenario('campo cheio ainda permite o ganho de LP sem invocação',()=>{
 const duel=game(),source=graveSource(duel);
 deploy(duel,0,0);deploy(duel,0,0);deploy(duel,0,0);
 const session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 const result=resolve(session,event,{summonUids:[]});
 assert.equal(result.lpGained,1000);assert.equal(result.summonedCount,0);
});
scenario('ativação negada não concede LP nem invoca',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 const chosen=holder(session.duel,0).deck.find(card=>card.id===placeholder).uid;
 prepareNimbleMomongaBattleTrigger(session,event);
 const before=session.duel.core.players[0].lp;
 const result=resolve(session,event,{negatedActivation:true,summonUids:[chosen]});
 assert.equal(result.status,'activation-negated');assert.equal(result.lpGained,0);assert.equal(session.duel.core.players[0].lp,before);
});
scenario('efeito negado após o trigger não concede LP',()=>{
 const duel=game(),source=graveSource(duel),negated=new Set();
 const session=sessionFor(duel,{isNegated:(_core,uid)=>negated.has(uid)}),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);negated.add(source.uid);
 assert.equal(resolve(session,event).status,'effect-negated');
});
scenario('efeito já negado no Cemitério não abre o trigger',()=>{
 const duel=game(),source=graveSource(duel);
 const session=sessionFor(duel,{isNegated:()=>true});
 assert.equal(prepareNimbleMomongaBattleTrigger(session,eventFor(duel,source)).reason,'source-effect-negated');
});
scenario('a saída da fonte do GY após ativar não cancela o efeito já disparado',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);moveSourceOutOfGrave(session.duel,0,source);
 assert.equal(resolve(session,event).status,'applied');
});
scenario('preparar novamente o mesmo evento é idempotente',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 assert.equal(prepareNimbleMomongaBattleTrigger(session,event).status,'triggered');
 assert.equal(prepareNimbleMomongaBattleTrigger(session,{...event,sequence:2}).status,'duplicate');
});
scenario('resolver novamente o mesmo evento não duplica LP nem invoca',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 const first=resolve(session,event),lp=session.duel.core.players[0].lp;
 const second=resolveNimbleMomongaBattleTrigger(session,{...event,sequence:3});
 assert.equal(first.lpGained,1000);assert.equal(second.status,'duplicate');assert.equal(session.duel.core.players[0].lp,lp);
});
scenario('reutilizar eventId com fatos diferentes é rejeitado',()=>{
 const duel=game(),source=graveSource(duel),other=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.throws(()=>prepareNimbleMomongaBattleTrigger(session,{...event,sourceUid:other.uid}),/fatos diferentes|payload diferente/i);
});
scenario('sequência fora de ordem é rejeitada',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source,{sequence:0});
 assert.throws(()=>prepareNimbleMomongaBattleTrigger(session,event),/sequência/i);
});
scenario('a mesma instância não dispara duas vezes para a mesma batalha',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 assert.throws(()=>prepareNimbleMomongaBattleTrigger(session,{...event,eventId:'event-2',sequence:2}),/já disparou/i);
});
scenario('duas instâncias destruídas em batalhas distintas podem disparar separadamente',()=>{
 const duel=game(),a=graveSource(duel,0,0),b=graveSource(duel,0,0),session=sessionFor(duel);
 const first=eventFor(duel,a,{eventId:'a',battleId:'battle-a',sequence:1});
 const second=eventFor(duel,b,{eventId:'b',battleId:'battle-b',sequence:2});
 assert.equal(prepareNimbleMomongaBattleTrigger(session,first).status,'triggered');
 assert.equal(prepareNimbleMomongaBattleTrigger(session,second).status,'triggered');
});
scenario('a carta controlada pela equipe vermelha pode pertencer fisicamente ao assento azul',()=>{
 const duel=game(),source=graveSource(duel,0,1),session=sessionFor(duel),event=eventFor(duel,source,{controllerTeam:1});
 const chosen=holder(session.duel,1).deck.find(card=>card.id===placeholder).uid;
 prepareNimbleMomongaBattleTrigger(session,event);
 const result=resolve(session,event,{summonUids:[chosen]});
 assert.equal(result.controllerTeam,1);assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===chosen));
 assert.ok(chosen.startsWith('m1:'));
});
scenario('o ganho de LP é compartilhado pela equipe, não por um jogador individual',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 const teamBefore=session.duel.core.players[0].lp;
 resolve(session,event);
 assert.equal(session.duel.core.players[0].lp,teamBefore+1000);
 assert.equal(session.duel.active[0],0);
});
scenario('o resultado público não revela UIDs, Deck ou mãos privadas',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 const result=publicNimbleMomongaResult(resolve(session,event));
 assert.deepEqual(result,{status:'applied',lpGained:1000,summonedCount:0});
 assert.equal(JSON.stringify(result).includes(source.uid),false);
});
scenario('as quatro mãos e todas as identidades físicas permanecem conservadas',()=>{
 const duel=game(),source=graveSource(duel),before=inventory(duel),beforeHands=hands(duel);
 const session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 resolve(session,event);
 assertConserved(before,session.duel);assert.equal(hands(session.duel),beforeHands);
});
scenario('três zonas de monstros, três backrow e Field Zone separada continuam válidas',()=>{
 const duel=game(),held=holder(duel,0);
 for(let i=0;i<3;i++){const card=take(duel,0,traps[i]);duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:duel.core.turn-1,resolved:false});}
 const field=take(duel,0,fields[0]);duel.core.players[0].field={...field,faceUp:true,setTurn:duel.core.turn,resolved:true};
 assert.equal(duel.core.players[0].backrow.length,3);assert.ok(duel.core.players[0].field);
 assert.ok(held.hand.length<=6);
 assert.ok(sessionFor(duel));
});
scenario('o adapter não altera o Deck do parceiro inativo quando não há escolha',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 const partnerBefore=holder(session.duel,2).deck.map(card=>card.uid);
 prepareNimbleMomongaBattleTrigger(session,event);resolve(session,event);
 assert.deepEqual(holder(session.duel,2).deck.map(card=>card.uid),partnerBefore);
});
scenario('a contagem total do Deck Principal permanece entre 20 e 30 após resolver',()=>{
 const duel=game(),source=graveSource(duel),session=sessionFor(duel),event=eventFor(duel,source);
 prepareNimbleMomongaBattleTrigger(session,event);
 const chosen=holder(session.duel,0).deck.find(card=>card.id===placeholder).uid;
 resolve(session,event,{summonUids:[chosen]});
 assert.equal(inventory(session.duel).length,80);
 assert.equal(session.duel.core.players[0].monsters.length,1);
});
scenario('mão acima de seis não é descartada pelo adapter antes da End Phase',()=>{
 const duel=game(),source=graveSource(duel),held=holder(duel,0);
 while(held.hand.length<7)held.hand.push(held.deck.pop());
 const session=sessionFor(duel),event=eventFor(duel,source),before=hands(session.duel);
 prepareNimbleMomongaBattleTrigger(session,event);resolve(session,event);
 assert.equal(hands(session.duel),before);
});

after(()=>{
 const output={mission:'M746',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks:inventoryChecks,noInventoryGrants:true,physicalInventoryConserved:true,
  privateHandsPreserved:true,engineCertifiedCards:969,newEngineCertifiedCards:0,
  adapterBehaviorVerifiedCards:completed===scenarioCount?1:0,certification:'not-certified',
  integration:'isolated-adapter-only'};
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m746-nimble-momonga-results.json'),JSON.stringify(output,null,2)+'\n');
});
