import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster,CardRef} from './duelEngine';

export const DARK_SCORPION_CHICK_ID='61587183';
export const DARK_SCORPION_CHICK_CID=5718;
export const DARK_SCORPION_GORG_ID='48768179';
export const DARK_SCORPION_GORG_CID=5765;
export type ScorpionTeam=0|1;
export type ScorpionSeat=0|1|2|3;
export type ChickMode='return-field-card'|'peek-opponent-deck-top';
export type GorgMode='return-opponent-monster-to-deck-top'|'mill-opponent-deck-top';
export type ScorpionEffect='chick'|'gorg';
export type ScorpionDefinition={id:string;name:string;kind:'monster';effect:ScorpionEffect};
export type ScorpionLookup=(id:string)=>ScorpionDefinition|undefined;
export type ScorpionInfo={kind?:'monster'|'spell'|'trap';name?:string;englishName?:string;fusion?:unknown};
export type ScorpionInfoLookup=(id:string)=>ScorpionInfo|undefined;
export type ScorpionNegationCheck=(duel:DuelState,uid:string)=>boolean;
type HeldCards={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type FieldCard=CardRef&{faceUp?:boolean};
type LocatedMonster={team:ScorpionTeam;monster:Monster};
type LocatedFieldCard={team:ScorpionTeam;zone:'monsters'|'backrow'|'field';card:FieldCard};
export type ScorpionBattleDamageEvent={
 eventId:string;turn:number;activeSeat:ScorpionSeat;attackerUid:string;defenderUid?:string;
 damageToTeam:ScorpionTeam;damageToSeat:ScorpionSeat;damageKind:'battle'|'effect';amount:number;
 opponentLpBefore:number;opponentLpAfter:number;damageApplied:boolean;sourceWasFaceUp:boolean
};
export type ScorpionPlan={
 eventId:string;effect:ScorpionEffect;sourceUid:string;team:ScorpionTeam;opponentTeam:ScorpionTeam;
 activeSeat:ScorpionSeat;damageToSeat:ScorpionSeat;turn:number;mode:ChickMode|GorgMode;
 sourceBinding:TargetBinding;targetBinding?:TargetBinding;targetUid?:string;targetOwnerSeat?:ScorpionSeat;
 targetCardId?:string;targetIsFusion?:boolean;fingerprint:string
};
export type ScorpionStatus='resolved'|'effect-negated'|'active-seat-changed'|'damage-recipient-changed'|
 'stale-target'|'stale-choice'|'no-op-empty-deck'|'duplicate';
export type ScorpionPublicResult={
 eventId:string;sourceUid:string;effect:ScorpionEffect;mode:ChickMode|GorgMode;
 status:ScorpionStatus;operation?:string;revealedCardUid?:string;revealedCardId?:string;
 revealedCardName?:string;ownerSeat?:ScorpionSeat;replayed:boolean
};
export type ScorpionPrivatePayload={
 recipientSeat:ScorpionSeat;kind:'deck-peek'|'hidden-card-owner';cardUid:string;cardId:string;
 cardName:string;placement?:'top'|'bottom'
};
export type ScorpionResolution={
 operation:string;targetUid?:string;cardUid?:string;destinationSeat?:ScorpionSeat;
 destinationZone?:'hand'|'deck'|'extra'|'shared-grave';sourceDeckSeat?:ScorpionSeat;
 graveTeam?:ScorpionTeam;ownerSeat?:ScorpionSeat;placement?:'top'|'bottom'
};
export type ScorpionResult={
 public:ScorpionPublicResult;private?:ScorpionPrivatePayload;resolution?:ScorpionResolution;
 replayed:boolean;originalStatus?:ScorpionStatus
};
type ScorpionPeekSnapshot={
 viewerSeat:ScorpionSeat;empty:boolean;cardUid?:string;cardId?:string;cardName?:string;
 binding?:TargetBinding;fingerprint:string
};
type ScorpionReceipt={choice?:'top'|'bottom';effectNegated:boolean;result:ScorpionResult};
export type ScorpionSession={
 duel:TagDuel;lookup:ScorpionLookup;infoLookup:ScorpionInfoLookup;isNegated:ScorpionNegationCheck;
 pending:Record<string,ScorpionPlan>;peekSnapshots:Record<string,ScorpionPeekSnapshot>;
 receipts:Record<string,ScorpionReceipt>
};

const definitions:Readonly<Record<string,ScorpionDefinition>>={
 [DARK_SCORPION_CHICK_ID]:{id:DARK_SCORPION_CHICK_ID,name:'Dark Scorpion - Chick the Yellow',kind:'monster',effect:'chick'},
 [DARK_SCORPION_GORG_ID]:{id:DARK_SCORPION_GORG_ID,name:'Dark Scorpion - Gorg the Strong',kind:'monster',effect:'gorg'}
};
export function defaultScorpionLookup(id:string):ScorpionDefinition|undefined{return definitions[id];}
function assertId(value:string,label:string):void{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function physicalSeat(uid:string):ScorpionSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as ScorpionSeat;
}
function heldForSeat(duel:TagDuel,seat:ScorpionSeat):HeldCards{
 const team=(seat%2) as ScorpionTeam;
 const held=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!held)throw new Error('Reserva física ausente para o assento '+seat+'.');
 return held;
}
function findMonster(duel:TagDuel,uid:string):LocatedMonster|undefined{
 let found:LocatedMonster|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(value=>value.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado no campo.');found={team,monster};}
 }
 return found;
}
function findFieldCard(duel:TagDuel,uid:string):LocatedFieldCard|undefined{
 let found:LocatedFieldCard|undefined;
 const remember=(team:ScorpionTeam,zone:LocatedFieldCard['zone'],card:FieldCard)=>{
  if(card.uid!==uid)return;
  if(found)throw new Error('UID duplicado nas zonas do campo.');
  found={team,zone,card};
 };
 for(const team of [0,1] as const){
  const player=duel.core.players[team];
  for(const card of player.monsters)remember(team,'monsters',card);
  for(const card of player.backrow)remember(team,'backrow',card);
  if(player.field)remember(team,'field',player.field);
 }
 return found;
}
function cardName(info:ScorpionInfo):string{return info.englishName||info.name||'Carta sem nome';}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('Chick/Gorg exige TagDuel clássico.');
 assertTagDuel(duel);
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.extraDeckMax!==5||
  rules.monsterZones!==3||rules.spellTrapZones!==3||rules.handLimit!==6||rules.handCheck!=='end'){
  throw new Error('Perfil clássico do proprietário divergente.');
 }
 const extraUids=new Set<string>();
 for(const player of duel.core.players)for(const card of player.extra??[])extraUids.add(card.uid);
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const ref of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const seat=physicalSeat(ref.uid),info=getDuelCard(ref.id) as ScorpionInfo|undefined;
  if(!info)throw new Error('Carta fora do catálogo habilitado: '+ref.id);
  if(extraUids.has(ref.uid)||info.fusion)extra[seat]++;else main[seat]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<20||main[seat]>30)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>5)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 for(const player of duel.core.players){
  if(player.monsters.length>3||player.backrow.length>3)throw new Error('Limite de zonas 3+3 excedido.');
 }
 // Field Zone is separate; the six-card hand check happens only in End Phase.
}
function assertSession(session:ScorpionSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.infoLookup!=='function'||typeof session.isNegated!=='function'||
  !session.pending||!session.peekSnapshots||!session.receipts)throw new Error('Sessão Dark Scorpion inválida.');
 assertRules(session.duel);
}
function assertDamageEvent(duel:TagDuel,event:ScorpionBattleDamageEvent):{
 team:ScorpionTeam;opponentTeam:ScorpionTeam;attacker:LocatedMonster
}{
 assertId(event.eventId,'Evento');assertId(event.attackerUid,'Atacante');
 if(event.defenderUid!==undefined)assertId(event.defenderUid,'Defensor');
 if((event.damageToTeam!==0&&event.damageToTeam!==1)||!Number.isInteger(event.damageToSeat)||
  event.damageToSeat<0||event.damageToSeat>3||event.damageToSeat%2!==event.damageToTeam||
  event.damageKind!=='battle'||!Number.isSafeInteger(event.amount)||event.amount<=0||
  !Number.isSafeInteger(event.opponentLpBefore)||!Number.isSafeInteger(event.opponentLpAfter)||
  event.opponentLpBefore-event.opponentLpAfter!==event.amount||
  duel.core.players[event.damageToTeam].lp!==event.opponentLpAfter||
  event.damageApplied!==true||event.sourceWasFaceUp!==true){
  throw new Error('Somente dano de batalha positivo e efetivamente aplicado pode disparar Chick/Gorg.');
 }
 const attacker=findMonster(duel,event.attackerUid);
 if(!attacker||attacker.team===event.damageToTeam||attacker.team!==(1-event.damageToTeam)||
  !attacker.monster.faceUp||attacker.monster.position!=='atk'){
  throw new Error('Evento não representa dano de batalha válido.');
 }
 if(event.defenderUid){
  const defender=findMonster(duel,event.defenderUid);
  if(!defender||defender.team!==event.damageToTeam)throw new Error('Defensor não pertence à equipe que recebeu o dano.');
 }
 const team=attacker.team;
 if(event.turn!==duel.core.turn||duel.core.phase!=='battle'||event.activeSeat!==duel.cursor||
  event.activeSeat%2!==team||duel.active[team]!==event.activeSeat||duel.core.current!==team){
  throw new Error('Evento fora do assento/turno ativo da Battle Phase.');
 }
 if(duel.active[event.damageToTeam]!==event.damageToSeat){
  throw new Error('O assento físico que recebeu dano não é o participante ativo da equipe adversária.');
 }
 return {team,opponentTeam:(1-team) as ScorpionTeam,attacker};
}
function assertSource(session:ScorpionSession,event:ScorpionBattleDamageEvent,sourceUid:string,effect:ScorpionEffect):{
 team:ScorpionTeam;opponentTeam:ScorpionTeam;attacker:LocatedMonster;sourceBinding:TargetBinding
}{
 const context=assertDamageEvent(session.duel,event);
 assertId(sourceUid,'Fonte');
 if(sourceUid!==event.attackerUid||context.attacker.monster.uid!==sourceUid||
  session.lookup(context.attacker.monster.id)?.effect!==effect||
  session.isNegated(session.duel.core,sourceUid)){
  throw new Error('A carta não causou dano de batalha com o efeito ativo.');
 }
 const sourceBinding=bindTarget(session.duel.core,sourceUid);
 if(!sourceBinding||sourceBinding.zone!=='monsters')throw new Error('Vínculo físico da fonte ausente.');
 return {...context,sourceBinding};
}
function activeSeatStillValid(duel:TagDuel,plan:ScorpionPlan):boolean{
 return duel.core.turn===plan.turn&&duel.core.phase==='battle'&&duel.cursor===plan.activeSeat&&
  duel.active[plan.team]===plan.activeSeat&&duel.core.current===plan.team;
}
function damageRecipientStillValid(duel:TagDuel,plan:ScorpionPlan):boolean{
 return duel.active[plan.opponentTeam]===plan.damageToSeat;
}
function registerPlan(session:ScorpionSession,plan:ScorpionPlan):ScorpionPlan{
 const existing=session.pending[plan.eventId];
 if(existing){
  if(existing.fingerprint!==plan.fingerprint)throw new Error('Evento Dark Scorpion reutilizado com payload diferente.');
  return structuredClone(existing);
 }
 if(Object.hasOwn(session.receipts,plan.eventId))throw new Error('Evento Dark Scorpion já resolvido.');
 session.pending[plan.eventId]=plan;
 assertSession(session);
 return structuredClone(plan);
}
export function createScorpionSession(
 input:TagDuel,lookup:ScorpionLookup=defaultScorpionLookup,
 infoLookup:ScorpionInfoLookup=(id)=>getDuelCard(id) as ScorpionInfo|undefined,
 isNegated:ScorpionNegationCheck=monsterEffectsNegated
):ScorpionSession{
 assertRules(input);
 const duel=structuredClone(input);
 synchronizeCardLifetimes(duel.core);
 const session:ScorpionSession={duel,lookup,infoLookup,isNegated,pending:{},peekSnapshots:{},receipts:{}};
 assertSession(session);return session;
}

