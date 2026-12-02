import {assertTagDuel, type TagDuel} from './tagDuel';
import {rulesFor} from './rulesProfile';

export const TIME_WIZARD_ID = '71625222';
export const JIRAI_GUMO_ID = '94773007';
export const SECOND_COIN_TOSS_ID = '36562627';
export const COIN_FLIP_RISK_CARD_IDS = Object.freeze([TIME_WIZARD_ID, JIRAI_GUMO_ID, SECOND_COIN_TOSS_ID] as const);

export type CoinSide = 'heads' | 'tails';
export type TeamIndex = 0 | 1;
export type PhysicalSeat = 0 | 1 | 2 | 3;

export interface FieldMonsterSnapshot {
  uid: string;
  controllerTeam: TeamIndex;
  ownerSeat: PhysicalSeat;
  faceUp: boolean;
  currentAtk: number;
  destroyable: boolean;
}

export interface DestroyedMonsterRef {
  uid: string;
  controllerTeam: TeamIndex;
  ownerSeat: PhysicalSeat;
  wasFaceUp: boolean;
}

export interface TimeWizardInput {
  controllerTeam: TeamIndex;
  sourceUid: string;
  sourceFaceUp: boolean;
  sourceNegated: boolean;
  effectUsedTurn?: number;
  coinCall: CoinSide;
  coinResult: CoinSide;
  monsters: readonly FieldMonsterSnapshot[];
}

export interface TimeWizardResolution {
  applied: boolean;
  reason: 'resolved' | 'source-not-face-up' | 'source-negated' | 'not-main-phase' | 'not-active-team' | 'once-per-turn-used';
  cardId: typeof TIME_WIZARD_ID;
  sourceUid: string;
  controllerTeam: TeamIndex;
  coinTossed: boolean;
  coinCall: CoinSide | null;
  coinResult: CoinSide | null;
  calledCorrectly: boolean | null;
  destroyed: DestroyedMonsterRef[];
  damageTeam: TeamIndex | null;
  damage: number;
  damageKind: 'effect-damage' | null;
  turn: number;
}

export interface JiraiGumoInput {
  controllerTeam: TeamIndex;
  sourceUid: string;
  attackEventId: string;
  attackDeclared: boolean;
  sourceFaceUp: boolean;
  sourceNegated: boolean;
  coinCall?: CoinSide;
  coinResult?: CoinSide;
  replay?: boolean;
  resolvedAttackEventIds?: readonly string[];
}

export interface JiraiGumoResolution {
  applied: boolean;
  reason: 'resolved' | 'attack-not-declared' | 'source-not-face-up' | 'source-negated' | 'not-active-team' | 'replay-no-reroll' | 'already-resolved';
  cardId: typeof JIRAI_GUMO_ID;
  sourceUid: string;
  attackEventId: string;
  controllerTeam: TeamIndex;
  coinTossed: boolean;
  coinCall: CoinSide | null;
  coinResult: CoinSide | null;
  calledCorrectly: boolean | null;
  lpBefore: number;
  lpAfter: number;
  lpLost: number;
  lossIsDamage: false;
  attackContinues: true;
}

function assertTeam(team: number): asserts team is TeamIndex {
  if (team !== 0 && team !== 1) throw new Error('Equipe 2v2 inválida.');
}

function assertCoinSide(side: unknown): asserts side is CoinSide {
  if (side !== 'heads' && side !== 'tails') throw new Error('Resultado de moeda inválido.');
}

function assertClassicTagDuel(duel: TagDuel): void {
  assertTagDuel(duel);
  if (duel.mode !== 'tag-classic') throw new Error('O adapter exige duelo 2v2 clássico.');
  const rules = rulesFor(duel.core);
  if (
    rules.mainDeckMin !== 20 ||
    rules.mainDeckMax !== 30 ||
    rules.extraDeckMax !== 5 ||
    rules.monsterZones !== 3 ||
    rules.spellTrapZones !== 3 ||
    rules.handLimit !== 6 ||
    rules.handCheck !== 'end' ||
    duel.core.players.some(player => !Array.isArray(player.backrow) || !Object.prototype.hasOwnProperty.call(player, 'field'))
  ) {
    throw new Error('Perfil de regras incompatível com o proprietário.');
  }
}

