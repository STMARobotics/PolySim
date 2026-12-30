import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {sampleRobot} from '../../seasons/practice';
import {ensureStates,addState} from '../../contracts/states';
import {TARGETING_MODES} from '../../contracts/targeting';
import {fixture,request} from './support';
import {Conflict} from '../store';
const key=()=>({'idempotency-key':randomUUID()});

test('custom graph routes and gamepad bindings survive API save and reload in both graphs',async()=>{
    const f=fixture(),session=await f.login(),document=ensureStates(sampleRobot()),route:[number,number][]=[[240,-96],[576,-96]];
    document.edges[0].route=route;document.edges[0].labelPosition=.25;document.edges[0].key='gamepad:button:6';
    const sub=document.subsystems[0],state=addState(document,sub,sub.states![0]);
    sub.stateTransitions!.push({id:'pad-transition',source:sub.states![0].id,target:state.id,duration:0,key:'gamepad:axis:1:-',trigger:'press',route,labelPosition:.75});
    const manifest=JSON.parse((await f.app.handle(request('/api/seasons/practice-balls','GET',undefined,session))).body);
    assert.ok(manifest.capabilities.includes('graph-label-position'));assert.ok(manifest.capabilities.includes('graph-routes'));assert.ok(manifest.capabilities.includes('gamepad-bindings'));
    const created=await f.app.handle(request('/api/robots','POST',{document},{...session,...key()}));assert.equal(created.statusCode,201);
    const saved=JSON.parse((await f.app.handle(request('/api/robots/'+document.id,'GET',undefined,session))).body).document;
    assert.equal(saved.edges[0].labelPosition,.25);assert.equal(saved.subsystems[0].stateTransitions[0].labelPosition,.75);assert.deepEqual(saved.edges[0].route,route);assert.equal(saved.edges[0].key,'gamepad:button:6');
    assert.deepEqual(saved.subsystems[0].stateTransitions[0].route,route);assert.equal(saved.subsystems[0].stateTransitions[0].key,'gamepad:axis:1:-');
    const bad={...document,id:randomUUID(),edges:document.edges.map(e=>({...e,route:[[10000,0]]}))};
    assert.equal((await f.app.handle(request('/api/robots','POST',{document:bad},{...session,...key()}))).statusCode,422);
    const badLabel={...document,id:randomUUID(),edges:document.edges.map(e=>({...e,labelPosition:1.1}))};
    assert.equal((await f.app.handle(request('/api/robots','POST',{document:badLabel},{...session,...key()}))).statusCode,422);
});

test('only the creator can revise a robot; other members can drive and duplicate it',async()=>{
    const f=fixture(),owner=await f.login(),other=await f.login('other-sub'),admin=await f.login('admin-sub'),document=sampleRobot();
    assert.equal((await f.app.handle(request('/api/robots','POST',{document},{...owner,...key()}))).statusCode,201);
    const path=`/api/robots/${document.id}`;
    const read=await f.app.handle(request(path,'GET',undefined,other));
    assert.equal(read.statusCode,200);
    assert.equal(JSON.parse(read.body).metadata.creatorName,'Member');
    for(const session of [other,admin])assert.equal((await f.app.handle(request(path+'/revisions','POST',{document:{...document,name:'Changed'},expectedRevision:1},{...session,...key()}))).statusCode,403);
    const copy={...JSON.parse(read.body).document,id:randomUUID(),name:'My copy',revision:0};
    assert.equal((await f.app.handle(request('/api/robots','POST',{document:copy},{...other,...key()}))).statusCode,201);
    assert.equal(JSON.parse((await f.app.handle(request(`/api/robots/${copy.id}`,'GET',undefined,other))).body).metadata.createdBy,'other-sub');
    assert.equal((await f.app.handle(request(path+'/revisions','POST',{document:{...document,name:'Owner edit'},expectedRevision:1},{...owner,...key()}))).statusCode,200);
    const list=JSON.parse((await f.app.handle(request('/api/robots','GET',undefined,other))).body);
    assert.equal(list.items.find((r:{id:string})=>r.id===document.id).creatorName,'Member');
});

