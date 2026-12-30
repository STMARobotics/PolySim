import {bindingLabel,normalizeBinding} from '../../contracts/bindings';
import {faceFrame,launchDirection,orientation,rotate3} from '../../contracts/geometry';
import {snapPosition,snapSize} from '../../contracts/inch-grid';
import {validate,type RobotDocument,type SubsystemState,type Surface,type Vec3} from '../../contracts/model';
import {ANY_STATE,newSubsystem} from '../../contracts/states';
import {isTurretMode} from '../../contracts/targeting';
import {acceptedTypes} from '../../seasons/registry';

/** The screen a step happens on. Travel and states are the two graphs. */
export type Place='library'|'edit'|'travel'|'states'|'drive';
/** Something to highlight: page elements, the front of a subsystem in 3D, or an outtake's dotted line. */
export type Spot=string|{front:string}|{path:string};
export interface Scene {
    document:RobotDocument;
    view:'edit'|'graph'|'drive';
    graphMode:'travel'|'states';
    /** The subsystem whose states graph is showing. */
    stateOwner:string;
    /** Whether the dotted scoring heights are showing. */
    guides:boolean;
    /** States that have been open since the step began. */
    seen:ReadonlySet<string>;
    /** Whether the step's control has been clicked. */
    clicked:boolean;
    /** What is in a field the user is still typing in. */
    typed(selector:string):string|undefined;
    /** Robots are saved on the server and can be posted for the team, not only kept in this browser. */
    shared:boolean;
    /** The user's own robot, if it has changes that a new robot would replace. */
    unsaved?:string;
}
type From<T>=(parts:Parts,scene:Scene)=>T;
/** Something the user has to do, and whether it is done. */
export type Check=readonly [label:string,done:boolean];
export interface Step {
    chapter:string;
    at:Place;
    text:string|From<string>;
    /** What has to be selected. It is selected when the step begins. */
    on?:From<string|undefined>;
    show?:From<(Spot|undefined)[]>;
    /** Animated from the first spot to the second. */
    drag?:From<[Spot,Spot]|undefined>;
    /** Points the camera at the robot, or at an outtake's dotted line. */
    look?:'robot'|'path';
    /** Puts the panel in the middle of the page. */
    centered?:true;
    /** The nodes to zoom the graph to. Without them it shows everything. */
    near?:From<(string|undefined)[]>;
    /** What the user has to do first, as checkboxes. The button is disabled until all of them are checked. */
    checks?:From<readonly Check[]>;
    /** The button's label. Without one there is no button or checkboxes: the click the step asks for opens another screen, and the tutorial follows. */
    next?:string;
    /** A control that only works during this step. */
    click?:string;
    /** Help with a mistake while something is unchecked. */
    hint?:From<string|undefined>;
    /** A setting that has to be put right before the button works again. */
    todo?:From<string|undefined>;
    /** Something worth fixing. Pressing the button again goes on anyway. */
    advice?:From<string|undefined>;
    /** What the step adds to the robot. If it is undone later, the tutorial comes back here. */
    makes?:(parts:Parts)=>unknown;
}

/** The robot the user is building, by the role each subsystem plays in the tutorial. */
export function partsOf(d:RobotDocument) {
    const [intake,effector]=d.subsystems,[start,score]=effector?.states??[];
    const collects=d.surfaces.filter(s=>s.owner===intake?.id),releases=d.surfaces.filter(s=>s.owner===effector?.id);
    const pick=collects.find(s=>s.type==='intake'&&facesFront(d,s))??collects[0];
    const shoot=score&&releases.find(s=>s.stateId===score.id);
    const link=(source?:string,target?:string)=>d.edges.find(e=>e.source===source&&e.target===target&&e.pieceType==='coral');
    const move=(source?:string,target?:string)=>effector?.stateTransitions?.find(e=>e.source===source&&e.target===target);
    return {
        robot:d,intake,effector,rest:intake?.states?.[0],start,score,pick,shoot,
        /** An outtake that went on the starting state by mistake. */
        stray:releases.find(s=>s.stateId===start?.id),
        collect:link(pick?.id,intake?.id),transfer:link(intake?.id,effector?.id),release:link(effector?.id,shoot?.id),
        up:move(start?.id,score?.id),down:move(score?.id,start?.id),
    };
}
export type Parts=ReturnType<typeof partsOf>;

