import test from 'node:test';
import assert from 'node:assert/strict';
import {DT} from '../contracts/model';
import {Countdown,matchClock,matchTicks,runTicks} from '../ui/drive-mode';

test('Match counts simulation time down to zero and Practice has no match deadline',()=>{
    assert.equal(runTicks('match')*DT,150);
    assert.equal(matchClock(0),'2:30');
    assert.equal(matchClock(Math.round(90/DT)),'1:00');
    assert.equal(matchClock(matchTicks-1),'0:01');
    assert.equal(matchClock(matchTicks),'0:00');
    assert.equal(matchClock(matchTicks+1),'0:00');
    assert.equal(runTicks('practice'),Number.MAX_SAFE_INTEGER);
});

test('the match countdown shows 3, 2, 1 for a second each and then starts once',context=>{
    context.mock.timers.enable({apis:['setTimeout']});
    const shown:number[]=[];let starts=0;const countdown=new Countdown(()=>shown.push(countdown.remaining));
    countdown.start(()=>{assert.equal(countdown.active,false);starts++;});
    assert.deepEqual(shown,[3]);assert.ok(countdown.active);
    context.mock.timers.tick(999);assert.deepEqual(shown,[3]);
    context.mock.timers.tick(1);assert.deepEqual(shown,[3,2]);
    context.mock.timers.tick(1000);assert.deepEqual(shown,[3,2,1]);
    context.mock.timers.tick(999);assert.equal(starts,0);
    context.mock.timers.tick(1);assert.deepEqual(shown,[3,2,1,0]);assert.equal(starts,1);
    context.mock.timers.tick(5000);assert.equal(starts,1);
});

test('a cancelled countdown never starts the match, and starting again counts from 3 once',context=>{
    context.mock.timers.enable({apis:['setTimeout']});
    const pass=(ms:number)=>{for(;ms>0;ms-=100)context.mock.timers.tick(Math.min(100,ms));};
    const shown:number[]=[];let started='';const countdown=new Countdown(()=>shown.push(countdown.remaining));
    countdown.cancel();assert.deepEqual(shown,[]);
    countdown.start(()=>(started+='first'));pass(1500);countdown.cancel();
    assert.equal(countdown.active,false);pass(5000);assert.equal(started,'');
    countdown.start(()=>(started+='second'));pass(500);countdown.start(()=>(started+='third'));
    pass(2999);assert.equal(started,'');pass(1);assert.equal(started,'third');
});
