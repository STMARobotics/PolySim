import test from 'node:test';
import assert from 'node:assert/strict';
import { RenderFrames, blendYaw } from '../ui/render-frames';
import type { Snapshot } from '../simulation/protocol';
const frame = (tick: number, running = true): Snapshot => ({tick, running, pose:{x:tick,y:0,yaw:0},pieces:[{id:'ball',position:[tick,0,1],rotation:[0,0,0,1]}],tokens:[],edgeMetrics:{},score:0,pickups:0,releases:0,scored:0,escaped:[],cycles:[],log:[],blocked:[],recording:[],slow:false});

const position = (frames: RenderFrames) => frames.previous!.pose.x + (frames.current!.pose.x - frames.previous!.pose.x) * frames.alpha;
// Displays 60 frames per second from snapshots that arrive at the given times; x advances one unit per tick.
function play(arrivals: {at: number; tick: number; slow?: boolean}[], until: number) {
    const frames = new RenderFrames(), steps: number[] = [];
    let next = 0, last = 0;
    for (let now = 0; now < until; now += 1000 / 60) {
        while (next < arrivals.length && arrivals[next].at <= now) { const a = arrivals[next++]; frames.push({...frame(a.tick), slow: !!a.slow}, a.at); }
        frames.advance(now);
        const x = position(frames);
        if (now > 500) steps.push(x - last);
        last = x;
    }
    return steps;
}

test('uneven snapshot arrival and coverage still produce even motion on every display frame', () => {
    // Coverage varies by a tick or more while arrivals wander by several milliseconds.
    const jitter = [0, 6, -4, 9, 2, -6, 11, 1], arrivals = [];
    for (let i = 0; i < 180; i++) { const at = i * 16 + jitter[i % jitter.length]; arrivals.push({at, tick: Math.max(0, Math.floor((at - (i % 3) * 4) * .12))}); }
    const steps = play(arrivals, 2800);
    assert.ok(Math.min(...steps) > 1.6 && Math.max(...steps) < 2.4, `2 ticks per frame expected, got ${Math.min(...steps)} to ${Math.max(...steps)}`);
});

test('a run at half speed plays back slowly without freezing between snapshots', () => {
    const steps = play(Array.from({length: 180}, (_, i) => ({at: i * 16, tick: Math.round(i * 16 * .06), slow: true})), 2800);
    assert.ok(Math.min(...steps) > .5 && Math.max(...steps) < 1.6, `1 tick per frame expected, got ${Math.min(...steps)} to ${Math.max(...steps)}`);
});

test('playback trails the newest snapshot, never runs backwards and stops at its pose', () => {
    const frames = new RenderFrames();
    frames.push(frame(0), 0); frames.push(frame(12), 100);
    frames.advance(100); const x = position(frames); assert.ok(x > 0 && x < 12);
    assert.equal(frames.previousPieces.get('ball')!.position[0], 0);
    frames.advance(90); assert.equal(position(frames), x);
    frames.advance(1000); assert.equal(position(frames), 12);
});

test('pause/reset snapshots snap to their exact pose and clear interpolation history', () => {
    const frames = new RenderFrames();
    frames.push(frame(0),0); frames.push(frame(4),33); frames.advance(33); frames.push(frame(8,false),40);
    frames.advance(41); assert.equal(frames.alpha,1); assert.equal(frames.previous!.pose.x,8);
    frames.push(frame(0),120); frames.advance(120);
    assert.equal(frames.alpha,1); assert.equal(frames.previous!.pose.x,0);
    assert.deepEqual(Object.keys(frames.current!).sort(),['pieces','pose','subsystems','tick']);
    frames.clear(); assert.equal(frames.current,undefined); assert.equal(frames.previousPieces.size,0);
});

test('rotation interpolation takes the short route across the ±180 degree boundary', () => {
    const d=Math.PI/180, middle=blendYaw(179*d,-179*d,.5);
    assert.ok(Math.abs(middle-Math.PI)<1e-10);
    assert.ok(Math.abs(blendYaw(0,Math.PI/2,.5)-Math.PI/4)<1e-10);
});
