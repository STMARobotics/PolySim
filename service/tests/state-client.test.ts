import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiError,cloudLibrary,configureCloud,deleteShared,saveShared,sharedRevision,submitScore} from '../../ui/cloud';
import {highScoreOf} from '../../ui/high-scores';
import {ensureStates} from '../../contracts/states';
import {addState} from '../../contracts/states';
import {sampleRobot} from '../../seasons/practice';
import {TARGETING_MODES} from '../../contracts/targeting';

test('label position saves refuse servers that would silently strip the position',async context=>{
    configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'test',expiresAt:'2099-01-01'});
    const doc=ensureStates(sampleRobot());doc.edges[0].labelPosition=0;let writes=0;
    context.mock.method(globalThis,'fetch',async(path:string)=>{if(!path.includes('/seasons/'))writes++;return new Response(JSON.stringify({capabilities:['graph-routes','subsystem-states']}),{status:200});});
    await assert.rejects(()=>saveShared(doc),/graph label update/);assert.equal(writes,0);
});

test('custom routes and gamepad bindings refuse older servers before any write',async context=>{
    const session={user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member' as const},csrfToken:'test',expiresAt:'2099-01-01'},doc=ensureStates(sampleRobot());let writes=0;
    context.mock.method(globalThis,'fetch',async(path:string)=>{if(!path.includes('/seasons/'))writes++;return new Response(JSON.stringify({capabilities:['subsystem-states']}),{status:200});});
    configureCloud(session);doc.edges[0].route=[[240,-96],[528,-96]];await assert.rejects(()=>saveShared(doc),/graph routing update/);
    delete doc.edges[0].route;doc.edges[0].key='gamepad:button:0';configureCloud(session);await assert.rejects(()=>saveShared(doc),/gamepad update/);assert.equal(writes,0);
});
test('state saves refuse an older server instead of silently losing state definitions',async context=>{
    configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'test',expiresAt:'2099-01-01'});
    const calls:string[]=[];
    context.mock.method(globalThis,'fetch',async(path:string)=>{calls.push(path);return new Response(JSON.stringify({capabilities:['boxes']}),{status:200});});
    await assert.rejects(()=>saveShared(ensureStates(sampleRobot())),/server needs the states update/);assert.equal(calls.length,1);assert.ok(calls[0].includes('/seasons/'));
});
test('state saves proceed when the server advertises state support',async context=>{
    configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'test',expiresAt:'2099-01-01'});
    const doc=ensureStates(sampleRobot()),calls:string[]=[];
    context.mock.method(globalThis,'fetch',async(path:string)=>{calls.push(path);return new Response(JSON.stringify(path.includes('/seasons/')?{capabilities:['subsystem-states']}:{document:doc}),{status:200});});
    const saved=await saveShared(doc);assert.deepEqual(saved.subsystems[0].states,doc.subsystems[0].states);assert.equal(calls.length,2);assert.equal(calls[1],'/api/robots');
});

test('Not Pressed saves in either graph refuse a server without trigger support before writing',async context=>{
    const calls:string[]=[];
    context.mock.method(globalThis,'fetch',async(path:string)=>{calls.push(path);return new Response(JSON.stringify({capabilities:['subsystem-states']}),{status:200});});
    for(const graph of ['travel','states']) {
        configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'test',expiresAt:'2099-01-01'});
        const doc=ensureStates(sampleRobot());
        if(graph==='travel')doc.edges[1].trigger='not-pressed';
        else {const sub=doc.subsystems[0],to=addState(doc,sub,sub.states![0]);sub.stateTransitions!.push({id:'return',source:sub.states![0].id,target:to.id,key:'space',trigger:'not-pressed',duration:0});}
        await assert.rejects(()=>saveShared(doc),/server needs the Not Pressed update/);
    }
    assert.equal(calls.length,2);assert.ok(calls.every(path=>path.includes('/seasons/')));
});