const INCH=.0254;
function bounds({position,size,yaw,pitch,roll}:SubsystemState) {
    const q=orientation(yaw,pitch,roll),edges=size.map((n,i)=>rotate3([0,1,2].map(axis=>axis===i?n/2:0) as Vec3,q));
    const half=[0,1,2].map(axis=>edges.reduce((sum,edge)=>sum+Math.abs(edge[axis]),0));
    return {min:position.map((n,i)=>n-half[i]),max:position.map((n,i)=>n+half[i])};
}
function facesFront(d:RobotDocument,s:Surface) {
    const owner=d.subsystems.find(b=>b.id===s.owner);
    return !!owner&&s.faces.some(face=>faceFrame(owner,{...s,faces:[face]}).normal[0]>.6);
}
const input=(path:string)=>`[data-field="${path}"]`,field=(path:string)=>`.field:has(${input(path)})`,row=(path:string)=>`tr:has(${input(path)})`,section=(path:string)=>`.inspector-section:has(${input(path)})`;
const keyField=(path:string)=>`.field:has([data-bind="${path}"])`,action=(name:string)=>`[data-action="${name}"]`;
const listed=(id?:string)=>id&&`#tree [data-select="${id}"]`,heading=(id?:string)=>id&&`.state-heading:has([data-default-state="${id}"])`;
const node=(id?:string)=>id&&`[data-node="${id}"]`,label=(id?:string)=>id&&`[data-edge-label="${id}"]`,port=(id?:string)=>id&&`[data-out="${id}"]`;
const NAME='.tree-row.selected',INSPECTOR='#inspector',GRAPH='#graph';
const drag=(from?:Spot,to?:Spot):[Spot,Spot]|undefined=>from&&to?[from,to]:undefined;

const DRIVING=['w','a','s','d','arrowleft','arrowright'];
/** Driving and scoring each need a free key. */
function badKey(key:string|undefined,taken?:string) {
    const pressed=normalizeBinding(key??'');
    if(!pressed)return 'Click Key and press a key first.';
    if(DRIVING.includes(pressed))return `${bindingLabel(pressed)} already drives the robot. Pick another key.`;
    if(pressed===normalizeBinding(taken??''))return `${bindingLabel(pressed)} already runs your intake. Pick another key.`;
}
const key=(edge?:{key:string})=>`<kbd>${bindingLabel(edge?.key??'')}</kbd>`;
const coralOnly=(d:RobotDocument,s?:Surface):Check=>['Coral chosen',!!s&&acceptedTypes(d,s).join()==='coral'];
const NAME_INPUT='#inspector-name';
/** Counts as soon as it is typed, so the button is ready to click. */
function renamed(s:Scene,selector:string,name:string|undefined,old:string):Check {
    const now=(s.typed(selector)??name??'').trim();
    return ['Renamed',!!now&&now!==old];
}
function setTo(s:Scene,path:string,value:number|undefined,wanted:number):Check {
    const typed=s.typed(input(path));
    return [`Set to ${wanted}`,typed===undefined?value===wanted:typed.trim()!==''&&Number(typed)===wanted];
}
const differs=(a:Vec3,b:Vec3)=>a.some((n,i)=>Math.abs(n-b[i])>.001);
/** Moved at all, from where a new subsystem appears or from another state. */
const moved=(state?:SubsystemState,from:{position:Vec3}|undefined=newSubsystem()):Check=>['Moved',!!state&&!!from&&differs(state.position,snapPosition(from.position))];
const resized=(state?:SubsystemState):Check=>['Resized',!!state&&differs(state.size,snapSize(newSubsystem().size))];

function intakeAdvice(d:RobotDocument,state:SubsystemState) {
    const {min,max}=bounds(state);
    if(min[2]>5*INCH)return 'It’s too high to reach coral on the floor. Lower it.';
    if(min[2]<-INCH)return 'It’s below the floor. Raise it a little.';
    if(max[0]<=d.basics.length/2)return 'It has to stick out past the front of the robot. Drag the red arrow.';
}
function startAdvice(d:RobotDocument,state:SubsystemState) {
    const {min,max}=bounds(state),{length,width}=d.basics;
    if(Math.max(...state.size)>13*INCH)return 'Make it smaller. About 8 inches on each side is plenty.';
    if(min[2]<0)return 'It’s below the floor. Raise it a little.';
    if(Math.max(max[0]/length,-min[0]/length,max[1]/width,-min[1]/width)<.35)return 'Move it closer to the edge of the robot.';
}
function scoreAdvice(state:SubsystemState) {
    const height=state.position[2]/INCH;
    if(height<28)return 'That’s too low for L2. Raise it to a Z of about 32.';
    if(height>34)return 'That’s too high for L2. Lower it to a Z of about 32.';
}
/** Yaw turns from the box's front, not from the side the piece leaves, so the two can disagree. */
function yawAdvice({effector,score,shoot}:Parts) {
    if(!effector||!score||!shoot?.faces.length)return;
    const owner={...effector,...score,id:effector.id,name:effector.name},{normal,q}=faceFrame(owner,shoot),out=launchDirection({...shoot,pitch:0},q);
    const across=Math.hypot(normal[0],normal[1]);
    if(across<.3||(normal[0]*out[0]+normal[1]*out[1])/across>.5)return;
    const yaw=[0,90,180,-90].find(degrees=>{const to=launchDirection({...shoot,pitch:0,yaw:degrees*Math.PI/180},q);return (normal[0]*to[0]+normal[1]*to[1])/across>.9;});
    return `The coral leaves one side but heads another way.${yaw===undefined?'':` Set yaw to ${yaw}.`}`;
}

