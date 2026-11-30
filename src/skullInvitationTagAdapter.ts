import {createHash} from 'node:crypto';
import {assertTagDuel,tagInventory,type TagDuel} from './tagDuel';
import {transitionEvents,type DuelTransitionEvent} from './duelTransitions';
import type {DuelState} from './duelEngine';

export const SKULL_INVITATION_ID='98139712';
export type SkullInvitationCardLookup=(id:string)=>{kind?:string;effect?:string}|undefined;
export type SkullInvitationNegationCheck=(duel:DuelState,uid:string)=>boolean;
export type SkullInvitationResult={
 eventId:string;sequence:number;sourceCount:number;movedCardCount:number;
 damageByTeam:[number,number];finished:boolean;replayed:boolean;
};
type Receipt={fingerprint:string;result:SkullInvitationResult};
export type SkullInvitationSession={
 duel:TagDuel;lookup:SkullInvitationCardLookup;isNegated:SkullInvitationNegationCheck;
 lastSequence:number;seen:Record<string,string>;receipts:Record<string,Receipt>;
};
export type SkullInvitationTransition={eventId:string;sequence:number;after:TagDuel};

const defaultLookup:SkullInvitationCardLookup=id=>id===SKULL_INVITATION_ID?{kind:'trap',effect:'skull-invitation'}:undefined;
const defaultNegation:SkullInvitationNegationCheck=()=>false;

