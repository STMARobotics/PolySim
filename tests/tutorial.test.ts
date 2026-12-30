import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {RAPIER,Simulation} from '../simulation/runtime';
import {createAction,id,syncSurfaceLinks,validate,type Face,type RobotDocument,type Vec3} from '../contracts/model';
import {ANY_STATE,addState,syncDefaults} from '../contracts/states';
import {snapDocumentInches} from '../contracts/inch-grid';
import {createSeasonRobot} from '../seasons/registry';
import {openArea,panelCost,placePanel} from '../ui/open-area';
import {partsOf,steps,type Parts,type Scene,type Step} from '../ui/tutorial/steps';
before(()=>RAPIER.init());

const inches=(...values:number[])=>values.map(n=>n*.0254) as Vec3;
const blank=():RobotDocument=>({...createSeasonRobot('reefscape-2025'),name:'Untitled robot',subsystems:[],surfaces:[],edges:[],layout:{}});
const settle=(d:RobotDocument)=>{snapDocumentInches(d);syncDefaults(d);syncSurfaceLinks(d);};
const box=(d:RobotDocument)=>{d.subsystems.push({id:id(),name:'New subsystem',position:[0,0,.5],size:[.35,.35,.35],yaw:0,capacity:1,solid:true});};
const surface=(d:RobotDocument,sub:number,state:number,type:'intake'|'outtake',face:Face)=>{const owner=d.subsystems[sub];d.surfaces.push({...createAction(owner,type,face),stateId:owner.states![state].id});};
const place=(d:RobotDocument,sub:number,state:number,position:Vec3,size:Vec3)=>{Object.assign(d.subsystems[sub].states![state],{position,size});};
const move=(d:RobotDocument,source:string,target:string)=>{d.subsystems[1].stateTransitions!.push({id:id(),source,target,duration:.5,key:'u',trigger:'press'});};

