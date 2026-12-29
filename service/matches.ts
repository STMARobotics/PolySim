import {randomUUID} from 'node:crypto';
import type {Auth} from './auth';
import type {Config} from './config';
import {object,uuid} from './documents';
import {HttpError,json,response,type Request} from './http';
import type {Item,Store} from './store';
// A host checks in every few seconds; without that its match drops off the list by itself.
const ALIVE_MS=25_000,REFRESH_MS=8_000,HOST_TTL=3600,JOIN_TTL=120,MAX_DESCRIPTION=32*1024;
const phases=['lobby','playing'];
function text(value:unknown,name:string,max:number) {
    if(typeof value!=='string'||!value||value.length>max)throw new HttpError(400,'MATCH_INPUT',`Invalid ${name}.`);
    return value;
}
/**
 * Lists open matches and passes one connection offer and answer between a joining player and the host.
 * The match itself runs directly between their browsers and never touches the server.
 */
export class Matches {
    constructor(private config:Config,private store:Store,private auth:Auth,private now=()=>Date.now()) {}
    private get listPK(){return `TEAM#${this.config.allowedDomain}#MATCHES`;}
    private pk(id:string){return `TEAM#${this.config.allowedDomain}#MATCH#${uuid(id)}`;}
    private ttl(seconds:number){return Math.floor(this.now()/1000)+seconds;}
    private put(item:Item){return this.store.put(this.config.dataTable,item);}
    private alive(row:Item){return !row.closed&&row.updated>this.now()-ALIVE_MS;}
    async handle(req:Request) {
        const method=req.requestContext.http.method,[id,action,peer,...rest]=req.rawPath.split('/').filter(Boolean).slice(2);
        if(rest.length)throw new HttpError(404,'NOT_FOUND','Route not found.');
        const {user}=method==='GET'?await this.auth.session(req):await this.auth.mutation(req);
        if(method==='GET'&&!id) {
            const page=await this.store.list(this.config.dataTable,this.listPK,50);
            return response(200,{relay:this.config.relayUrl,items:page.items.filter(row=>this.alive(row)).map(({id,name,players,phase})=>({id,name,players,phase}))});
        }
        if(method==='POST'&&!id) {
            const match=randomUUID(),now=this.now();
            await this.put({pk:this.pk(match),sk:'META',id:match,name:user.name,host:user.sub,players:1,phase:'lobby',updated:now,ttl:this.ttl(HOST_TTL),gsi1pk:this.listPK,gsi1sk:new Date(now).toISOString()+'#'+match});
            return response(201,{id:match,relay:this.config.relayUrl});
        }
        if(method==='POST'&&id&&!action)return this.checkIn(req,id,user.sub);
        if(method==='POST'&&id&&action==='join'&&!peer) {
            const body=object(json(req,MAX_DESCRIPTION+1024)),offer=text(body.offer,'offer',MAX_DESCRIPTION),join=uuid(String(body.peer));
            const meta=await this.store.get(this.config.dataTable,this.pk(id),'META');
            if(!meta||!this.alive(meta))throw new HttpError(404,'MATCH_CLOSED','That match is no longer open.');
            await this.put({pk:this.pk(id),sk:'JOIN#'+join,name:user.name,offer,ttl:this.ttl(JOIN_TTL)});
            return response(202,{});
        }
        if(method==='GET'&&id&&action==='join'&&peer) {
            const row=await this.store.get(this.config.dataTable,this.pk(id),'JOIN#'+uuid(peer));
            return response(200,row?.answer?{answer:row.answer}:{});
        }
        throw new HttpError(404,'NOT_FOUND','Route not found.');
    }
    /** One request keeps the match listed, delivers answers and collects new players. */
    private async checkIn(req:Request,id:string,sub:string) {
        const body=object(json(req,MAX_DESCRIPTION*6+4096)),pk=this.pk(id);
        const {items}=await this.store.list(this.config.dataTable,pk,50,undefined,false),meta=items.find(row=>row.sk==='META');
        if(!meta||meta.closed)throw new HttpError(404,'MATCH_CLOSED','That match is no longer open.');
        if(meta.host!==sub)throw new HttpError(403,'HOST_REQUIRED','Only the host can manage this match.');
        const players=Number(body.players),phase=String(body.phase),answers=body.answers ?? [],closed=body.closed===true;
        if(!Number.isInteger(players)||players<1||players>6||!phases.includes(phase)||!Array.isArray(answers)||answers.length>6)throw new HttpError(400,'MATCH_INPUT','Invalid match status.');
        const answered=new Set<string>();
        for(const entry of answers) {
            const {peer,answer}=object(entry),sk='JOIN#'+uuid(String(peer));
            answered.add(sk);
            await this.put({pk,sk,answer:text(answer,'answer',MAX_DESCRIPTION),ttl:this.ttl(JOIN_TTL)});
        }
        // Writing only on a change or every few seconds keeps a waiting host nearly free.
        if(closed||meta.players!==players||meta.phase!==phase||this.now()-meta.updated>REFRESH_MS) {
            const {gsi1pk,gsi1sk,...rest}=meta;
            await this.put({...rest,players,phase,updated:this.now(),...(closed?{pk,sk:'META',closed:true,ttl:this.ttl(60)}:{pk,sk:'META',ttl:this.ttl(HOST_TTL),gsi1pk,gsi1sk})});
        }
        const joins=items.filter(row=>row.sk.startsWith('JOIN#')&&row.offer&&!answered.has(row.sk)&&row.ttl>this.ttl(0));
        return response(200,{joins:joins.map(row=>({peer:row.sk.slice(5),name:row.name,offer:row.offer}))});
    }
}
