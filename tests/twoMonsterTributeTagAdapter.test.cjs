'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const tag=require('../dist/tagDuel');
const {enabledCardIds,getPlayableCard}=require('../dist/effectRegistry');
const {rulesFor}=require('../dist/rulesProfile');
const adapter=require('../dist/twoMonsterTributeTagAdapter');

const NORMALS=[...new Set(tag.tagNormalCardIds)].slice(0,20);
const SPELLS=enabledCardIds.filter(id=>getPlayableCard(id)?.kind==='spell'&&!getPlayableCard(id)?.field).slice(0,4);
const FIELD_SPELLS=enabledCardIds.filter(id=>getPlayableCard(id)?.kind==='spell'&&getPlayableCard(id)?.field).slice(0,1);
const FUSIONS=enabledCardIds.filter(id=>getPlayableCard(id)?.fusion).slice(0,6);
assert.equal(NORMALS.length,20);
assert.ok(SPELLS.length>=4);
assert.ok(FIELD_SPELLS.length>=1);
assert.ok(FUSIONS.length>=6);

function create(seed='default'){
 return tag.createTagDuel([0,1,2,3].map(seat=>({
  id:'m720-seat-'+seat,name:'M720 Seat '+seat,cards:[...NORMALS]
 })),{classic:true,first:0,seed:'m720-'+seed});
}
function holder(state,seat){
 const team=seat%2;
 return state.active[team]===seat?state.core.players[team]:state.reserves[String(seat)];
}
function takeMonster(state,seat){
 const held=holder(state,seat);
 const index=held.deck.findIndex(card=>getPlayableCard(card.id)?.kind==='monster'&&!getPlayableCard(card.id)?.fusion);
 assert.ok(index>=0,'monster must remain in physical seat '+seat+' deck');
 const [card]=held.deck.splice(index,1);
 const monster={...card,faceUp:true,position:'atk',entered:1,changed:1,attacked:0,
  attackCount:0,atkBoost:0,defBoost:0,owner:seat%2};
 state.core.players[seat%2].monsters.push(monster);
 return monster.uid;
}
function addSource(state,id=adapter.AMAZONESS_ARCHER_ID,ownerSeat=0,controllerTeam=0){
 const held=holder(state,ownerSeat);
 assert.ok(held.deck.pop(),'source fixture must replace one physical deck card');
 const uid='m'+ownerSeat+':m720-source-'+id+'-'+state.core.players[controllerTeam].monsters.length;
 state.core.players[controllerTeam].monsters.push({
  uid,id,faceUp:true,position:'atk',entered:1,changed:1,attacked:0,attackCount:0,
  atkBoost:0,defBoost:0,owner:ownerSeat%2
 });
 return uid;
}
function mainPhase(state,team=0,turn=1){
 state.core.phase='main';state.core.current=team;state.core.turn=turn;
 state.core.pending={kind:'none'};state.core.chain=[];state.core.damageStep=false;
}
function setup(id=adapter.AMAZONESS_ARCHER_ID,seed='default',ownerSeat=0,controllerTeam=0){
 const duel=create(seed),source=addSource(duel,id,ownerSeat,controllerTeam);
 mainPhase(duel,controllerTeam,1);
 const session=adapter.createTwoMonsterTributeSession(duel);
 return {state:session.duel,source,session};
}
function inventory(state){
 return new Map(tag.tagInventory(state).filter(card=>card.entityKind!=='token')
  .map(card=>[card.uid,card.id]));
}
function hands(state){
 const result=[];
 for(const player of state.core.players)for(const card of player.hand)result.push(card.uid);
 for(const held of Object.values(state.reserves))for(const card of held.hand)result.push(card.uid);
 return result.sort();
}
function assertConserved(state,before){
 const after=inventory(state);
 assert.equal(after.size,before.size);
 for(const [uid,id] of before)assert.equal(after.get(uid),id);
}
function assertRules(state){
 const rules=rulesFor(state.core);
 assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');
 assert.equal(rules.monsterZones,3);assert.equal(rules.spellTrapZones,3);
 assert.equal(rules.extraDeckMax,5);
 for(const player of state.core.players){
  assert.ok(player.monsters.length<=3);assert.ok(player.backrow.length<=3);
 }
}
function addBackrowAndField(state){
 const held=holder(state,0);
 for(let i=0;i<3;i++){
  assert.ok(held.deck.pop());
  state.core.players[0].backrow.push({uid:'m0:m720-backrow-'+i,id:SPELLS[i],setTurn:0,faceUp:false});
 }
 assert.ok(held.deck.pop());
 state.core.players[0].field={uid:'m0:m720-field',id:FIELD_SPELLS[0],setTurn:0,faceUp:true};
}

