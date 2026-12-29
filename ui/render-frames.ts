import { DT,type RobotDocument,type Subsystem,type Vec3 } from '../contracts/model';
import {DEFAULT_TARGETING_FREEDOM,isTurretMode} from '../contracts/targeting';
import type { Snapshot } from '../simulation/protocol';
type Frame = Pick<Snapshot, 'tick' | 'pose' | 'pieces' | 'subsystems' | 'robots'>;
// Playback runs this far behind the newest snapshot: a 16 ms publish interval plus jitter.
export const PLAYBACK_DELAY = 40;
const time = (frame: Frame) => frame.tick * DT * 1000;
// Snapshots arrive unevenly and cover uneven amounts of simulated time. A steady
// clock plays them back in simulated time, so arrival jitter never changes speed.
export class RenderFrames {
    previous?: Frame;
    current?: Frame;
    alpha = 1;
    // Updates from another computer arrive further apart and less evenly than local ones.
    delay = PLAYBACK_DELAY;
    previousPieces = new Map<string, Snapshot['pieces'][number]>();
    private queue: Frame[] = [];
    private offset?: number;
    private playhead = 0;
    private advanced = 0;
    clear() { this.queue = []; this.previous = this.current = undefined; this.previousPieces.clear(); this.offset = undefined; this.alpha = 1; }
    push(s: Snapshot, now: number) {
        const frame: Frame = {tick: s.tick, pose: s.pose, pieces: s.pieces,subsystems:s.subsystems,...(s.robots?{robots:s.robots}:{})};
        const latest = this.queue.at(-1);
        if (latest && s.running && s.tick === latest.tick) return;
        if (!latest || !s.running || s.tick < latest.tick) {
            this.queue = [frame];
            this.playhead = time(frame);
            this.advanced = now;
            this.offset = undefined;
            this.select();
            return;
        }
        this.queue.push(frame);
        // Display time minus simulated time. It is constant at full speed and grows while the run is slowed.
        const sample = now - time(frame), error = this.offset === undefined ? 0 : sample - this.offset;
        this.offset = this.offset === undefined || Math.abs(error) > 150 ? sample : this.offset + error * (s.slow ? .5 : .05);
    }
    advance(now: number) {
        const latest = this.queue.at(-1), elapsed = Math.max(0, now - this.advanced);
        this.advanced = Math.max(this.advanced, now);
        if (!latest || this.offset === undefined) return;
        // Steer by adjusting speed slightly rather than jumping; only a long stall skips ahead.
        const error = now - this.offset - this.delay - (this.playhead + elapsed);
        const step = error > 250 ? elapsed + error : elapsed * Math.max(0, Math.min(1.5, 1 + error / 60));
        this.playhead = Math.min(this.playhead + step, time(latest));
        while (this.queue.length > 2 && time(this.queue[1]) <= this.playhead) this.queue.shift();
        this.select();
    }
    private select() {
        const previous = this.queue[0], current = this.queue[1] ?? previous;
        if (previous !== this.previous) this.previousPieces = new Map(previous.pieces.map(p => [p.id, p]));
        this.previous = previous;
        this.current = current;
        this.alpha = current === previous ? 1 : Math.max(0, Math.min(1, (this.playhead - time(previous)) / (time(current) - time(previous))));
    }
}
export function blendYaw(a: number, b: number, alpha: number) {
    return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * alpha;
}

export function blendSubsystemYaw(a:number,b:number,alpha:number,sub?:Subsystem,stateId?:string) {
    // A bounded turret must travel inside its allowed interval, even across ±180°.
    const state=sub?.states?.find(t=>t.id===stateId);
    return isTurretMode(state?.targetingMode??sub?.targetingMode) && (state?.targetingFreedom??sub?.targetingFreedom ?? DEFAULT_TARGETING_FREEDOM)<2*Math.PI ? a+(b-a)*alpha : blendYaw(a,b,alpha);
}

/** Mechanism geometry part-way between two updates. */
export function blendParts(previous:Snapshot['subsystems'],current:NonNullable<Snapshot['subsystems']>,alpha:number,document?:RobotDocument) {
    return current.map(g=>{
        const from=previous?.find(s=>s.id===g.id) ?? g;
        return {...g,position:g.position.map((v,i)=>from.position[i]+(v-from.position[i])*alpha) as Vec3,size:g.size.map((v,i)=>from.size[i]+(v-from.size[i])*alpha) as Vec3,yaw:blendSubsystemYaw(from.yaw,g.yaw,alpha,document?.subsystems.find(s=>s.id===g.id),g.stateId),pitch:blendYaw(from.pitch,g.pitch,alpha),roll:blendYaw(from.roll,g.roll,alpha)};
    });
}
