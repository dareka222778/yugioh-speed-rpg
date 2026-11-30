import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {getDuelCard} from './effectRegistry';
import {bindTarget,type TargetBinding} from './cardLifetime';
import {monsterEffectsNegated} from './continuousEffects';
import {RULES_PROFILE,rulesFor} from './rulesProfile';
import type {DuelState,Monster} from './duelEngine';

export const STEALTH_BIRD_ID='03510565';
export const STEALTH_BIRD_KONAMI_CID=5882;
export const STEALTH_BIRD_BASE_ATK=700;
export const STEALTH_BIRD_BASE_DEF=1700;
export const STEALTH_BIRD_FLIP_DAMAGE=1000;
export type StealthBirdTeam=0|1;
export type StealthBirdSeat=0|1|2|3;
export type StealthBirdLookup=(id:string)=>'stealth-bird'|undefined;
export type StealthBirdNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type StealthBirdUsage=Readonly<Record<string,number>>;

export type StealthBirdSetResult=Readonly<{
 status:'applied'|'negated'|'not-applicable'|'already-used';
 sourceUid:string;
 controllerTeam:StealthBirdTeam|null;
 activeSeat:StealthBirdSeat|null;
 turn:number;
 action?:Readonly<{faceUp:false;position:'def'}>;
 usageKey?:string;
 nextUsage:StealthBirdUsage;
 sourceBinding?:TargetBinding;
 fingerprint:string;
}>;

export type StealthBirdFlipEvent=Readonly<{
 kind:string;
 sourceUid:string;
 turn:number;
 wasFaceDown:boolean;
 faceUp:boolean;
 position:string;
}>;

export type StealthBirdFlipTrigger=Readonly<{
 status:'captured'|'negated'|'not-applicable';
 sourceUid:string;
 controllerTeam:StealthBirdTeam|null;
 activeSeat:StealthBirdSeat|null;
 turn:number;
 damage:number;
 sourceBinding?:TargetBinding;
 fingerprint:string;
}>;

export type StealthBirdResolution=Readonly<{
 status:'resolved'|'negated'|'not-applicable';
 sourceUid:string;
 controllerTeam:StealthBirdTeam|null;
 opponentTeam:StealthBirdTeam|null;
 turn:number;
 damage:number;
 sourceBinding?:TargetBinding;
 fingerprint:string;
}>;

export type StealthBirdAdapterOptions=Readonly<{
 lookup?:StealthBirdLookup;
 isNegated?:StealthBirdNegationCheck;
}>;

export type StealthBirdResolveOptions=Readonly<{
 activationNegated?:boolean;
 effectNegated?:boolean;
}>;

type Team=StealthBirdTeam;
type Seat=StealthBirdSeat;
type LocatedMonster={team:Team;monster:Monster};

