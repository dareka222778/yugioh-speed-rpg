const test=require('node:test');
const assert=require('node:assert/strict');
const {LIFE_ABSORBING_MACHINE_ID,resolveLifeAbsorbingMachine}=require('../dist/lifeAbsorbingMachineTagAdapter.js');
const {createTagDuel,tagNormalCardIds,tagInventory}=require('../dist/tagDuel.js');
const {rulesFor}=require('../dist/rulesProfile.js');

function makeDuel(first=0,turn=3){
  const deck=tagNormalCardIds.slice(0,20);
  assert.equal(deck.length,20);
  const players=[0,1,2,3].map(i=>({id:'m753-player-'+i,name:'M753 Player '+i,cards:deck,extra:[]}));
  const duel=createTagDuel(players,{seed:'m753-life-absorbing',first,classic:true});
  duel.core.turn=turn;
  return duel;
}
function event(eventId,team,seat,turn,amount,kind='cost'){
  return {eventId,team,seat,turn,amount,kind};
}
function input(overrides={}){
  return {controllerTeam:0,sourceUid:'life-absorbing-machine-1',sourceFaceUp:true,sourceNegated:false,standbyWindow:true,standbyEventId:'standby-turn-3',resolvedReceiptIds:[],paidEvents:[],...overrides};
}

test('Life Absorbing Machine ID correto e regras de duelo 2v2 preservadas',()=>{
  const duel=makeDuel();
  const rules=rulesFor(duel.core);
  assert.equal(LIFE_ABSORBING_MACHINE_ID,'14318794');
  assert.equal(duel.mode,'tag-classic');
  assert.equal(duel.core.players.length,2);
  assert.equal(duel.members.length,4);
  assert.equal(rules.mainDeckMin,20);
  assert.equal(rules.mainDeckMax,30);
  assert.equal(rules.monsterZones,3);
  assert.equal(rules.spellTrapZones,3);
  assert.equal(rules.extraDeckMax,5);
  assert.equal(rules.handLimit,6);
  assert.equal(rules.handCheck,'end');
  assert.ok(duel.core.players.every(p=>Object.prototype.hasOwnProperty.call(p,'field')));
});

test('a última jogada da mesma equipe é turn-2 no ciclo alternado do TagDuel',()=>{
  const team0=makeDuel(0,3);
  const team1=makeDuel(1,4);
  assert.equal(resolveLifeAbsorbingMachine(team0,input()).previousTeamTurn,1);
  assert.equal(resolveLifeAbsorbingMachine(team1,input({controllerTeam:1})).previousTeamTurn,2);
});

test('recupera metade de cada custo pago no último turno da equipe, arredondando cada custo para cima',()=>{
  const duel=makeDuel(0,3);
  const events=[
    event('cost-500',0,0,1,500,'cost'),
    event('cost-1001',0,2,1,1001,'cost'),
    event('damage-own',0,0,1,900,'damage'),
    event('loss-own',0,2,1,700,'effect-loss'),
    event('halving-own',0,0,1,2000,'halving'),
    event('cost-opponent-turn',0,0,2,400,'cost'),
    event('cost-opposing-team',1,1,1,600,'cost')
  ];
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:events}));
  assert.equal(result.applied,true);
  assert.equal(result.previousTeamTurn,1);
  assert.deepEqual(result.paymentEventIds,['cost-500','cost-1001']);
  assert.equal(result.totalPaid,1501);
  assert.deepEqual(result.gainBreakdown,[
    {eventId:'cost-500',amountPaid:500,amountRecovered:250},
    {eventId:'cost-1001',amountPaid:1001,amountRecovered:501}
  ]);
  assert.equal(result.lpGain,751);
  assert.equal(result.gainTeam,0);
});

test('custos pagos por qualquer membro da equipe contam, mantendo o assento físico',()=>{
  const duel=makeDuel(0,3);
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('active-member-cost',0,0,1,300),event('partner-cost',0,2,1,700)]}));
  assert.deepEqual(result.paymentEventIds,['active-member-cost','partner-cost']);
  assert.equal(result.lpGain,500);
});