/** What a new user does, keyed by words from the step that asks for it. */
const user:Record<string,(d:RobotDocument,p:Parts,s:Scene)=>void>={
    'Click <b>＋ New robot</b>':(_d,_p,s)=>{s.clicked=true;},
    'Click <b>Edit</b>':(_d,_p,s)=>{s.clicked=true;},
    '<b>Robot name.</b>':d=>{d.name='Alex tutorial bot';},
    'add your first one':box,
    'rename it to <b>Intake</b>':d=>{d.subsystems[0].name='Intake';},
    'This is a <b>ground coral intake</b>':d=>place(d,0,0,inches(20,0,7),inches(14,24,12)),
    '<b>Algae capacity</b> is the same':(_,p)=>{p.rest!.capacities!.algae=0;},
    'Drag <b>＋ Intake</b>':d=>surface(d,0,0,'intake','+X'),
    'rename it to <b>Ground Intake</b>':(_,p)=>{p.pick!.name='Ground Intake';},
    'choose <b>Coral</b>.':(_,p)=>{p.pick!.accepts=['coral'];},
    'Click <b>＋ Subsystem</b> again':box,
    'Rename this one to <b>End Effector</b>':d=>{d.subsystems[1].name='End Effector';},
    'where it <b>starts</b>':d=>place(d,1,0,inches(10,0,16),inches(8,8,8)),
    'It won’t hold algae':(_,p)=>{p.start!.capacities!.algae=0;},
    'Click <b>＋ Add state</b>':d=>{addState(d,d.subsystems[1],d.subsystems[1].states![0]);},
    'Rename it to <b>Score L2 State</b>':(_,p)=>{p.score!.name='Score L2 state';},
    'about <b>32 inches</b> up':(d,_,s)=>{s.guides=true;place(d,1,1,inches(12,0,32),inches(8,8,8));},
    'Drag <b>＋ Outtake</b>':d=>surface(d,1,1,'outtake','+X'),
    'Rename it to <b>Score L2</b>.':(_,p)=>{p.shoot!.name='Score L2';},
    'just like on the intake':(_,p)=>{p.shoot!.accepts=['coral'];},
    '<b>Exit speed</b>':(_,p)=>{p.shoot!.speed=1;},
    '<b>Pitch</b>':(_,p)=>{p.shoot!.pitch=0;},
    'to see it move':(_,p,s)=>{(s.seen as Set<string>).add(p.start!.id).add(p.score!.id);},
    'Click <b>Graph</b>':(_d,_p,s)=>{s.view='graph';},
    'Drag from the yellow':(d,p)=>{d.edges.push({id:id(),source:p.intake.id,target:p.effector.id,pieceType:'coral',duration:.25,key:'j',trigger:'hold',priority:0,concurrency:1});},
    'Set it to <b>Automatic</b>':(_,p)=>{p.transfer!.trigger='automatic';},
    'Click <b>States</b>':(_d,_p,s)=>{s.graphMode='states';},
    'Click <b>End Effector</b>':(_,p,s)=>{s.stateOwner=p.effector.id;},
    'Draw the move up':(d,p)=>move(d,p.start!.id,p.score!.id),
    'has to come down':(d,p)=>move(d,p.score!.id,p.start!.id),
    'Click <b>Drive</b>':(_d,_p,s)=>{s.view='drive';},
};
/** Follows every step the way the page does, calling back at each one. */
function follow(at:(step:Step,parts:Parts,scene:Scene,text:string)=>void=()=>{}) {
    const document=blank(),scene:Scene={document,view:'edit',graphMode:'travel',stateOwner:'',guides:false,seen:new Set(),clicked:false,typed:()=>undefined,shared:true},used=new Set<string>();
    settle(document);
    for(const step of steps) {
        scene.seen=new Set();scene.clicked=false;
        let parts=partsOf(document);
        const words=typeof step.text==='string'?step.text:step.text(parts,scene);
        at(step,parts,scene,words);
        if(step.on)assert.ok(step.on(parts,scene),'nothing to select: '+words);
        const waiting=()=>step.checks?.(parts,scene).find(([,done])=>!done)?.[0]??step.todo?.(parts,scene)??step.advice?.(parts,scene);
        assert.ok(!step.checks?.(parts,scene).some(([,done])=>done),'checked before the user did anything: '+words);
        const before=waiting(),match=Object.keys(user).find(key=>words.includes(key)&&!used.has(key));
        if(match) {
            assert.ok(before||match==='<b>Pitch</b>','nothing left to do: '+words);
            used.add(match);user[match](document,parts,scene);settle(document);parts=partsOf(document);
        }
        assert.equal(waiting(),undefined,words);
        if(!step.next)assert.ok(step.checks,'no way to go on: '+words);
    }
    assert.deepEqual(Object.keys(user).filter(key=>!used.has(key)),[]);
    return document;
}

