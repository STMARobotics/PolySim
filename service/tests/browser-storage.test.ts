import test from 'node:test';
import assert from 'node:assert/strict';
import {scopeStorage,clearScopedStorage,saveDraft,readDraft,writeCloudRevision,readCloudRevisions,removeCloudRevision,saveRobot,readRobots,removeRobot} from '../../ui/storage';
import {sampleRobot} from '../../seasons/practice';
test('recovery storage is scoped to the Google subject, cleared on account changes/logout, and leaves offline backups alone',()=>{
    const data=new Map<string,string>();
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>data.get(k) ?? null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)}});
    const doc=sampleRobot();data.set('polysim.draft.v2',JSON.stringify(doc));
    scopeStorage('alice');saveDraft(doc);writeCloudRevision(doc.id,3);assert.equal(readDraft()!.id,doc.id);assert.equal(readCloudRevisions()[doc.id],3);
    scopeStorage('bob');assert.equal(readDraft(),undefined);assert.deepEqual(readCloudRevisions(),{});assert.ok(!data.has('polysim.user.alice.draft.v2'));
    saveDraft(doc);clearScopedStorage();assert.equal(readDraft(),undefined);assert.equal(data.get('polysim.active-user'),undefined);assert.ok(data.has('polysim.draft.v2'));
});
test('blocked browser storage cannot prevent authenticated app initialization or logout cleanup',()=>{
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:()=>{throw Error('Blocked');},setItem:()=>{throw Error('Blocked');},removeItem:()=>{throw Error('Blocked');}}});
    assert.doesNotThrow(()=>scopeStorage('alice'));assert.equal(readDraft(),undefined);assert.deepEqual(readCloudRevisions(),{});assert.doesNotThrow(clearScopedStorage);
});
test('deleting a robot from this browser leaves the others and the open draft alone',()=>{
    const data=new Map<string,string>();
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>data.get(k) ?? null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)}});
    const a=sampleRobot(),b=sampleRobot();
    scopeStorage('alice');for(const d of [a,b]){saveRobot(d);writeCloudRevision(d.id,2);}saveDraft(a);
    removeRobot(a.id);removeCloudRevision(a.id);
    assert.deepEqual(readRobots().map(r=>r.document.id),[b.id]);assert.deepEqual(readCloudRevisions(),{[b.id]:2});assert.equal(readDraft()!.id,a.id);
});
