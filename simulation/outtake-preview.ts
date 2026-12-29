import RAPIER from '@dimforge/rapier3d-compat';
import {multiply} from '../contracts/geometry';
import {DT,ticksFor,type RobotDocument,type Surface,type Vec3} from '../contracts/model';
import {acceptedTypes,seasonFor} from '../seasons/registry';
import {Chassis,type Pose} from './chassis';
import {addField,addPiece,releaseFrom,surfaceFrame} from './launch';
import {outtakeOffsets} from './outtake-grid';
import {pieceCollider,pieceShape} from './piece-physics';
import type {Snapshot} from './protocol';
/** How long a test piece lasts: 2 seconds. */
export const PREVIEW_TICKS=Math.round(2/DT);
const MAX_PIECES=120;
// Most of a display frame stays free for drawing, so a heavy outtake slows down instead of freezing the editor.
const FRAME_BUDGET=8;
const inside=(max:number,...values:number[])=>values.every(n=>Number.isFinite(n)&&Math.abs(n)<=max);
const sized=(...values:number[])=>inside(3,...values)&&values.every(n=>n>0);
/** The editor accepts half-finished values, which the physics engine does not. */
const solidRobot=({basics:b,subsystems}:RobotDocument)=>sized(b.length,b.width,b.height)&&inside(1000,b.mass)&&b.mass>0
    &&subsystems.every(s=>sized(...s.size)&&inside(5,...s.position)&&inside(100,s.yaw,s.pitch ?? 0,s.roll ?? 0));
const launchable=(s:Surface)=>inside(50,s.speed)&&inside(100,s.yaw,s.pitch)&&inside(1000,...s.spin)&&inside(60,s.interval)&&s.interval>0;
const vector=(v:Vec3)=>({x:v[0],y:v[1],z:v[2]});
/** Fires one outtake over and over from a parked robot, with the same launch and physics as Drive. */
export class OuttakePreview {
    private world=new RAPIER.World({x:0,y:0,z:-9.81});
    private chassis?:Chassis;
    private live=new Map<string,{body:RAPIER.RigidBody;type:string;born:number}>();
    private tick=0;
    // The world has to step once before it can tell what is in the way.
    private ready=2;
    private count=0;
    private shots=0;
    private released=-Infinity;
    private left=0;
    constructor(private document:RobotDocument,private pose:Pose) {
        const season=seasonFor(document.seasonId);
        this.world.timestep=DT;this.world.numSolverIterations=2;addField(this.world,season);
        // Pieces already on the field stay put, so the picture is the same for every shot.
        for(const p of season.pieces)this.world.createCollider(pieceCollider(season.pieceTypes.find(t=>t.id===p.type)!).setTranslation(...p.position));
        this.chassis=this.park();
    }
    /** Follows edits without interrupting the pieces in the air. */
    setRobot(document:RobotDocument) {
        this.document=document;
        if(this.chassis)this.world.removeRigidBody(this.chassis.body);
        this.chassis=this.park();
        // The moved parts block a release only after the world has stepped.
        this.ready=this.tick+2;
    }
    private park() {
        if(!solidRobot(this.document))return;
        const chassis=new Chassis(this.world,this.document,this.pose);
        chassis.body.setBodyType(RAPIER.RigidBodyType.Fixed,false);
        return chassis;
    }
    /** True when a release has been due for longer than a test piece lasts, so something else is in the way. */
    get stuck(){return this.tick-this.due>PREVIEW_TICKS;}
    private due=2;
    advance(seconds:number,surfaceId:string) {
        // A tab that was hidden carries on instead of catching up.
        this.left+=Math.min(seconds,.1);
        const begun=performance.now();
        for(;this.left>=DT;this.left-=DT) {
            if(performance.now()-begun>FRAME_BUDGET){this.left=0;break;}
            this.step(surfaceId);
        }
    }
    step(surfaceId:string) {
        this.tick++;
        for(const [id,piece] of this.live)if(this.tick-piece.born>=PREVIEW_TICKS){this.world.removeRigidBody(piece.body);this.live.delete(id);}
        const surface=this.document.surfaces.find(s=>s.id===surfaceId);
        this.due=Math.max(this.due,this.released+Math.max(1,ticksFor(surface?.interval ?? 0)));
        if(this.tick>=this.ready&&this.tick>=this.released+Math.max(1,ticksFor(surface?.interval ?? 0)))this.fire(surfaceId);
        this.world.step();
    }
    private fire(surfaceId:string) {
        const s=this.document.surfaces.find(s=>s.id===surfaceId),b=this.document.subsystems.find(b=>b.id===s?.owner),x=s?.unitsX ?? 1,y=s?.unitsY ?? 1;
        if(!this.chassis||!s||!b||!s.faces.length||!launchable(s)||!(x>=1&&y>=1&&x*y<=100))return;
        const season=seasonFor(this.document.seasonId),types=acceptedTypes(this.document,s);
        // An outtake that takes several kinds of piece shows them in turn.
        const piece=season.pieceTypes.find(p=>p.id===types[this.shots%types.length]);if(!piece)return;
        const frame=surfaceFrame(b,s,this.pose),{shape,rotation}=pieceShape(piece),before=this.live.size;
        for(const offset of outtakeOffsets(x,y,Math.min(x*y,MAX_PIECES-this.live.size),frame.axis,Math.max(piece.radius,season.pieceTypes[0].radius)*2+.02)) {
            const out=releaseFrom(frame,s,this.pose,piece,offset);
            if(this.world.intersectionWithShape(vector(out.position),multiply(out.rotation,rotation),shape))continue;
            const bounce=this.document.field?.bounciness?.[piece.id] ?? piece.bounciness ?? 0;
            this.live.set('preview:'+ ++this.count,{body:addPiece(this.world,piece,bounce,out.position,out.velocity,out.spin,out.rotation),type:piece.id,born:this.tick});
        }
        if(this.live.size===before)return;
        this.shots++;this.released=this.due=this.tick;
    }
    get pieces():Snapshot['pieces'] {
        return [...this.live].map(([id,{body,type}])=>{const p=body.translation(),q=body.rotation();return {id,type,position:[p.x,p.y,p.z],rotation:[q.x,q.y,q.z,q.w]};});
    }
    dispose(){this.world.free();}
}