test('identidade, texto e custos fixos das duas cartas',()=>{
 assert.equal(adapter.AMAZONESS_ARCHER_ID,'91869203');
 assert.equal(adapter.HYSTERIC_FAIRY_ID,'21297224');
 assert.equal(adapter.AMAZONESS_ARCHER_DAMAGE,1200);
 assert.equal(adapter.HYSTERIC_FAIRY_RECOVERY,1000);
});

test('Amazoness Archer paga exatamente dois Tributos e causa 1200 PV à equipe adversária',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'archer-basic');
 const first=takeMonster(state,0),partner=takeMonster(state,2);
 const before=inventory(state),beforeHands=hands(state),lp=[state.core.players[0].lp,state.core.players[1].lp];
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,partner],'archer-basic');
 assert.equal(activated.result.operation,'damage');assert.equal(activated.result.effectValue,1200);
 assert.deepEqual(activated.result.tributePhysicalOwnerSeats,[0,2]);
 assert.ok(activated.session.duel.core.players[0].grave.some(card=>card.uid===first));
 assert.ok(activated.session.duel.core.players[0].grave.some(card=>card.uid===partner));
 assert.deepEqual([activated.session.duel.core.players[0].lp,activated.session.duel.core.players[1].lp],lp);
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'archer-basic');
 assert.equal(resolved.result.effectApplied,true);assert.equal(resolved.result.amountApplied,1200);
 assert.equal(resolved.result.teamLifePoints[1],2800);
 assertConserved(resolved.session.duel,before);assert.deepEqual(hands(resolved.session.duel),beforeHands);
 assertRules(resolved.session.duel);
});

test('Hysteric Fairy paga dois Tributos e recupera 1000 PV compartilhados',()=>{
 const {state,source,session}=setup(adapter.HYSTERIC_FAIRY_ID,'fairy-heal');
 state.core.players[0].lp=3000;
 const first=takeMonster(state,0),partner=takeMonster(state,2);
 const before=inventory(state);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,partner],'fairy-heal');
 assert.equal(activated.result.operation,'recover');assert.equal(activated.result.effectValue,1000);
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'fairy-heal');
 assert.equal(resolved.result.recipientTeam,0);assert.equal(resolved.result.amountApplied,1000);
 assert.equal(resolved.result.teamLifePoints[0],4000);
 assertConserved(resolved.session.duel,before);
});

test('o Tributo de um parceiro retorna ao Cemitério compartilhado da equipe proprietária',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'partner-grave');
 const first=takeMonster(state,0),partner=takeMonster(state,2);
 const result=adapter.activateTwoMonsterTribute(session,source,[first,partner],'partner-grave');
 assert.equal(result.result.tributePhysicalOwnerSeats[1],2);
 assert.ok(result.session.duel.core.players[0].grave.some(card=>card.uid===partner));
 assert.ok(!result.session.duel.reserves['2'].deck.some(card=>card.uid===partner));
});

