import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {RAPIER,Simulation} from '../../simulation/runtime';
import {createSeasonRobot,seasonFor} from '../../seasons/registry';
import {SEATS,type Entrant} from '../../contracts/match';
import {MatchCodec} from '../../simulation/match-frames';
import {createSimulationHost} from '../../simulation/host';
import {ClientSession,HostSession,matchRobot,type Link,type SessionHooks} from '../../ui/match-session';
import type {Controls,Snapshot} from '../../simulation/protocol';
const still:Controls={x:0,y:0,turn:0,held:[]},season=seasonFor('reefscape-2025');
const robot=()=>matchRobot(createSeasonRobot('reefscape-2025'));
const entrants=():Entrant[]=>SEATS.map((seat,i)=>({...seat,name:'Driver '+i,document:robot()}));
const match=(teams=entrants())=>new Simulation(teams[0].document,undefined,teams);
before(()=>RAPIER.init());

test('six robots start at their own walls, drive independently and collide',()=>{
    const sim=match(),starts=sim.robots.map(r=>r.pose());
    SEATS.forEach((seat,i)=>assert.equal(Math.sign(starts[i].x),seat.alliance==='blue'?-1:1));
    assert.equal(sim.field.releases(400,sim.robots.map(r=>({...r.pose(),alliance:r.alliance}))).length,0,'nobody is fed while waiting at the start');
    const inputs=SEATS.map((_,i)=>i===2?{...still,x:1}:still);
    for(let i=0;i<60;i++)sim.step(inputs[0],inputs);
    sim.robots.forEach((r,i)=>assert.equal(r.pose().x>starts[i].x+.2,i===2,'only the robot being driven moves: '+i));
    // Push two robots of one alliance together along their wall.
    const crash=match(),a=crash.robots[0],b=crash.robots[2],apart=()=>Math.abs(a.pose().y-b.pose().y);
    for(let i=0;i<240;i++)crash.step({...still,y:Math.sign(b.pose().y-a.pose().y)},[]);
    assert.ok(apart()>.6,'robots cannot pass through each other: '+apart());
});
test('points go to the goal alliance and only help the robot that scored for its own side',()=>{
    const sim=match(),goal=season.defaults.scoringElements.find(g=>g.id==='red:net')!,red=sim.robots.find(r=>r.alliance==='red')!,blue=sim.robots[0];
    const drop=(id:string,by:typeof red)=>{(sim as any).launchedBy.set(id,by);(sim as any).spawn(id,[goal.position[0],goal.position[1],goal.position[2]+.45],[0,0,-1],[0,0,0],'algae');};
    drop('one',red);for(let i=0;i<90;i++)sim.step();
    assert.deepEqual(sim.scores,{blue:0,red:goal.points});assert.equal(red.scored,1);
    drop('two',blue);for(let i=0;i<90;i++)sim.step();
    assert.equal(sim.scores.red,goal.points*2);assert.equal(blue.scored,0);
});
test('human players feed only their own alliance',()=>{
    const sim=match(),station=season.defaults.sources.find(s=>s.position[0]>0)!,near={x:station.position[0],y:station.position[1]};
    assert.equal(sim.field.releases(500,[{...near,alliance:'blue'}]).length,0);
    assert.deepEqual(sim.field.releases(500,[{...near,alliance:'red'}]).map(s=>s.id),[station.id]);
});
test('a packed update keeps what players see to within a millimetre and stays small',()=>{
    const teams=entrants(),sim=match(teams),codec=new MatchCodec(teams.map(e=>e.document),season),remote=new MatchCodec(teams.map(e=>e.document),season);
    for(let i=0;i<200;i++)sim.step({x:.5,y:.3,turn:1,held:['i']},SEATS.map(()=>({x:.4,y:-.2,turn:-1,held:['i','j']})));
    const frame=codec.frame(sim.snapshot(true),7),packet=codec.encode(frame),back=remote.decode(packet);
    assert.ok(packet.byteLength<2500,'bytes '+packet.byteLength);
    assert.equal(back.match,7);assert.equal(back.tick,200);assert.equal(back.running,true);assert.deepEqual(back.goals,frame.goals);
    frame.robots.forEach((r,i)=>{
        assert.ok(Math.hypot(r.pose.x-back.robots[i].pose.x,r.pose.y-back.robots[i].pose.y)<.001);
        assert.deepEqual(r.subsystems.map(s=>s.stateId),back.robots[i].subsystems.map(s=>s.stateId));
        r.subsystems.forEach((s,j)=>assert.ok(Math.abs(s.yaw-back.robots[i].subsystems[j].yaw)<.001));
    });
    frame.pieces.forEach((p,i)=>{assert.equal(p.type,back.pieces[i].type);p.position.forEach((n,axis)=>assert.ok(Math.abs(n-back.pieces[i].position[axis])<.0011));});
    assert.deepEqual(remote.decode(codec.encode(frame)).pieces.map(p=>p.id),back.pieces.map(p=>p.id),'pieces keep their identity between updates');
});

