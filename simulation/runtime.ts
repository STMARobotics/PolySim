import {StateEngine} from './states';
import {TargetingEngine} from './targeting';
import {Chassis,type Pose} from './chassis';
import {allianceOf,type Alliance,type Entrant} from '../contracts/match';
import {orientation,rotate3,inverse,faceFrame,launchDirection,multiply,type Quat} from '../contracts/geometry';
import RAPIER from '@dimforge/rapier3d-compat';
import {triggerActive} from '../contracts/triggers';
import { DT, clone, ticksFor, validate, syncSurfaceLinks, type RobotDocument, type Surface, type Vec3 } from '../contracts/model';
import {seasonFor,acceptedTypes} from '../seasons/registry';
import type {PieceDefinition,SeasonDefinition} from '../contracts/field';
import {ensureField} from '../contracts/field-validation';
import {FieldEngine,type ScoringPlane} from './field';
import {pieceShape,pieceCollider,ENVIRONMENT_COLLISION_GROUPS,FLOOR_COLLISION_GROUPS} from './piece-physics';
import { GraphEngine } from './graph';
import { outtakeOffsets } from './outtake-grid';
import type { Controls, InputFrame, RobotFrame, Snapshot } from './protocol';
// Bounds unattended human-player feeding; pieces already on the field are unaffected.
export const MAX_LOOSE_PIECES = 60;
const CONTACT_MARGIN = .002;
const vector = (v: Vec3) => ({ x: v[0], y: v[1], z: v[2] });
const zero = (): Controls => ({ x: 0, y: 0, turn: 0, held: [] });
/** Where a robot starts: a lone robot uses the season start; a match lines each alliance up at its own wall, out of reach of the coral stations. */
export function startPose(season:SeasonDefinition,seat?:Pick<Entrant,'alliance'|'station'>):Pose {
    if(!seat)return {x:season.start[0],y:season.start[1],yaw:0};
    const side=seat.alliance==='blue'?1:-1;
    return {x:side*season.start[0],y:side*(2-seat.station)*1.5,yaw:side>0?0:Math.PI};
}
/** One robot in the world: its body, mechanisms, stored pieces and driver input. */
export class SimRobot {
    readonly chassis:Chassis;
    readonly graph:GraphEngine;
    readonly states:StateEngine;
    readonly targeting:TargetingEngine;
    readonly automaticTargeting:boolean;
    prevHeld=new Set<string>();
    held=new Set<string>();
    pressed=new Set<string>();
    cooldown=new Map<string,number>();
    blocked:string[]=[];
    pickups=0;
    scored=0;
    aimHeading?:number;
    // The network input this robot is following, and how many ticks it has been applied.
    ack=0;
    age=0;
    constructor(world:RAPIER.World,readonly document:RobotDocument,start:Pose,targets:ReturnType<FieldEngine['targets']>,clearance:number,readonly alliance?:Alliance) {
        this.states=new StateEngine(document);
        this.graph=new GraphEngine(document);
        this.targeting=new TargetingEngine(document,this.states,this.graph,this.ownTargets(targets),clearance);
        this.automaticTargeting=document.subsystems.some(s=>[s.targetingMode,...(s.states ?? []).map(t=>t.targetingMode)].some(mode=>!!mode&&mode!=='manual'));
        this.chassis=new Chassis(world,document,start);
    }
    get body(){return this.chassis.body;}
    pose(){return this.chassis.pose();}
    ownTargets(targets:ReturnType<FieldEngine['targets']>){return this.alliance?targets.filter(t=>allianceOf(t.id)===this.alliance):targets;}
    aim() {
        const v=this.body.linvel();
        this.aimHeading=this.targeting.update(this.pose(),{x:v.x,y:v.y,omega:this.body.angvel().z},this.held,this.pressed);
    }
    updateParts(){this.chassis.updateParts(this.document.subsystems);}
    surfaceFrame(s:Surface) {
        const b=this.document.subsystems.find(b=>b.id===s.owner)!,pose=this.pose(),local=faceFrame(b,s),robotQ=orientation(pose.yaw);
        const center=rotate3(local.center,robotQ),normal=rotate3(local.normal,robotQ);
        return {...local,b,center:[pose.x+center[0],pose.y+center[1],center[2]] as Vec3,normal,world:(v:Vec3)=>rotate3(rotate3(v,local.q),robotQ),local:(v:Vec3)=>rotate3(rotate3(v,inverse(robotQ)),inverse(local.q))};
    }
    frame():RobotFrame {
        const fills:Record<string,number>={};
        for(const token of this.graph.tokens.values())fills[token.owner]=(fills[token.owner] ?? 0)+1;
        return {pose:this.pose(),subsystems:this.states.snapshot(),fills,pickups:this.pickups,scored:this.scored,ack:this.ack,age:this.age,...(this.aimHeading===undefined?{}:{aim:this.aimHeading})};
    }
}
export class Simulation {
    world: RAPIER.World;
    readonly robots: SimRobot[]=[];
    season:SeasonDefinition;
    field:FieldEngine;
    pieceTypes=new Map<string,string>();
    private introduced=0;
    readonly scores={blue:0,red:0};
    // Whose launch a loose piece came from, so a scored shot counts for that robot.
    private launchedBy=new Map<string,SimRobot>();
    bodies = new Map<string, RAPIER.RigidBody>();
    previous = new Map<string, Vec3>();
    tick = 0;
    score = 0;
    pickups = 0;
    releases = 0;
    scored = 0;
    cycles: number[] = [];
    escaped: string[] = [];
    log: string[] = [];
    recording: InputFrame[] = [];
    private lastInput = '';
    private released = new Set<string>();
    private replayIndex = 0;
    private replayControls = zero();
    constructor(public document: RobotDocument, private replay?: InputFrame[], private entrants?: readonly Entrant[]) {
        document = this.document = syncSurfaceLinks(ensureField(clone(document)));
        this.season=seasonFor(document.seasonId);this.field=new FieldEngine(document.field!);
        const errors = validate(document).filter(i => i.level === 'error');
        if (errors.length)
            throw Error(errors[0].message);
        this.world = new RAPIER.World({ x: 0, y: 0, z: -9.81 });
        this.world.timestep = DT;
        this.world.numSolverIterations = 2;
        const fixed = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => this.world.createCollider(RAPIER.ColliderDesc.cuboid(sx / 2, sy / 2, sz / 2).setTranslation(x, y, z).setFriction(0.7).setRestitution(0).setCollisionGroups(FLOOR_COLLISION_GROUPS));
        fixed(0,0,-.1,this.season.length,this.season.width,.2);
        for(const g of this.season.geometry)if(g.solid)this.world.createCollider(RAPIER.ColliderDesc.cuboid(...g.size.map(v=>v/2) as Vec3).setTranslation(...g.position).setRotation(orientation(g.yaw ?? 0,g.pitch,g.roll)).setFriction(.7).setRestitution(0).setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS));
        const targets=this.field.targets(),clearance=this.season.pieceTypes[0].radius+.045;
        if(entrants)for(const e of entrants)this.robots.push(new SimRobot(this.world,this.prepare(e.document),startPose(this.season,e),targets,clearance,e.alliance));
        else this.robots.push(new SimRobot(this.world,document,startPose(this.season),targets,clearance));
        for (const p of this.season.pieces)
            this.spawn(p.id,p.position,[0,0,0],[0,0,0],p.type);
        this.world.step();
        for(const robot of this.robots){robot.aim();robot.updateParts();}
    }
    // Every robot in a match plays the same field, whatever its own document configures.
    private prepare(document:RobotDocument) {
        const robot=syncSurfaceLinks(ensureField({...clone(document),field:clone(this.document.field!)}));
        const error=validate(robot).find(i=>i.level==='error');
        if(error)throw Error(robot.name+': '+error.message);
        return robot;
    }
    // The first robot, which is the only one outside a match.
    get robot(){return this.robots[0].body;}
    get graph(){return this.robots[0].graph;}
    get states(){return this.robots[0].states;}
    get targeting(){return this.robots[0].targeting;}
    get blocked(){return this.robots[0].blocked;}
    pose(){return this.robots[0].pose();}
    private event(s: string) { this.log.unshift(`${(this.tick * DT).toFixed(2)} s  ${s}`); this.log.length = Math.min(40, this.log.length); }
    private spawn(id: string, position: Vec3, velocity: Vec3, spin: Vec3,type=this.season.pieceTypes[0].id,rotation:Quat={x:0,y:0,z:0,w:1}) {
        const definition=this.definition(type);this.pieceTypes.set(id,type);
        const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...position).setRotation(rotation).setLinvel(...velocity).setAngvel({ x: spin[0], y: spin[1], z: spin[2] }).setCcdEnabled(true));
        // Rolling tubes otherwise never come to rest, which keeps them simulating.
        if(definition.shape==='tube')body.setAngularDamping(.5);
        this.world.createCollider(pieceCollider(definition).setFriction(.6).setRestitution(this.document.field!.bounciness![type]).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max),body);
        this.bodies.set(id, body);
    }
    private award(goal:{id:string;points:number},robot?:SimRobot) {
        this.scored++;this.score+=goal.points;
        const alliance=allianceOf(goal.id);if(alliance)this.scores[alliance]+=goal.points;
        // Points always go to the goal's alliance, but only helping your own counts for a robot.
        if(robot&&(!robot.alliance||robot.alliance===alliance))robot.scored++;
    }
    private definition(type:string) { return this.season.pieceTypes.find(p=>p.id===type)!; }
    private touches(definition:PieceDefinition,rotation:Quat,plane:ScoringPlane,at:Vec3) {
        const piece=pieceShape(definition),contact=piece.shape.contactShape(vector(at),multiply(rotation,piece.rotation),new RAPIER.Cuboid(...plane.size.map(v=>v/2) as Vec3),vector(plane.position),plane.rotation,CONTACT_MARGIN);
        return !!contact&&contact.distance<=CONTACT_MARGIN;
    }
    step(input: Controls = zero(), others: readonly (Controls|undefined)[] = []) {
        this.tick++;
        if (this.replay) {
            while (this.replayIndex < this.replay.length && this.replay[this.replayIndex].tick <= this.tick)
                this.replayControls = this.replay[this.replayIndex++].controls;
            input = this.replayControls;
        }
        const key = JSON.stringify(input);
        if (key !== this.lastInput) {
            this.recording.push({ tick: this.tick, controls: clone(input) });
            this.lastInput = key;
        }
        const poses=this.robots.map(robot=>({...robot.pose(),alliance:robot.alliance}));
        if(this.bodies.size<MAX_LOOSE_PIECES)for(const source of this.field.releases(this.tick,poses))if(this.bodies.size<MAX_LOOSE_PIECES)this.spawn(`source:${source.id}:${++this.introduced}`,source.position,source.velocity,[0,0,0],source.pieceType);
        // Take turns going first, so no robot always wins a contested piece.
        const turn=this.tick%this.robots.length,order=[...this.robots.slice(turn),...this.robots.slice(0,turn)];
        for(const robot of order){const i=this.robots.indexOf(robot);this.operate(robot,i?others[i] ?? zero():input);}
        this.advanceWorld();
        for(const robot of order)this.collect(robot);
        for(const robot of this.robots)robot.graph.assertInvariants();
    }
    private enabled(robot:SimRobot,s:Surface,type:string) {
        if(!robot.states.active(s)||!acceptedTypes(robot.document,s).includes(type))return false;
        const e=robot.graph.transition(s.id,type);
        return !!e&&triggerActive(e.trigger,e.key,robot.held,robot.pressed)&&this.tick>=(robot.cooldown.get(s.id) ?? 0);
    }
    /** Mechanisms, outtakes and drivetrain for one robot, before the world moves. */
    private operate(robot:SimRobot,input:Controls) {
        robot.age++;
        robot.held=new Set(input.held);
        robot.pressed=new Set(input.held.filter(k=>!robot.prevHeld.has(k)));
        robot.prevHeld=robot.held;
        robot.blocked=robot.states.tick(this.tick,robot.held,robot.pressed,robot.graph);
        if(robot.automaticTargeting)robot.targeting.setTargets(robot.ownTargets(this.field.targets()));
        robot.aim();
        robot.updateParts();
        robot.graph.tick(this.tick,robot.held,robot.pressed,s=>robot.states.active(s));
        // A touching scoring face can take ownership directly; other outtakes need physical clearance.
        for (const s of robot.document.surfaces.filter(s => s.type === 'outtake' && this.tick >= (robot.cooldown.get(s.id) ?? 0))) {
            const candidates = [...robot.graph.tokens.values()].filter(t => t.node === s.id && !t.flight);
            if (!candidates.length) continue;
            const frame = robot.surfaceFrame(s);
            const spacing=Math.max(...candidates.map(t=>this.season.pieceTypes.find(p=>p.id===(t.pieceType ?? this.season.pieceTypes[0].id))!.radius),this.season.pieceTypes[0].radius)*2+.02;
            const offsets = outtakeOffsets(s.unitsX ?? 1, s.unitsY ?? 1, candidates.length, frame.axis,spacing);
            let released = 0;
            for (const [index, offset] of offsets.entries()) {
                const token = candidates[index], tangent = frame.world(offset);
                const definition=this.season.pieceTypes.find(p=>p.id===(token.pieceType ?? this.season.pieceTypes[0].id))!;
                const p = frame.center.map((n, i) => n + frame.normal[i] * (definition.radius + .045) + tangent[i]) as Vec3;
                const pose=robot.pose(),releaseRotation=multiply(orientation(pose.yaw+frame.b.yaw,frame.b.pitch,frame.b.roll),orientation(s.yaw,-s.pitch));
                const piece=pieceShape(definition),shapeRotation=multiply(releaseRotation,piece.rotation),mouth=frame.center.map((n,i)=>n+tangent[i]) as Vec3;
                const handoff=this.field.tryReceive(token.id,definition.id,mouth,p,(plane,at)=>this.touches(definition,releaseRotation,plane,at),definition.radius,(plane,from,to)=>!!piece.shape.castShape(
                    vector(from),shapeRotation,{x:to[0]-from[0],y:to[1]-from[1],z:to[2]-from[2]},
                    new RAPIER.Cuboid(...plane.size.map(v=>v/2) as Vec3),vector(plane.position),plane.rotation,
                    {x:0,y:0,z:0},CONTACT_MARGIN,1,true));
                if(handoff.kind==='accepted'){
                    robot.graph.tokens.delete(token.id);this.pieceTypes.set(token.id,definition.id);
                    this.releases++;released++;this.award(handoff.element,robot);
                    this.cycles.push((this.tick-token.captured)*DT);this.event(`Placed ${token.id} · ${handoff.element.name}`);
                    continue;
                }
                if(handoff.kind==='full'||handoff.kind==='incompatible'){
                    robot.blocked.push(`Blocked outtake: ${s.name} · ${handoff.element.name} ${handoff.kind==='full'?'is full':'does not accept '+definition.name}`);continue;
                }
                if(handoff.kind==='already-scored'){robot.blocked.push(`Blocked outtake: ${s.name} · piece already scored`);continue;}
                const blocked = this.world.intersectionWithShape(vector(p),shapeRotation,piece.shape);
                if (blocked) {
                    robot.blocked.push(`Blocked outtake: ${s.name}`);
                    continue;
                }
                const v = robot.body.linvel(), omega = robot.body.angvel().z;
                const dir = frame.world([Math.cos(s.pitch)*Math.cos(s.yaw),Math.cos(s.pitch)*Math.sin(s.yaw),Math.sin(s.pitch)]);
                const velocity: Vec3 = [v.x - omega * (p[1] - pose.y) + s.speed * dir[0], v.y + omega * (p[0] - pose.x) + s.speed * dir[1], s.speed * dir[2]];
                const spin = frame.world(s.spin);
                this.spawn(token.id,p,velocity,[spin[0],spin[1],spin[2]+omega],definition.id,releaseRotation);
                robot.graph.tokens.delete(token.id);
                this.released.add(token.id);
                this.launchedBy.set(token.id,robot);
                this.releases++;
                released++;
                this.cycles.push((this.tick - token.captured) * DT);
                this.event(`Released ${token.id}`);
            }
            if (released) robot.cooldown.set(s.id, this.tick + ticksFor(s.interval));
        }

        robot.chassis.drive(input,robot.aimHeading);
    }
    private advanceWorld() {
        this.previous.clear();
        for (const [id, body] of this.bodies) {
            const p = body.translation();
            this.previous.set(id, [p.x, p.y, p.z]);
        }
        this.world.step();
        for (const [id,body] of this.bodies) {
            // A resting piece was already checked where it stopped.
            if(body.isSleeping())continue;
            const p=body.translation(),prev=this.previous.get(id)!,type=this.pieceTypes.get(id)!,definition=this.definition(type);
            const goal=this.field.score(id,type,prev,[p.x,p.y,p.z],(plane,at)=>this.touches(definition,body.rotation(),plane,at),definition.radius);
            if(goal){this.world.removeRigidBody(body);this.bodies.delete(id);this.released.delete(id);this.award(goal,this.launchedBy.get(id));this.launchedBy.delete(id);this.event('Scored '+id+' · '+goal.name);continue;}
            if (p.z < -2 || Math.abs(p.x) > 25 || Math.abs(p.y) > 25) {
                this.world.removeRigidBody(body);
                this.bodies.delete(id);
                this.released.delete(id);
                this.escaped.push(id);
                this.event(`${id} left fixture (retired, unscored)`);
            }
        }
    }
    private collect(robot:SimRobot) {
        for (const s of robot.document.surfaces.filter(s => s.type === 'intake' && robot.states.active(s))) {
            const types=new Set(this.season.pieceTypes.map(p=>p.id).filter(type=>this.enabled(robot,s,type)));
            if(!types.size)continue;
            const candidates=[...this.bodies].filter(([id])=>types.has(this.pieceTypes.get(id)!)).sort(([a],[b])=>a.localeCompare(b));
            let captured = false;
            for (const face of s.faces) {
                const frame = robot.surfaceFrame({ ...s, faces: [face] });
                for (const [id, body] of candidates) {
                    const type=this.pieceTypes.get(id)!,definition=this.definition(type);
                    const p = body.translation(), prev = this.previous.get(id) ?? [p.x, p.y, p.z];
                    const toLocal = (v: Vec3): Vec3 => frame.local(v.map((p,i)=>p-frame.center[i]) as Vec3);
                    const a = toLocal(prev), z = toLocal([p.x, p.y, p.z]), axis = frame.axis;
                    const da = a[axis] * frame.sign, dz = z[axis] * frame.sign;
                    const near = Math.abs(dz) < definition.radius + 0.055 && dz >= -0.035;
                    const crossed = da > definition.radius && dz < definition.radius && dz >= -definition.radius;
                    if (!near && !crossed)
                        continue;
                    const f = crossed ? Math.min(1, Math.max(0, (da - definition.radius) / (da - dz))) : 1;
                    const sample = a.map((v, i) => v + (z[i] - v) * f);
                    if (sample.some((n, i) => i !== axis && Math.abs(n) > frame.b.size[i] / 2 + definition.radius * 0.7))
                        continue;
                    // Check the contact approach against solid field and other solid subsystem geometry.
                    const origin = { x: frame.center[0] + frame.normal[0] * 0.025, y: frame.center[1] + frame.normal[1] * 0.025, z: frame.center[2] + frame.normal[2] * 0.025 };
                    const delta = { x: p.x - origin.x, y: p.y - origin.y, z: p.z - origin.z };
                    const hit = this.world.castRay(new RAPIER.Ray(origin, delta), 1, true, undefined, undefined, undefined, undefined, c => c.parent()?.handle !== body.handle);
                    if (hit)
                        continue;
                    if (robot.graph.capture(id,s.id,this.tick,type)) {
                        this.world.removeRigidBody(body);
                        this.bodies.delete(id);
                        this.pickups++;
                        robot.pickups++;
                        this.launchedBy.delete(id);
                        robot.cooldown.set(s.id, this.tick + ticksFor(s.interval));
                        this.event(`Captured ${id}`);
                        captured = true;
                        break;
                    }
                }
                if (captured)
                    break;
            }
        }
    }
    snapshot(running = false, slow = false, includeRecording = true): Snapshot {
        return { fieldInventory:this.field.snapshot(),subsystems:this.states.snapshot(), tick: this.tick, running, pose: this.pose(), pieces: [...this.bodies].map(([id, b]) => { const p = b.translation(), q = b.rotation(); return { id,type:this.pieceTypes.get(id),position: [p.x, p.y, p.z], rotation: [q.x, q.y, q.z, q.w] }; }), tokens: this.graph.snapshot(), edgeMetrics: clone(this.graph.metrics), score: this.score, pickups: this.pickups, releases: this.releases, scored: this.scored, escaped: [...this.escaped], cycles: [...this.cycles], log: [...this.log], blocked: [...this.blocked], recording: includeRecording ? clone(this.recording) : [], slow, ...(this.entrants?{scores:{...this.scores},robots:this.robots.map(r=>r.frame())}:{}) };
    }
    free() { this.world.free(); }
}
export { RAPIER };