/** Chick's return mode binds any non-token field card at activation. */
export function prepareChickEffect(
 session:ScorpionSession,event:ScorpionBattleDamageEvent,sourceUid:string,mode:ChickMode,targetUid?:string
):ScorpionPlan{
 assertSession(session);
 const context=assertSource(session,event,sourceUid,'chick');
 if(mode!=='return-field-card'&&mode!=='peek-opponent-deck-top')throw new Error('Modo Chick inválido.');
 let targetBinding:TargetBinding|undefined,targetOwnerSeat:ScorpionSeat|undefined,targetCardId:string|undefined;
 let targetIsFusion:boolean|undefined;
 if(mode==='return-field-card'){
  assertId(targetUid||'','Alvo Chick');
  const target=findFieldCard(session.duel,targetUid!);
  if(!target||target.card.entityKind==='token')throw new Error('Chick exige uma carta não-token atualmente no campo.');
  const info=session.infoLookup(target.card.id);
  if(!info)throw new Error('Metadata do alvo Chick ausente.');
  targetBinding=bindTarget(session.duel.core,targetUid!);
  if(!targetBinding)throw new Error('Vínculo do alvo Chick ausente.');
  targetOwnerSeat=physicalSeat(targetUid!);targetCardId=target.card.id;targetIsFusion=!!info.fusion;
 }else if(targetUid!==undefined)throw new Error('Peek de Chick não recebe alvo de campo.');
 const payload={eventId:event.eventId,effect:'chick',sourceUid,team:context.team,opponentTeam:context.opponentTeam,
  activeSeat:event.activeSeat,damageToSeat:event.damageToSeat,turn:event.turn,mode,targetUid,targetBinding};
 const plan:ScorpionPlan={eventId:event.eventId,effect:'chick',sourceUid,team:context.team,opponentTeam:context.opponentTeam,
  activeSeat:event.activeSeat,damageToSeat:event.damageToSeat,turn:event.turn,mode,sourceBinding:context.sourceBinding,
  ...(targetBinding?{targetBinding,targetUid,targetOwnerSeat,targetCardId,targetIsFusion}:{}),fingerprint:fingerprint(payload)};
 return registerPlan(session,plan);
}