const wait=(ms:number)=>new Promise(r=>setTimeout(r,ms));
/** Two ends of a connection with 40–55 ms each way, losing 5% of fast updates. */
function wire():[Link,Link] {
    let closed=false,n=0;
    const ends:Link[]=[0,1].map(i=>({
        send:m=>{const text=JSON.stringify(m);setTimeout(()=>{if(!closed)ends[1-i].onMessage?.(JSON.parse(text));},45);},
        sendState:d=>{if(++n%20)setTimeout(()=>{if(!closed)ends[1-i].onState?.(d);},40+n%16);},
        close:()=>{if(closed)return;closed=true;setTimeout(()=>ends.forEach(e=>e.onClose?.()),10);},
    }));
    return ends as [Link,Link];
}
function player() {
    const seen={views:[] as Snapshot[],counts:[] as number[],ended:[] as (string|undefined)[],begun:0};
    const hooks:SessionHooks={changed(){},begin(){seen.begun++;},view(s){seen.views.push(s);},count(n){seen.counts.push(n);},ended(r){seen.ended.push(r);}};
    return {seen,hooks};
}
const until=async(ok:()=>boolean,what:string,limit=8000)=>{for(const end=performance.now()+limit;!ok();await wait(10))assert.ok(performance.now()<end,'timed out: '+what);};

test('a guest joins, picks a seat, drives without lag and sees the final score',async()=>{
    const h=player(),g=player();
    let host:HostSession;
    const physics=createSimulationHost(m=>{host.fromWorker(structuredClone(m));});
    host=new HostSession('Hana',createSeasonRobot('reefscape-2025'),h.hooks,m=>void physics.handle(structuredClone(m)));
    const [near,far]=wire();host.add(near,'guest','Gus');
    const guest=new ClientSession(far,createSeasonRobot('reefscape-2025'),g.hooks);
    try {
        await until(()=>host.canStart&&guest.players.length===2,'lobby');
        assert.deepEqual(guest.seat,{alliance:'red',station:1},'new players even out the alliances');
        guest.takeSeat({alliance:'blue',station:1});guest.takeSeat({alliance:'blue',station:3});
        await until(()=>guest.seat?.alliance==='blue','seat change');
        assert.deepEqual(guest.seat,{alliance:'blue',station:3},'a taken seat is refused and a free one is given');
        host.start();
        await until(()=>g.seen.counts.includes(3)&&host.phase==='countdown','countdown');
        assert.equal(guest.inMatch,true);
        await until(()=>host.phase==='playing'&&g.seen.views.some(v=>v.running),'start');
        assert.deepEqual(g.seen.counts,[3,2,1,0]);
        const first=guest.drive(performance.now(),still)!;
        let worst=0,jump=0,last=first,moved=0,answered=Infinity;
        const began=performance.now();
        while(performance.now()-began<2500) {
            const t=performance.now()-began,input={...still,x:t<700?1:t<1400?-1:0,turn:t>1500&&t<2000?1:0};
            const at=guest.drive(performance.now(),input)!;
            if(moved===0&&Math.abs(at.x-first.x)>.005){moved=1;answered=t;}
            jump=Math.max(jump,Math.hypot(at.x-last.x,at.y-last.y));last=at;
            await wait(8);
        }
        await wait(400);for(let i=0;i<20;i++){last=guest.drive(performance.now(),still)!;await wait(10);}
        const truth=g.seen.views.at(-1)!;
        worst=Math.hypot(last.x-truth.pose.x,last.y-truth.pose.y);
        assert.ok(answered<100,'the robot answers before the host could reply over a 90 ms round trip: '+answered);
        assert.ok(Math.abs(truth.pose.x-first.x)>.05||Math.abs(truth.pose.yaw)>.5,'the host really drove the guest robot');
        assert.ok(worst<.06,'prediction settles on the host: '+worst);
        assert.ok(jump<.35,'the robot never jumps: '+jump);
        host.endEarly();
        await until(()=>guest.phase==='final','final');
        assert.deepEqual(guest.result!.robots.map(r=>r.name),['Hana','Gus']);
        host.stop();await until(()=>guest.phase==='lobby'&&g.seen.ended.length===1,'back to lobby');
        // A second match must not be confused by input or updates left over from the first.
        host.start();await until(()=>guest.phase==='playing'&&g.seen.views.at(-1)!.running,'rematch',9000);
        assert.ok(g.seen.views.at(-1)!.tick<600);
        far.close();await until(()=>host.players.length===1,'guest left');
        assert.equal(host.phase,'playing','the match carries on without them');
    } finally {host.leave();guest.leave();physics.dispose();}
});
test('a full match turns away a seventh player and guests hear when the host closes',async()=>{
    const h=player(),host=new HostSession('Hana',createSeasonRobot('reefscape-2025'),h.hooks,()=>{});
    const guests=Array.from({length:6},(_,i)=>{const [near,far]=wire(),p=player();host.add(near,'g'+i,'G'+i);return {p,session:new ClientSession(far,createSeasonRobot('reefscape-2025'),p.hooks)};});
    await until(()=>host.canStart,'five guests ready');
    assert.equal(host.players.length,6);assert.equal(new Set(host.players.map(p=>p.seat!.alliance+p.seat!.station)).size,6);
    await until(()=>guests[5].p.seen.ended.length>0,'refusal');assert.match(guests[5].p.seen.ended[0]!,/full/);
    host.leave();await until(()=>guests[0].p.seen.ended.length>0,'close');assert.match(guests[0].p.seen.ended[0]!,/closed/);
});
test('robots from another season cannot enter',()=>assert.throws(()=>matchRobot(createSeasonRobot('practice-balls')),/REEFSCAPE/));
