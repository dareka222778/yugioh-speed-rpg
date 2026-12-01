import type {CardRef} from './duelEngine';
import type {TagDuel} from './tagDuel';
import {assertTagDuel,tagInventory} from './tagDuel';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import {getDuelCard} from './effectRegistry';
import {synchronizeCardLifetimes} from './cardLifetime';

export const BERSERK_DRAGON_ID='85605684';
export const BERSERK_DRAGON_KONAMI_CID=5700;
export const A_DEAL_WITH_DARK_RULER_ID='06850209';
export const A_DEAL_WITH_DARK_RULER_KONAMI_CID=5722;

export type Team=0|1;
export type Seat=0|1|2|3;
export type BerserkLookup=(id:string)=>({kind:'monster';effect:'berserk-dragon'}|{kind:'spell';effect:'a-deal-with-dark-ruler'})|undefined;
export type Level8MonsterSentEvent={
 eventId:string;uid:string;cardId:string;ownerSeat:Seat;controllerTeam:Team;turn:number;
 fromZone:'monster'|'equip';wasUnderTeamControl:boolean;sentToGraveyard:boolean
};
export type Level8MonsterSentReceipt={
 eventId:string;uid:string;ownerSeat:Seat;controllerTeam:Team;turn:number;level:number;eligible:boolean;replayed:boolean
};
export type ADealActivationEvent={
 eventId:string;sourceUid:string;resourceSeat:Seat;sourceZone:'hand'|'set';
 activationWindow:'own-turn'|'response';turn:number
};
export type ADealActivationReceipt={
 eventId:string;sourceUid:string;resourceSeat:Seat;controllerTeam:Team;turn:number;
 sourceZone:'hand'|'set';activationWindow:'own-turn'|'response';eligibleEventIds:string[];replayed:boolean
};
export type SummonPermit={
 permitId:string;activationId:string;uid:string;cardId:string;ownerSeat:Seat;controllerTeam:Team;
 turn:number;fromZone:'hand'|'deck';method:'a-deal-with-dark-ruler'
};
export type ADealResolution={
 activationId:string;applied:boolean;
 reason:'summon-permitted'|'activation-negated'|'effect-negated'|'no-legal-copy';
 permit?:SummonPermit;replayed:boolean
};
export type AttackDeclarationEvent={
 eventId:string;attackerUid:string;attackerSeat:Seat;turn:number;targetUid?:string;direct?:boolean;effectNegated?:boolean
};
export type BerserkAttackResult={
 eventId:string;attackerUid:string;effect:'berserk-multiattack'|'normal';
 allowed:boolean;reason:'allowed'|'attack-limit'|'opponent-monsters-remain'|'target-already-attacked'|'direct-already-used'|'direct-after-monster'|'monster-after-direct';
 attacksUsed:number;replayed:boolean
};
export type BerserkEndPhaseEvent={
 eventId:string;sourceUid:string;controllerTeam:Team;turn:number;currentAtk:number;effectNegated?:boolean
};
export type BerserkEndPhaseResult={
 eventId:string;sourceUid:string;controllerTeam:Team;turn:number;applied:boolean;
 reason:'atk-reduced'|'source-not-on-field'|'source-not-face-up'|'effect-negated'|'not-end-phase'|'not-active-team'|'already-resolved';
 previousAtk:number;nextAtk:number;receiptId:string;replayed:boolean
};

