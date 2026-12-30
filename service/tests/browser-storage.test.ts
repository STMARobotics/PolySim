import test from 'node:test';
import assert from 'node:assert/strict';
import {scopeStorage,clearScopedStorage,saveDraft,readDraft,writeCloudRevision,readCloudRevisions,removeCloudRevision,saveRobot,readRobots,removeRobot,draftUnsaved,saveHighScore} from '../../ui/storage';
import {sampleRobot} from '../../seasons/practice';
import {highScoreOf} from '../../ui/high-scores';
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
test('a reload remembers unsaved changes, and local robots keep their best score through later saves',()=>{
    const data=new Map<string,string>();
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>data.get(k) ?? null,setItem:(k:string,v:string)=>data.set(k,v),removeItem:(k:string)=>data.delete(k)}});
    const doc=sampleRobot();scopeStorage('alice');
    saveDraft(doc,true);assert.equal(draftUnsaved(doc.id),true);assert.equal(draftUnsaved('another'),false);
    saveDraft(doc);assert.equal(draftUnsaved(doc.id),false);
    saveDraft(doc,true);scopeStorage('bob');assert.ok(!data.has('polysim.user.alice.unsaved.v2'));
    assert.equal(saveHighScore(doc.id,9,'R1'),false,'only saved robots can have one');
    saveRobot(doc);
    assert.deepEqual([0,9,9,4,12].map(score=>saveHighScore(doc.id,score,score===12?'R3':'R1')),[false,true,false,false,true]);
    saveRobot({...doc,name:'Renamed'});
    const [saved]=readRobots();assert.equal(saved.document.name,'Renamed');assert.equal(saved.highScore,12);assert.equal(saved.highScoreGear,'R3');
    assert.deepEqual(highScoreOf(doc.id),{highScore:12,highScoreBy:'You',highScoreGear:'R3'});
});
