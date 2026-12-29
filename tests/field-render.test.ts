import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {Viewport} from '../ui/viewport';
import {createSeasonRobot,seasonFor} from '../seasons/registry';
import {RenderFrames} from '../ui/render-frames';

test('fixed field geometry stays outside the editable maps while scoring and sources use world coordinates',()=>{
 const d=createSeasonRobot('reefscape-2025'),goal=d.field!.scoringElements[0];
 const prototype=Viewport.prototype as any;
 let attached:THREE.Mesh|undefined;
 const state:any={document:d,scene:new THREE.Scene(),fieldVisual:new THREE.Group(),scoringVisual:new THREE.Group(),fieldMeshes:new Map(),fieldFills:new Map(),pieceMeshes:new Map(),balls:new THREE.Group(),placeEye(){},driverEye:new THREE.Vector3(),station:2,fieldSeason:'',fieldEditing:true,selected:goal.id,transform:{attach:(mesh:THREE.Mesh)=>{attached=mesh;}},disposeGroup:prototype.disposeGroup,box:prototype.box};
 prototype.makeField.call(state);prototype.renderScoring.call(state);
 try {
  assert.equal(state.pieceMeshes.size,2);assert.equal(state.fieldMeshes.size,88);assert.equal(state.fieldVisual.parent,state.scene);assert.equal(state.scoringVisual.parent,state.scene);
  assert.equal(attached!.userData.id,goal.id);assert.deepEqual(attached!.position.toArray(),goal.position);assert.deepEqual(attached!.userData.baseSize,goal.size);
  assert.ok([...state.fieldMeshes.keys()].every((id:any)=>d.field!.scoringElements.some(g=>g.id===id)||d.field!.sources.some(s=>s.id===id)));
  assert.ok(!state.fieldMeshes.has('barge:crossbar'));
  const coral=state.pieceMeshes.get('coral'),algae=state.pieceMeshes.get('algae');assert.ok(coral.geometry instanceof THREE.LatheGeometry);assert.ok(algae.geometry instanceof THREE.SphereGeometry);
  state.frames=new RenderFrames();state.fillUniforms=new Map();state.fillCaps=new Map();state.previewArc=()=>{};
  prototype.update.call(state,{tick:1,running:false,pose:{x:0,y:0,yaw:0},pieces:[],tokens:[],fieldInventory:[{element:goal.id,pieces:[{id:'one',type:'coral'}]}]});
  const fill=state.fieldFills.get(goal.id);assert.equal(fill.visible,true);assert.equal(fill.scale.z,1/goal.capacity);assert.ok(Math.abs(fill.position.z-(-goal.size[2]/2+goal.size[2]/goal.capacity/2))<1e-10);
 } finally {
  prototype.disposeGroup.call(state,state.fieldVisual);prototype.disposeGroup.call(state,state.scoringVisual);
  for(const mesh of state.pieceMeshes.values()){mesh.dispose();mesh.geometry.dispose();mesh.material.dispose();}
 }
});

test('outside Field editing the whole field and its receivers take a handful of draw calls and keep their fills',()=>{
 const d=createSeasonRobot('reefscape-2025'),goal=d.field!.scoringElements[5],season=seasonFor(d.seasonId),prototype=Viewport.prototype as any;
 const state:any={document:d,scene:new THREE.Scene(),fieldVisual:new THREE.Group(),scoringVisual:new THREE.Group(),fieldMeshes:new Map(),fieldFills:new Map(),pieceMeshes:new Map(),balls:new THREE.Group(),placeEye(){},driverEye:new THREE.Vector3(),station:2,fieldSeason:'',fieldEditing:false,selected:'',disposeGroup:prototype.disposeGroup};
 prototype.makeField.call(state);prototype.renderScoring.call(state);
 try{
  let draws=0;for(const root of [state.fieldVisual,state.scoringVisual])root.traverseVisible((o:any)=>{if(o.geometry)draws++;});assert.ok(draws<=4,String(draws));
  const solids=state.fieldVisual.children.find((o:any)=>o instanceof THREE.InstancedMesh);assert.equal(solids.count,season.geometry.length+1);
  // Rotated instances must match the transform that physics uses.
  const index=season.geometry.findIndex(g=>g.pitch&&g.yaw),g=season.geometry[index],matrix=new THREE.Matrix4(),p=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();
  solids.getMatrixAt(index+1,matrix);matrix.decompose(p,q,s);
  assert.ok(p.distanceTo(new THREE.Vector3(...g.position))<1e-5&&s.distanceTo(new THREE.Vector3(...g.size))<1e-5);
  assert.ok(q.angleTo(new THREE.Quaternion().setFromEuler(new THREE.Euler(g.roll ?? 0,g.pitch,g.yaw,'ZYX')))<1e-3);
  const fill=state.fieldFills.get(goal.id);assert.equal(state.fieldFills.size,88);assert.equal(fill.visible,false);assert.deepEqual(fill.getWorldPosition(new THREE.Vector3()).toArray(),goal.position);
 }finally{prototype.disposeGroup.call(state,state.fieldVisual);prototype.disposeGroup.call(state,state.scoringVisual);for(const mesh of state.pieceMeshes.values()){mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();}}
});