test('a fonte pode ser um dos dois Tributos e o efeito já ativado ainda resolve',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'archer-self-tribute');
 const other=takeMonster(state,2);
 const activated=adapter.activateTwoMonsterTribute(session,source,[source,other],'archer-self');
 assert.equal(activated.result.sourceWasTributed,true);
 assert.ok(activated.session.duel.core.players[0].grave.some(card=>card.uid===source));
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'archer-self');
 assert.equal(resolved.result.effectApplied,true);assert.equal(resolved.result.amountApplied,1200);
 assert.equal(resolved.result.sourceStillOnFieldAtResolution,false);
});

test('Hysteric Fairy também resolve após ser oferecida como um dos próprios Tributos',()=>{
 const {state,source,session}=setup(adapter.HYSTERIC_FAIRY_ID,'fairy-self-tribute');
 state.core.players[0].lp=2500;
 const other=takeMonster(state,2);
 const activated=adapter.activateTwoMonsterTribute(session,source,[source,other],'fairy-self');
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'fairy-self');
 assert.equal(activated.result.sourceWasTributed,true);
 assert.equal(resolved.result.effectApplied,true);assert.equal(resolved.result.teamLifePoints[0],3500);
});

test('a ativação de fonte roubada usa a equipe controladora, preservando o proprietário físico',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'stolen-source',3,0);
 const first=takeMonster(state,0),second=takeMonster(state,2);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,second],'stolen-source');
 assert.equal(activated.result.sourcePhysicalOwnerSeat,3);
 assert.equal(activated.result.controllerTeam,0);
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'stolen-source');
 assert.equal(resolved.result.recipientTeam,1);assert.equal(resolved.result.teamLifePoints[1],2800);
});

test('monstro da equipe adversária não pode ser usado como Tributo',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'wrong-team');
 const first=takeMonster(state,0),enemy=takeMonster(state,1);
 assert.throws(()=>adapter.activateTwoMonsterTribute(session,source,[first,enemy],'wrong-team'),/equipe da fonte/);
});

test('a ativação exige dois UIDs físicos distintos',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'duplicate-tribute');
 const first=takeMonster(state,0);
 assert.throws(()=>adapter.activateTwoMonsterTribute(session,source,[first,first],'duplicate-tribute'),/distintos/);
});

test('a fonte precisa estar face-up',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'face-down');
 state.core.players[0].monsters.find(card=>card.uid===source).faceUp=false;
 const first=takeMonster(state,0),second=takeMonster(state,2);
 assert.throws(()=>adapter.activateTwoMonsterTribute(session,source,[first,second],'face-down'),/face-up/);
});

test('o efeito de Ignição só ativa na Main Phase',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'wrong-phase');
 const first=takeMonster(state,0),second=takeMonster(state,2);
 state.core.phase='battle';
 assert.throws(()=>adapter.activateTwoMonsterTribute(session,source,[first,second],'wrong-phase'),/Main Phase/);
});

test('a ativação não é aceita com Chain pendente',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'pending-chain');
 const first=takeMonster(state,0),second=takeMonster(state,2);
 state.core.chain.push({actor:0,card:'fixture',id:adapter.AMAZONESS_ARCHER_ID,target:'fixture'});
 assert.throws(()=>adapter.activateTwoMonsterTribute(session,source,[first,second],'pending-chain'),/Chain pendente/);
});

test('uma fonte ausente ou de outra carta não ativa este contrato',()=>{
 const {state,session}=setup(adapter.AMAZONESS_ARCHER_ID,'unknown-source');
 const first=takeMonster(state,0),second=takeMonster(state,2);
 assert.throws(()=>adapter.activateTwoMonsterTribute(session,'m0:missing-source',[first,second],'missing'),/não está na Monster Zone/);
 const other=takeMonster(state,0);
 assert.throws(()=>adapter.activateTwoMonsterTribute(session,other,[first,second],'other-card'),/não está na Monster Zone/);
});