test('a user who follows every step is never stuck and ends with a valid robot',()=>{
    const document=follow(),parts=partsOf(document);
    assert.deepEqual(validate(document).filter(i=>i.level==='error'),[]);
    assert.equal(parts.score!.name,'Score L2 State');
    assert.equal(document.edges.length,3,'one path for coral and none for algae');
});
test('the finished robot picks coral up off the floor and scores it on L2',()=>{
    const sim=new Simulation(follow()),held=(...keys:string[])=>keys;
    const drive=(x:number,y:number,turn:number,keys:string[])=>sim.step({x,y,turn,held:keys});
    const facing=(angle:number)=>{const e=angle-sim.pose().yaw;return Math.max(-1,Math.min(1,2*Math.atan2(Math.sin(e),Math.cos(e))));};
    for(let t=0;t<200;t++)drive(.5,0,facing(Math.PI),[]);
    for(let t=0;t<900&&!sim.pickups;t++)drive(Math.abs(facing(Math.PI))<.1?-.35:0,0,facing(Math.PI),held('i'));
    assert.equal(sim.pickups,1);
    for(let t=0;t<240;t++)drive(0,.165-sim.pose().y,facing(0),t<5?held('u'):[]);
    for(let t=0;t<480;t++)drive(.35,Math.max(-1,Math.min(1,4*(.165-sim.pose().y))),facing(0),[]);
    for(let t=0;t<240&&!sim.score;t++)drive(.2,0,facing(0),held('k'));
    assert.equal(sim.score,3,sim.log[0]);assert.deepEqual(sim.scores,{blue:3,red:0});
    assert.match(sim.log.join(),/Blue reef L2/);
    sim.free();
});
test('undoing a creation is noticed, and nothing is asked for twice',()=>{
    const makers=steps.filter(s=>s.makes);
    assert.equal(makers.length,8);
    for(const step of makers)assert.ok(!step.makes!(partsOf(blank()))&&step.checks);
    const done=follow();
    for(const step of makers)assert.ok(step.makes!(partsOf(done)));
});
test('mistakes get a specific hint',()=>{
    const hints=(words:string,setup:(d:RobotDocument,p:Parts)=>void)=>{
        let hint:string|undefined;
        follow((step,_,scene,text)=>{
            if(!text.includes(words))return;
            const d=structuredClone(scene.document);setup(d,partsOf(d));settle(d);const p=partsOf(d);
            hint=step.hint?.(p,scene)??step.todo?.(p,scene)??step.advice?.(p,scene);
        });
        return hint??'';
    };
    const drop='Drag <b>＋ Intake</b>',shape='This is a <b>ground coral intake</b>',lift='about <b>32 inches</b> up';
    assert.match(hints(drop,d=>surface(d,0,0,'intake','-X')),/different side/);
    assert.match(hints(drop,d=>surface(d,0,0,'outtake','+X')),/outtake/);
    assert.match(hints('Drag <b>＋ Outtake</b>',d=>surface(d,1,0,'outtake','+X')),/Starting State/);
    assert.match(hints(shape,d=>place(d,0,0,inches(20,0,20),inches(14,24,12))),/too high/);
    assert.equal(hints(shape,d=>place(d,0,0,inches(36,0,7),inches(14,24,12))),'','how far it sticks out is up to the user');
    assert.equal(hints(lift,d=>place(d,1,1,inches(0,0,32),inches(8,8,8))),'','it does not have to be at the front');
    assert.match(hints(shape,d=>place(d,0,0,inches(0,0,7),inches(14,24,12))),/front/);
    assert.match(hints(lift,d=>place(d,1,1,inches(12,0,20),inches(8,8,8))),/too low/);
    assert.match(hints(lift,d=>place(d,1,1,inches(12,0,48),inches(8,8,8))),/too high/);
    assert.match(hints('<b>Yaw</b> aims',(d,p)=>{p.shoot!.faces=['+Y'];}),/Set yaw to 90/);
    assert.match(hints('<b>Key</b> is the button that runs the intake',(d,p)=>{p.collect!.key='w';}),/already drives/);
    assert.match(hints('Don’t forget the <b>Key</b>',(d,p)=>{p.release!.key=p.collect!.key;}),/already runs your intake/);
    assert.match(hints('Drag from the yellow',(d,p)=>{d.edges.push({id:id(),source:p.effector.id,target:p.intake.id,pieceType:'coral',duration:.25,key:'j',trigger:'hold',priority:0,concurrency:1});}),/backwards/);
    assert.match(hints('Draw the move up',(d,p)=>move(d,ANY_STATE,p.score!.id)),/Any State/);
});
test('Moved and Resized are checked after the smallest change',()=>{
    const checks=(words:string,change:(d:RobotDocument)=>void)=>{
        let found='';
        follow((step,_,scene,text)=>{
            if(!text.includes(words))return;
            const d=structuredClone(scene.document);change(d);settle(d);
            found=step.checks!(partsOf(d),scene).map(([label,done])=>label+' '+done).join();
        });
        return found;
    };
    const shape='This is a <b>ground coral intake</b>',nudge=(sub:number,state:number,what:'position'|'size')=>(d:RobotDocument)=>{const s=d.subsystems[sub].states![state],v=[...s[what]] as Vec3;v[2]+=.0127;s[what]=v;};
    assert.equal(checks(shape,()=>{}),'Moved false,Resized false');
    assert.equal(checks(shape,nudge(0,0,'position')),'Moved true,Resized false');
    assert.equal(checks(shape,nudge(0,0,'size')),'Moved false,Resized true');
    assert.equal(checks('about <b>32 inches</b> up',nudge(1,1,'position')),'Guides on false,Moved true');
});
test('a name or number counts while it is still being typed',()=>{
    const typing=(words:string,value:string)=>{let done:boolean|undefined;follow((step,parts,scene,text)=>{if(text.includes(words))done=step.checks!(parts,{...scene,typed:()=>value})[0][1];});return done;};
    assert.equal(typing('<b>Robot name.</b>','Alex'),true);
    assert.equal(typing('<b>Robot name.</b>',' '),false);
    assert.equal(typing('<b>Algae capacity</b> is the same','0'),true);
    assert.equal(typing('<b>Algae capacity</b> is the same',''),false);
});
test('the tutorial calls them subsystems',()=>{
    follow((_step,_parts,_scene,text)=>assert.doesNotMatch(text,/\bparts?\b/i));
});
test('scoring heights the tutorial accepts really score',()=>{
    for(const height of [28,34]) {
        const document=follow(),{effector}=partsOf(document);
        place(document,1,1,inches(12,0,height),inches(8,8,8));settle(document);
        const sim=new Simulation(document);
        sim.graph.tokens.set('held',{id:'held',pieceType:'coral',node:effector.id,owner:effector.id,arrived:0,captured:0});
        for(let t=0;t<600&&!sim.score;t++)sim.step({x:t<200?0:.35,y:Math.max(-1,Math.min(1,4*(.165-sim.pose().y))),turn:0,held:t<5?['u']:t>450?['k']:[]});
        assert.equal(sim.score,3,height+' in');
        sim.free();
    }
});
test('everything a step highlights still exists in the app',()=>{
    const source=['main.ts','graph-view.ts'].map(file=>readFileSync('ui/'+file,'utf8')).join('');
    follow((step,parts,scene,text)=>{
        for(const spot of [...(step.show?.(parts,scene)??[]),...(step.drag?.(parts,scene)??[])]) {
            assert.ok(spot,'missing highlight: '+text);
            if(typeof spot!=='string')continue;
            for(const [,name] of spot.matchAll(/data-(?:field|bind|action|drag-action)="([^"]+)"/g)) {
                const parts=name.split('.'),forms=[name,parts.slice(0,-1).join('.'),parts.slice(1).join('.'),name.split(':')[0]+':'].filter(Boolean);
                assert.ok(forms.some(form=>["'",'"','`'].some(quote=>source.includes(quote+form))),name);
            }
        }
    });
});
test('the panel sits beside its subject without covering it',()=>{
    const size={w:400,h:200},room={x:10,y:10,w:1346,h:680},inspector={x:1012,y:80,w:354,h:590,weight:4};
    const place=(near:{x:number;y:number;w:number;h:number},...others:Parameters<typeof placePanel>[3])=>placePanel(size,room,near,[{...near,weight:60},...others]);
    assert.deepEqual(place({x:1020,y:300,w:330,h:30},inspector),{x:602,y:215,w:400,h:200},'level with a field, left of the inspector');
    assert.deepEqual(place({x:1020,y:640,w:330,h:30},inspector),{x:602,y:490,w:400,h:200},'inside the window');
    assert.equal(place({x:500,y:4,w:80,h:40}).y,54,'under a button at the top');
    assert.equal(place({x:10,y:650,w:1346,h:40}).y,440,'above a bar at the bottom');
    const field={x:1020,y:200,w:330,h:30},robot={x:640,y:90,w:300,h:200,weight:1.5},best=place(field,inspector,robot);
    assert.ok(best.y>=300,'below the robot');
    assert.ok(panelCost({...best,y:115},field,[inspector,robot])>panelCost(best,field,[inspector,robot]));
});
test('views leave room for the panel',()=>{
    const view={left:0,top:100,right:900,bottom:700},panel={left:450,top:440,right:890,bottom:690};
    assert.deepEqual(openArea(view,undefined,[1,1]),{width:900,height:600});
    assert.deepEqual(openArea(view,panel,[1,1]),{width:450,height:600});
    assert.deepEqual(openArea(view,panel,[4,1]),{width:900,height:340});
    assert.deepEqual(openArea({...view,right:400},panel,[1,1]),{width:400,height:600});
});