test('Not Pressed saves preserve the trigger when advertised by the server',async context=>{
    configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'test',expiresAt:'2099-01-01'});
    const doc=ensureStates(sampleRobot());doc.edges[1].trigger='not-pressed';
    context.mock.method(globalThis,'fetch',async(path:string,options?:RequestInit)=>{
        if(path.includes('/seasons/'))return new Response(JSON.stringify({capabilities:['subsystem-states','not-pressed-trigger']}),{status:200});
        assert.equal(JSON.parse(options!.body as string).document.edges[1].trigger,'not-pressed');
        return new Response(JSON.stringify({document:doc}),{status:200});
    });
    const saved=await saveShared(doc);assert.equal(saved.edges[1].trigger,'not-pressed');
});

test('targeting saves refuse a server that would strip automatic mode or a stored manual range',async context=>{
    const calls:string[]=[];
    context.mock.method(globalThis,'fetch',async(path:string)=>{calls.push(path);return new Response(JSON.stringify({capabilities:['subsystem-states']}),{status:200});});
    for(const mode of TARGETING_MODES) {
        configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'test',expiresAt:'2099-01-01'});
        const doc=ensureStates(sampleRobot());doc.subsystems[2].targetingMode=mode;doc.subsystems[2].targetingFreedom=Math.PI;
        await assert.rejects(()=>saveShared(doc),/server needs the targeting update/);
    }
    assert.equal(calls.length,4);assert.ok(calls.every(path=>path.includes('/seasons/')));
});

test('targeting saves preserve the mode and range when the server advertises support',async context=>{
    configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'test',expiresAt:'2099-01-01'});
    const doc=ensureStates(sampleRobot());doc.subsystems[2].targetingMode='sotm-turret';doc.subsystems[2].targetingFreedom=Math.PI;
    context.mock.method(globalThis,'fetch',async(path:string,options?:RequestInit)=>{
        if(path.includes('/seasons/'))return new Response(JSON.stringify({capabilities:['subsystem-states','subsystem-targeting']}),{status:200});
        const posted=JSON.parse(options!.body as string).document;
        assert.equal(posted.subsystems[2].targetingMode,'sotm-turret');assert.equal(posted.subsystems[2].targetingFreedom,Math.PI);
        return new Response(JSON.stringify({document:doc}),{status:200});
    });
    const saved=await saveShared(doc);assert.equal(saved.subsystems[2].targetingMode,'sotm-turret');assert.equal(saved.subsystems[2].targetingFreedom,Math.PI);
});

