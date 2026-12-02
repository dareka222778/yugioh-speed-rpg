import type {Backrow} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {continuousTrapActivationsBlocked,continuousTrapsNegated} from './continuousEffects';

export const ANTI_SPELL_FRAGRANCE_ID='58921041';
type Team=0|1;
type Seat=0|1|2|3;
type PhysicalRef={uid:string;id:string};
type LocatedSpell=
 |{zone:'hand';team:Team;seat:Seat;card:PhysicalRef}
 |{zone:'backrow'|'field';team:Team;seat:Seat;card:Backrow};

export type AntiSpellTrapActivationDecision={
 allowed:boolean;
 reason:'ready'|'wrong-team'|'not-a-set-trap'|'same-turn-set'|'invalid-set-turn'|'damage-step'|'wrong-window'|'jinzo';
 sourceUid:string;
 sourceOwnerSeat:Seat|null;
 controllerTeam:Team;
};
export type SpellActivationDecision={
 allowed:boolean;
 reason:'no-active-source'|'must-set-first'|'waiting-for-next-own-turn'|'eligible';
 sourceUids:string[];
 setTurn?:number;
 setTeamAtSet?:Team;
 earliestTurn?:number;
};
export type SpellActivationOptions={cardId?:string;setTeamAtSet?:Team;negatedSourceUids?:readonly string[]};

function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function assertCardId(value:string):void{
 if(typeof value!=='string'||!/^(\d{8})$/.test(value))throw new Error('Passcode inválido para o adapter Anti-Spell Fragrance.');
}
function assertClassic(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico.');
 if(!duel.core?.teamRotation||!Array.isArray(duel.core.players)||duel.core.players.length!==2||!Array.isArray(duel.members)||duel.members.length!==4||!Array.isArray(duel.active)||duel.active.length!==2||!duel.reserves)throw new Error('Estrutura física TagDuel incompleta.');
}
export function assertAntiSpellFragranceRules(duel:TagDuel,cardId=ANTI_SPELL_FRAGRANCE_ID):void{
 assertCardId(cardId);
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
 // Run full core integrity after the adapter-specific physical-seat checks so
 // deck/Extra/zone violations retain precise owner-rule diagnostics.
 assertTagDuel(duel);
 // Hands may exceed six during a turn; the hand check remains exclusive to the End Phase.
}
function assertActorSeat(duel:TagDuel,actorSeat:number):Team{
 if(!Number.isInteger(actorSeat)||actorSeat<0||actorSeat>3)throw new Error('Assento físico inválido.');
 const team=actorSeat%2 as Team;
 const expected=(duel.core.phase==='response'?duel.core.priority:duel.core.current) as Team;
 if(expected!==team||duel.active[team]!==actorSeat)throw new Error('A ação pertence ao participante ativo da equipe.');
 return team;
}
function findBackrow(duel:TagDuel,uid:string):{team:Team;card:Backrow}|undefined{
 for(const team of [0,1] as const){
  const card=duel.core.players[team].backrow.find(card=>card.uid===uid);
  if(card)return {team,card};
 }
 return undefined;
}
function activeAntiSpellSources(duel:TagDuel,cardId:string,negatedSourceUids:readonly string[]=[]):string[]{
 if(continuousTrapsNegated(duel.core))return [];
 const negated=new Set(negatedSourceUids);
 const sources:string[]=[];
 for(const team of [0,1] as const)for(const card of duel.core.players[team].backrow){
  if(card.id===cardId&&card.faceUp&&card.resolved===true&&!negated.has(card.uid)&&getDuelCard(card.id)?.kind==='trap')sources.push(card.uid);
 }
 return sources;
}
function findSpellLocation(duel:TagDuel,uid:string):LocatedSpell|undefined{
 for(const team of [0,1] as const){
  const player=duel.core.players[team];
  const hand=player.hand.find(card=>card.uid===uid);
  if(hand){
   const seat=physicalSeat(hand.uid);
   if(seat===null)throw new Error('UID físico inválido na mão.');
   return {zone:'hand',team,seat,card:hand};
  }
  const backrow=player.backrow.find(card=>card.uid===uid);
  if(backrow){
   const seat=physicalSeat(backrow.uid);
   if(seat===null)throw new Error('UID físico inválido na Zona de Magias/Armadilhas.');
   return {zone:'backrow',team,seat,card:backrow};
  }
  if(player.field?.uid===uid){
   const seat=physicalSeat(player.field.uid);
   if(seat===null)throw new Error('UID físico inválido na Zona de Campo.');
   return {zone:'field',team,seat,card:player.field};
  }
 }
 for(const [seatKey,held] of Object.entries(duel.reserves)){
  const seat=Number(seatKey) as Seat;
  const hand=held.hand.find(card=>card.uid===uid);
  if(hand)return {zone:'hand',team:(seat%2) as Team,seat,card:hand};
 }
 return undefined;
}

