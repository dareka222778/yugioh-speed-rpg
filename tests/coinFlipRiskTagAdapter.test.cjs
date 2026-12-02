const test = require('node:test');
const assert = require('node:assert/strict');
const {
  TIME_WIZARD_ID,
  JIRAI_GUMO_ID,
  SECOND_COIN_TOSS_ID,
  coinSideFromRoll,
  resolveTimeWizard,
  resolveJiraiGumoAttack,
  resolveSecondCoinToss
} = require('../dist/coinFlipRiskTagAdapter.js');
const {createTagDuel, tagNormalCardIds, tagInventory} = require('../dist/tagDuel.js');
const {rulesFor} = require('../dist/rulesProfile.js');

function makeDuel(first = 0) {
  const deck = tagNormalCardIds.slice(0, 20);
  assert.equal(deck.length, 20, 'o catálogo normal precisa fornecer o deck mínimo');
  const players = [0, 1, 2, 3].map(i => ({
    id: `m752-player-${i}`,
    name: `M752 Player ${i}`,
    cards: deck,
    extra: []
  }));
  return createTagDuel(players, {seed: 'm752-coin-flip', first, classic: true});
}

function monster(uid, controllerTeam, ownerSeat, faceUp, currentAtk, destroyable = true) {
  return {uid, controllerTeam, ownerSeat, faceUp, currentAtk, destroyable};
}

function timeWizardInput(overrides = {}) {
  return {
    controllerTeam: 0,
    sourceUid: 'time-wizard-source',
    sourceFaceUp: true,
    sourceNegated: false,
    coinCall: 'heads',
    coinResult: 'heads',
    monsters: [],
    ...overrides
  };
}

function jiraiInput(overrides = {}) {
  return {
    controllerTeam: 0,
    sourceUid: 'jirai-gumo-source',
    attackEventId: 'attack-1',
    attackDeclared: true,
    sourceFaceUp: true,
    sourceNegated: false,
    coinCall: 'heads',
    coinResult: 'heads',
    ...overrides
  };
}

test('M752 IDs permanecem separados e identificáveis', () => {
  assert.equal(TIME_WIZARD_ID, '71625222');
  assert.equal(JIRAI_GUMO_ID, '94773007');
});

test('o fixture clássico preserva 20–30 cartas, 3+3 zonas, Extra 5 e mão 6 no fim da End Phase', () => {
  const duel = makeDuel();
  const rules = rulesFor(duel.core);
  assert.equal(duel.mode, 'tag-classic');
  assert.equal(rules.mainDeckMin, 20);
  assert.equal(rules.mainDeckMax, 30);
  assert.equal(rules.monsterZones, 3);
  assert.equal(rules.spellTrapZones, 3);
  assert.equal(rules.extraDeckMax, 5);
  assert.equal(rules.handLimit, 6);
  assert.equal(rules.handCheck, 'end');
  assert.equal(duel.core.players.length, 2);
  assert.equal(duel.members.length, 4);
  assert.ok(duel.core.players.every(player => Object.prototype.hasOwnProperty.call(player, 'field')));
});

test('coinSideFromRoll usa o PRNG injetado sem Math.random', () => {
  assert.equal(coinSideFromRoll(0), 'heads');
  assert.equal(coinSideFromRoll(0.499999), 'heads');
  assert.equal(coinSideFromRoll(0.5), 'tails');
  assert.equal(coinSideFromRoll(0.999999), 'tails');
  for (const invalid of [-1, 1, 2, NaN, Infinity, -Infinity]) {
    assert.throws(() => coinSideFromRoll(invalid), /Sorteio determinístico/);
  }
});

test('Time Wizard: chamada correta destrói apenas monstros destruíveis da equipe adversária', () => {
  const duel = makeDuel();
  const board = [
    monster('own-a', 0, 0, true, 1500),
    monster('own-b', 0, 1, true, 1200),
    monster('enemy-a', 1, 2, true, 1800),
    monster('enemy-b', 1, 3, false, 900),
    monster('enemy-protected', 1, 1, true, 2500, false)
  ];
  const before = JSON.stringify(duel);
  const result = resolveTimeWizard(duel, timeWizardInput({monsters: board}));
  assert.equal(result.applied, true);
  assert.equal(result.calledCorrectly, true);
  assert.deepEqual(result.destroyed.map(x => x.uid), ['enemy-a', 'enemy-b']);
  assert.deepEqual(result.destroyed.map(x => x.ownerSeat), [2, 3]);
  assert.equal(result.damage, 0);
  assert.equal(result.damageTeam, null);
  assert.equal(JSON.stringify(duel), before);
});

