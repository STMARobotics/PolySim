import * as THREE from 'three';
import {previewDocument} from '../contracts/states';
import type {RobotDocument} from '../contracts/model';
import {addChassis,subsystemMesh} from './robot-mesh';

// Reuse one offscreen canvas for the entire library.
let renderer:THREE.WebGLRenderer|undefined;
export function robotPreview(document:RobotDocument):string {
    try {
        if(!renderer){
            renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
            renderer.setSize(600,360,false);
        }
        const d=previewDocument(document,{}),scene=new THREE.Scene(),robot=new THREE.Group();
        const light=new THREE.DirectionalLight(0xfff0d6,3);
        light.position.set(-3,-5,12);
        scene.add(robot,light,new THREE.HemisphereLight(0xd4e8ff,0x344035,2.5));
        addChassis(d,robot);
        for(const sub of d.subsystems)robot.add(subsystemMesh(d,sub));
        try {
            const camera=new THREE.OrthographicCamera();
            camera.up.set(0,0,1);
            camera.position.set(1,-1,.8).setLength(30);
            camera.lookAt(0,0,0);
            camera.updateMatrixWorld();
            // Fit the projected geometry, including off-center and rotated mechanisms.
            robot.updateMatrixWorld(true);
            const bounds=new THREE.Box3(),point=new THREE.Vector3();
            for(const mesh of robot.children){
                if(!(mesh instanceof THREE.Mesh))continue;
                const positions=mesh.geometry.getAttribute('position');
                const view=new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);
                for(let i=0;i<positions.count;i++)bounds.expandByPoint(point.fromBufferAttribute(positions,i).applyMatrix4(view));
            }
            const center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3());
            const aspect=renderer.domElement.width/renderer.domElement.height;
            const halfHeight=Math.max(size.y,size.x/aspect)*.55;
            camera.left=center.x-halfHeight*aspect;
            camera.right=center.x+halfHeight*aspect;
            camera.top=center.y+halfHeight;
            camera.bottom=center.y-halfHeight;
            camera.updateProjectionMatrix();
            renderer.render(scene,camera);
            return `<img class="robot-preview" alt="" src="${renderer.domElement.toDataURL()}">`;
        } finally {
            for(const mesh of robot.children){
                if(!(mesh instanceof THREE.Mesh))continue;
                mesh.geometry.dispose();
                for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])m.dispose();
            }
        }
    } catch {
        return '<span>Preview unavailable</span>';
    }
}
