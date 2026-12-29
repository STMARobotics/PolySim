import type {RobotDocument} from './model';
export type Alliance='blue'|'red';
export type Station=1|2|3;
export interface Seat {alliance:Alliance;station:Station}
export const SEATS:readonly Seat[]=([1,2,3] as const).flatMap(station=>(['blue','red'] as const).map(alliance=>({alliance,station})));
export const sameSeat=(a?:Seat,b?:Seat)=>!!a&&!!b&&a.alliance===b.alliance&&a.station===b.station;
export interface Entrant extends Seat {name:string;document:RobotDocument}
export interface AllianceScores {blue:number;red:number}
/** Seasons name alliance-owned scoring elements "blue:…" and "red:…". */
export const allianceOf=(id:string):Alliance|undefined=>id.startsWith('blue:')?'blue':id.startsWith('red:')?'red':undefined;