/** The top card is disclosed only to the physical seat controlling the effect. */
export function getChickPrivatePeek(
 session:ScorpionSession,eventId:string,viewerSeat:ScorpionSeat
):ScorpionPrivatePayload|null{
 assertSession(session);assertId(eventId,'Evento');
 const plan=session.pending[eventId];
 if(!plan||plan.effect!=='chick'||plan.mode!=='peek-opponent-deck-top')throw new Error('Peek Chick não foi preparado.');
 if(viewerSeat!==plan.activeSeat)throw new Error('O topo do Deck é privado somente para o assento controlador do efeito.');
 if(!activeSeatStillValid(session.duel,plan)||!damageRecipientStillValid(session.duel,plan)){
  throw new Error('Assento ativo ou destinatário do dano mudou antes do peek.');
 }
 const existing=session.peekSnapshots[eventId];
 if(existing){
  if(existing.viewerSeat!==viewerSeat)throw new Error('Peek privado já vinculado a outro assento.');
  if(existing.empty)return null;
  return {recipientSeat:viewerSeat,kind:'deck-peek',cardUid:existing.cardUid!,cardId:existing.cardId!,cardName:existing.cardName!};
 }
 const deck=heldForSeat(session.duel,plan.damageToSeat).deck;
 if(!deck.length){
  session.peekSnapshots[eventId]={viewerSeat,empty:true,fingerprint:fingerprint({viewerSeat,empty:true})};
  return null;
 }
 const top=deck[0],info=session.infoLookup(top.id),binding=bindTarget(session.duel.core,top.uid);
 if(!info||!binding)throw new Error('Carta do topo ou vínculo privado ausente.');
 const snapshot:ScorpionPeekSnapshot={viewerSeat,empty:false,cardUid:top.uid,cardId:top.id,
  cardName:cardName(info),binding,fingerprint:fingerprint({viewerSeat,uid:top.uid,id:top.id,binding})};
 session.peekSnapshots[eventId]=snapshot;
 return {recipientSeat:viewerSeat,kind:'deck-peek',cardUid:top.uid,cardId:top.id,cardName:cardName(info)};
}