type Holder={deck:CardRef[];hand:CardRef[];extra?:CardRef[]};
type Monster=TagDuel['core']['players'][number]['monsters'][number];
type HighLevelRecord=Level8MonsterSentReceipt&Pick<Level8MonsterSentEvent,'fromZone'|'wasUnderTeamControl'|'sentToGraveyard'>&{cardId:string};
type ActivationRecord=ADealActivationReceipt;
type ActivationReceipt={outcome:'activation-negated'|'effect-negated'|'resolved';selectedDragonUid?:string;result:ADealResolution};
type AttackLedger={turn:number;attacks:number;directAttacks:number;directBlocked:boolean;targetEpochs:Record<string,number>};
type AttackReceipt={event:AttackDeclarationEvent;result:BerserkAttackResult};
type EndPhaseReceipt={event:BerserkEndPhaseEvent;result:BerserkEndPhaseResult};
export type BerserkDragonSession={
 duel:TagDuel;
 highLevelSends:Record<string,HighLevelRecord>;
 activations:Record<string,ActivationRecord>;
 activationReceipts:Record<string,ActivationReceipt>;
 summonPermits:Record<string,SummonPermit>;
 consumedPermits:Record<string,true>;
 attacks:Record<string,AttackLedger>;
 attackReceipts:Record<string,AttackReceipt>;
 endPhaseReceipts:Record<string,EndPhaseReceipt>;inventoryFingerprint:string
};

