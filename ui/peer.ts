import type {Link} from './match-session';
import {api,ApiError} from './cloud';
export interface OpenMatch {id:string;name:string;players:number;phase:'lobby'|'playing'}
const CHUNK=16_000,GATHER_MS=2500,CONNECT_MS=20_000,LOST_MS=8000,STATE_BACKLOG=64*1024;
const BLOCKED='Could not connect directly to the other player. This network may block direct connections.';
const pause=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
export const listMatches=()=>api<{items:OpenMatch[];relay?:string}>('/matches');
function servers(relay?:string):RTCIceServer[] {
    // The first only tells each browser its public address. A relay is used when no direct route works.
    return [{urls:'stun:stun.cloudflare.com:3478'},...(relay?[{urls:relay,username:'polysim',credential:'polysim'}]:[])];
}
/** Wraps one browser-to-browser connection as an ordered channel and a fast, droppable one. */
export class PeerLink implements Link {
    onMessage?:(message:any)=>void;
    onState?:(data:ArrayBuffer|string)=>void;
    onClose?:()=>void;
    readonly pc:RTCPeerConnection;
    readonly open:Promise<void>;
    private messages:RTCDataChannel;
    private state:RTCDataChannel;
    private partial='';
    private queued:unknown[]=[];
    private closed=false;
    private lost?:ReturnType<typeof setTimeout>;
    private refuse:(error:Error)=>void=()=>{};
    constructor(relay?:string) {
        this.pc=new RTCPeerConnection({iceServers:servers(relay)});
        this.messages=this.pc.createDataChannel('messages',{negotiated:true,id:0});
        this.state=this.pc.createDataChannel('state',{negotiated:true,id:1,ordered:false,maxRetransmits:0});
        this.state.binaryType='arraybuffer';
        this.messages.onmessage=({data})=>{
            this.partial+=data.slice(1);
            if(data[0]==='+')return;
            const message=JSON.parse(this.partial);this.partial='';
            // Hold anything that arrives before the session is listening.
            if(this.onMessage)this.onMessage(message);else this.queued.push(message);
        };
        this.state.onmessage=({data})=>this.onState?.(data);
        this.open=new Promise((resolve,reject)=>{
            const timer=setTimeout(()=>reject(Error(BLOCKED)),CONNECT_MS);
            this.refuse=error=>{clearTimeout(timer);reject(error);};
            this.messages.onopen=this.state.onopen=()=>{if(this.messages.readyState==='open'&&this.state.readyState==='open'){clearTimeout(timer);resolve();}};
        });
        this.open.catch(()=>{});
        this.pc.onconnectionstatechange=()=>{
            clearTimeout(this.lost);
            if(this.pc.connectionState==='failed')this.close();
            // Brief Wi-Fi drops usually recover by themselves.
            if(this.pc.connectionState==='disconnected')this.lost=setTimeout(()=>this.close(),LOST_MS);
        };
        this.messages.onclose=()=>this.close();
    }
    /** Delivers whatever arrived before the session took over. */
    listen(){for(const message of this.queued.splice(0))this.onMessage?.(message);}
    send(message:unknown) {
        if(this.messages.readyState!=='open')return;
        const text=JSON.stringify(message);
        for(let i=0;i<text.length;i+=CHUNK)this.messages.send((i+CHUNK<text.length?'+':'.')+text.slice(i,i+CHUNK));
    }
    sendState(data:ArrayBuffer|string) {
        // On a slow connection, skip an update rather than queue it behind older ones.
        if(this.state.readyState==='open'&&this.state.bufferedAmount<STATE_BACKLOG)this.state.send(data as ArrayBuffer);
    }
    close() {
        if(this.closed)return;
        this.closed=true;clearTimeout(this.lost);this.refuse(Error(BLOCKED));this.pc.close();this.onClose?.();
    }
    /** Collects every address first, so connecting takes one offer and one answer. */
    async describe(description:RTCSessionDescriptionInit) {
        await this.pc.setLocalDescription(description);
        if(this.pc.iceGatheringState!=='complete')await Promise.race([pause(GATHER_MS),new Promise<void>(resolve=>this.pc.addEventListener('icegatheringstatechange',()=>{if(this.pc.iceGatheringState==='complete')resolve();}))]);
        return this.pc.localDescription!.sdp;
    }
}
const post=<T>(path:string,body:unknown,options:RequestInit={})=>api<T>(path,{method:'POST',body:JSON.stringify(body),...options});
export async function joinMatch(id:string,relay?:string):Promise<PeerLink> {
    const link=new PeerLink(relay),peer=crypto.randomUUID();
    try {
        const offer=await link.describe(await link.pc.createOffer());
        await post(`/matches/${id}/join`,{peer,offer});
        for(let tries=0;;tries++) {
            await pause(tries?1000:1500);
            const {answer}=await api<{answer?:string}>(`/matches/${id}/join/${peer}`);
            if(answer){await link.pc.setRemoteDescription({type:'answer',sdp:answer});break;}
            if(tries>=15)throw Error('The host did not respond. They may have closed the match.');
        }
        await link.open;
        return link;
    } catch(e){link.close();throw e;}
}
/** Keeps a match on the team's list and brings new players in. */
export class HostListing {
    private id?:string;
    private relay?:string;
    private answers:{peer:string;answer:string}[]=[];
    private seen=new Set<string>();
    private closed=false;
    private timer?:ReturnType<typeof setTimeout>;
    private wake?:()=>void;
    constructor(private status:()=>{players:number;phase:'lobby'|'playing'},private accept:(link:Link,peer:string,name:string)=>void,private failed:(message:string)=>void) {}
    async open() {
        const row=await post<{id:string;relay?:string}>('/matches',{});
        this.id=row.id;this.relay=row.relay;
        if(this.closed){this.close();return;}
        void this.run();
    }
    private async run() {
        let errors=0;
        while(!this.closed) {
            const answers=this.answers.splice(0);
            try {
                const {joins}=await post<{joins:{peer:string;name:string;offer:string}[]}>(`/matches/${this.id}`,{...this.status(),answers});
                errors=0;
                for(const join of joins)if(!this.seen.has(join.peer)){this.seen.add(join.peer);void this.answer(join);}
            } catch(e) {
                if(this.closed)return;
                this.answers.unshift(...answers);errors++;
                // The computer slept or was offline long enough to be delisted.
                if(e instanceof ApiError&&e.status===404)try{this.id=(await post<{id:string}>('/matches',{})).id;this.answers=[];}catch{/* Retried below. */}
                if(errors===5)this.failed('New players cannot join right now. Anyone already connected can keep playing.');
            }
            if(this.closed)return;
            if(!this.answers.length||errors)await new Promise<void>(resolve=>{this.wake=resolve;this.timer=setTimeout(resolve,this.status().phase==='lobby'?2000:5000);});
        }
    }
    private async answer(join:{peer:string;name:string;offer:string}) {
        const link=new PeerLink(this.relay);
        link.open.then(()=>{if(this.closed){link.close();return;}this.accept(link,join.peer,join.name);link.listen();},()=>link.close());
        try {
            await link.pc.setRemoteDescription({type:'offer',sdp:join.offer});
            this.answers.push({peer:join.peer,answer:await link.describe(await link.pc.createAnswer())});
            this.refresh();
        } catch {link.close();}
    }
    /** Checks in now instead of waiting for the next turn. */
    refresh(){clearTimeout(this.timer);this.wake?.();}
    close() {
        this.closed=true;this.refresh();
        // keepalive lets this finish even when the tab is closing.
        if(this.id)void post(`/matches/${this.id}`,{...this.status(),closed:true},{keepalive:true}).catch(()=>{});
    }
}