test('Time Wizard: chamada errada destrói o próprio campo e causa metade do ATK face-up, arredondada para cima', () => {
  const duel = makeDuel();
  const board = [
    monster('own-odd-atk', 0, 0, true, 1801),
    monster('own-face-down', 0, 1, false, 3000),
    monster('own-second-face-up', 0, 2, true, 1200),
    monster('enemy-safe', 1, 3, true, 2600)
  ];
  const result = resolveTimeWizard(duel, timeWizardInput({coinResult: 'tails', monsters: board}));
  assert.equal(result.calledCorrectly, false);
  assert.deepEqual(result.destroyed.map(x => x.uid), ['own-odd-atk', 'own-face-down', 'own-second-face-up']);
  assert.equal(result.damage, 1501);
  assert.equal(result.damageTeam, 0);
  assert.equal(result.damageKind, 'effect-damage');
});

test('Time Wizard: face-down destruído não contribui com ATK para o dano', () => {
  const duel = makeDuel();
  const board = [
    monster('own-face-down', 0, 0, false, 3000),
    monster('enemy', 1, 2, true, 1000)
  ];
  const result = resolveTimeWizard(duel, timeWizardInput({coinResult: 'tails', monsters: board}));
  assert.deepEqual(result.destroyed.map(x => x.uid), ['own-face-down']);
  assert.equal(result.damage, 0);
  assert.equal(result.damageTeam, null);
});

test('Time Wizard: se nenhuma carta própria puder ser destruída, não há dano', () => {
  const duel = makeDuel();
  const board = [
    monster('own-protected-a', 0, 0, true, 2500, false),
    monster('own-protected-b', 0, 1, true, 1200, false),
    monster('enemy', 1, 2, true, 1800)
  ];
  const result = resolveTimeWizard(duel, timeWizardInput({coinResult: 'tails', monsters: board}));
  assert.deepEqual(result.destroyed, []);
  assert.equal(result.damage, 0);
  assert.equal(result.damageTeam, null);
});

test('Time Wizard: UID e proprietário físico são preservados quando o monstro roubado é destruído', () => {
  const duel = makeDuel();
  const board = [monster('stolen-by-team-1', 1, 0, true, 2100)];
  const result = resolveTimeWizard(duel, timeWizardInput({monsters: board}));
  assert.deepEqual(result.destroyed, [{
    uid: 'stolen-by-team-1',
    controllerTeam: 1,
    ownerSeat: 0,
    wasFaceUp: true
  }]);
});

test('Time Wizard: uma cópia já usada neste turno não pode ativar novamente', () => {
  const duel = makeDuel();
  const result = resolveTimeWizard(duel, timeWizardInput({effectUsedTurn: duel.core.turn, monsters: []}));
  assert.equal(result.applied, false);
  assert.equal(result.reason, 'once-per-turn-used');
  assert.equal(result.coinTossed, false);
});

test('Time Wizard: fonte virada para baixo ou negada não lança moeda', () => {
  const duel = makeDuel();
  const faceDown = resolveTimeWizard(duel, timeWizardInput({sourceFaceUp: false}));
  const negated = resolveTimeWizard(duel, timeWizardInput({sourceNegated: true}));
  assert.equal(faceDown.reason, 'source-not-face-up');
  assert.equal(negated.reason, 'source-negated');
  assert.equal(faceDown.coinTossed, false);
  assert.equal(negated.coinTossed, false);
});

test('Time Wizard: só a equipe ativa pode resolver a ignição na Main Phase', () => {
  const duel = makeDuel(1);
  const wrongTeam = resolveTimeWizard(duel, timeWizardInput({controllerTeam: 0}));
  const activeTeam = resolveTimeWizard(duel, timeWizardInput({controllerTeam: 1}));
  assert.equal(wrongTeam.reason, 'not-active-team');
  assert.equal(activeTeam.applied, true);
});

test('Time Wizard: rejeita quatro monstros na mesma equipe, UID duplicado e snapshot inválido', () => {
  const duel = makeDuel();
  const tooMany = [0, 1, 2, 3].map(i => monster(`too-many-${i}`, 0, i, true, 1000));
  assert.throws(() => resolveTimeWizard(duel, timeWizardInput({monsters: tooMany})), /três zonas/);
  assert.throws(() => resolveTimeWizard(duel, timeWizardInput({monsters: [
    monster('duplicate', 0, 0, true, 1000),
    monster('duplicate', 1, 1, true, 1000)
  ]})), /UID de monstro duplicado/);
  assert.throws(() => resolveTimeWizard(duel, timeWizardInput({monsters: [
    {uid:'bad-owner',controllerTeam:0,ownerSeat:4,faceUp:true,currentAtk:1000,destroyable:true}
  ]})), /Proprietário físico/);
  assert.throws(() => resolveTimeWizard(duel, timeWizardInput({monsters: [
    {uid:'bad-atk',controllerTeam:0,ownerSeat:0,faceUp:true,currentAtk:-1,destroyable:true}
  ]})), /Snapshot de combate/);
});

