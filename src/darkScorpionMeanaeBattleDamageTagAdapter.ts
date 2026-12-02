import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,targetBindingValid,synchronizeCardLifetimes,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster,CardRef} from './duelEngine';

export const DARK_SCORPION_MEANAE_ID='74153887';
export const DARK_SCORPION_MEANAE_CID=5766;
export type MeanaeTeam=0|1;
export type MeanaeSeat=0|1|2|3;
export type MeanaeMode='search-deck'|'recover-grave';
export type MeanaeDefinition={id:string;name:string;kind:'monster';effect:'meanae'};
export type MeanaeLookup=(id:string)=>MeanaeDefinition|undefined;
export type MeanaeInfo={kind?:'monster'|'spell'|'trap';name?:string;englishName?:string;fusion?:unknown};
export type MeanaeInfoLookup=(id:string)=>MeanaeInfo|undefined;
export type MeanaeNegationCheck=(duel:DuelState,uid:string)=>boolean;
type HeldCards={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type LocatedMonster={team:MeanaeTeam;monster:Monster};
export type MeanaeChoiceOption={uid:string;id:string;name:string;ownerSeat:MeanaeSeat;binding:TargetBinding};
export type MeanaeChoiceSnapshot={viewerSeat:MeanaeSeat;options:MeanaeChoiceOption[];fingerprint:string};
const definitions:Readonly<Record<string,MeanaeDefinition>>={
 [DARK_SCORPION_MEANAE_ID]:{id:DARK_SCORPION_MEANAE_ID,name:'Dark Scorpion - Meanae the Thorn',kind:'monster',effect:'meanae'}
};
export function defaultMeanaeLookup(id:string):MeanaeDefinition|undefined{return definitions[id];}
function assertId(value:string,label:string):void{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value))throw new Error(label+' inválido.');
}
function fingerprint(value:unknown):string{return createHash('sha256').update(JSON.stringify(value)).digest('hex');}
function physicalSeat(uid:string):MeanaeSeat{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('UID físico 2v2 inválido.');
 return Number(match[1]) as MeanaeSeat;
}
function heldForSeat(duel:TagDuel,seat:MeanaeSeat):HeldCards{
 const team=(seat%2) as MeanaeTeam;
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
function findGrave(duel:TagDuel,team:MeanaeTeam,uid:string):CardRef|undefined{
 let found:CardRef|undefined;
 for(const side of [0,1] as const){
  const card=duel.core.players[side].grave.find(value=>value.uid===uid);
  if(card){if(found)throw new Error('UID duplicado nos Cemitérios.');if(side===team)found=card;}
 }
 return found;
}
function isDarkScorpion(info:MeanaeInfo|undefined):boolean{
 return !!info&&/\bdark\s+scorpion\b/i.test((info.englishName||'')+' '+(info.name||''));
}
function cardName(info:MeanaeInfo):string{return info.englishName||info.name||'Carta sem nome';}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('Meanae exige TagDuel clássico.');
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
  const seat=physicalSeat(ref.uid),info=getDuelCard(ref.id) as MeanaeInfo|undefined;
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
 // Field Zone is separate; hand limit is checked at End Phase, never during Battle Phase.
}
function assertSession(session:MeanaeSession):void{
 if(!session||typeof session!=='object'||!session.duel||typeof session.lookup!=='function'||
  typeof session.infoLookup!=='function'||typeof session.isNegated!=='function'||
  !session.pending||!session.optionSnapshots||!session.receipts)throw new Error('Sessão Meanae inválida.');
 assertRules(session.duel);
}
function assertDamageEvent(duel:TagDuel,event:MeanaeBattleDamageEvent):{
 team:MeanaeTeam;opponentTeam:MeanaeTeam;attacker:LocatedMonster
}{
 assertId(event.eventId,'Evento');assertId(event.attackerUid,'Atacante');
 if(event.defenderUid!==undefined)assertId(event.defenderUid,'Defensor');
 if(event.damageKind!=='battle'||!Number.isSafeInteger(event.amount)||event.amount<=0||
  !Number.isSafeInteger(event.opponentLpBefore)||!Number.isSafeInteger(event.opponentLpAfter)||
  event.opponentLpBefore-event.opponentLpAfter!==event.amount||
  duel.core.players[event.damageToTeam].lp!==event.opponentLpAfter||event.damageApplied!==true||event.sourceWasFaceUp!==true||
  (event.damageToTeam!==0&&event.damageToTeam!==1)||!Number.isInteger(event.damageToSeat)||
  event.damageToSeat<0||event.damageToSeat>3||event.damageToSeat%2!==event.damageToTeam){
  throw new Error('Somente dano de batalha positivo com assento físico válido pode disparar Meanae.');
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
 return {team,opponentTeam:(1-team) as MeanaeTeam,attacker};
}
export type MeanaeBattleDamageEvent={
 eventId:string;turn:number;activeSeat:MeanaeSeat;attackerUid:string;defenderUid?:string;
 damageToTeam:MeanaeTeam;damageToSeat:MeanaeSeat;damageKind:'battle'|'effect';amount:number;
 opponentLpBefore:number;opponentLpAfter:number;damageApplied:boolean;sourceWasFaceUp:boolean
};
export type MeanaePlan={
 eventId:string;sourceUid:string;team:MeanaeTeam;opponentTeam:MeanaeTeam;
 activeSeat:MeanaeSeat;damageToSeat:MeanaeSeat;turn:number;mode:MeanaeMode;
 sourceBinding:TargetBinding;fingerprint:string
};
export type MeanaeResult={
 eventId:string;sourceUid:string;mode:MeanaeMode;
 status:'resolved'|'effect-negated'|'active-seat-changed'|'damage-recipient-changed'|
  'stale-choice'|'no-legal-target'|'duplicate';
 operation?:'add-deck-card-to-hand'|'add-grave-card-to-hand';
 destinationSeat?:MeanaeSeat;selectedUid?:string;selectedCardId?:string;
 selectedOwnerSeat?:MeanaeSeat;replayed:boolean;originalStatus?:MeanaeResult['status']
};
export type MeanaeSession={
 duel:TagDuel;lookup:MeanaeLookup;infoLookup:MeanaeInfoLookup;isNegated:MeanaeNegationCheck;
 pending:Record<string,MeanaePlan>;optionSnapshots:Record<string,MeanaeChoiceSnapshot>;
 receipts:Record<string,{fingerprint:string;selectionUid?:string;effectNegated:boolean;result:MeanaeResult}>
};
export function createMeanaeSession(
 input:TagDuel,lookup:MeanaeLookup=defaultMeanaeLookup,
 infoLookup:MeanaeInfoLookup=(id)=>getDuelCard(id) as MeanaeInfo|undefined,
 isNegated:MeanaeNegationCheck=monsterEffectsNegated
):MeanaeSession{
 assertRules(input);
 const duel=structuredClone(input);
 synchronizeCardLifetimes(duel.core);
 const session:MeanaeSession={duel,lookup,infoLookup,isNegated,pending:{},optionSnapshots:{},receipts:{}};
 assertSession(session);return session;
}
export function prepareMeanaeEffect(
 session:MeanaeSession,event:MeanaeBattleDamageEvent,sourceUid:string,mode:MeanaeMode
):MeanaePlan{
 assertSession(session);
 const {team,opponentTeam,attacker}=assertDamageEvent(session.duel,event);
 assertId(sourceUid,'Meanae');
 if(sourceUid!==event.attackerUid||attacker.monster.uid!==sourceUid||
  session.lookup(attacker.monster.id)?.effect!=='meanae'||session.isNegated(session.duel.core,sourceUid)){
  throw new Error('Meanae não causou dano de batalha com o efeito ativo.');
 }
 if(mode!=='search-deck'&&mode!=='recover-grave')throw new Error('Modo Meanae inválido.');
 const payload={eventId:event.eventId,sourceUid,team,opponentTeam,activeSeat:event.activeSeat,
  damageToSeat:event.damageToSeat,turn:event.turn,mode};
 const existing=session.pending[event.eventId];
 if(existing){
  if(existing.fingerprint!==fingerprint(payload))throw new Error('Evento Meanae reutilizado com payload diferente.');
  return structuredClone(existing);
 }
 if(Object.hasOwn(session.receipts,event.eventId))throw new Error('Evento Meanae já resolvido.');
 const sourceBinding=bindTarget(session.duel.core,sourceUid);
 if(!sourceBinding||sourceBinding.zone!=='monsters')throw new Error('Vínculo físico de Meanae ausente.');
 const plan:MeanaePlan={eventId:event.eventId,sourceUid,team,opponentTeam,activeSeat:event.activeSeat,
  damageToSeat:event.damageToSeat,turn:event.turn,mode,sourceBinding,fingerprint:fingerprint(payload)};
 session.pending[event.eventId]=plan;
 assertSession(session);return structuredClone(plan);
}

/** The controller alone chooses; Deck options are read only from that physical seat. */
export function getMeanaeChoiceOptions(
 session:MeanaeSession,eventId:string,viewerSeat:MeanaeSeat
):MeanaeChoiceOption[]{
 assertSession(session);assertId(eventId,'Evento');
 const plan=session.pending[eventId];
 if(!plan)throw new Error('Efeito Meanae não foi preparado.');
 if(viewerSeat!==plan.activeSeat)throw new Error('A escolha pertence somente ao assento físico ativo.');
 const existing=session.optionSnapshots[eventId];
 if(existing){
  if(existing.viewerSeat!==viewerSeat)throw new Error('Opções privadas já vinculadas a outro assento.');
  return structuredClone(existing.options);
 }
 const options:MeanaeChoiceOption[]=[];
 const cards=plan.mode==='search-deck'
  ?heldForSeat(session.duel,plan.activeSeat).deck
  :session.duel.core.players[plan.team].grave;
 for(const card of cards){
  const ownerSeat=physicalSeat(card.uid),info=session.infoLookup(card.id);
  if(!isDarkScorpion(info))continue;
  if(plan.mode==='search-deck'&&ownerSeat!==plan.activeSeat){
   throw new Error('Deck pesquisado contém carta de outro assento físico.');
  }
  if(plan.mode==='recover-grave'&&ownerSeat%2!==plan.team){
   throw new Error('Cemitério compartilhado contém carta de outra equipe.');
  }
  const binding=bindTarget(session.duel.core,card.uid);
  if(!binding)throw new Error('Vínculo da carta Dark Scorpion escolhível ausente.');
  options.push({uid:card.uid,id:card.id,name:cardName(info!),ownerSeat,binding});
 }
 session.optionSnapshots[eventId]={viewerSeat,options:structuredClone(options),fingerprint:fingerprint(options)};
 return structuredClone(options);
}
function activeSeatStillValid(duel:TagDuel,plan:MeanaePlan):boolean{
 return duel.core.turn===plan.turn&&duel.core.phase==='battle'&&duel.cursor===plan.activeSeat&&
  duel.active[plan.team]===plan.activeSeat&&duel.core.current===plan.team;
}
function choiceStillValid(session:MeanaeSession,plan:MeanaePlan,option:MeanaeChoiceOption):boolean{
 if(!targetBindingValid(session.duel.core,option.binding))return false;
 if(plan.mode==='search-deck'){
  return heldForSeat(session.duel,plan.activeSeat).deck.some(card=>card.uid===option.uid&&card.id===option.id);
 }
 const found=findGrave(session.duel,plan.team,option.uid);
 return !!found&&found.id===option.id;
}
/** Returns an instruction only; the central resolver performs the actual movement. */
export function resolveMeanaeEffect(
 session:MeanaeSession,eventId:string,selectionUid?:string,effectNegated=false
):MeanaeResult{
 assertSession(session);assertId(eventId,'Evento');
 const cached=session.receipts[eventId];
 if(cached){
  if(cached.selectionUid!==selectionUid||cached.effectNegated!==effectNegated){
   throw new Error('Replay Meanae tentou alterar a escolha original.');
  }
  return {...cached.result,status:'duplicate',replayed:true,originalStatus:cached.result.status};
 }
 const plan=session.pending[eventId];
 if(!plan)throw new Error('Efeito Meanae não foi preparado.');
 let status:MeanaeResult['status']='resolved';
 let operation:MeanaeResult['operation']|undefined,selected:MeanaeChoiceOption|undefined;
 if(effectNegated)status='effect-negated';
 else if(!activeSeatStillValid(session.duel,plan))status='active-seat-changed';
 else if(session.duel.active[plan.opponentTeam]!==plan.damageToSeat)status='damage-recipient-changed';
 else{
  const snapshot=session.optionSnapshots[eventId]??(getMeanaeChoiceOptions(session,eventId,plan.activeSeat),session.optionSnapshots[eventId]);
  if(!snapshot||snapshot.viewerSeat!==plan.activeSeat)throw new Error('Escolha Meanae ausente.');
  if(!snapshot.options.length)status='no-legal-target';
  else if(!selectionUid)throw new Error('Seleção Dark Scorpion obrigatória.');
  else{
   selected=snapshot.options.find(option=>option.uid===selectionUid);
   if(!selected)throw new Error('Carta selecionada não pertence às opções autorizadas.');
   if(!choiceStillValid(session,plan,selected))status='stale-choice';
   else operation=plan.mode==='search-deck'?'add-deck-card-to-hand':'add-grave-card-to-hand';
  }
 }
 delete session.pending[eventId];delete session.optionSnapshots[eventId];
 const result:MeanaeResult={eventId,sourceUid:plan.sourceUid,mode:plan.mode,status,
  ...(operation?{operation,destinationSeat:plan.activeSeat,selectedUid:selected!.uid,
   selectedCardId:selected!.id,selectedOwnerSeat:selected!.ownerSeat}:{}),replayed:false};
 session.receipts[eventId]={fingerprint:plan.fingerprint,selectionUid,effectNegated,result};
 assertSession(session);return structuredClone(result);
}