function assertSource(sourceUid: string, sourceFaceUp: boolean, sourceNegated: boolean): void {
  if (typeof sourceUid !== 'string' || !sourceUid.trim()) throw new Error('UID da fonte inválido.');
  if (typeof sourceFaceUp !== 'boolean' || typeof sourceNegated !== 'boolean') {
    throw new Error('Estado da fonte inválido.');
  }
}

function validateFieldMonsters(duel: TagDuel, monsters: readonly FieldMonsterSnapshot[]): void {
  if (!Array.isArray(monsters)) throw new Error('Snapshot do campo inválido.');
  const seen = new Set<string>();
  const counts = [0, 0];
  for (const monster of monsters) {
    if (!monster || typeof monster !== 'object' || typeof monster.uid !== 'string' || !monster.uid.trim()) {
      throw new Error('Identidade de monstro inválida.');
    }
    assertTeam(monster.controllerTeam);
    if (!Number.isSafeInteger(monster.ownerSeat) || monster.ownerSeat < 0 || monster.ownerSeat > 3 || !duel.members[monster.ownerSeat]) {
      throw new Error('Proprietário físico inválido.');
    }
    if (
      typeof monster.faceUp !== 'boolean' ||
      typeof monster.destroyable !== 'boolean' ||
      !Number.isSafeInteger(monster.currentAtk) ||
      monster.currentAtk < 0
    ) {
      throw new Error('Snapshot de combate inválido.');
    }
    if (seen.has(monster.uid)) throw new Error('UID de monstro duplicado no campo.');
    seen.add(monster.uid);
    counts[monster.controllerTeam] += 1;
    if (counts[monster.controllerTeam] > 3) throw new Error('Equipe excede as três zonas de Monstro.');
  }
}

/** Maps a value from the duel's seeded PRNG to a fair, reproducible coin side. */
export function coinSideFromRoll(roll: number): CoinSide {
  if (!Number.isFinite(roll) || roll < 0 || roll >= 1) throw new Error('Sorteio determinístico fora do intervalo [0, 1).');
  return roll < 0.5 ? 'heads' : 'tails';
}

/**
 * Plans Time Wizard's once-per-turn Main Phase effect.
 * The caller supplies the coin result from the duel's seeded PRNG and a
 * field snapshot after applying existing destruction protections. This
 * adapter never mutates the duel or moves physical cards.
 */
export function resolveTimeWizard(duel: TagDuel, input: TimeWizardInput): TimeWizardResolution {
  assertClassicTagDuel(duel);
  assertTeam(input.controllerTeam);
  assertSource(input.sourceUid, input.sourceFaceUp, input.sourceNegated);
  assertCoinSide(input.coinCall);
  assertCoinSide(input.coinResult);
  validateFieldMonsters(duel, input.monsters);
  if (input.effectUsedTurn !== undefined && (!Number.isSafeInteger(input.effectUsedTurn) || input.effectUsedTurn < 0)) {
    throw new Error('Marcador de uso por turno inválido.');
  }

  const base = {
    cardId: TIME_WIZARD_ID,
    sourceUid: input.sourceUid,
    controllerTeam: input.controllerTeam,
    turn: duel.core.turn
  } as const;
  const unavailable = !input.sourceFaceUp
    ? 'source-not-face-up'
    : input.sourceNegated
      ? 'source-negated'
      : duel.core.phase !== 'main'
        ? 'not-main-phase'
        : duel.core.current !== input.controllerTeam
          ? 'not-active-team'
          : input.effectUsedTurn === duel.core.turn
            ? 'once-per-turn-used'
            : null;

  if (unavailable) {
    return {
      ...base, applied: false, reason: unavailable, coinTossed: false,
      coinCall: null, coinResult: null, calledCorrectly: null,
      destroyed: [], damageTeam: null, damage: 0, damageKind: null
    };
  }

  const calledCorrectly = input.coinCall === input.coinResult;
  const affectedTeam: TeamIndex = calledCorrectly ? (1 - input.controllerTeam) as TeamIndex : input.controllerTeam;
  const destroyed = input.monsters
    .filter(monster => monster.controllerTeam === affectedTeam && monster.destroyable)
    .map(monster => ({
      uid: monster.uid,
      controllerTeam: monster.controllerTeam,
      ownerSeat: monster.ownerSeat,
      wasFaceUp: monster.faceUp
    }));
  const totalFaceUpAtk = input.monsters
    .filter(monster => monster.controllerTeam === affectedTeam && monster.destroyable && monster.faceUp)
    .reduce((sum, monster) => sum + monster.currentAtk, 0);
  const damage = !calledCorrectly && destroyed.length > 0 ? Math.ceil(totalFaceUpAtk / 2) : 0;

  return {
    ...base, applied: true, reason: 'resolved', coinTossed: true,
    coinCall: input.coinCall, coinResult: input.coinResult, calledCorrectly,
    destroyed, damageTeam: damage > 0 ? input.controllerTeam : null,
    damage, damageKind: damage > 0 ? 'effect-damage' : null
  };
}

