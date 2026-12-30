import {Multiplayer} from './multiplayer';
import {DriveGears} from './drive-gear';
import {ask,askName,confirmAction} from './confirm';
import {highScoreOf,noteHighScore,forgetHighScore} from './high-scores';
import {robotTable,nextSort,type RobotRow,type Sort,type SortKey} from './robot-list';
import {Countdown,matchClock,runTicks,type DriveMode} from './drive-mode';
import {drives,gears,gearFor,type Gear} from '../contracts/drivetrain';
import {ensureField} from '../contracts/field-validation';
import {seasons,seasonFor,pieceTypesFor,acceptedTypes,createSeasonRobot} from '../seasons/registry';
import {fieldTree,fieldInspector} from './field-editor';
import {snapDocumentInches} from '../contracts/inch-grid';
import {activeBinding,STATE_TRIGGER_OPTIONS,TRIGGER_OPTIONS} from '../contracts/triggers';
import {TARGETING_OPTIONS,isTurretMode,DEFAULT_TARGETING_FREEDOM} from '../contracts/targeting';
import {ActionBeam} from './action-beam';
import {subsystemTree} from './tree-model';
import {ANY_STATE,stateNodeName,ensureStates,syncDefaults,previewDocument,addState,duplicateSubsystem,newSubsystem} from '../contracts/states';
import './style.css';
import './workspace.css';
import {Tutorial} from './tutorial/tutorial';
import { clone, createAction, DT, ENGINE_VERSION, syncSurfaceLinks, surfaceForEdge, FACES, id, nodeName, ticksFor, validConnection, validate, type Face, type RobotDocument, type Surface, type Vec3 } from '../contracts/model';
import { practice, sampleRobot } from '../seasons/practice';
import type { Controls, FromWorker, Snapshot, ToWorker, InputFrame } from '../simulation/protocol';
import {robotPreview} from './robot-preview';
import { Viewport } from './viewport';
import { esc, GraphView } from './graph-view';
import { stateGraph } from './graph-model';
import { download, draftUnsaved, readDraft, readRobots, readRuns, saveDraft, saveHighScore, saveRobot, saveRun, removeRobot, type SavedRun, readCloudRevisions, writeCloudRevision, removeCloudRevision } from './storage';
import { cloudEnabled, cloudLibrary, cloudRobot, deleteShared, isPosted, postShared, saveShared, sharedRevision, signedInUser, submitScore, trackRevision, signOut, ApiError, robotMetadata, type RobotSummary } from './cloud';
import { metricsCSV } from './report';
import { normalizeBinding, bindingLabel } from '../contracts/bindings';
import { placeNodes } from './editor-model';
import type { DriverStation } from './camera-model';
import { SimulationClient } from '../simulation/client';
import { displayValue, storedValue, displayIssue, propertyStep, inchProperty, inchInputLimits } from './units';
import { keyboardDrive, gamepadControls, gamepadHeldBindings, driveBindings } from './drive-controls';
if (cloudEnabled()) for (const [id, revision] of Object.entries(readCloudRevisions())) trackRevision(id, revision);
const canEditField=()=>signedInUser()?.email.toLowerCase()==='zack.osowski@stmarobotics.org';
let saving: Promise<boolean> | undefined;
let doc = snapDocumentInches(ensureStates(readDraft() ?? createSeasonRobot('reefscape-2025'))), selected = doc.id, selectedFace: Face = '+X';
placeNodes(doc);
let mode: 'edit' | 'running' | 'paused' = 'edit', snapshot: Snapshot | undefined, workerReady = false, pendingPlay = false, isReplay = false;
let robotEditable=!cloudEnabled() || !sharedRevision(doc.id);
let librarySeason=doc.seasonId;
let inspectorScope:'robot'|'field'='robot';
let graphMode: 'travel'|'states'='travel', stateOwner='', stateEdgeSelection='';
const openStates:Record<string,string|undefined>={};
type WorkspaceView = 'edit' | 'graph' | 'drive';
let activeView: WorkspaceView = 'edit', transformMode: 'translate' | 'scale' | 'rotate' = 'translate';
let propertiesVisible = true, driverStation: DriverStation = 2, simulationDirty = true;
let capturingBinding: {
    id: string;
    path: string;
} | undefined;
// The outtake being tried in the 3D editor.
let simulating = '';
const GUIDES='polysim.guides';
let guides = (() => { try { return localStorage.getItem(GUIDES) === 'on'; } catch { return false; } })();
let undo: RobotDocument[] = [], redo: RobotDocument[] = [], dirty = draftUnsaved(doc.id), drawing = false, lastUI = 0;
let driveMode:DriveMode='practice';
const driveGears=new DriveGears();
let activeRunId = id(), runDocument: RobotDocument | undefined, runGear: Gear | undefined, runLimit = runTicks(driveMode), toastTimer: ReturnType<typeof setTimeout>, keys = new Set<string>(), virtual = new Set<string>();
// The match whose score was already sent.
let scoredRun='';
const matchFinished=()=>driveMode==='match'&&!isReplay&&!pendingPlay&&!!snapshot&&snapshot.tick>=runLimit;
const root = document.querySelector<HTMLDivElement>('#app')!;
const button = (action: string, text: string, cls = '', title = '') => `<button data-action="${action}" class="${cls}" ${title ? `title="${esc(title)}"` : ''}>${text}</button>`;
root.innerHTML = `
  <header class="appbar compact-header">
    <button class="brand" data-action="library" title="Robots"><svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 30 10 16 18 2 10Z" fill="#f34855"/><path d="M2 10 16 18 16 30 2 22Z" fill="#ffcf32"/><path d="M16 18 30 10 30 22 16 30Z" fill="#368cff"/></svg>PolySim</button>
    <span id="save-status" class="save-status"></span>
    <div class="project-actions">${button('undo', '↶', 'icon-button', 'Undo (Ctrl+Z)')}${button('redo', '↷', 'icon-button', 'Redo (Ctrl+Shift+Z)')}${button('save', 'Save', 'secondary')}${cloudEnabled() ? button('signout', 'Sign out', 'text-button account-signout', signedInUser()!.email) : ''}</div>
  </header>
  <nav class="workspace-nav" aria-label="Workspace views" role="tablist"><h1 id="robot-title"></h1>${([['edit', 'Edit'], ['graph', 'Graph'], ['drive', 'Drive']] as const).map(([v, label]) => `<button role="tab" id="tab-${v}" aria-selected="${v === 'edit'}" aria-controls="workspace" data-action="workspace:${v}">${label}</button>`).join('')}<button role="tab" id="tab-library" aria-selected="false" aria-controls="modal" data-action="library">Robots</button></nav>
  <main class="workspace" id="workspace" data-view="edit" data-properties="visible">
    <section class="stage" aria-label="3D editor"><div class="viewport-toolbar"><div class="edit-tools"><div class="transform-tools">${button('transform:translate', 'Move', 'text-button active', 'Drag the X, Y or Z handles')}${button('transform:scale', 'Resize', 'text-button', 'Drag the X, Y or Z handles')}${button('transform:rotate','Rotate','text-button','Drag a ring to rotate around that axis')}</div>${button('guides','Guides','text-button guides-toggle','Show scoring heights and size limits around the robot')}</div><div class="station-tools" role="group" aria-label="Driver station"><span>Station</span>${([1, 2, 3] as const).map(n => `<button data-action="station:${n}" aria-label="Driver station ${n}" aria-pressed="${n === 2}">${n}</button>`).join('')}</div><div class="gear-tools" role="group" aria-label="Gear ratio for this drive"><span>Gear ratio</span>${gears.map(g=>button('gear:'+g,g)).join('')}</div>${button('restart-drive','Restart','text-button restart-drive')}<div class="drive-modes" role="group" aria-label="Drive mode">${button('drive:practice','Practice','text-button','Unlimited time')}${button('drive:match','Match','text-button','Start a 2:30 timed match')}${button('drive:multiplayer','Multiplayer','text-button','Play up to 3v3 with your team')}</div><div class="best-score"><span>High score</span><span id="best-score"></span></div><div class="mp-tools hidden" id="mp-tools"></div><span id="field-selection" class="selection-name"></span><button id="properties-show" class="secondary hidden" data-action="properties:show" aria-controls="properties-pane" aria-expanded="true">Inspector</button></div><div id="viewport"><div class="viewport-caption"><span class="view-tag" id="mode-tag">Edit</span></div><div class="score-bug" id="score-bug" role="group" aria-label="Score"><div class="bug-blue"><span>Blue</span><strong id="hud-blue">0</strong></div><div class="bug-clock" id="hud-time" role="timer">2:30</div><div class="bug-red"><strong id="hud-red">0</strong><span>Red</span></div></div><div class="viewport-hint" id="viewport-hint"></div><div id="match-countdown" class="match-countdown hidden" role="timer" aria-live="assertive"></div><div id="high-score" class="high-score hidden" role="status"></div><div id="multiplayer" class="multiplayer hidden" role="region" aria-label="Multiplayer"></div></div><div class="drivebar"><div class="drive-keys" title="WASD: translate. Left/right arrows: rotate."><kbd>WASD</kbd><kbd>←/→</kbd></div><div id="action-controls"></div><span class="drive-note" id="drive-note"></span></div></section>
    <aside class="inspector" id="properties-pane" aria-label="Robot inspector"><section class="robot-section"><div class="panel-title"><div class="inspector-scopes">${button('scope:robot','Robot','scope-tab active')}${canEditField()?button('scope:field','Field','scope-tab'):''}<span id="sub-count" class="count"></span></div><button class="text-button" data-action="properties:hide" aria-controls="properties-pane" aria-expanded="true">Hide</button></div><div class="robot-structure"><button class="robot-row" data-select="robot"><span class="robot-icon">▧</span><strong>Robot Properties</strong></button><div id="tree"></div></div><div class="robot-tools">${button('add', '＋ Subsystem', 'secondary')}${button('duplicate','Duplicate','secondary','Duplicate selected subsystem')}${button('remove-sub','Remove','danger','Remove selected subsystem')}</div></section><div class="panel-title properties-heading"><span>Robot</span></div><div id="inspector"></div></aside>
    <section class="graph-panel" aria-label="Travel Path view"><div class="graph-toolbar"><div class="graph-mode-tabs">${button('graph-mode:travel','Travel Path','text-button active')}${button('graph-mode:states','States','text-button')}</div><div class="graph-actions">${button('graph-fit', 'Fit', 'text-button')}<button class="secondary inspector-show hidden" data-action="properties:show" aria-controls="properties-pane">Inspector</button></div></div><div id="graph"></div></section>
  </main><footer class="statusbar"><button id="validation-summary" data-action="validation"></button><span id="runtime-status"></span></footer><div id="toast" popover="manual" role="status" aria-live="polite"></div><dialog id="modal"><div id="modal-content"></div></dialog>`;
