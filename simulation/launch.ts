import RAPIER from '@dimforge/rapier3d-compat';
import type {PieceDefinition,SeasonDefinition} from '../contracts/field';
import {faceFrame,inverse,launchDirection,multiply,orientation,rotate3,type Quat} from '../contracts/geometry';
import type {Subsystem,Surface,Vec3} from '../contracts/model';
import type {Pose} from './chassis';
import {ENVIRONMENT_COLLISION_GROUPS,FLOOR_COLLISION_GROUPS,pieceCollider} from './piece-physics';
/** An action's face on the field, for a robot at that pose. */
export function surfaceFrame(b:Subsystem,s:Surface,pose:Pose) {
    const local=faceFrame(b,s),robotQ=orientation(pose.yaw),center=rotate3(local.center,robotQ),normal=rotate3(local.normal,robotQ);
    return {...local,b,center:[pose.x+center[0],pose.y+center[1],center[2]] as Vec3,normal,world:(v:Vec3)=>rotate3(rotate3(v,local.q),robotQ),local:(v:Vec3)=>rotate3(rotate3(v,inverse(robotQ)),inverse(local.q))};
}
/** Where one piece leaves an outtake, and how. The robot's own motion is not included. */
export function releaseFrom(frame:ReturnType<typeof surfaceFrame>,s:Surface,pose:Pose,piece:PieceDefinition,offset:Vec3) {
    const tangent=frame.world(offset),direction=rotate3(launchDirection(s,frame.q),orientation(pose.yaw));
    return {
        mouth:frame.center.map((n,i)=>n+tangent[i]) as Vec3,
        position:frame.center.map((n,i)=>n+frame.normal[i]*(piece.radius+.045)+tangent[i]) as Vec3,
        velocity:direction.map(n=>n*s.speed) as Vec3,
        spin:frame.world(s.spin),
        rotation:multiply(orientation(pose.yaw+frame.b.yaw,frame.b.pitch,frame.b.roll),orientation(s.yaw,-s.pitch)),
    };
}
export function addPiece(world:RAPIER.World,piece:PieceDefinition,restitution:number,position:Vec3,velocity:Vec3,spin:Vec3,rotation:Quat) {
    const body=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...position).setRotation(rotation).setLinvel(...velocity).setAngvel({x:spin[0],y:spin[1],z:spin[2]}).setCcdEnabled(true));
    // Rolling tubes otherwise never come to rest, which keeps them simulating.
    if(piece.shape==='tube')body.setAngularDamping(.5);
    world.createCollider(pieceCollider(piece).setFriction(.6).setRestitution(restitution).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max),body);
    return body;
}
/** The floor, walls and structures of a season. */
export function addField(world:RAPIER.World,season:SeasonDefinition) {
    world.createCollider(RAPIER.ColliderDesc.cuboid(season.length/2,season.width/2,.1).setTranslation(0,0,-.1).setFriction(.7).setRestitution(0).setCollisionGroups(FLOOR_COLLISION_GROUPS));
    for(const g of season.geometry)if(g.solid)world.createCollider(RAPIER.ColliderDesc.cuboid(...g.size.map(v=>v/2) as Vec3).setTranslation(...g.position).setRotation(orientation(g.yaw ?? 0,g.pitch,g.roll)).setFriction(.7).setRestitution(0).setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS));
}
