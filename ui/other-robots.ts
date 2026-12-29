import * as THREE from 'three';
import type {Entrant} from '../contracts/match';
import {orientation} from '../contracts/geometry';
import type {RobotFrame} from '../simulation/protocol';
import {blendParts,blendYaw} from './render-frames';
export const ALLIANCE_COLORS={blue:0x2f7df0,red:0xe23b4e};
const CARRYING=0xffc705,MECHANISM=0xb9c6d3,FRAME=0x263b50,PER_CHASSIS=5;
/** Every robot but your own, drawn together with one draw call however many mechanisms they have. */
export class OtherRobots {
    readonly group=new THREE.Group();
    private mesh:THREE.InstancedMesh;
    private labels:(THREE.Sprite|undefined)[];
    private robotMatrix=new THREE.Matrix4();
    private partMatrix=new THREE.Matrix4();
    private position=new THREE.Vector3();
    private rotation=new THREE.Quaternion();
    private size=new THREE.Vector3();
    private color=new THREE.Color();
    constructor(private entrants:readonly Entrant[],private me:number) {
        const count=entrants.reduce((n,e,i)=>i===me?n:n+PER_CHASSIS+e.document.subsystems.length,0);
        this.mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({roughness:.7}),Math.max(1,count));
        this.mesh.count=count;this.mesh.castShadow=this.mesh.receiveShadow=true;this.mesh.frustumCulled=false;
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(this.mesh);
        this.labels=entrants.map((e,i)=>{
            if(i===me)return undefined;
            const canvas=document.createElement('canvas');canvas.width=256;canvas.height=48;
            const c=canvas.getContext('2d')!;c.font='600 30px "Mona Sans",sans-serif';c.textAlign='center';c.lineWidth=6;c.strokeStyle='#0a1426';c.fillStyle=e.alliance==='blue'?'#8fc0ff':'#ff9aa5';
            c.strokeText(e.name,128,34,250);c.fillText(e.name,128,34,250);
            const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(canvas),transparent:true,depthWrite:false}));
            sprite.scale.set(1.5,.28,1);this.group.add(sprite);return sprite;
        });
    }
    update(from:readonly RobotFrame[],to:readonly RobotFrame[],alpha:number) {
        let index=0;
        const put=(x:number,y:number,z:number,sx:number,sy:number,sz:number,color:number,q=orientation(0))=>{
            this.partMatrix.compose(this.position.set(x,y,z),this.rotation.set(q.x,q.y,q.z,q.w),this.size.set(sx,sy,sz));
            this.mesh.setMatrixAt(index,this.partMatrix.premultiply(this.robotMatrix));
            this.mesh.setColorAt(index++,this.color.setHex(color));
        };
        this.entrants.forEach((entrant,i)=>{
            if(i===this.me)return;
            const a=from[i] ?? to[i],b=to[i],d=entrant.document.basics,yaw=orientation(blendYaw(a.pose.yaw,b.pose.yaw,alpha)),bumper=ALLIANCE_COLORS[entrant.alliance];
            const x=a.pose.x+(b.pose.x-a.pose.x)*alpha,y=a.pose.y+(b.pose.y-a.pose.y)*alpha;
            this.robotMatrix.compose(this.position.set(x,y,0),this.rotation.set(yaw.x,yaw.y,yaw.z,yaw.w),this.size.set(1,1,1));
            put(0,0,d.height/2,d.length,d.width,d.height,FRAME);
            for(const s of [-1,1]){put(0,s*(d.width/2+.035),.15,d.length+.16,.09,.18,bumper);put(s*(d.length/2+.035),0,.15,.09,d.width+.08,.18,bumper);}
            let top=d.height;
            for(const part of blendParts(a.subsystems,b.subsystems,alpha,entrant.document)) {
                put(...part.position,...part.size,b.fills[part.id]?CARRYING:MECHANISM,orientation(part.yaw,part.pitch,part.roll));
                top=Math.max(top,part.position[2]+Math.max(...part.size)/2);
            }
            this.labels[i]?.position.set(x,y,top+.3);
        });
        this.mesh.instanceMatrix.needsUpdate=true;if(this.mesh.instanceColor)this.mesh.instanceColor.needsUpdate=true;
    }
    dispose() {
        this.mesh.geometry.dispose();(this.mesh.material as THREE.Material).dispose();this.mesh.dispose();
        for(const label of this.labels)if(label){label.material.map?.dispose();label.material.dispose();}
        this.group.removeFromParent();
    }
}