test('custos pagos durante o turno adversário não entram no total do último turno',()=>{
  const duel=makeDuel(0,3);
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('own-last-turn',0,0,1,1000),event('opponent-turn-cost',0,2,2,2000)]}));
  assert.equal(result.totalPaid,1000);
  assert.equal(result.lpGain,500);
});

test('dano, perda de LP e halving não são pagamentos',()=>{
  const duel=makeDuel(0,3);
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:[
    event('damage',0,0,1,1000,'damage'),
    event('effect-loss',0,2,1,1000,'effect-loss'),
    event('halving',0,0,1,1000,'halving'),
    event('gain',0,2,1,1000,'gain')
  ]}));
  assert.equal(result.applied,true);
  assert.equal(result.totalPaid,0);
  assert.equal(result.lpGain,0);
  assert.equal(result.gainTeam,null);
});

test('a carta não precisa estar ativa quando os custos ocorreram, apenas na Standby atual',()=>{
  const duel=makeDuel(0,3);
  const result=resolveLifeAbsorbingMachine(duel,input({sourceFaceUp:true,paidEvents:[event('old-cost',0,0,1,1200)]}));
  assert.equal(result.lpGain,600);
});

test('fonte virada para baixo ou negada não recupera LP',()=>{
  const duel=makeDuel(0,3);
  const events=[event('cost',0,0,1,1000)];
  const faceDown=resolveLifeAbsorbingMachine(duel,input({sourceFaceUp:false,paidEvents:events}));
  const negated=resolveLifeAbsorbingMachine(duel,input({sourceNegated:true,paidEvents:events}));
  assert.equal(faceDown.reason,'source-not-face-up');
  assert.equal(negated.reason,'source-negated');
  assert.equal(faceDown.lpGain,0);
  assert.equal(negated.lpGain,0);
});

test('fora da janela de Standby não há recuperação',()=>{
  const duel=makeDuel(0,3);
  const result=resolveLifeAbsorbingMachine(duel,input({standbyWindow:false,paidEvents:[event('cost',0,0,1,1000)]}));
  assert.equal(result.reason,'not-standby-window');
  assert.equal(result.lpGain,0);
});

test('apenas a equipe ativa resolve a própria Standby',()=>{
  const duel=makeDuel(1,4);
  const wrong=resolveLifeAbsorbingMachine(duel,input({controllerTeam:0,paidEvents:[event('cost',0,0,2,1000)]}));
  const right=resolveLifeAbsorbingMachine(duel,input({controllerTeam:1,paidEvents:[event('cost',1,1,2,1000)]}));
  assert.equal(wrong.reason,'not-active-team');
  assert.equal(right.lpGain,500);
});

test('sem turno anterior da equipe não existe recuperação retroativa',()=>{
  const duel=makeDuel(0,1);
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('future-cost',0,0,1,1000)]}));
  assert.equal(result.reason,'no-previous-team-turn');
  assert.equal(result.lpGain,0);
});

test('duas cópias acumulam a recuperação, sem alterar o ledger',()=>{
  const duel=makeDuel(0,3);
  const events=[event('cost-a',0,0,1,501),event('cost-b',0,2,1,301)];
  const first=resolveLifeAbsorbingMachine(duel,input({sourceUid:'copy-a',paidEvents:events}));
  const second=resolveLifeAbsorbingMachine(duel,input({sourceUid:'copy-b',paidEvents:events}));
  assert.equal(first.lpGain,402);
  assert.equal(second.lpGain,402);
  assert.equal(first.sourceUid,'copy-a');
  assert.equal(second.sourceUid,'copy-b');
});

test('rejeita IDs duplicados, assento incompatível e valores inválidos',()=>{
  const duel=makeDuel(0,3);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('duplicate',0,0,1,500),event('duplicate',0,2,1,500)]})),/Evento de pagamento duplicado/);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('wrong-seat',0,1,1,500)]})),/não pertence à equipe/);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('zero',0,0,1,0)]})),/Valor de pagamento/);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('bad-turn',0,0,0,500)]})),/Turno do pagamento/);
});

