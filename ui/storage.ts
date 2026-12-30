import { parseDocument, type RobotDocument } from '../contracts/model';
import type { Gear } from '../contracts/drivetrain';
import { noteHighScore, type HighScore } from './high-scores';
import type { Snapshot } from '../simulation/protocol';
export interface SavedRobot extends HighScore {
    document: RobotDocument;
    updated: string;
}
export interface SavedRun {
    id: string;
    name: string;
    created: string;
    document: RobotDocument;
    snapshot: Snapshot;
    replay: boolean;
    /** The gear it was driven with. Older runs used the robot's own. */
    gear?: Gear;
    engine: string;
    season: string;
}
let ROBOTS = 'polysim.robots.v2', DRAFT = 'polysim.draft.v2', UNSAVED = 'polysim.unsaved.v2', RUNS = 'polysim.runs.v2';
let BASE = 'polysim';
export function scopeStorage(subject?: string) {
    BASE=subject?`polysim.user.${subject}`:'polysim.signed-out';
    ROBOTS=BASE+'.robots.v2';DRAFT=BASE+'.draft.v2';UNSAVED=BASE+'.unsaved.v2';RUNS=BASE+'.runs.v2';
    try {
        const previous=localStorage.getItem('polysim.active-user');
        if(previous && previous!==subject)for(const key of ['robots','draft','unsaved','runs','cloud-revisions'])localStorage.removeItem(`polysim.user.${previous}.${key}.v2`);
        if(subject)localStorage.setItem('polysim.active-user',subject);else localStorage.removeItem('polysim.active-user');
    } catch {/* Shared saves still work when browser recovery storage is unavailable. */}
}
export function clearScopedStorage() {try {for(const key of [ROBOTS,DRAFT,UNSAVED,RUNS,BASE+'.cloud-revisions.v2'])localStorage.removeItem(key);localStorage.removeItem('polysim.active-user');}catch {/* No recovery data can be read while storage is blocked. */}}
export function readCloudRevisions():Record<string,number> {try {return JSON.parse(localStorage.getItem(BASE+'.cloud-revisions.v2') ?? '{}');}catch{return {};}}
export function writeCloudRevision(id:string,revision:number) {localStorage.setItem(BASE+'.cloud-revisions.v2',JSON.stringify({...readCloudRevisions(),[id]:revision}));}
export function removeCloudRevision(id:string) {const {[id]:_,...rest}=readCloudRevisions();localStorage.setItem(BASE+'.cloud-revisions.v2',JSON.stringify(rest));}
export function readRobots(): SavedRobot[] {
    try {
        return JSON.parse(localStorage.getItem(ROBOTS) ?? '[]').map((r: SavedRobot) => ({ ...r, document: parseDocument(r.document) }));
    }
    catch {
        return [];
    }
}
export function saveRobot(document: RobotDocument) {
    const robots = readRobots();
    const i = robots.findIndex(r => r.document.id === document.id);
    const r = { ...robots[i], document, updated: new Date().toISOString() };
    if (i < 0)
        robots.push(r);
    else
        robots[i] = r;
    localStorage.setItem(ROBOTS, JSON.stringify(robots));
}
export function removeRobot(id: string) { localStorage.setItem(ROBOTS, JSON.stringify(JSON.parse(localStorage.getItem(ROBOTS) ?? '[]').filter((r: SavedRobot) => r.document.id !== id))); }
/** Keeps a finished match only if it beats the robot's high score, like the server does for shared robots. */
export function saveHighScore(id: string, highScore: number, highScoreGear: Gear) {
    const robots = readRobots(), robot = robots.find(r => r.document.id === id);
    if (!robot || highScore <= (robot.highScore ?? 0)) return false;
    Object.assign(robot, { highScore, highScoreBy: 'You', highScoreGear });
    localStorage.setItem(ROBOTS, JSON.stringify(robots));
    noteHighScore(id, robot);
    return true;
}
/** Also remembers whether the draft has changes that are not saved, for after a reload. */
export function saveDraft(document: RobotDocument, unsaved = false) {
    localStorage.setItem(DRAFT, JSON.stringify(document));
    if (unsaved) localStorage.setItem(UNSAVED, document.id);
    else localStorage.removeItem(UNSAVED);
}
export function draftUnsaved(id: string) { try { return localStorage.getItem(UNSAVED) === id; } catch { return false; } }
export function readDraft(): RobotDocument | undefined {
    try {
        const raw = localStorage.getItem(DRAFT);
        return raw ? parseDocument(JSON.parse(raw)) : undefined;
    }
    catch {
        return undefined;
    }
}
export function readRuns(): SavedRun[] {
    try {
        return JSON.parse(localStorage.getItem(RUNS) ?? '[]');
    }
    catch {
        return [];
    }
}
export function saveRun(run: SavedRun) { const runs = readRuns().filter(r => r.id !== run.id); runs.unshift(run); localStorage.setItem(RUNS, JSON.stringify(runs.slice(0, 12))); }
export function download(name: string, content: string, type = 'application/json') { const url = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
