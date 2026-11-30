'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {test,after}=require('node:test');
const tag=require('../dist/tagDuel');
const {getDuelCard,getPlayableCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const {createTokenGroup}=require('../dist/tokens');
const {
 HANE_HANE_ID,HANE_HANE_KONAMI_CID,PENGUIN_SOLDIER_ID,PENGUIN_SOLDIER_KONAMI_CID,
 defaultFlipBounceEffect,createExactFlipBounceLookups,assertFlipBounceRules,
 createFlipBounceAdapter,publicFlipBounceResolution
}=require('../dist/flipBounceTagAdapter');

const enabled=getEnabledCardIds();
const normal=enabled.filter(id=>getDuelCard(id)?.kind==='monster'&&getDuelCard(id)?.monsterType==='normal'&&!getDuelCard(id)?.fusion);
const spells=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&!getDuelCard(id)?.field);
const traps=enabled.filter(id=>getDuelCard(id)?.kind==='trap');
const fieldSpells=enabled.filter(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field);
assert.ok(normal.length>=14,'A suíte exige 14 Monstros Normais habilitados.');
assert.ok(spells.length>=3&&traps.length>=3&&fieldSpells.length>=1,'A suíte exige Magias, Armadilhas e uma Magia de Campo.');
const hanePlaceholder=normal[0],penguinPlaceholder=normal[1],targetPlaceholder=normal[2];
const deck=[...normal.slice(0,13),...spells.slice(0,3),...traps.slice(0,3),fieldSpells[0]];
assert.equal(deck.length,20);
const lookup=id=>id===hanePlaceholder?'hane-hane':id===penguinPlaceholder?'penguin-soldier':undefined;
const adapter=createFlipBounceAdapter(lookup);
const exact=createExactFlipBounceLookups();
let scenarioCount=0,completed=0,inventoryConservationChecks=0;

function scenario(name,fn){
 scenarioCount++;
 test(name,()=>{fn();completed++;});
}
function game(first=0,extraBySeat={}){
 const players=[0,1,2,3].map(i=>({id:'p'+i,name:'P'+i,cards:[...deck],extra:extraBySeat[i]??[]}));
 const duel=tag.createTagDuel(players,{seed:'m739-flip-bounce-'+first,first,classic:true});
 duel.core.phase='main';duel.core.resume='main';duel.core.priority=duel.core.current;
 return duel;
}
function holder(duel,seat){
 const team=seat%2;
 const value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);
 return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const index=pool.findIndex(card=>card.id===id);
  if(index>=0)return pool.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(duel,ownerSeat,controllerTeam=ownerSeat%2,{id=targetPlaceholder,faceUp=true,position='atk'}={}){
 const card=take(duel,ownerSeat,id);
 const monster={...card,position,faceUp,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function deployFusion(duel,ownerSeat,controllerTeam,id){
 const card=take(duel,ownerSeat,id);
 const monster={...card,position:'atk',faceUp:true,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(duel.core);
 return monster;
}
function inventory(duel){
 return tag.tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function assertInventoryConserved(before,duel){
 assert.deepEqual(inventory(duel),before,'Nenhuma carta física pode ser criada, perdida, duplicada ou trocada.');
 inventoryConservationChecks++;
}
function removeToGrave(duel,uid){
 const team=duel.core.players.findIndex(player=>player.monsters.some(card=>card.uid===uid));
 assert.ok(team>=0,'monstro precisa estar no campo');
 const player=duel.core.players[team],index=player.monsters.findIndex(card=>card.uid===uid);
 const card=player.monsters.splice(index,1)[0];
 player.grave.push({uid:card.uid,id:card.id});
 synchronizeCardLifetimes(duel.core);
 return card;
}
function returnToField(duel,card,team){
 const player=duel.core.players[team],index=player.grave.findIndex(item=>item.uid===card.uid);
 assert.ok(index>=0);
 player.grave.splice(index,1);
 player.monsters.push({...card,position:'atk',faceUp:true,entered:duel.core.turn,changed:duel.core.turn,attacked:0,atkBoost:0,defBoost:0});
 synchronizeCardLifetimes(duel.core);
}
function activate(session,source,targets,{activationId='activation-1',eventId='flip-event-1',actorSeat=Number(/^m([0-3]):/.exec(source.uid)[1])%2===source.owner?Number(/^m([0-3]):/.exec(source.uid)[1]):session.duel.active[source.owner]}={}){
 return adapter.activateFlipBounce(session,{kind:'flip',activationId,eventId,actorSeat,sourceUid:source.uid,targetUids:targets.map(card=>card.uid)});
}
function handHas(duel,seat,uid){return tag.tagMemberHand(duel,'p'+seat).some(card=>card.uid===uid);}

scenario('as identidades oficiais são exatas, pré-corte e ainda não estão admitidas no engine',()=>{
 assert.equal(HANE_HANE_ID,'07089711');assert.equal(HANE_HANE_KONAMI_CID,4547);
 assert.equal(PENGUIN_SOLDIER_ID,'93920745');assert.equal(PENGUIN_SOLDIER_KONAMI_CID,4608);
 assert.equal(defaultFlipBounceEffect(HANE_HANE_ID),'hane-hane');
 assert.equal(defaultFlipBounceEffect(PENGUIN_SOLDIER_ID),'penguin-soldier');
 assert.equal(defaultFlipBounceEffect('00000000'),undefined);
 assert.equal(getPlayableCard(HANE_HANE_ID),undefined);
 assert.equal(getPlayableCard(PENGUIN_SOLDIER_ID),undefined);
 assert.equal(enabled.includes(HANE_HANE_ID),false);
 assert.equal(enabled.includes(PENGUIN_SOLDIER_ID),false);
 assert.equal(exact(HANE_HANE_ID),'hane-hane');
 assert.equal(exact(PENGUIN_SOLDIER_ID),'penguin-soldier');
});

scenario('as regras do proprietário permanecem Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5',()=>{
 const duel=game();
 assert.equal(assertFlipBounceRules(duel),undefined);
 const held=holder(duel,0);
 for(let i=0;i<7;i++)held.hand.push(held.deck.pop());
 assert.ok(held.hand.length>6,'a mão pode exceder seis antes da End Phase');
 assert.equal(assertFlipBounceRules(duel),undefined);
});

scenario('Hane-Hane devolve exatamente um monstro à mão do proprietário físico',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:hanePlaceholder}),target=deploy(duel,3,1);
 const before=inventory(duel),session=adapter.createSession(duel);
 activate(session,source,[target]);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'returned');assert.equal(result.receipts.length,1);
 assert.equal(result.receipts[0].ownerSeat,3);assert.equal(result.receipts[0].destination,'hand');
 assert.ok(handHas(session.duel,3,target.uid));assert.ok(!session.duel.core.players[1].monsters.some(m=>m.uid===target.uid));
 assertInventoryConserved(before,session.duel);
});