test('rejeita tipo de evento desconhecido e ledger excessivo',()=>{
  const duel=makeDuel(0,3);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('unknown',0,0,1,500,'refund')]})),/Tipo de evento/);
  const tooMany=Array.from({length:257},(_,i)=>event('e-'+i,0,0,1,1));
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({paidEvents:tooMany})),/Ledger de pagamentos/);
});

test('adapter é puro: não altera LP, inventário ou dados privados dos quatro jogadores',()=>{
  const duel=makeDuel(0,3);
  const before=JSON.stringify(duel);
  const inventory=tagInventory(duel).map(card=>[card.uid,card.id]).sort();
  resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('cost',0,0,1,1000)]}));
  assert.equal(JSON.stringify(duel),before);
  assert.deepEqual(tagInventory(duel).map(card=>[card.uid,card.id]).sort(),inventory);
});


test('a mesma cópia não recupera LP duas vezes no mesmo evento de Standby',()=>{
  const duel=makeDuel(0,3);
  const paidEvents=[event('cost-once',0,0,1,1000)];
  const first=resolveLifeAbsorbingMachine(duel,input({paidEvents}));
  const replay=resolveLifeAbsorbingMachine(duel,input({paidEvents,resolvedReceiptIds:[first.receiptId]}));
  assert.equal(first.applied,true);
  assert.equal(first.lpGain,500);
  assert.equal(replay.applied,false);
  assert.equal(replay.reason,'already-resolved');
  assert.equal(replay.lpGain,0);
  assert.equal(replay.receiptId,first.receiptId);
});

test('duas cópias têm recibos distintos e podem acumular no mesmo Standby',()=>{
  const duel=makeDuel(0,3);
  const paidEvents=[event('cost-two-copies',0,0,1,800)];
  const first=resolveLifeAbsorbingMachine(duel,input({sourceUid:'copy-a',paidEvents}));
  const second=resolveLifeAbsorbingMachine(duel,input({sourceUid:'copy-b',paidEvents,resolvedReceiptIds:[first.receiptId]}));
  assert.notEqual(first.receiptId,second.receiptId);
  assert.equal(first.lpGain,400);
  assert.equal(second.lpGain,400);
});

test('não recupera custo pago no turno da equipe adversária nem em turno futuro',()=>{
  const duel=makeDuel(0,3);
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:[
    event('team-previous',0,0,1,500),
    event('opponent-turn',1,1,2,1000)
  ]}));
  assert.deepEqual(result.paymentEventIds,['team-previous']);
  assert.equal(result.lpGain,250);
});

test('rejeita recibos duplicados, IDs vazios e janelas sem identidade',()=>{
  const duel=makeDuel(0,3);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({resolvedReceiptIds:['same','same']})),/Recibo de Standby duplicado/);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({resolvedReceiptIds:['']})),/Recibo de Standby inválido/);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({standbyEventId:''})),/ID da janela de Standby/);
});

test('rejeita somas de custo que excedem o inteiro seguro',()=>{
  const duel=makeDuel(0,3);
  assert.throws(()=>resolveLifeAbsorbingMachine(duel,input({paidEvents:[
    event('huge-a',0,0,1,Number.MAX_SAFE_INTEGER),
    event('huge-b',0,2,1,1)
  ]})),/excede o limite seguro/);
});

test('a janela de Standby precisa estar na fase de resolução principal do host',()=>{
  const duel=makeDuel(0,3);
  duel.core.phase='battle';
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:[event('cost',0,0,1,1000)]}));
  assert.equal(result.applied,false);
  assert.equal(result.reason,'not-standby-window');
  assert.equal(result.lpGain,0);
});

test('um custo ímpar é recuperado separadamente e arredondado para cima',()=>{
  const duel=makeDuel(0,3);
  const result=resolveLifeAbsorbingMachine(duel,input({paidEvents:[
    event('odd-a',0,0,1,1),
    event('odd-b',0,2,1,3)
  ]}));
  assert.deepEqual(result.gainBreakdown.map(x=>x.amountRecovered),[1,2]);
  assert.equal(result.lpGain,3);
});
