import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {drives,gears,type Gear} from '../contracts/drivetrain';
import {snapDocumentInches} from '../contracts/inch-grid';
import {clone,id,parseDocument,type RobotDocument} from '../contracts/model';
import {createSeasonRobot} from '../seasons/registry';
import {RAPIER,Simulation} from '../simulation/runtime';
import {HostSession,type SessionHooks} from '../ui/match-session';
import {DriveGears} from '../ui/drive-gear';
import type {ToWorker} from '../simulation/protocol';
const robot=()=>snapDocumentInches(createSeasonRobot('reefscape-2025'));
before(()=>RAPIER.init());

test('a gear picked in Drive changes only the copy that drives',()=>{
    const picks=new DriveGears(),d=robot(),saved=clone(d);
    assert.equal(picks.for(d),'R1');assert.equal(picks.apply(d),d);
    picks.set(d,'R3');const driven=picks.apply(d);
    assert.equal(picks.for(d),'R3');assert.deepEqual(d,saved);
    assert.deepEqual({...driven,basics:saved.basics},saved,'nothing but the drivetrain differs');
    // The same numbers as a robot set to R3 in Edit.
    const edited=clone(d);edited.basics.reduction=drives.R3.reduction;assert.deepEqual(driven.basics,snapDocumentInches(edited).basics);
    assert.deepEqual(parseDocument(driven).basics,driven.basics);
    picks.set(d,'R1');assert.equal(picks.apply(d),d,'the robot’s own gear puts it back');
});
test('a pick belongs to one robot and ends when that robot’s own gear changes',()=>{
    const picks=new DriveGears(),d=robot(),other={...robot(),id:id()};
    picks.set(d,'R3');assert.equal(picks.for(other),'R1');
    d.name='Renamed';assert.equal(picks.for(d),'R3','other edits keep it');
    d.basics.reduction=drives.R2.reduction;snapDocumentInches(d);assert.equal(picks.for(d),'R2');assert.equal(picks.apply(d),d);
});
test('each gear ratio reaches its own top speed, and the lower ones pull away first',()=>{
    const run=(gear:Gear)=>{
        const picks=new DriveGears(),d=createSeasonRobot('practice-balls');picks.set(d,gear);
        // A clear straight down the middle of the Practice Lab.
        const sim=new Simulation(picks.apply(d));sim.robot.setTranslation({x:-6,y:0,z:sim.robot.translation().z},true);
        let top=0,last=-6,early=0;
        for(let i=0;i<330;i++){sim.step({x:1,y:0,turn:0,held:[]});const x=sim.robot.translation().x;if(i)top=Math.max(top,(x-last)*120/.3048);last=x;if(i===90)early=x;}
        return {top,early};
    };
    const runs=gears.map(run);
    gears.forEach((g,i)=>assert.ok(Math.abs(runs[i].top-drives[g].fps)<.2,`${g}: ${runs[i].top.toFixed(2)} ft/s`));
    assert.ok(runs[0].early>runs[1].early&&runs[1].early>runs[2].early,'R1 accelerates hardest');
});
test('Multiplayer drives with the picked gear too',()=>{
    const picks=new DriveGears(),d=robot(),sent:ToWorker[]=[],hooks:SessionHooks={changed(){},begin(){},view(){},count(){},ended(){}};
    const host=new HostSession('Host',picks.apply(d),hooks,m=>sent.push(m));
    picks.set(d,'R2');host.setRobot(picks.apply(d));host.start();
    const init=sent.find(m=>m.type==='init') as Extract<ToWorker,{type:'init'}>;host.stop();
    assert.equal(init.entrants![0].document.basics.reduction,drives.R2.reduction);assert.equal(d.basics.reduction,drives.R1.reduction);
});
