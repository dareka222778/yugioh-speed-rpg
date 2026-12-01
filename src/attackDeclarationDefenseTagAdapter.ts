import type {Backrow} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';

export const THREATENING_ROAR_ID='36361633';
export const SCRAP_IRON_SCARECROW_ID='98427577';
type Team=0|1;
type Seat=0|1|2|3;

export type ThreateningRoarEvent={
 sourceUid:string;
 cardId:string;
 controllerTeam:Team;
 activatedTurn:number;
 resolved:boolean;
 negated?:boolean;
};
export type ThreateningRoarOptions={
 threateningRoarCardId?:string;
 negatedSourceUids?:readonly string[];
};
export type ThreateningRoarDecision={
 allowed:boolean;
 reason:'no-active-roar'|'threatening-roar';
 blockedBy:string[];
 blockedTeam:Team|null;
 expiresAfterTurn:number;
};
export type AttackDeclarationEvent={
 turn:number;
 attackingTeam:Team;
 attackerUid:string;
};
export type ScrapIronOptions={
 scrapIronCardId?:string;
 negatedSourceUids?:readonly string[];
};
export type ScrapIronDecision={
 canActivate:boolean;
 reason:'ready'|'not-opponent-attack'|'not-current-turn'|'source-not-found'|'source-not-scrap-iron'|'source-negated'|'source-not-set'|'set-this-turn'|'attacker-not-found'|'attacker-not-face-up-attack';
 sourceUid?:string;
 targetUid?:string;
 negateAttack:boolean;
 setFaceUpOnActivation?:boolean;
 setFaceDownAfterResolution?:boolean;
 setTurnAfterResolution?:number;
};

function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function assertTeam(value:number):asserts value is Team{
 if(value!==0&&value!==1)throw new Error('Equipe física inválida para o adapter de defesa de ataques.');
}
function assertPasscode(value:string):void{
 if(typeof value!=='string'||!/^\d{8}$/.test(value))throw new Error('Passcode inválido para o adapter de defesa de ataques.');
}
function assertClassic(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico.');
 assertTagDuel(duel);
}
export function assertAttackDeclarationDefenseRules(duel:TagDuel):void{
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
 // Field Zone remains separate; the hand limit is checked only by End Phase flow.
}

/** Threatening Roar protects the opponent of its controller for this global turn only.
 * It has no effect on the next turn, even if the same team remains in the duel. */
export function threateningRoarAttackDecision(duel:TagDuel,attackerTeam:number,events:readonly ThreateningRoarEvent[],options:ThreateningRoarOptions={}):ThreateningRoarDecision{
 assertAttackDeclarationDefenseRules(duel);assertTeam(attackerTeam);
 if(!Array.isArray(events))throw new Error('Eventos de Threatening Roar inválidos.');
 const cardId=options.threateningRoarCardId??THREATENING_ROAR_ID;assertPasscode(cardId);
 const negated=new Set(options.negatedSourceUids??[]);
 const blocked=events.filter(event=>{
  if(event.cardId!==cardId)return false;
  assertTeam(event.controllerTeam);
  if(!Number.isSafeInteger(event.activatedTurn)||event.activatedTurn<1||event.activatedTurn>duel.core.turn)throw new Error('Turno de ativação inválido para Threatening Roar.');
  if(event.activatedTurn!==duel.core.turn||event.resolved!==true||event.negated===true||negated.has(event.sourceUid))return false;
  return attackerTeam===duel.core.current&&attackerTeam!==event.controllerTeam;
 });
 return {allowed:blocked.length===0,reason:blocked.length?'threatening-roar':'no-active-roar',blockedBy:blocked.map(event=>event.sourceUid),blockedTeam:blocked.length?attackerTeam:null,expiresAfterTurn:duel.core.turn};
}

/** Scrap-Iron Scarecrow negates one declared attack, then the host flips it face-down
 * and stamps setTurnAfterResolution so it cannot be reused in the same turn. */
export function scrapIronScarecrowDecision(duel:TagDuel,controllerTeam:number,sourceUid:string,attack:AttackDeclarationEvent,options:ScrapIronOptions={}):ScrapIronDecision{
 assertAttackDeclarationDefenseRules(duel);assertTeam(controllerTeam);
 if(!attack||typeof attack!=='object')throw new Error('Evento de declaração de ataque inválido.');
 assertTeam(attack.attackingTeam);
 const cardId=options.scrapIronCardId??SCRAP_IRON_SCARECROW_ID;assertPasscode(cardId);
 if(attack.attackingTeam===controllerTeam)return {canActivate:false,reason:'not-opponent-attack',negateAttack:false};
 if(!Number.isSafeInteger(attack.turn)||attack.turn!==duel.core.turn||attack.attackingTeam!==duel.core.current)return {canActivate:false,reason:'not-current-turn',negateAttack:false};
 const source:Backrow|undefined=duel.core.players[controllerTeam].backrow.find(card=>card.uid===sourceUid);
 if(!source)return {canActivate:false,reason:'source-not-found',negateAttack:false};
 if(source.id!==cardId||getDuelCard(source.id)?.kind!=='trap')return {canActivate:false,reason:'source-not-scrap-iron',negateAttack:false};
 if((options.negatedSourceUids??[]).includes(sourceUid))return {canActivate:false,reason:'source-negated',negateAttack:false};
 if(source.faceUp)return {canActivate:false,reason:'source-not-set',negateAttack:false};
 if(source.setTurn>=duel.core.turn)return {canActivate:false,reason:'set-this-turn',negateAttack:false};
 const attacker=duel.core.players[attack.attackingTeam].monsters.find(monster=>monster.uid===attack.attackerUid);
 if(!attacker)return {canActivate:false,reason:'attacker-not-found',negateAttack:false};
 if(!attacker.faceUp||attacker.position!=='atk')return {canActivate:false,reason:'attacker-not-face-up-attack',negateAttack:false};
 return {canActivate:true,reason:'ready',sourceUid,targetUid:attacker.uid,negateAttack:true,setFaceUpOnActivation:true,setFaceDownAfterResolution:true,setTurnAfterResolution:duel.core.turn};
}
