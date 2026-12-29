import {FACES,type Vec3} from '../contracts/model';
import type {FieldConfiguration,ScoringElement,ScoringSurface} from '../contracts/field';
import {orientation,rotate3,inverse,type Quat} from '../contracts/geometry';
import type {ScoringTarget} from '../contracts/targeting';
import type {Alliance} from '../contracts/match';
export interface ScoringPlane {element:ScoringElement;surface:ScoringSurface;position:Vec3;size:Vec3;rotation:Quat;axis:number;localPlane:number;radius:number}
export type ReceiveResult={kind:'accepted'|'full'|'incompatible';element:ScoringElement}|{kind:'none'|'already-scored'};
export function scoringPlanes(element:ScoringElement):ScoringPlane[] {
 const rotation=orientation(element.yaw,element.pitch,element.roll);
 return element.surfaces.flatMap(surface=>surface.faces.map(face=>{
  const axis=Math.floor(FACES.indexOf(face)/2),offset:Vec3=[0,0,0],size=[...element.size] as Vec3;
  offset[axis]=element.size[axis]/2*(face[0]==='+'?1:-1);size[axis]=.006;
  const v=rotate3(offset,rotation);
  return {element,surface,position:element.position.map((p,i)=>p+v[i]) as Vec3,size,rotation,axis,localPlane:offset[axis],radius:Math.hypot(...size)/2};
 }));
}
export class FieldEngine {
 inventory=new Map<string,{id:string;type:string}[]>();
 private consumed=new Set<string>();
 private planes:ScoringPlane[];
 private accepts=new Map<string,string[]>();
 private nextRelease=new Map<string,number>();
 constructor(private configuration:FieldConfiguration){this.planes=configuration.scoringElements.flatMap(scoringPlanes);for(const g of configuration.scoringElements){this.inventory.set(g.id,[]);this.accepts.set(g.id,[...new Set(g.surfaces.flatMap(s=>s.accepts).filter(t=>g.accepts.includes(t)))]);}}
 score(id:string,type:string,previous:Vec3,current:Vec3,contact:(plane:ScoringPlane,position:Vec3)=>boolean,pieceRadius=.25) {
  const result=this.receive(id,type,previous,current,contact,pieceRadius,false);
  return result.kind==='accepted'?result.element:undefined;
 }
 tryReceive(id:string,type:string,previous:Vec3,current:Vec3,contact:(plane:ScoringPlane,position:Vec3)=>boolean,pieceRadius=.25,sweep?:(plane:ScoringPlane,previous:Vec3,current:Vec3)=>boolean):ReceiveResult {
  return this.receive(id,type,previous,current,contact,pieceRadius,true,sweep);
 }
 private receive(id:string,type:string,previous:Vec3,current:Vec3,contact:(plane:ScoringPlane,position:Vec3)=>boolean,pieceRadius:number,reportRejected:boolean,sweep?:(plane:ScoringPlane,previous:Vec3,current:Vec3)=>boolean):ReceiveResult {
  if(this.consumed.has(id))return {kind:'already-scored'};
  let rejected:ReceiveResult={kind:'none'};
  const [px,py,pz]=previous,dx=current[0]-px,dy=current[1]-py,dz=current[2]-pz,length2=dx*dx+dy*dy+dz*dz;
  for(const plane of this.planes) {
   // Reject distant faces first, without allocating: this runs for every moving piece and face.
   const ox=plane.position[0]-px,oy=plane.position[1]-py,oz=plane.position[2]-pz,reach=plane.radius+pieceRadius+.002;
   const t=length2?Math.max(0,Math.min(1,(ox*dx+oy*dy+oz*dz)/length2)):0,ex=ox-dx*t,ey=oy-dy*t,ez=oz-dz*t;
   if(ex*ex+ey*ey+ez*ez>reach*reach)continue;
   const g=plane.element,stored=this.inventory.get(g.id)!;
   const compatible=g.accepts.includes(type)&&plane.surface.accepts.includes(type),full=stored.length>=g.capacity;
   if(!reportRejected&&(!compatible||full))continue;
   let touching=contact(plane,current);
   if(!touching&&reportRejected)touching=contact(plane,previous);
   if(!touching&&sweep)touching=sweep(plane,previous,current);
   if(!touching) {
    const local=(p:Vec3)=>rotate3(p.map((v,i)=>v-g.position[i]) as Vec3,inverse(plane.rotation));
    const a=local(previous)[plane.axis]-plane.localPlane,b=local(current)[plane.axis]-plane.localPlane;
    if(a*b<0) {const t=a/(a-b);touching=contact(plane,previous.map((v,i)=>v+(current[i]-v)*t) as Vec3);}
   }
   if(touching){
    if(!compatible||full){if(rejected.kind==='none')rejected={kind:compatible?'full':'incompatible',element:g};continue;}
    stored.push({id,type});this.consumed.add(id);return {kind:'accepted',element:g};
   }
  }
  return rejected;
 }
 /** Human players only feed robots of their own alliance; outside a match any robot will do. */
 releases(tick:number,robots:readonly {x:number;y:number;alliance?:Alliance}[]) {
  return this.configuration.sources.filter(source=>{
   if(!source.enabled||tick<(this.nextRelease.get(source.id) ?? 1))return false;
   if(source.mode==='proximity'&&!robots.some(r=>(!r.alliance||(r.alliance==='blue')===(source.position[0]<0))&&Math.hypot(r.x-source.position[0],r.y-source.position[1])<=source.proximity))return false;
   this.nextRelease.set(source.id,tick+Math.max(1,Math.ceil(source.cooldown*120)));return true;
  });
 }
 targets():ScoringTarget[]{return this.configuration.scoringElements.map(g=>({id:g.id,position:g.position,valid:g.points>0&&g.surfaces.length>0&&(this.inventory.get(g.id)?.length ?? 0)<g.capacity,accepts:this.accepts.get(g.id)!}));}
 snapshot(){return [...this.inventory].map(([element,pieces])=>({element,pieces:structuredClone(pieces)}));}
}
