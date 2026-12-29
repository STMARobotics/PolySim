import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {STATE_TRIGGER_OPTIONS,TRIGGER_OPTIONS,transitionInputLabel,triggerActive,type StateTrigger} from '../contracts/triggers';
import {sampleRobot,practice} from '../seasons/practice';
import {ensureStates,addState} from '../contracts/states';
import {parseDocument,validate} from '../contracts/model';
import {documentInput} from '../service/documents';
import {driveBindings,gamepadHeldBindings} from '../ui/drive-controls';
import {GraphEngine} from '../simulation/graph';
import {RAPIER,Simulation} from '../simulation/runtime';

before(async()=>{await RAPIER.init();});
const empty=new Set<string>(),input=(held:string[]=[])=>({x:0,y:0,turn:0,held});
const errors=(d:Parameters<typeof validate>[0])=>validate(d).filter(i=>i.level==='error');

test('Automatic is always active whatever its saved key or the input, and is offered for Travel Path only',()=>{
    for(const key of ['space','','not a key'])for(const held of [empty,new Set(['space'])])assert.equal(triggerActive('automatic',key,held,held),true);
    assert.deepEqual(TRIGGER_OPTIONS.map(([value])=>value),['hold','press','not-pressed','automatic']);
    assert.deepEqual(STATE_TRIGGER_OPTIONS.map(([value])=>value),['hold','press','not-pressed']);
    assert.equal(transitionInputLabel({trigger:'automatic',key:'j'}),'Automatic');
    assert.equal(transitionInputLabel({trigger:'hold',key:'j'}),'J');
});

test('Automatic transfers keep running without input and still respect timing and capacity',()=>{
    const d=sampleRobot();Object.assign(d.edges.find(e=>e.id==='store')!,{trigger:'automatic',duration:.025});
    d.subsystems.find(s=>s.id==='hopper')!.capacity=1;
    const graph=new GraphEngine(d);graph.capture('first','intake',0);
    for(let tick=1;tick<=3;tick++)graph.tick(tick,empty,empty);
    assert.equal(graph.tokens.get('first')!.node,'collector');
    graph.tick(4,empty,empty);assert.equal(graph.tokens.get('first')!.node,'hopper');
    graph.capture('second','intake',4);
    for(let tick=5;tick<=20;tick++)graph.tick(tick,empty,empty);
    assert.equal(graph.tokens.get('second')!.node,'collector');graph.assertInvariants();
});

test('a fully automatic path picks up, moves and launches a piece with no keys held',()=>{
    const d=sampleRobot();for(const edge of d.edges)edge.trigger='automatic';
    const sim=new Simulation(d),id=practice.pieces[0].id;
    try{
        sim.bodies.get(id)!.setTranslation({x:-3.12,y:0,z:.18},true);
        for(let i=0;i<240&&!sim.releases;i++)sim.step(input());
        assert.equal(sim.pickups,1);assert.equal(sim.releases,1);sim.graph.assertInvariants();
    }finally{sim.free();}
});

test('the hidden key has no Drive hint, gamepad fallback or validation error, and returns with its trigger',()=>{
    const d=sampleRobot(),feed=d.edges.find(e=>e.id==='feed')!;
    assert.ok(driveBindings(d).some(b=>b.key==='j'));
    feed.trigger='automatic';
    assert.ok(!driveBindings(d).some(b=>b.key==='j'));
    assert.ok(!gamepadHeldBindings(d,['gamepad:button:1']).includes('j'));
    assert.equal(feed.key,'j');
    feed.trigger='hold';assert.ok(driveBindings(d).some(b=>b.key==='j'));
    feed.key='';assert.ok(errors(d).length);
    feed.trigger='automatic';assert.deepEqual(errors(d),[]);
});

test('imports and backend saves keep Automatic on Travel Path and reject it on States',()=>{
    const d=ensureStates(sampleRobot());d.edges[1].trigger='automatic';
    const saved=documentInput(parseDocument(JSON.parse(JSON.stringify(d))));
    assert.equal(saved.runnable,true);assert.equal(saved.document.edges[1].trigger,'automatic');assert.equal(saved.document.edges[1].key,d.edges[1].key);
    const sub=d.subsystems[0],to=addState(d,sub,sub.states![0]);
    sub.stateTransitions!.push({id:'loop',source:sub.states![0].id,target:to.id,key:'space',trigger:'automatic' as StateTrigger,duration:0});
    assert.ok(errors(d).some(i=>i.object==='loop'));assert.throws(()=>documentInput(d));
});