test('Jirai Gumo: chamada errada reduz pela metade os LP compartilhados sem ser dano', () => {
  const duel = makeDuel();
  const result = resolveJiraiGumoAttack(duel, jiraiInput({coinResult: 'tails'}));
  assert.equal(result.applied, true);
  assert.equal(result.lpBefore, 4000);
  assert.equal(result.lpAfter, 2000);
  assert.equal(result.lpLost, 2000);
  assert.equal(result.lossIsDamage, false);
  assert.equal(result.attackContinues, true);
});

test('Jirai Gumo: chamada correta mantém os LP', () => {
  const duel = makeDuel();
  const result = resolveJiraiGumoAttack(duel, jiraiInput());
  assert.equal(result.applied, true);
  assert.equal(result.lpAfter, 4000);
  assert.equal(result.lpLost, 0);
});

test('Jirai Gumo: halving de LP ímpar arredonda para cima', () => {
  const duel = makeDuel();
  duel.core.players[0].lp = 4001;
  const result = resolveJiraiGumoAttack(duel, jiraiInput({coinResult: 'tails'}));
  assert.equal(result.lpAfter, 2001);
  assert.equal(result.lpLost, 2000);
});

test('Jirai Gumo: com 1 LP, metade arredondada para cima mantém 1 LP', () => {
  const duel = makeDuel();
  duel.core.players[0].lp = 1;
  const result = resolveJiraiGumoAttack(duel, jiraiInput({coinResult: 'tails'}));
  assert.equal(result.lpAfter, 1);
  assert.equal(result.lpLost, 0);
});

test('Jirai Gumo: aplica a perda à equipe ativa, não à equipe adversária', () => {
  const duel = makeDuel(1);
  const beforeTeam0 = duel.core.players[0].lp;
  const result = resolveJiraiGumoAttack(duel, jiraiInput({controllerTeam: 1, coinResult: 'tails'}));
  assert.equal(result.lpBefore, duel.core.players[1].lp);
  assert.equal(result.lpAfter, 2000);
  assert.equal(duel.core.players[0].lp, beforeTeam0);
});

test('Jirai Gumo: replay e evento já resolvido não lançam a moeda novamente', () => {
  const duel = makeDuel();
  const replay = resolveJiraiGumoAttack(duel, jiraiInput({replay: true, coinCall: undefined, coinResult: undefined}));
  const duplicate = resolveJiraiGumoAttack(duel, jiraiInput({resolvedAttackEventIds: ['attack-1'], coinCall: undefined, coinResult: undefined}));
  assert.equal(replay.reason, 'replay-no-reroll');
  assert.equal(duplicate.reason, 'already-resolved');
  assert.equal(replay.coinTossed, false);
  assert.equal(duplicate.coinTossed, false);
});

test('Jirai Gumo: fonte negada, face-down ou sem declaração não aplica o efeito', () => {
  const duel = makeDuel();
  const negated = resolveJiraiGumoAttack(duel, jiraiInput({sourceNegated: true, coinCall: undefined, coinResult: undefined}));
  const faceDown = resolveJiraiGumoAttack(duel, jiraiInput({sourceFaceUp: false, coinCall: undefined, coinResult: undefined}));
  const noAttack = resolveJiraiGumoAttack(duel, jiraiInput({attackDeclared: false, coinCall: undefined, coinResult: undefined}));
  assert.equal(negated.reason, 'source-negated');
  assert.equal(faceDown.reason, 'source-not-face-up');
  assert.equal(noAttack.reason, 'attack-not-declared');
});

test('Jirai Gumo: uma equipe inativa não resolve a moeda de ataque', () => {
  const duel = makeDuel(1);
  const result = resolveJiraiGumoAttack(duel, jiraiInput({controllerTeam: 0, coinCall: undefined, coinResult: undefined}));
  assert.equal(result.reason, 'not-active-team');
});

test('os adapters são puros e não concedem, removem ou duplicam cartas', () => {
  const duel = makeDuel();
  const before = tagInventory(duel).map(card => [card.uid, card.id]).sort();
  const serialized = JSON.stringify(duel);
  resolveTimeWizard(duel, timeWizardInput({coinResult: 'tails', monsters: [monster('own', 0, 0, true, 1800)]}));
  resolveJiraiGumoAttack(duel, jiraiInput({coinResult: 'tails'}));
  assert.equal(JSON.stringify(duel), serialized);
  assert.deepEqual(tagInventory(duel).map(card => [card.uid, card.id]).sort(), before);
});

function secondCoinInput(overrides = {}) {
  return {
    controllerTeam: 0,
    coinEventTeam: 0,
    sourceUid: 'second-coin-toss-source',
    sourceFaceUp: true,
    sourceNegated: false,
    coinEventId: 'coin-event-1',
    originalResults: ['heads'],
    rerollResults: ['tails'],
    chooseReroll: true,
    ...overrides
  };
}