test('authenticated API advertises targeting and round-trips all targeting modes and ranges',async()=>{
    const f=fixture(),session=await f.login();
    const manifest=await f.app.handle(request('/api/seasons/practice-balls','GET',undefined,session));
    assert.ok(JSON.parse(manifest.body).capabilities.includes('subsystem-targeting'));
    for(const mode of TARGETING_MODES) {
        const document=ensureStates(sampleRobot());document.subsystems[2].targetingMode=mode;document.subsystems[2].targetingFreedom=Math.PI/2;
        const created=await f.app.handle(request('/api/robots','POST',{document},{...session,...key()}));
        assert.equal(created.statusCode,201);assert.equal(JSON.parse(created.body).runnable,true);
        const read=await f.app.handle(request('/api/robots/'+document.id,'GET',undefined,session)),saved=JSON.parse(read.body).document;
        assert.equal(saved.subsystems[2].targetingMode,mode);assert.equal(saved.subsystems[2].targetingFreedom,Math.PI/2);
    }
});

test('authenticated API advertises Not Pressed and persists it in state and travel transitions',async()=>{
    const f=fixture(),session=await f.login(),document=ensureStates(sampleRobot());
    const sub=document.subsystems[0],to=addState(document,sub,sub.states![0]);
    sub.stateTransitions!.push({id:'return',source:sub.states![0].id,target:to.id,key:'space',trigger:'not-pressed',duration:.25});
    document.edges[1].trigger='not-pressed';
    const manifest=await f.app.handle(request('/api/seasons/practice-balls','GET',undefined,session));
    assert.equal(manifest.statusCode,200);assert.ok(JSON.parse(manifest.body).capabilities.includes('not-pressed-trigger'));assert.ok(JSON.parse(manifest.body).capabilities.includes('automatic-trigger'));assert.ok(JSON.parse(manifest.body).capabilities.includes('any-state-transitions'));
    const created=await f.app.handle(request('/api/robots','POST',{document},{...session,...key()}));
    assert.equal(created.statusCode,201);assert.equal(JSON.parse(created.body).runnable,true);
    const read=await f.app.handle(request('/api/robots/'+document.id,'GET',undefined,session));
    assert.equal(read.statusCode,200);const saved=JSON.parse(read.body).document;
    assert.equal(saved.edges[1].trigger,'not-pressed');assert.equal(saved.subsystems[0].stateTransitions[0].trigger,'not-pressed');
});
test('create persists immutable revision and metadata atomically, and same request retries do not create revisions',async()=>{
    const f=fixture(),session=await f.login(),document=sampleRobot(),headers={...session,...key()},req=request('/api/robots','POST',{document},headers);
    const first=await f.app.handle(req), retry=await f.app.handle(req);assert.equal(first.statusCode,201);assert.equal(retry.body,first.body);
    const saved=JSON.parse(first.body);assert.equal(saved.revision,1);assert.equal(saved.document.revision,1);assert.equal(saved.author,'member-sub');
    assert.equal([...f.store.rows.values()].filter(r=>r.sk.startsWith('REV#')).length,1);
    assert.equal((await f.app.handle(request('/api/robots','POST',{document:{...document,name:'Other'}},headers))).statusCode,409);
    const loaded=await f.app.handle(request('/api/robots/'+document.id,'GET',undefined,session));assert.equal(loaded.statusCode,200);assert.equal(JSON.parse(loaded.body).metadata.revision,1);
});
test('two simultaneous saves against the same revision produce one winner, and preserve immutable history',async()=>{
    const f=fixture(),session=await f.login(),document=sampleRobot();await f.app.handle(request('/api/robots','POST',{document},{...session,...key()}));
    const results=await Promise.all(['A','B'].map(name=>f.app.handle(request(`/api/robots/${document.id}/revisions`,'POST',{document:{...document,name},expectedRevision:1},{...session,...key()}))));
    assert.deepEqual(results.map(r=>r.statusCode).sort(),[200,409]);
    const previous=await f.app.handle(request(`/api/robots/${document.id}/revisions/1`,'GET',undefined,session));assert.equal(JSON.parse(previous.body).document.name,document.name);
    const revisions=await f.app.handle(request(`/api/robots/${document.id}/revisions`,'GET',undefined,session));assert.equal(JSON.parse(revisions.body).items.length,2);
});
test('idempotent retries still return the original result after newer revisions exist',async()=>{
    const f=fixture(),session=await f.login(),document=sampleRobot(),create=request('/api/robots','POST',{document},{...session,...key()});
    await f.app.handle(create);
    await f.app.handle(request(`/api/robots/${document.id}/revisions`,'POST',{document:{...document,name:'Updated'},expectedRevision:1},{...session,...key()}));
    const original=await f.app.handle(create);assert.equal(original.statusCode,201);assert.equal(JSON.parse(original.body).document.name,document.name);
});
test('schema and byte budgets reject malformed, unsafe, nonfinite or excessive data without storing it',async()=>{
    const f=fixture(),session=await f.login();
    const docs=[{}, {...sampleRobot(),id:'bad'}, {...sampleRobot(),name:'x'.repeat(101)}, {...sampleRobot(),layout:{constructor:[0,0]}}, {...sampleRobot(),subsystems:Array.from({length:51},()=>sampleRobot().subsystems[0])}, {...sampleRobot(),basics:{...sampleRobot().basics,mass:null}}];
    for(const document of docs)assert.equal((await f.app.handle(request('/api/robots','POST',{document},{...session,...key()}))).statusCode,422);
    const oversized=request('/api/robots','POST',{}, {...session,...key()});oversized.body=' '.repeat(271*1024);assert.equal((await f.app.handle(oversized)).statusCode,413);
    assert.equal([...f.store.rows.values()].filter(r=>r.sk==='METADATA').length,0);
});
test('well-formed non-runnable drafts are saved with validation status; old surface bindings are stripped',async()=>{
    const f=fixture(),session=await f.login(),document=sampleRobot();document.subsystems[0].capacity=0;
    Object.assign(document.surfaces[0],{key:'Space',trigger:'hold'});
    const r=await f.app.handle(request('/api/robots','POST',{document},{...session,...key()}));assert.equal(r.statusCode,201);
    const saved=JSON.parse(r.body);assert.equal(saved.runnable,false);assert.ok(saved.issues.some((i:any)=>i.level==='error'));assert.ok(!('key' in saved.document.surfaces[0]));
});
test('list endpoints paginate, restrict cursors to this team and bound request limits',async()=>{
    const f=fixture(),session=await f.login();
    for(let i=0;i<3;i++)await f.app.handle(request('/api/robots','POST',{document:sampleRobot()},{...session,...key()}));
    const first=JSON.parse((await f.app.handle(request('/api/robots?limit=2','GET',undefined,session))).body);assert.equal(first.items.length,2);assert.ok(first.cursor);
    const second=JSON.parse((await f.app.handle(request('/api/robots?limit=2&cursor='+first.cursor,'GET',undefined,session))).body);assert.equal(second.items.length,1);assert.equal(new Set([...first.items,...second.items].map(r=>r.id)).size,3);
    const forged=Buffer.from(JSON.stringify({pk:'TEAM#other#ROBOT#x',sk:'METADATA',gsi1pk:'OTHER',gsi1sk:'x'})).toString('base64url');
    for(const q of ['limit=1000','limit=0','limit=NaN','cursor='+forged,'cursor=bad','seasonId=unknown'])assert.equal((await f.app.handle(request('/api/robots?'+q,'GET',undefined,session))).statusCode,400);
});
test('archive and restore require configured admin subjects, preserve history and prevent edits while archived',async()=>{
    const f=fixture(),member=await f.login(),admin=await f.login('admin-sub'),document=sampleRobot();await f.app.handle(request('/api/robots','POST',{document},{...member,...key()}));
    const path=`/api/robots/${document.id}/archive`,body={archived:true,expectedRevision:1};
    assert.equal((await f.app.handle(request(path,'PATCH',body,member))).statusCode,403);
    assert.equal((await f.app.handle(request(path,'PATCH',body,admin))).statusCode,200);
    assert.equal((await f.app.handle(request(`/api/robots/${document.id}/revisions`,'POST',{document,expectedRevision:1},{...member,...key()}))).statusCode,409);
    assert.equal(JSON.parse((await f.app.handle(request('/api/robots','GET',undefined,member))).body).items.length,0);
    assert.equal((await f.app.handle(request('/api/robots?archived=true','GET',undefined,member))).statusCode,403);
    assert.equal((await f.app.handle(request(path,'PATCH',{archived:false,expectedRevision:1},admin))).statusCode,200);
    assert.equal((await f.app.handle(request(`/api/robots/${document.id}/revisions/1`,'GET',undefined,member))).statusCode,200);
});
test('unexpected storage failures return a redacted 503 and never downgrade authorization',async()=>{
    const f=fixture(),session=await f.login();f.store.get=async()=>{throw Error('SECRET_DATABASE_DETAILS');};
    const result=await f.app.handle(request('/api/robots','GET',undefined,session));assert.equal(result.statusCode,503);assert.ok(!result.body.includes('SECRET_DATABASE_DETAILS'));assert.match(result.headers['cache-control'],/no-store/);
});

