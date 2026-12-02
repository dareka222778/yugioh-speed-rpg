import {assertTagDuel, type TagDuel} from './tagDuel';
import {rulesFor} from './rulesProfile';

export const LIFE_ABSORBING_MACHINE_ID = '14318794';
export type TeamIndex = 0 | 1;
export type PhysicalSeat = 0 | 1 | 2 | 3;
export type PaidLpEventKind = 'cost' | 'damage' | 'effect-loss' | 'halving' | 'gain';

export interface PaidLpEvent {
  eventId: string;
  team: TeamIndex;
  seat: PhysicalSeat;
  turn: number;
  amount: number;
  kind: PaidLpEventKind;
}

export interface LifeAbsorbingMachineInput {
  controllerTeam: TeamIndex;
  sourceUid: string;
  sourceFaceUp: boolean;
  sourceNegated: boolean;
  standbyWindow: boolean;
  standbyEventId: string;
  resolvedReceiptIds: readonly string[];
  paidEvents: readonly PaidLpEvent[];
}

export interface LifeAbsorbingMachineGain {
  eventId: string;
  amountPaid: number;
  amountRecovered: number;
}

export interface LifeAbsorbingMachineResolution {
  applied: boolean;
  reason: 'resolved' | 'source-not-face-up' | 'source-negated' | 'not-standby-window' | 'not-active-team' | 'no-previous-team-turn' | 'already-resolved';
  cardId: typeof LIFE_ABSORBING_MACHINE_ID;
  sourceUid: string;
  controllerTeam: TeamIndex;
  previousTeamTurn: number;
  receiptId: string;
  paymentEventIds: string[];
  totalPaid: number;
  gainBreakdown: LifeAbsorbingMachineGain[];
  lpGain: number;
  gainTeam: TeamIndex | null;
}

function assertTeam(team: number): asserts team is TeamIndex {
  if (team !== 0 && team !== 1) throw new Error('Equipe 2v2 inválida.');
}

function assertClassicTagDuel(duel: TagDuel): void {
  assertTagDuel(duel);
  if (duel.mode !== 'tag-classic') throw new Error('O adapter exige duelo 2v2 clássico.');
  const rules = rulesFor(duel.core);
  if (
    rules.mainDeckMin !== 20 || rules.mainDeckMax !== 30 ||
    rules.extraDeckMax !== 5 || rules.monsterZones !== 3 ||
    rules.spellTrapZones !== 3 || rules.handLimit !== 6 ||
    rules.handCheck !== 'end' ||
    duel.core.players.some(player => !Array.isArray(player.backrow) || !Object.prototype.hasOwnProperty.call(player, 'field'))
  ) throw new Error('Perfil de regras incompatível com o proprietário.');
}

function validatePaidEvents(duel: TagDuel, events: readonly PaidLpEvent[]): void {
  if (!Array.isArray(events) || events.length > 256) throw new Error('Ledger de pagamentos inválido.');
  const ids = new Set<string>();
  for (const event of events) {
    if (!event || typeof event !== 'object' || typeof event.eventId !== 'string' || !event.eventId.trim() || event.eventId.length > 128) {
      throw new Error('ID de pagamento inválido.');
    }
    if (ids.has(event.eventId)) throw new Error('Evento de pagamento duplicado.');
    ids.add(event.eventId);
    assertTeam(event.team);
    if (!Number.isSafeInteger(event.seat) || event.seat < 0 || event.seat > 3 || duel.members[event.seat]?.team !== event.team) {
      throw new Error('Assento pagador não pertence à equipe registrada.');
    }
    if (!Number.isSafeInteger(event.turn) || event.turn < 1 || event.turn >= duel.core.turn) {
      throw new Error('Turno do pagamento inválido.');
    }
    if (!Number.isSafeInteger(event.amount) || event.amount <= 0) throw new Error('Valor de pagamento inválido.');
    if (!['cost', 'damage', 'effect-loss', 'halving', 'gain'].includes(event.kind)) {
      throw new Error('Tipo de evento de LP inválido.');
    }
  }
}

