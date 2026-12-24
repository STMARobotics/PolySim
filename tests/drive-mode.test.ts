import test from 'node:test';
import assert from 'node:assert/strict';
import {DT} from '../contracts/model';
import {matchClock,matchTicks,runTicks} from '../ui/drive-mode';

test('Match counts simulation time down to zero and Practice has no match deadline',()=>{
    assert.equal(runTicks('match')*DT,150);
    assert.equal(matchClock(0),'2:30');
    assert.equal(matchClock(Math.round(90/DT)),'1:00');
    assert.equal(matchClock(matchTicks-1),'0:01');
    assert.equal(matchClock(matchTicks),'0:00');
    assert.equal(matchClock(matchTicks+1),'0:00');
    assert.equal(runTicks('practice'),Number.MAX_SAFE_INTEGER);
});