test('only the creator can delete a robot, and deleting removes every version for everyone',async()=>{
    const f=fixture(),owner=await f.login(),other=await f.login('other-sub'),admin=await f.login('admin-sub'),document=sampleRobot(),kept=sampleRobot(),path='/api/robots/'+document.id;
    const send=(p:string,method:string,body:unknown,session:Record<string,string>)=>f.app.handle(request(p,method,body,{...session,...key()}));
    for(const d of [document,kept])assert.equal((await send('/api/robots','POST',{document:d},owner)).statusCode,201);
    for(let revision=1;revision<30;revision++)assert.equal((await send(path+'/revisions','POST',{document:{...document,name:'Version '+(revision+1)},expectedRevision:revision},owner)).statusCode,200);
    for(const session of [other,admin])assert.equal((await send(path,'DELETE',undefined,session)).statusCode,403);
    assert.equal((await f.app.handle(request(path,'DELETE',undefined,{cookie:owner.cookie}))).statusCode,403,'the anti-forgery token is required');
    assert.equal((await f.app.handle(request(path,'DELETE'))).statusCode,401);
    assert.equal(JSON.parse((await f.app.handle(request(path,'GET',undefined,other))).body).document.name,'Version 30');
    const gone=await send(path,'DELETE',undefined,owner);assert.equal(gone.statusCode,204);assert.equal(gone.body,'');
    for(const p of [path,path+'/revisions',path+'/revisions/1'])assert.equal((await f.app.handle(request(p,'GET',undefined,owner))).statusCode,404);
    assert.equal([...f.store.rows.values()].filter(r=>r.pk.endsWith('#ROBOT#'+document.id)).length,0);
    assert.deepEqual(JSON.parse((await f.app.handle(request('/api/robots','GET',undefined,other))).body).items.map((r:{id:string})=>r.id),[kept.id]);
    assert.equal((await send(path,'DELETE',undefined,owner)).statusCode,404);
    assert.equal((await send(path+'/revisions','POST',{document,expectedRevision:30},owner)).statusCode,404);
});
test('an interrupted delete leaves a robot that opens and can be deleted again; a competing save wins',async()=>{
    const f=fixture(),session=await f.login(),document=sampleRobot(),path='/api/robots/'+document.id;
    const save=(p:string,body:object)=>f.app.handle(request(p,'POST',body,{...session,...key()})),remove=()=>f.app.handle(request(path,'DELETE',undefined,session));
    await save('/api/robots',{document});await save(path+'/revisions',{document:{...document,name:'Newest'},expectedRevision:1});
    const commit=f.store.transaction.bind(f.store);
    for(const [error,status] of [[Error('timeout'),503],[new Conflict(),409]] as const) {
        f.store.transaction=async()=>{throw error;};assert.equal((await remove()).statusCode,status);
        const open=await f.app.handle(request(path,'GET',undefined,session));assert.equal(open.statusCode,200);assert.equal(JSON.parse(open.body).document.name,'Newest');
    }
    f.store.transaction=commit;
    assert.equal((await save(path+'/revisions',{document,expectedRevision:2})).statusCode,200);
    assert.equal((await remove()).statusCode,204);assert.equal((await f.app.handle(request(path,'GET',undefined,session))).statusCode,404);
});
test('a deleted robot can be saved again from an exported file, even with the same request key',async()=>{
    const f=fixture(),session=await f.login(),document=sampleRobot(),create=request('/api/robots','POST',{document},{...session,...key()});
    assert.equal((await f.app.handle(create)).statusCode,201);
    assert.equal((await f.app.handle(request('/api/robots/'+document.id,'DELETE',undefined,session))).statusCode,204);
    const again=await f.app.handle(create);assert.equal(again.statusCode,201);assert.equal(JSON.parse(again.body).revision,1);
    assert.equal((await f.app.handle(request('/api/robots/'+document.id,'GET',undefined,session))).statusCode,200);
});
test('an archived robot cannot be deleted, and Load more still works after the last robot on a page is deleted',async()=>{
    const f=fixture(),member=await f.login(),admin=await f.login('admin-sub'),docs=[sampleRobot(),sampleRobot(),sampleRobot()];
    for(const document of docs){await f.app.handle(request('/api/robots','POST',{document},{...member,...key()}));await new Promise(done=>setTimeout(done,2));}
    const list=async(q:string)=>JSON.parse((await f.app.handle(request('/api/robots?limit=2'+q,'GET',undefined,member))).body),first=await list('');
    await f.app.handle(request('/api/robots/'+first.items[1].id,'DELETE',undefined,member));
    assert.deepEqual((await list('&cursor='+first.cursor)).items.map((r:{id:string})=>r.id),[docs[0].id]);
    await f.app.handle(request(`/api/robots/${docs[0].id}/archive`,'PATCH',{archived:true,expectedRevision:1},admin));
    assert.equal((await f.app.handle(request('/api/robots/'+docs[0].id,'DELETE',undefined,member))).statusCode,409);
});
test('a robot keeps only its best match, whoever drove it, and saving or archiving never touches it',async()=>{
    const f=fixture(),owner=await f.login(),other=await f.login('other-sub'),admin=await f.login('admin-sub'),document=sampleRobot(),path='/api/robots/'+document.id;
    const post=async(p:string,body:unknown,session:Record<string,string>)=>{const r=await f.app.handle(request(p,'POST',body,{...session,...key()}));return {status:r.statusCode,body:JSON.parse(r.body)};};
    const score=(value:unknown,gear:unknown='R1',session=owner)=>post(path+'/score',{score:value,gear},session);
    const listed=async()=>JSON.parse((await f.app.handle(request('/api/robots','GET',undefined,other))).body).items[0];
    assert.equal((await score(5)).status,404,'only saved robots can have one');
    await post('/api/robots',{document},owner);const updated=(await listed()).updated;
    assert.deepEqual((await score(0)).body,{record:false},'zero is not a high score');
    assert.deepEqual((await score(12)).body,{record:true,highScore:12,highScoreBy:'Member',highScoreGear:'R1'});
    for(const lower of [11,12])assert.deepEqual((await score(lower,'R2',other)).body,{record:false,highScore:12,highScoreBy:'Member',highScoreGear:'R1'});
    assert.equal((await score(30,'R3',other)).body.record,true);
    const row=await listed();assert.equal(row.highScore,30);assert.equal(row.highScoreGear,'R3');assert.equal(row.updated,updated,'a match is not an edit');
    const saved=await post(path+'/revisions',{document:{...document,name:'Renamed'},expectedRevision:1},owner);assert.equal(saved.status,200);
    const revised=await listed();assert.equal(revised.name,'Renamed');assert.equal(revised.revision,2);assert.equal(revised.highScore,30);assert.equal(revised.createdBy,'member-sub');
    for(const archived of [true,false]) {
        assert.equal((await f.app.handle(request(path+'/archive','PATCH',{archived,expectedRevision:2},admin))).statusCode,200);
        assert.equal((await score(archived?99:30)).body.record,false);
    }
    assert.equal((await listed()).highScore,30);
    for(const [value,gear] of [[-1,'R1'],[1.5,'R1'],['40','R1'],[1e9,'R1'],[40,'R4'],[40,null]])assert.equal((await score(value,gear)).status,400);
    assert.equal((await f.app.handle(request(path+'/score','POST',{score:99,gear:'R1'},{cookie:owner.cookie}))).statusCode,403,'the anti-forgery token is required');
    assert.equal((await f.app.handle(request(path+'/score','POST',{score:99,gear:'R1'}))).statusCode,401);
});
test('matches that finish together, or during a save, leave the best score on the newest revision',async()=>{
    const f=fixture(),session=await f.login(),document=sampleRobot(),path='/api/robots/'+document.id;
    const post=(p:string,body:unknown)=>f.app.handle(request(p,'POST',body,{...session,...key()}));
    await post('/api/robots',{document});
    const [saved,...scored]=await Promise.all([post(path+'/revisions',{document:{...document,name:'Newest'},expectedRevision:1}),...[7,21,14].map(score=>post(path+'/score',{score,gear:'R2'}))]);
    assert.equal(saved.statusCode,200);for(const r of scored)assert.equal(r.statusCode,200);
    const {metadata}=JSON.parse((await f.app.handle(request(path,'GET',undefined,session))).body);
    assert.equal(metadata.highScore,21);assert.equal(metadata.name,'Newest');assert.equal(metadata.revision,2);
    // A better score, or a delete, that lands between the check and the write wins.
    const commit=f.store.transaction.bind(f.store);
    f.store.transaction=async writes=>{f.store.transaction=commit;await post(path+'/score',{score:50,gear:'R3'});await commit(writes);};
    assert.deepEqual(JSON.parse((await post(path+'/score',{score:40,gear:'R1'})).body),{record:false,highScore:50,highScoreBy:'Member',highScoreGear:'R3'});
    f.store.transaction=async writes=>{f.store.transaction=commit;await f.app.handle(request(path,'DELETE',undefined,session));await commit(writes);};
    assert.equal((await post(path+'/score',{score:60,gear:'R1'})).statusCode,404);
    assert.equal((await f.app.handle(request(path,'GET',undefined,session))).statusCode,404,'a late score does not bring a deleted robot back');
});
