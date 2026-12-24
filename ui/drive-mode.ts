import {DT} from '../contracts/model';

export type DriveMode='practice'|'match';
export const matchTicks=Math.round(150/DT);
export const runTicks=(mode:DriveMode)=>mode==='match'?matchTicks:Number.MAX_SAFE_INTEGER;

export function matchClock(tick:number){
    const seconds=Math.ceil(Math.max(0,matchTicks-tick)*DT);
    return Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