const defaultLookup:BerserkLookup=id=>{
 if(id===BERSERK_DRAGON_ID)return {kind:'monster',effect:'berserk-dragon'};
 if(id===A_DEAL_WITH_DARK_RULER_ID)return {kind:'spell',effect:'a-deal-with-dark-ruler'};
 return undefined;
};
const teamForSeat=(seat:Seat):Team=>(seat%2) as Team;
function assertTeam(team:number):asserts team is Team{if(team!==0&&team!==1)throw new Error('Equipe 2v2 inválida.');}
function assertSeat(seat:number):asserts seat is Seat{if(!Number.isInteger(seat)||seat<0||seat>3)throw new Error('Assento físico inválido.');}
function physicalSeat(uid:string):Seat|null{const match=/^m([0-3]):/.exec(uid);return match?Number(match[1]) as Seat:null;}
function assertId(value:string,max=192):void{
 if(typeof value!=='string'||!value.trim()||value.length>max||!/^[a-zA-Z0-9:_-]+$/.test(value)||['__proto__','constructor','prototype'].includes(value))throw new Error('Identificador do evento inválido.');
}
function assertClassic(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic')throw new Error('O adapter exige TagDuel clássico.');
 assertTagDuel(duel);
 if(!duel.core.teamRotation||duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2)throw new Error('Estrutura física TagDuel incompleta.');
}
export function assertBerserkDragonRules(duel:TagDuel):void{
 assertClassic(duel);
 const rules=rulesFor(duel.core);
 if(rules.mainDeckMin!==20||rules.mainDeckMax!==30||rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||rules.spellTrapZones!==3||rules.extraDeckMax!==5)throw new Error('O adapter exige Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra Deck 5.');
 const extraUids=new Set<string>();
 for(const player of duel.core.players){
  if(player.monsters.length>RULES_PROFILE.monsterZones)throw new Error('Limite de três Monster Zones excedido.');
  if(player.backrow.length>RULES_PROFILE.spellTrapZones)throw new Error('Limite de três Spell/Trap Zones excedido.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 const main=[0,0,0,0],extra=[0,0,0,0];
 for(const card of tagInventory(duel).filter(card=>card.entityKind!=='token')){
  const owner=physicalSeat(card.uid);if(owner===null)throw new Error('Carta sem proprietário físico.');
  if(extraUids.has(card.uid)||!!getDuelCard(card.id)?.fusion)extra[owner]++;else main[owner]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax)throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  if(extra[seat]>rules.extraDeckMax)throw new Error('Deck Adicional físico excedeu cinco cartas no assento '+seat+'.');
 }
 // A mão pode ultrapassar seis durante o turno; o descarte ocorre apenas na End Phase.
}
function physicalHolder(duel:TagDuel,seat:Seat):Holder{
 const team=teamForSeat(seat);
 if(duel.active[team]===seat)return duel.core.players[team] as Holder;
 const held=duel.reserves[String(seat)];
 if(!held)throw new Error('Zona privada do proprietário físico não encontrada.');
 return held as Holder;
}
function findPrivateCard(duel:TagDuel,seat:Seat,uid:string):{zone:'hand'|'deck';card:CardRef}|undefined{
 const holder=physicalHolder(duel,seat);
 const hand=holder.hand.find(card=>card.uid===uid);
 if(hand)return {zone:'hand',card:hand};
 const deck=holder.deck.find(card=>card.uid===uid);
 if(deck)return {zone:'deck',card:deck};
 return undefined;
}
function findBackrow(duel:TagDuel,team:Team,uid:string){
 let found:TagDuel['core']['players'][number]['backrow'][number]|undefined;
 for(const card of duel.core.players[team].backrow)if(card.uid===uid){if(found)throw new Error('UID duplicado na Spell/Trap Zone.');found=card;}
 return found;
}
function findMonster(duel:TagDuel,uid:string):{team:Team;monster:Monster}|undefined{
 let found:{team:Team;monster:Monster}|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(card=>card.uid===uid);
  if(monster){if(found)throw new Error('UID duplicado no campo.');found={team,monster};}
 }
 return found;
}
function cardEpoch(duel:TagDuel,uid:string):number{
 synchronizeCardLifetimes(duel.core);
 return duel.core.cardLifetimes?.[uid]?.epoch??0;
}
function sameSend(a:Level8MonsterSentEvent,b:Level8MonsterSentEvent):boolean{return JSON.stringify(a)===JSON.stringify(b);}
function sameActivation(a:ActivationRecord,b:ADealActivationEvent):boolean{
 return a.eventId===b.eventId&&a.sourceUid===b.sourceUid&&a.resourceSeat===b.resourceSeat&&a.turn===b.turn&&a.sourceZone===b.sourceZone&&a.activationWindow===b.activationWindow&&a.controllerTeam===teamForSeat(b.resourceSeat);
}
function sameAttack(a:AttackDeclarationEvent,b:AttackDeclarationEvent):boolean{return JSON.stringify(a)===JSON.stringify(b);}
function sameEndPhase(a:BerserkEndPhaseEvent,b:BerserkEndPhaseEvent):boolean{return JSON.stringify(a)===JSON.stringify(b);}
function inventoryFingerprint(duel:TagDuel):string{
 return tagInventory(duel).map(card=>card.uid+':'+card.id+':'+(card.entityKind??'card')).sort().join('|');
}
function assertSession(session:BerserkDragonSession):void{
 if(!session||!session.duel||!session.highLevelSends||!session.activations||!session.activationReceipts||!session.summonPermits||!session.consumedPermits||!session.attacks||!session.attackReceipts||!session.endPhaseReceipts||typeof session.inventoryFingerprint!=='string')throw new Error('Sessão Berserk Dragon inválida.');
 assertBerserkDragonRules(session.duel);
 if(inventoryFingerprint(session.duel)!==session.inventoryFingerprint)throw new Error('Inventário físico mudou dentro da sessão Berserk.');
 for(const [id,event]of Object.entries(session.highLevelSends))if(id!==event.eventId||physicalSeat(event.uid)!==event.ownerSeat||!Number.isSafeInteger(event.level)||event.level<1||typeof event.eligible!=='boolean')throw new Error('Ledger de monstros Level 8+ inconsistente.');
 for(const [id,activation]of Object.entries(session.activations))if(id!==activation.eventId||activation.controllerTeam!==teamForSeat(activation.resourceSeat)||(activation.activationWindow!=='own-turn'&&activation.activationWindow!=='response'))throw new Error('Ativação A Deal inconsistente.');
 for(const [id,permit]of Object.entries(session.summonPermits))if(id!==permit.permitId||physicalSeat(permit.uid)!==permit.ownerSeat||permit.method!=='a-deal-with-dark-ruler')throw new Error('Permissão de Invocação Berserk inconsistente.');
 for(const [id,ledger]of Object.entries(session.attacks))if(!id||!Number.isSafeInteger(ledger.turn)||ledger.turn<1||!Number.isSafeInteger(ledger.attacks)||ledger.attacks<0||!Number.isSafeInteger(ledger.directAttacks)||ledger.directAttacks<0||typeof ledger.directBlocked!=='boolean'||!ledger.targetEpochs)throw new Error('Registro de ataques Berserk inconsistente.');
 for(const [id,receipt]of Object.entries(session.attackReceipts))if(id!==receipt.event.eventId||id!==receipt.result.eventId)throw new Error('Recibo de ataque Berserk inconsistente.');
 for(const [id,receipt]of Object.entries(session.endPhaseReceipts))if(id!==JSON.stringify([receipt.event.eventId,receipt.event.sourceUid])||id!==receipt.result.receiptId)throw new Error('Recibo de End Phase Berserk inconsistente.');
}
function assertHighLevelSend(duel:TagDuel,event:Level8MonsterSentEvent):HighLevelRecord{
 if(!event||typeof event!=='object')throw new Error('Evento de envio ao GY inválido.');
 assertId(event.eventId,96);assertId(event.uid,128);assertId(event.cardId,16);assertTeam(event.controllerTeam);assertSeat(event.ownerSeat);
 if(physicalSeat(event.uid)!==event.ownerSeat||!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn)throw new Error('Proprietário físico ou turno do evento inválido.');
 if(event.fromZone!=='monster'&&event.fromZone!=='equip'||event.wasUnderTeamControl!==true||event.sentToGraveyard!==true)throw new Error('O evento não prova um monstro controlado pela equipe enviado ao GY.');
 const ownerTeam=teamForSeat(event.ownerSeat);
 const card=duel.core.players[ownerTeam].grave.find(item=>item.uid===event.uid);
 if(!card||card.id!==event.cardId)throw new Error('A carta física não está no GY do proprietário.');
 const definition=getDuelCard(event.cardId) as ({level?:number}|undefined);
 const level=definition?.level;
 if(!Number.isSafeInteger(level)||!level||level<1)throw new Error('A carta enviada ao GY não possui Level de monstro válido.');
 return {...event,level,eligible:level>=8,replayed:false};
}
function assertAttackEvent(duel:TagDuel,event:AttackDeclarationEvent,lookup:BerserkLookup):{team:Team;attacker:{team:Team;monster:Monster};effectNegated:boolean}{
 if(!event||typeof event!=='object')throw new Error('Declaração de ataque Berserk inválida.');
 assertId(event.eventId,96);assertId(event.attackerUid,128);
 if(event.direct!==undefined&&typeof event.direct!=='boolean'||event.effectNegated!==undefined&&typeof event.effectNegated!=='boolean')throw new Error('Indicador de ataque inválido.');
 const direct=event.direct===true;
 if(direct===!!event.targetUid)throw new Error('Informe exatamente um alvo ou ataque direto.');
 if(event.targetUid)assertId(event.targetUid,128);
 assertSeat(event.attackerSeat);
 if(!Number.isSafeInteger(event.turn)||event.turn!==duel.core.turn||duel.core.phase!=='battle')throw new Error('Assento, fase ou turno da declaração inválido.');
 const team=teamForSeat(event.attackerSeat);
 if(duel.cursor!==event.attackerSeat||duel.active[team]!==event.attackerSeat||duel.core.current!==team)throw new Error('A declaração não pertence ao representante físico ativo.');
 const attacker=findMonster(duel,event.attackerUid);
 if(!attacker||attacker.team!==team||!attacker.monster.faceUp||attacker.monster.position!=='atk')throw new Error('Berserk Dragon não está face-up em Ataque na equipe ativa.');
 if(lookup(attacker.monster.id)?.effect!=='berserk-dragon')throw new Error('O atacante não é Berserk Dragon.');
 if(event.targetUid){
  const target=findMonster(duel,event.targetUid);
  if(!target||target.team===team)throw new Error('O alvo não pertence à equipe adversária ou não está no campo.');
 }
 return {team,attacker,effectNegated:event.effectNegated===true};
}