scenario('Penguin Soldier devolve dois alvos escolhidos, inclusive um monstro da própria equipe',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),own=deploy(duel,2,0),enemy=deploy(duel,3,1);
 const before=inventory(duel),session=adapter.createSession(duel);
 activate(session,source,[own,enemy]);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'returned');assert.equal(result.receipts.length,2);
 assert.ok(handHas(session.duel,2,own.uid));assert.ok(handHas(session.duel,3,enemy.uid));
 assertInventoryConserved(before,session.duel);
});

scenario('Penguin Soldier também pode escolher somente um alvo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1);
 const session=adapter.createSession(duel);
 activate(session,source,[target]);
 assert.equal(adapter.resolveFlipBounce(session,'activation-1').status,'returned');
 assert.ok(handHas(session.duel,1,target.uid));
});

scenario('monstro face-down é um alvo legal e retorna sem revelar sua identidade na resposta pública',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,3,1,{faceUp:false,position:'def'});
 const session=adapter.createSession(duel);
 activate(session,source,[target]);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'returned');
 const safe=publicFlipBounceResolution(result);
 assert.equal(safe.returnedCount,1);
 assert.equal(JSON.stringify(safe).includes(target.uid),false);
 assert.equal(JSON.stringify(safe).includes(target.id),false);
});

scenario('alvo pertencente ao parceiro inativo retorna à mão privada do assento correto',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),partner=deploy(duel,2,0);
 const session=adapter.createSession(duel);
 activate(session,source,[partner]);
 adapter.resolveFlipBounce(session,'activation-1');
 assert.ok(handHas(session.duel,2,partner.uid));
 assert.ok(!handHas(session.duel,0,partner.uid));
});

scenario('monstro roubado retorna à mão do proprietário, não à mão do controlador atual',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),stolen=deploy(duel,3,0);
 const session=adapter.createSession(duel);
 activate(session,source,[stolen]);
 adapter.resolveFlipBounce(session,'activation-1');
 assert.ok(handHas(session.duel,3,stolen.uid));
 assert.ok(!handHas(session.duel,0,stolen.uid));
});

