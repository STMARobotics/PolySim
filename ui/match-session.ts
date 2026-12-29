import {clone,parseDocument,syncSurfaceLinks,validate,type RobotDocument} from '../contracts/model';
import {ensureField} from '../contracts/field-validation';
import {ensureStates} from '../contracts/states';
import {SEATS,sameSeat,type AllianceScores,type Entrant,type Seat} from '../contracts/match';
import {seasonFor} from '../seasons/registry';
import {MatchCodec,type MatchFrame} from '../simulation/match-frames';
import {Predictor} from '../simulation/predictor';
import {RAPIER} from '../simulation/runtime';
import type {Controls,FromWorker,Snapshot,ToWorker} from '../simulation/protocol';
import {Countdown,matchTicks} from './drive-mode';
export const MATCH_SEASON='reefscape-2025';
export const MAX_PLAYERS=SEATS.length;
/** A connection to one other player: ordered messages, plus fast updates that may be dropped. */
export interface Link {
    send(message:unknown):void;
    sendState(data:ArrayBuffer|string):void;
    close():void;
    onMessage?:(message:any)=>void;
    onState?:(data:ArrayBuffer|string)=>void;
    onClose?:()=>void;
}
export type Phase='lobby'|'loading'|'countdown'|'playing'|'final';
export interface Player {id:string;name:string;robot?:string;seat?:Seat}
export interface MatchResult {scores:AllianceScores;robots:{name:string;robot:string;alliance:Seat['alliance'];pickups:number;scored:number}[];early?:boolean}
export interface SessionHooks {
    changed():void;
    begin(entrants:Entrant[],me:number):void;
    view(snapshot:Snapshot):void;
    count(remaining:number):void;
    ended(reason?:string):void;
}
const STILL:Controls={x:0,y:0,turn:0,held:[]};
const FRAME_MS=28,LOAD_LIMIT_MS=8000,INPUT_TIMEOUT_MS=500;
/** Everyone plays the season's own field, so a robot's private field edits never affect a match. */
export function matchRobot(document:RobotDocument):RobotDocument {
    const robot=syncSurfaceLinks(ensureStates(ensureField({...clone(document),field:clone(seasonFor(MATCH_SEASON).defaults)})));
    if(document.seasonId!==MATCH_SEASON)throw Error('Choose a REEFSCAPE robot.');
    const error=validate(robot).find(i=>i.level==='error');if(error)throw Error(robot.name+' needs a fix before it can drive: '+error.message);
    return robot;
}
export abstract class MatchSession {
    phase:Phase='lobby';
    players:Player[]=[];
    you='';
    hostName='';
    entrants:Entrant[]=[];
    me=-1;
    result?:MatchResult;
    protected codec?:MatchCodec;
    protected match=0;
    abstract readonly hosting:boolean;
    constructor(protected hooks:SessionHooks){}
    get seat(){return this.players.find(p=>p.id===this.you)?.seat;}
    /** In a match this player is driving in, from loading until the final score is dismissed. */
    get inMatch(){return this.phase!=='lobby'&&this.me>=0;}
    abstract setRobot(document:RobotDocument):void;
    abstract takeSeat(seat:Seat):void;
    /** Applies this player's input. Clients get back where to draw their own robot. */
    abstract drive(now:number,controls:Controls):{x:number;y:number;yaw:number}|undefined;
    abstract leave():void;
    protected setup(entrants:Entrant[]) {
        this.entrants=entrants;
        this.codec=new MatchCodec(entrants.map(e=>e.document),seasonFor(MATCH_SEASON));
    }
}
interface Guest extends Player {link?:Link;document?:RobotDocument;lastSeq:number;lastInput:number;index:number;loaded:boolean}
export class HostSession extends MatchSession {
    readonly hosting=true;
    private guests:Guest[]=[];
    private workerReady=false;
    private loadTimer?:ReturnType<typeof setTimeout>;
    private lastSent=0;
    private last?:MatchFrame;
    private countdown=new Countdown(()=>{
        this.broadcast({type:'count',remaining:this.countdown.remaining});
        if(this.last)this.publish(this.last);
        this.hooks.count(this.countdown.remaining);
    });
    constructor(name:string,document:RobotDocument,hooks:SessionHooks,private worker:(message:ToWorker)=>void) {
        super(hooks);
        this.you='host';this.hostName=name;
        this.guests.push({id:'host',name,document:matchRobot(document),robot:document.name,seat:SEATS[0],lastSeq:0,lastInput:0,index:-1,loaded:true});
        this.sync();
    }
    add(link:Link,id:string,name:string) {
        if(this.guests.length>=MAX_PLAYERS){link.send({type:'refused',message:'That match is full.'});setTimeout(()=>link.close(),500);return;}
        const count=(a:Seat['alliance'])=>this.guests.filter(g=>g.seat?.alliance===a).length,smaller=count('red')<count('blue')?'red':'blue';
        const free=SEATS.filter(s=>!this.guests.some(g=>sameSeat(g.seat,s)));
        const guest:Guest={id,name,link,seat:free.find(s=>s.alliance===smaller) ?? free[0],lastSeq:0,lastInput:0,index:-1,loaded:false};
        this.guests.push(guest);
        link.onMessage=m=>this.receive(guest,m);
        link.onState=data=>this.input(guest,data);
        link.onClose=()=>{
            this.guests=this.guests.filter(g=>g!==guest);
            if(guest.index>=0)this.worker({type:'controls',robot:guest.index,controls:STILL});
            this.tryCountdown();this.sync();
        };
        this.sync();
    }
    private receive(guest:Guest,m:any) {
        if(m?.type==='robot') {
            try {guest.document=matchRobot(parseDocument(m.document));guest.robot=guest.document.name;}
            catch(e){guest.link!.send({type:'notice',message:e instanceof Error?e.message:'That robot cannot be used.'});}
            this.sync();
        }
        if(m?.type==='seat')this.seatFor(guest,m.seat);
        if(m?.type==='loaded'&&m.match===this.match){guest.loaded=true;this.tryCountdown();}
    }
    private input(guest:Guest,data:ArrayBuffer|string) {
        if(typeof data!=='string'||guest.index<0||!['countdown','playing'].includes(this.phase))return;
        const m=JSON.parse(data);
        if(m.m!==this.match||m.q<=guest.lastSeq)return;
        guest.lastSeq=m.q;guest.lastInput=performance.now();
        this.worker({type:'controls',robot:guest.index,seq:m.q,controls:{x:m.x,y:m.y,turn:m.t,held:m.h}});
    }
    private seatFor(guest:Guest,seat:Seat) {
        const target=SEATS.find(s=>sameSeat(s,seat));
        if(!target||this.phase!=='lobby'||this.guests.some(g=>g!==guest&&sameSeat(g.seat,target)))return;
        guest.seat=target;this.sync();
    }
    setRobot(document:RobotDocument){const host=this.guests[0];host.document=matchRobot(document);host.robot=document.name;this.sync();}
    takeSeat(seat:Seat){this.seatFor(this.guests[0],seat);}
    private broadcast(message:unknown){for(const g of this.guests)g.link?.send(message);}
    /** Tells everyone who is here, where they sit and what is happening. */
    private sync() {
        this.players=this.guests.map(({id,name,robot,seat})=>({id,name,robot,seat}));
        for(const g of this.guests)g.link?.send({type:'lobby',phase:this.phase,host:this.hostName,players:this.players,you:g.id,result:this.result});
        this.hooks.changed();
    }
    get canStart(){return this.phase==='lobby'&&this.guests.every(g=>g.document);}
    start() {
        if(!this.canStart)return;
        this.match=this.match%255+1;this.phase='loading';this.result=undefined;this.last=undefined;this.workerReady=false;
        const playing=[...this.guests];
        this.setup(playing.map(g=>({name:g.name,...g.seat!,document:g.document!})));
        playing.forEach((g,i)=>{g.index=i;g.lastSeq=0;g.lastInput=performance.now();g.loaded=!g.link;});
        this.me=0;
        for(const [index,entrant] of this.entrants.entries())this.broadcast({type:'entrant',index,entrant});
        playing.forEach((g,i)=>g.link?.send({type:'start',match:this.match,count:this.entrants.length,me:i}));
        this.sync();
        this.hooks.begin(this.entrants,0);
        this.worker({type:'init',document:this.entrants[0].document,entrants:this.entrants,endTick:matchTicks});
        // One slow computer should not hold everyone up for long.
        this.loadTimer=setTimeout(()=>this.tryCountdown(true),LOAD_LIMIT_MS);
    }
    private tryCountdown(force=false) {
        if(this.phase!=='loading'||!this.workerReady||(!force&&this.guests.some(g=>g.index>=0&&!g.loaded)))return;
        clearTimeout(this.loadTimer);
        this.phase='countdown';this.sync();
        this.countdown.start(()=>{this.phase='playing';this.worker({type:'play'});this.sync();});
    }
    /** Returns true when the message belonged to this match. */
    fromWorker(data:FromWorker):boolean {
        if(this.phase==='lobby')return false;
        if(data.type==='ready'){this.workerReady=true;this.tryCountdown();return true;}
        if(data.type==='error'){this.stop('The match could not run: '+data.message);return true;}
        if(!data.snapshot.robots||this.phase==='final')return true;
        const frame=this.codec!.frame(data.snapshot,this.match),now=performance.now();
        const over=this.phase==='playing'&&frame.tick>=matchTicks;
        this.last=frame;
        if(over||now-this.lastSent>=FRAME_MS)this.publish(frame);
        for(const g of this.guests)if(g.link&&g.index>=0&&now-g.lastInput>INPUT_TIMEOUT_MS){g.lastInput=Infinity;this.worker({type:'controls',robot:g.index,controls:STILL});}
        this.hooks.view(this.codec!.view(frame,this.me));
        if(over)this.finish(frame);
        return true;
    }
    private publish(frame:MatchFrame) {
        this.lastSent=performance.now();
        if(!this.guests.some(g=>g.link&&g.index>=0))return;
        const packet=this.codec!.encode(frame);
        for(const g of this.guests)if(g.index>=0)g.link?.sendState(packet);
    }
    private finish(frame:MatchFrame,early=false) {
        this.phase='final';
        this.result={scores:frame.scores,early,robots:this.entrants.map((e,i)=>({name:e.name,robot:e.document.name,alliance:e.alliance,pickups:frame.robots[i].pickups,scored:frame.robots[i].scored}))};
        this.sync();
    }
    /** Ends a running match now and shows the score so far. */
    endEarly() {
        if(this.phase!=='playing'||!this.last){this.stop();return;}
        this.worker({type:'pause'});this.finish(this.last,true);
    }
    /** Returns everyone to the lobby. */
    stop(reason?:string) {
        clearTimeout(this.loadTimer);this.countdown.cancel();
        if(this.phase!=='lobby'&&this.phase!=='final')this.worker({type:'pause'});
        this.phase='lobby';this.me=-1;for(const g of this.guests)g.index=-1;
        if(reason)this.broadcast({type:'notice',message:reason});
        this.sync();this.hooks.ended(reason);
    }
    drive(_now:number,controls:Controls){if(this.me>=0)this.worker({type:'controls',robot:this.me,controls});return undefined;}
    leave() {
        clearTimeout(this.loadTimer);this.countdown.cancel();
        if(this.phase!=='lobby')this.worker({type:'pause'});
        this.phase='lobby';this.me=-1;
        for(const g of [...this.guests])if(g.link){g.link.onClose=undefined;g.link.send({type:'closed'});const link=g.link;setTimeout(()=>link.close(),300);}
        this.guests=[];
    }
}
export class ClientSession extends MatchSession {
    readonly hosting=false;
    private incoming:Entrant[]=[];
    private predictor?:Predictor;
    private lastTick=-1;
    private running=false;
    private done=false;
    notice?:(message:string)=>void;
    constructor(private link:Link,document:RobotDocument,hooks:SessionHooks) {
        super(hooks);
        link.onMessage=m=>void this.receive(m).catch(e=>this.finishSession(e instanceof Error?e.message:'The match could not load.'));
        link.onState=data=>{if(data instanceof ArrayBuffer)this.update(data);};
        link.onClose=()=>this.finishSession('Lost the connection to the host.');
        this.setRobot(document);
    }
    private finishSession(reason:string) {
        if(this.done)return;
        this.done=true;this.release();this.phase='lobby';this.me=-1;this.link.onClose=undefined;this.link.close();this.hooks.ended(reason);
    }
    private release(){this.predictor?.free();this.predictor=undefined;this.running=false;}
    private async receive(m:any) {
        if(this.done)return;
        if(m.type==='refused'||m.type==='closed'){this.finishSession(m.message ?? 'The host closed the match.');return;}
        if(m.type==='notice')this.notice?.(m.message);
        if(m.type==='count'&&this.me>=0)this.hooks.count(m.remaining);
        if(m.type==='entrant')this.incoming[m.index]=m.entrant;
        if(m.type==='lobby') {
            const was=this.phase;
            this.phase=m.phase;this.players=m.players;this.you=m.you;this.hostName=m.host;this.result=m.result;
            if(m.phase==='final')this.release();
            if(m.phase==='lobby'&&was!=='lobby'){this.release();const played=this.me>=0;this.me=-1;if(played)this.hooks.ended();}
            this.hooks.changed();
        }
        if(m.type==='start') {
            await RAPIER.init();
            if(this.done)return;
            this.release();
            this.match=m.match;this.me=m.me;this.lastTick=-1;
            this.setup(this.incoming.slice(0,m.count).map(e=>({...e,document:matchRobot(e.document)})));this.incoming=[];
            this.predictor=new Predictor(this.entrants,this.me);
            this.hooks.begin(this.entrants,this.me);
            this.link.send({type:'loaded',match:this.match});
        }
    }
    private update(data:ArrayBuffer) {
        if(!this.codec||!this.predictor||this.me<0||new DataView(data).getUint8(0)!==this.match)return;
        const frame=this.codec.decode(data);
        // Fast updates can overtake each other; an older one is worthless.
        if(frame.tick<this.lastTick||(frame.tick===this.lastTick&&frame.running))return;
        this.lastTick=frame.tick;this.running=frame.running;
        this.predictor.correct(frame.robots);
        this.hooks.view(this.codec.view(frame,this.me));
    }
    drive(now:number,controls:Controls) {
        if(!this.predictor)return undefined;
        const seq=this.predictor.tick+1,input=this.running?controls:STILL;
        if(this.predictor.advance(now,input)&&this.running)this.link.sendState(JSON.stringify({m:this.match,q:seq,x:input.x,y:input.y,t:input.turn,h:input.held}));
        return this.predictor.pose();
    }
    setRobot(document:RobotDocument){matchRobot(document);this.link.send({type:'robot',document});}
    takeSeat(seat:Seat){this.link.send({type:'seat',seat});}
    leave(){this.done=true;this.release();this.phase='lobby';this.me=-1;this.link.onClose=undefined;this.link.close();}
}
