import test,{before} from 'node:test';
import assert from 'node:assert/strict';
import {RAPIER} from '../simulation/runtime';
import {pieceCollider,ENVIRONMENT_COLLISION_GROUPS,FLOOR_COLLISION_GROUPS,PIECE_COLLISION_GROUPS} from '../simulation/piece-physics';
import {seasonFor} from '../seasons/registry';
import type {PieceDefinition} from '../contracts/field';
import {createPile,drivePile} from './fixtures/pile';
before(async()=>{await RAPIER.init();});
const pieces=seasonFor('reefscape-2025').pieceTypes,coral=pieces.find(p=>p.id==='coral')!,algae=pieces.find(p=>p.id==='algae')!;
const origin={x:0,y:0,z:0};
const interacts=(a:number,b:number)=>!!(((a>>>16)&b&0xffff)&&((b>>>16)&a&0xffff));
function addPiece(world:RAPIER.World,piece:PieceDefinition,x=0,speed=0){
 const body=world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(x,0,0).setLinvel(speed,0,0).setCcdEnabled(true));
 world.createCollider(pieceCollider(piece).setFriction(.6),body);
 return body;
}
test('pieces collide with everything while the robot and field ignore the floor',()=>{
 for(const other of [PIECE_COLLISION_GROUPS,ENVIRONMENT_COLLISION_GROUPS,FLOOR_COLLISION_GROUPS])assert.ok(interacts(PIECE_COLLISION_GROUPS,other));
 assert.ok(interacts(ENVIRONMENT_COLLISION_GROUPS,ENVIRONMENT_COLLISION_GROUPS));
 assert.ok(!interacts(ENVIRONMENT_COLLISION_GROUPS,FLOOR_COLLISION_GROUPS));
});
test('each piece is a single primitive collider with its full mass, and Coral lies along local X',()=>{
 const world=new RAPIER.World(origin);
 try{
  for(const piece of pieces){const body=addPiece(world,piece);world.step();assert.equal(body.numColliders(),1);assert.ok(Math.abs(body.mass()-piece.mass)<1e-6);world.removeRigidBody(body);}
  addPiece(world,coral);world.step();
  const reach=(dir:{x:number;y:number;z:number})=>1-world.castRay(new RAPIER.Ray({x:-dir.x,y:-dir.y,z:-dir.z},dir),2,true)!.timeOfImpact;
  assert.ok(Math.abs(reach({x:1,y:0,z:0})-coral.size[0]/2)<.001);assert.ok(Math.abs(reach({x:0,y:0,z:1})-coral.size[1]/2)<.001);
 }finally{world.free();}
});
test('Coral and Algae still collide with other game pieces',()=>{
 for(const other of [coral,algae]){
  const world=new RAPIER.World(origin);world.timestep=1/120;
  try{
   const a=addPiece(world,coral,-.5,2),b=addPiece(world,other,.5,-2);
   for(let i=0;i<90;i++)world.step();
   const minimum=coral.size[0]/2+(other.shape==='sphere'?other.radius:other.size[0]/2);
   assert.ok(b.translation().x-a.translation().x>minimum-.01,other.name+' cannot pass through Coral');
  }finally{world.free();}
 }
});
test('fast Coral keeps CCD and cannot tunnel through a thin field wall',()=>{
 const world=new RAPIER.World(origin);world.timestep=1/120;
 try{
  const body=addPiece(world,coral,-.6,20);
  world.createCollider(RAPIER.ColliderDesc.cuboid(.0025,.5,.5).setCollisionGroups(ENVIRONMENT_COLLISION_GROUPS));
  for(let i=0;i<30;i++)world.step();assert.ok(body.translation().x<-coral.size[0]/2+.01);assert.ok(body.isCcdEnabled());
 }finally{world.free();}
});
test('optimized floor contact supports Coral and Algae and preserves their bounciness',()=>{
 for(const piece of [coral,algae]){
  const drop=(bounce:number)=>{
   const world=new RAPIER.World({x:0,y:0,z:-9.81});world.timestep=1/120;
   try{
    const body=addPiece(world,piece);body.setTranslation({x:0,y:0,z:1},true);
    for(let i=0;i<body.numColliders();i++)body.collider(i).setRestitution(bounce);
    world.createCollider(RAPIER.ColliderDesc.cuboid(2,2,.1).setTranslation(0,0,-.1).setCollisionGroups(FLOOR_COLLISION_GROUPS).setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max));
    let peakUp=0;for(let i=0;i<180;i++){world.step();peakUp=Math.max(peakUp,body.linvel().z);}
    return {peakUp,z:body.translation().z,speed:Math.abs(body.linvel().z)};
   }finally{world.free();}
  };
  const settled=drop(0);assert.ok(settled.speed<.02);assert.ok(Math.abs(settled.z-(piece.shape==='sphere'?piece.radius:piece.size[1]/2))<.01);
  const elastic=drop(.9);assert.ok(elastic.peakUp>2&&elastic.peakUp>5*settled.peakUp);
 }
});
test('driving through a crowded mixed pile conserves pieces and replays deterministically',()=>{
 const run=()=>{
  const sim=createPile('mixed',18);
  try{
   for(let tick=0;tick<180;tick++)drivePile(sim,tick);
   const snapshot=sim.snapshot();assert.equal(snapshot.pieces.length,18);assert.equal(new Set(snapshot.pieces.map(p=>p.id)).size,18);
   assert.ok(snapshot.pieces.every(p=>[...p.position,...p.rotation].every(Number.isFinite)));assert.ok(snapshot.pose.x>-3);
   return {pieces:snapshot.pieces,pose:snapshot.pose};
  }finally{sim.free();}
 };
 assert.deepEqual(run(),run());
});