const mouse=(part:string)=>`<svg viewBox="0 0 24 34" aria-hidden="true"><rect x="1.5" y="1.5" width="21" height="31" rx="10.5"/>${part}</svg>`;
const camera=`<span class="tut-mouse"><span>${mouse('<path d="M12 1.5a10.5 10.5 0 0 1 10.5 10.5v2H12Z"/>')}<b>Rotate</b>Hold right, drag</span><span>${mouse('<path d="M9.5 5h5v9h-5Z"/>')}<b>Pan</b>Hold wheel, drag</span><span>${mouse('<path d="M12 4l4 5H8Zm0 12l4-5H8Z"/>')}<b>Zoom</b>Scroll</span></span>`;

type Draft=Omit<Step,'chapter'|'at'|'on'>;
/** Steps that share a screen and a selection. */
const group=(chapter:string,at:Place,on:Step['on'],...drafts:Draft[]):Step[]=>drafts.map(draft=>({chapter,at,...(on&&{on}),...draft}));
/** Steps that only need a few nodes of the graph. */
const closeUp=(near:Step['near'],list:Step[]):Step[]=>list.map(step=>({...step,near}));

export const steps:readonly Step[]=[
    ...group('Welcome','library',undefined,
        {next:'Got it',text:'<b>Welcome to PolySim!</b> Use it to quickly design and test robot <b>architectures</b>. Create robots you can take into multiplayer in just a few minutes.'},
        {click:'new',checks:(_,s)=>[['New robot created',s.clicked]],show:()=>[action('new')],
            text:(_,s)=>`Let’s build a robot that scores coral. Click <b>＋ New robot</b>.${s.unsaved?`<br><br><b>Careful:</b> ${s.unsaved} has changes you haven’t saved, and the new robot replaces it. To keep them, choose Leave and save first.`:''}`}),
    ...group('Welcome','edit',undefined,
        {click:'workspace:edit',checks:(_,s)=>[['Edit clicked',s.clicked]],show:()=>['#tab-edit'],text:'Here’s your new robot. You build it in the <b>Edit</b> view, and this button always brings you back here. Click <b>Edit</b>.'},
        {next:'Ok',show:()=>['#workspace'],text:'This whole area is the Edit view. You shape the robot on the left and change its details on the right.'},
        {next:'Got it',show:()=>['.stage'],text:'This is the <b>editor</b>. It shows your robot in 3D, standing on the field. You’ll add subsystems here and move them around.'},
        {next:'Feels good',show:()=>['#viewport'],text:`The camera works just like <b>Onshape</b>. Try it!${camera}<small>No mouse? Arrow keys rotate. <kbd>Z</kbd> and <kbd>Shift</kbd> <kbd>Z</kbd> zoom.</small>`}),

    ...group('Your robot','edit',p=>p.robot.id,
        {look:'robot',next:'Let’s go',show:()=>['.robot-row',INSPECTOR],text:'Right now your robot is just a drivetrain. <b>Robot Properties</b> are the settings for the whole robot. Let’s go through them.'},
        {next:'Named it',show:()=>[field('robot.name')],text:'<b>Robot name.</b> Rename it to <b>&lt;your name&gt; tutorial bot</b>, like “Alex tutorial bot”.',checks:(p,s)=>[renamed(s,input('robot.name'),p.robot.name,'Untitled robot')]},
        {next:'Ok',show:()=>[field('basics.length')],text:'<b>Length</b> is the frame from front to back, in inches.'},
        {next:'Ok',show:()=>[field('basics.width')],text:'<b>Width</b> is the frame from side to side.'},
        {next:'Got it',show:()=>[field('basics.height')],text:'<b>Height</b> is how tall the drivetrain is, not the whole robot.'},
        {next:'Next',show:()=>[field('basics.mass')],text:'<b>Mass</b> is what the whole robot weighs, in pounds. It matters when robots push each other. It doesn’t change how fast you speed up.'},
        {next:'Makes sense',show:()=>[field('gear')],text:'<b>Base gear ratio</b> is how the drivetrain is geared. <b>R1</b> speeds up fastest. <b>R3</b> has the highest top speed. <b>R2</b> is in between.'}),

    ...group('Ground intake','edit',undefined,
        {click:'add',show:()=>[action('add')],next:'Next',checks:p=>[['Subsystem added',!!p.intake]],makes:p=>p.intake,text:'A robot is made of <b>subsystems</b>, like an intake, an elevator or an end effector. Each one can hold game pieces and pass them on. Click <b>＋ Subsystem</b> to add your first one.'}),
    ...group('Ground intake','edit',p=>p.intake?.id,
        {next:'Ok',show:()=>[NAME],text:'Here’s your subsystem. Click its name, <b>New subsystem</b>, and rename it to <b>Intake</b>.',checks:(p,s)=>[renamed(s,NAME_INPUT,p.intake?.name,'New subsystem')]},
        {next:'Got it',show:()=>['.transform-tools'],text:'<b>Move</b> slides the box along its arrows. <b>Resize</b> stretches it. <b>Rotate</b> turns it with the rings.<br><br>The <b>red</b> arrow points to the front of the robot.'},
        {next:'Finished',checks:p=>[moved(p.rest),resized(p.rest)],show:()=>['.stage'],text:'This is a <b>ground coral intake</b>. Shape it the way it looks when it’s <b>out and collecting</b>: low to the floor and sticking out past the front of the robot, but by less than a foot.',advice:p=>p.rest&&intakeAdvice(p.robot,p.rest)}),
    ...group('Ground intake','edit',p=>p.rest?.id,
        {next:'Makes sense',show:p=>[listed(p.rest?.id),heading(p.rest?.id)],text:'A <b>state</b> is one position a subsystem can be in. Subsystems that move need more than one, like one to pick up and one to score. On a real robot this intake would fold in, but for testing it can just stay out. One state is enough.'},
        {next:'Ok',show:()=>[field('state.name')],text:'<b>Name</b> is what this state is called. Every subsystem begins with a Starting State, so leave it.'},
        {next:'Got it',show:()=>[field('state.targetingMode')],text:'<b>Targeting Mode</b> lets a subsystem aim by itself. <b>Turret</b> turns it toward the closest goal, <b>SOTM Turret</b> also works while you move, and <b>Aim with Drivetrain</b> turns the whole robot. An intake doesn’t aim, so keep <b>Manual</b>.',todo:p=>isTurretMode(p.rest?.targetingMode)||p.rest?.targetingMode==='aim-with-drivetrain'?'Set it back to Manual to go on.':undefined},
        {next:'Got it',show:()=>['.state-transform'],text:'<b>Position</b>, <b>Dimensions</b> and <b>Rotation</b> are just for fine-tuning the adjustments you made in the editor. <b>X</b> is forward, <b>Y</b> is left and <b>Z</b> is up.'},
        {next:'Got it',show:()=>[field('state.capacities.coral')],text:'<b>Coral capacity</b> is how many coral it can hold at once. Keep it at <b>1</b>.',todo:p=>p.rest?.capacities?.coral?undefined:'It has to hold at least 1 coral.'},
        {next:'Done',show:()=>[field('state.capacities.algae')],text:'<b>Algae capacity</b> is the same for algae. This intake only picks up coral, so set it to <b>0</b>.',checks:(p,s)=>[setTo(s,'state.capacities.algae',p.rest?.capacities?.algae,0)]},
        {next:'Ok',show:()=>[`.check-field:has(${input('state.ignoreCollision')})`],text:'<b>Ignore collision</b> lets this subsystem pass through walls and other robots instead of hitting them. Leave it off.'},
        {show:()=>['.two-buttons:has([data-drag-action])'],drag:p=>drag('[data-drag-action="intake"]',p.intake&&{front:p.intake.id}),
            next:'Next',checks:p=>[['Dropped on the front',p.pick?.type==='intake'&&facesFront(p.robot,p.pick)]],makes:p=>p.pick,
            hint:p=>p.pick?.type==='outtake'?'That’s an outtake. Choose Undo ↶ at the top, then drag ＋ Intake.':p.pick?'That’s a different side. Choose Undo ↶ at the top, then try the front.':undefined,
            text:'An <b>action surface</b> is a side of a box where game pieces go in or come out. Drag <b>＋ Intake</b> onto the <b>front</b> of your intake and let go.'}),
    ...group('Ground intake','edit',p=>p.pick?.id,
        {next:'Renamed it',show:p=>[listed(p.pick?.id),field('surface.name')],text:'You made a new <b>action</b>! It’s in the list, under your intake. In <b>Name</b>, rename it to <b>Ground Intake</b>.',checks:(p,s)=>[renamed(s,input('surface.name'),p.pick?.name,`${p.intake?.name} Action`)]},
        {next:'Done',show:()=>[field('surface.accepts')],text:'These are the settings for this one action surface.<br><br><b>Accepted game pieces</b> is what can go in. This intake is for coral, so choose <b>Coral</b>.',checks:p=>[coralOnly(p.robot,p.pick)]},
        {next:'Ok',show:()=>[field('surface.type')],text:'<b>Type</b> is which way pieces go. An <b>intake</b> is blue and takes them in. An <b>outtake</b> is red and lets them out.',todo:p=>p.pick?.type==='intake'?undefined:'Set it back to Intake to go on.'},
        {next:'Got it',show:()=>['.inspector-section:has(.face-grid)'],text:'<b>Face group</b> is which sides of the box pick up coral. <b>+X</b> is the front, where you dropped it. You could check more than one.',todo:p=>p.pick&&facesFront(p.robot,p.pick)?undefined:'Check +X so the front still picks up.'},
        {next:'Next',show:()=>[field('surface.interval')],text:'<b>Minimum interval</b> is the shortest time between two pieces, in seconds.'}),

    ...group('End effector','edit',undefined,
        {click:'add',show:()=>[action('add')],next:'Next',checks:p=>[['Subsystem added',!!p.effector]],makes:p=>p.effector,text:'Your intake is done! Now you need a subsystem that scores: the <b>end effector</b>. Click <b>＋ Subsystem</b> again.'}),
    ...group('End effector','edit',p=>p.effector?.id,
        {look:'robot',next:'Done',show:()=>[NAME],text:'Rename this one to <b>End Effector</b>.',checks:(p,s)=>[renamed(s,NAME_INPUT,p.effector?.name,'New subsystem')]},
        {next:'Finished',checks:p=>[moved(p.start),resized(p.start)],show:()=>['.stage'],text:'It doesn’t have to look real, it just has to <b>work</b> in a realistic way. This one will score on <b>L2</b>. Make it a small box near the edge of the robot, where it <b>starts</b> the match, not where it scores.',advice:p=>p.start&&startAdvice(p.robot,p.start)}),
    ...group('End effector','edit',p=>p.start?.id,
        {next:'Done',show:()=>[field('state.capacities.algae')],text:'You won’t score from here, so this state doesn’t need an action surface. It’s almost finished. It won’t hold algae, so set <b>Algae capacity</b> to <b>0</b>.',checks:(p,s)=>[setTo(s,'state.capacities.algae',p.start?.capacities?.algae,0)]},
        {click:'add-state',next:'Next',show:()=>[action('add-state')],checks:p=>[['State added',!!p.score]],makes:p=>p.score,text:'To score on L2 this subsystem has to move, so it needs a second state. Click <b>＋ Add state</b>.'}),
    ...group('End effector','edit',p=>p.score?.id,
        {next:'Renamed it',show:()=>[field('state.name')],text:'This is your new state. Rename it to <b>Score L2 State</b>.',checks:(p,s)=>[renamed(s,input('state.name'),p.score?.name,'New State')]},
        {next:'Got it',show:p=>[heading(p.start?.id),heading(p.score?.id)],text:'Now there are two states. <b>Default</b> marks the one the robot begins the match in. Keep it on <b>Starting State</b>.',todo:p=>p.start?.isDefault?undefined:'Check Default on Starting State to go on.'},
        {next:'Finished',checks:(p,s)=>[['Guides on',s.guides],moved(p.score,p.start)],show:(_,s)=>s.guides?['.stage',row('state.position.0')]:[action('guides')],
            text:(_,s)=>`You’re now editing the <b>Score L2 State</b>. ${s.guides?'':'Click <b>Guides</b> to see how high L2 is. '}Move the box to roughly where it has to be to score on L2. Drag the blue arrow until it’s level with the <b>Reef L2</b> line, about <b>32 inches</b> up (Z).<br><br>The Starting State doesn’t change.`,advice:p=>p.score&&scoreAdvice(p.score)},
        {show:()=>['.two-buttons:has([data-drag-action])'],
            next:'Next',checks:p=>[['Outtake added',p.shoot?.type==='outtake']],makes:p=>p.shoot,
            hint:p=>p.shoot?'That’s an intake. Choose Undo ↶ at the top, then drag ＋ Outtake.':p.stray?'That went on the Starting State. Choose Undo ↶ at the top and try again.':undefined,
            text:'Now add an <b>outtake</b>. Drag <b>＋ Outtake</b> onto the side of the end effector where the coral should come out. The front works well.'}),
    ...group('End effector','edit',p=>p.shoot?.id,
        {next:'Renamed it',show:p=>[listed(p.shoot?.id),field('surface.name')],text:'There’s your new action, under Score L2 State. Rename it to <b>Score L2</b>. You’ll see this name again when you drive.',checks:(p,s)=>[renamed(s,input('surface.name'),p.shoot?.name,`${p.effector?.name} Action`)]},
        {look:'path',next:'Let’s go',show:p=>[p.shoot&&{path:p.shoot.id}],text:'See the <b>dotted line</b>? That’s the path a game piece takes when it leaves. Right now it flies way across the field.<br><br>Next, let’s configure the outtake action.'},
        {look:'robot',next:'Done',show:()=>[field('surface.accepts')],text:'<b>Accepted game pieces</b> is what this outtake can release. Choose <b>Coral</b>, just like on the intake.',checks:p=>[coralOnly(p.robot,p.shoot)]},
        {next:'Show me',show:()=>[section('surface.interval'),section('surface.speed')],text:'Outtakes have a lot more options than intakes, because you decide exactly how the piece leaves. Let’s go through them.',todo:p=>p.shoot?.type==='outtake'?undefined:'Set Type back to Outtake to go on.'},
        {next:'Ok',show:()=>[field('surface.interval')],text:'<b>Minimum interval</b> is the shortest time between two releases, in seconds.'},
        {next:'Ok',show:()=>[field('releaseFace')],text:'<b>Release face</b> is the side the piece leaves from. It only matters if you checked more than one face above.'},
        {next:'Much better',show:p=>[field('surface.speed'),p.shoot&&{path:p.shoot.id}],text:'<b>Exit speed</b> is how fast the piece leaves, in meters per second. We want to place coral, not launch it. Set it to <b>1</b> and watch the dotted line.',checks:(p,s)=>[setTo(s,'surface.speed',p.shoot?.speed,1)]},
        {look:'path',next:'Got it',show:()=>['.two-buttons:has([data-field="surface.unitsX"])'],text:'<b>Units X</b> and <b>Units Y</b> are how many pieces leave at the same time: how many across and how many up. Keep both at <b>1</b>.'},
        {next:'It’s going the right way',show:p=>[field('surface.yaw'),p.shoot&&{path:p.shoot.id}],text:'<b>Yaw</b> aims the piece left or right, in degrees. 0 is the front of the box. <b>Look closely</b> at the dotted line: is the coral leaving in the right direction? If not, change this.',advice:yawAdvice},
        {next:'Got it',show:p=>[field('surface.pitch'),p.shoot&&{path:p.shoot.id}],text:'<b>Pitch</b> aims it up or down. Above 0 is up and below 0 is down. For L2, keep it at <b>0</b> so the coral slides straight out onto the branch.'},
        {next:'Ok',show:()=>['.three-fields:has([data-field="surface.spin.0"])'],text:'<b>Exit angular velocity</b> spins the piece as it leaves. Leave these at <b>0</b>.'}),
    ...group('End effector','edit',undefined,
        {look:'robot',next:'I see it',show:p=>[listed(p.start?.id),listed(p.score?.id)],text:'Your end effector has both of its states. Click <b>Starting State</b>, then <b>Score L2 State</b>, to see it move.',checks:(p,s)=>[['Starting State',s.seen.has(p.start?.id??'')],['Score L2 State',s.seen.has(p.score?.id??'')]]},
        {click:'workspace:graph',show:()=>['#tab-graph'],checks:(_,s)=>[['Graph opened',s.view==='graph']],text:'Both subsystems are ready. Next, tell the robot how coral moves between them. Click <b>Graph</b>.'}),

    ...group('Travel path','travel',undefined,
        {next:'Ok',show:()=>[GRAPH],text:'This is the <b>Graph</b> view. It connects your subsystems, so the robot knows where a game piece goes next and which button makes it happen.'},
        {next:'Got it',show:()=>[action('graph-mode:travel')],text:'There are two graphs. This one is the <b>Travel Path</b>. It’s the route a game piece takes through your robot, from where it comes in to where it goes out.'}),
    ...closeUp(p=>[p.pick?.id,p.intake?.id],[...group('Travel path','travel',p=>p.pick?.id,
        {next:'Ok',show:p=>[node(p.pick?.id)],text:'Coral <b>enters</b> the robot here, at your intake’s action.'},
        {next:'Got it',show:()=>[INSPECTOR],text:'With it selected, the inspector shows the same properties you already filled in. You can change them from either view.'}),
    ...group('Travel path','travel',p=>p.collect?.id,
        {next:'Makes sense',show:p=>[label(p.collect?.id)],text:'Lines are <b>transitions</b>. This one is the time from when the action surface first touches the coral until the intake really has it.'},
        {next:'Ok',show:()=>[field('edge.duration')],text:'<b>Travel time</b> is how long that takes, in seconds. For most intakes keep it at <b>0</b>, which means instant.'},
        {next:'Got it',show:()=>[keyField('edge.key')],text:p=>`<b>Key</b> is the button that runs the intake. Click it and press the key you want, or keep ${key(p.collect)}. <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> and the arrow keys drive the robot.`,todo:p=>p.collect?.trigger==='automatic'?undefined:badKey(p.collect?.key)},
        {next:'Ok',show:()=>[field('edge.trigger')],text:'<b>Trigger</b> is how the button works. Keep it on <b>Hold</b>, so the intake only runs while you hold the key down.',todo:p=>p.collect?.trigger==='hold'?badKey(p.collect.key):'Set it back to Hold to go on.'})]),
    ...closeUp(p=>[p.intake?.id,p.effector?.id],[...group('Travel path','travel',undefined,
        {show:p=>[node(p.intake?.id),node(p.effector?.id),p.intake&&port(p.intake.id)+'[data-piece="coral"]'],
            next:'Next',checks:p=>[['Connected',!!p.transfer]],makes:p=>p.transfer,
            hint:p=>{
                const wrong=p.intake&&p.effector&&p.robot.edges.filter(e=>[p.intake.id,p.effector.id].includes(e.source)&&[p.intake.id,p.effector.id].includes(e.target));
                return wrong?.some(e=>e.source===p.intake.id)?'That’s the Algae dot. Set Game piece to Coral on the right.':wrong?.length?'That one goes backwards. Choose Undo ↶ at the top and start from Intake.':undefined;
            },
            text:'Coral can’t get from <b>Intake</b> to <b>End Effector</b>, because nothing connects them. Drag from the yellow <b>Coral</b> dot on the right side of Intake to End Effector.'}),
    ...group('Travel path','travel',p=>p.transfer?.id,
        {next:'Ok',show:()=>[INSPECTOR],text:'This transition goes from one subsystem to another. It has more options, because the robot has to decide which piece to hand over, and when.'},
        {next:'Ok',show:()=>[field('edge.duration')],text:'<b>Travel time</b> is how long the handoff takes. A quarter of a second is a fair guess.'},
        {next:'Got it',show:()=>[field('edge.pieceType')],text:'<b>Game piece</b> is what moves along this line. Coral and algae each need their own.'},
        {next:'Done',show:()=>[field('edge.trigger'),keyField('edge.key')],text:'<b>Trigger</b> again. This handoff should just happen, with no button to press. Set it to <b>Automatic</b> and watch <b>Key</b> disappear.',checks:p=>[['Set to Automatic',p.transfer?.trigger==='automatic']]},
        {next:'Ok',show:()=>[field('edge.priority')],text:'<b>Priority</b> decides which way a piece goes when it has more than one choice. The higher number goes first.'},
        {next:'Got it',show:()=>[field('edge.concurrency')],text:'<b>Concurrent pieces</b> is how many can be on the way at the same time.'})]),
    ...group('Travel path','travel',p=>p.release?.id,
        {next:'Ok',show:p=>[label(p.release?.id)],text:'This is the last transition to edit. It goes from End Effector to your Score L2 action, where the coral leaves the robot.'},
        {next:'Done',show:()=>[INSPECTOR],text:p=>`Don’t forget the <b>Key</b>. Click it and press the key you want to score with, or keep ${key(p.release)}. Use a different one than your intake.`,todo:p=>p.release?.trigger==='hold'||p.release?.trigger==='press'?badKey(p.release.key,p.collect?.key):'Set Trigger back to Hold to go on.'}),
    ...group('Travel path','travel',undefined,
        {next:'Makes sense',show:()=>[GRAPH],text:p=>`That’s the whole path! Hold ${key(p.collect)} and coral comes in at the intake. It moves to the end effector by itself. Then ${p.release?.trigger==='press'?'press':'hold'} ${key(p.release)} to score it.`}),

    ...group('States','travel',p=>p.intake?.id,
        {click:'graph-mode:states',show:()=>[action('graph-mode:states')],checks:(_,s)=>[['States opened',s.graphMode==='states']],text:'Now for the other graph: how each subsystem moves. Click <b>States</b>.'}),
    ...group('States','states',undefined,
        {show:p=>[listed(p.effector?.id)],next:'Next',checks:(p,s)=>[['End Effector selected',s.stateOwner===p.effector?.id]],text:'This graph only shows the states of <b>one</b> subsystem: the one you select. Click <b>End Effector</b> in the list to get started.'}),
    ...group('States','states',p=>p.effector?.id,
        {next:'Got it',show:()=>[GRAPH],text:'Each box is one of its states. A line between two boxes means the subsystem can move from one to the other, and you choose the button that does it.'},
        {next:'Ok',show:()=>[node(ANY_STATE)],text:'<b>Any State</b> is a shortcut. A line from it works no matter which state the subsystem is in. You don’t need it for this robot.'},
        {show:p=>[node(p.start?.id),node(p.score?.id)],drag:p=>drag(port(p.start?.id),node(p.score?.id)),next:'Next',checks:p=>[['Connected',!!p.up]],makes:p=>p.up,
            hint:p=>p.down?'That’s the way back, which you’ll need too. Now draw one from Starting State.':p.effector?.stateTransitions?.length?'That one starts from Any State. Choose Undo ↶ at the top and start from Starting State.':undefined,
            text:'Draw the move up. Drag from the dot on the right of <b>Starting State</b> to <b>Score L2 State</b>.'}),
    ...group('States','states',p=>p.up?.id,
        {next:'Got it',show:()=>[keyField('stateEdge.key')],text:p=>`<b>Key</b> is the button that moves the end effector up. Click it and press the key you want, or keep ${key(p.up)}.`,todo:p=>badKey(p.up?.key)},
        {next:'Ok',show:()=>[field('stateEdge.trigger')],text:'<b>Trigger</b> works like before. With <b>Press</b>, one tap starts the move and it finishes by itself. Keep it on Press.',todo:p=>p.up?.trigger==='press'?undefined:'Set it back to Press to go on.'},
        {next:'Ok',show:()=>[field('stateEdge.duration')],text:'<b>Transition time</b> is how long the move takes, in seconds. Set it to what you think the real one could do.'}),
    ...group('States','states',p=>p.effector?.id,
        {show:p=>[node(p.score?.id),node(p.start?.id)],drag:p=>drag(port(p.score?.id),node(p.start?.id)),next:'Next',checks:p=>[['Connected',!!p.down]],makes:p=>p.down,text:'What goes up has to come down. Draw another line, from <b>Score L2 State</b> back to <b>Starting State</b>.'}),
    ...group('States','states',p=>p.down?.id,
        {next:'Done',show:()=>[keyField('stateEdge.key')],text:p=>`Give this one a <b>Key</b> too. If you use the same key as the way up (${key(p.up)}), one tap goes up and the next comes back down.`,todo:p=>badKey(p.down?.key)}),

    ...group('Test drive','states',undefined,
        {next:'Ok',show:()=>[action('save')],text:(_,s)=>`Now is a good time to <b>Save</b>. PolySim does <b>not</b> autosave.<br><br>${s.shared?'Saved robots are private. Post yours from <b>Robots</b> to share it with the team and track its high score.':'Robots you save in this copy of PolySim stay in this browser.'}`},
        {click:'workspace:drive',checks:(_,s)=>[['Drive opened',s.view==='drive']],
            show:p=>[problem(p.robot)?'#validation-summary':'#tab-drive'],hint:p=>problem(p.robot)&&`Something needs fixing first: ${problem(p.robot)}`,
            text:'Your robot should be ready now. Let’s take it for a test drive! Click <b>Drive</b>.'}),
    ...group('Test drive','drive',undefined,
        {next:'Ok',show:()=>['.station-tools'],text:'<b>Station</b> is where you stand. Pick 1, 2 or 3 to see the field from a different spot.'},
        {next:'Got it',show:()=>[action('restart-drive')],text:'<b>Restart</b> puts the robot and all the game pieces back where they started.'},
        {next:'Ok',show:()=>[action('drive:practice')],text:'<b>Practice</b> has no time limit. You’re in it now.'},
        {next:'Ok',show:()=>[action('drive:match')],text:'<b>Match</b> counts down 3, 2, 1, then gives you 2:30 to score as much as you can. Each posted robot’s best score is saved.'},
        {next:'Nice',show:()=>[action('drive:multiplayer')],text:'<b>Multiplayer</b> is for playing with your team, up to 3 against 3.'},
        {next:'Ready',show:()=>['.drivebar'],text:p=>`Drive with <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> and turn with <kbd>←</kbd> <kbd>→</kbd>. Hold ${key(p.collect)} to pick up coral, tap ${key(p.up)} to raise the end effector, and use ${key(p.release)} to score.<br><small>There’s coral on the floor behind you, and more drops when you drive up to a station in the corner.</small>`},
        {centered:true,next:'Start driving',text:'<b>Good luck!</b> If your robot isn’t perfect yet, that’s the whole point of this tool. Try it, change it and try again until you find the right architecture.'}),
];
/** The first thing that would stop the robot from driving. */
const problem=(d:RobotDocument)=>validate(d).find(issue=>issue.level==='error')?.message;