/** Gorg's monster-return mode binds only a monster controlled by the damaged team. */
export function prepareGorgEffect(
 session:ScorpionSession,event:ScorpionBattleDamageEvent,sourceUid:string,mode:GorgMode,targetUid?:string
):ScorpionPlan{
 assertSession(session);
 const context=assertSource(session,event,sourceUid,'gorg');
 if(mode!=='return-opponent-monster-to-deck-top'&&mode!=='mill-opponent-deck-top')throw new Error('Modo Gorg inválido.');
 let targetBinding:TargetBinding|undefined,targetOwnerSeat:ScorpionSeat|undefined,targetCardId:string|undefined;
 let targetIsFusion:boolean|undefined;
 if(mode==='return-opponent-monster-to-deck-top'){
  assertId(targetUid||'','Alvo Gorg');
  const target=findMonster(session.duel,targetUid!);
  if(!target||target.team!==context.opponentTeam||target.monster.entityKind==='token'){
   throw new Error('Gorg exige um monstro não-token controlado pela equipe adversária.');
  }
  const info=session.infoLookup(target.monster.id);
  if(!info)throw new Error('Metadata do alvo Gorg ausente.');
  targetBinding=bindTarget(session.duel.core,targetUid!);
  if(!targetBinding||targetBinding.zone!=='monsters')throw new Error('Vínculo do monstro-alvo Gorg ausente.');
  targetOwnerSeat=physicalSeat(targetUid!);targetCardId=target.monster.id;targetIsFusion=!!info.fusion;
 }else if(targetUid!==undefined)throw new Error('Mill de Gorg não recebe alvo.');
 const payload={eventId:event.eventId,effect:'gorg',sourceUid,team:context.team,opponentTeam:context.opponentTeam,
  activeSeat:event.activeSeat,damageToSeat:event.damageToSeat,turn:event.turn,mode,targetUid,targetBinding};
 const plan:ScorpionPlan={eventId:event.eventId,effect:'gorg',sourceUid,team:context.team,opponentTeam:context.opponentTeam,
  activeSeat:event.activeSeat,damageToSeat:event.damageToSeat,turn:event.turn,mode,sourceBinding:context.sourceBinding,
  ...(targetBinding?{targetBinding,targetUid,targetOwnerSeat,targetCardId,targetIsFusion}:{}),fingerprint:fingerprint(payload)};
 return registerPlan(session,plan);
}
function makeResult(
 plan:ScorpionPlan,status:ScorpionStatus,operation?:string,privatePayload?:ScorpionPrivatePayload,
 resolution?:ScorpionResolution,publicDetails:Partial<ScorpionPublicResult>={}
):ScorpionResult{
 const publicResult:ScorpionPublicResult={eventId:plan.eventId,sourceUid:plan.sourceUid,effect:plan.effect,
  mode:plan.mode,status,...(operation?{operation}:{}),...publicDetails,replayed:false};
 return {public:publicResult,...(privatePayload?{private:privatePayload}:{}),...(resolution?{resolution}:{}),replayed:false};
}
function duplicateResult(result:ScorpionResult):ScorpionResult{
 return {...result,public:{...result.public,status:'duplicate',replayed:true},replayed:true,originalStatus:result.public.status};
}
function cachedResult(session:ScorpionSession,eventId:string,choice:'top'|'bottom'|undefined,effectNegated:boolean):ScorpionResult|undefined{
 const cached=session.receipts[eventId];
 if(!cached)return undefined;
 if(cached.choice!==choice||cached.effectNegated!==effectNegated){
  throw new Error('Replay Dark Scorpion tentou alterar a escolha original.');
 }
 return duplicateResult(cached.result);
}