test('o custo dos dois Tributos permanece pago quando a ativação é negada',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'negated');
 const first=takeMonster(state,0),second=takeMonster(state,2),before=inventory(state);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,second],'negated');
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'negated',{sourceActivationNegated:true});
 assert.equal(resolved.result.status,'effect-negated');assert.equal(resolved.result.effectApplied,false);
 assert.equal(resolved.result.amountApplied,0);assert.equal(resolved.result.teamLifePoints[1],4000);
 assert.ok(resolved.session.duel.core.players[0].grave.some(card=>card.uid===first));
 assert.ok(resolved.session.duel.core.players[0].grave.some(card=>card.uid===second));
 assertConserved(resolved.session.duel,before);
});

test('repetir a resolução não aplica dano ou recuperação uma segunda vez',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'idempotent');
 const first=takeMonster(state,0),second=takeMonster(state,2);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,second],'idempotent');
 const once=adapter.resolveTwoMonsterTribute(activated.session,'idempotent');
 const twice=adapter.resolveTwoMonsterTribute(once.session,'idempotent');
 assert.equal(once.result.teamLifePoints[1],2800);
 assert.equal(twice.result.status,'duplicate');assert.equal(twice.result.originalStatus,'resolved');
 assert.equal(twice.result.teamLifePoints[1],2800);
});

test('ID de ativação não pode ser reutilizado após a resolução',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'reuse-id');
 const first=takeMonster(state,0),second=takeMonster(state,2);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,second],'reuse-id');
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'reuse-id');
 assert.throws(()=>adapter.activateTwoMonsterTribute(resolved.session,source,[source,source],'reuse-id'),/duplicado/);
});

test('Amazoness Archer não recebe limite por turno que não existe no texto',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'no-opt');
 const first=takeMonster(state,0),second=takeMonster(state,2);
 let current=adapter.activateTwoMonsterTribute(session,source,[first,second],'no-opt-1').session;
 current=adapter.resolveTwoMonsterTribute(current,'no-opt-1').session;
 const third=takeMonster(current.duel,0),fourth=takeMonster(current.duel,2);
 current=adapter.activateTwoMonsterTribute(current,source,[third,fourth],'no-opt-2').session;
 const resolved=adapter.resolveTwoMonsterTribute(current,'no-opt-2');
 assert.equal(resolved.result.teamLifePoints[1],1600);
});

test('Hysteric Fairy não possui limite por turno no texto histórico',()=>{
 const {state,source,session}=setup(adapter.HYSTERIC_FAIRY_ID,'fairy-no-opt');
 state.core.players[0].lp=2000;
 const first=takeMonster(state,0),second=takeMonster(state,2);
 let current=adapter.activateTwoMonsterTribute(session,source,[first,second],'fairy-no-opt-1').session;
 current=adapter.resolveTwoMonsterTribute(current,'fairy-no-opt-1').session;
 const third=takeMonster(current.duel,0),fourth=takeMonster(current.duel,2);
 current=adapter.activateTwoMonsterTribute(current,source,[third,fourth],'fairy-no-opt-2').session;
 const resolved=adapter.resolveTwoMonsterTribute(current,'fairy-no-opt-2');
 assert.equal(resolved.result.teamLifePoints[0],4000);
});

test('dano que zera os PV encerra o duelo para a equipe vencedora',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'lethal');
 state.core.players[1].lp=1000;
 const first=takeMonster(state,0),second=takeMonster(state,2);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,second],'lethal');
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'lethal');
 assert.equal(resolved.result.gameFinished,true);assert.equal(resolved.result.winnerTeam,0);
 assert.equal(resolved.session.duel.core.phase,'finished');
});

test('recuperação rejeita overflow de inteiro seguro sem alterar a sessão original',()=>{
 const {state,source,session}=setup(adapter.HYSTERIC_FAIRY_ID,'overflow');
 state.core.players[0].lp=Number.MAX_SAFE_INTEGER;
 const first=takeMonster(state,0),second=takeMonster(state,2);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,second],'overflow');
 assert.throws(()=>adapter.resolveTwoMonsterTribute(activated.session,'overflow'),/intervalo seguro/);
 assert.equal(activated.session.duel.core.players[0].lp,Number.MAX_SAFE_INTEGER);
});

