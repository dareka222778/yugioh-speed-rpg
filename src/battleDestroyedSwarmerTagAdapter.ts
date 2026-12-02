import type {TargetBinding} from './cardLifetime';
import {bindTarget,targetBindingValid} from './cardLifetime';
import {rulesFor} from './rulesProfile';
import {engineCard,getDuelCard} from './effectRegistry';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';

export const GIANT_GERM_ID='95178994';
export const NIMBLE_MOMONGA_ID='22567609';
type SwarmerCardId=typeof GIANT_GERM_ID|typeof NIMBLE_MOMONGA_ID;
type Team=0|1;
type Seat=0|1|2|3;
type PhysicalCard={id:string;uid:string;entityKind?:string;faceUp?:boolean;position?:string;[key:string]:unknown};
type SwarmerRule={lpTeam:'opponent'|'controller';lpDelta:number;faceUp:boolean;position:'atk'|'def'};
const RULES:Record<SwarmerCardId,SwarmerRule>={
  [GIANT_GERM_ID]:{lpTeam:'opponent',lpDelta:-500,faceUp:true,position:'atk'},
  [NIMBLE_MOMONGA_ID]:{lpTeam:'controller',lpDelta:1000,faceUp:false,position:'def'}
};
export type BattleDestroyedSwarmerEvent={
  window:string;turn:number;controllerTeam:Team;controllerSeat:Seat;eventId:string;sourceUid:string;
  sourceBinding:TargetBinding;destroyedByBattle:boolean;destination:string;
};
export type BattleDestroyedSwarmerOptions={
  cardIdOverrides?:Partial<Record<SwarmerCardId,string>>;
  negatedSourceUids?:readonly string[];
  consumedEventIds?:readonly string[];
};
export type SwarmerDecision={
  canResolve:boolean;
  reason:'ready'|'wrong-window'|'stale-turn'|'wrong-phase'|'wrong-turn-or-priority'|'active-seat-mismatch'|
    'duplicate-event'|'source-negated'|'not-destroyed-by-battle'|'not-sent-to-grave'|'source-not-found'|
    'source-not-swarmer'|'source-owner-team-mismatch'|'stale-source-binding'|'active-deck-unavailable';
  cardId?:SwarmerCardId;expectedCardId?:string;sourceUid:string;eventId?:string;turn:number;
  controllerTeam:Team;controllerSeat:Seat;privateToSeat:Seat;
  lpChanges:{team:Team;delta:number}[];
  resolutionOrder:['mandatory-lp-change','optional-summon-selection'];
  stopIfDuelEndsAfterLp:true;
  eligibleUids:string[];maxSummons:number;position?:'atk'|'def';faceUp?:boolean;
};
export type SwarmerSummonInstruction={
  uid:string;binding:TargetBinding;ownerSeat:Seat;position:'atk'|'def';faceUp:boolean;cardId?:string;
};
export type SwarmerSelectionDecision={
  canSummon:boolean;reason:'ready'|'invalid-decision'|'duplicate-selection'|'too-many'|'stale-selection'|'stale-binding';
  eventId?:string;privateToSeat:Seat;summons:SwarmerSummonInstruction[];effect:SwarmerDecision;
};

