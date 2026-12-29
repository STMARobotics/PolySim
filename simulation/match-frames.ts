import type {RobotDocument,Vec3} from '../contracts/model';
import type {AllianceScores} from '../contracts/match';
import type {SeasonDefinition} from '../contracts/field';
import type {RobotFrame,Snapshot} from './protocol';
/** Everything players need to draw one moment of a match. */
export interface MatchFrame {match:number;tick:number;running:boolean;slow:boolean;scores:AllianceScores;robots:RobotFrame[];pieces:Snapshot['pieces'];goals:number[]}
const LENGTH=1000,ANGLE=5000,UNIT=32767,NO_AIM=-32768;
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a));
const short=(n:number)=>Math.max(-32767,Math.min(32767,Math.round(n)));
const byte=(n:number)=>Math.max(0,Math.min(255,Math.round(n)));
/**
 * Packs a frame into about 1–2 KB instead of 15 KB of JSON. Each packet stands alone,
 * so a lost one costs nothing: the next arrives moments later.
 */
export class MatchCodec {
    private ids=new Map<string,number>();
    private buffer=new DataView(new ArrayBuffer(16384));
    constructor(private documents:readonly RobotDocument[],private season:SeasonDefinition) {}
    frame(s:Snapshot,match:number):MatchFrame {
        return {match,tick:s.tick,running:s.running,slow:s.slow,scores:s.scores!,robots:s.robots!,pieces:s.pieces,goals:s.fieldInventory!.map(row=>row.pieces.length)};
    }
    encode(f:MatchFrame):ArrayBuffer {
        const v=this.buffer;let o=0;
        const u8=(n:number)=>{v.setUint8(o,byte(n));o++;},u16=(n:number)=>{v.setUint16(o,Math.max(0,Math.min(65535,Math.round(n))));o+=2;},i16=(n:number)=>{v.setInt16(o,short(n));o+=2;},u32=(n:number)=>{v.setUint32(o,n);o+=4;};
        const angle=(n:number)=>i16((Math.abs(n)>6.5?wrap(n):n)*ANGLE);
        u8(f.match);u32(f.tick);u8(Number(f.running)|Number(f.slow)<<1);u16(f.scores.blue);u16(f.scores.red);
        u8(f.robots.length);
        for(const [index,r] of f.robots.entries()) {
            i16(r.pose.x*LENGTH);i16(r.pose.y*LENGTH);angle(r.pose.yaw);u32(r.ack);u16(r.age);
            if(r.aim===undefined){v.setInt16(o,NO_AIM);o+=2;}else angle(wrap(r.aim));
            u16(r.pickups);u16(r.scored);u8(r.subsystems.length);
            for(const [i,s] of r.subsystems.entries()) {
                const states=this.documents[index].subsystems[i].states!;
                u8(Math.max(0,states.findIndex(t=>t.id===s.stateId)));u8(Number(s.solid)|Number(!!s.transition)<<1);
                s.position.forEach(n=>i16(n*LENGTH));s.size.forEach(n=>i16(n*LENGTH));angle(s.yaw);angle(s.pitch);angle(s.roll);
                u16(s.capacity);u16(r.fills[s.id] ?? 0);
            }
        }
        const pieces=f.pieces.slice(0,255);u8(pieces.length);
        for(const p of pieces) {
            let id=this.ids.get(p.id);if(id===undefined)this.ids.set(p.id,id=this.ids.size);
            u16(id);u8(Math.max(0,this.season.pieceTypes.findIndex(t=>t.id===p.type)));
            p.position.forEach(n=>i16(n*LENGTH));p.rotation.forEach(n=>i16(n*UNIT));
        }
        u8(f.goals.length);f.goals.forEach(u8);
        return v.buffer.slice(0,o) as ArrayBuffer;
    }
    decode(data:ArrayBuffer):MatchFrame {
        const v=new DataView(data);let o=0;
        const u8=()=>v.getUint8(o++),u16=()=>{o+=2;return v.getUint16(o-2);},i16=()=>{o+=2;return v.getInt16(o-2);},u32=()=>{o+=4;return v.getUint32(o-4);};
        const vec=():Vec3=>[i16()/LENGTH,i16()/LENGTH,i16()/LENGTH],angle=()=>i16()/ANGLE;
        const match=u8(),tick=u32(),flags=u8(),scores={blue:u16(),red:u16()};
        const robots=Array.from({length:u8()},(_,index):RobotFrame=>{
            const pose={x:i16()/LENGTH,y:i16()/LENGTH,yaw:angle()},ack=u32(),age=u16(),aim=i16(),pickups=u16(),scored=u16(),fills:Record<string,number>={};
            const subsystems=Array.from({length:u8()},(_,i)=>{
                const sub=this.documents[index].subsystems[i],state=u8(),bits=u8(),position=vec(),size=vec(),yaw=angle(),pitch=angle(),roll=angle(),capacity=u16();
                fills[sub.id]=u16();
                return {id:sub.id,stateId:sub.states![state].id,...(bits&2?{transition:'moving'}:{}),position,size,yaw,pitch,roll,capacity,solid:!!(bits&1)};
            });
            return {pose,subsystems,fills,pickups,scored,ack,age,...(aim===NO_AIM?{}:{aim:aim/ANGLE})};
        });
        const pieces=Array.from({length:u8()},()=>({id:'#'+u16(),type:this.season.pieceTypes[u8()].id,position:vec(),rotation:[i16()/UNIT,i16()/UNIT,i16()/UNIT,i16()/UNIT] as [number,number,number,number]}));
        return {match,tick,running:!!(flags&1),slow:!!(flags&2),scores,robots,pieces,goals:Array.from({length:u8()},u8)};
    }
    /** The frame as the driver of one robot sees it, in the form single-robot Drive already understands. */
    view(f:MatchFrame,me:number):Snapshot {
        const mine=f.robots[me];
        return {tick:f.tick,running:f.running,slow:f.slow,pose:mine.pose,subsystems:mine.subsystems,fills:mine.fills,pickups:mine.pickups,scored:mine.scored,score:0,scores:f.scores,robots:f.robots,pieces:f.pieces,
            fieldInventory:this.season.defaults.scoringElements.map((g,i)=>({element:g.id,pieces:Array.from({length:f.goals[i] ?? 0},()=>({id:'',type:''}))})),
            tokens:[],edgeMetrics:{},releases:0,escaped:[],cycles:[],log:[],blocked:[],recording:[]};
    }
}