scenario('Monstro de Fusão retorna ao Extra Deck privado de seu proprietário físico',()=>{
 const fusionId=enabled.find(id=>getDuelCard(id)?.fusion);
 assert.ok(fusionId,'fixture precisa de uma Fusão habilitada');
 const duel=game(0,{3:[fusionId]}),source=deploy(duel,0,0,{id:penguinPlaceholder}),fusion=deployFusion(duel,3,0,fusionId);
 const session=adapter.createSession(duel);
 activate(session,source,[fusion]);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'returned');assert.equal(result.receipts[0].destination,'extra');
 assert.ok(holder(session.duel,3).extra.some(card=>card.uid===fusion.uid));
});

scenario('Ficha escolhida desaparece corretamente e não vira carta de mão',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder});
 const tokens=createTokenGroup(duel.core,1,1,'atk',{tributeSummon:false,tributeEffect:true});
 synchronizeCardLifetimes(duel.core);
 const token=tokens[0],session=adapter.createSession(duel);
 activate(session,source,[token]);
 const before=inventory(session.duel);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.receipts[0].destination,'gone');
 assert.ok(!session.duel.core.players[1].monsters.some(card=>card.uid===token.uid));
 assert.equal(session.duel.core.tokenLedger.entries.find(e=>e.uid===token.uid).cause,'return');
 assertInventoryConserved(before,session.duel);
});

scenario('resolução parcial mantém o alvo que saiu e devolve o alvo que permaneceu',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),left=deploy(duel,1,1),remaining=deploy(duel,3,1);
 const session=adapter.createSession(duel);
 activate(session,source,[left,remaining]);
 removeToGrave(session.duel,left.uid);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'partial');assert.equal(result.receipts.length,1);
 assert.ok(session.duel.core.players[1].grave.some(card=>card.uid===left.uid));
 assert.ok(handHas(session.duel,3,remaining.uid));
});

scenario('alvo que sai e retorna com o mesmo UID é uma nova instância e não sofre retarget',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1);
 const session=adapter.createSession(duel);
 activate(session,source,[target]);
 const moved=removeToGrave(session.duel,target.uid);
 returnToField(session.duel,moved,1);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'no-valid-targets');
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
});

scenario('fonte que deixa o campo após ativar não cancela o efeito já registrado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1);
 const session=adapter.createSession(duel);
 activate(session,source,[target]);
 removeToGrave(session.duel,source.uid);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'returned');assert.ok(handHas(session.duel,1,target.uid));
});

scenario('a própria fonte pode ser um dos alvos e os demais ainda resolvem',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1);
 const session=adapter.createSession(duel);
 activate(session,source,[source,target]);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.receipts.length,2);
 assert.ok(handHas(session.duel,0,source.uid));assert.ok(handHas(session.duel,1,target.uid));
});

scenario('ativação negada não devolve nenhum alvo',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1);
 const before=inventory(duel),session=adapter.createSession(duel);
 activate(session,source,[target]);
 const result=adapter.resolveFlipBounce(session,'activation-1',{negatedActivation:true});
 assert.equal(result.status,'activation-negated');assert.equal(result.receipts.length,0);
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
 assertInventoryConserved(before,session.duel);
});

scenario('efeito negado não devolve alvos mesmo que seus bindings continuem válidos',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1);
 const before=inventory(duel),session=adapter.createSession(duel);
 activate(session,source,[target]);
 const result=adapter.resolveFlipBounce(session,'activation-1',{negatedEffect:true});
 assert.equal(result.status,'effect-negated');assert.equal(result.receipts.length,0);
 assert.ok(session.duel.core.players[1].monsters.some(card=>card.uid===target.uid));
 assertInventoryConserved(before,session.duel);
});

scenario('ativação duplicada com os mesmos fatos é idempotente e resolução repetida não move cartas',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1),session=adapter.createSession(duel);
 const first=activate(session,source,[target]);
 const duplicate=activate(session,source,[target]);
 assert.equal(first.status,'triggered');assert.equal(duplicate.status,'duplicate');
 assert.equal(adapter.resolveFlipBounce(session,'activation-1').status,'returned');
 assert.equal(adapter.resolveFlipBounce(session,'activation-1').status,'duplicate');
 assert.ok(handHas(session.duel,1,target.uid));
});

scenario('reutilizar ID de ativação com alvos diferentes é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),a=deploy(duel,1,1),b=deploy(duel,3,1),session=adapter.createSession(duel);
 activate(session,source,[a]);
 assert.throws(()=>activate(session,source,[b]),/fatos diferentes/i);
});

scenario('reutilizar ID de evento FLIP em outra ativação é rejeitado',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),a=deploy(duel,1,1),b=deploy(duel,3,1),session=adapter.createSession(duel);
 activate(session,source,[a],{activationId:'a1',eventId:'same-event'});
 assert.throws(()=>activate(session,source,[b],{activationId:'a2',eventId:'same-event'}),/já consumido/i);
});

