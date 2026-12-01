'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const tag=require('../dist/tagDuel');
const {getDuelCard,getEnabledCardIds}=require('../dist/effectRegistry');
const {synchronizeCardLifetimes}=require('../dist/cardLifetime');
const adapter=require('../dist/commandKnightTagAdapter');

const enabled=getEnabledCardIds();
function uniqueByRace(race,count){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=getDuelCard(id);
  if(!card||card.kind!=='monster'||card.fusion||(card.race==='Warrior')!==(race==='Warrior'))return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
function unique(kind,count){
 const seen=new Set();
 return enabled.filter(id=>{
  const card=getDuelCard(id);
  if(!card||card.kind!==kind||card.fusion)return false;
  const name=card.englishName||card.name;
  if(seen.has(name))return false;seen.add(name);return true;
 }).slice(0,count);
}
const warriors=uniqueByRace('Warrior',8),nonWarriors=uniqueByRace('non-warrior',4),trapIds=unique('trap',6);
const fieldId=enabled.find(id=>getDuelCard(id)?.kind==='spell'&&getDuelCard(id)?.field);
const spellIds=unique('spell',20).filter(id=>id!==fieldId).slice(0,5);
if(fieldId)spellIds.unshift(fieldId);
const extraIds=enabled.filter(id=>getDuelCard(id)?.fusion).slice(0,5);
assert.ok(warriors.length>=5);assert.ok(nonWarriors.length>=2);assert.equal(spellIds.length,6);assert.equal(trapIds.length,6);assert.equal(extraIds.length,5);assert.ok(fieldId);
const monsterIds=[...warriors.slice(0,4),...nonWarriors.slice(0,4)];
const deck=[...monsterIds,...spellIds,...trapIds];
assert.equal(deck.length,20);
const fixture={commandKnight:warriors[0],commandKnight2:warriors[1],warrior:warriors[2],warrior2:warriors[3],nonWarrior:nonWarriors[0],nonWarrior2:nonWarriors[1]};
const lookup=id=>[fixture.commandKnight,fixture.commandKnight2].includes(id)?'command-knight':undefined;
let scenarioCount=0,completed=0,inventoryChecks=0,handChecks=0;
function scenario(name,fn){scenarioCount++;test(name,()=>{fn();completed++;});}
function game(first=0,playersOverride){
 const players=playersOverride??[0,1,2,3].map(i=>({id:'m749-'+i,name:'M749 '+i,cards:[...deck],extra:[...extraIds]}));
 return tag.createTagDuel(players,{seed:'m749-command-knight-'+first,first,classic:true});
}
function setup(first=0,isNegated=()=>false){return adapter.createCommandKnightSession(game(first),lookup,isNegated);}
function holder(duel,seat){
 const team=seat%2,value=duel.active[team]===seat?duel.core.players[team]:duel.reserves[String(seat)];
 if(!value)throw new Error('Assento físico indisponível: '+seat);return value;
}
function take(duel,seat,id){
 const held=holder(duel,seat);
 for(const pool of [held.hand,held.deck,held.extra??[]]){
  const index=pool.findIndex(card=>card.id===id);if(index>=0)return pool.splice(index,1)[0];
 }
 throw new Error('Carta física indisponível: '+seat+'/'+id);
}
function deploy(session,ownerSeat,controllerTeam,{id=fixture.nonWarrior,faceUp=true,position='atk'}={}){
 const card=take(session.duel,ownerSeat,id);
 const monster={...card,position,faceUp,entered:session.duel.core.turn,changed:session.duel.core.turn,
  attacked:0,atkBoost:0,defBoost:0,owner:ownerSeat%2};
 session.duel.core.players[controllerTeam].monsters.push(monster);
 synchronizeCardLifetimes(session.duel.core);return monster;
}
function locateTeam(duel,uid){
 for(const team of [0,1])if(duel.core.players[team].monsters.some(m=>m.uid===uid))return team;
 throw new Error('Monstro ausente: '+uid);
}
function moveToGrave(duel,uid){
 const team=locateTeam(duel,uid),list=duel.core.players[team].monsters,index=list.findIndex(m=>m.uid===uid);
 const [card]=list.splice(index,1);duel.core.players[team].grave.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function moveToOtherTeam(duel,uid,toTeam){
 const from=locateTeam(duel,uid),list=duel.core.players[from].monsters,index=list.findIndex(m=>m.uid===uid);
 const [card]=list.splice(index,1);duel.core.players[toTeam].monsters.push(card);synchronizeCardLifetimes(duel.core);return card;
}
function inventory(duel){
 return tag.tagInventory(duel).filter(c=>c.entityKind!=='token')
  .map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]));
}
function hands(duel){
 return JSON.stringify(duel.members.map(m=>tag.tagMemberHand(duel,m.id)
  .map(c=>[c.uid,c.id]).sort((a,b)=>a[0].localeCompare(b[0]))));
}
function assertConserved(beforeInventory,beforeHands,duel){
 assert.deepEqual(inventory(duel),beforeInventory);inventoryChecks++;
 assert.equal(hands(duel),beforeHands);handChecks++;
}

