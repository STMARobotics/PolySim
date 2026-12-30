import type { RobotDocument } from '../contracts/model';
import type {Gear} from '../contracts/drivetrain';
import {forgetHighScore,noteHighScore,type HighScore} from './high-scores';
import { parseDocument } from '../contracts/model';
import {ANY_STATE} from '../contracts/states';
import {DEFAULT_TARGETING_FREEDOM} from '../contracts/targeting';
import {pieceTypesFor} from '../seasons/registry';
export interface Identity {user:{sub:string;email:string;name:string;role:'member'|'admin'};csrfToken:string;expiresAt:string}
export interface RobotSummary extends HighScore {/** Saved but not posted: only its creator can see it. */private?:boolean;id:string;name:string;revision:number;seasonId:string;updated:string;createdBy:string;creatorName?:string;subsystems:number;connections:number;runnable:boolean}
export class ApiError extends Error {constructor(public status:number,public code:string,message:string,public details?:unknown) {super(message);}}
let identity: Identity|undefined;
let supportsPiecePhysics=false;
let supportsSeasonField=false;
let supportsTypedPieces=false;
let supportsStates=false;
let supportsNotPressed=false;
let supportsAutomatic=false;
let supportsAnyState=false;
let supportsCapacities=false;
let supportsStateTargeting=false;
let supportsTargeting=false;
let supportsGraphRoutes=false;
let supportsGraphLabels=false;
let supportsGamepad=false;
export const cloudEnabled=()=>!!identity;
export const signedInUser=()=>identity?.user;
export function configureCloud(session: Identity) {identity=session;supportsCapacities=false;supportsStateTargeting=false;supportsPiecePhysics=false;supportsSeasonField=false;supportsTypedPieces=false;supportsStates=false;supportsNotPressed=false;supportsAutomatic=false;supportsAnyState=false;supportsTargeting=false;supportsGraphRoutes=false;supportsGraphLabels=false;supportsGamepad=false;}
export async function api<T>(path: string, options: RequestInit={}):Promise<T> {
    if(!identity)throw Error('Sign in required');
    const result=await fetch('/api'+path,{...options,credentials:'same-origin',cache:'no-store',headers:{...(options.body?{'content-type':'application/json'}:{}),...((options.method??'GET')!=='GET'?{'x-csrf-token':identity.csrfToken}:{}),...options.headers}});
    if(result.status===401) {window.dispatchEvent(new Event('polysim:session-expired'));throw new ApiError(401,'UNAUTHENTICATED','Your session expired. Sign in again.');}
    if(!result.ok) {const data=await result.json().catch(()=>({}));throw new ApiError(result.status,data.error?.code ?? 'UNAVAILABLE',data.error?.message ?? 'Service unavailable. Your local draft is preserved.',data.error?.details);}
    return result.status===204?undefined as T:result.json();
}
// The shared list can still include a robot for a moment after it is deleted.
const deleted=new Set<string>();
// Posting cannot be undone, so once seen it stays true even if a list lags behind.
const posted=new Set<string>();
export const isPosted=(id:string)=>posted.has(id);
const note=(r:RobotSummary)=>{noteHighScore(r.id,r);if(!r.private)posted.add(r.id);};
/** One page of the posted robots, or of the player's own private ones. */
export async function cloudLibrary(cursor?:string,seasonId='practice-balls',own=false) {
    const page=await api<{items:RobotSummary[];cursor?:string}>('/robots?limit=50&seasonId='+encodeURIComponent(seasonId)+(own?'&private=true':'')+(cursor?'&cursor='+encodeURIComponent(cursor):''));
    const items=page.items.filter(r=>!deleted.has(r.id));
    for(const r of items)note(r);
    return {...page,items};
}
export const robotMetadata = new Map<string, RobotSummary>();
export async function cloudRobot(id:string) {const row=await api<{document:RobotDocument;metadata:RobotSummary}>('/robots/'+encodeURIComponent(id));robotMetadata.set(id,row.metadata);note(row.metadata);return parseDocument(row.document);}
const savedRevisions=new Map<string,number>();
export function trackRevision(id:string, revision:number) {savedRevisions.set(id,revision);}
export const sharedRevision=(id:string)=>savedRevisions.get(id);
export async function deleteShared(id:string) {
    try {await api('/robots/'+encodeURIComponent(id),{method:'DELETE'});}
    catch(e) {if(!(e instanceof ApiError&&e.status===404))throw e;/* Already gone. */}
    deleted.add(id);savedRevisions.delete(id);robotMetadata.delete(id);posted.delete(id);forgetHighScore(id);
}
/** Shows a private robot to the whole team, exactly as this revision was saved. */
export async function postShared(id:string,expectedRevision:number) {
    note(await api<RobotSummary>(`/robots/${encodeURIComponent(id)}/post`,{method:'POST',body:JSON.stringify({expectedRevision})}));
}
/** Sends a finished match. The server keeps it only if it beats the robot's high score, and says so with `record`. */
export async function submitScore(id:string,score:number,gear:Gear) {
    const best=await api<HighScore&{record:boolean}>(`/robots/${encodeURIComponent(id)}/score`,{method:'POST',body:JSON.stringify({score,gear}),keepalive:true});
    noteHighScore(id,best);return best.record;
}
export async function saveShared(document:RobotDocument) {
    const edges=[...document.edges,...document.subsystems.flatMap(s=>s.stateTransitions??[])];
    const needsGraphLabels=edges.some(e=>e.labelPosition!==undefined);
    const needsGraphRoutes=edges.some(e=>e.route?.length);
    const needsGamepad=edges.some(e=>e.key.startsWith('gamepad:'));
    const needsPiecePhysics=!!document.field?.bounciness;
    const needsSeasonField=document.seasonId!=='practice-balls'||!!document.field;
    const needsTypedPieces=pieceTypesFor(document).length>1;
    const needsStates=document.subsystems.some(s=>s.states?.length);
    const needsNotPressed=document.edges.some(e=>e.trigger==='not-pressed') || document.subsystems.some(s=>s.stateTransitions?.some(e=>e.trigger==='not-pressed'));
    const needsAutomatic=document.edges.some(e=>e.trigger==='automatic');
    const needsAnyState=document.subsystems.some(s=>s.stateLayout?.[ANY_STATE]||s.stateTransitions?.some(e=>e.source===ANY_STATE));
    const needsCapacities=document.subsystems.some(s=>s.states?.some(t=>t.capacities));
    const needsStateTargeting=document.subsystems.some(s=>s.states?.some(t=>t.targetingMode!==undefined||t.targetingFreedom!==undefined));
    const needsTargeting=document.subsystems.some(s=>(s.targetingMode ?? 'manual')!=='manual'||(s.targetingFreedom ?? DEFAULT_TARGETING_FREEDOM)!==DEFAULT_TARGETING_FREEDOM);
    if((needsCapacities&&!supportsCapacities)||(needsStateTargeting&&!supportsStateTargeting)||(needsGraphLabels&&!supportsGraphLabels)||(needsGraphRoutes&&!supportsGraphRoutes)||(needsGamepad&&!supportsGamepad)||(needsPiecePhysics&&!supportsPiecePhysics)||(needsTypedPieces&&!supportsTypedPieces)||(needsSeasonField&&!supportsSeasonField)||(needsStates && !supportsStates) || (needsNotPressed && !supportsNotPressed) || (needsAutomatic && !supportsAutomatic) || (needsAnyState && !supportsAnyState) || (needsTargeting && !supportsTargeting)) {
        const manifest=await api<{capabilities:string[]}>('/seasons/'+encodeURIComponent(document.seasonId));
        if(needsGraphLabels&&!manifest.capabilities?.includes('graph-label-position'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the graph label update before saving label positions. Your local draft is preserved.');
        if(needsGraphRoutes&&!manifest.capabilities?.includes('graph-routes'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the graph routing update before saving custom routes. Your local draft is preserved.');
        if(needsGamepad&&!manifest.capabilities?.includes('gamepad-bindings'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the gamepad update before saving gamepad bindings. Your local draft is preserved.');
        if(needsStates && !manifest.capabilities?.includes('subsystem-states'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the states update before saving this robot. Your local draft is preserved.');
        if(needsNotPressed && !manifest.capabilities?.includes('not-pressed-trigger'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the Not Pressed update before saving this robot. Your local draft is preserved.');
        if(needsAutomatic && !manifest.capabilities?.includes('automatic-trigger'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the Automatic trigger update before saving this robot. Your local draft is preserved.');
        if(needsAnyState && !manifest.capabilities?.includes('any-state-transitions'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the Any State update before saving this robot. Your local draft is preserved.');
        if(needsTargeting && !manifest.capabilities?.includes('subsystem-targeting'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the targeting update before saving this robot. Your local draft is preserved.');
        if(needsSeasonField&&!manifest.capabilities?.includes('season-field-v1'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs the season field update before saving this robot. Your local draft is preserved.');
        if(needsTypedPieces&&!manifest.capabilities?.includes('typed-pieces'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs typed game piece support before saving this robot. Your local draft is preserved.');
        if(needsPiecePhysics&&!manifest.capabilities?.includes('piece-physics-v2'))throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs game piece physics support before saving bounciness settings. Your local draft is preserved.');
        supportsGraphLabels=!!manifest.capabilities?.includes('graph-label-position');
        supportsGraphRoutes=!!manifest.capabilities?.includes('graph-routes');
        supportsGamepad=!!manifest.capabilities?.includes('gamepad-bindings');
        supportsPiecePhysics=!!manifest.capabilities?.includes('piece-physics-v2');
        supportsTypedPieces=!!manifest.capabilities?.includes('typed-pieces');
        supportsSeasonField=!!manifest.capabilities?.includes('season-field-v1');
        supportsStates=!!manifest.capabilities?.includes('subsystem-states');
        supportsAnyState=!!manifest.capabilities?.includes('any-state-transitions');
        supportsAutomatic=!!manifest.capabilities?.includes('automatic-trigger');
        supportsNotPressed=!!manifest.capabilities?.includes('not-pressed-trigger');
        supportsCapacities=!!manifest.capabilities?.includes('piece-capacities');
        if(needsCapacities&&!supportsCapacities)throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs per-piece capacity support. Your local draft is preserved.');
        supportsStateTargeting=!!manifest.capabilities?.includes('state-targeting');
        if(needsStateTargeting&&!supportsStateTargeting)throw new ApiError(503,'SERVER_UPDATE_REQUIRED','The server needs state targeting support. Your local draft is preserved.');
        supportsTargeting=!!manifest.capabilities?.includes('subsystem-targeting');
    }
    const expectedRevision=savedRevisions.get(document.id), body=JSON.stringify({document,...(expectedRevision?{expectedRevision}:{})});
    // Deterministic request keys survive an ambiguous network result and a browser reload.
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body));
    const key=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
    const row=await api<{document:RobotDocument}>(expectedRevision?`/robots/${document.id}/revisions`:'/robots',{method:'POST',headers:{'idempotency-key':key},body});
    const saved=parseDocument(row.document);savedRevisions.set(saved.id,saved.revision);deleted.delete(saved.id);return saved;
}
export async function signOut() {await api('/auth/logout',{method:'POST',body:'{}'});window.dispatchEvent(new Event('polysim:session-expired'));}
