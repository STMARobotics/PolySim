import RAPIER from '@dimforge/rapier3d-compat';
import type {PieceDefinition} from '../contracts/field';
import type {Quat} from '../contracts/geometry';

// The robot drives in a plane with gravity disabled, so it must ignore the floor.
const ENVIRONMENT=1,PIECE=2,FLOOR=4;
const groups=(membership:number,filter:number)=>(membership<<16)|filter;
export const ENVIRONMENT_COLLISION_GROUPS=groups(ENVIRONMENT,ENVIRONMENT|PIECE);
export const FLOOR_COLLISION_GROUPS=groups(FLOOR,PIECE);
export const PIECE_COLLISION_GROUPS=groups(PIECE,ENVIRONMENT|PIECE|FLOOR);

export interface PieceShape {shape:RAPIER.Shape;rotation:Quat}
const IDENTITY:Quat={x:0,y:0,z:0,w:1};
// Rapier cylinders run along Y; tubes run along the body's local X axis.
const ALONG_X:Quat={x:0,y:0,z:-Math.SQRT1_2,w:Math.SQRT1_2};
const cache=new Map<string,PieceShape>();
// Every piece is one solid primitive, shared by collision, scoring and clearance.
// Tubes are solid here even though they render hollow: a compound open wall costs
// dozens of colliders and shape queries per piece on every tick.
export function pieceShape(piece:PieceDefinition):PieceShape {
 const key=[piece.shape,piece.radius,...piece.size].join(',');
 let entry=cache.get(key);
 if(!entry){
  entry=piece.shape==='sphere'?{shape:new RAPIER.Ball(piece.radius),rotation:IDENTITY}
   :piece.shape==='box'?{shape:new RAPIER.Cuboid(piece.size[0]/2,piece.size[1]/2,piece.size[2]/2),rotation:IDENTITY}
   :{shape:new RAPIER.Cylinder(piece.size[0]/2,piece.size[1]/2),rotation:ALONG_X};
  cache.set(key,entry);
 }
 return entry;
}
export function pieceCollider(piece:PieceDefinition):RAPIER.ColliderDesc {
 const {shape,rotation}=pieceShape(piece);
 return new RAPIER.ColliderDesc(shape).setRotation(rotation).setMass(piece.mass).setCollisionGroups(PIECE_COLLISION_GROUPS);
}