function inventorySnapshot(duel:TagDuel):Map<string,string>{
 return new Map(tagInventory(duel).filter(card=>card.entityKind!=='token').map(card=>[card.uid,card.id]));
}
function privateSnapshot(duel:TagDuel):string[]{
 const out:string[]=[];
 for(const [team,player] of duel.core.players.entries())for(const zone of ['deck','hand','extra'] as const)
  for(const card of player[zone]??[])out.push(card.uid+'|'+card.id+'|'+zone+'|'+duel.active[team]);
 for(const [seat,held] of Object.entries(duel.reserves))for(const zone of ['deck','hand','extra'] as const)
  for(const card of held[zone]??[])out.push(card.uid+'|'+card.id+'|'+zone+'|'+seat);
 return out.sort();
}
function assertSameInventory(before:TagDuel,after:TagDuel){
 const a=inventorySnapshot(before),b=inventorySnapshot(after);
 if(a.size!==b.size||[...a].some(([uid,id])=>b.get(uid)!==id))throw new Error('Skull Invitation: identidade física do inventário foi alterada.');
}
function activeSources(duel:TagDuel,lookup:SkullInvitationCardLookup,isNegated:SkullInvitationNegationCheck){
 const sources:{team:0|1;uid:string}[]=[];
 for(const [team,player] of duel.core.players.entries())for(const card of player.backrow){
  const definition=lookup(card.id);
  if(card.faceUp&&card.resolved!==false&&definition?.kind==='trap'&&definition.effect==='skull-invitation'&&!isNegated(duel.core,card.uid))
   sources.push({team:team as 0|1,uid:card.uid});
 }
 return sources;
}
function physicalOwnerTeam(uid:string):0|1{
 const match=/^m([0-3]):/.exec(uid);
 if(!match)throw new Error('Skull Invitation: carta sem ownerSeat físico verificável.');
 return Number(match[1])%2 as 0|1;
}
function finishForLifePoints(state:DuelState):boolean{
 const defeated=state.players.map(player=>player.lp<=0);
 if(!defeated.some(Boolean))return false;
 state.phase='finished';
 state.winner=defeated[0]&&defeated[1]?null:state.players[defeated[0]?1:0].id;
 state.reason='pontos de vida';
 state.pending={kind:'none'};
 state.chain=[];
 delete state.choice;delete state.handFlow;delete state.turnEnding;delete state.damageStep;
 delete state.triggerBuild;delete state.chainRoot;delete state.afterMonsterEffect;
 delete state.graveTriggers;delete state.summonTriggers;delete state.battleFlip;
 delete state.effectFlips;delete state.afterEffectFlips;delete state.movementSelection;
 delete state.ritual;delete state.standby;
 state.log=[...state.log.slice(-11),'Duelo encerrado por dano de Skull Invitation.'];
 return true;
}
function assertSession(session:SkullInvitationSession){
 if(!session||typeof session!=='object'||typeof session.lookup!=='function'||typeof session.isNegated!=='function'||
  !Number.isSafeInteger(session.lastSequence)||session.lastSequence<0||!session.seen||!session.receipts)
  throw new Error('Sessão Skull Invitation inválida.');
 assertTagDuel(session.duel);
}
export function createSkullInvitationSession(input:TagDuel,lookup:SkullInvitationCardLookup=defaultLookup,
 isNegated:SkullInvitationNegationCheck=defaultNegation):SkullInvitationSession{
 if(typeof lookup!=='function'||typeof isNegated!=='function')throw new Error('Consulta Skull Invitation inválida.');
 assertTagDuel(input);
 const session:SkullInvitationSession={duel:structuredClone(input),lookup,isNegated,lastSequence:0,
  seen:Object.create(null),receipts:Object.create(null)};
 assertSession(session);return session;
}
/** Applies continuous damage after a completed engine transition without exposing private card identities. */
export function applySkullInvitationTransition(session:SkullInvitationSession,input:SkullInvitationTransition):SkullInvitationResult{
 assertSession(session);
 if(!input||typeof input.eventId!=='string'||!input.eventId.trim()||input.eventId.length>128||
  !Number.isSafeInteger(input.sequence)||input.sequence<1)throw new Error('Evento Skull Invitation inválido.');
 const fingerprint=createHash('sha256').update(JSON.stringify({eventId:input.eventId,sequence:input.sequence,after:input.after})).digest('hex');
 const prior=session.receipts[input.eventId];
 if(prior){
  if(prior.fingerprint!==fingerprint)throw new Error('ID de evento Skull Invitation reutilizado com payload diferente.');
  return {...structuredClone(prior.result),replayed:true};
 }
 if(input.sequence<=session.lastSequence)throw new Error('Sequência Skull Invitation fora de ordem.');
 assertTagDuel(input.after);
 if(input.after.mode!==session.duel.mode||input.after.members.map(p=>p.id).join('|')!==session.duel.members.map(p=>p.id).join('|')||
  input.after.core.catalogRevision!==session.duel.core.catalogRevision)throw new Error('Transição Skull Invitation pertence a outro duelo.');
 assertSameInventory(session.duel,input.after);
 const events=transitionEvents(session.duel.core,input.after.core,true);
 const moved=events.filter((event):event is Extract<DuelTransitionEvent,{type:'cardMoved'}>=>
  event.type==='cardMoved'&&event.to==='grave'&&event.from!=='grave');
 for(const event of moved){
  const present=input.after.core.players.some(player=>player.grave.some(card=>card.uid===event.uid&&card.id===event.cardId));
  if(!present)throw new Error('Evento Skull Invitation não corresponde a uma carta no Cemitério.');
 }
 const sources=input.after.core.phase==='finished'?[]:activeSources(input.after,session.lookup,session.isNegated);
 const damageByTeam:[number,number]=[0,0];
 for(const event of moved)damageByTeam[physicalOwnerTeam(event.uid)]+=300*sources.length;
 const next=structuredClone(input.after);
 for(let team=0;team<2;team++)next.core.players[team].lp=Math.max(0,next.core.players[team].lp-damageByTeam[team]);
 const finished=finishForLifePoints(next.core);
 assertTagDuel(next);
 if(JSON.stringify(privateSnapshot(input.after))!==JSON.stringify(privateSnapshot(next)))throw new Error('Skull Invitation alterou mão/deck/Extra privado.');
 assertSameInventory(input.after,next);
 const result:SkullInvitationResult={eventId:input.eventId,sequence:input.sequence,sourceCount:sources.length,
  movedCardCount:moved.length,damageByTeam,finished,replayed:false};
 session.duel=next;session.lastSequence=input.sequence;session.seen[input.eventId]=fingerprint;
 session.receipts[input.eventId]={fingerprint,result:structuredClone(result)};
 assertSession(session);return structuredClone(result);
}
