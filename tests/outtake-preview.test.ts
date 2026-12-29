import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {createAction,ticksFor,type RobotDocument} from '../contracts/model';
import {ensureField} from '../contracts/field-validation';
import {INCH} from '../contracts/inch-grid';
import {previewDocument} from '../contracts/states';
import {createSeasonRobot} from '../seasons/registry';
import {OuttakePreview,PREVIEW_TICKS} from '../simulation/outtake-preview';
import {RAPIER,startPose} from '../simulation/runtime';
import {seasonFor} from '../seasons/registry';
import {guidesFor} from '../ui/guides';
import {outputTrajectories} from '../ui/trajectory';
before(()=>RAPIER.init());
const robot=(season='reefscape-2025')=>{const d=previewDocument(ensureField(createSeasonRobot(season)),{});return {d,out:d.surfaces.find(s=>s.type==='outtake')!};};
const start=(d:RobotDocument)=>new OuttakePreview(d,startPose(seasonFor(d.seasonId)));
const run=(p:OuttakePreview,id:string,ticks:number)=>{const seen=new Map<string,number>(),gone=new Map<string,number>();for(let t=1;t<=ticks;t++){p.step(id);const now=new Set(p.pieces.map(x=>x.id));for(const x of now)if(!seen.has(x))seen.set(x,t);for(const x of seen.keys())if(!now.has(x)&&!gone.has(x))gone.set(x,t);}return {seen,gone};};

test('a new outtake points level',()=>{const {d}=robot();assert.equal(createAction(d.subsystems[0],'outtake','+X').pitch,0);});
test('Simulate releases at the action rate and each piece lasts 2 seconds',()=>{
    const {d,out}=robot();Object.assign(out,{interval:.5,speed:4,pitch:.6,accepts:['coral']});
    const saved=structuredClone(d),p=start(d),{seen,gone}=run(p,out.id,500),times=[...seen.values()];
    assert.ok(times.length>=8,'kept firing: '+times.length);
    for(let i=1;i<times.length;i++)assert.equal(times[i]-times[i-1],ticksFor(.5));
    for(const [id,at] of gone)assert.equal(at-seen.get(id)!,PREVIEW_TICKS);
    assert.equal(PREVIEW_TICKS,240);assert.deepEqual(d,saved);assert.equal(p.stuck,false);p.dispose();
});
test('Simulate follows the dotted line, the grid, accepted types and live edits',()=>{
    const {d,out}=robot();Object.assign(out,{interval:10,speed:5,pitch:.9,yaw:.2,unitsX:2,unitsY:2,accepts:['algae']});
    const p=start(d);run(p,out.id,2);assert.equal(p.pieces.length,4);assert.ok(p.pieces.every(x=>x.type==='algae'));
    const pose=startPose(seasonFor(d.seasonId)),owner=d.subsystems.find(s=>s.id===out.owner)!,arcs=outputTrajectories(owner,out,[seasonFor(d.seasonId).pieceTypes[1].radius]);
    for(let t=0;t<23;t++)p.step(out.id);
    for(const arc of arcs){const want=arc[5];assert.ok(p.pieces.some(x=>Math.hypot(x.position[0]-pose.x-want[0],x.position[1]-pose.y-want[1],x.position[2]-want[2])<.12),'on the line');}
    out.interval=.1;out.unitsX=out.unitsY=1;out.accepts=['coral','algae'];p.setRobot(d);
    const {seen}=run(p,out.id,60);assert.ok(seen.size>6,'the new rate applies at once');
    assert.deepEqual(new Set(p.pieces.map(x=>x.type)),new Set(['coral','algae']));p.dispose();
});
test('Simulate stays bounded, and reports an outtake that cannot release',()=>{
    const {d,out}=robot();Object.assign(out,{interval:1/120,speed:12,pitch:1,unitsX:10,unitsY:10});
    const p=start(d);run(p,out.id,150);assert.ok(p.pieces.length<=120);p.dispose();
    const blocked=robot(),wall=start(blocked.d),owner=blocked.d.subsystems.find(s=>s.id===blocked.out.owner)!;
    blocked.d.subsystems.push({...structuredClone(owner),id:'wall',size:[3,3,3],solid:true});wall.setRobot(blocked.d);
    const {seen}=run(wall,blocked.out.id,300);assert.equal(seen.size,0);assert.ok(wall.stuck);wall.dispose();
});
test('half-finished values pause Simulate instead of breaking it',()=>{
    const {d,out}=robot(),p=start(d);Object.assign(out,{interval:.1,speed:4,accepts:['coral']});
    const sub=d.subsystems[0],size=[...sub.size] as typeof sub.size;
    for(const [bad,good] of [[()=>{sub.size=[0,1,1];},()=>{sub.size=size;}],[()=>{sub.size=[NaN,1,1];},()=>{sub.size=size;}],[()=>{out.speed=NaN;},()=>{out.speed=4;}],[()=>{out.interval=0;},()=>{out.interval=.1;}],[()=>{out.unitsX=0;},()=>{out.unitsX=1;}]]) {
        bad();p.setRobot(d);run(p,out.id,PREVIEW_TICKS+1);assert.equal(p.pieces.length,0);
        good();p.setRobot(d);{const n=run(p,out.id,60).seen.size;assert.ok(n>=4,n+' after '+bad);};
    }
    p.dispose();
});
test('guides show each scoring height once and the season’s limits around the frame',()=>{
    const {d}=robot(),guides=guidesFor(d),labels=guides.map(g=>g.label ?? '').join('|');
    const near=(a:number,b:number)=>Math.abs(a-b)<1e-6;
    for(const text of ['Reef L1 · 16.5 in','Processor · 17 in','Reef L2 · 31.9 in','Reef L3 · 47.6 in','Reef L4 · 72 in','Net · 76 in'])assert.equal(labels.split(text).length,2,text+' in '+labels);
    const reach=guides.find(g=>g.kind==='reach')!,tall=guides.find(g=>g.kind==='start')!;
    assert.ok(near(reach.halfLength,d.basics.length/2+18*INCH)&&near(reach.halfWidth,d.basics.width/2+18*INCH));
    assert.ok(near(tall.z,42*INCH)&&near(tall.halfLength,d.basics.length/2));
    d.basics.length+=.1;assert.ok(near(guidesFor(d).find(g=>g.kind==='reach')!.halfLength,reach.halfLength+.05));
    d.field!.scoringElements[0].position[2]=1;d.field!.scoringElements[0].name='Blue tower';assert.ok(guidesFor(d).some(g=>g.label==='Tower · 39.4 in'));
    const practice=guidesFor(robot('practice-balls').d);assert.deepEqual(practice.map(g=>g.kind),['score'],'no invented limits');
});