/**
 * Resolves Jirai Gumo's attack-declaration coin effect.
 * Halving LP is not damage and rounds up; the attack continues after the
 * halving. A replay or duplicate event ID never rolls or halves twice.
 */
export function resolveJiraiGumoAttack(duel: TagDuel, input: JiraiGumoInput): JiraiGumoResolution {
  assertClassicTagDuel(duel);
  assertTeam(input.controllerTeam);
  assertSource(input.sourceUid, input.sourceFaceUp, input.sourceNegated);
  if (typeof input.attackEventId !== 'string' || !input.attackEventId.trim()) throw new Error('ID de declaração de ataque inválido.');
  if (typeof input.attackDeclared !== 'boolean') throw new Error('Estado da declaração de ataque inválido.');
  if (input.replay !== undefined && typeof input.replay !== 'boolean') throw new Error('Marcador de replay inválido.');
  if (input.resolvedAttackEventIds !== undefined && (!Array.isArray(input.resolvedAttackEventIds) || input.resolvedAttackEventIds.some(id => typeof id !== 'string'))) {
    throw new Error('Histórico de ataques resolvidos inválido.');
  }

  const lpBefore = duel.core.players[input.controllerTeam].lp;
  const base = {
    cardId: JIRAI_GUMO_ID,
    sourceUid: input.sourceUid,
    attackEventId: input.attackEventId,
    controllerTeam: input.controllerTeam,
    lpBefore,
    lpAfter: lpBefore,
    lpLost: 0,
    lossIsDamage: false as const,
    attackContinues: true as const
  } as const;
  let reason: JiraiGumoResolution['reason'] | null = null;
  if (!input.attackDeclared) reason = 'attack-not-declared';
  else if (!input.sourceFaceUp) reason = 'source-not-face-up';
  else if (input.sourceNegated) reason = 'source-negated';
  else if (duel.core.current !== input.controllerTeam) reason = 'not-active-team';
  else if (input.replay) reason = 'replay-no-reroll';
  else if (input.resolvedAttackEventIds?.includes(input.attackEventId)) reason = 'already-resolved';

  if (reason) {
    return {
      ...base, applied: false, reason, coinTossed: false,
      coinCall: null, coinResult: null, calledCorrectly: null
    };
  }

  assertCoinSide(input.coinCall);
  assertCoinSide(input.coinResult);
  const calledCorrectly = input.coinCall === input.coinResult;
  const lpAfter = calledCorrectly ? lpBefore : Math.ceil(lpBefore / 2);
  return {
    ...base, applied: true, reason: 'resolved', coinTossed: true,
    coinCall: input.coinCall, coinResult: input.coinResult, calledCorrectly,
    lpAfter, lpLost: lpBefore - lpAfter
  };
}

export interface SecondCoinTossInput {
  controllerTeam: TeamIndex;
  coinEventTeam: TeamIndex;
  sourceUid: string;
  sourceFaceUp: boolean;
  sourceNegated: boolean;
  effectUsedTurn?: number;
  coinEventId: string;
  originalResults: readonly CoinSide[];
  rerollResults?: readonly CoinSide[];
  chooseReroll: boolean;
  replay?: boolean;
  resolvedCoinEventIds?: readonly string[];
}

