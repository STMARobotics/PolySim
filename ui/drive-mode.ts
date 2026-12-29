import {DT} from '../contracts/model';

export type DriveMode='practice'|'match'|'multiplayer';
export const matchTicks=Math.round(150/DT);
export const runTicks=(mode:DriveMode)=>mode==='practice'?Number.MAX_SAFE_INTEGER:matchTicks;

export const COUNTDOWN_SECONDS=3;
/** Counts 3, 2, 1 once a second, then calls done. Cancelling or restarting drops the earlier count. */
export class Countdown {
    remaining=0;
    private timer?:ReturnType<typeof setTimeout>;
    constructor(private changed:()=>void) {}
    get active(){return this.remaining>0;}
    start(done:()=>void,seconds=COUNTDOWN_SECONDS) {
        clearTimeout(this.timer);
        this.remaining=seconds;
        const next=()=>{
            this.remaining--;
            if(this.remaining>0)this.timer=setTimeout(next,1000);
            this.changed();
            if(!this.remaining)done();
        };
        this.timer=setTimeout(next,1000);
        this.changed();
    }
    cancel() {
        clearTimeout(this.timer);
        if(!this.active)return;
        this.remaining=0;
        this.changed();
    }
}

export function matchClock(tick:number){
    const seconds=Math.ceil(Math.max(0,matchTicks-tick)*DT);
    return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
