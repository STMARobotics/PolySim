import './tutorial.css';
import {placePanel,panelCost,type Area,type Box,type Obstacle} from '../open-area';
import {partsOf,steps,type Check,type Parts,type Place,type Scene,type Spot,type Step} from './steps';

export interface TutorialHost extends Omit<Scene,'seen'|'clicked'|'typed'> {
    /** Whether the inspector is showing. */
    readonly inspector:boolean;
    /** Opens the Library, ready for a new robot in this season. */
    begin():void;
    show(place:Place):void;
    select(id:string):void;
    isSelected(id:string):boolean;
    /** Points the camera at the robot, or at an outtake's dotted line. */
    look(path?:string):void;
    /** Where the front of a subsystem is on the page. */
    front(id:string):{x:number;y:number;radius:number;facing:boolean}|undefined;
    /** Makes the front of a subsystem glow, from 0 for not at all to 1. */
    glow(id:string,strength:number):void;
    /** The part of the page the robot covers once the camera is still. */
    robot():Area|undefined;
    /** An outtake's dotted line on the page, now or once the camera is still. */
    path(id:string,atRest?:boolean):[number,number][];
    toast(message:string):void;
    /** Fits the graph to the nodes the step is about, beside the panel. */
    fit():void;
}
interface Guide {text:string;hint?:string;show:Spot[];drag?:[Spot,Spot];checks:readonly Check[];/** The user has wandered off, so this is the way back. */lost?:boolean}
const visible=(selector:string)=>Array.from(document.querySelectorAll<Element>(selector)).find(el=>el.getClientRects().length);
const middle=(a:Area)=>[a.x+a.w/2,a.y+a.h/2];
/** The drag animation: the dot arrives, then what it reached glows once. */
const LOOP=2700,ARRIVES=1500;
/** A line as a few boxes for the panel to stay off. */
function around(line:[number,number][]):Obstacle[] {
    const size=Math.max(1,Math.ceil(line.length/8));
    return Array.from({length:Math.ceil(line.length/size)},(_,i)=>{
        const part=line.slice(i*size,(i+1)*size+1),x=Math.min(...part.map(p=>p[0]))-8,y=Math.min(...part.map(p=>p[1]))-8;
        return {x,y,w:Math.max(...part.map(p=>p[0]))+8-x,h:Math.max(...part.map(p=>p[1]))+8-y,weight:8};
    });
}
// These would change what the coming steps build on, so they only work when a step asks for them.
const GUARDED=['add','add-state','duplicate','remove-sub','remove-state','scope:field'];
/** Where the user works. The panel goes in the corner of these instead of beside them. */
const ROOMS=['#workspace','.stage','#viewport','#graph'];
/** What the panel should not cover, besides what it is about. */
const KEEP_CLEAR:Record<string,number>={'.compact-header':1,'.drivebar':3,'[role=tab]':8,'#graph [data-node]':3,'#graph [data-edge-label]':3,'[data-action^="graph-mode:"]':8,'[data-action^="transform:"]':3,'[data-action^="drive:"]':3};
/** These only matter when the step is about something inside them. */
const PANES=['#inspector','.robot-structure'];
const EDGE=10;

/** Walks a new user through building a robot in the real app. The instructions appear in a panel beside whatever they are about. */
export class Tutorial {
    active=false;
    private index=0;
    private robot='';
    private warned=false;
    private wasClicked=false;
    private guided=false;
    /** The states opened during each step, so going back to one doesn't start it over. */
    private seen=new Map<number,Set<string>>();
    /** What this step has already brought into view, so the user can scroll away again. */
    private scrolled=new Set<string>();
    private pressing=false;
    private lastTick=0;
    /** Where the panel is, what for, and since when somewhere else would be better. */
    private spot?:Area;
    private subject='';
    private cost=0;
    private misplaced=0;
    private lastCheck=0;
    private glowing='';
    private layer=document.createElement('div');

