import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Auth} from '../auth';
import {Matches} from '../matches';
import {boundary} from '../http';
import {config,fixture,request} from './support';
async function setup(settings=config) {
    const {store,login}=fixture(),clock={now:Date.now()},auth=new Auth(settings,store,{exchange:async()=>{throw Error();}});
    const matches=new Matches(settings,store,auth,()=>clock.now),host=await login('host-sub'),guest=await login('guest-sub');
    const call=async(user:Record<string,string>,path:string,body?:unknown)=>{const req=request('/api/matches'+path,body===undefined?'GET':'POST',body,user),r=await boundary(req,()=>matches.handle(req));return {status:r.statusCode,data:JSON.parse(r.body)};};
    return {store,clock,host,guest,call};
}
const lobby={players:1,phase:'lobby'};
test('a host is listed, exchanges one offer and answer with a guest, then closes',async()=>{
    const {host,guest,call}=await setup(),{data:{id}}=await call(host,'',{});
    assert.deepEqual((await call(guest,'')).data.items,[{id,name:'Member',players:1,phase:'lobby'}]);
    const peer=randomUUID();
    assert.equal((await call(guest,`/${id}/join`,{peer,offer:'offer-sdp'})).status,202);
    assert.deepEqual((await call(guest,`/${id}/join/${peer}`)).data,{});
    assert.deepEqual((await call(host,'/'+id,lobby)).data.joins,[{peer,name:'Member',offer:'offer-sdp'}]);
    assert.deepEqual((await call(host,'/'+id,{...lobby,players:2,answers:[{peer,answer:'answer-sdp'}]})).data.joins,[],'an answered offer is not handed out again');
    assert.deepEqual((await call(guest,`/${id}/join/${peer}`)).data,{answer:'answer-sdp'});
    assert.equal((await call(guest,'')).data.items[0].players,2);
    await call(host,'/'+id,{...lobby,closed:true});
    assert.deepEqual((await call(guest,'')).data.items,[]);
    assert.equal((await call(guest,`/${id}/join`,{peer:randomUUID(),offer:'x'})).status,404);
    assert.equal((await call(host,'/'+id,lobby)).status,404);
});
test('a host that goes quiet drops off the list, and checking in rarely writes',async()=>{
    const {store,clock,host,guest,call}=await setup(),{data:{id}}=await call(host,'',{});
    let writes=0;const put=store.put.bind(store);store.put=async(...args)=>{writes++;return put(...args);};
    for(let i=0;i<20;i++){clock.now+=2000;await call(host,'/'+id,lobby);}
    assert.ok(writes<=5,'writes '+writes);assert.equal((await call(guest,'')).data.items.length,1);
    clock.now+=30_000;assert.equal((await call(guest,'')).data.items.length,0);
});
test('matches need a signed-in team member, and only the host controls one',async()=>{
    const {host,guest,call}=await setup(),{data:{id}}=await call(host,'',{});
    assert.equal((await call({},'')).status,401);assert.equal((await call({cookie:host.cookie},'',{})).status,403);
    assert.equal((await call(guest,'/'+id,{...lobby,closed:true})).status,403);
    for(const body of [{...lobby,players:0},{...lobby,players:7},{...lobby,phase:'x'},{...lobby,answers:'x'}])assert.equal((await call(host,'/'+id,body)).status,400);
    assert.equal((await call(guest,`/${id}/join`,{peer:'nope',offer:'x'})).status,400);
    assert.equal((await call(guest,`/${id}/join`,{peer:randomUUID(),offer:'x'.repeat(40_000)})).status,413);
});
test('a configured relay is offered to players',async()=>{
    const {guest,call}=await setup({...config,relayUrl:'turn:10.0.0.5:3478'});
    assert.equal((await call(guest,'')).data.relay,'turn:10.0.0.5:3478');
    const plain=await setup();assert.equal('relay' in (await plain.call(plain.guest,'')).data,false);
});