test('Automatic saves refuse a server without support and preserve the trigger when it is advertised',async context=>{
    const session={user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member' as const},csrfToken:'test',expiresAt:'2099-01-01'};
    const doc=ensureStates(sampleRobot()),capabilities=['subsystem-states','not-pressed-trigger'];doc.edges[1].trigger='automatic';let writes=0;
    context.mock.method(globalThis,'fetch',async(path:string,options?:RequestInit)=>{
        if(path.includes('/seasons/'))return new Response(JSON.stringify({capabilities}),{status:200});
        writes++;assert.equal(JSON.parse(options!.body as string).document.edges[1].trigger,'automatic');
        return new Response(JSON.stringify({document:doc}),{status:200});
    });
    configureCloud(session);await assert.rejects(()=>saveShared(doc),/server needs the Automatic trigger update/);assert.equal(writes,0);
    capabilities.push('automatic-trigger');assert.equal((await saveShared(doc)).edges[1].trigger,'automatic');assert.equal(writes,1);
});

test('Any State saves refuse a server without support and succeed when it is advertised',async context=>{
    const session={user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member' as const},csrfToken:'test',expiresAt:'2099-01-01'};
    const doc=ensureStates(sampleRobot()),sub=doc.subsystems[0],to=addState(doc,sub,sub.states![0]),capabilities=['subsystem-states'];let writes=0;
    sub.stateTransitions!.push({id:'any',source:'any-state',target:to.id,key:'space',trigger:'press',duration:0});
    context.mock.method(globalThis,'fetch',async(path:string)=>{
        if(path.includes('/seasons/'))return new Response(JSON.stringify({capabilities}),{status:200});
        writes++;return new Response(JSON.stringify({document:doc}),{status:200});
    });
    configureCloud(session);await assert.rejects(()=>saveShared(doc),/server needs the Any State update/);assert.equal(writes,0);
    capabilities.push('any-state-transitions');assert.equal((await saveShared(doc)).subsystems[0].stateTransitions![0].source,'any-state');assert.equal(writes,1);
});

test('deleting sends the anti-forgery token, hides the robot from a list that still has it, and lets it be saved as new',async context=>{
    configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'secret',expiresAt:'2099-01-01'});
    const doc={...ensureStates(sampleRobot()),revision:1},calls:{path:string;method:string;headers:Record<string,string>}[]=[];let status=403;
    context.mock.method(globalThis,'fetch',async(path:string,options?:RequestInit)=>{
        calls.push({path,method:options!.method ?? 'GET',headers:options!.headers as Record<string,string>});
        if(options!.method==='DELETE')return new Response(status===204?null:JSON.stringify({error:{code:'X',message:'Refused'}}),{status});
        if(path.includes('/seasons/'))return new Response(JSON.stringify({capabilities:['subsystem-states']}),{status:200});
        return new Response(JSON.stringify(path.startsWith('/api/robots?')?{items:[{id:doc.id},{id:'other'}]}:{document:doc}),{status:200});
    });
    const listed=async()=>(await cloudLibrary()).items.map(r=>r.id);
    await saveShared(doc);
    await assert.rejects(()=>deleteShared(doc.id),(e:ApiError)=>e.status===403);
    assert.equal(sharedRevision(doc.id),1);assert.deepEqual(await listed(),[doc.id,'other'],'a refused delete changes nothing here');
    for(status of [204,404]) {
        await deleteShared(doc.id);
        const sent=calls.at(-1)!;assert.equal(sent.method,'DELETE');assert.equal(sent.path,'/api/robots/'+doc.id);assert.equal(sent.headers['x-csrf-token'],'secret');
        assert.equal(sharedRevision(doc.id),undefined);assert.deepEqual(await listed(),['other']);assert.equal(calls.at(-1)!.headers['x-csrf-token'],undefined);
        await saveShared(doc);assert.equal(calls.at(-1)!.path,'/api/robots');assert.deepEqual(await listed(),[doc.id,'other']);
    }
});
test('a finished match is sent with its gear, and a list that lags behind cannot hide the new high score',async context=>{
    configureCloud({user:{sub:'test',email:'test@stmarobotics.org',name:'Test',role:'member'},csrfToken:'secret',expiresAt:'2099-01-01'});
    const old={highScore:20,highScoreBy:'Alex',highScoreGear:'R1'},best={highScore:31,highScoreBy:'Test',highScoreGear:'R2'};let sent:RequestInit|undefined;
    context.mock.method(globalThis,'fetch',async(path:string,options?:RequestInit)=>{
        if(options!.method==='POST'){assert.equal(path,'/api/robots/scored/score');sent=options;return new Response(JSON.stringify({record:true,...best}),{status:200});}
        return new Response(options!.method==='DELETE'?null:JSON.stringify({items:[{id:'scored',...old},{id:'new'}]}),{status:options!.method==='DELETE'?204:200});
    });
    await cloudLibrary();assert.deepEqual(highScoreOf('scored'),old);assert.deepEqual(highScoreOf('new'),{});
    assert.equal(await submitScore('scored',31,'R2'),true);
    assert.deepEqual(JSON.parse(String(sent!.body)),{score:31,gear:'R2'});assert.equal((sent!.headers as Record<string,string>)['x-csrf-token'],'secret');
    await cloudLibrary();assert.deepEqual(highScoreOf('scored'),best);
    await deleteShared('scored');assert.deepEqual(highScoreOf('scored'),{});
});
