import type {RobotDocument} from '../contracts/model';
import {SEATS,sameSeat,type Entrant,type Station} from '../contracts/match';
import type {Controls,FromWorker,Snapshot,ToWorker} from '../simulation/protocol';
import {cloudEnabled,cloudLibrary,cloudRobot,signedInUser,type RobotSummary} from './cloud';
import {ClientSession,HostSession,MATCH_SEASON,MAX_PLAYERS,matchRobot,type MatchSession,type SessionHooks} from './match-session';
import {HostListing,joinMatch,listMatches,type OpenMatch} from './peer';
import {esc} from './graph-view';
export interface MultiplayerHooks {
    document():RobotDocument;
    /** The robot as it will drive, with the gear picked in Drive. */
    drive(robot:RobotDocument):RobotDocument;
    send(message:ToWorker):void;
    toast(message:string):void;
    begin(entrants:Entrant[],me:number):void;
    view(snapshot:Snapshot):void;
    count(remaining:number):void;
    ended():void;
    changed():void;
}
const STILL:Controls={x:0,y:0,turn:0,held:[]};
const CURRENT='current',LIST_MS=3000;
const button=(action:string,text:string,cls:string,disabled=false)=>`<button data-action="mp:${action}" class="${cls}" ${disabled?'disabled':''}>${text}</button>`;
/** The Multiplayer side of Drive: the list of hosts, the lobby, and the running match. */
export class Multiplayer {
    session?:MatchSession;
    private listing?:HostListing;
    private matches?:OpenMatch[];
    private relay?:string;
    private robots:RobotSummary[]=[];
    private choice=CURRENT;
    private chosen?:RobotDocument;
    private busy='';
    private error='';
    private active=false;
    private visible=false;
    private timer?:ReturnType<typeof setTimeout>;
    private controls=STILL;
    private attempt=0;
    private robotSelect:HTMLElement;
    private body:HTMLElement;
    private drawn='';
    constructor(private panel:HTMLElement,private hooks:MultiplayerHooks) {
        panel.innerHTML='<label class="field mp-robot"><span>Your robot</span><select id="mp-robot" aria-label="Your robot"></select></label><div class="mp-body"></div>';
        this.robotSelect=panel.querySelector('.mp-robot')!;this.body=panel.querySelector('.mp-body')!;
        this.robotSelect.querySelector('select')!.addEventListener('change',e=>void this.choose((e.target as HTMLSelectElement).value));
        window.addEventListener('pagehide',()=>this.leave());
    }
    /** Driving, or waiting on the start or final score of a match this player is in. */
    get inMatch(){return this.active&&!!this.session?.inMatch;}
    get playing(){return this.inMatch&&this.session!.phase!=='final';}
    get me(){return this.inMatch?this.session!.entrants[this.session!.me]:undefined;}
    open() {
        this.active=true;this.error='';
        if(cloudEnabled())void this.loadRobots();
        this.setVisible(true);
    }
    close(){this.leave();this.active=false;this.setVisible(false);}
    setVisible(on:boolean) {
        this.visible=on&&this.active;clearTimeout(this.timer);
        // The robot may have been edited since it was picked.
        if(this.visible&&this.choice===CURRENT)this.useRobot();
        if(this.visible)void this.poll();
        this.render();
    }
    private async poll() {
        clearTimeout(this.timer);
        if(!this.visible||!cloudEnabled())return;
        if(!this.session&&!document.hidden)try {
            const {items,relay}=await listMatches();this.matches=items;this.relay=relay;
            if(this.error.startsWith('Unable to load'))this.error='';
        } catch {this.error='Unable to load open matches. Retrying…';}
        this.render();
        clearTimeout(this.timer);if(this.visible)this.timer=setTimeout(()=>void this.poll(),LIST_MS);
    }
    private async loadRobots() {
        try {
            const rows:RobotSummary[]=[];
            for(const own of [true,false]) {
                let cursor:string|undefined;
                for(let page=0;page<5;page++){const next=await cloudLibrary(cursor,MATCH_SEASON,own);rows.push(...next.items);cursor=next.cursor;if(!cursor)break;}
            }
            this.robots=rows.filter(r=>r.runnable);
        } catch {/* The current robot still works. */}
        if(this.choice===CURRENT&&!this.currentWorks()&&this.robots[0]&&!this.session)await this.choose(this.robots[0].id);
        this.renderRobots();
    }
    private currentWorks(){try{matchRobot(this.hooks.document());return true;}catch{return false;}}
    /** The picked robot as it is saved. */
    get picked(){return this.choice===CURRENT?this.hooks.document():this.chosen!;}
    /** Whether the player can still change robot or gear. */
    get choosing(){return cloudEnabled()&&!this.busy&&(!this.session||this.session.phase==='lobby');}
    private robot(){return this.hooks.drive(this.picked);}
    useRobot(){try{this.session?.setRobot(this.robot());return true;}catch(e){this.hooks.toast(e instanceof Error?e.message:'That robot cannot be used.');return false;}}
    private async choose(id:string) {
        const before=[this.choice,this.chosen] as const;
        try {
            if(id!==CURRENT)this.chosen=await cloudRobot(id);
            this.choice=id;matchRobot(this.robot());this.useRobot();
        } catch(e){[this.choice,this.chosen]=before;this.hooks.toast(e instanceof Error?e.message:'That robot could not be loaded.');}
        this.renderRobots();this.hooks.changed();
    }
    private sessionHooks(own:()=>boolean):SessionHooks {
        return {
            changed:()=>{if(!own())return;this.listing?.refresh();this.render();this.hooks.changed();},
            begin:(entrants,me)=>{this.controls=STILL;this.hooks.begin(entrants,me);this.render();},
            view:s=>this.hooks.view(s),count:n=>this.hooks.count(n),
            ended:reason=>{
                if(!own())return;
                if(reason){this.hooks.toast(reason);if(!this.session?.hosting)this.session=undefined;}
                this.hooks.ended();this.render();if(!this.session)void this.poll();
            },
        };
    }
    async handle(action:string) {
        const session=this.session;
        if(action==='host')await this.host();
        else if(action.startsWith('join:'))await this.join(action.slice(5));
        else if(action==='cancel'){this.attempt++;this.busy='';}
        else if(action==='leave'){const wasIn=this.inMatch;this.leave();if(wasIn)this.hooks.ended();void this.poll();}
        else if(action.startsWith('seat:'))session?.takeSeat(SEATS[Number(action.slice(5))]);
        else if(session instanceof HostSession) {
            if(action==='start')session.start();
            if(action==='end')session.endEarly();
            if(action==='lobby')session.stop();
        }
        this.render();this.hooks.changed();
    }
    private async host() {
        if(this.session||this.busy)return;
        try {
            let mine:MatchSession|undefined;
            const session=new HostSession(signedInUser()!.name,this.robot(),this.sessionHooks(()=>this.session===mine),m=>this.hooks.send(m));
            const listing=new HostListing(()=>({players:Math.max(1,Math.min(MAX_PLAYERS,session.players.length)),phase:session.phase==='lobby'?'lobby':'playing'}),(link,id,name)=>session.add(link,id,name),message=>this.hooks.toast(message));
            const attempt=++this.attempt;this.busy='Opening your match…';this.error='';this.render();
            await listing.open();
            if(attempt!==this.attempt||!this.active){listing.close();return;}
            this.session=mine=session;this.listing=listing;
        } catch(e){this.error=e instanceof Error?e.message:'Unable to host a match.';}
        this.busy='';
    }
    private async join(id:string) {
        if(this.session||this.busy)return;
        const attempt=++this.attempt;
        try {matchRobot(this.robot());this.busy='Connecting…';this.error='';this.render();
            const link=await joinMatch(id,this.relay);
            if(attempt!==this.attempt||!this.active){link.close();return;}
            let mine:MatchSession|undefined;
            const session=new ClientSession(link,this.robot(),this.sessionHooks(()=>this.session===mine));
            session.notice=message=>this.hooks.toast(message);
            this.session=mine=session;link.listen();
        } catch(e){if(attempt!==this.attempt)return;this.error=e instanceof Error?e.message:'Unable to join that match.';}
        this.busy='';
    }
    leave() {
        this.attempt++;this.busy='';
        const session=this.session,listing=this.listing;this.session=undefined;this.listing=undefined;
        listing?.close();session?.leave();
    }
    fromWorker(data:FromWorker){if(this.session instanceof HostSession)this.session.fromWorker(data);}
    /** Takes the driver's input, already turned to face the field from this player's side. */
    setControls(controls:Controls) {
        this.controls=controls;
        if(this.session?.hosting&&this.playing)this.session.drive(0,controls);
    }
    /** Runs every display frame. Returns where to draw this player's robot when it is predicted here. */
    frame(now:number){return this.playing&&!this.session!.hosting?this.session!.drive(now,this.controls):undefined;}
    status() {
        const phase=this.session?.phase;
        return !this.inMatch?'':phase==='loading'?'Loading robots…':phase==='final'?'Match over':phase==='countdown'?'Get ready':'Live';
    }
    private renderRobots() {
        const select=this.robotSelect.querySelector('select')!,current=this.hooks.document();
        select.innerHTML=`${current.seasonId===MATCH_SEASON?`<option value="${CURRENT}">${esc(current.name)} (open now)</option>`:this.choice===CURRENT?`<option value="${CURRENT}">Choose a robot</option>`:''}${this.robots.filter(r=>r.id!==current.id).map(r=>`<option value="${esc(r.id)}">${esc(r.name)}${r.creatorName?' · '+esc(r.creatorName):''}</option>`).join('')}`;
        select.value=this.choice;
    }
    render() {
        const session=this.session,phase=session?.phase;
        this.panel.classList.toggle('hidden',!this.visible||this.playing);
        this.robotSelect.classList.toggle('hidden',!this.choosing);
        if(!this.visible)return;
        if(!this.robotSelect.querySelector('option'))this.renderRobots();
        const html=!cloudEnabled()?'<h2>Multiplayer</h2><p>Multiplayer runs on the PolySim site, where your team signs in. This local copy works on its own.</p>'
            :this.busy?`<h2>${esc(this.busy)}</h2>${button('cancel','Cancel','secondary')}`
            :!session?this.browse():phase==='final'&&session.result?this.final(session):this.lobby(session);
        // Leaving unchanged content alone keeps focus and hover steady while the list refreshes.
        if(html!==this.drawn){this.drawn=html;this.body.innerHTML=html;}
    }
    private browse() {
        const rows=this.matches?.map(m=>`<li><div><strong>${esc(m.name)}</strong><small>${m.players} of ${MAX_PLAYERS} players${m.phase==='playing'?' · Match in progress':''}</small></div>${button('join:'+esc(m.id),m.players>=MAX_PLAYERS?'Full':'Join','primary',m.players>=MAX_PLAYERS)}</li>`).join('');
        return `<div class="mp-head"><h2>Open matches</h2>${button('host','Host a match','primary')}</div>${this.error?`<p class="mp-error" role="alert">${esc(this.error)}</p>`:''}${rows?`<ul class="mp-list">${rows}</ul>`:`<p>${this.matches?'No one is hosting right now. Host a match and your team will see it here.':'Looking for matches…'}</p>`}`;
    }
    private lobby(session:MatchSession) {
        const seat=(alliance:'blue'|'red',station:Station)=>{
            const index=SEATS.findIndex(s=>sameSeat(s,{alliance,station})),player=session.players.find(p=>sameSeat(p.seat,SEATS[index]));
            const content=player?`<strong>${esc(player.name)}${player.id===session.you?' (you)':''}</strong><small>${player.robot?esc(player.robot):'Choosing a robot…'}</small>`:`<strong>Open</strong><small>Station ${station}</small>`;
            return `<button class="mp-seat${player?.id===session.you?' mine':''}" data-action="mp:seat:${index}" ${player||session.phase!=='lobby'?'disabled':''}>${content}</button>`;
        };
        const waiting=session.phase!=='lobby',host=session instanceof HostSession?session:undefined;
        return `<div class="mp-head"><h2>${esc(session.hostName||'Match')}’s match</h2>${button('leave',host?'Close match':'Leave','secondary')}</div>
            <div class="mp-alliances">${(['blue','red'] as const).map(a=>`<section class="mp-${a}"><h3>${a==='blue'?'Blue':'Red'} alliance</h3>${([1,2,3] as const).map(s=>seat(a,s)).join('')}</section>`).join('')}</div>
            ${host?`${button('start','Start match','primary mp-start',!host.canStart)}<p>Empty stations are fine. Your computer runs the match, so keep this tab open.</p>`:`<p>${waiting?'A match is in progress. You will play in the next one.':'Pick a station. The host starts the match.'}</p>`}`;
    }
    private final(session:MatchSession) {
        const {scores,robots,early}=session.result!,verdict=scores.blue===scores.red?'Tie':scores.blue>scores.red?'Blue wins':'Red wins';
        return `<div class="mp-head"><h2>${early?'Match ended early':verdict}</h2>${session.hosting?button('lobby','Back to lobby','primary'):button('leave','Leave','secondary')}</div>
            <div class="mp-score"><div class="mp-blue"><small>Blue</small><strong>${scores.blue}</strong></div><div class="mp-red"><small>Red</small><strong>${scores.red}</strong></div></div>
            <table><thead><tr><th>Driver</th><th>Robot</th><th>Pickups</th><th>Scored</th></tr></thead><tbody>${robots.map(r=>`<tr class="mp-${r.alliance}"><td>${esc(r.name)}</td><td>${esc(r.robot)}</td><td>${r.pickups}</td><td>${r.scored}</td></tr>`).join('')}</tbody></table>${session.hosting?'':'<p>Waiting for the host to return to the lobby.</p>'}`;
    }
}