/** Read-only activation check for the Continuous Trap itself. Royal Decree
 * permits activation but negates its effect; Jinzo prevents Trap activation. */
export function canActivateAntiSpellFragrance(duel:TagDuel,actorSeat:number,sourceUid:string,cardId=ANTI_SPELL_FRAGRANCE_ID):AntiSpellTrapActivationDecision{
 assertAntiSpellFragranceRules(duel,cardId);
 const team=assertActorSeat(duel,actorSeat);
 const found=findBackrow(duel,sourceUid);
 const ownerSeat=physicalSeat(sourceUid);
 const result=(allowed:boolean,reason:AntiSpellTrapActivationDecision['reason']):AntiSpellTrapActivationDecision=>({allowed,reason,sourceUid,sourceOwnerSeat:ownerSeat,controllerTeam:team});
 if(!found)return result(false,'not-a-set-trap');
 if(found.team!==team)return result(false,'wrong-team');
 if(found.card.id!==cardId||getDuelCard(found.card.id)?.kind!=='trap'||found.card.faceUp||found.card.resolved===true)return result(false,'not-a-set-trap');
 if(!Number.isSafeInteger(found.card.setTurn)||found.card.setTurn<0)return result(false,'invalid-set-turn');
 if(found.card.setTurn>=duel.core.turn)return result(false,'same-turn-set');
 if(duel.core.damageStep)return result(false,'damage-step');
 if(!['main','battle','response'].includes(duel.core.phase))return result(false,'wrong-window');
 if(continuousTrapActivationsBlocked(duel.core))return result(false,'jinzo');
 return result(true,'ready');
}

/** Evaluates only Anti-Spell Fragrance's gate. General Spell timing, Quick-Play
 * windows, costs, and chain legality remain the responsibility of the engine. */
export function antiSpellFragranceDecision(duel:TagDuel,actorSeat:number,spellUid:string,options:SpellActivationOptions={}):SpellActivationDecision{
 const cardId=options.cardId??ANTI_SPELL_FRAGRANCE_ID;
 assertAntiSpellFragranceRules(duel,cardId);
 const team=assertActorSeat(duel,actorSeat);
 const located=findSpellLocation(duel,spellUid);
 if(!located)throw new Error('A Magia não está na mão, Zona de Magias/Armadilhas ou Zona de Campo.');
 if(getDuelCard(located.card.id)?.kind!=='spell')throw new Error('A carta indicada não é uma Magia.');
 if(located.zone==='hand'&&located.seat!==actorSeat)throw new Error('A mão pertence ao participante físico, não ao parceiro ativo.');
 if(located.zone!=='hand'&&located.team!==team)throw new Error('A Magia Setada pertence à equipe adversária.');
 const sourceUids=activeAntiSpellSources(duel,cardId,options.negatedSourceUids??[]);
 if(sourceUids.length===0)return {allowed:true,reason:'no-active-source',sourceUids:[]};
 if(located.zone==='hand')return {allowed:false,reason:'must-set-first',sourceUids};
 if(located.card.faceUp)throw new Error('A Magia já está face-up; a consulta exige uma carta Setada.');
 const setTurn=located.card.setTurn;
 if(!Number.isSafeInteger(setTurn)||setTurn<0||setTurn>duel.core.turn)throw new Error('Turno de Set inválido ou futuro.');
 const elapsed=duel.core.turn-setTurn;
 const turnTeamAtSet=(elapsed%2===0?duel.core.current:1-duel.core.current) as Team;
 const setTeamAtSet=options.setTeamAtSet??turnTeamAtSet;
 if(setTeamAtSet!==0&&setTeamAtSet!==1)throw new Error('Equipe que realizou o Set inválida.');
 const earliestTurn=setTurn+(setTeamAtSet===turnTeamAtSet?2:1);
 if(duel.core.turn<earliestTurn)return {allowed:false,reason:'waiting-for-next-own-turn',sourceUids,setTurn,setTeamAtSet,earliestTurn};
 return {allowed:true,reason:'eligible',sourceUids,setTurn,setTeamAtSet,earliestTurn};
}
