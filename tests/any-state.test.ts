import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {sampleRobot} from '../seasons/practice';
import {createSeasonRobot} from '../seasons/registry';
import {ANY_STATE,addState,duplicateSubsystem,ensureStates} from '../contracts/states';
import {parseDocument,validate} from '../contracts/model';
import {documentInput} from '../service/documents';
import {GraphRoutes,graphNode,nodePorts,nodePosition,stateGraph} from '../ui/graph-model';
import {driveBindings} from '../ui/drive-controls';
import {RAPIER,Simulation} from '../simulation/runtime';

before(async()=>{await RAPIER.init();});
const input=(held:string[]=[])=>({x:0,y:0,turn:0,held});
const errors=(d:Parameters<typeof validate>[0])=>validate(d).filter(i=>i.level==='error');
function robot() {
    const d=ensureStates(sampleRobot()),sub=d.subsystems[2],start=sub.states![0],middle=addState(d,sub,start),stow=addState(d,sub,start);
    middle.name='Middle State';stow.name='Stow State';stow.position[2]+=.5;
    sub.stateTransitions!.push({id:'go',source:start.id,target:middle.id,key:'g',trigger:'press',duration:0},{id:'stow',source:ANY_STATE,target:stow.id,key:'x',trigger:'press',duration:.025});
    return {d,sub,start,middle,stow};
}

test('every subsystem graph has one Any State node with an output and no input',()=>{
    for(const d of [ensureStates(sampleRobot()),ensureStates(createSeasonRobot('reefscape-2025'))])for(const sub of d.subsystems) {
        const graph=stateGraph(d,sub),any=graph.subsystems.filter(s=>s.id===ANY_STATE);
        assert.equal(any.length,1);assert.equal(any[0].name,'Any State');assert.equal(graph.subsystems.length,sub.states!.length+1);
        const ports=nodePorts(graph,ANY_STATE,true);assert.equal(ports.outputs.length,1);assert.equal(ports.inputs.length,0);
        assert.ok(!sub.states!.some(s=>s.id===ANY_STATE));assert.equal(sub.stateLayout![ANY_STATE],undefined);
    }
    assert.equal(stateGraph(sampleRobot()).subsystems.length,0);
});

test('Any State starts centered below the other states until placed, then stays put, and its transitions route from its port',()=>{
    const {d,sub,middle,stow}=robot();sub.stateLayout![middle.id]=[48,-96];
    const graph=stateGraph(d,sub),rect=(id:string)=>{const [x,y]=nodePosition(graph,id),g=graphNode(graph,id);return {x,y,r:x+g.width,b:y+g.height};};
    const any=rect(ANY_STATE),others=sub.states!.map(s=>rect(s.id)),middleX=(Math.min(...others.map(r=>r.x))+Math.max(...others.map(r=>r.r)))/2;
    assert.ok(Math.abs((any.x+any.r)/2-middleX)<=12);assert.ok(any.y>Math.max(...others.map(r=>r.b)));
    for(const state of sub.states!){const s=rect(state.id);assert.ok(any.r<=s.x||s.r<=any.x||any.b<=s.y||s.b<=any.y);}
    sub.stateLayout![ANY_STATE]=[-240,240];
    const placed=stateGraph(d,sub);assert.deepEqual(nodePosition(placed,ANY_STATE),[-240,240]);
    const points=new GraphRoutes().layout(placed,true).get('stow')!.points,[x,y]=nodePosition(placed,stow.id);
    assert.deepEqual(points[0],[-96,288]);assert.deepEqual(points.at(-1),[x,y+72]);
});

test('an Any State transition starts from whichever state is current and never re-enters its target',()=>{
    for(const visitMiddle of [false,true]) {
        const {d,sub,start,middle,stow}=robot(),sim=new Simulation(d);
        try {
            if(visitMiddle)sim.step(input(['g']));
            const from=visitMiddle?middle:start;assert.equal(sim.states.current.get(sub.id),from.id);
            sim.step(input());sim.step(input(['x']));
            const flight=sim.states.flights.get(sub.id)!;assert.equal(flight.edge,'stow');assert.equal(flight.from.id,from.id);
            for(let i=0;i<4;i++)sim.step(input());
            assert.equal(sim.states.current.get(sub.id),stow.id);
            sim.step(input(['x']));assert.equal(sim.states.flights.size,0);
        }finally{sim.free();}
    }
});

test('the current state’s own transition wins over Any State for the same key',()=>{
    const {d,sub,middle}=robot();sub.stateTransitions![0].key='x';sub.stateTransitions![0].id='zzz';sub.stateTransitions![1].id='aaa';
    assert.deepEqual(errors(d),[]);
    const sim=new Simulation(d);
    try{sim.step(input(['x']));assert.equal(sim.states.current.get(sub.id),middle.id);assert.equal(sim.states.flights.size,0);}finally{sim.free();}
});

test('Any State survives duplication, import and backend saves, and appears in Drive hints',()=>{
    const {d,sub}=robot();sub.stateLayout![ANY_STATE]=[-240,0];
    const copy=duplicateSubsystem(d,sub),link=copy.stateTransitions!.find(e=>e.source===ANY_STATE)!;
    assert.ok(copy.states!.some(s=>s.id===link.target));assert.deepEqual(copy.stateLayout![ANY_STATE],[-240,0]);
    assert.deepEqual(errors(d),[]);
    const saved=documentInput(parseDocument(JSON.parse(JSON.stringify(d))));
    assert.equal(saved.runnable,true);assert.ok(saved.document.subsystems[2].stateTransitions!.some(e=>e.source===ANY_STATE));
    assert.ok(driveBindings(d).some(b=>b.key==='x'&&b.label.includes('Stow State')));
});

test('Any State cannot be a destination or a real state, and its own keys must differ',()=>{
    const into=robot();into.sub.stateTransitions![0].target=ANY_STATE;assert.ok(errors(into.d).some(i=>i.object==='go'));
    const real=robot();Object.assign(real.middle,{id:ANY_STATE});assert.ok(errors(real.d).length);
    const same=robot();same.sub.stateTransitions!.push({id:'other',source:ANY_STATE,target:same.middle.id,key:'x',trigger:'press',duration:0});
    assert.ok(errors(same.d).some(i=>i.object==='other'));
});