function assertTeam(value:number):asserts value is Team{if(value!==0&&value!==1)throw new Error('Equipe inválida para o adapter de swarmers.');}
function assertSeat(value:number):asserts value is Seat{if(!Number.isInteger(value)||value<0||value>3)throw new Error('Assento físico inválido para o adapter de swarmers.');}
function physicalSeat(uid:string):Seat|null{const m=/^m([0-3]):/.exec(uid);return m?Number(m[1]) as Seat:null;}
function physicalDeck(duel:TagDuel,seat:Seat){
 const team=(seat%2) as Team;return duel.active[team]===seat?duel.core.players[team].deck:duel.reserves[seat]?.deck;
}
function cardIsFusion(id:string):boolean{
 const card=engineCard(id);return card?.kind==='monster'&&card.monsterType==='fusion'&&Array.isArray(card.fusion)&&card.fusion.length>0;
}
function assertClassic(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter de swarmers exige TagDuel clássico.');
 assertTagDuel(duel);
}
export function assertSwarmerRules(duel:TagDuel):void{
 assertClassic(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||rules.handLimit!==6||rules.handCheck!=='end'||
   rules.monsterZones!==3||rules.spellTrapZones!==3)throw new Error('Perfil incompatível: Deck 20–30, Extra 5, mão 6 na End Phase e zonas 3+3.');
 const extraUids=new Set<string>(),illegalFusion:PhysicalCard[]=[];
 for(const player of duel.core.players){
  for(const card of player.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion no Extra Deck.');extraUids.add(card.uid);}
  for(const card of [...player.deck,...player.hand,...player.backrow,...(player.field?[player.field]:[])])if(cardIsFusion(card.id))illegalFusion.push(card as PhysicalCard);
 }
 for(const [seat,held] of Object.entries(duel.reserves)){
  for(const card of held.extra??[]){if(!cardIsFusion(card.id))throw new Error('Carta não-Fusion no Extra Deck do parceiro.');extraUids.add(card.uid);}
  for(const card of [...held.deck,...held.hand])if(cardIsFusion(card.id))illegalFusion.push(card as PhysicalCard);
  if(Number(seat)<0||Number(seat)>3)throw new Error('Reserva física inválida.');
 }
 if(illegalFusion.length)throw new Error('Fusion Monster fora do Extra Deck, campo, Cemitério ou banidos.');
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel).filter(c=>c.entityKind!=='token')){
  const seat=physicalSeat(card.uid);if(seat===null)throw new Error('Carta sem proprietário físico: '+card.uid);
  if(!getDuelCard(card.id))throw new Error('Carta física sem metadados habilitados: '+card.id);
  if(extraUids.has(card.uid))extra[seat]++;
  else if(!cardIsFusion(card.id))main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Extra Deck físico excedeu cinco cartas no assento '+seat+'.');
 }
 for(const team of [0,1] as const){
  if(duel.core.players[team].monsters.length>rules.monsterZones)throw new Error('Limite de três Monster Zones excedido.');
  if(duel.core.players[team].backrow.length>rules.spellTrapZones)throw new Error('Limite de três Spell/Trap Zones excedido.');
 }
 // Hand size is deliberately not checked here; the six-card discard belongs to End Phase.
}
function bindingValidReadOnly(duel:TagDuel,binding:TargetBinding):boolean{return targetBindingValid(structuredClone(duel.core),binding);}
function battleWindowOpen(duel:TagDuel,team:Team):boolean{
 const core=duel.core;
 return core.phase==='battle'&&core.current===team&&core.priority===team&&core.pending?.kind==='none'&&
   core.chain.length===0&&!core.turnEnding&&!core.pendingNegated;
}
function fixtureCardId(cardId:SwarmerCardId,options:BattleDestroyedSwarmerOptions):string{
 const id=options.cardIdOverrides?.[cardId]??cardId;
 if(typeof id!=='string'||!/^[0-9]{8}$/.test(id))throw new Error('Fixture/passcode inválido para o adapter de swarmers.');
 return id;
}

/** The mandatory LP change resolves before the optional, private Deck search. */
export function battleDestroyedSwarmerDecision(
 duel:TagDuel,event:BattleDestroyedSwarmerEvent,options:BattleDestroyedSwarmerOptions={}
):SwarmerDecision{
 assertSwarmerRules(duel);
 if(!event||typeof event!=='object')throw new Error('Evento de batalha inválido para o adapter de swarmers.');
 assertTeam(event.controllerTeam);assertSeat(event.controllerSeat);
 const base:SwarmerDecision={
  canResolve:false,reason:'wrong-window',sourceUid:event.sourceUid,turn:duel.core.turn,
  controllerTeam:event.controllerTeam,controllerSeat:event.controllerSeat,privateToSeat:event.controllerSeat,
  lpChanges:[],resolutionOrder:['mandatory-lp-change','optional-summon-selection'],stopIfDuelEndsAfterLp:true,
  eligibleUids:[],maxSummons:0
 };
 if(event.window!=='battle-destroyed-to-grave')return base;
 if(typeof event.eventId!=='string'||!event.eventId.trim())throw new Error('Battle Event ID obrigatório.');
 if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)return {...base,reason:'stale-turn'};
 if(!battleWindowOpen(duel,event.controllerTeam))return {...base,reason:duel.core.phase!=='battle'?'wrong-phase':'wrong-turn-or-priority'};
 if(duel.active[event.controllerTeam]!==event.controllerSeat)return {...base,reason:'active-seat-mismatch'};
 if((options.consumedEventIds??[]).includes(event.eventId))return {...base,reason:'duplicate-event'};
 if((options.negatedSourceUids??[]).includes(event.sourceUid))return {...base,reason:'source-negated'};
 if(event.destroyedByBattle!==true)return {...base,reason:'not-destroyed-by-battle'};
 if(event.destination!=='grave')return {...base,reason:'not-sent-to-grave'};
 const source=duel.core.players[event.controllerTeam].grave.find(card=>card.uid===event.sourceUid);
 if(!source)return {...base,reason:'source-not-found'};
 if(source.entityKind==='token')return {...base,reason:'source-not-swarmer'};
 const ownerSeat=physicalSeat(source.uid);
 if(ownerSeat===null||(ownerSeat%2)!==event.controllerTeam)return {...base,reason:'source-owner-team-mismatch'};
 assertBinding(event.sourceBinding,event.sourceUid);
 if(!bindingValidReadOnly(duel,event.sourceBinding))return {...base,reason:'stale-source-binding'};
 const cardId=(source.id===GIANT_GERM_ID||source.id===NIMBLE_MOMONGA_ID)?source.id as SwarmerCardId:
   (Object.entries(options.cardIdOverrides??{}).find(([,fixture])=>fixture===source.id)?.[0] as SwarmerCardId|undefined);
 if(!cardId)return {...base,reason:'source-not-swarmer'};
 const expectedCardId=fixtureCardId(cardId,options);
 if(source.id!==expectedCardId)return {...base,reason:'source-not-swarmer'};
 const activeDeck=physicalDeck(duel,event.controllerSeat);
 if(!activeDeck)return {...base,reason:'active-deck-unavailable'};
 const config=RULES[cardId],opponent=(event.controllerTeam===0?1:0) as Team;
 const eligibleUids=activeDeck.filter(card=>card.id===expectedCardId).map(card=>card.uid);
 const freeZones=Math.max(0,rulesFor(duel.core).monsterZones-duel.core.players[event.controllerTeam].monsters.length);
 const lpTeam=config.lpTeam==='opponent'?opponent:event.controllerTeam;
 return {
  ...base,canResolve:true,reason:'ready',cardId,expectedCardId,eventId:event.eventId,
  lpChanges:[{team:lpTeam,delta:config.lpDelta}],eligibleUids,maxSummons:Math.min(eligibleUids.length,freeZones),
  position:config.position,faceUp:config.faceUp
 };
}