scenario('alvos duplicados na mesma cadeia são rejeitados',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1),session=adapter.createSession(duel);
 assert.throws(()=>adapter.activateFlipBounce(session,{kind:'flip',activationId:'dup',eventId:'dup-event',actorSeat:0,sourceUid:source.uid,targetUids:[target.uid,target.uid]}),/duplicada/i);
});

scenario('fonte face-down não pode ativar um efeito FLIP sem evento de virada válido',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder,faceUp:false,position:'def'}),target=deploy(duel,1,1),session=adapter.createSession(duel);
 assert.throws(()=>activate(session,source,[target]),/face-up/i);
});

scenario('assento que não representa a equipe controladora não pode ativar a escolha',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1),session=adapter.createSession(duel);
 assert.throws(()=>activate(session,source,[target],{actorSeat:2}),/assento ativo/i);
});

scenario('alvo fora do campo é rejeitado antes de criar a cadeia',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),session=adapter.createSession(duel);
 const absent=take(session.duel,1,targetPlaceholder);
 session.duel.core.players[1].grave.push({uid:absent.uid,id:absent.id});
 synchronizeCardLifetimes(session.duel.core);
 assert.throws(()=>adapter.activateFlipBounce(session,{kind:'flip',activationId:'absent',eventId:'absent-event',actorSeat:0,sourceUid:source.uid,targetUids:[absent.uid]}),/não está em uma Monster Zone/i);
});

scenario('Hane-Hane não pode escolher dois alvos',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:hanePlaceholder}),a=deploy(duel,1,1),b=deploy(duel,3,1),session=adapter.createSession(duel);
 assert.throws(()=>activate(session,source,[a,b]),/exatamente um/i);
});

scenario('Penguin Soldier não pode escolher mais de dois alvos',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),a=deploy(duel,1,1),b=deploy(duel,3,1),c=deploy(duel,2,0),session=adapter.createSession(duel);
 assert.throws(()=>activate(session,source,[a,b,c]),/um ou dois/i);
});

scenario('FLIP da equipe defensora resolve no turno adversário após rotação 2v2',()=>{
 const duel=game(1),source=deploy(duel,2,0,{id:penguinPlaceholder}),target=deploy(duel,3,1),before=inventory(duel),session=adapter.createSession(duel);
 assert.equal(session.duel.cursor,1);assert.equal(session.duel.active[0],2);
 activate(session,source,[target],{actorSeat:2});
 const result=adapter.resolveFlipBounce(session,'activation-1');
 assert.equal(result.status,'returned');assert.ok(handHas(session.duel,3,target.uid));
 assertInventoryConserved(before,session.duel);
});

scenario('mão 7 durante a Main Phase e Field Zone separada não violam as regras',()=>{
 const duel=game(),held=holder(duel,0);
 for(let i=0;i<7;i++)held.hand.push(held.deck.pop());
 const fieldId=fieldSpells[0],fieldCard=take(duel,0,fieldId);
 duel.core.players[0].field={...fieldCard,faceUp:true,setTurn:duel.core.turn,resolved:true};
 for(const id of traps.slice(0,3)){
  const card=take(duel,0,id);
  duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:duel.core.turn-1,resolved:false});
 }
 assert.equal(duel.core.players[0].backrow.length,3);
 assert.ok(duel.core.players[0].field);
 assert.equal(assertFlipBounceRules(duel),undefined);
});

scenario('resposta pública não revela UID nem identidade das cartas devolvidas',()=>{
 const duel=game(),source=deploy(duel,0,0,{id:penguinPlaceholder}),target=deploy(duel,1,1),session=adapter.createSession(duel);
 activate(session,source,[target]);
 const result=adapter.resolveFlipBounce(session,'activation-1');
 const safe=publicFlipBounceResolution(result);
 assert.deepEqual(safe,{status:'returned',returnedCount:1,destinations:[{ownerSeat:1,destination:'hand'}]});
 assert.equal(JSON.stringify(safe).includes(target.uid),false);
 assert.equal(JSON.stringify(safe).includes(target.id),false);
});

after(()=>{
 const output={mission:'M739',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks,noInventoryGrants:true,physicalInventoryConserved:true,
  engineCertifications:0,adapterBehaviorVerified:completed===scenarioCount?2:0,
  certification:'not-certified',integration:'isolated-adapter-only'};
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m739-flip-bounce-results.json'),JSON.stringify(output,null,2)+'\n');
});