const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const toast = (message: string) => { const el = $('#toast'); if (el.showPopover) { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); /* Above any open dialog. */ } el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 5000); };
const showCount = (remaining: number) => {
    const el = $('#match-countdown');
    el.classList.toggle('hidden', !remaining);
    el.textContent = remaining ? String(remaining) : '';
};
const countdown = new Countdown(() => {
    showCount(countdown.remaining);
    renderShell();
    updateRuntime();
});
// A match waits at 2:30 for the countdown. Practice, replays and resumed matches play at once.
function play() {
    const go = () => {
        mode = 'running';
        send({ type: 'play' });
    };
    if (driveMode !== 'match' || isReplay || snapshot?.tick) { go(); return; }
    mode = 'paused';
    countdown.start(() => { go(); render(); });
}
const modal = (content: string) => {
    countdown.cancel();
    if (driveMode === 'multiplayer') releaseControls();
    else if (mode === 'running') {
        keys.clear();
        virtual.clear();
        send({ type: 'pause' });
        mode = 'paused';
        renderShell();
    }
    const isLibrary=content.includes('library-header');
    $('#modal').classList.toggle('library-dialog',isLibrary);
    $('#tab-library').setAttribute('aria-selected',String(isLibrary));
    document.querySelectorAll<HTMLElement>('[data-action^="workspace:"]').forEach(tab=>tab.setAttribute('aria-selected',String(!isLibrary && tab.dataset.action==='workspace:'+activeView)));
    $('#modal-content').innerHTML = content;
    const d = $<HTMLDialogElement>('#modal');
    if (!d.open)
        d.showModal();
};
const dialogOpen = () => !!document.querySelector('dialog[open]');
const close = () => $('#modal').hasAttribute('open') && $<HTMLDialogElement>('#modal').close();
const modalHead = (eyebrow: string, title: string) => `<div class="modal-header"><div><div class="eyebrow">${eyebrow}</div><h2>${title}</h2></div>${button('close', '×', 'close-button', 'Close dialog')}</div>`;
const safeSaveDraft = () => {
    if(!robotEditable)return;
    try {
        saveDraft(doc, dirty);
    }
    catch {
        toast('Browser storage is full or unavailable. Save your robot to keep your changes.');
    }
};
const commit = (change: (d: RobotDocument) => void) => {
    if (!robotEditable || mode !== 'edit') {
        toast('Duplicate this robot to make changes, or return to Edit.');
        return;
    }
    if (!dirty && isPosted(doc.id)) toast('This robot is posted, so saving your changes makes a new private robot.');
    undo.push(clone(doc));
    if (undo.length > 60)
        undo.shift();
    redo = [];
    change(doc);
    snapDocumentInches(doc);
    syncDefaults(doc);
    syncSurfaceLinks(doc);
    placeNodes(doc);
    simulationDirty = true;
    dirty = true;
    safeSaveDraft();
    render();
};
const select = (which: string) => {
    selected=which;stateEdgeSelection='';
    const stateSub=doc.subsystems.find(s=>s.states!.some(t=>t.id===which)),edgeSub=doc.subsystems.find(s=>s.stateTransitions!.some(e=>e.id===which));
    if(stateSub){selected=stateSub.id;stateOwner=stateSub.id;openStates[stateSub.id]=which;render();return;}
    if(edgeSub){selected=edgeSub.id;stateOwner=edgeSub.id;stateEdgeSelection=which;render();return;}
    const sub=doc.subsystems.find(s=>s.id===which),surface=doc.surfaces.find(s=>s.id===which);
    if(sub){stateOwner=sub.id;if(!(sub.id in openStates))openStates[sub.id]=sub.states!.find(s=>s.isDefault)!.id;}
    if(surface){stateOwner=surface.owner;openStates[surface.owner]=surface.stateId;}
    render();
};
const currentState=(sub:typeof doc.subsystems[number])=>sub.states!.find(s=>s.id===openStates[sub.id]) ?? sub.states!.find(s=>s.isDefault)!;
function stateGraphDocument():RobotDocument {
    const sub=doc.subsystems.find(s=>s.id===stateOwner);
    return stateGraph(doc,sub);
}
function selectGraph(which:string) {
    if(graphMode==='travel'){select(which);return;}
    const sub=doc.subsystems.find(s=>s.id===stateOwner);if(!sub)return;
    selected=sub.id;
    if(sub.states!.some(s=>s.id===which)){openStates[sub.id]=which;stateEdgeSelection='';}else stateEdgeSelection=which;
    render();
}
function assignFace(owner:string,face:Face,type:Surface['type']|'score') {
    if(type==='score'){const goal=doc.field!.scoringElements.find(g=>g.id===owner);if(!goal)return;if(goal.surfaces.some(s=>s.faces.includes(face))){toast('That face already has a scoring surface.');return;}commit(d=>{const g=d.field!.scoringElements.find(g=>g.id===owner)!;const surface={id:id(),name:g.name+' Surface',faces:[face],accepts:[...g.accepts]};g.surfaces.push(surface);selected=surface.id;});return;}

    const sub=doc.subsystems.find(s=>s.id===owner);if(!sub)return;
    const state=currentState(sub);
    if(doc.surfaces.some(s=>s.owner===owner&&s.stateId===state.id&&s.type===type&&s.faces.includes(face))){toast('That face already has this action type in this state.');return;}
    commit(d=>{const action={...createAction(sub,type,face),stateId:state.id};d.surfaces.push(action);selected=action.id;stateOwner=owner;openStates[owner]=state.id;});
}

let viewport: Viewport | undefined;
try {
    viewport = new Viewport($('#viewport'), (which, face) => {
        if (face) {
            selectedFace = face;
            toast(`${face} face selected. Assign an action in the inspector.`);
        }
        select(which);
    }, (position, size) => {
        if (mode !== 'edit')
            return;
        const b = { id: id(), name: 'New subsystem', position, size, yaw: 0, capacity: 1, solid: true };
        commit(d => { d.subsystems.push(b); selected = b.id; });
        drawing = false;
        viewport?.setDrawing(false);
        render();
    }, (which, position, size, rotation) => commit(d => {
        const goal=d.field?.scoringElements.find(g=>g.id===which),source=d.field?.sources.find(g=>g.id===which);if(goal){goal.position=position;goal.size=size;if(rotation)[goal.roll,goal.pitch,goal.yaw]=rotation;return;}if(source){source.position=position;return;}
        const block = d.subsystems.find(s => s.id === which);
        if (block) {
            const state=currentState(block);state.position=position;state.size=size;
            if(rotation)[state.roll,state.pitch,state.yaw]=rotation;
        }
    }));
}
catch (e) {
    $('#viewport').insertAdjacentHTML('beforeend', `<div class="viewport-error"><h3>3D viewport unavailable</h3><p>Enable WebGL in a current desktop browser. The graph and numeric editor remain available.</p><small>${esc(e)}</small></div>`);
}
viewport?.setGuides(guides);
if (viewport) viewport.onPreviewStuck = () => toast('No game piece can come out. Check what is in front of the release face.');
const graph = new GraphView($('#graph'), selectGraph, (which,p)=>commit(d=>{if(graphMode==='travel')d.layout[which]=p;else d.subsystems.find(s=>s.id===stateOwner)!.stateLayout![which]=p;}), (a,b,type)=>{
    if(graphMode==='travel'){addConnection(a,b,type);return;}
    const sub=doc.subsystems.find(s=>s.id===stateOwner);if(!sub||a===b||(a!==ANY_STATE&&!sub.states!.some(s=>s.id===a))||!sub.states!.some(s=>s.id===b))return;
    if(sub.stateTransitions!.some(e=>e.source===a&&e.target===b)){toast('That state transition already exists.');return;}
    commit(d=>{const edge={id:id(),source:a,target:b,duration:.5,key:'u',trigger:'press' as const};d.subsystems.find(s=>s.id===stateOwner)!.stateTransitions!.push(edge);stateEdgeSelection=edge.id;selected=stateOwner;});
}, which=>{selectGraph(which);setPropertiesVisible(true);},(which,route)=>commit(d=>{const edges=graphMode==='travel'?d.edges:d.subsystems.find(s=>s.id===stateOwner)!.stateTransitions!;const edge=edges.find(e=>e.id===which);if(edge){if(route)edge.route=route;else delete edge.route;if(graphMode==='travel')selected=which;else stateEdgeSelection=which;}}),(which,position)=>commit(d=>{const edge=(graphMode==='travel'?d.edges:d.subsystems.find(s=>s.id===stateOwner)!.stateTransitions!).find(e=>e.id===which);if(edge){edge.labelPosition=position;if(graphMode==='travel')selected=which;else stateEdgeSelection=which;}}));