export function battleDestroyedSwarmerSelectionDecision(
 duel:TagDuel,event:BattleDestroyedSwarmerEvent,selectedUids:readonly string[],options:BattleDestroyedSwarmerOptions={}
):SwarmerSelectionDecision{
 const effect=battleDestroyedSwarmerDecision(duel,event,options);
 const base={canSummon:false,reason:'invalid-decision' as const,eventId:event?.eventId,privateToSeat:event?.controllerSeat as Seat,summons:[] as SwarmerSummonInstruction[],effect};
 if(!effect.canResolve||effect.reason!=='ready')return base;
 if(!Array.isArray(selectedUids))throw new Error('A seleção de cópias deve ser uma lista.');
 if(new Set(selectedUids).size!==selectedUids.length)return {...base,reason:'duplicate-selection'};
 if(selectedUids.length>effect.maxSummons)return {...base,reason:'too-many'};
 const deck=physicalDeck(duel,effect.controllerSeat);if(!deck)return base;
 const snapshot=structuredClone(duel.core),summons:SwarmerSummonInstruction[]=[];
 for(const uid of selectedUids){
  const card=deck.find(c=>c.uid===uid&&c.id===effect.expectedCardId);
  if(!card||physicalSeat(card.uid)!==effect.controllerSeat)return {...base,reason:'stale-selection'};
  const binding=bindTarget(snapshot,uid);
  if(!binding||binding.zone!=='deck')return {...base,reason:'stale-binding'};
  summons.push({uid,binding,ownerSeat:effect.controllerSeat,position:effect.position!,faceUp:effect.faceUp!,...(effect.faceUp?{cardId:card.id}:{})});
 }
 return {...base,canSummon:true,reason:'ready',summons};
}

/** Revalidate each selected Deck UID/epoch immediately before the host moves it. */
export function battleDestroyedSwarmerSummonBindingValid(duel:TagDuel,instruction:SwarmerSummonInstruction):boolean{
 assertSwarmerRules(duel);
 if(!instruction||instruction.binding?.uid!==instruction.uid||instruction.binding.zone!=='deck'||physicalSeat(instruction.uid)!==instruction.ownerSeat)return false;
 if(!bindingValidReadOnly(duel,instruction.binding))return false;
 const deck=physicalDeck(duel,instruction.ownerSeat),card=deck?.find(c=>c.uid===instruction.uid);
 if(!card||card.entityKind==='token')return false;
 return instruction.faceUp?card.faceUp!==true&&card.id===instruction.cardId:true;
}
function assertBinding(binding:TargetBinding,uid:string):void{
 if(!binding||binding.uid!==uid||binding.zone!=='grave'||!Number.isSafeInteger(binding.epoch)||binding.epoch<0)throw new Error('Binding UID/epoch inválido para o GY.');
}