function validateReceipts(receipts: readonly string[]): void {
  if (!Array.isArray(receipts) || receipts.length > 4096) throw new Error('Histórico de recibos inválido.');
  const seen = new Set<string>();
  for (const receipt of receipts) {
    if (typeof receipt !== 'string' || !receipt.trim() || receipt.length > 256) throw new Error('Recibo de Standby inválido.');
    if (seen.has(receipt)) throw new Error('Recibo de Standby duplicado.');
    seen.add(receipt);
  }
}

/**
 * Plans Life Absorbing Machine's Standby recovery for the team's previous turn.
 * Teams alternate in TagDuel, so the previous turn of the same team is turn-2.
 * Only LP costs count; damage and other LP loss do not. Each cost is halved
 * separately, matching the published card FAQ. The adapter never mutates LP,
 * player data, card zones, or inventory.
 *
 * The host supplies a stable Standby event ID and persists receiptId after
 * applying the returned gain. Including sourceUid makes multiple copies stack
 * while preventing a replay from applying the same copy twice in one window.
 */
export function resolveLifeAbsorbingMachine(duel: TagDuel, input: LifeAbsorbingMachineInput): LifeAbsorbingMachineResolution {
  assertClassicTagDuel(duel);
  assertTeam(input.controllerTeam);
  if (typeof input.sourceUid !== 'string' || !input.sourceUid.trim() || input.sourceUid.length > 128) {
    throw new Error('UID da fonte inválido.');
  }
  if (
    typeof input.sourceFaceUp !== 'boolean' ||
    typeof input.sourceNegated !== 'boolean' ||
    typeof input.standbyWindow !== 'boolean'
  ) throw new Error('Estado da fonte ou da janela de Standby inválido.');
  if (typeof input.standbyEventId !== 'string' || !input.standbyEventId.trim() || input.standbyEventId.length > 128) {
    throw new Error('ID da janela de Standby inválido.');
  }
  validateReceipts(input.resolvedReceiptIds);
  validatePaidEvents(duel, input.paidEvents);

  const previousTeamTurn = duel.core.turn - 2;
  const receiptId = JSON.stringify([input.standbyEventId, input.sourceUid]);
  const base = {
    cardId: LIFE_ABSORBING_MACHINE_ID,
    sourceUid: input.sourceUid,
    controllerTeam: input.controllerTeam,
    previousTeamTurn,
    receiptId
  } as const;

  let reason: LifeAbsorbingMachineResolution['reason'] | null = null;
  if (!input.sourceFaceUp) reason = 'source-not-face-up';
  else if (input.sourceNegated) reason = 'source-negated';
  else if (!input.standbyWindow || duel.core.phase !== 'main') reason = 'not-standby-window';
  else if (duel.core.current !== input.controllerTeam) reason = 'not-active-team';
  else if (previousTeamTurn < 1) reason = 'no-previous-team-turn';
  else if (input.resolvedReceiptIds.includes(receiptId)) reason = 'already-resolved';

  if (reason) {
    return {
      ...base,
      applied: false,
      reason,
      paymentEventIds: [],
      totalPaid: 0,
      gainBreakdown: [],
      lpGain: 0,
      gainTeam: null
    };
  }

  const costs = input.paidEvents.filter(event =>
    event.team === input.controllerTeam &&
    event.turn === previousTeamTurn &&
    event.kind === 'cost'
  );
  const totalPaid = costs.reduce((sum, event) => {
    const next = sum + event.amount;
    if (!Number.isSafeInteger(next)) throw new Error('Total de custos de LP excede o limite seguro.');
    return next;
  }, 0);
  const gainBreakdown = costs.map(event => ({
    eventId: event.eventId,
    amountPaid: event.amount,
    amountRecovered: Math.ceil(event.amount / 2)
  }));
  const lpGain = gainBreakdown.reduce((sum, event) => {
    const next = sum + event.amountRecovered;
    if (!Number.isSafeInteger(next)) throw new Error('Recuperação de LP excede o limite seguro.');
    return next;
  }, 0);

  return {
    ...base,
    applied: true,
    reason: 'resolved',
    paymentEventIds: costs.map(event => event.eventId),
    totalPaid,
    gainBreakdown,
    lpGain,
    gainTeam: lpGain > 0 ? input.controllerTeam : null
  };
}
