import RAPIER from '@dimforge/rapier3d-compat';
import {orientation} from '../contracts/geometry';
import {DT,type RobotDocument,type Vec3} from '../contracts/model';
import {ENVIRONMENT_COLLISION_GROUPS} from './piece-physics';
import {aimingTurn,angleDelta} from './targeting';
import type {Controls} from './protocol';
export interface Pose {x:number;y:number;yaw:number}
interface Part {id:string;position:Vec3;size:Vec3;yaw:number;pitch?:number;roll?:number;solid:boolean}
// Rotation in rad/s²: spin up gradually, but brake hard so the robot barely coasts past the driver's input.
const SPIN_UP=6,SPIN_BRAKE=80;
/** A robot's rigid body and drivetrain. Matches and network prediction share it, so they drive identically. */
export class Chassis {
    readonly body:RAPIER.RigidBody;
    private colliders=new Map<string,RAPIER.Collider>();
    private shapes=new Map<string,string>();
    private transforms=new Map<string,string>();
    constructor(world:RAPIER.World,private document:RobotDocument,start:Pose) {
        const b=document.basics;
        const placement=RAPIER.RigidBodyDesc.dynamic().setTranslation(start.x,start.y,0).setGravityScale(0);
        if(start.yaw)placement.setRotation(orientation(start.yaw));
        this.body=world.createRigidBody(placement);
        this.body.setEnabledTranslations(true,true,false,true);
        this.body.setEnabledRotations(false,false,true,true);
        world.createCollider(RAPIER.ColliderDesc.cuboid(b.length/2,b.width/2,b.height/2).setTranslation(0,0,b.height/2).setMass(b.mass).setFriction(.1).setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS),this.body);
        for(const s of document.subsystems) {
            const collider=world.createCollider(RAPIER.ColliderDesc.cuboid(...s.size.map(n=>n/2) as Vec3).setTranslation(...s.position).setRotation(orientation(s.yaw,s.pitch,s.roll)).setDensity(0).setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS),this.body);
            collider.setEnabled(s.solid);this.colliders.set(s.id,collider);
        }
    }
    pose():Pose {const p=this.body.translation(),q=this.body.rotation();return {x:p.x,y:p.y,yaw:2*Math.atan2(q.z,q.w)};}
    updateParts(parts:readonly Part[]) {
        for(const part of parts) {
            const collider=this.colliders.get(part.id);if(!collider)continue;
            const shape=part.size.join(',');
            if(this.shapes.get(part.id)!==shape) {collider.setShape(new RAPIER.Cuboid(...part.size.map(n=>n/2) as Vec3));this.shapes.set(part.id,shape);}
            const transform=[...part.position,part.yaw,part.pitch,part.roll,part.solid].join(',');
            if(this.transforms.get(part.id)===transform)continue;
            this.transforms.set(part.id,transform);
            collider.setTranslationWrtParent({x:part.position[0],y:part.position[1],z:part.position[2]});collider.setRotationWrtParent(orientation(part.yaw,part.pitch,part.roll));collider.setEnabled(part.solid);
        }
    }
    drive(input:Controls,aimHeading?:number) {
        const b=this.document.basics;
        let x=input.x*b.loadedSpeed,y=input.y*b.loadedSpeed,w=input.turn*b.angularSpeed;
        if(aimHeading!==undefined)w=aimingTurn(angleDelta(aimHeading,this.pose().yaw),b.angularSpeed);
        // Desaturate translation and rotation together at the four module positions.
        const max=Math.max(...[-1,1].flatMap(sx=>[-1,1].map(sy=>Math.hypot(x-w*sy*b.width/2,y+w*sx*b.length/2))));
        if(max>b.loadedSpeed) {const f=b.loadedSpeed/max;x*=f;y*=f;w*=f;}
        const current=this.body.linvel(),dx=x-current.x,dy=y-current.y,mag=Math.hypot(dx,dy),limit=b.acceleration*DT;
        this.body.setLinvel({x:current.x+dx*Math.min(1,limit/(mag||1)),y:current.y+dy*Math.min(1,limit/(mag||1)),z:0},true);
        const spin=this.body.angvel().z,wanted=spin*w>0?Math.sign(w)*Math.min(Math.abs(spin),Math.abs(w)):0;
        // Shed unwanted rotation first; only then spin up toward the new input.
        const kept=spin+Math.max(-SPIN_BRAKE*DT,Math.min(SPIN_BRAKE*DT,wanted-spin));
        this.body.setAngvel({x:0,y:0,z:Math.abs(kept-wanted)<1e-9?wanted+Math.max(-SPIN_UP*DT,Math.min(SPIN_UP*DT,w-wanted)):kept},true);
    }
}