export interface SecondCoinTossResolution {
  applied: boolean;
  reason: 'rerolled' | 'declined' | 'source-not-face-up' | 'source-negated' | 'not-own-coin-toss' | 'not-active-team' | 'once-per-turn-used' | 'replay-no-reroll' | 'already-resolved';
  cardId: typeof SECOND_COIN_TOSS_ID;
  sourceUid: string;
  coinEventId: string;
  controllerTeam: TeamIndex;
  originalResults: CoinSide[];
  finalResults: CoinSide[];
  coinTossed: boolean;
  usedTurn: number | null;
}

/**
 * Applies Second Coin Toss to the controller team's own coin-toss event.
 * Every coin in a multi-flip event is replaced together; the caller supplies
 * reroll results from the same seeded duel PRNG. No random source or game
 * inventory is touched here.
 */
export function resolveSecondCoinToss(duel: TagDuel, input: SecondCoinTossInput): SecondCoinTossResolution {
  assertClassicTagDuel(duel);
  assertTeam(input.controllerTeam);
  assertTeam(input.coinEventTeam);
  assertSource(input.sourceUid, input.sourceFaceUp, input.sourceNegated);
  if (typeof input.coinEventId !== 'string' || !input.coinEventId.trim()) throw new Error('ID de evento de moeda inválido.');
  if (typeof input.chooseReroll !== 'boolean') throw new Error('Escolha de repetição inválida.');
  if (input.replay !== undefined && typeof input.replay !== 'boolean') throw new Error('Marcador de replay inválido.');
  if (!Array.isArray(input.originalResults) || input.originalResults.length < 1 || input.originalResults.length > 32) {
    throw new Error('Resultados originais de moeda inválidos.');
  }
  input.originalResults.forEach(assertCoinSide);
  if (input.rerollResults !== undefined) {
    if (!Array.isArray(input.rerollResults)) throw new Error('Resultados repetidos inválidos.');
    input.rerollResults.forEach(assertCoinSide);
  }
  if (input.effectUsedTurn !== undefined && (!Number.isSafeInteger(input.effectUsedTurn) || input.effectUsedTurn < 0)) {
    throw new Error('Marcador de uso por turno inválido.');
  }
  if (input.resolvedCoinEventIds !== undefined && (!Array.isArray(input.resolvedCoinEventIds) || input.resolvedCoinEventIds.some(id => typeof id !== 'string'))) {
    throw new Error('Histórico de eventos de moeda inválido.');
  }

  const originalResults = [...input.originalResults];
  const base = {
    cardId: SECOND_COIN_TOSS_ID,
    sourceUid: input.sourceUid,
    coinEventId: input.coinEventId,
    controllerTeam: input.controllerTeam,
    originalResults,
    finalResults: originalResults,
    coinTossed: false,
    usedTurn: null
  } as const;
  let reason: SecondCoinTossResolution['reason'] | null = null;
  if (!input.sourceFaceUp) reason = 'source-not-face-up';
  else if (input.sourceNegated) reason = 'source-negated';
  else if (input.controllerTeam !== input.coinEventTeam) reason = 'not-own-coin-toss';
  else if (duel.core.current !== input.coinEventTeam) reason = 'not-active-team';
  else if (input.effectUsedTurn === duel.core.turn) reason = 'once-per-turn-used';
  else if (input.replay) reason = 'replay-no-reroll';
  else if (input.resolvedCoinEventIds?.includes(input.coinEventId)) reason = 'already-resolved';
  else if (!input.chooseReroll) reason = 'declined';

  if (reason) return {...base, applied:false, reason};
  if (!input.rerollResults || input.rerollResults.length !== input.originalResults.length) {
    throw new Error('A repetição precisa substituir todos os resultados originais.');
  }

  return {
    ...base,
    applied:true,
    reason:'rerolled',
    finalResults:[...input.rerollResults],
    coinTossed:true,
    usedTurn:duel.core.turn
  };
}
