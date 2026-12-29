import RAPIER from '@dimforge/rapier3d-compat';
import {orientation} from '../contracts/geometry';
import {DT,type Vec3} from '../contracts/model';
import type {Entrant} from '../contracts/match';
import {seasonFor} from '../seasons/registry';
import {ENVIRONMENT_COLLISION_GROUPS} from './piece-physics';
import {Chassis,type Pose} from './chassis';
import {startPose} from './runtime';
import type {Controls,RobotFrame} from './protocol';
const HISTORY=240,MAX_BACKLOG=.1,SNAP_DISTANCE=1.5;
const turnBetween=(from:number,to:number)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));
/**
 * Drives this player's own robot at once instead of waiting for the host to answer.
 * The host stays right: each update says where it had the robot after a given input,
 * and any difference from what was predicted then is eased away.
 */
export class Predictor {
    tick=0;
    private world:RAPIER.World;
    private robots:Chassis[];
    private history:Pose[]=[];
    private before:Pose;
    private now:Pose;
    private latest?:readonly RobotFrame[];
    private accumulator=0;
    private last?:number;
    constructor(entrants:readonly Entrant[],private me:number) {
        const season=seasonFor(entrants[me].document.seasonId);
        this.world=new RAPIER.World({x:0,y:0,z:0});
        this.world.timestep=DT;this.world.numSolverIterations=2;
        for(const g of season.geometry)if(g.solid)this.world.createCollider(RAPIER.ColliderDesc.cuboid(...g.size.map(v=>v/2) as Vec3).setTranslation(...g.position).setRotation(orientation(g.yaw ?? 0,g.pitch,g.roll)).setFriction(.7).setRestitution(0).setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS));
        this.robots=entrants.map(e=>new Chassis(this.world,e.document,startPose(season,e)));
        this.before=this.now=this.robots[me].pose();
    }
    /** Runs up to `time` in milliseconds. Returns true when at least one tick ran. */
    advance(time:number,input:Controls) {
        this.accumulator=Math.min(MAX_BACKLOG,this.accumulator+Math.max(0,time-(this.last ?? time))/1000);
        this.last=time;
        const from=this.tick;
        while(this.accumulator>=DT){this.accumulator-=DT;this.step(input);}
        return this.tick>from;
    }
    step(input:Controls) {
        this.tick++;
        const mine=this.robots[this.me];
        this.robots.forEach((robot,i)=>{
            const target=this.latest?.[i];
            if(i===this.me){robot.drive(input,target?.aim);return;}
            if(!target)return;
            // Others chase their latest reported place, but can still be shoved.
            const at=robot.pose(),dx=target.pose.x-at.x,dy=target.pose.y-at.y,gap=Math.hypot(dx,dy);
            if(gap>SNAP_DISTANCE){robot.body.setTranslation({x:target.pose.x,y:target.pose.y,z:0},true);robot.body.setLinvel({x:0,y:0,z:0},true);return;}
            robot.body.setLinvel({x:dx*15,y:dy*15,z:0},true);robot.body.setAngvel({x:0,y:0,z:turnBetween(at.yaw,target.pose.yaw)*15},true);
        });
        this.world.step();
        this.before=this.now;this.now=mine.pose();
        this.history[this.tick%HISTORY]=this.now;
    }
    correct(robots:readonly RobotFrame[]) {
        this.latest=robots;
        robots.forEach((r,i)=>this.robots[i].updateParts(r.subsystems));
        const truth=robots[this.me],at=truth.ack+truth.age-1;
        if(!truth.ack||at<1||at<=this.tick-HISTORY)return;
        const then=this.history[Math.min(at,this.tick)%HISTORY];if(!then)return;
        const dx=truth.pose.x-then.x,dy=truth.pose.y-then.y,turn=turnBetween(then.yaw,truth.pose.yaw),distance=Math.hypot(dx,dy);
        const share=distance>SNAP_DISTANCE?1:Math.min(.6,.1+distance),twist=distance>SNAP_DISTANCE?1:Math.min(.6,.1+Math.abs(turn));
        const move=(p:Pose):Pose=>({x:p.x+dx*share,y:p.y+dy*share,yaw:p.yaw+turn*twist});
        // Shift what was predicted since as well, so the same difference is not corrected twice.
        this.history=this.history.map(p=>p&&move(p));this.before=move(this.before);this.now=move(this.now);
        const body=this.robots[this.me].body;
        body.setTranslation({x:this.now.x,y:this.now.y,z:0},true);body.setRotation(orientation(this.now.yaw),true);
    }
    pose():Pose {
        const f=this.accumulator/DT,a=this.before,b=this.now;
        return {x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f,yaw:a.yaw+turnBetween(a.yaw,b.yaw)*f};
    }
    free(){this.world.free();}
}