export function lookupBerserkDragonPackage(id:string){return defaultLookup(id);}
export function createBerserkDragonAdapter(lookup:BerserkLookup=defaultLookup){
 if(typeof lookup!=='function')throw new Error('Consulta de cartas Berserk inválida.');
 function createSession(duel:TagDuel):BerserkDragonSession{
  assertBerserkDragonRules(duel);
  return {duel:structuredClone(duel),highLevelSends:{},activations:{},activationReceipts:{},summonPermits:{},consumedPermits:{},attacks:{},attackReceipts:{},endPhaseReceipts:{},inventoryFingerprint:inventoryFingerprint(duel)};
 }
 function syncDuel(session:BerserkDragonSession,duel:TagDuel):void{
  assertSession(session);assertBerserkDragonRules(duel);
  if(inventoryFingerprint(duel)!==session.inventoryFingerprint)throw new Error('A sincronização não pode conceder, remover ou trocar cartas físicas.');
  session.duel=structuredClone(duel);assertSession(session);
 }
 function recordHighLevelSend(session:BerserkDragonSession,event:Level8MonsterSentEvent):Level8MonsterSentReceipt{
  assertSession(session);
  const previous=session.highLevelSends[event?.eventId];
  if(previous){
   const previousEvent:Level8MonsterSentEvent={eventId:previous.eventId,uid:previous.uid,cardId:previous.cardId,ownerSeat:previous.ownerSeat,controllerTeam:previous.controllerTeam,turn:previous.turn,fromZone:previous.fromZone,wasUnderTeamControl:previous.wasUnderTeamControl,sentToGraveyard:previous.sentToGraveyard};
   if(!sameSend(previousEvent,event))throw new Error('ID de envio ao GY reutilizado com dados diferentes.');
   return {...previous,replayed:true};
  }
  const record=assertHighLevelSend(session.duel,event);
  session.highLevelSends[event.eventId]=record;
  const {cardId:_cardId,fromZone:_fromZone,wasUnderTeamControl:_controlled,sentToGraveyard:_sent,...receipt}=record;
  return {...receipt,replayed:false};
 }
 function activateADeal(session:BerserkDragonSession,event:ADealActivationEvent):ADealActivationReceipt{
  assertSession(session);
  if(!event||typeof event!=='object')throw new Error('Evento de ativação A Deal inválido.');
  assertId(event.eventId,96);assertId(event.sourceUid,128);assertSeat(event.resourceSeat);
  if(event.sourceZone!=='hand'&&event.sourceZone!=='set'||event.activationWindow!=='own-turn'&&event.activationWindow!=='response')throw new Error('Zona ou janela A Deal inválida.');
  if(!Number.isSafeInteger(event.turn)||event.turn!==session.duel.core.turn)throw new Error('Turno A Deal inválido.');
  const previous=session.activations[event.eventId];
  if(previous){
   if(!sameActivation(previous,event))throw new Error('ID de ativação A Deal reutilizado com dados diferentes.');
   return {...previous,eligibleEventIds:[...previous.eligibleEventIds],replayed:true};
  }
  const team=teamForSeat(event.resourceSeat);
  if(session.duel.active[team]!==event.resourceSeat||session.duel.core.priority!==team||session.duel.core.damageStep||session.duel.core.phase==='finished'||session.duel.core.phase==='discard'||session.duel.core.phase==='choice')throw new Error('Representante, prioridade ou janela A Deal inválidos.');
  if(event.activationWindow==='own-turn'){
   if(session.duel.core.current!==team||session.duel.cursor!==event.resourceSeat)throw new Error('A Deal da mão exige o turno do proprietário físico ativo.');
  }else if(session.duel.core.current===team||session.duel.core.phase!=='response'){
   throw new Error('A Deal setada só pode responder durante o turno adversário.');
  }
  let sourceId:string;
  if(event.sourceZone==='hand'){
   if(event.activationWindow!=='own-turn'||physicalSeat(event.sourceUid)!==event.resourceSeat)throw new Error('A Deal da mão deve pertencer ao representante ativo.');
   const source=physicalHolder(session.duel,event.resourceSeat).hand.find(card=>card.uid===event.sourceUid);
   if(!source)throw new Error('A Deal não está na mão física do representante ativo.');
   sourceId=source.id;
  }else{
   const source=findBackrow(session.duel,team,event.sourceUid);
   if(!source||source.faceUp||!Number.isSafeInteger(source.setTurn)||source.setTurn>=event.turn)throw new Error('A Deal setada não está disponível desde um turno anterior.');
   sourceId=source.id;
  }
  if(lookup(sourceId)?.effect!=='a-deal-with-dark-ruler')throw new Error('A fonte não é A Deal with Dark Ruler.');
  const eligibleEventIds=Object.values(session.highLevelSends)
   .filter(item=>item.turn===event.turn&&item.controllerTeam===team&&item.eligible)
   .map(item=>item.eventId).sort();
  if(!eligibleEventIds.length)throw new Error('A Deal exige monstro Level 8+ controlado pela equipe enviado ao GY neste turno.');
  const receipt:ADealActivationReceipt={eventId:event.eventId,sourceUid:event.sourceUid,resourceSeat:event.resourceSeat,controllerTeam:team,turn:event.turn,sourceZone:event.sourceZone,activationWindow:event.activationWindow,eligibleEventIds,replayed:false};
  session.activations[event.eventId]=receipt;
  return {...receipt,eligibleEventIds:[...eligibleEventIds]};
 }
 function resolveADeal(session:BerserkDragonSession,activationId:string,outcome:{activationNegated?:boolean;effectNegated?:boolean;selectedDragonUid?:string}={}):ADealResolution{
  assertSession(session);assertId(activationId,96);
  if(!outcome||typeof outcome!=='object'||outcome.activationNegated!==undefined&&typeof outcome.activationNegated!=='boolean'||outcome.effectNegated!==undefined&&typeof outcome.effectNegated!=='boolean'||outcome.selectedDragonUid!==undefined&&typeof outcome.selectedDragonUid!=='string')throw new Error('Resultado de resolução A Deal inválido.');
  if(outcome.selectedDragonUid!==undefined)assertId(outcome.selectedDragonUid,128);
  const activation=session.activations[activationId];
  if(!activation)throw new Error('Ativação A Deal não encontrada.');
  const activationNegated=outcome.activationNegated===true,effectNegated=outcome.effectNegated===true;
  if(activationNegated&&effectNegated)throw new Error('A ativação não pode ser simultaneamente negada e resolvida com efeito negado.');
  const outcomeKey:ActivationReceipt['outcome']=activationNegated?'activation-negated':effectNegated?'effect-negated':'resolved';
  const previous=session.activationReceipts[activationId];
  if(previous){
   if(previous.outcome!==outcomeKey||previous.selectedDragonUid!==outcome.selectedDragonUid)throw new Error('A resolução A Deal foi repetida com resultado diferente.');
   return {...previous.result,...(previous.result.permit?{permit:{...previous.result.permit}}:{}),replayed:true};
  }
  let result:ADealResolution;
  if(activationNegated)result={activationId,applied:false,reason:'activation-negated',replayed:false};
  else if(effectNegated)result={activationId,applied:false,reason:'effect-negated',replayed:false};
  else if(!outcome.selectedDragonUid)result={activationId,applied:false,reason:'no-legal-copy',replayed:false};
  else{
   const selected=findPrivateCard(session.duel,activation.resourceSeat,outcome.selectedDragonUid);
   if(!selected||lookup(selected.card.id)?.effect!=='berserk-dragon')result={activationId,applied:false,reason:'no-legal-copy',replayed:false};
   else{
    const ownerSeat=physicalSeat(selected.card.uid);
    if(ownerSeat!==activation.resourceSeat)throw new Error('A cópia selecionada não pertence à mão/Deck privado do representante ativo.');
    const permitId=activationId+':'+selected.card.uid;assertId(permitId);
    const permit:SummonPermit={permitId,activationId,uid:selected.card.uid,cardId:selected.card.id,ownerSeat,controllerTeam:activation.controllerTeam,turn:activation.turn,fromZone:selected.zone,method:'a-deal-with-dark-ruler'};
    session.summonPermits[permitId]=permit;
    result={activationId,applied:true,reason:'summon-permitted',permit,replayed:false};
   }
  }
  session.activationReceipts[activationId]={outcome:outcomeKey,selectedDragonUid:outcome.selectedDragonUid,result};
  return {...result,...result.permit?{permit:{...result.permit}}:{}};
 }
 function assertCanNormalSummon(cardId:string):true{
  if(lookup(cardId)?.effect==='berserk-dragon')throw new Error('Berserk Dragon não pode ser Invocado-Normal/Baixado.');
  return true;
 }
 function assertCanSpecialSummon(session:BerserkDragonSession,cardId:string,method:string,permitId?:string):true{
  assertSession(session);
  if(lookup(cardId)?.effect!=='berserk-dragon')return true;
  if(method!=='a-deal-with-dark-ruler'||!permitId)throw new Error('Berserk Dragon só pode ser Invocado-Especialmente por A Deal with Dark Ruler.');
  const permit=session.summonPermits[permitId];
  if(!permit||permit.cardId!==cardId||session.consumedPermits[permitId])throw new Error('Permissão A Deal ausente, inválida ou já consumida.');
  return true;
 }
 function consumeSummonPermit(session:BerserkDragonSession,permitId:string):SummonPermit{
  assertSession(session);assertId(permitId);
  const permit=session.summonPermits[permitId];
  if(!permit)throw new Error('Permissão A Deal não encontrada.');
  if(session.consumedPermits[permitId])throw new Error('Permissão A Deal já consumida.');
  assertCanSpecialSummon(session,permit.cardId,'a-deal-with-dark-ruler',permitId);
  const selected=findPrivateCard(session.duel,permit.ownerSeat,permit.uid);
  if(!selected||selected.zone!==permit.fromZone||selected.card.id!==permit.cardId)throw new Error('A cópia Berserk não está mais na mão/Deck de origem.');
  session.consumedPermits[permitId]=true;
  return {...permit};
 }
 function declareAttack(session:BerserkDragonSession,event:AttackDeclarationEvent):BerserkAttackResult{
  assertSession(session);
  const previous=session.attackReceipts[event?.eventId];
  if(previous){
   if(!sameAttack(previous.event,event))throw new Error('ID de ataque Berserk reutilizado com dados diferentes.');
   return {...previous.result,replayed:true};
  }
  const {team,attacker,effectNegated}=assertAttackEvent(session.duel,event,lookup);
  const uid=attacker.monster.uid;
  const current=session.attacks[uid];
  const ledger:AttackLedger=current?.turn===event.turn?structuredClone(current):{turn:event.turn,attacks:0,directAttacks:0,directBlocked:false,targetEpochs:{}};
  const opposing=session.duel.core.players[1-team].monsters;
  const direct=event.direct===true;
  let allowed=false;
  let reason:BerserkAttackResult['reason']='allowed';
  const effect:BerserkAttackResult['effect']=effectNegated?'normal':'berserk-multiattack';
  if(effectNegated&&ledger.attacks>=1)reason='attack-limit';
  else if(direct){
   if(opposing.length>0)reason='opponent-monsters-remain';
   else if(ledger.directAttacks>=1)reason='direct-already-used';
   else if(ledger.directBlocked)reason='direct-after-monster';
   else allowed=true;
  }else{
   const targetUid=event.targetUid!;
   const epoch=cardEpoch(session.duel,targetUid);
   if(effectNegated&&ledger.attacks>=1)reason='attack-limit';
   else if(ledger.directAttacks>0)reason='monster-after-direct';
   else if(ledger.targetEpochs[targetUid]===epoch)reason='target-already-attacked';
   else allowed=true;
   if(allowed){ledger.targetEpochs[targetUid]=epoch;ledger.directBlocked=true;}
  }
  if(allowed){
   ledger.attacks++;
   if(direct)ledger.directAttacks++;
  }
  session.attacks[uid]=ledger;
  const result:BerserkAttackResult={eventId:event.eventId,attackerUid:uid,effect,allowed,reason,attacksUsed:ledger.attacks,replayed:false};
  session.attackReceipts[event.eventId]={event:{...event},result};
  return result;
 }
 function resolveEndPhaseAtkLoss(session:BerserkDragonSession,event:BerserkEndPhaseEvent):BerserkEndPhaseResult{
  assertSession(session);
  if(!event||typeof event!=='object')throw new Error('Evento de End Phase Berserk inválido.');
  assertId(event.eventId,96);assertId(event.sourceUid,128);assertTeam(event.controllerTeam);
  if(!Number.isSafeInteger(event.turn)||!Number.isSafeInteger(event.currentAtk)||event.currentAtk<0||event.effectNegated!==undefined&&typeof event.effectNegated!=='boolean')throw new Error('Turno ou ATK Berserk inválido.');
  const receiptId=JSON.stringify([event.eventId,event.sourceUid]);
  const previous=session.endPhaseReceipts[receiptId];
  if(previous){
   if(!sameEndPhase(previous.event,event))throw new Error('A End Phase Berserk foi repetida com dados diferentes.');
   return {...previous.result,applied:false,reason:'already-resolved',replayed:true};
  }
  const base={eventId:event.eventId,sourceUid:event.sourceUid,controllerTeam:event.controllerTeam,turn:event.turn,receiptId};
  if(event.turn!==session.duel.core.turn||session.duel.core.turnEnding!==true||session.duel.core.phase!=='main'){
   return {...base,applied:false,reason:'not-end-phase',previousAtk:event.currentAtk,nextAtk:event.currentAtk,replayed:false};
  }
  if(session.duel.core.current!==event.controllerTeam){
   return {...base,applied:false,reason:'not-active-team',previousAtk:event.currentAtk,nextAtk:event.currentAtk,replayed:false};
  }
  const found=findMonster(session.duel,event.sourceUid);
  if(!found||found.team!==event.controllerTeam||lookup(found.monster.id)?.effect!=='berserk-dragon'){
   return {...base,applied:false,reason:'source-not-on-field',previousAtk:event.currentAtk,nextAtk:event.currentAtk,replayed:false};
  }
  if(!found.monster.faceUp){
   return {...base,applied:false,reason:'source-not-face-up',previousAtk:event.currentAtk,nextAtk:event.currentAtk,replayed:false};
  }
  if(event.effectNegated===true){
   const result:BerserkEndPhaseResult={...base,applied:false,reason:'effect-negated',previousAtk:event.currentAtk,nextAtk:event.currentAtk,replayed:false};
   session.endPhaseReceipts[receiptId]={event:{...event},result};
   return result;
  }
  const nextAtk=Math.max(0,event.currentAtk-500);
  const result:BerserkEndPhaseResult={...base,applied:true,reason:'atk-reduced',previousAtk:event.currentAtk,nextAtk,replayed:false};
  session.endPhaseReceipts[receiptId]={event:{...event},result};
  return result;
 }
 return {createSession,syncDuel,recordHighLevelSend,activateADeal,resolveADeal,assertCanNormalSummon,assertCanSpecialSummon,consumeSummonPermit,declareAttack,resolveEndPhaseAtkLoss};
}