/** Chick resolution is an instruction for the central resolver; it never moves cards itself. */
export function resolveChickEffect(
 session:ScorpionSession,eventId:string,placement?:'top'|'bottom',effectNegated=false
):ScorpionResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=cachedResult(session,eventId,placement,effectNegated);
 if(cached)return cached;
 const plan=session.pending[eventId];
 if(!plan||plan.effect!=='chick')throw new Error('Efeito Chick não foi preparado.');
 if(plan.mode==='return-field-card'&&placement!==undefined)throw new Error('Retorno de Chick não recebe escolha de posição.');
 let result:ScorpionResult;
 if(effectNegated)result=makeResult(plan,'effect-negated');
 else if(!activeSeatStillValid(session.duel,plan))result=makeResult(plan,'active-seat-changed');
 else if(!damageRecipientStillValid(session.duel,plan))result=makeResult(plan,'damage-recipient-changed');
 else if(plan.mode==='return-field-card'){
  const target=findFieldCard(session.duel,plan.targetUid!);
  if(!plan.targetBinding||!targetBindingValid(session.duel.core,plan.targetBinding)||!target||target.card.entityKind==='token'){
   result=makeResult(plan,'stale-target');
  }else{
   const info=session.infoLookup(target.card.id);
   if(!info)throw new Error('Metadata do alvo Chick ausente na resolução.');
   const ownerSeat=physicalSeat(target.card.uid),fusion=!!info.fusion;
   const destinationZone=fusion?'extra':'hand';
   const privatePayload:ScorpionPrivatePayload|undefined=target.card.faceUp?undefined:{
    recipientSeat:ownerSeat,kind:'hidden-card-owner',cardUid:target.card.uid,cardId:target.card.id,cardName:cardName(info)
   };
   result=makeResult(plan,'resolved',fusion?'return-field-card-to-owner-extra':'return-field-card-to-owner-hand',
    privatePayload,{operation:fusion?'return-field-card-to-owner-extra':'return-field-card-to-owner-hand',
     targetUid:target.card.uid,destinationSeat:ownerSeat,destinationZone,ownerSeat},
    target.card.faceUp?{revealedCardUid:target.card.uid,revealedCardId:target.card.id,revealedCardName:cardName(info),ownerSeat}:{ownerSeat});
  }
 }else{
  const snapshot=session.peekSnapshots[eventId];
  if(!snapshot)throw new Error('O peek privado deve ser entregue antes da resolução.');
  if(snapshot.empty)result=makeResult(plan,'no-op-empty-deck');
  else if(placement!=='top'&&placement!=='bottom')throw new Error('Chick exige escolha privada de topo ou fundo.');
  else{
   const deck=heldForSeat(session.duel,plan.damageToSeat).deck;
   if(!snapshot.binding||!targetBindingValid(session.duel.core,snapshot.binding)||deck[0]?.uid!==snapshot.cardUid){
    result=makeResult(plan,'stale-choice');
   }else{
    const privatePayload:ScorpionPrivatePayload={recipientSeat:plan.activeSeat,kind:'deck-peek',
     cardUid:snapshot.cardUid!,cardId:snapshot.cardId!,cardName:snapshot.cardName!,placement};
    result=makeResult(plan,'resolved','reorder-opponent-deck-top',privatePayload,
     {operation:'reorder-opponent-deck-top',cardUid:snapshot.cardUid,sourceDeckSeat:plan.damageToSeat,placement});
   }
  }
 }
 delete session.pending[eventId];delete session.peekSnapshots[eventId];
 session.receipts[eventId]={choice:placement,effectNegated,result};
 assertSession(session);return structuredClone(result);
}

