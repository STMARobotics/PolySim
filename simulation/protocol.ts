import type { RobotDocument, Vec3 } from '../contracts/model';
import type { Token, EdgeMetric } from './graph';
import type { AllianceScores, Entrant } from '../contracts/match';
/** One robot in a match, as every player sees it. */
export interface RobotFrame {
    pose: {x: number; y: number; yaw: number};
    subsystems: import('./states').ActiveGeometry[];
    // Pieces stored in each subsystem.
    fills: Record<string, number>;
    pickups: number;
    scored: number;
    // Heading the drivetrain is turning to while it aims itself.
    aim?: number;
    // The newest network input in use and the ticks it has been applied for.
    ack: number;
    age: number;
}
export interface Controls {
    x: number;
    y: number;
    turn: number;
    held: string[];
}
export interface InputFrame {
    tick: number;
    controls: Controls;
}
// Physics thread health over the last few seconds, in milliseconds.
export interface PhysicsTiming {
    thread: 'worker' | 'page';
    tickMean: number;
    tickMax: number;
    // Longest time the thread was not given a chance to run.
    stallMax: number;
    loose: number;
}
export interface Snapshot {
    timing?: PhysicsTiming;
    fieldInventory?: {element:string;pieces:{id:string;type:string}[]}[];
    subsystems?: import('./states').ActiveGeometry[];
    tick: number;
    running: boolean;
    pose: {
        x: number;
        y: number;
        yaw: number;
    };
    pieces: {
        type?: string;
        id: string;
        position: Vec3;
        rotation: [
            number,
            number,
            number,
            number
        ];
    }[];
    tokens: Token[];
    edgeMetrics: Record<string, EdgeMetric>;
    score: number;
    pickups: number;
    releases: number;
    scored: number;
    escaped: string[];
    cycles: number[];
    log: string[];
    blocked: string[];
    recording: InputFrame[];
    recordingOffset?: number;
    slow: boolean;
    /** Missing from runs saved before every run had it. */
    scores?: AllianceScores;
    // Matches with several robots only.
    robots?: RobotFrame[];
    fills?: Record<string, number>;
}
export type ToWorker = {
    type: 'init';
    document: RobotDocument;
    replay?: InputFrame[];
    endTick?: number;
    entrants?: Entrant[];
} | {
    type: 'play' | 'pause' | 'step' | 'reset';
} | {
    type: 'controls';
    controls: Controls;
    // Which robot in a match, and the sender's own numbering for its input.
    robot?: number;
    seq?: number;
};
export type FromWorker = {
    type: 'snapshot';
    snapshot: Snapshot;
} | {
    type: 'ready';
} | {
    type: 'error';
    message: string;
};
