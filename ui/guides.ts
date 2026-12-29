import * as THREE from 'three';
import type {RobotDocument,Vec3} from '../contracts/model';
import {INCH} from '../contracts/inch-grid';
import {seasonFor} from '../seasons/registry';
export interface Guide {kind:'score'|'reach'|'start';label?:string;z:number;halfLength:number;halfWidth:number;loops:Vec3[][]}
const COLORS={score:0x5fe3ff,reach:0xff6b7c,start:0xffb04a};
const loop=(x:number,y:number,z:number):Vec3[]=>[[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z],[-x,-y,z]];
/** Lines around a robot, in its own frame: every height that scores, and the season's size limits. */
export function guidesFor(d:RobotDocument):Guide[] {
    const {limits}=seasonFor(d.seasonId),x=d.basics.length/2,y=d.basics.width/2,reach=limits?.reach ?? .3,outX=x+reach,outY=y+reach;
    const heights=new Map<string,{name:string;z:number}>();
    for(const goal of d.field?.scoringElements ?? []) {
        // “Blue reef L2 · 7” and “Red reef L2 · 1” are the same height to a robot.
        const name=goal.name.replace(/^(blue|red)\s+/i,'').replace(/\s*·\s*\d+$/,''),z=goal.position[2];
        heights.set(name.toLowerCase()+Math.round(z*200),{name:name[0]?.toUpperCase()+name.slice(1),z});
    }
    const rows=[...heights.values()].sort((a,b)=>a.z-b.z).slice(0,16),score:Guide[]=[];
    for(const {name,z} of rows) {
        const text=`${name} · ${+(z/INCH).toFixed(1)} in`,last=score.filter(g=>g.label).at(-1);
        // Labels this close would sit on top of each other.
        if(last&&z-last.z<2.5*INCH)last.label+='   '+text;
        score.push({kind:'score',...(last&&z-last.z<2.5*INCH?{}:{label:text}),z,halfLength:outX,halfWidth:outY,loops:[loop(outX,outY,z)]});
    }
    if(!limits)return score;
    const box=(kind:'reach'|'start',hx:number,hy:number,z:number,top:boolean,label:string):Guide=>({kind,label,z:top?z:.01,halfLength:hx,halfWidth:hy,loops:[loop(hx,hy,.01),...(top?[loop(hx,hy,z)]:[]),...[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b]):Vec3[]=>[[a*hx,b*hy,.01],[a*hx,b*hy,z]])]});
    return [...score,
        box('reach',outX,outY,Math.max(limits.startHeight,...rows.map(r=>r.z)),false,`Reach limit · ${+(limits.reach/INCH).toFixed(1)} in`),
        box('start',x,y,limits.startHeight,true,`Starting height limit · ${+(limits.startHeight/INCH).toFixed(1)} in`)];
}
/** Where a flat plane cuts the box the guides fill, as corners in order. The box grows to reach a center outside it. */
export function crossSection(guides:readonly Guide[],center:Vec3,normal:Vec3):Vec3[] {
    const points=guides.flatMap(g=>g.loops.flat());if(!points.length)return [];
    const low=center.map((c,i)=>Math.min(c,i===2?0:Infinity,...points.map(p=>p[i]))),high=center.map((c,i)=>Math.max(c,...points.map(p=>p[i])));
    const corners=[0,1,2,3,4,5,6,7].map(n=>[0,1,2].map(i=>n>>i&1?high[i]:low[i]) as Vec3),side=corners.map(p=>p.reduce((sum,v,i)=>sum+(v-center[i])*normal[i],0));
    const cut:Vec3[]=[],add=(p:Vec3)=>{if(!cut.some(c=>c.every((v,i)=>Math.abs(v-p[i])<1e-6)))cut.push(p);};
    for(let a=0;a<8;a++)for(const bit of [1,2,4]) {
        const b=a|bit;if(b===a)continue;
        if(Math.abs(side[a])<1e-9)add(corners[a]);
        if(Math.abs(side[b])<1e-9)add(corners[b]);
        if(side[a]*side[b]<-1e-18){const t=side[a]/(side[a]-side[b]);add(corners[a].map((v,i)=>v+(corners[b][i]-v)*t) as Vec3);}
    }
    if(cut.length<3)return [];
    // Put them in order around the middle.
    const n=new THREE.Vector3(...normal).normalize(),u=new THREE.Vector3(...(Math.abs(n.z)<.9?[0,0,1]:[1,0,0]) as Vec3).cross(n).normalize(),v=n.clone().cross(u);
    const middle=cut.reduce((sum,p)=>sum.add(new THREE.Vector3(...p)),new THREE.Vector3()).divideScalar(cut.length);
    const angle=(p:Vec3)=>{const d=new THREE.Vector3(...p).sub(middle);return Math.atan2(d.dot(v),d.dot(u));};
    return cut.sort((a,b)=>angle(a)-angle(b));
}
/** A see-through plane across the guides, to line a subsystem up while it moves along one arrow. */
export class GhostPlane extends THREE.Group {
    private fill=new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshBasicMaterial({transparent:true,opacity:.22,side:THREE.DoubleSide,depthWrite:false}));
    private edge=new THREE.LineLoop(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({transparent:true,opacity:.9}));
    constructor(){super();this.visible=false;this.add(this.fill,this.edge);}
    show(corners:readonly Vec3[],color:number) {
        this.visible=corners.length>2;if(!this.visible)return;
        const points=corners.map(p=>new THREE.Vector3(...p));
        this.fill.geometry.dispose();this.edge.geometry.dispose();
        this.fill.geometry=new THREE.BufferGeometry().setFromPoints(points).setIndex(points.slice(2).flatMap((_,i)=>[0,i+1,i+2]));
        this.edge.geometry=new THREE.BufferGeometry().setFromPoints(points);
        this.fill.material.color.setHex(color);this.edge.material.color.setHex(color);
    }
}
/** Draws the guides. Add it to the robot so they stay around it. */
export class Guides extends THREE.Group {
    private key='';
    show(d?:RobotDocument) {
        const guides=d?guidesFor(d):[],key=JSON.stringify(guides);if(key===this.key)return;
        this.clearLines();this.key=key;
        for(const guide of guides) {
            const points=guide.loops.flatMap(line=>line.slice(1).flatMap((p,i)=>[new THREE.Vector3(...line[i]),new THREE.Vector3(...p)]));
            const line=new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points),new THREE.LineDashedMaterial({color:COLORS[guide.kind],dashSize:.02,gapSize:.025,transparent:true,opacity:.9}));
            line.computeLineDistances();this.add(line);
            if(guide.label)this.add(this.text(guide,guide.label));
        }
    }
    private text({kind,z,halfLength,halfWidth}:Guide,label:string) {
        const canvas=document.createElement('canvas'),c=canvas.getContext('2d')!,font='600 40px "Mona Sans",sans-serif';
        c.font=font;canvas.width=Math.ceil(c.measureText(label).width)+24;canvas.height=60;
        c.font=font;c.textBaseline='middle';c.fillStyle='#0a172bd0';c.fillRect(0,0,canvas.width,canvas.height);c.fillStyle='#'+COLORS[kind].toString(16);c.fillText(label,12,32);
        // The same size on screen at any distance, so they stay readable.
        const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
        const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:texture,transparent:true,depthTest:false,depthWrite:false,sizeAttenuation:false})),height=.022;
        sprite.scale.set(height*canvas.width/canvas.height,height,1);sprite.renderOrder=6;
        // Scoring heights read down the front corner, limits down the back one.
        if(kind==='score'){sprite.center.set(0,.5);sprite.position.set(halfLength,-halfWidth,z);}else{sprite.center.set(0,.5);sprite.position.set(-halfLength,-halfWidth,z+(kind==='reach'?.05:0));}
        return sprite;
    }
    private clearLines() {
        for(const child of this.children) {
            if(child instanceof THREE.LineSegments){child.geometry.dispose();child.material.dispose();}
            if(child instanceof THREE.Sprite){child.material.map?.dispose();child.material.dispose();}
        }
        this.clear();
    }
}