function assertText(value:unknown,label:string):asserts value is string{
 if(typeof value!=='string'||!value.trim()||value.length>128||!/^[a-zA-Z0-9:_-]+$/.test(value)||
  ['__proto__','constructor','prototype'].includes(value)){
  throw new Error(label+' inválido.');
 }
}
function isSeat(value:unknown):value is Seat{
 return Number.isInteger(value)&&Number(value)>=0&&Number(value)<=3;
}
function isTeam(value:unknown):value is Team{
 return value===0||value===1;
}
function physicalSeat(uid:string):Seat|null{
 const match=/^m([0-3]):/.exec(uid);
 return match?Number(match[1]) as Seat:null;
}
function defaultLookup(id:string):'stealth-bird'|undefined{
 return id===STEALTH_BIRD_ID?'stealth-bird':undefined;
}
function locate(duel:TagDuel,uid:string):LocatedMonster|undefined{
 let found:LocatedMonster|undefined;
 for(const team of [0,1] as const){
  const monster=duel.core.players[team].monsters.find(item=>item.uid===uid);
  if(monster){
   if(found)throw new Error('UID duplicado entre as equipes.');
   found={team,monster};
  }
 }
 return found;
}
function activeSeatFor(duel:TagDuel,team:Team):Seat{
 const activeSeat=duel.active[team];
 if(!isSeat(activeSeat)||activeSeat%2!==team||
  duel.core.teamRotation?.active[team]!==activeSeat){
  throw new Error('Assento físico ativo do controlador inválido.');
 }
 return activeSeat;
}
function assertRules(duel:TagDuel):void{
 if(!duel||duel.mode!=='tag-classic'||!duel.core?.teamRotation){
  throw new Error('Stealth Bird exige TagDuel clássico 2v2.');
 }
 assertTagDuel(duel);
 if(duel.core.players.length!==2||duel.members.length!==4||duel.active.length!==2||
  duel.core.teamRotation.cursor!==duel.cursor||
  duel.core.teamRotation.active[0]!==duel.active[0]||
  duel.core.teamRotation.active[1]!==duel.active[1]){
  throw new Error('Rotação física 2v2 inconsistente.');
 }
 const rules=rulesFor(duel.core);
 if(rules.id!==RULES_PROFILE.id||rules.mainDeckMin!==20||rules.mainDeckMax!==30||
  rules.handLimit!==6||rules.handCheck!=='end'||rules.monsterZones!==3||
  rules.spellTrapZones!==3||rules.extraDeckMax!==5){
  throw new Error('Regras incompatíveis: Deck 20–30, mão 6 na End Phase, zonas 3+3 e Extra 5.');
 }
 const extraUids=new Set<string>(),main=[0,0,0,0],extra=[0,0,0,0];
 for(const player of duel.core.players){
  if(player.monsters.length>rules.monsterZones)throw new Error('Mais de três Monster Zones compartilhadas.');
  if(player.backrow.length>rules.spellTrapZones)throw new Error('Mais de três Spell/Trap Zones compartilhadas.');
  for(const card of player.extra??[])extraUids.add(card.uid);
 }
 for(const held of Object.values(duel.reserves))for(const card of held.extra??[])extraUids.add(card.uid);
 for(const card of tagInventory(duel).filter(item=>item.entityKind!=='token')){
  const owner=physicalSeat(card.uid);
  if(owner===null||!duel.members[owner]||duel.members[owner].team!==owner%2){
   throw new Error('Proprietário físico não verificável: '+card.uid);
  }
  const metadata=getDuelCard(card.id);
  if(!metadata)throw new Error('Carta física fora do catálogo habilitado: '+card.id);
  if(extraUids.has(card.uid)||metadata.fusion)extra[owner]++;
  else main[owner]++;
 }
 for(let seat=0;seat<4;seat++){
  if(main[seat]<rules.mainDeckMin||main[seat]>rules.mainDeckMax){
   throw new Error('Deck Principal físico fora de 20–30 no assento '+seat+'.');
  }
  if(extra[seat]>rules.extraDeckMax){
   throw new Error('Deck Adicional físico excedeu cinco no assento '+seat+'.');
  }
 }
 // Field Zone is independent of the three Spell/Trap Zones.
 // The hand limit is checked only in the End Phase, never during this adapter.
}
function assertUsage(value:unknown):StealthBirdUsage{
 if(!value||typeof value!=='object'||Array.isArray(value)){
  throw new Error('Registro de uso do Stealth Bird inválido.');
 }
 const prototype=Object.getPrototypeOf(value);
 if(prototype!==Object.prototype&&prototype!==null){
  throw new Error('Protótipo do registro de uso inválido.');
 }
 for(const [key,turn] of Object.entries(value as Record<string,unknown>)){
  if(!key||key.length>256||!Number.isSafeInteger(turn)||Number(turn)<0){
   throw new Error('Entrada do registro de uso inválida.');
  }
 }
 return value as StealthBirdUsage;
}
function usageKey(binding:TargetBinding):string{
 return binding.uid+'@'+binding.epoch+':set-down';
}
function fingerprint(value:unknown):string{
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function setResult(status:StealthBirdSetResult['status'],sourceUid:string,turn:number,
 usage:StealthBirdUsage,extra:Partial<StealthBirdSetResult>={}):StealthBirdSetResult{
 return {
  status,sourceUid,controllerTeam:null,activeSeat:null,turn, nextUsage:{...usage},
  fingerprint:fingerprint([status,sourceUid,turn,usage,extra]),
  ...extra
 };
}
function triggerResult(status:StealthBirdFlipTrigger['status'],sourceUid:string,turn:number,
 extra:Partial<StealthBirdFlipTrigger>={}):StealthBirdFlipTrigger{
 return {
  status,sourceUid,controllerTeam:null,activeSeat:null,turn,damage:0,
  fingerprint:fingerprint([status,sourceUid,turn,extra]),...extra
 };
}

/**
 * Plans the once-per-turn Ignition Effect. The caller must commit nextUsage only
 * when the activation is accepted, then apply action to the same UID/epoch.
 * A new zone epoch permits the physical card to use the soft once-per-turn text
 * again after leaving and returning; JSON serialization preserves the ledger.
 */
export function planStealthBirdSetDown(
 duel:TagDuel,sourceUid:string,phase:string,usage:StealthBirdUsage={},
 options:StealthBirdAdapterOptions={}
):StealthBirdSetResult{
 assertText(sourceUid,'UID do Stealth Bird');
 if(!options||options.lookup!==undefined&&typeof options.lookup!=='function'||
  options.isNegated!==undefined&&typeof options.isNegated!=='function'){
  throw new Error('Opções Stealth Bird inválidas.');
 }
 const ledger=assertUsage(usage);
 assertRules(duel);
 const turn=duel.core.turn;
 if(!Number.isSafeInteger(turn)||turn<0)throw new Error('Turno inválido.');
 if(phase!=='main1'&&phase!=='main2'){
  return setResult('not-applicable',sourceUid,turn,ledger);
 }
 const source=locate(duel,sourceUid);
 if(!source||!source.monster.faceUp||
  (options.lookup??defaultLookup)(source.monster.id)!=='stealth-bird'){
  return setResult('not-applicable',sourceUid,turn,ledger);
 }
 const activeSeat=activeSeatFor(duel,source.team);
 if(duel.core.current!==source.team){
  return setResult('not-applicable',sourceUid,turn,ledger);
 }
 const binding=bindTarget(structuredClone(duel.core),sourceUid);
 if(!binding||binding.zone!=='monsters'){
  throw new Error('Binding físico do Stealth Bird ausente.');
 }
 const key=usageKey(binding);
 const isNegated=options.isNegated??monsterEffectsNegated;
 if(isNegated(duel.core,sourceUid)){
  return setResult('negated',sourceUid,turn,ledger,{
   controllerTeam:source.team,activeSeat,usageKey:key,sourceBinding:binding
  });
 }
 const previous=ledger[key];
 if(previous!==undefined&&previous>turn){
  throw new Error('Registro de uso aponta para um turno futuro.');
 }
 if(previous===turn){
  return setResult('already-used',sourceUid,turn,ledger,{
   controllerTeam:source.team,activeSeat,usageKey:key,sourceBinding:binding
  });
 }
 return setResult('applied',sourceUid,turn,ledger,{
  controllerTeam:source.team,activeSeat,usageKey:key,
  action:{faceUp:false,position:'def'},nextUsage:{...ledger,[key]:turn},
  sourceBinding:binding
 });
}

/**
 * Captures the mandatory Trigger Effect only from a successful Flip Summon.
 * The event must report a face-down -> face-up Attack Position transition.
 * It does not select a target: the opponent is the opposing shared LP team.
 */
export function captureStealthBirdFlipSummon(
 duel:TagDuel,event:StealthBirdFlipEvent,options:StealthBirdAdapterOptions={}
):StealthBirdFlipTrigger{
 if(!event||typeof event!=='object')throw new Error('Evento Flip Summon inválido.');
 assertText(event.sourceUid,'UID do evento Stealth Bird');
 if(!options||options.lookup!==undefined&&typeof options.lookup!=='function'||
  options.isNegated!==undefined&&typeof options.isNegated!=='function'){
  throw new Error('Opções Stealth Bird inválidas.');
 }
 assertRules(duel);
 const turn=duel.core.turn;
 if(!Number.isSafeInteger(turn)||turn<0)throw new Error('Turno inválido.');
 if(event.kind!=='flip-summon'||event.wasFaceDown!==true||event.faceUp!==true||
  event.position!=='atk'||event.turn!==turn){
  return triggerResult('not-applicable',event.sourceUid,turn);
 }
 const source=locate(duel,event.sourceUid);
 if(!source||!source.monster.faceUp||source.monster.position!=='atk'||
  (options.lookup??defaultLookup)(source.monster.id)!=='stealth-bird'||
  duel.core.current!==source.team){
  return triggerResult('not-applicable',event.sourceUid,turn);
 }
 const activeSeat=activeSeatFor(duel,source.team);
 const binding=bindTarget(structuredClone(duel.core),event.sourceUid);
 if(!binding||binding.zone!=='monsters'){
  return triggerResult('not-applicable',event.sourceUid,turn);
 }
 const isNegated=options.isNegated??monsterEffectsNegated;
 if(isNegated(duel.core,event.sourceUid)){
  return triggerResult('negated',event.sourceUid,turn,{
   controllerTeam:source.team,activeSeat,sourceBinding:binding
  });
 }
 return triggerResult('captured',event.sourceUid,turn,{
  controllerTeam:source.team,activeSeat,damage:STEALTH_BIRD_FLIP_DAMAGE,
  sourceBinding:binding
 });
}

/**
 * Resolves the captured non-targeting burn. It intentionally does not require
 * the source to remain on the field or retain control after its Trigger Effect
 * was activated. The captured controller team determines the opposing LP team.
 */
export function resolveStealthBirdFlipSummon(
 duel:TagDuel,trigger:StealthBirdFlipTrigger,options:StealthBirdResolveOptions={}
):StealthBirdResolution{
 if(!trigger||typeof trigger!=='object')throw new Error('Trigger Stealth Bird inválido.');
 assertText(trigger.sourceUid,'UID do Trigger Stealth Bird');
 if(!options||options.activationNegated!==undefined&&typeof options.activationNegated!=='boolean'||
  options.effectNegated!==undefined&&typeof options.effectNegated!=='boolean'){
  throw new Error('Opções de resolução Stealth Bird inválidas.');
 }
 assertRules(duel);
 const turn=duel.core.turn;
 if(!Number.isSafeInteger(turn)||turn<0)throw new Error('Turno inválido.');
 if(!Number.isSafeInteger(trigger.turn)||trigger.turn<0){
  throw new Error('Snapshot de Trigger Stealth Bird inválido.');
 }
 if(trigger.turn!==turn)throw new Error('Trigger Stealth Bird expirado antes da resolução.');
 if(trigger.status==='not-applicable'){
  return {status:'not-applicable',sourceUid:trigger.sourceUid,controllerTeam:null,
   opponentTeam:null,turn,damage:0,
   fingerprint:fingerprint(['not-applicable',trigger.fingerprint,turn])};
 }
 if(trigger.status!=='captured'&&trigger.status!=='negated'){
  throw new Error('Status de Trigger Stealth Bird desconhecido.');
 }
 if(!isTeam(trigger.controllerTeam)||!isSeat(trigger.activeSeat)||
  trigger.activeSeat%2!==trigger.controllerTeam||
  !trigger.sourceBinding||trigger.sourceBinding.uid!==trigger.sourceUid||
  trigger.sourceBinding.zone!=='monsters'||!Number.isSafeInteger(trigger.sourceBinding.epoch)||
  trigger.sourceBinding.epoch<0||
  trigger.status==='captured'&&trigger.damage!==STEALTH_BIRD_FLIP_DAMAGE||
  trigger.status==='negated'&&trigger.damage!==0){
  throw new Error('Snapshot de Trigger Stealth Bird inválido.');
 }
 if(trigger.status==='negated'||options.activationNegated===true||options.effectNegated===true){
  return {status:'negated',sourceUid:trigger.sourceUid,controllerTeam:trigger.controllerTeam,
   opponentTeam:(1-trigger.controllerTeam) as Team,turn,damage:0,sourceBinding:trigger.sourceBinding,
   fingerprint:fingerprint(['negated',trigger.fingerprint,turn,options])};
 }
 return {status:'resolved',sourceUid:trigger.sourceUid,controllerTeam:trigger.controllerTeam,
  opponentTeam:(1-trigger.controllerTeam) as Team,turn,damage:STEALTH_BIRD_FLIP_DAMAGE,
  sourceBinding:trigger.sourceBinding,
  fingerprint:fingerprint(['resolved',trigger.fingerprint,trigger.controllerTeam,(1-trigger.controllerTeam) as Team,turn,STEALTH_BIRD_FLIP_DAMAGE])};
}

export function createExactStealthBirdLookup():StealthBirdLookup{
 return id=>defaultLookup(id);
}