new ActionBeam(root,()=>mode==='edit'&&activeView==='edit',(x,y,type)=>viewport?.actionTarget(x,y,(owner,face)=>{
    if(inspectorScope==='field'){const goal=doc.field!.scoringElements.find(g=>g.id===owner);return !!goal&&!goal.surfaces.some(s=>s.faces.includes(face));}
    const sub=doc.subsystems.find(s=>s.id===owner);return !!sub && !doc.surfaces.some(a=>a.owner===owner&&a.stateId===currentState(sub).id&&a.type===type&&a.faces.includes(face));
}),target=>viewport?.highlightActionFace(target),on=>viewport?.setActionDragging(on),(target,type)=>assignFace(target.owner,target.face,type));
const worker = new SimulationClient(() => new Worker(new URL('../simulation/worker.ts', import.meta.url), { type: 'module' }), location.protocol === 'file:' || new URLSearchParams(location.search).get('simulation') === 'local');
const send = (message: ToWorker) => worker.postMessage(message);
const multiplayer = new Multiplayer($('#multiplayer'), {
    document: () => doc, drive: robot => driveGears.apply(robot), send, toast,
    begin(entrants, me) {
        close();
        releaseControls();
        snapshot = undefined;
        mode = 'paused';
        runDocument = entrants[me].document;
        runGear = undefined;
        viewport?.setMatch(entrants, me, !multiplayer.session!.hosting);
        render();
    },
    view(next) {
        snapshot = next;
        const live = next.running && multiplayer.playing ? 'running' : 'paused', changed = live !== mode;
        mode = live;
        viewport?.update(next);
        if (changed) renderShell();
        if (changed || performance.now() - lastUI > 100) {
            lastUI = performance.now();
            updateRuntime();
        }
    },
    count(remaining) {
        showCount(remaining);
        updateRuntime();
    },
    ended() {
        showCount(0);
        releaseControls();
        snapshot = undefined;
        runDocument = undefined;
        if (mode !== 'edit') mode = 'paused';
        viewport?.setMatch();
        viewport?.setDriveView(activeView === 'drive', driverStation);
        render();
    },
    changed: () => { renderShell(); updateRuntime(); },
});
if (viewport) viewport.livePose = now => multiplayer.frame(now);
const tutorial: Tutorial = new Tutorial({
    get document() { return doc; },
    get view() { return activeView; },
    get graphMode() { return graphMode; },
    get stateOwner() { return stateOwner; },
    get guides() { return guides; },
    get inspector() { return propertiesVisible; },
    get shared() { return cloudEnabled(); },
    get unsaved() { return dirty ? esc(doc.name) : undefined; },
    begin() {
        librarySeason = 'reefscape-2025';
        inspectorScope = 'robot';
        void showLibrary();
    },
    show(place) {
        if (place === 'library') { void showLibrary(); return; }
        close();
        if (place === 'travel' || place === 'states') graphMode = place;
        setPropertiesVisible(true);
        setWorkspaceView(place === 'travel' || place === 'states' ? 'graph' : place);
    },
    select,
    isSelected: which => {
        const owner = doc.subsystems.find(s => s.states!.some(t => t.id === which));
        return owner ? selected === owner.id && openStates[owner.id] === which && !stateEdgeSelection : selected === which || stateEdgeSelection === which;
    },
    look: path => viewport?.look(path),
    front: which => activeView === 'edit' ? viewport?.locate(which, '+X') : undefined,
    glow: (which, strength) => viewport?.glowFace(which, '+X', strength),
    robot: () => activeView === 'edit' ? viewport?.robotOnPage(true) : undefined,
    path: (which, atRest) => activeView === 'edit' ? viewport?.pathOnPage(which, atRest) ?? [] : [],
    toast,
    fit: () => { if (activeView === 'graph') graph.fit(); },
});
graph.panel = () => tutorial.dock;
graph.near = () => tutorial.near;
if (viewport) viewport.panel = () => tutorial.dock;
// The robot being driven, which in a match may not be the one open in the editor.
const driven = () => multiplayer.me?.document ?? doc;
function releaseControls() {
    keys.clear();
    virtual.clear();
    multiplayer.setControls({ x: 0, y: 0, turn: 0, held: [] });
}
function openMultiplayer() {
    countdown.cancel();
    if (workerReady || pendingPlay) send({ type: 'pause' });
    driveMode = 'multiplayer';
    hideHighScore();
    pendingPlay = isReplay = false;
    simulationDirty = true;
    snapshot = undefined;
    mode = 'paused';
    releaseControls();
    multiplayer.open();
    render();
}
function leaveMultiplayer() {
    if (driveMode !== 'multiplayer') return;
    driveMode = 'practice';
    const wasIn = multiplayer.inMatch;
    multiplayer.close();
    showCount(0);
    if (wasIn) viewport?.setMatch();
}
worker.onmessage = ({ data }: {
    data: FromWorker;
}) => {
    if (driveMode === 'multiplayer') { multiplayer.fromWorker(data); return; }
    if (data.type === 'ready') {
        workerReady = true;
        if (pendingPlay && activeView === 'drive') {
            pendingPlay = false;
            snapshot = undefined; // Drop any late update from the previous run.
            play();
            renderShell();
        }
    }
    if (data.type === 'error') {
        countdown.cancel();
        if (pendingPlay) {
            simulationFailed(data.message);
            return;
        }
        pendingPlay = false;
        if (mode !== 'edit')
            mode = 'paused';
        toast(data.message);
        render();
    }
    if (data.type === 'snapshot') {
        snapshot = data.snapshot;
        if (mode !== 'edit') {
            viewport?.update(snapshot);
            if (snapshot.tick === 0)
                renderShell();
            if (!snapshot.running && mode === 'running' && snapshot.tick > 0) {
                mode = 'paused';
                renderShell();
            }
            if (matchFinished() && scoredRun !== activeRunId) {
                scoredRun = activeRunId;
                // Only posted robots have a high score.
                if (!cloudEnabled() || isPosted(runDocument!.id)) void recordScore(runDocument!, runGear!, soloScore(snapshot));
            }
            if (!snapshot.running || performance.now() - lastUI > 100) {
                lastUI = performance.now();
                if (activeView === 'graph') graph.update(snapshot);
                updateRuntime();
            }
        }
    }
};
worker.onerror = e => simulationFailed(e.message);
function simulationFailed(message: string) {
    leaveMultiplayer();
    countdown.cancel();
    simulationDirty = true;
    pendingPlay = false;
    workerReady = false;
    mode = 'edit';
    keys.clear();
    virtual.clear();
    setWorkspaceView('edit');
    render();
    toast(`Simulation unavailable: ${message || 'Unable to initialize physics.'}`);
}
/** Undo and redo keep the selection, or go to the subsystem of an action that is gone. */
function stepTo(next: RobotDocument) {
    const owner = doc.surfaces.find(s => s.id === selected)?.owner;
    doc = next;
    const ids = [...doc.subsystems, ...doc.surfaces, ...doc.edges].map(n => n.id);
    selected = [selected, owner].find(id => id && ids.includes(id)) ?? doc.id;
    if (stateEdgeSelection !== ANY_STATE && !doc.subsystems.some(s => s.stateTransitions?.some(e => e.id === stateEdgeSelection))) stateEdgeSelection = '';
    simulationDirty = true;
    dirty = true;
    safeSaveDraft();
    render();
}
function load(next: RobotDocument, editable = !cloudEnabled() || (!sharedRevision(next.id) && !robotMetadata.has(next.id)) || robotMetadata.get(next.id)?.createdBy===signedInUser()?.sub, view: WorkspaceView = editable ? 'edit' : 'drive', keepLibrary = false) {
    robotEditable=editable;
    countdown.cancel();
    if (mode !== 'edit')
        send({ type: 'pause' });
    mode = 'edit';
    doc = syncSurfaceLinks(ensureStates(snapDocumentInches(ensureField(clone(next)))));librarySeason=doc.seasonId;
    placeNodes(doc);
    pendingPlay = false;
    stateEdgeSelection='';stateOwner='';
    simulationDirty = true;
    selected = doc.id;
    undo = [];
    redo = [];
    snapshot = undefined;
    dirty = false;
    isReplay = false;
    safeSaveDraft();
    if (!keepLibrary) close();
    render();
    setPropertiesVisible(true);
    setWorkspaceView(view);
    if(view==='drive')resumeDrive();
    graph.fit();
}
function start(replay?: InputFrame[], endTick?: number) {
    // Matches are for saved robots, so changes that are not saved can only be practiced.
    if (!replay && driveMode === 'match' && unsaved()) driveMode = 'practice';
    const errors = validate(doc).filter(i => i.level === 'error');
    if (errors.length) {
        setWorkspaceView('edit');
        showValidation();
        return;
    }
    leaveMultiplayer();
    countdown.cancel();
    keys.clear();
    virtual.clear();
    mode = 'paused';
    workerReady = false;
    pendingPlay = true;
    isReplay = !!replay;
    activeRunId = id();
    snapshot = undefined;
    runDocument = clone(doc);
    runGear = driveGears.for(doc);
    runLimit = endTick ?? runTicks(driveMode);
    hideHighScore();
    drawing = false;
    viewport?.setDrawing(false);
    simulationDirty = false;
    send({ type: 'init', document: clone(driveGears.apply(doc)), replay, endTick: runLimit });
    render();
    setWorkspaceView('drive');
}
function render() {
    if (simulating && (simulating !== selected || activeView !== 'edit' || doc.surfaces.find(s => s.id === simulating)?.type !== 'outtake')) simulating = '';
    renderShell();
    renderTree();
    renderInspector();
    viewport?.setFieldEditing(inspectorScope==='field'&&activeView==='edit');
    viewport?.setDocument(activeView==='drive'?driven():previewDocument(doc,openStates), selected);
    viewport?.simulateOuttake(simulating);
    if (mode !== 'edit' && snapshot)
        viewport?.update(snapshot);
    if (viewport)
        viewport.setEditing(robotEditable && mode === 'edit' && activeView === 'edit');
    $('.graph-panel').setAttribute('aria-label',graphMode==='states'?'Subsystem states view':'Travel Path view');
    graph.nodeTypeLabel=graphMode==='states'?'State':'Subsystem';
    graph.defaultStateId=graphMode==='states'?(doc.subsystems.find(s=>s.id===stateOwner)?.states?.find(t=>t.isDefault)?.id ?? ''):'';
    graph.set(graphMode==='states'?stateGraphDocument():doc,graphMode==='states'?(stateEdgeSelection||openStates[stateOwner]||''):selected,mode==='edit');
    document.querySelectorAll<HTMLElement>('[data-action^="graph-mode:"]').forEach(el=>el.classList.toggle('active',el.dataset.action==='graph-mode:'+graphMode));
    if (snapshot && mode !== 'edit')
        graph.update(snapshot);
    updateRuntime();
}
function renderShell() {
    $('#tab-edit').classList.toggle('hidden',!robotEditable);
    $('#tab-graph').classList.toggle('hidden',!robotEditable);
    $('.project-actions').querySelectorAll<HTMLElement>('[data-action=save],[data-action=undo],[data-action=redo]').forEach(b=>b.classList.toggle('hidden',!robotEditable));
    const sourceSelected=inspectorScope==='field'&&doc.field!.sources.some(s=>s.id===selected);if(sourceSelected&&transformMode!=='translate'){transformMode='translate';viewport?.setTransformMode('translate');}
    $('#robot-title').textContent = doc.name;
    $('#save-status').textContent = saving ? 'Saving…' : dirty ? (cloudEnabled() ? 'Unsynced' : 'Draft') : cloudEnabled() ? (isPosted(doc.id) ? 'Posted' : sharedRevision(doc.id) ? `Saved · rev ${sharedRevision(doc.id)}` : 'Local draft') : 'Saved';
    $<HTMLButtonElement>('[data-action="save"]').disabled = !robotEditable || mode !== 'edit' || !!saving;
    $<HTMLButtonElement>('[data-action="undo"]').disabled = !undo.length || mode !== 'edit';
    $<HTMLButtonElement>('[data-action="redo"]').disabled = !redo.length || mode !== 'edit';
    for (const action of ['add', 'transform:translate', 'transform:scale','transform:rotate'])
        $<HTMLButtonElement>(`[data-action="${action}"]`).disabled = mode !== 'edit';
    document.querySelectorAll<HTMLButtonElement>('[data-action^="drive:"]').forEach(b=>{
        b.setAttribute('aria-pressed',String(!isReplay&&b.dataset.action==='drive:'+driveMode));
    });
    $('.guides-toggle').classList.toggle('active',guides);$('.guides-toggle').setAttribute('aria-pressed',String(guides));
    $('.guides-toggle').classList.toggle('hidden',inspectorScope==='field');
    const online=driveMode==='multiplayer',inMatch=multiplayer.inMatch,geared=online?multiplayer.picked:doc;
    $('.gear-tools').classList.toggle('hidden',online&&!multiplayer.choosing);
    $('.gear-tools').querySelectorAll<HTMLElement>('button').forEach((b,i)=>{
        b.setAttribute('aria-pressed',String(gears[i]===driveGears.for(geared)));
        b.title=`${drives[gears[i]].reduction}:1 · ${drives[gears[i]].fps} ft/s${gears[i]===gearFor(geared.basics.reduction)?' · The robot’s own gear ratio':''}`;
    });
    $('#workspace').dataset.drive=driveMode;
    const {highScore,highScoreBy,highScoreGear}=highScoreOf(doc.id);
    $('#best-score').innerHTML=highScore?`<strong>${highScore}</strong> ${highScoreGear} · ${esc(highScoreBy??'')}`:cloudEnabled()&&!isPosted(doc.id)?'Post robot to track':'None yet';
    $('#best-score').title=highScore?$('#best-score').textContent!:'';
    $('#mp-tools').classList.toggle('hidden',activeView!=='drive'||!multiplayer.playing);
    $('#mp-tools').innerHTML=multiplayer.session?.hosting?button('mp:end','End match','text-button'):button('mp:leave','Leave match','text-button');
    $('#mode-tag').textContent = online ? multiplayer.status() : pendingPlay ? 'Loading…' : mode === 'edit' ? 'Edit' : isReplay ? 'Replay' : countdown.active ? 'Get ready' : matchFinished()?'Final':mode === 'running' ? 'Live' : 'Paused';
    $('#mode-tag').classList.toggle('live', mode === 'running');
    $('#viewport-hint').textContent = activeView === 'edit' && mode === 'edit' && doc.subsystems.some(s => s.id === selected || doc.surfaces.some(a => a.id === selected && a.owner === s.id)) ? (transformMode==='rotate'?'Drag a ring to rotate':transformMode === 'scale' ? 'Drag handles to resize' : 'Drag handles to move') : '';
    $('#drive-note').textContent = isReplay ? 'Replay' : '';
    $('.drivebar').classList.toggle('hidden', activeView !== 'drive' || mode === 'edit' || (online && !multiplayer.playing));
    $('#score-bug').classList.toggle('hidden', activeView !== 'drive' || mode === 'edit' || (online && !inMatch));
    $('.viewport-caption').classList.toggle('hidden', activeView !== 'drive' || mode === 'edit' || (online && !inMatch));
    document.querySelectorAll<HTMLElement>('[data-action="properties:show"]').forEach(b => {
        b.classList.toggle('hidden', propertiesVisible);
        b.setAttribute('aria-expanded', String(propertiesVisible));
    });
    document.querySelectorAll<HTMLElement>('[data-action^="station:"]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.action === 'station:' + driverStation)));
    $('#field-selection').textContent = activeView === 'drive' || nodeName(doc, selected) === 'Missing node' ? '' : nodeName(doc, selected);
    document.querySelectorAll<HTMLElement>('[data-action^="transform:"]').forEach(b => b.classList.toggle('active', b.dataset.action === 'transform:' + transformMode));
    const actions = driveBindings(driven());
    $('#action-controls').innerHTML = actions.map(({key,label}) => `<button class="action-control" data-hold="${esc(key)}" ${mode === 'edit' || isReplay || matchFinished() ? 'disabled' : ''}><kbd>${esc(bindingLabel(key))}</kbd>${esc(label)}</button>`).join('');
    $('#action-controls').querySelectorAll<HTMLButtonElement>('[data-hold]').forEach(b => {
        b.addEventListener('pointerdown', e => { virtual.add(b.dataset.hold!); b.setPointerCapture(e.pointerId); b.classList.add('held'); sendControls(); });
        const release = () => { virtual.delete(b.dataset.hold!); b.classList.remove('held'); sendControls(); };
        b.addEventListener('pointerup', release);
        b.addEventListener('pointercancel', release);
    });
    const issues = validate(doc), errors = issues.filter(i => i.level === 'error').length;
    $('#validation-summary').innerHTML = `<span class="${errors ? 'error-text' : 'valid-text'}">${errors ? '⚠ ' + errors + ' errors' : '✓ Valid'}</span>`;
    if(sourceSelected)$<HTMLButtonElement>('[data-action="transform:rotate"]').disabled=true;
    if(sourceSelected)$<HTMLButtonElement>('[data-action="transform:scale"]').disabled=true;
    for(const b of document.querySelectorAll<HTMLButtonElement>('.robot-tools [data-action=duplicate],.robot-tools [data-action=remove-sub]')){
        b.classList.toggle('hidden',inspectorScope==='field');
        b.disabled=mode!=='edit'||!robotEditable||!doc.subsystems.some(s=>s.id===selected);
    }
    $('#sub-count').textContent=String(inspectorScope==='field'?doc.field!.scoringElements.length:doc.subsystems.length);
    document.querySelectorAll<HTMLElement>('[data-action^="scope:"]').forEach(el=>el.classList.toggle('active',el.dataset.action==='scope:'+inspectorScope));
    $('[data-select="robot"] strong').textContent=inspectorScope==='field'?'Field overview':'Robot Properties';
    $('[data-action="add"]').textContent=inspectorScope==='field'?'＋ Scoring element':'＋ Subsystem';
}
function renderTree() {
    if(inspectorScope==='field'){$('#tree').innerHTML=fieldTree(doc,selected);return;}
    $('[data-select="robot"]').classList.toggle('selected', selected === doc.id);
    $('#tree').innerHTML = subsystemTree(doc).map(({subsystem:sub,states})=>`<div class="tree-group">${selected===sub.id?`<div class="tree-row selected"><span class="cube-icon">◇</span><span class="selected-subsystem-name"></span><small>${sub.capacity}</small></div>`:`<button class="tree-row ${selected===sub.id?'selected':''}" data-select="${esc(sub.id)}"><span class="cube-icon">◇</span><span class="subsystem-name">${esc(sub.name)}</span><small>${sub.capacity}</small></button>`}${states.map(({state,actions})=>`<div class="tree-state-group"><button class="tree-state ${selected===sub.id&&openStates[sub.id]===state.id?'selected':''}" data-select="${esc(state.id)}" aria-label="${esc(sub.name+' / '+state.name)}"><span class="state-marker">${state.isDefault?'●':'◇'}</span><span>${esc(state.name)}</span></button>${actions.map(action=>`<button class="tree-surface tree-action ${selected===action.id?'selected':''}" data-select="${esc(action.id)}" aria-label="${esc(sub.name+' / '+state.name+' / '+action.name)}"><i class="swatch ${action.type}"></i><span>${esc(action.name)}</span></button>`).join('')}</div>`).join('')}</div>`).join('');
}
const bindingField = (path: string, value: string) => `<label class="field"><span>Key</span><button type="button" aria-label="Key binding ${esc(bindingLabel(value))}" title="Click, then press a keyboard key or gamepad control" class="binding-capture ${capturingBinding?.id === selected && capturingBinding.path === path ? 'recording' : ''}" data-bind="${path}" ${mode !== 'edit' ? 'disabled' : ''}>${capturingBinding?.id === selected && capturingBinding.path === path ? 'Press a key or gamepad control…' : esc(bindingLabel(value))}</button></label>`;
const field = (label: string, key: string, value: string | number, type = 'number', step = '0.01', help = '') => `<label class="field"><span>${label}</span><input data-field="${key}" type="${type}" value="${esc(typeof value === 'number' ? displayValue(key, value) : value)}" step="${propertyStep(key,step)}" ${key==='state.targetingFreedom'?'min="0" max="360"':inchProperty(key)?inchInputLimits(key):''} ${mode !== 'edit' ? 'disabled' : ''} />${help ? `<small>${help}</small>` : ''}</label>`;
const dropdown = (label: string, key: string, value: string, options: [
    string,
    string
][]) => `<label class="field"><span>${label}</span><select data-field="${key}" ${mode !== 'edit' ? 'disabled' : ''}>${options.map(([v, t]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const typeField=(path:string,types:string[])=>{const all=pieceTypesFor(doc),options:[string,string][]=all.map(p=>[p.id,p.name]);if(all.length>1)options.unshift([all.map(p=>p.id).join(','),all.map(p=>p.name).join(' + ')]);return dropdown('Accepted game pieces',path,types.join(','),options);};
const section = (name: string, content: string) => `<section class="inspector-section"><h3>${name}</h3>${content}</section>`;
const vectorFields = (label: string, key: string, value: Vec3) => `<div class="vector-label">${label}</div><div class="three-fields">${value.map((n, i) => field(['X', 'Y', 'Z'][i], `${key}.${i}`, n).replace('class="field"','class="field axis-field"')).join('')}</div>`;
function transformTable(state: NonNullable<RobotDocument['subsystems'][number]['states']>[number]) {
    const row=(title:string,paths:string[],values:number[])=>`<tr><th scope="row">${title}</th>${values.map((value,i)=>{
        const key='state.'+paths[i];
        return `<td><input type="number" aria-label="${title} ${'XYZ'[i]}" data-field="${key}" value="${displayValue(key,value)}" step="${propertyStep(key,'1')}" ${inchProperty(key)?inchInputLimits(key):''} ${mode==='edit'?'':'disabled'}></td>`;
    }).join('')}</tr>`;
    return `<table class="state-transform" aria-label="Transform">
        <thead><tr><th></th><th scope="col">X</th><th scope="col">Y</th><th scope="col">Z</th></tr></thead>
        <tbody>
        ${row('Position · in',['position.0','position.1','position.2'],state.position)}
        ${row('Dimensions · in',['size.0','size.1','size.2'],state.size)}
        ${row('Rotation · °',['roll','pitch','yaw'],[state.roll,state.pitch,state.yaw])}
        </tbody></table>`;
}
function renderInspector() {
    const sub = doc.subsystems.find(s => s.id === selected), surface = doc.surfaces.find(s => s.id === selected), edge = doc.edges.find(e => e.id === selected);
    if(sub){stateOwner=sub.id;if(!(sub.id in openStates))openStates[sub.id]=sub.states!.find(s=>s.isDefault)!.id;}
    const contextSub=sub ?? (surface?doc.subsystems.find(s=>s.id===surface.owner):edge?doc.subsystems.find(s=>s.id===surfaceForEdge(doc,edge)?.owner):undefined);
    const heading=$('.properties-heading');
    const inlineName=inspectorScope==='robot'&&!!sub;
    heading.classList.toggle('hidden',inlineName);
    const nameHost=inlineName?$('.selected-subsystem-name'):heading;
    nameHost.innerHTML=contextSub?`<input id="inspector-name" aria-label="Subsystem name" type="text" maxlength="100" value="${esc(contextSub.name)}" ${mode!=='edit'?'disabled':''}/>`:`<span>${edge?'Transition':'Robot'}</span>`;
    const nameInput=nameHost.querySelector<HTMLInputElement>('#inspector-name');
    nameInput?.addEventListener('change',()=>{
        const name=nameInput.value.trim();if(!name){toast('Subsystem name is required.');nameInput.value=contextSub!.name;return;}
        if(name!==contextSub!.name)commit(d=>{d.subsystems.find(s=>s.id===contextSub!.id)!.name=name;});
    });
    // The first click selects the whole name, ready to type over. The next one places the cursor.
    nameInput?.addEventListener('mousedown',event=>{if(event.button===0&&document.activeElement!==nameInput){event.preventDefault();nameInput.focus();nameInput.select();}});
    nameInput?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();nameInput.blur();}if(event.key==='Escape'){nameInput.value=contextSub!.name;nameInput.blur();}});
    let html = '';
    if (mode !== 'edit')
        html += '<div class="read-only-note">Design locked during run. Return to Edit to make changes.</div>';
    if(inspectorScope==='field') {
        html+=fieldInspector(doc,selected,{field,vector:vectorFields,section,dropdown,types:typeField,button});
        const goal=doc.field!.scoringElements.find(g=>g.id===selected||g.surfaces.some(s=>s.id===selected)),source=doc.field!.sources.find(g=>g.id===selected),context=goal ?? source;
        heading.innerHTML=context?`<input id="inspector-name" aria-label="Field element name" value="${esc(context.name)}" maxlength="100" ${mode!=='edit'?'disabled':''}/>`:'<span>Field</span>';
        const fieldName=heading.querySelector<HTMLInputElement>('input');fieldName?.addEventListener('change',()=>{const name=fieldName.value.trim();if(!name){toast('A field element name is required.');fieldName.value=context!.name;return;}commit(d=>{(d.field!.scoringElements.find(g=>g.id===context!.id) ?? d.field!.sources.find(g=>g.id===context!.id))!.name=name;});});fieldName?.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();fieldName.blur();}if(event.key==='Escape'){fieldName.value=context!.name;fieldName.blur();}});
    }
    else if (sub && stateEdgeSelection===ANY_STATE) {
        const links=sub.stateTransitions!.filter(e=>e.source===ANY_STATE);
        html+=section('Any State',`<div class="route-card">${links.length?'These can start in any state.':'Drag from its port to a state. That transition can then start in any state.'}</div>`+links.map(e=>button('edit-transition:'+e.id,'Any State → '+esc(stateNodeName(sub,e.target)),'wide')).join(''));
    }
    else if (sub && stateEdgeSelection) {
        const edge=sub.stateTransitions!.find(e=>e.id===stateEdgeSelection);
        if(edge)html+=section('State transition',`<div class="route-card">${esc(stateNodeName(sub,edge.source))} → ${esc(stateNodeName(sub,edge.target))}</div>`+bindingField('stateEdge.key',edge.key)+dropdown('Trigger','stateEdge.trigger',edge.trigger,STATE_TRIGGER_OPTIONS)+field('Transition time · s','stateEdge.duration',edge.duration)+button('delete-state-edge','Remove transition','danger wide'));
    }
    else if (sub) {
        html+=`<div class="states-list">${sub.states!.map(state=>{
            const open=openStates[sub.id]===state.id;
            const targeting=state.targetingMode??sub.targetingMode??'manual';
            return `<section class="state-section"><div class="state-heading"><button class="state-toggle" data-action="toggle-state:${esc(state.id)}" aria-expanded="${open}"><span>${open?'▾':'▸'} ${esc(state.name)}</span></button>
                <label class="state-default"><input type="checkbox" aria-label="Default state · ${esc(state.name)}" data-default-state="${esc(state.id)}" ${state.isDefault?'checked':''} ${mode!=='edit'?'disabled':''}/>Default</label></div>
                ${open?`<div class="state-properties"><h3>Properties</h3>${field('Name','state.name',state.name,'text')}${dropdown('Targeting Mode','state.targetingMode',targeting,TARGETING_OPTIONS)}
                ${isTurretMode(targeting)?field('Degrees of freedom · degrees','state.targetingFreedom',state.targetingFreedom??sub.targetingFreedom??DEFAULT_TARGETING_FREEDOM,'number','1'):''}
                ${transformTable(state)}
                <div class="piece-limits">${pieceTypesFor(doc).map(p=>field(esc(p.name)+' capacity',state.capacities?'state.capacities.'+p.id:'state.capacity',state.capacities?.[p.id]??state.capacity,'number','1')).join('')}</div><label class="check-field"><input data-field="state.ignoreCollision" type="checkbox" ${state.ignoreCollision?'checked':''} ${mode!=='edit'?'disabled':''}/><span>Ignore collision</span></label><h3>Action surfaces</h3><p class="help-text">Drag and drop to target surface</p><div class="two-buttons"><button class="secondary" type="button" data-drag-action="intake" ${activeView!=='edit'||mode!=='edit'?'disabled':''}>＋ Intake</button><button class="secondary" type="button" data-drag-action="outtake" ${activeView!=='edit'||mode!=='edit'?'disabled':''}>＋ Outtake</button></div>${doc.surfaces.filter(a=>a.owner===sub.id&&a.stateId===state.id).map(a=>`<button class="state-action-row" data-select="${esc(a.id)}">${esc(a.name)} · ${a.type}</button>`).join('')}${button('remove-state:'+state.id,'Remove state','danger wide')}</div>`:''}</section>`;
        }).join('')}</div>${button('add-state','＋ Add state','secondary wide add-state')}`;
    }
    else if (surface) {
        html += section('Action surface', field('Name', 'surface.name', surface.name, 'text') + typeField('surface.accepts',acceptedTypes(doc,surface)) + dropdown('Type', 'surface.type', surface.type, [['intake', 'Intake · blue'], ['outtake', 'Outtake · red']]) + `<p class="help-text">Owner: ${esc(nodeName(doc, surface.owner))}</p>`);
        html += section('Face group', `<div class="face-grid">${FACES.map(f => { const taken = doc.surfaces.some(s => s.id !== surface.id && s.owner === surface.owner && s.stateId===surface.stateId && s.type===surface.type && s.faces.includes(f)); return `<label class="face-check ${taken ? 'unavailable' : ''}"><input type="checkbox" data-face="${f}" ${surface.faces.includes(f) ? 'checked' : ''} ${taken || mode !== 'edit' ? 'disabled' : ''}/>${f}</label>`; }).join('')}</div><p class="help-text">A face can have one intake and one outtake.</p>`);
        html += section('Action rate', field('Minimum interval · s', 'surface.interval', surface.interval));
        if (surface.type === 'outtake')
            html += section('Launch configuration', dropdown('Release face', 'releaseFace', surface.faces[0] ?? '+X', surface.faces.map(f => [f, f])) + field('Exit speed · m/s', 'surface.speed', surface.speed) + `<div class="vector-label">Simultaneous game piece outtake</div><div class="two-buttons">${field('Units X · across', 'surface.unitsX', surface.unitsX ?? 1, 'number', '1')}${field('Units Y · up', 'surface.unitsY', surface.unitsY ?? 1, 'number', '1')}</div>` + field('Local yaw · degrees', 'surface.yaw', surface.yaw) + field('Local pitch · degrees', 'surface.pitch', surface.pitch) + vectorFields('Exit angular velocity · deg/s', 'surface.spin', surface.spin) + `<p class="help-text">Yaw/pitch use the subsystem frame (+X at zero). Robot point velocity and angular velocity are added at release. Ball orientation has no aerodynamic effect.</p>`);
        html += section('Surface actions', (surface.type === 'outtake' ? button('simulate', simulating === surface.id ? 'Stop' : 'Simulate', 'secondary wide', 'Keep releasing game pieces to see where they go') : '') + button('delete', 'Delete action surface', 'danger wide'));
    }
    else if (edge) {
        const action = surfaceForEdge(doc, edge);
        html += section(action ? 'Action transition' : 'Directed transfer', `<div class="route-card"><span>${esc(nodeName(doc, edge.source))}</span><span class="muted">to</span><span>${esc(nodeName(doc, edge.target))}</span></div>` + field('Travel time · s', 'edge.duration', edge.duration) + `<p class="help-text">${edge.duration === 0 ? 'Instant · no delay.' : `Effective: ${ticksFor(edge.duration)} ticks · ${(ticksFor(edge.duration) * DT).toFixed(4)} s at 120 Hz.`}</p>`);
        html += section('Scheduling', (action?'<p class="help-text">'+esc(pieceTypesFor(doc).find(p=>p.id===edge.pieceType)?.name ?? pieceTypesFor(doc)[0].name)+'</p>':dropdown('Game piece','edge.pieceType',edge.pieceType ?? pieceTypesFor(doc)[0].id,pieceTypesFor(doc).map(p=>[p.id,p.name]))) + (edge.trigger === 'automatic' ? '' : bindingField('edge.key', edge.key)) + dropdown('Trigger', 'edge.trigger', edge.trigger, TRIGGER_OPTIONS) + (action ? '' : field('Priority · higher first', 'edge.priority', edge.priority, 'number', '1') + field('Concurrent pieces', 'edge.concurrency', edge.concurrency, 'number', '1')) + `<p class="help-text">${edge.trigger === 'automatic' ? 'Runs whenever a compatible piece and space are available. No key is needed.' : 'Transitions finish after the key is released.'} Use 0 seconds for instant action transitions. A cross-subsystem transfer reserves its destination slot and keeps source ownership until delivery.</p>`);
        const metric = snapshot?.edgeMetrics[edge.id];
        if (metric)
            html += section('Last run', `<dl class="metric-list"><dt>Completed deliveries</dt><dd>${metric.deliveries}</dd><dt>Capacity blocked</dt><dd>${(metric.capacityTicks * DT).toFixed(2)} s</dd><dt>Waiting for input</dt><dd>${(metric.inputTicks * DT).toFixed(2)} s</dd><dt>Throughput</dt><dd>${(metric.deliveries / Math.max(DT, snapshot!.tick * DT)).toFixed(2)} /s</dd></dl>`);
        if (!action) html += section('Connection actions', button('delete', 'Remove connection', 'danger wide'));
    }
    else {
        const b = doc.basics;
        html += section('Robot Properties', field('Robot name', 'robot.name', doc.name, 'text') + `<div class="robot-meta"><span>Revision ${doc.revision}</span><span>${esc(seasonFor(doc.seasonId).title)}</span></div>`);
        html += section('Chassis envelope', field('Length · X · in', 'basics.length', b.length) + field('Width · Y · in', 'basics.width', b.width) + field('Height · Z · in', 'basics.height', b.height) + field('Mass · lb', 'basics.mass', b.mass));
        html += section('Drivetrain', dropdown('Base gear ratio · Kraken X60 FOC','gear',gearFor(b.reduction),
            gears.map(g=>[g,`${g} · ${drives[g].reduction}:1 · ${drives[g].fps} ft/s`])));
    }
    $('#inspector').innerHTML = html;
    $('#inspector').querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-field]').forEach(el => el.addEventListener('change', () => {
        const path = el.dataset.field!;
        if(path==='state.capacity'||path.startsWith('state.capacities.')){
            const min=path==='state.capacity'?1:0;
            if(!el.value||!Number.isInteger(Number(el.value))||Number(el.value)<min||Number(el.value)>100){
                toast(`Capacity must be a whole number from ${min} to 100.`);renderInspector();return;
            }
        }
        if(path==='gear'){commit(d=>{d.basics.reduction=drives[el.value as Gear].reduction;});return;}
        if(path==='surface.type'&&surface&&doc.surfaces.some(other=>other.id!==surface.id&&other.type===el.value&&other.owner===surface.owner&&other.stateId===surface.stateId&&other.faces.some(f=>surface.faces.includes(f)))){
            toast('A selected face already has that action type.');renderInspector();return;
        }
        if(path==='scoreSurface.name'&&!el.value.trim()){toast('A scoring surface name is required.');renderInspector();return;}
        if (path === 'face') {
            selectedFace = el.value as Face;
            renderInspector();
            return;
        }
        let value: unknown = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el instanceof HTMLInputElement && el.type === 'number' ? Number(el.value) : el.value;
        if (typeof value === 'number' && !Number.isFinite(value)) {
            toast('Enter a finite number.');
            renderInspector();
            return;
        }
        if(path.endsWith('.accepts'))value=String(value).split(',');
        if(path==='source.enabled')value=value==='true';
        if (path === 'edge.trigger')
            capturingBinding = undefined;
        if (path.endsWith('.key'))
            value = normalizeBinding(String(value)) ?? '';
        if (typeof value === 'number') {
            const typed=value;value=storedValue(path,value);
            if(path.startsWith('bounce.'))value=Math.max(0,Math.min(1,value as number));
            if(path==='goal.points')value=Math.round(Math.max(0,Math.min(1000,value as number)));
            if(path==='goal.capacity')value=Math.round(Math.max(1,Math.min(1000,value as number)));
            if(path==='source.cooldown')value=Math.max(.1,Math.min(300,value as number));
            if(path.startsWith('source.velocity.'))value=Math.max(-20,Math.min(20,value as number));
            if(path==='state.targetingFreedom')value=Math.max(0,Math.min(2*Math.PI,value as number));
            if(inchProperty(path)&&Math.abs(displayValue(path,value as number)-typed)>1e-7)toast(`Rounded to ${displayValue(path,value as number)} in · 0.5-inch grid.`);
        }
        commit(d => {
            if (path === 'releaseFace') {
                const s = d.surfaces.find(s => s.id === selected)!;
                s.faces = [value as Face, ...s.faces.filter(f => f !== value)];
                return;
            }
            const [kind, ...parts] = path.split('.');
            let target: any = kind==='bounce'?d.field!.bounciness:kind==='goal'?d.field!.scoringElements.find(g=>g.id===selected):kind==='source'?d.field!.sources.find(g=>g.id===selected):kind==='scoreSurface'?d.field!.scoringElements.flatMap(g=>g.surfaces).find(s=>s.id===selected):kind === 'robot' ? d : kind === 'basics' ? d.basics : kind === 'sub' ? d.subsystems.find(s => s.id === selected) : kind === 'surface' ? d.surfaces.find(s => s.id === selected) : kind === 'state' ? currentState(d.subsystems.find(s=>s.id===selected)!) : kind === 'stateEdge' ? d.subsystems.find(s=>s.id===selected)!.stateTransitions!.find(e=>e.id===stateEdgeSelection) : d.edges.find(e => e.id === selected);
            for (const p of parts.slice(0, -1))
                target = target[p];
            target[parts.at(-1)!] = value;
            if(kind==='goal'&&parts[0]==='accepts')for(const surface of target.surfaces){surface.accepts=surface.accepts.filter((t:string)=>target.accepts.includes(t));if(!surface.accepts.length)surface.accepts=[target.accepts[0]];}
        });
    }));
    $('#inspector').querySelectorAll<HTMLInputElement>('[data-face]').forEach(el => el.addEventListener('change', () => commit(d => { const s = d.surfaces.find(s => s.id === selected)!, f = el.dataset.face as Face; s.faces = el.checked ? [...s.faces, f] : s.faces.filter(a => a !== f); })));
    $('#inspector').querySelectorAll<HTMLInputElement>('[data-score-face]').forEach(el=>el.addEventListener('change',()=>commit(d=>{const goal=d.field!.scoringElements.find(g=>g.surfaces.some(s=>s.id===selected))!,surface=goal.surfaces.find(s=>s.id===selected)!,face=el.dataset.scoreFace as Face;if(!el.checked&&surface.faces.length===1){toast('A scoring surface must have at least one face.');return;}if(el.checked&&goal.surfaces.some(s=>s.id!==selected&&s.faces.includes(face))){toast('That face already has a scoring surface.');return;}surface.faces=el.checked?[...surface.faces,face]:surface.faces.filter(f=>f!==face);})));
    $('#inspector').querySelectorAll<HTMLInputElement>('[data-default-state]').forEach(el=>el.addEventListener('change',()=>{
        const sub=doc.subsystems.find(s=>s.id===selected)!;
        if(!el.checked){toast('A subsystem must have a default state. Choose another default before removing this one.');renderInspector();return;}
        const before=sub.states!.find(s=>s.isDefault)!;
        commit(d=>{for(const state of d.subsystems.find(s=>s.id===selected)!.states!)state.isDefault=state.id===el.dataset.defaultState;});
        toast(`Default changed from ${before.name}. This replaces the previous default; it does not add another.`);
    }));
}
function addConnection(source:string,target:string,pieceType=pieceTypesFor(doc)[0].id) {
    if (doc.surfaces.some(s => s.id === source || s.id === target)) {
        toast('Action links are permanent. Select the transition to change its binding or time.');
        return;
    }
    if (!validConnection(doc, source, target)) {
        toast('That connection is unsupported. Connect intake → owner, subsystem → subsystem, or owner → outtake.');
        return;
    }
    if (doc.edges.some(e => e.source===source&&e.target===target&&(e.pieceType ?? pieceTypesFor(doc)[0].id)===pieceType)) {
        toast('That route already exists. Select it to edit.');
        return;
    }
    commit(d => { const e = { id: id(), source, target,pieceType,duration: .25, key: 'j', trigger: 'hold' as const, priority: 0, concurrency: 1 }; d.edges.push(e); selected = e.id; });
}
/** A lone robot plays for blue, so points it gives red don't count. */
const soloScore = (s: Snapshot) => s.scores?.blue ?? s.score;
function updateRuntime() {
    const s = snapshot;
    // Only a match has a clock.
    const label = isReplay ? 'Replay' : driveMode === 'practice' ? 'Practice' : '', clock = matchClock(s?.tick ?? 0);
    $('#hud-time').setAttribute('aria-label', label || clock);
    $('#hud-time').innerHTML = label || [...clock].map(c => `<i${c === ':' ? ' class="colon"' : ''}>${c}</i>`).join('');
    $('#hud-time').classList.toggle('word', !!label);
    $('#hud-blue').textContent = String(s?.scores?.blue ?? 0);
    $('#hud-red').textContent = String(s?.scores?.red ?? 0);
    $('#runtime-status').textContent = mode === 'edit' ? '' : driveMode === 'multiplayer' ? (s?.slow ? 'The host’s computer is running slower' : multiplayer.status()) : countdown.active ? 'Match starts in '+countdown.remaining : matchFinished() ? 'Match over · Final score '+soloScore(s!) : s?.slow ? 'Simulation running slower' : s?.blocked[0] ?? `${mode === 'running' ? 'Running' : 'Paused'} · ${s?.tokens.length ?? 0} internal`;
    $('#runtime-status').classList.toggle('warning-text', !!s?.blocked.length || !!s?.slow);
}
function showValidation() { const issues = validate(doc); modal(modalHead('Design check', 'Validation & model scope') + `<div class="modal-body"><div class="notice">Fix errors before driving. Model notes describe the limits of this offline prototype.</div><div class="issue-list">${issues.map(i => `<button class="issue ${i.level}" data-issue="${esc(i.object)}"><span>${i.level === 'error' ? '⚠' : 'ⓘ'}</span><div><strong>${i.level === 'error' ? 'Fix required' : 'Model note'}</strong><p>${esc(displayIssue(i.message))}</p></div></button>`).join('')}</div></div>`); }
const libraryHeader=()=>`<div class="modal-header library-header"><h2>Robots</h2><div class="library-header-actions">${button('tutorial','Tutorial','secondary','Learn PolySim by building a robot step by step')}${button('new','＋ New robot','primary')}${button('close','×','close-button','Close Robots')}</div></div>`;
const libraryToolbar=()=>`<div class="library-toolbar"><label class="field"><span>Season</span><select id="new-season" aria-label="Season">${seasons.map(s=>`<option value="${s.id}" ${s.id===librarySeason?'selected':''}>${esc(s.title)}</option>`).join('')}</select></label></div>`;
let robotRows:RobotRow[]=[],robotSort:Sort={key:'updated',descending:true},openRobot='',robotsNote='',libraryRequest=0;
$<HTMLDialogElement>('#modal').addEventListener('close',()=>{libraryRequest++;$('#tab-library').setAttribute('aria-selected','false');document.querySelectorAll<HTMLElement>('[data-action^="workspace:"]').forEach(tab=>tab.setAttribute('aria-selected',String(tab.dataset.action==='workspace:'+activeView)));});
const previewCache=new Map<string,{revision:number;preview:string}>();
async function showLibrary() {
    const request=++libraryRequest;
    robotRows=[];openRobot='';robotsNote='Loading…';
    modal(libraryHeader()+`<div class="modal-body">${libraryToolbar()}<div id="robot-list" class="robot-list"></div></div>`);
    if(!cloudEnabled()) {
        robotRows=readRobots().filter(r=>r.document.seasonId===librarySeason).map(({document:d,updated,highScore,highScoreBy,highScoreGear})=>({id:d.id,revision:d.revision,name:d.name,creator:'You',updated,subsystems:d.subsystems.length,mine:true,highScore,highScoreBy,highScoreGear}));
        robotsNote='';drawRobots();return;
    }
    drawRobots();
    const me=signedInUser()!,rows=new Map<string,RobotRow>();let loading=2;
    // Sorting needs every robot. Each page holds 50 and shows as soon as it arrives.
    const fetchAll=async(own:boolean)=>{
        let cursor:string|undefined;
        do {
            const page=await cloudLibrary(cursor,librarySeason,own);
            if(request!==libraryRequest)return;
            for(const r of page.items) {
                const hidden=!isPosted(r.id);
                robotMetadata.set(r.id,r);rows.set(r.id,{id:r.id,revision:r.revision,name:r.name,creator:r.creatorName||(r.createdBy===me.sub?me.name:'Unknown'),updated:r.updated,subsystems:r.subsystems,mine:r.createdBy===me.sub,private:hidden,posted:!hidden,...highScoreOf(r.id)});
            }
            cursor=page.cursor;if(!cursor)loading--;
            robotRows=[...rows.values()];robotsNote=loading?'Loading…':'';
            drawRobots();
        } while(cursor);
    };
    try {
        await Promise.all([fetchAll(true),fetchAll(false)]);
        renderShell();
    } catch(e) {
        if(request!==libraryRequest)return;
        robotsNote=e instanceof Error?e.message:'Unable to load robots.';drawRobots(true);
    }
}
function drawRobots(failed=false) {
    const list=$('#robot-list'),focused=list.contains(document.activeElement)?document.activeElement!.closest<HTMLElement>('[data-action]')?.dataset.action:undefined;
    list.innerHTML=(robotRows.length?robotTable(robotRows,robotSort,openRobot,previewCache.get(openRobot)?.preview??'<span>Loading preview…</span>'):'')
        +(robotsNote?`<p class="library-empty">${esc(robotsNote)}${failed?' '+button('library','Retry','secondary'):''}</p>`:robotRows.length?'':'<p class="library-empty">Create your first robot to get started. New here? Try the Tutorial.</p>');
    if(!focused)return;
    const again=Array.from(list.querySelectorAll<HTMLElement>('[data-action]')).find(el=>el.dataset.action===focused);
    (again?.querySelector<HTMLElement>('.robot-name')??again)?.focus({preventScroll:true});
}
/** Only the open robot's picture is drawn, so only its document is fetched. */
async function showPreview() {
    const row=robotRows.find(r=>r.id===openRobot);if(!row)return;
    document.querySelector('.robot-details')?.scrollIntoView({block:'nearest'});
    if(previewCache.get(row.id)?.revision===row.revision)return;
    let preview:string;
    try {
        const robot=cloudEnabled()?await cloudRobot(row.id):readRobots().find(r=>r.document.id===row.id)!.document;
        preview=robotPreview(robot);previewCache.set(row.id,{revision:row.revision,preview});
    } catch {preview='<span>Preview unavailable</span>';}
    const target=document.querySelector<HTMLElement>('[data-preview]');
    if(target?.dataset.preview===row.id)target.innerHTML=preview;
}
/** Shows a private robot to the team. A name that is taken sends the user back to the list to rename it. */
async function postRobot(target: HTMLButtonElement, robotId: string) {
    const row=robotRows.find(r=>r.id===robotId);if(!row)return;
    const unsaved=doc.id===robotId&&dirty?' Your unsaved changes are not included.':'';
    if(await ask(`Post “${row.name}” publicly?`,'Your whole team can see, drive and copy it, and it can set high scores. Once posted, it can’t be changed or renamed.'+unsaved,[['cancel','Cancel','secondary'],['post','Post','primary']])!=='post')return;
    target.disabled=true;target.textContent='Posting…';
    try {
        await postShared(robotId,row.revision);
        Object.assign(row,{private:false,posted:true,updated:new Date().toISOString()});
        toast(`“${row.name}” is posted.`);renderShell();
    } catch(e) {
        if(e instanceof ApiError&&e.code==='NAME_TAKEN') {
            const {mine,suggestion}=(e.details??{}) as {mine?:boolean;suggestion?:string};
            await (mine?ask('Is this a new version?',`You already posted a robot named “${row.name}”. Rename this one first, for example “${suggestion}”.`,[['ok','OK','primary']])
                :ask('That name is taken',`Someone already posted a robot named “${row.name}”. Rename yours, then post it.`,[['ok','OK','primary']]));
        } else toast(e instanceof ApiError&&e.status<500?e.message:'The robot could not be posted. Check your connection and try again.');
    }
    if($<HTMLDialogElement>('#modal').classList.contains('library-dialog'))drawRobots();
}
/** Private robots only. The open robot is renamed too, and keeps any changes that are not saved yet. */
async function renameRobot(robotId: string) {
    const row=robotRows.find(r=>r.id===robotId);if(!row)return;
    const name=await askName('Rename robot',row.name);if(!name)return;
    try {
        const open=doc.id===robotId,known=sharedRevision(robotId);let saved:RobotDocument,current=true;
        if(cloudEnabled()) {
            const latest=await cloudRobot(robotId);
            trackRevision(robotId,latest.revision);
            try {saved=await saveShared({...latest,name});}
            catch(e) {if(known)trackRevision(robotId,known);throw e;}
            // An open copy older than the saved one must still conflict when it is saved.
            current=!open||known===latest.revision;
            if(current)rememberRevision(saved);else trackRevision(robotId,known??0);
        } else {
            const latest=readRobots().find(r=>r.document.id===robotId)!.document;
            saved={...latest,name,revision:latest.revision+1};saveRobot(saved);
        }
        if(open){for(const d of [doc,...undo,...redo])d.name=saved.name;if(current)doc.revision=saved.revision;safeSaveDraft();render();}
        const cached=previewCache.get(robotId);if(cached?.revision===row.revision)cached.revision=saved.revision;
        Object.assign(row,{name:saved.name,revision:saved.revision,updated:new Date().toISOString()});
    } catch(e) {toast(e instanceof ApiError&&e.status<500?e.message:'The robot could not be renamed. Check your connection and try again.');return;}
    if($<HTMLDialogElement>('#modal').classList.contains('library-dialog'))drawRobots();
}
/** Owners only: the server checks too. */
async function deleteRobot(target: HTMLButtonElement, robotId: string) {
    const shared=cloudEnabled(),name=robotRows.find(r=>r.id===robotId)?.name;
    if(name===undefined)return;
    if(!await confirmAction(`Delete “${name}”?`,shared?(isPosted(robotId)?'This deletes the robot and its high score for the whole team. You can’t undo it.':'This deletes the robot and its saved versions. You can’t undo it.'):'This deletes the robot from this browser. You can’t undo it.','Delete robot'))return;
    target.disabled=true;target.textContent='Deleting…';
    try {
        if(shared)await deleteShared(robotId);else removeRobot(robotId);
    } catch(e) {
        target.disabled=false;target.textContent='Delete';
        toast(e instanceof ApiError&&e.status<500?e.message:'The robot could not be deleted. Check your connection and try again.');return;
    }
    if(shared)try {removeCloudRevision(robotId);} catch {/* The robot is gone either way. */}
    else forgetHighScore(robotId);
    previewCache.delete(robotId);robotRows=robotRows.filter(r=>r.id!==robotId);
    const inLibrary=$<HTMLDialogElement>('#modal').open&&$('#modal').classList.contains('library-dialog');
    if(doc.id===robotId)load(createSeasonRobot(doc.seasonId),true,'edit',inLibrary);
    if(inLibrary)drawRobots();
}
function rememberRevision(document: RobotDocument) {
    trackRevision(document.id, document.revision);
    try {writeCloudRevision(document.id, document.revision);} catch {toast('Shared save succeeded. Local recovery storage is unavailable.');}
}
/** Whether the open robot differs from its saved version, or was never saved. */
const unsaved = () => robotEditable && (dirty || !(cloudEnabled() ? sharedRevision(doc.id) : readRobots().some(r => r.document.id === doc.id)));
const askToSave = <T extends string>(answers: Parameters<typeof ask<T>>[2]) => ask('Save your robot?', isPosted(doc.id) ? `You changed “${doc.name}” after posting it. Save your version as a new private robot to play matches.` : `“${doc.name}” isn’t saved. Save it to play matches.`, answers);
/** True once the robot is saved. */
function save() {
    if (!saving) {
        saving = (cloudEnabled() ? saveForTeam() : saveHere()).finally(() => { saving = undefined; renderShell(); });
        renderShell();
    }
    return saving;
}
/** Makes the open robot a new one, along with every step undo and redo can go back to. */
function becomeNewRobot() {
    const old = doc.id, next = id(), gear = driveGears.for(doc);
    for (const d of [doc, ...undo, ...redo]) { d.id = next; d.revision = 0; }
    driveGears.set(doc, gear);
    if (selected === old) selected = doc.id;
    dirty = simulationDirty = true;
    safeSaveDraft();
}
async function saveForTeam(): Promise<boolean> {
    const posted = isPosted(doc.id);
    if (posted && !dirty) { toast('This robot is already saved and posted.'); return true; }
    // Posted robots never change. The new version is a private robot of its own.
    if (posted) { becomeNewRobot(); render(); }
    const captured = clone(doc);
    try {
        const saved = await saveShared(captured); rememberRevision(saved);
        if (doc.id === captured.id) {
            doc.revision = saved.revision;
            dirty = JSON.stringify({...captured, revision:saved.revision}) !== JSON.stringify(doc);
            safeSaveDraft();
        }
        toast(posted ? 'Saved as a new private robot. The posted one stays the same.' : saved.revision === 1 ? 'Saved. Only you can see it until you post it from Robots.' : 'Saved.');
        return true;
    } catch (error) {
        dirty = true;
        if (error instanceof ApiError && error.status === 409) modal(modalHead('Save conflict', 'Robot changed') + `<div class="modal-body"><p>${esc(error.message)}</p>${button('save-copy','Save as copy','primary')}${button('close','Keep editing','secondary')}${button('library','Open Robots','secondary')}</div>`);
        else if (error instanceof ApiError && error.status === 404) modal(modalHead('Unable to save', 'Robot was deleted') + `<div class="modal-body"><p>This robot was deleted from Robots. Save a copy to keep your version.</p>${button('save-copy','Save as copy','primary')}${button('close','Keep editing','secondary')}</div>`);
        else toast(error instanceof Error ? error.message : 'Save failed. Your local draft is preserved.');
        return false;
    }
}
async function saveHere() {
    try {
        doc.revision++; saveRobot(clone(doc)); dirty = false; safeSaveDraft(); toast('Robot saved in this browser.');
        return true;
    } catch {doc.revision--;toast('Could not save: browser storage is full or unavailable.');return false;}
}
/** Checks a finished match against the robot's high score, trying again if the connection drops. */
async function recordScore(robot: RobotDocument, gear: Gear, score: number) {
    const run = activeRunId, before = highScoreOf(robot.id);
    let record: boolean;
    for (let wait = 1000; ; wait *= 3) {
        try { record = cloudEnabled() ? await submitScore(robot.id, score, gear) : saveHighScore(robot.id, score, gear); break; }
        catch (e) {
            if (e instanceof ApiError && e.status < 500 || wait > 9000) {
                toast(e instanceof ApiError && e.status === 404 ? 'This robot was deleted, so its score can’t be saved.' : `Your score of ${score} couldn’t be checked for a high score.`);
                return;
            }
            await new Promise(done => setTimeout(done, wait));
        }
    }
    renderShell();
    if (!record) return;
    if (run !== activeRunId || activeView !== 'drive' || driveMode !== 'match') { toast(`New high score for ${robot.name}: ${score}!`); return; }
    const confetti = Array.from({ length: 48 }, () => `<i style="--x:${(Math.random() * 100).toFixed(1)}%;--delay:${(Math.random() * 2.5).toFixed(2)}s;--turn:${Math.round(Math.random() * 360)}deg"></i>`).join('');
    $('#high-score').innerHTML = `<div class="confetti" aria-hidden="true">${confetti}</div><div class="high-score-card">${button('high-score:close', '×', 'close-button', 'Close')}<h2>New high score!</h2><strong>${score}</strong><p>${esc(robot.name)} · ${gear}</p>${before.highScore ? `<p>Beats ${before.highScore} by ${esc(before.highScoreBy ?? '')}</p>` : ''}${button('restart-drive', 'Play again', 'primary')}</div>`;
    $('#high-score').classList.remove('hidden');
}
function hideHighScore() { $('#high-score').classList.add('hidden'); }
function pauseDrive() {
    countdown.cancel();
    keys.clear();
    virtual.clear();
    if (mode !== 'running') return;
    send({ type: 'pause' });
    mode = 'paused';
    renderShell();
}
const average = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
function currentRun(): SavedRun | undefined {
    if (!snapshot || snapshot.tick === 0 || !runDocument)
        return;
    return { id: activeRunId, name: runDocument.name, created: new Date().toISOString(), document: clone(runDocument), gear: runGear, snapshot: clone(snapshot), replay: isReplay, engine: ENGINE_VERSION, season: seasonFor(runDocument.seasonId).version };
}
function resultCard(run: SavedRun) { const s = run.snapshot, seconds = s.tick * DT; return `<div class="result-card"><div class="eyebrow">${run.replay ? 'RECORDED INPUT RE-SIMULATION' : 'MANUAL · DRIVER-DEPENDENT'}</div><h3>${esc(run.name)}</h3><p class="help-text">Robot rev ${run.document.revision} · ${drives[run.gear ?? gearFor(run.document.basics.reduction)].reduction}:1 · ${seconds.toFixed(2)} s</p><div class="result-metrics"><div><span>Score</span><strong>${s.score}</strong></div><div><span>Pickups</span><strong>${s.pickups}</strong></div><div><span>Releases</span><strong>${s.releases}</strong></div><div><span>Scored / released</span><strong>${s.scored} / ${s.releases}</strong></div><div><span>Mean intake-to-release</span><strong>${s.cycles.length ? average(s.cycles).toFixed(2) + ' s' : '—'}</strong></div><div><span>Release throughput</span><strong>${(s.releases / Math.max(seconds, DT)).toFixed(2)} /s</strong></div></div><p class="help-text">${s.scored} pieces stored in scoring elements. Each accepted piece scores once on contact.</p><p class="result-version">Engine ${esc(run.engine)} · Rapier 0.21.0 · Practice ${esc(run.season)} · Experimental fixture</p></div>`; }
function showResults() {
    const current = currentRun(), saved = readRuns();
    const runs = current ? [current, ...saved.filter(r => r.id !== current.id)] : saved;
    modal(modalHead('Engineering outputs', 'Run results') + `<div class="modal-body results-body">${runs.length ? `<div class="results-toolbar">${button('save-run', 'Save current run', 'primary')}${button('csv', 'Export metrics CSV', 'secondary')}${button('run-json', 'Export run JSON', 'secondary')}</div><div class="comparison-selectors"><label class="field"><span>Run A</span><select id="compare-a">${runs.map((r, i) => `<option value="${i}">${i === 0 && current ? 'Current · ' : ''}${esc(r.name)} · rev ${r.document.revision} · ${(r.snapshot.tick * DT).toFixed(1)} s</option>`).join('')}</select></label><label class="field"><span>Run B</span><select id="compare-b"><option value="-1">Select a saved run to compare</option>${runs.map((r, i) => `<option value="${i}">${esc(r.name)} · rev ${r.document.revision} · ${(r.snapshot.tick * DT).toFixed(1)} s</option>`).join('')}</select></label></div><div id="comparison" class="comparison"></div><div id="edge-results"></div><div class="results-toolbar">${button('replay', 'Re-run recorded inputs from A', 'secondary')}</div><div class="notice">Runs use their saved season and field settings. Manual runs depend on the driver. Re-simulation uses the original robot snapshot and tick-indexed inputs; repeatability is limited to this tested engine/build. Parameters are estimates. No drag, spin lift, flexible pieces, tipping, official FRC rules, or articulated mechanisms are modeled.</div>` : `<div class="empty-state"><div class="empty-icon">◷</div><h3>Make your first run</h3><p>Open Drive, collect balls, and launch toward the target. Your measurements will appear here.</p>${button('close', 'Back to workspace', 'primary')}</div>`}</div>`);
    if (!runs.length)
        return;
    const update = () => {
        const a = Number($<HTMLSelectElement>('#compare-a').value), b = Number($<HTMLSelectElement>('#compare-b').value);
        $('#comparison').innerHTML = resultCard(runs[a]) + (b >= 0 ? resultCard(runs[b]) : '');
        const r = runs[a];
        $('#edge-results').innerHTML = `<h3 class="table-heading">Transfer diagnostics · Run A</h3><div class="table-scroll"><table><thead><tr><th>Connection</th><th>Delivered</th><th>Capacity wait</th><th>Input wait</th><th>Busy</th></tr></thead><tbody>${r.document.edges.map(e => { const m = r.snapshot.edgeMetrics[e.id]; return m ? `<tr><td>${esc(nodeName(r.document, e.source))} → ${esc(nodeName(r.document, e.target))}</td><td>${m.deliveries}</td><td>${(m.capacityTicks * DT).toFixed(2)} s</td><td>${(m.inputTicks * DT).toFixed(2)} s</td><td>${(m.busyTicks / Math.max(1, r.snapshot.tick) * 100).toFixed(1)}%</td></tr>` : ''; }).join('')}</tbody></table></div>`;
        $('#edge-results').insertAdjacentHTML('beforeend', `<p class="help-text">${r.snapshot.escaped?.length ?? 0} pieces retired after leaving the fixture. These remain recorded as unscored, rather than disappearing from the ownership ledger.</p><details class="event-details"><summary>Runtime event log · latest 40 events</summary><div>${r.snapshot.log.map(line => `<p>${esc(line)}</p>`).join('') || '<p>No piece events recorded.</p>'}</div></details>`);
    };
    $('#compare-a').addEventListener('change', update);
    $('#compare-b').addEventListener('change', update);
    update();
    $('[data-action="replay"]').addEventListener('click', () => { const run = runs[Number($<HTMLSelectElement>('#compare-a').value)]; load(run.document); driveGears.set(run.document, run.gear ?? gearFor(run.document.basics.reduction)); start(run.snapshot.recording, run.snapshot.tick); });
    $('[data-action="csv"]').addEventListener('click', () => exportCSV(runs[Number($<HTMLSelectElement>('#compare-a').value)]));
    $('[data-action="run-json"]').addEventListener('click', () => download('polysim-run.json', JSON.stringify(runs[Number($<HTMLSelectElement>('#compare-a').value)], null, 2)));
}
function exportCSV(run: SavedRun) { download('polysim-metrics.csv', metricsCSV(run), 'text/csv'); }
function help() { modal(modalHead('HELP', 'PolySim') + `<div class="modal-body help-body"><div class="help-steps"><div><h3>Edit</h3><p>Select a box and drag its Move, Resize or Rotate handles. The right inspector contains dimensions, capacity, faces and bindings. Hide expands the editor; Inspector restores the pane.</p></div><div><h3>Graph</h3><p>Nodes snap to the dot grid. Drag from an output port onto a destination. Select a connection and drag its highlighted segments to organize the route. Drag a key/time label to slide it along its own transition without moving the line. Select any module or connection to edit it in the inspector.</p></div><div><h3>Drive</h3><p>Choose driver station 1, 2 or 3. The camera stays behind the station and smoothly tracks the robot. WASD moves; left/right arrows rotate. Opening Drive starts play automatically. Leaving Drive pauses play.</p></div></div><p>Click a key binding, then press a keyboard key, gamepad button, trigger, or stick direction. Gamepad labels use the standard controller layout. Yellow fills each box from the bottom according to owned inventory and capacity.</p><p>Save keeps robots in this browser. Export creates a JSON backup.</p><details class="event-details"><summary>Model limits</summary><p>Estimated practice fixture. No official FRC rules, drag, traction, tipping, articulated mechanisms or cloud sharing. Full assumptions appear in Results and the offline documentation.</p></details>${button('close', 'Close', 'primary')}</div>`); }
function removeSelected() {
    if(inspectorScope==='field'){$('#inspector').querySelector<HTMLButtonElement>('[data-action="field:delete"]')?.click();return;}
    const edge = doc.edges.find(e => e.id === selected);
    if (edge && surfaceForEdge(doc, edge)) { toast('This link belongs to its surface action and cannot be removed.'); return; }
    const sub = doc.subsystems.find(s => s.id === selected), surface = doc.surfaces.find(s => s.id === selected), ids = new Set([selected]);
    if (sub)
        doc.surfaces.filter(s => s.owner === sub.id).forEach(s => ids.add(s.id));
    const affected = doc.edges.filter(e => ids.has(e.source) || ids.has(e.target)).length;
    commit(d => {
        d.subsystems = d.subsystems.filter(s => !ids.has(s.id));
        d.surfaces = d.surfaces.filter(s => !ids.has(s.id));
        d.edges = d.edges.filter(e => !ids.has(e.id) && !ids.has(e.source) && !ids.has(e.target));
        for (const x of ids)
            delete d.layout[x];
        selected = d.id;
    });
    toast(`${sub ? 'Subsystem' : surface ? 'Surface' : 'Connection'} removed${affected ? ' with ' + affected + ' connected edges' : ''}. Undo restores the whole edit.`);
}
let padControls=gamepadControls();
function captureKey(key:string){
    const capture=capturingBinding;if(!capture)return;capturingBinding=undefined;
    commit(d=>{const item=capture.path==='stateEdge.key'?d.subsystems.find(s=>s.id===capture.id)?.stateTransitions?.find(e=>e.id===stateEdgeSelection):d.edges.find(e=>e.id===capture.id);if(item)item.key=key;});
}
function sendControls() {
    const online = driveMode === 'multiplayer';
    if (mode === 'edit' || isReplay || (online ? !multiplayer.playing : !workerReady))
        return;
    const {x, y, turn} = keyboardDrive(keys);
    const input: Controls = { x: padControls.x || x, y: padControls.y || y, turn: padControls.turn || turn, held: [...new Set([...keys, ...virtual, ...gamepadHeldBindings(driven(),padControls.held)])].filter(k => !!normalizeBinding(k)).sort() };
    if (online) {
        // Forward is away from the driver, and red drives from the far wall.
        const side = multiplayer.me?.alliance === 'red' ? -1 : 1;
        multiplayer.setControls({ ...input, x: input.x * side, y: input.y * side });
        return;
    }
    send({ type: 'controls', controls: input });
}
document.addEventListener('click', async e => {
    const bind = (e.target as Element).closest<HTMLButtonElement>('[data-bind]');
    if (bind && !bind.disabled) {
        capturingBinding = capturingBinding?.id === selected && capturingBinding.path === bind.dataset.bind ? undefined : { id: selected, path: bind.dataset.bind! };
        renderInspector();
        return;
    }
    if (capturingBinding) {
        capturingBinding = undefined;
        renderInspector();
    }
    const issue = (e.target as Element).closest<HTMLElement>('[data-issue]');
    if (issue) {
        close();
        select(issue.dataset.issue!);
        return;
    }
    const selection = (e.target as Element).closest<HTMLElement>('[data-select]');
    if (selection) {
        select(selection.dataset.select === 'robot' ? doc.id : selection.dataset.select!);
        if ((e.target as Element).closest('.subsystem-name') && mode === 'edit') {
            const name = document.querySelector<HTMLInputElement>('.selected-subsystem-name input');
            name?.focus();
            name?.select();
        }
        return;
    }
    const target = (e.target as Element).closest<HTMLButtonElement>('[data-action]');
    if (!target || target.disabled)
        return;
    const action = target.dataset.action!;
    if(action.startsWith('mp:')){await multiplayer.handle(action.slice(3));return;}
    if(multiplayer.playing&&action!=='close'){if(action!=='workspace:drive'&&action!=='drive:multiplayer')toast(multiplayer.session!.hosting?'End the match first.':'Leave the match first.');return;}
    if(action==='tutorial'){tutorial.start();return;}
    if(action==='scope:field'&&!canEditField())return;
    if(action.startsWith('scope:')){inspectorScope=action==='scope:field'?'field':'robot';selected=doc.id;if(activeView!=='edit')setWorkspaceView('edit');render();return;}
    if(action.startsWith('field:') || action==='add'&&inspectorScope==='field'){
        if(mode!=='edit'){toast('Return to Edit to change the field.');return;}
        if(action==='field:add-goal'||action==='add'){commit(d=>{const goal={id:id(),name:'Scoring element',position:[seasonFor(d.seasonId).start[0],1.5,.5] as Vec3,size:[.3048,.3048,.3048] as Vec3,yaw:0,pitch:0,roll:0,points:1,capacity:1,accepts:pieceTypesFor(d).map(p=>p.id),surfaces:[]};d.field!.scoringElements.push(goal);selected=goal.id;});return;}
        if(action==='field:add-source'){commit(d=>{const source={id:id(),name:'Human-player release',position:[seasonFor(d.seasonId).start[0],1.5,1] as Vec3,velocity:[0,0,-1] as Vec3,pieceType:pieceTypesFor(d)[0].id,enabled:true,mode:'proximity' as const,proximity:1.5,cooldown:1.5};d.field!.sources.push(source);selected=source.id;});return;}
        if(action==='field:delete'){commit(d=>{const parent=d.field!.scoringElements.find(g=>g.surfaces.some(s=>s.id===selected));if(parent){parent.surfaces=parent.surfaces.filter(s=>s.id!==selected);selected=parent.id;}else{d.field!.scoringElements=d.field!.scoringElements.filter(g=>g.id!==selected);d.field!.sources=d.field!.sources.filter(g=>g.id!==selected);selected=d.id;}});return;}
    }

    if (action === 'close') {
        close();
        return;
    }
    if(action==='drive:multiplayer'){if(activeView==='drive'&&driveMode!=='multiplayer')openMultiplayer();return;}
    if(action==='drive:practice'||action==='drive:match'){
        if(activeView!=='drive')return;
        const next=action==='drive:match'?'match':'practice';
        if(next===driveMode&&!isReplay)return;
        if(next==='match'&&unsaved()) {
            pauseDrive();
            const answer=await askToSave([['cancel','Cancel','secondary'],['save','Save and play','primary']]);
            if(answer!=='save'||!await save()){resumeDrive();return;}
            if(activeView!=='drive')return;
        }
        leaveMultiplayer();driveMode=next;start();
        return;
    }
    if(action.startsWith('gear:')){
        const online=driveMode==='multiplayer',robot=online?multiplayer.picked:doc,gear=action.slice(5) as Gear,own=gearFor(robot.basics.reduction);
        if(activeView!=='drive'||driveGears.for(robot)===gear)return;
        driveGears.set(robot,gear);
        if(gear!==own)toast(`Driving in ${gear}. The robot itself stays in ${own}.`);
        if(online){multiplayer.useRobot();renderShell();}else start();
        return;
    }
    if(action==='restart-drive'){if(activeView==='drive'){keys.clear();virtual.clear();start();}return;}
    if(action.startsWith('graph-mode:')){graphMode=action.slice(11) as 'travel'|'states';stateEdgeSelection='';if(!stateOwner)stateOwner=doc.subsystems[0]?.id??'';render();graph.fit();return;}
    if(action.startsWith('toggle-state:')){const sid=action.slice(13),sub=doc.subsystems.find(s=>s.states!.some(t=>t.id===sid))!;openStates[sub.id]=openStates[sub.id]===sid?undefined:sid;selected=sub.id;stateOwner=sub.id;stateEdgeSelection='';render();return;}
    if(action==='add-state'){
        const sub=doc.subsystems.find(s=>s.id===selected)||doc.subsystems.find(s=>s.id===stateOwner);if(!sub)return;
        if(sub.states!.length>=20){toast('A subsystem can have at most 20 states.');return;}
        commit(d=>{const owner=d.subsystems.find(s=>s.id===sub.id)!;const state=addState(d,owner,currentState(owner));openStates[owner.id]=state.id;selected=owner.id;stateOwner=owner.id;stateEdgeSelection='';});graph.fit();return;
    }
    if(action.startsWith('remove-state:')){
        const sub=doc.subsystems.find(s=>s.id===selected)!,sid=action.slice(13),state=sub.states!.find(t=>t.id===sid)!;
        if(state.isDefault){toast('A subsystem must have a default state. Set another state as default before removing this one.');return;}
        commit(d=>{const owner=d.subsystems.find(s=>s.id===selected)!;owner.states=owner.states!.filter(t=>t.id!==sid);owner.stateTransitions=owner.stateTransitions!.filter(e=>e.source!==sid&&e.target!==sid);delete owner.stateLayout![sid];const ids=new Set(d.surfaces.filter(a=>a.owner===owner.id&&a.stateId===sid).map(a=>a.id));d.surfaces=d.surfaces.filter(a=>!ids.has(a.id));d.edges=d.edges.filter(e=>!ids.has(e.source)&&!ids.has(e.target));for(const id of ids)delete d.layout[id];openStates[owner.id]=owner.states!.find(t=>t.isDefault)!.id;});return;
    }
    if(action==='delete-state-edge'){commit(d=>{const sub=d.subsystems.find(s=>s.id===selected)!;sub.stateTransitions=sub.stateTransitions!.filter(e=>e.id!==stateEdgeSelection);stateEdgeSelection='';});return;}
    if (action.startsWith('edit-transition:')) { select(action.slice(16)); return; }
    if (action === 'signout') {
        try {await signOut();} catch {toast('Unable to sign out. Check your connection and retry.');}
        return;
    }
    if (action === 'save-copy') {
        close(); becomeNewRobot(); doc.name += ' copy'; safeSaveDraft(); render();
        toast('Copy created. Save it to keep it.'); return;
    }
    if (action === 'save') {
        if (robotEditable && !saving) await save();
        return;
    }
    if (action === 'undo' && robotEditable && undo.length) {
        redo.push(clone(doc));
        stepTo(undo.pop()!);
        return;
    }
    if (action === 'redo' && robotEditable && redo.length) {
        undo.push(clone(doc));
        stepTo(redo.pop()!);
        return;
    }
    if (action === 'add') {
        commit(d => { const s = newSubsystem(); d.subsystems.push(s); selected = s.id; });
        requestAnimationFrame(() => graph.fit());
        return;
    }
    if (action.startsWith('surface:')) {
        const sub = doc.subsystems.find(s => s.id === selected);
        if (!sub)
            return;
        assignFace(sub.id,selectedFace,action.split(':')[1] as Surface['type']);
        return;
    }
    if(action==='remove-sub'&&doc.subsystems.some(s=>s.id===selected)){removeSelected();return;}
    if (action === 'delete') {
        removeSelected();
        return;
    }
    if (action === 'duplicate') {
        const original = doc.subsystems.find(s => s.id === selected);
        if (!original)
            return;
        commit(d=>{const sub=duplicateSubsystem(d,original);selected=sub.id;openStates[sub.id]=sub.states!.find(s=>s.isDefault)!.id;});
        toast('Subsystem and states duplicated.');
        return;
    }
    if (action.startsWith('workspace:')) {
        if (action === 'workspace:drive' && activeView !== 'drive' && driveMode !== 'multiplayer' && !validate(doc).some(i => i.level === 'error')) {
            await saving;
            const answer = unsaved() ? await askToSave([['skip', 'Practice without saving', 'secondary'], ['save', 'Save and drive', 'primary']]) : 'skip';
            if (!answer || answer === 'save' && !await save()) return;
        }
        if(action!=='workspace:edit')inspectorScope='robot';
        setWorkspaceView(action.slice(10) as WorkspaceView);
        return;
    }
    if (action.startsWith('transform:')) {
        transformMode = action.slice(10) as 'translate' | 'scale' | 'rotate';
        drawing = false;
        viewport?.setDrawing(false);
        viewport?.setTransformMode(transformMode);
        renderShell();
        return;
    }
    if (action === 'guides') {
        guides = !guides;
        try { localStorage.setItem(GUIDES, guides ? 'on' : 'off'); } catch { /* It still works until the page closes. */ }
        viewport?.setGuides(guides);
        if (guides) viewport?.reveal();
        renderShell();
        return;
    }
    if (action === 'simulate') {
        simulating = simulating === selected ? '' : selected;
        if (simulating && activeView !== 'edit') setWorkspaceView('edit');
        else render();
        if (simulating) viewport?.reveal();
        return;
    }
    if (action === 'properties:hide') {
        setPropertiesVisible(false);
        return;
    }
    if (action === 'properties:show') {
        setPropertiesVisible(true);
        return;
    }
    if (action.startsWith('station:')) {
        driverStation = Number(action.slice(8)) as DriverStation;
        viewport?.setDriveView(true, driverStation);
        renderShell();
        return;
    }
    if (action === 'graph-fit') {
        graph.fit();
        return;
    }
    if (action === 'validation') {
        showValidation();
        return;
    }
    if (action === 'library') { await showLibrary(); return; }
    if (action.startsWith('sort:')) { robotSort = nextSort(robotSort, action.slice(5) as SortKey); drawRobots(); return; }
    if (action.startsWith('robot:')) { openRobot = openRobot === action.slice(6) ? '' : action.slice(6); drawRobots(); await showPreview(); return; }
    if (action === 'high-score:close') { hideHighScore(); return; }
    if (action === 'new') {
        // The tutorial scores coral, so its robot always plays REEFSCAPE.
        const next=createSeasonRobot(tutorial.active ? 'reefscape-2025' : $<HTMLSelectElement>('#new-season')?.value ?? librarySeason);
        next.name = 'Untitled robot';
        next.revision = 0;
        next.subsystems = [];
        next.surfaces = [];
        next.edges = [];
        next.layout = {};
        load(next);
        return;
    }
    if (action === 'sample') {
        load(createSeasonRobot(librarySeason));
        return;
    }
    if (action.startsWith('open:') || action.startsWith('copy:') || action.startsWith('edit:')) {
        try {
            const next = cloudEnabled() ? await cloudRobot(action.slice(5)) : clone(readRobots().find(r => r.document.id === action.slice(5))!.document);
            if (cloudEnabled()) rememberRevision(next);
            if (action.startsWith('copy:')) {next.id = id();next.name += ' copy';next.revision = 0;}
            const editable=!cloudEnabled() || action.startsWith('copy:') || robotMetadata.get(next.id)?.createdBy===signedInUser()?.sub;
            load(next,editable,action.startsWith('open:')?'drive':editable?'edit':'drive');
        } catch (error) {toast(error instanceof Error ? error.message : 'Unable to open robot.');}
        return;
    }
    if (action.startsWith('post:')) { await postRobot(target, action.slice(5)); return; }
    if (action.startsWith('rename:')) { await renameRobot(action.slice(7)); return; }
    if (action.startsWith('delete-robot:')) { await deleteRobot(target, action.slice(13)); return; }
    if (action === 'results') {
        if (mode === 'running') {
            send({ type: 'pause' });
            mode = 'paused';
            render();
        }
        showResults();
        return;
    }
    if (action === 'save-run') {
        const run = currentRun();
        if (!run) {
            toast('Open Drive to play first.');
            return;
        }
        try {
            saveRun(run);
            toast('Run saved locally with robot snapshot and recorded inputs.');
            showResults();
        }
        catch {
            toast('Browser storage is full. Export the run JSON instead.');
        }
        return;
    }
    if (action === 'help') {
        help();
        return;
    }
});
window.addEventListener('keydown', e => {
    if (capturingBinding) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const key=normalizeBinding(e.key)??normalizeBinding(e.code);
        if(key)captureKey(key);
        return;
    }
    const editing = (e.target as Element).matches('input,select,textarea,[contenteditable="true"]') || dialogOpen();
    if (editing)
        return;
    if (activeView === 'edit' && viewport?.navigateKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
    }
    if (mode === 'edit' && (e.ctrlKey || e.metaKey) && ['s', 'z'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        $<HTMLButtonElement>(`[data-action="${e.key.toLowerCase() === 's' ? 'save' : e.shiftKey ? 'redo' : 'undo'}"]`).click();
        return;
    }
    const key = normalizeBinding(e.key) ?? normalizeBinding(e.code);
    if (!key)
        return;
    const bound = [...driven().edges,...driven().subsystems.flatMap(s=>s.stateTransitions ?? [])].some(s => activeBinding(s) === key);
    if (mode !== 'edit' && (bound || ['w', 'a', 's', 'd', 'arrowleft', 'arrowright'].includes(key))) {
        e.preventDefault();
        e.stopPropagation();
    }
    if (!e.repeat) {
        keys.add(key);
        sendControls();
    }
}, true);
window.addEventListener('keyup', e => {
    const key = normalizeBinding(e.key) ?? normalizeBinding(e.code);
    if (key)
        keys.delete(key);
    sendControls();
});
function loseFocus() {
    countdown.cancel();
    padControls=gamepadControls();
    // A match runs on without you; your robot just stops.
    if (driveMode === 'multiplayer') { releaseControls(); return; }
    keys.clear();
    virtual.clear();
    if (workerReady) send({ type: 'controls', controls: { x: 0, y: 0, turn: 0, held: [] } });
    if (mode === 'running') {
        send({ type: 'pause' });
        mode = 'paused';
        render();
    }
}
window.addEventListener('blur', loseFocus);
window.addEventListener('focus', () => { if (activeView === 'drive' && !document.hidden) resumeDrive(); });
$<HTMLDialogElement>('#modal').addEventListener('close', () => { if (activeView === 'drive') resumeDrive(); });
document.addEventListener('visibilitychange', () => {
    if (document.hidden) loseFocus();
    else if (activeView === 'drive') resumeDrive();
});
let previousPadHeld=new Set<string>();
setInterval(()=>{
    const pad=Array.from(navigator.getGamepads?.()??[]).find(p=>p?.connected);
    const previous=padControls;padControls=gamepadControls(document.hidden||!document.hasFocus()?undefined:pad);
    const rising=padControls.held.find(key=>!previousPadHeld.has(key));
    previousPadHeld=new Set(padControls.held);
    if(capturingBinding && rising)captureKey(rising);
    if(mode==='running' && !isReplay && (pad||previous.held.length||previous.x||previous.y||previous.turn))sendControls();
},33);
window.addEventListener('gamepaddisconnected', loseFocus);
render();
requestAnimationFrame(() => graph.fit());
function setPropertiesVisible(visible: boolean) {
    propertiesVisible = visible;
    $('#workspace').dataset.properties = visible ? 'visible' : 'hidden';
    document.querySelectorAll<HTMLElement>('[data-action="properties:show"]').forEach(b => {
        b.classList.toggle('hidden', visible);
        b.setAttribute('aria-expanded', String(visible));
    });
    if (activeView === 'graph') requestAnimationFrame(() => graph.fit());
}
function resumeDrive() {
    if (dialogOpen()) return;
    if (driveMode === 'multiplayer') {
        if (mode === 'edit') { mode = 'paused'; render(); }
        multiplayer.setVisible(true);
        return;
    }
    if (pendingPlay || countdown.active || mode === 'running') return;
    if(!simulationDirty&&matchFinished()){
        mode='paused';
        render();
        return;
    }
    if (simulationDirty || !snapshot || !workerReady || snapshot.tick >= runLimit) {
        start();
        return;
    }
    play();
    render();
}
function setWorkspaceView(view: WorkspaceView) {
    if (!['edit', 'graph', 'drive'].includes(view)) return;
    if(!robotEditable && view!=='drive')return;
    const previous = activeView;
    activeView = view;
    if (view !== 'drive') { countdown.cancel(); hideHighScore(); }
    if (view !== 'drive' && driveMode === 'multiplayer') multiplayer.setVisible(false);
    if (view !== 'drive' && mode !== 'edit') {
        if (workerReady || pendingPlay) send({ type: 'pause' });
        mode = 'edit';
        pendingPlay = false;
        keys.clear();
        virtual.clear();
    }
    $('#workspace').dataset.view = view;
    $('.stage').setAttribute('aria-label', view === 'drive' ? 'Drive view' : '3D editor');
    document.querySelectorAll<HTMLElement>('[data-action^="workspace:"]').forEach(tab => {
        const active = tab.dataset.action === 'workspace:' + view;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
    });
    viewport?.setDriveView(view === 'drive', driverStation);
    viewport?.setEditing(robotEditable && view === 'edit' && mode === 'edit');
    render();
    if (view === 'drive' && previous !== 'drive') resumeDrive();
    requestAnimationFrame(() => { if (view === 'graph') graph.fit(); });
}
if (!cloudEnabled()) for (const r of readRobots()) noteHighScore(r.document.id, r);
// Robots always opens first. Closing it shows the last robot.
void showLibrary();
setWorkspaceView(robotEditable?activeView:'drive');
if(cloudEnabled() && !robotEditable){
    const draftId=doc.id;
    void cloudRobot(draftId).then(()=>{if(doc.id!==draftId)return;robotEditable=robotMetadata.get(draftId)?.createdBy===signedInUser()?.sub;renderShell();}).catch(()=>{});
}

document.addEventListener('change',e=>{const input=e.target as HTMLSelectElement;if(input.id==='new-season'){librarySeason=input.value;void showLibrary();}});