test('ativar e resolver preserva inventário físico, mãos e identidade dos dois Tributos',()=>{
 const {state,source,session}=setup(adapter.AMAZONESS_ARCHER_ID,'conservation');
 const first=takeMonster(state,0),second=takeMonster(state,2);
 const before=inventory(state),beforeHands=hands(state);
 const activated=adapter.activateTwoMonsterTribute(session,source,[first,second],'conservation');
 const resolved=adapter.resolveTwoMonsterTribute(activated.session,'conservation');
 assertConserved(resolved.session.duel,before);
 assert.deepEqual(hands(resolved.session.duel),beforeHands);
 assert.ok(resolved.session.duel.core.players[0].grave.some(card=>card.uid===first));
 assert.ok(resolved.session.duel.core.players[0].grave.some(card=>card.uid===second));
});

test('as regras do proprietário mantêm Deck 20–30, mão 6 na End Phase, Extra 5 e zonas 3+3',()=>{
 const state=create('owner-rules');
 const rules=rulesFor(state.core);
 assert.equal(rules.mainDeckMin,20);assert.equal(rules.mainDeckMax,30);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');
 assert.equal(rules.extraDeckMax,5);assert.equal(rules.monsterZones,3);assert.equal(rules.spellTrapZones,3);
 assert.doesNotThrow(()=>adapter.assertTwoMonsterTributeRules(state));
});

test('Field Zone permanece separada das três Spell/Trap Zones',()=>{
 const state=create('field-zone');
 addBackrowAndField(state);
 assert.equal(state.core.players[0].backrow.length,3);
 assert.ok(state.core.players[0].field);
 assert.doesNotThrow(()=>adapter.assertTwoMonsterTributeRules(state));
});

test('o quarto monstro e a quarta Spell/Trap são rejeitados',()=>{
 const state=create('zone-overflow');
 for(let i=0;i<4;i++)takeMonster(state,0);
 assert.throws(()=>adapter.assertTwoMonsterTributeRules(state),/três Monster Zones/);
 const backrow=create('backrow-overflow');
 const held=holder(backrow,0);
 for(let i=0;i<4;i++){
  assert.ok(held.deck.pop());
  backrow.core.players[0].backrow.push({uid:'m0:m720-overflow-'+i,id:SPELLS[i],setTurn:0,faceUp:false});
 }
 assert.throws(()=>adapter.assertTwoMonsterTributeRules(backrow),/três Spell\/Trap Zones/);
});

test('Deck físico abaixo de vinte ou acima de trinta é rejeitado',()=>{
 const short=create('short-deck');holder(short,0).deck.pop();
 assert.throws(()=>adapter.assertTwoMonsterTributeRules(short),/20–30/);
 const long=create('long-deck');
 for(let i=0;i<11;i++)long.core.players[0].deck.push({uid:'m0:m720-extra-main-'+i,id:NORMALS[i]});
 assert.throws(()=>adapter.assertTwoMonsterTributeRules(long),/20–30/);
});

test('a sexta carta do Extra Deck físico é rejeitada',()=>{
 const state=create('extra-overflow');
 state.core.players[0].extra.push(...FUSIONS.map((id,i)=>({uid:'m0:m720-extra-'+i,id})));
 assert.throws(()=>adapter.assertTwoMonsterTributeRules(state),/Extra Deck físico excedeu cinco/);
});

test('a mão pode exceder seis durante a batalha; o limite é conferido no fim do turno',()=>{
 const state=create('hand-limit');
 const held=holder(state,0),cards=held.deck.splice(0,2);
 held.hand.push(...cards);state.core.phase='battle';
 assert.equal(held.hand.length,7);
 assert.doesNotThrow(()=>adapter.assertTwoMonsterTributeRules(state));
 const rules=rulesFor(state.core);
 assert.equal(rules.handLimit,6);assert.equal(rules.handCheck,'end');
});