test('Second Coin Toss: ID correto e CID oficial permanecem separados do catálogo', () => {
  assert.equal(SECOND_COIN_TOSS_ID, '36562627');
});

test('Second Coin Toss: pode substituir um resultado usando o novo resultado injetado', () => {
  const duel = makeDuel();
  const result = resolveSecondCoinToss(duel, secondCoinInput());
  assert.equal(result.applied, true);
  assert.equal(result.reason, 'rerolled');
  assert.deepEqual(result.originalResults, ['heads']);
  assert.deepEqual(result.finalResults, ['tails']);
  assert.equal(result.usedTurn, duel.core.turn);
});

test('Second Coin Toss: repete todos os resultados de um evento com várias moedas', () => {
  const duel = makeDuel();
  const result = resolveSecondCoinToss(duel, secondCoinInput({
    originalResults: ['heads','tails','heads','tails'],
    rerollResults: ['tails','tails','tails','heads']
  }));
  assert.deepEqual(result.finalResults, ['tails','tails','tails','heads']);
  assert.equal(result.finalResults.length, 4);
});

test('Second Coin Toss: recusar a repetição mantém os resultados e não consome o turno', () => {
  const duel = makeDuel();
  const result = resolveSecondCoinToss(duel, secondCoinInput({chooseReroll:false}));
  assert.equal(result.applied, false);
  assert.equal(result.reason, 'declined');
  assert.deepEqual(result.finalResults, ['heads']);
  assert.equal(result.usedTurn, null);
});

test('Second Coin Toss: só repete a moeda da própria equipe', () => {
  const duel = makeDuel();
  const result = resolveSecondCoinToss(duel, secondCoinInput({coinEventTeam:1}));
  assert.equal(result.applied, false);
  assert.equal(result.reason, 'not-own-coin-toss');
  assert.deepEqual(result.finalResults, ['heads']);
});

test('Second Coin Toss: uma carta já usada no turno não repete novamente', () => {
  const duel = makeDuel();
  const result = resolveSecondCoinToss(duel, secondCoinInput({effectUsedTurn:duel.core.turn}));
  assert.equal(result.applied, false);
  assert.equal(result.reason, 'once-per-turn-used');
});

test('Second Coin Toss: fonte virada para baixo ou negada não altera o resultado', () => {
  const duel = makeDuel();
  const faceDown = resolveSecondCoinToss(duel, secondCoinInput({sourceFaceUp:false}));
  const negated = resolveSecondCoinToss(duel, secondCoinInput({sourceNegated:true}));
  assert.equal(faceDown.reason, 'source-not-face-up');
  assert.equal(negated.reason, 'source-negated');
  assert.deepEqual(faceDown.finalResults, ['heads']);
  assert.deepEqual(negated.finalResults, ['heads']);
});

test('Second Coin Toss: replay e evento duplicado não repetem a moeda', () => {
  const duel = makeDuel();
  const replay = resolveSecondCoinToss(duel, secondCoinInput({replay:true}));
  const duplicate = resolveSecondCoinToss(duel, secondCoinInput({resolvedCoinEventIds:['coin-event-1']}));
  assert.equal(replay.reason, 'replay-no-reroll');
  assert.equal(duplicate.reason, 'already-resolved');
  assert.deepEqual(replay.finalResults, ['heads']);
  assert.deepEqual(duplicate.finalResults, ['heads']);
});

test('Second Coin Toss: equipe inativa não pode aplicar a repetição', () => {
  const duel = makeDuel(1);
  const result = resolveSecondCoinToss(duel, secondCoinInput({controllerTeam:0,coinEventTeam:0}));
  assert.equal(result.reason, 'not-active-team');
});

test('Second Coin Toss: rejeita contagem diferente e resultados inválidos', () => {
  const duel = makeDuel();
  assert.throws(() => resolveSecondCoinToss(duel, secondCoinInput({rerollResults:['tails','heads']})), /substituir todos/);
  assert.throws(() => resolveSecondCoinToss(duel, secondCoinInput({originalResults:[]})), /Resultados originais/);
  assert.throws(() => resolveSecondCoinToss(duel, secondCoinInput({originalResults:['up']})), /Resultado de moeda/);
});

test('Second Coin Toss: todos os adapters preservam o estado e o inventário', () => {
  const duel = makeDuel();
  const before = JSON.stringify(duel);
  const inventory = tagInventory(duel).map(card => [card.uid, card.id]).sort();
  resolveSecondCoinToss(duel, secondCoinInput());
  assert.equal(JSON.stringify(duel), before);
  assert.deepEqual(tagInventory(duel).map(card => [card.uid, card.id]).sort(), inventory);
});