/** Gorg resolution is an instruction; deck/grave/Extra mutations belong to the central resolver. */
export function resolveGorgEffect(session:ScorpionSession,eventId:string,effectNegated=false):ScorpionResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=cachedResult(session,eventId,undefined,effectNegated);
 if(cached)return cached;
 const plan=session.pending[eventId];
 if(!plan||plan.effect!=='gorg')throw new Error('Efeito Gorg não foi preparado.');
 let result:ScorpionResult;
 if(effectNegated)result=makeResult(plan,'effect-negated');
 else if(!activeSeatStillValid(session.duel,plan))result=makeResult(plan,'active-seat-changed');
 else if(!damageRecipientStillValid(session.duel,plan))result=makeResult(plan,'damage-recipient-changed');
 else if(plan.mode==='return-opponent-monster-to-deck-top'){
  const target=findMonster(session.duel,plan.targetUid!);
  if(!plan.targetBinding||!targetBindingValid(session.duel.core,plan.targetBinding)||!target||
   target.team!==plan.opponentTeam||target.monster.entityKind==='token'){
   result=makeResult(plan,'stale-target');
  }else{
   const info=session.infoLookup(target.monster.id);
   if(!info)throw new Error('Metadata do alvo Gorg ausente na resolução.');
   const ownerSeat=physicalSeat(target.monster.uid),fusion=!!info.fusion;
   const operation=fusion?'return-opponent-fusion-to-owner-extra':'return-opponent-monster-to-owner-deck-top';
   const privatePayload:ScorpionPrivatePayload|undefined=target.monster.faceUp?undefined:{
    recipientSeat:ownerSeat,kind:'hidden-card-owner',cardUid:target.monster.uid,cardId:target.monster.id,cardName:cardName(info)
   };
   result=makeResult(plan,'resolved',operation,privatePayload,
    {operation,targetUid:target.monster.uid,destinationSeat:ownerSeat,destinationZone:fusion?'extra':'deck',ownerSeat},
    target.monster.faceUp?{revealedCardUid:target.monster.uid,revealedCardId:target.monster.id,revealedCardName:cardName(info),ownerSeat}:{ownerSeat});
  }
 }else{
  const deck=heldForSeat(session.duel,plan.damageToSeat).deck;
  if(!deck.length)result=makeResult(plan,'no-op-empty-deck');
  else{
   const top=deck[0],info=session.infoLookup(top.id);
   if(!info)throw new Error('Metadata do topo do Deck adversário ausente.');
   result=makeResult(plan,'resolved','send-opponent-deck-top-to-shared-grave',undefined,
    {operation:'send-opponent-deck-top-to-shared-grave',cardUid:top.uid,destinationZone:'shared-grave',
     sourceDeckSeat:plan.damageToSeat,graveTeam:plan.opponentTeam,ownerSeat:physicalSeat(top.uid)},
    {revealedCardUid:top.uid,revealedCardId:top.id,revealedCardName:cardName(info),ownerSeat:physicalSeat(top.uid)});
  }
 }
 delete session.pending[eventId];
 session.receipts[eventId]={effectNegated,result};
 assertSession(session);return structuredClone(result);
}

/** Public channels receive only public facts; private payloads go to one physical seat. */
export function projectScorpionResult(
 result:ScorpionResult,viewerSeat:ScorpionSeat
):ScorpionPublicResult&{private?:ScorpionPrivatePayload}{
 return {...result.public,...(result.private?.recipientSeat===viewerSeat?{private:structuredClone(result.private)}:{})};
}