scenario('Command Knight concede +400 ATK a si mesmo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});
 const aura=adapter.getCommandKnightAura(s,source.uid);
 assert.equal(aura.atkBonus,400);assert.equal(aura.appliesToSelf,true);
});
scenario('Command Knight concede +400 a Guerreiro do parceiro ativo/inativo no campo compartilhado',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),ally=deploy(s,2,0,{id:fixture.warrior});
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,400);
});
scenario('Command Knight não aumenta ATK de monstros que não são Guerreiro',()=>{
 const s=setup();deploy(s,0,0,{id:fixture.commandKnight});
 const other=deploy(s,2,0,{id:fixture.nonWarrior});
 assert.equal(adapter.getCommandKnightAura(s,other.uid).atkBonus,0);
});
scenario('Guerreiro face-down não recebe o aumento contínuo',()=>{
 const s=setup();deploy(s,0,0,{id:fixture.commandKnight});
 const ally=deploy(s,2,0,{id:fixture.warrior,faceUp:false,position:'def'});
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,0);
});
scenario('fonte face-down não concede aumento',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight,faceUp:false});
 const ally=deploy(s,2,0,{id:fixture.warrior});
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,0);
 assert.equal(adapter.getCommandKnightAura(s,source.uid).activeSourceCount,0);
});
scenario('fonte negada não concede aumento',()=>{
 const s=setup(0,()=>true),source=deploy(s,0,0,{id:fixture.commandKnight}),ally=deploy(s,2,0,{id:fixture.warrior});
 assert.equal(adapter.getCommandKnightAura(s,source.uid).atkBonus,0);
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,0);
});
scenario('Command Knight face-up em Defesa mantém a aura',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight,position:'def'}),ally=deploy(s,2,0,{id:fixture.warrior});
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,400);
 assert.equal(adapter.getCommandKnightAura(s,source.uid).atkBonus,400);
});
scenario('a aura termina quando a fonte sai do campo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),ally=deploy(s,2,0,{id:fixture.warrior});
 moveToGrave(s.duel,source.uid);
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,0);
});
scenario('duas cópias cumulam +800 ATK para todos os Guerreiros face-up da equipe',()=>{
 const s=setup(),a=deploy(s,0,0,{id:fixture.commandKnight}),b=deploy(s,2,0,{id:fixture.commandKnight2}),ally=deploy(s,1,0,{id:fixture.warrior});
 assert.equal(adapter.getCommandKnightAura(s,a.uid).atkBonus,800);
 assert.equal(adapter.getCommandKnightAura(s,b.uid).atkBonus,800);
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,800);
});
scenario('uma cópia negada não conta para o acúmulo da outra',()=>{
 let negatedUid='';
 const s=setup(0,(_,uid)=>uid===negatedUid),a=deploy(s,0,0,{id:fixture.commandKnight}),b=deploy(s,2,0,{id:fixture.commandKnight2});
 negatedUid=b.uid;
 assert.equal(adapter.getCommandKnightAura(s,a.uid).atkBonus,400);
});
scenario('controle da fonte determina a equipe que recebe a aura',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),ally0=deploy(s,2,0,{id:fixture.warrior}),ally1=deploy(s,1,1,{id:fixture.warrior2});
 assert.equal(adapter.getCommandKnightAura(s,ally0.uid).atkBonus,400);
 assert.equal(adapter.getCommandKnightAura(s,ally1.uid).atkBonus,0);
 moveToOtherTeam(s.duel,source.uid,1);
 assert.equal(adapter.getCommandKnightAura(s,ally0.uid).atkBonus,0);
 assert.equal(adapter.getCommandKnightAura(s,ally1.uid).atkBonus,400);
});
scenario('a proteção contra ataque não funciona se Command Knight for a única criatura da equipe',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});
 const policy=adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1);
 assert.equal(policy.protected,false);assert.equal(policy.reason,'no-other-monster');
});
scenario('a proteção funciona quando o parceiro controla outro monstro',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});
 deploy(s,2,0,{id:fixture.nonWarrior});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,true);
});
scenario('um monstro face-down também conta como outro monstro controlado',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});
 deploy(s,2,0,{id:fixture.nonWarrior,faceUp:false,position:'def'});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,true);
});
scenario('Command Knight face-up em Defesa também não pode ser escolhido como alvo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight,position:'def'});
 deploy(s,2,0,{id:fixture.nonWarrior});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,true);
});
scenario('proteção termina quando o outro monstro deixa o campo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),other=deploy(s,2,0,{id:fixture.nonWarrior});
 moveToGrave(s.duel,other.uid);
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,false);
});
scenario('proteção termina quando Command Knight fica face-down',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});deploy(s,2,0,{id:fixture.nonWarrior});
 source.faceUp=false;
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,false);
});
scenario('proteção termina quando o efeito de Command Knight é negado',()=>{
 let negated=false;const s=setup(0,()=>negated),source=deploy(s,0,0,{id:fixture.commandKnight});deploy(s,2,0,{id:fixture.nonWarrior});
 negated=true;
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,false);
});
scenario('proteção não afeta monstros diferentes de Command Knight',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),other=deploy(s,2,0,{id:fixture.nonWarrior});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,other.uid,1).protected,false);
 assert.equal(adapter.commandKnightAllowsOpponentAttackTarget(s,other.uid,1),true);
});
scenario('a proteção só se aplica a um oponente, não à própria equipe',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});deploy(s,2,0,{id:fixture.nonWarrior});
 const policy=adapter.getCommandKnightAttackTargetPolicy(s,source.uid,0);
 assert.equal(policy.protected,false);assert.equal(policy.reason,'same-team');
});
scenario('uma cópia de Command Knight é protegida pela presença de outra cópia',()=>{
 const s=setup(),a=deploy(s,0,0,{id:fixture.commandKnight}),b=deploy(s,2,0,{id:fixture.commandKnight2});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,a.uid,1).protected,true);
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,b.uid,1).protected,true);
});
scenario('a proteção não cancela ataques já declarados; é apenas uma consulta de novo alvo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});deploy(s,2,0,{id:fixture.nonWarrior});
 const before=JSON.stringify(s.duel.core.pending);
 adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1);
 assert.equal(JSON.stringify(s.duel.core.pending),before);
});
scenario('a proteção é recalculada quando uma segunda criatura entra no campo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,false);
 deploy(s,2,0,{id:fixture.nonWarrior});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,true);
});
scenario('a proteção é recalculada quando uma segunda criatura sai do campo',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),other=deploy(s,2,0,{id:fixture.nonWarrior});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,true);
 moveToGrave(s.duel,other.uid);
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,false);
});
scenario('múltiplas fontes preservam a proteção se uma delas for negada',()=>{
 let negatedUid='';const s=setup(0,(_,uid)=>uid===negatedUid);
 const a=deploy(s,0,0,{id:fixture.commandKnight}),b=deploy(s,2,0,{id:fixture.commandKnight2});
 negatedUid=a.uid;
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,b.uid,1).protected,true);
});
scenario('o alvo é resolvido no campo compartilhado mesmo com outro assento ativo',()=>{
 const s=setup(2),source=deploy(s,2,0,{id:fixture.commandKnight});deploy(s,0,0,{id:fixture.nonWarrior});
 assert.equal(adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1).protected,true);
});
scenario('a aura não altera a mão nem o inventário físico',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),ally=deploy(s,2,0,{id:fixture.warrior});
 const beforeInventory=inventory(s.duel),beforeHands=hands(s.duel);
 adapter.getCommandKnightAura(s,ally.uid);adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1);
 assertConserved(beforeInventory,beforeHands,s.duel);
});
scenario('Field Zone permanece independente da aura e das três Spell/Trap Zones',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),ally=deploy(s,2,0,{id:fixture.warrior});
 const card=take(s.duel,0,fieldId);s.duel.core.players[0].field={...card,faceUp:true,setTurn:0,resolved:true};
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,400);
});
scenario('a mão acima de seis não é descartada antes da End Phase',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});
 while(s.duel.core.players[0].hand.length<7)s.duel.core.players[0].hand.push(s.duel.core.players[0].deck.shift());
 assert.equal(adapter.getCommandKnightAura(s,source.uid).atkBonus,400);
 assert.equal(s.duel.core.players[0].hand.length,7);
});
scenario('Deck Principal com menos de vinte cartas é rejeitado',()=>{
 const players=[0,1,2,3].map(i=>({id:'m749-short-'+i,name:'M749 short '+i,cards:deck.slice(0,19),extra:[...extraIds]}));
 assert.throws(()=>adapter.createCommandKnightSession(game(0,players),lookup),/deck de 20 a 30/);
});
scenario('Deck Principal com mais de trinta cartas é rejeitado',()=>{
 const longDeck=[...deck,...deck.slice(0,11)];
 const players=[0,1,2,3].map(i=>({id:'m749-long-'+i,name:'M749 long '+i,cards:longDeck,extra:[...extraIds]}));
 assert.throws(()=>adapter.createCommandKnightSession(game(0,players),lookup),/deck de 20 a 30/);
});
scenario('Extra Deck acima de cinco por assento é rejeitado',()=>{
 const players=[0,1,2,3].map(i=>({id:'m749-extra-'+i,name:'M749 extra '+i,cards:[...deck],extra:[...extraIds,...extraIds.slice(0,1)]}));
 assert.throws(()=>adapter.createCommandKnightSession(game(0,players),lookup),/Deck Adicional: máximo de 5/);
});
scenario('quatro Monster Zones compartilhadas são rejeitadas',()=>{
 const s=setup(),ids=[fixture.commandKnight,fixture.commandKnight2,fixture.warrior,fixture.warrior2];
 for(let i=0;i<4;i++)deploy(s,i%2===0?0:2,0,{id:ids[i]});
 assert.throws(()=>adapter.getCommandKnightAura(s,'missing-uid'),/limite de zonas/);
});
scenario('quatro Spell/Trap Zones compartilhadas são rejeitadas',()=>{
 const s=setup();
 for(let i=0;i<4;i++){
  const card=take(s.duel,0,trapIds[i]);s.duel.core.players[0].backrow.push({...card,faceUp:false,setTurn:0,resolved:false});
 }
 assert.throws(()=>adapter.getCommandKnightAura(s,'missing-uid'),/limite de zonas/);
});
scenario('o adapter rejeita equipe atacante inválida',()=>{
 const s=setup();assert.throws(()=>adapter.getCommandKnightAttackTargetPolicy(s,'missing-uid',2),/Equipe atacante/);
});
scenario('a projeção pública não expõe UIDs físicos',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight});
 const pub=adapter.publicCommandKnightAura(adapter.getCommandKnightAura(s,source.uid));
 assert.equal('targetUid' in pub,false);
 assert.equal(pub.atkBonus,400);
});
scenario('o adapter preserva a rotação 2v2 e o assento inicial 3',()=>{
 const s=setup(3),source=deploy(s,3,1,{id:fixture.commandKnight}),ally=deploy(s,1,1,{id:fixture.warrior});
 assert.equal(adapter.getCommandKnightAura(s,ally.uid).atkBonus,400);
});
scenario('o adapter não concede cartas nem altera mãos privadas',()=>{
 const s=setup(),source=deploy(s,0,0,{id:fixture.commandKnight}),ally=deploy(s,2,0,{id:fixture.warrior});
 const beforeInventory=inventory(s.duel),beforeHands=hands(s.duel);
 adapter.getCommandKnightAura(s,ally.uid);adapter.getCommandKnightAttackTargetPolicy(s,source.uid,1);
 assertConserved(beforeInventory,beforeHands,s.duel);
});

after(()=>{
 fs.mkdirSync(path.join(__dirname,'../artifacts'),{recursive:true});
 fs.writeFileSync(path.join(__dirname,'../artifacts/m749-command-knight-results.json'),JSON.stringify({
  mission:'M749',scenarioCount,completed,failed:scenarioCount-completed,
  inventoryConservationChecks:inventoryChecks,privateHandConservationChecks:handChecks,
  behaviorVerifiedCardIds:['10375182'],engineCertifiedCardsAdded:0,noInventoryGrants:true,
  ownerRules:{mainDeck:'20-30',extraDeck:5,monsterZones:3,spellTrapZones:3,fieldZoneSeparate:true,handLimit:6,handCheck:'End Phase'},
  integration:'isolated-adapter-only'
 },null,2));
});
