import type { Vec3 } from '../contracts/model';
import { MOUSE, Vector3, Plane, Mesh, InstancedMesh, type Camera, type Object3D, type Raycaster } from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
export function configureEditOrbit(controls: OrbitControls) {
    controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE };
    controls.zoomToCursor = true;
    controls.maxPolarAngle = Math.PI - .01;
}
export type DriverStation = 1 | 2 | 3;
export function stationCameraPosition(station: DriverStation, fieldLength = 12, fieldWidth = 8): Vec3 {
    return [-fieldLength / 2 - .3, (2 - station) * fieldWidth / 3, 1.9];
}
export function trackingFactor(dt: number, response = 12): number {
    return 1 - Math.exp(-response * Math.max(0, Math.min(.1, dt)));
}

// Pick rendered solids only. Grid lines, selection outlines and gizmos are not surfaces.
export function orbitPoint(ray:Raycaster, camera:Camera, target:Vector3, roots:Object3D[]) {
    const solids:Mesh[]=[];
    for(const root of roots){
        root.updateWorldMatrix(true,true);
        root.traverseVisible(object=>{
            if(!(object instanceof Mesh))return;
            if(object instanceof InstancedMesh)object.computeBoundingSphere();
            solids.push(object);
        });
    }
    const hit=ray.intersectObjects(solids,false)[0];
    if(hit)return hit.point;
    const plane=new Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new Vector3()),target);
    return ray.ray.intersectPlane(plane,new Vector3())??target.clone();
}

// OrbitControls always looks at its target. Translate the camera and target together
// after each rotation so an off-axis pivot stays at the same pixel, including damping.
export function anchorOrbit(camera:Camera,target:Vector3,pivot:Vector3) {
    const local=camera.worldToLocal(pivot.clone());
    const shift=new Vector3();
    return ()=>{
        shift.copy(local).applyQuaternion(camera.quaternion).add(camera.position);
        shift.subVectors(pivot,shift);
        camera.position.add(shift);
        target.add(shift);
    };
}
