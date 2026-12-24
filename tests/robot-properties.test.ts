import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleRobot} from '../seasons/practice';
import {addState,ensureStates} from '../contracts/states';
import {createAction,parseDocument,syncSurfaceLinks,validate} from '../contracts/model';
import {drives,gears} from '../contracts/drivetrain';
import {snapDocumentInches} from '../contracts/inch-grid';
import {faceStyle} from '../ui/face-style';
import {documentInput} from '../service/documents';
import {Simulation,RAPIER} from '../simulation/runtime';

test('Kraken FOC gears apply the listed speeds, fixed wheels and torque scaling',()=>{
    const d=sampleRobot(), b=d.basics;
    assert.deepEqual([b.length,b.width,b.height],[.762,.762,.127]);
    let previous=Infinity;
    for(const gear of gears){
        b.reduction=drives[gear].reduction;b.wheelDiameter=.2;
        snapDocumentInches(d);
        assert.equal(b.wheelDiameter,.1016);
        assert.equal(b.motorRPM,5800);
        assert.equal(b.loadedSpeed,({R1:14.4,R2:16.8,R3:19.2})[gear]*.3048);
        assert.ok(b.acceleration<previous);
        previous=b.acceleration;
        assert.deepEqual(documentInput(d).document.basics,b);
    }
});

test('One intake and one outtake may share a face in the same state',()=>{
    const d=ensureStates(sampleRobot()),sub=d.subsystems[0],start=sub.states![0];
    const second=addState(d,sub,start);
    const outtake={...createAction(sub,'outtake','+X'),stateId:start.id};
    d.surfaces.push(outtake);
    syncSurfaceLinks(d);
    const saved=documentInput(d);
    assert.ok(saved.runnable);
    assert.equal(faceStyle(saved.document.surfaces,sub.id,'+X',start.id),'both');
    assert.equal(faceStyle(saved.document.surfaces,sub.id,'+X',second.id),'intake');
    d.surfaces.push({...outtake,id:'duplicate'});
    assert.ok(validate(d).some(i=>i.object==='duplicate'&&i.level==='error'));
});

test('State targeting round trips and switches from a limited turret to manual',async()=>{
    await RAPIER.init();
    const d=ensureStates(sampleRobot()),sub=d.subsystems[2],start=sub.states![0];
    assert.equal(start.name,'Starting State');
    start.yaw=Math.PI/2;
    start.targetingMode='turret';start.targetingFreedom=Math.PI/3;
    const next=addState(d,sub,start);
    next.targetingMode='manual';
    sub.stateTransitions!.push({id:'switch',source:start.id,target:next.id,duration:0,key:'u',trigger:'press'});
    const saved=documentInput(parseDocument(d)).document;
    const sim=new Simulation(saved);
    try {
        assert.ok(Math.abs(sim.snapshot().subsystems![2].yaw-Math.PI/3)<1e-5);
        sim.step({x:0,y:0,turn:0,held:['u']});
        assert.equal(sim.snapshot().subsystems![2].yaw,Math.PI/2);
    } finally {sim.free();}
});
