import type {Backrow} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';

export const SWORDS_OF_REVEALING_LIGHT_ID='72302403';
export const NIGHTMARES_STEELCAGE_ID='58775978';
type Team=0|1;
type Seat=0|1|2|3;
type LockKind='swords'|'steelcage';

export type TurnCountAttackLockOptions={
 swordsCardId?:string;
 steelcageCardId?:string;
 /** The host records the actual activation turn by physical source UID. */
 activationTurns?:Readonly<Record<string,number>>;
 /** Normally the active team that controls the activated Spell. */
 activationTeams?:Readonly<Record<string,Team>>;
 /** The host supplies negation state; this adapter never guesses chain negation. */
 negatedSourceUids?:readonly string[];
 /** The host calls this at the relevant End Phase before destroying expired sources. */
 atEndPhase?:boolean;
};
export type AttackLockSourceState={
 uid:string;
 kind:LockKind;
 activationTeam:Team;
 activationTurn:number;
 expiryTurn:number;
 opponentTurnsElapsed:number;
 remainingOpponentTurns:number;
 expiresAtCurrentEndPhase:boolean;
};
export type AttackLockDecision={
 allowed:boolean;
 reason:'no-active-source'|'swords-of-revealing-light'|'nightmares-steelcage';
 sourceUids:string[];
 expiredSourceUids:string[];
 sourceStates:AttackLockSourceState[];
};

function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function assertTeam(value:number):asserts value is Team{
 if(value!==0&&value!==1)throw new Error('Equipe física inválida para o adapter de bloqueio de ataques.');
}
function assertPasscode(value:string):void{
 if(typeof value!=='string'||!/^\d{8}$/.test(value))throw new Error('Passcode inválido para o adapter de bloqueio de ataques.');
}
function assertClassic(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico.');
 assertTagDuel(duel);
}
export function assertTurnCountAttackLockRules(duel:TagDuel):void{
 assertClassic(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5)throw new Error('O adapter exige Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra Deck 5.');
 const extraUids=new Set<string>();
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const seat=physicalSeat(card.uid);
  if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
  const metadata=getDuelCard(card.id);
  if(!metadata)throw new Error('Carta física sem metadados habilitados: '+card.id);
  if(extraUids.has(card.uid)||metadata.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 for(const team of [0,1] as const){
  const player=duel.core.players[team];
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Limite de três Monster Zones excedido.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Limite de três Spell/Trap Zones excedido.');
 }
 // The Field Zone is independent of the three Spell/Trap Zones.
}

/** Maps a global turn number to its team. Team seats rotate independently of turns. */
function teamAtTurn(duel:TagDuel,turn:number):Team{
 const offset=duel.core.turn-turn;
 return (((duel.core.current-offset)%2+2)%2) as Team;
}
function nthOpponentTurn(duel:TagDuel,activationTurn:number,activationTeam:Team,ordinal:number):number{
 let seen=0;
 for(let turn=activationTurn+1;turn<=activationTurn+ordinal*2+1;turn++){
  if(teamAtTurn(duel,turn)!==activationTeam){
   seen++;
   if(seen===ordinal)return turn;
  }
 }
 throw new Error('Não foi possível calcular a duração em turnos adversários.');
}
function elapsedOpponentTurns(duel:TagDuel,activationTurn:number,activationTeam:Team):number{
 let elapsed=0;
 for(let turn=activationTurn+1;turn<=duel.core.turn;turn++)if(teamAtTurn(duel,turn)!==activationTeam)elapsed++;
 return elapsed;
}
function sourceStates(duel:TagDuel,options:TurnCountAttackLockOptions):{active:AttackLockSourceState[];expired:string[]}{
 const swordsId=options.swordsCardId??SWORDS_OF_REVEALING_LIGHT_ID;
 const steelId=options.steelcageCardId??NIGHTMARES_STEELCAGE_ID;
 assertPasscode(swordsId);assertPasscode(steelId);
 const negated=new Set(options.negatedSourceUids??[]);
 const active:AttackLockSourceState[]=[],expired:string[]=[];
 for(const team of [0,1] as const)for(const card of duel.core.players[team].backrow){
  const kind:LockKind|undefined=card.id===swordsId?'swords':card.id===steelId?'steelcage':undefined;
  if(!kind||!card.faceUp||card.resolved!==true||negated.has(card.uid))continue;
  if(getDuelCard(card.id)?.kind!=='spell')throw new Error('A fonte de bloqueio não é uma Magia habilitada.');
  const activationTurn=options.activationTurns?.[card.uid];
  if(!Number.isSafeInteger(activationTurn)||activationTurn!<1||activationTurn!>duel.core.turn)throw new Error('Turno de ativação ausente, inválido ou futuro para '+card.uid+'.');
  const activationTeam=options.activationTeams?.[card.uid]??team;
  assertTeam(activationTeam);
  if(teamAtTurn(duel,activationTurn!)!==activationTeam)throw new Error('Equipe de ativação não corresponde ao turno registrado para '+card.uid+'.');
  const duration=kind==='swords'?3:2;
  const expiryTurn=nthOpponentTurn(duel,activationTurn!,activationTeam,duration);
  const elapsed=elapsedOpponentTurns(duel,activationTurn!,activationTeam);
  const isExpired=duel.core.turn>expiryTurn||(duel.core.turn===expiryTurn&&options.atEndPhase===true);
  if(isExpired){expired.push(card.uid);continue;}
  active.push({
   uid:card.uid,kind,activationTeam,activationTurn:activationTurn!,expiryTurn,
   opponentTurnsElapsed:elapsed,remainingOpponentTurns:Math.max(0,duration-elapsed),
   expiresAtCurrentEndPhase:duel.core.turn===expiryTurn&&options.atEndPhase!==true
  });
 }
 return {active,expired};
}

/** Swords reveals every opponent monster only when at least one is face-down.
 * The return value contains public UIDs only; the host performs the flip. */
export function swordsRevealTargets(duel:TagDuel,activatingTeam:number):string[]{
 assertTurnCountAttackLockRules(duel);assertTeam(activatingTeam);
 const opponent=duel.core.players[1-activatingTeam];
 if(!opponent.monsters.some(monster=>!monster.faceUp))return [];
 return opponent.monsters.map(monster=>monster.uid);
}

/** Read-only attack gate. Swords locks only the activating team's opponent;
 * Nightmare's Steelcage locks every monster. Expired sources are returned for
 * the host's End Phase cleanup; this adapter never mutates the duel. */
export function turnCountAttackLockDecision(duel:TagDuel,attackerTeam:number,options:TurnCountAttackLockOptions={}):AttackLockDecision{
 assertTurnCountAttackLockRules(duel);assertTeam(attackerTeam);
 const result=sourceStates(duel,options);
 const blocking=result.active.filter(source=>source.kind==='steelcage'||attackerTeam!==source.activationTeam);
 const reason:AttackLockDecision['reason']=blocking.some(source=>source.kind==='steelcage')?'nightmares-steelcage':blocking.length?'swords-of-revealing-light':'no-active-source';
 return {allowed:blocking.length===0,reason,sourceUids:blocking.map(source=>source.uid),expiredSourceUids:result.expired,sourceStates:result.active};
}
