import * as THREE from 'three';
import type {Vec3} from '../contracts/model';
import type {Quat} from '../contracts/geometry';

export interface BoxInstance {position:Vec3;size:Vec3;rotation:Quat;color?:number}
// Draws any number of static boxes that share a material with one draw call.
export function instancedBoxes(boxes:readonly BoxInstance[],material:THREE.Material):THREE.InstancedMesh {
    const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),material,boxes.length);
    const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),rotation=new THREE.Quaternion(),size=new THREE.Vector3(),color=new THREE.Color();
    boxes.forEach((box,i)=>{
        const q=box.rotation;
        mesh.setMatrixAt(i,matrix.compose(position.set(...box.position),rotation.set(q.x,q.y,q.z,q.w),size.set(...box.size)));
        if(box.color!==undefined)mesh.setColorAt(i,color.setHex(box.color));
    });
    mesh.computeBoundingSphere();
    return mesh;
}
