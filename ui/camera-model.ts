import type { Vec3 } from '../contracts/model';
import { orientation, rotate3 } from '../contracts/geometry';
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

export interface RobotExtent { radius: number; height: number }
interface Part { position: Vec3; size: Vec3; yaw: number; pitch?: number; roll?: number }
/** Upright cylinder around the chassis and its mechanisms, so spinning never changes the framing. */
export function robotExtent(chassis: { length: number; width: number; height: number }, parts: readonly Part[]): RobotExtent {
    let radius = Math.hypot(chassis.length, chassis.width) / 2, height = chassis.height;
    for (const part of parts) {
        const q = orientation(part.yaw, part.pitch ?? 0, part.roll ?? 0);
        const [a, b, c] = part.size.map((n, i) => rotate3([0, 1, 2].map(axis => axis === i ? n / 2 : 0) as Vec3, q));
        const reach = Math.max(...[1, -1].flatMap(u => [1, -1].map(v => Math.hypot(a[0] + u * b[0] + v * c[0], a[1] + u * b[1] + v * c[1]))));
        radius = Math.max(radius, Math.hypot(part.position[0], part.position[1]) + reach);
        height = Math.max(height, part.position[2] + Math.abs(a[2]) + Math.abs(b[2]) + Math.abs(c[2]));
    }
    return { radius, height };
}

export interface DriverView { yaw: number; pitch: number }
// Straight down the field, tilted just enough that the field fills the frame rather than empty space above it.
export const FORWARD: DriverView = { yaw: 0, pitch: -.25 };
const nearest = (value: number, low: number, high: number) => low > high ? (low + high) / 2 : Math.max(low, Math.min(high, value));
/**
 * The view closest to `preferred` that keeps the robot inside `fill` of the frame.
 * Yaw 0 looks straight down the field (+X) and pitch 0 is level. A robot too large to fit is centred.
 */
export function frameRobot(eye: Vec3, robot: readonly [number, number], extent: RobotExtent, fov: number, aspect: number, fill: number, preferred: DriverView = FORWARD): DriverView {
    const tall = Math.tan(fov * Math.PI / 360) * fill, wide = tall * aspect, half = Math.atan(tall);
    const points = Array.from({ length: 16 }, (_, i) => {
        const angle = i * Math.PI / 8, x = robot[0] + extent.radius * Math.cos(angle) - eye[0], y = robot[1] + extent.radius * Math.sin(angle) - eye[1];
        return { bearing: Math.atan2(y, x), distance: Math.max(.05, Math.hypot(x, y)) };
    });
    const drops = [-eye[2], extent.height - eye[2]];
    let { yaw, pitch } = preferred;
    // Turning changes how far down the robot appears and tilting changes how far across, so settle both.
    for (let pass = 0; pass < 6; pass++) {
        let low = -Infinity, high = Infinity;
        for (const { bearing, distance } of points) for (const drop of drops) {
            const elevation = Math.atan2(drop, Math.max(.05, distance * Math.cos(bearing - yaw)));
            low = Math.max(low, elevation - half);
            high = Math.min(high, elevation + half);
        }
        pitch = nearest(preferred.pitch, low, high);
        low = -Infinity; high = Infinity;
        const across = wide * Math.cos(pitch), lean = Math.atan(across);
        for (const { bearing, distance } of points) for (const drop of drops) {
            const room = lean + Math.asin(Math.max(-1, Math.min(1, wide * drop * Math.sin(pitch) / (distance * Math.hypot(1, across)))));
            low = Math.max(low, bearing - room);
            high = Math.min(high, bearing + room);
        }
        yaw = nearest(preferred.yaw, low, high);
    }
    return { yaw, pitch };
}
const EASY_FILL = .8, HARD_FILL = .96;
/** Eases toward the most forward-facing view, but never lets a fast robot outrun the frame. */
export function trackRobot(view: DriverView, eye: Vec3, robot: readonly [number, number], extent: RobotExtent, fov: number, aspect: number, factor: number): DriverView {
    const goal = frameRobot(eye, robot, extent, fov, aspect, EASY_FILL);
    const eased = { yaw: view.yaw + (goal.yaw - view.yaw) * factor, pitch: view.pitch + (goal.pitch - view.pitch) * factor };
    return frameRobot(eye, robot, extent, fov, aspect, HARD_FILL, eased);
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