    constructor(private host:TutorialHost) {
        this.layer.id='tutorial';
        this.layer.innerHTML=`<svg class="tut-marks" aria-hidden="true"><mask id="tut-holes"><rect width="100%" height="100%" fill="#fff"/><g class="tut-cut"></g></mask><rect class="tut-shade" width="100%" height="100%" mask="url(#tut-holes)"/><g class="tut-rings"></g><g class="tut-drag"><path/><circle r="9"/></g></svg>
            <section class="tut-panel" aria-label="Tutorial"><header><b class="tut-chapter"></b><span class="tut-progress"><i></i></span><button type="button" data-tut="leave">Leave</button></header>
            <div class="tut-text" role="status"></div><p class="tut-hint" role="alert"></p><footer><button type="button" data-tut="back">Back</button><span class="tut-checks"></span><button type="button" data-tut="next"></button></footer></section>`;
        this.layer.addEventListener('click',event=>{
            const button=(event.target as Element).closest<HTMLButtonElement>('[data-tut]');if(!button)return;
            button.blur(); // Otherwise the space bar would press it again while driving.
            if(event.detail>1)return; // The second half of a double click would skip a step.
            if(button.dataset.tut==='leave')this.leave();
            else if(button.dataset.tut==='back')this.go(this.index-1);
            else this.next();
        });
        window.addEventListener('pointerdown',()=>{this.pressing=true;},true);
        for(const type of ['pointerup','pointercancel'])window.addEventListener(type,()=>{this.pressing=false;},true);
        document.addEventListener('click',event=>{
            const action=(event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
            if(!this.active||!action)return;
            const step=steps[this.index],ready=this.ready(step);
            if(GUARDED.includes(action.replace(/^(remove-state):.*/,'$1'))&&(action!==step.click||ready)) {
                event.stopImmediatePropagation();event.preventDefault();
                this.host.toast(ready&&step.next?`Click ${step.next} in the tutorial first.`:'Finish this step of the tutorial first.');
            } else setTimeout(()=>this.clicked(action));
        },true);
    }
    private get size() {const {offsetWidth:w,offsetHeight:h}=this.find('.tut-panel');return {w,h};}
    /** The corner of the 3D view or graph that is kept free for the panel. */
    get dock():Box|undefined {
        const view=this.active&&visible(this.host.view==='graph'?'#graph':'#viewport')?.getBoundingClientRect();if(!view)return;
        const {w,h}=this.size;
        return {left:view.right-w-EDGE,top:view.bottom-h-EDGE,right:view.right,bottom:view.bottom};
    }
    /** The nodes the step is about, or none for the whole graph. */
    get near() {return this.active?(steps[this.index].near?.(partsOf(this.host.document),this.scene)??[]).filter(id=>id!==undefined):[];}
    start() {
        this.robot='';this.spot=undefined;this.seen.clear();
        this.host.begin();
        if(!this.active){this.active=true;requestAnimationFrame(this.frame);}
        document.body.classList.add('tutorial-on');
        this.go(0);
    }
    private leave() {
        if(this.robot&&this.index<steps.length-1)this.host.toast('You left the tutorial. Your robot is still open.');
        this.close();
    }
    private close() {
        this.active=false;this.glow('',0);
        this.layer.remove();document.body.classList.remove('tutorial-on');
        this.host.fit();
    }
    private get scene():Scene {
        const {document:robot,view,graphMode,stateOwner,guides,shared,unsaved}=this.host;
        return {document:robot,view,graphMode,stateOwner,guides,shared,unsaved,seen:this.seen.get(this.index)??new Set(),clicked:this.wasClicked,
            typed:selector=>{const field=document.activeElement;return field instanceof HTMLInputElement&&field.matches(selector)?field.value:undefined;}};
    }
    /** Whether everything the step asks for is done. */
    private ready(step:Step,parts=partsOf(this.host.document),scene=this.scene) {return (step.checks?.(parts,scene)??[]).every(([,done])=>done);}
    private go(index:number) {
        const step=steps[index];
        if(!step){this.close();return;}
        this.guided=this.host.guides;
        this.index=index;this.warned=this.wasClicked=false;this.scrolled.clear();
        this.home();
        if(this.wander(step.at))this.host.show(step.at);
        const parts=partsOf(this.host.document),on=step.on?.(parts,this.scene);
        if(on)this.host.select(on);
        this.find('.tut-chapter').textContent=step.chapter;
        this.find('.tut-progress i').style.width=index/(steps.length-1)*100+'%';
        // Going back past New robot would only make another one.
        this.find('[data-tut=back]').hidden=!index||(steps[index-1].at==='library')!==(step.at==='library');
        // The panel's size decides how much room the camera and the graph have.
        this.write(this.guide(step,parts,this.scene));
        this.host.fit();
        if(step.look)this.host.look(step.look==='path'?parts.shoot?.id:undefined);
        this.subject='';
        this.tick();
    }
    private next() {
        const step=steps[this.index],parts=partsOf(this.host.document),scene=this.scene;
        if(!this.ready(step,parts,scene)||step.todo?.(parts,scene)){this.tick();return;}
        if(!this.warned&&step.advice?.(parts,scene)){this.warned=true;this.tick();return;}
        this.go(this.index+1);
    }
    private clicked(action:string) {
        if(!this.active)return;
        const step=steps[this.index];
        if(action==='new'&&step.at==='library') {
            if(!this.libraryOpen){this.robot=this.host.document.id;this.go(steps.findIndex(s=>s.at!=='library'));}
            return;
        }
        if(step.click===action)this.wasClicked=true;
        this.tick();
    }
    private find=(selector:string)=>this.layer.querySelector<HTMLElement>(selector)!;
    private frame=(now:number)=>{
        if(!this.active)return;
        requestAnimationFrame(this.frame);
        // While driving, leave the time to the game.
        if(this.host.view==='drive'&&now-this.lastTick<100)return;
        this.lastTick=now;
        this.tick(now);
    };
    private get dialog() {return document.querySelector<HTMLDialogElement>('#modal')!;}
    private get libraryOpen() {return this.dialog.open&&!!this.dialog.querySelector('.library-header');}
    /** An open dialog covers the whole page, so the panel has to sit inside it. */
    private home() {
        const home=this.dialog.open?this.dialog:document.body;
        if(this.layer.parentElement!==home)home.append(this.layer);
    }
    private tick(now=performance.now()) {
        const step=steps[this.index],{host}=this;
        this.home();
        if(this.robot&&host.document.id!==this.robot){this.close();host.toast('The tutorial ended because its robot is no longer open.');return;}
        const parts=partsOf(host.document);
        // Undo can take away something the steps after it need.
        const lost=steps.findIndex((s,i)=>i<this.index&&s.makes&&!s.makes(parts));
        if(lost>=0){this.go(lost);return;}
        for(const state of parts.effector?.states??[])if(host.isSelected(state.id))this.seen.set(this.index,new Set(this.seen.get(this.index)).add(state.id));
        // Turning the guides on gives the panel more to stay off.
        if(host.guides!==this.guided){this.guided=host.guides;this.subject='';}
        const scene=this.scene;
        if(!step.next&&step.checks&&this.ready(step,parts,scene)){this.go(this.index+1);return;}
        const guide=this.guide(step,parts,scene);
        this.write(guide);
        this.mark(guide,now);
        this.arrange(guide,now);
    }
    private write({text,hint,checks,lost}:Guide) {
        const next=this.find('[data-tut=next]') as HTMLButtonElement,step=steps[this.index];
        // Steps that end with a click in the app move on by themselves, so there is nothing to check off or press.
        const boxes=(step.next?checks:[]).map(([label,done])=>`<label><input type="checkbox" disabled${done?' checked':''}>${label}</label>`).join('');
        for(const [el,html] of [[this.find('.tut-text'),text],[this.find('.tut-hint'),hint??''],[this.find('.tut-checks'),boxes],[next,step.next??'']] as const)if(el.dataset.shown!==html){el.dataset.shown=html;el.innerHTML=html;}
        next.hidden=!!lost||!step.next;
        this.find('footer').hidden=!step.next&&this.find('[data-tut=back]').hidden;
        next.disabled=checks.some(([,done])=>!done)||!!step.todo?.(partsOf(this.host.document),this.scene);
    }
    private guide(step:Step,parts:Parts,scene:Scene):Guide {
        const back=this.wander(step.at);if(back)return {...back,lost:true};
        const checks=step.checks?.(parts,scene)??[],ready=checks.every(([,done])=>done),on=ready&&checks.length?undefined:step.on?.(parts,scene);
        let hint=checks.length&&ready?undefined:step.hint?.(parts,scene);
        // A piece dropped in the wrong place is selected, and its hint matters more.
        if(on&&!hint&&!this.host.isSelected(on))return {...this.reselect(on,parts),lost:true};
        const drag=ready?undefined:step.drag?.(parts,scene),end=drag?.[1];
        if(!hint&&typeof end==='object'&&'front' in end&&this.host.front(end.front)?.facing===false)hint='Hold the right mouse button and drag until you can see the front.';
        hint??=step.todo?.(parts,scene);
        const advice=this.warned&&step.advice?.(parts,scene);
        if(advice)hint??=advice+' Or click again to keep it.';
        return {checks,text:typeof step.text==='string'?step.text:step.text(parts,scene),hint,show:(step.show?.(parts,scene)??[]).filter((spot):spot is Spot=>!!spot),drag};
    }
    /** How to get to the screen a step happens on, or nothing when the user is already there. */
    private wander(at:Place):Omit<Guide,'lost'>|undefined {
        const checks:Check[]=[];
        const {view,graphMode,inspector}=this.host;
        if(at==='library')return this.libraryOpen?undefined:{text:'Open the <b>Library</b> to carry on.',checks,show:['#tab-library']};
        if(this.dialog.open)return {text:'Close this window to carry on with the tutorial.',checks,show:['#modal [data-action="close"]']};
        const wanted=at==='edit'||at==='drive'?at:'graph';
        if(view!==wanted)return {text:`Click <b>${{edit:'Edit',graph:'Graph',drive:'Drive'}[wanted]}</b> to carry on with the tutorial.`,checks,show:['#tab-'+wanted]};
        if(wanted==='graph'&&graphMode!==at)return {text:`Click <b>${at==='travel'?'Travel Path':'States'}</b> to carry on with the tutorial.`,checks,show:[`[data-action="graph-mode:${at}"]`]};
        if(wanted!=='drive'&&!inspector)return {text:'Click <b>Inspector</b> to carry on with the tutorial.',checks,show:['[data-action="properties:show"]']};
    }
    private reselect(id:string,{effector}:Parts):Guide {
        const listed=(id:string)=>`#tree [data-select="${id}"]`,{view,graphMode,stateOwner}=this.host;
        const target=view==='graph'&&graphMode==='states'&&effector&&stateOwner!==effector.id?listed(effector.id):id===this.robot?'.robot-row':visible(listed(id))?listed(id):`[data-edge-label="${id}"]`;
        return {text:target.startsWith('[data-edge')?'Click this transition to select it again.':'Click this in the list to select it again.',checks:[],show:[target]};
    }
    private area(spot:Spot):Area|undefined {
        if(typeof spot!=='string') {
            if('path' in spot)return;
            const at=this.host.front(spot.front);
            return at&&{x:at.x-at.radius,y:at.y-at.radius,w:at.radius*2,h:at.radius*2};
        }
        const el=visible(spot);if(!el)return;
        if(!this.scrolled.has(spot)) {
            this.scrolled.add(spot);
            el.scrollIntoView({block:'nearest',inline:'nearest'});
            if(el.id==='inspector')el.scrollTop=0;
        }
        const {left,top,right,bottom}=el.getBoundingClientRect(),list=el.parentElement?.closest('#inspector,.robot-structure')?.getBoundingClientRect(),gap=4;
        const x=Math.max(3,left-gap),y=Math.max(3,top-gap,list?.top??0),h=Math.min(innerHeight-3,bottom+gap,list?.bottom??innerHeight)-y;
        return h>0?{x,y,w:Math.min(innerWidth-3,right+gap)-x,h}:undefined; // Nothing when it is scrolled out of its list.
    }
    private mark({show,drag}:Guide,now:number) {
        // The front of a subsystem glows instead of getting a box.
        const areas=[...show,...(drag??[])].filter(spot=>typeof spot==='string').map(spot=>this.area(spot)).filter(area=>!!area);
        const box=(a:Area)=>`<rect x="${a.x.toFixed(1)}" y="${a.y.toFixed(1)}" width="${a.w.toFixed(1)}" height="${a.h.toFixed(1)}" rx="6"/>`;
        const lines=show.map(spot=>typeof spot==='object'&&'path' in spot?`<polyline points="${this.host.path(spot.path).map(p=>p.map(n=>n.toFixed(1)).join()).join(' ')}"/>`:'').join('');
        // The robot and the graph always stay bright, because that is where the user works.
        const canvas=this.host.view==='graph'?'#graph':'#viewport',work=this.libraryOpen?undefined:this.area(canvas);
        this.draw('.tut-cut',(work?box(work):'')+areas.map(box).join(''));
        this.draw('.tut-rings',areas.map(box).join('')+lines);
        this.find('.tut-shade').style.display=areas.length&&(this.libraryOpen||this.host.view!=='drive')?'':'none';
        const from=drag&&this.area(drag[0]),to=drag&&this.area(drag[1]),arrow=this.find('.tut-drag'),shown=from&&to&&!this.pressing;
        arrow.style.display=shown?'':'none';
        const at=now%LOOP,front=drag&&typeof drag[1]==='object'&&'front' in drag[1]?drag[1].front:'';
        this.glow(front,shown&&at>ARRIVES?Math.sin((at-ARRIVES)/(LOOP-ARRIVES)*Math.PI):0);
        if(!shown)return;
        const a=middle(from),b=middle(to),t=Math.min(1,at/ARRIVES),ease=t*t*(3-2*t);
        arrow.firstElementChild!.setAttribute('d',`M${a.join(' ')}L${b.join(' ')}`);
        arrow.lastElementChild!.setAttribute('cx',String(a[0]+(b[0]-a[0])*ease));arrow.lastElementChild!.setAttribute('cy',String(a[1]+(b[1]-a[1])*ease));
    }
    private glow(id:string,strength:number) {
        if(this.glowing&&this.glowing!==id)this.host.glow(this.glowing,0);
        if(id)this.host.glow(id,strength);
        this.glowing=id;
    }
    /** Puts the panel beside what the step is about, and moves it again only when something gets in the way. */
    private arrange({show,drag,lost}:Guide,now:number) {
        const {w,h}=this.size,subject=this.index+(lost?show.join():''),fresh=this.subject!==subject,{spot}=this;
        if(steps[this.index].centered&&!lost) {
            const x=Math.round((innerWidth-w)/2),y=Math.round((innerHeight-h)/2);
            this.subject=subject;
            if(spot?.x!==x||spot.y!==y||spot.w!==w||spot.h!==h)this.move({x,y,w,h});
            return;
        }
        // A hint makes the panel taller. Growing upward keeps the button under the pointer.
        if(spot&&!fresh&&(spot.w!==w||spot.h!==h)){this.move({x:spot.x,y:Math.max(EDGE,spot.y+spot.h-h),w,h});this.cost=Infinity;}
        if(!fresh&&(this.pressing||now-this.lastCheck<200))return;
        this.lastCheck=now;
        const open=this.libraryOpen,canvas=this.host.view==='graph'?'#graph':'#viewport';
        const strings=[...show,...(drag??[])].filter(s=>typeof s==='string'),named=strings.filter(s=>!ROOMS.includes(s));
        const obstacles:Obstacle[]=[...show,...(drag??[])].filter(s=>typeof s!=='string'||!ROOMS.includes(s)).flatMap(s=>{const area=this.area(s);return area?[{...area,weight:60}]:[];});
        const rect=(el:Element):Area=>{const {x,y,width,height}=el.getBoundingClientRect();return {x,y,w:width,h:height};};
        if(!open)for(const [selector,weight] of Object.entries(KEEP_CLEAR))for(const el of document.querySelectorAll(selector))if(el.getClientRects().length)obstacles.push({...rect(el),weight});
        const inside=strings.some(s=>visible(s)?.closest(PANES.join()));
        if(!open)for(const pane of PANES){const el=visible(pane);if(el)obstacles.push({...rect(el),weight:inside?4:.3});}
        const robot=this.host.robot();if(robot&&!open)obstacles.push({...robot,weight:1.5});
        for(const s of show)if(typeof s==='object'&&'path' in s)obstacles.push(...around(this.host.path(s.path,true)));
        const from=drag&&this.area(drag[0]),to=drag&&this.area(drag[1]);
        if(from&&to){const a=middle(from),b=middle(to);obstacles.push(...around(Array.from({length:17},(_,i)=>[a[0]+(b[0]-a[0])*i/16,a[1]+(b[1]-a[1])*i/16])));}
        // A field the user fills in matters more than the list entry it belongs to.
        const main=named.find(s=>s.includes('.field'))??named[0],near=main&&this.area(main);
        const page={x:EDGE,y:EDGE,w:innerWidth-2*EDGE,h:innerHeight-2*EDGE},view=!open&&visible(canvas),stage=view?rect(view):page;
        // The driven robot stays near the middle of the view.
        if(!open&&this.host.view==='drive')obstacles.push({x:stage.x+stage.w*.32,y:stage.y+stage.h*.2,w:stage.w*.36,h:stage.h*.8,weight:3});
        const room=near||!view?page:{x:stage.x+EDGE,y:stage.y+EDGE,w:stage.w-2*EDGE,h:stage.h-2*EDGE};
        const target=near||(view?{x:room.x+room.w,y:room.y+room.h,w:0,h:0}:{x:innerWidth/2,y:innerHeight/2,w:0,h:0});
        const best=placePanel({w,h},room,target,obstacles),least=panelCost(best,target,obstacles),cost=this.spot?panelCost(this.spot,target,obstacles):Infinity;
        if(this.cost===Infinity)this.cost=Math.min(cost,500); // The extra height alone is no reason to move either.
        // A better place alone is no reason to move. The current one has to have become worse too.
        if(!fresh&&cost<=60+Math.max(this.cost,2*least)){this.misplaced=0;return;}
        // Wait until things have stopped moving.
        if(!fresh&&(this.misplaced||=now)>now-400)return;
        this.subject=subject;this.misplaced=0;this.cost=least;
        this.move(best);
    }
    private move(to:Area) {
        this.spot=to;
        Object.assign(this.find('.tut-panel').style,{left:to.x+'px',top:to.y+'px'});
    }
    private draw(selector:string,shapes:string) {
        const el=this.find(selector);
        if(el.dataset.shown!==shapes){el.dataset.shown=shapes;el.innerHTML=shapes;}
    }
}
