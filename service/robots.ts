import {gears,type Gear} from '../contracts/drivetrain';
import {seasons} from '../seasons/registry';
import type { Auth, User } from './auth';
import { canonical, hash, headers, HttpError, json, response, type Request } from './http';
import { documentInput, object, uuid } from './documents';
import { Conflict, type Store, type Item, type Write } from './store';
import type { Config } from './config';
const MAX_SCORE=100_000;
const revKey=(n: number)=>'REV#'+String(n).padStart(10,'0');
export class Robots {
    constructor(private config: Config, private store: Store, private auth: Auth) {}
    private pk(id: string) {return `TEAM#${this.config.allowedDomain}#ROBOT#${uuid(id)}`;}
    private listPK(season='practice-balls',archived=false) {return `TEAM#${this.config.allowedDomain}#ROBOTS#${season}#${archived?'ARCHIVED':'ACTIVE'}`;}
    private async metadata(id: string) {const row=await this.store.get(this.config.dataTable,this.pk(id),'METADATA');if(!row)throw new HttpError(404,'NOT_FOUND','Robot not found.');return row;}
    private publicMeta(row: Item) {const {pk,sk,gsi1pk,gsi1sk,...meta}=row;return meta;}
    private async version(id: string, revision: number) {const row=await this.store.get(this.config.dataTable,this.pk(id),revKey(revision));if(!row)throw new HttpError(404,'NOT_FOUND','Revision not found.');const {pk,sk,...result}=row;return result;}
    private page(req: Request, partition: string, index=true) {
        const limit=Number(req.queryStringParameters?.limit ?? 20), raw=req.queryStringParameters?.cursor;
        if(!Number.isInteger(limit)||limit<1||limit>50)throw new HttpError(400,'PAGINATION','Limit must be 1–50.');
        let after: Record<string,unknown>|undefined;
        if(raw) {
            try {
                if(raw.length>2048)throw Error();
                after=JSON.parse(Buffer.from(raw,'base64url').toString());
                const a=after as Record<string,unknown>, keys=Object.keys(a);
                if(!a || typeof a!=='object' || keys.length!==(index?4:2) || keys.some(k=>!['pk','sk',...(index?['gsi1pk','gsi1sk']:[])].includes(k)) || keys.some(k=>typeof a[k]!=='string') || (index ? a.gsi1pk!==partition || !String(a.pk).startsWith(`TEAM#${this.config.allowedDomain}#ROBOT#`) || a.sk!=='METADATA' : a.pk!==partition))throw Error();
            } catch {throw new HttpError(400,'PAGINATION','Invalid cursor.');}
        }
        return {limit,after};
    }
    async handle(req: Request) {
        const method=req.requestContext.http.method, parts=req.rawPath.split('/').filter(Boolean).slice(2), id=parts[0];
        const session=['GET','HEAD'].includes(method)?await this.auth.session(req):await this.auth.mutation(req);
        if(method==='GET' && !id) {
            const season=req.queryStringParameters?.seasonId ?? 'practice-balls';
            if(!seasons.some(s=>s.id===season))throw new HttpError(400,'SEASON','Unknown season.');
            const archived=req.queryStringParameters?.archived==='true';
            if(archived && session.user.role!=='admin')throw new HttpError(403,'ADMIN_REQUIRED','Administrator access required.');
            const partition=this.listPK(season,archived), {limit,after}=this.page(req,partition);
            const page=await this.store.list(this.config.dataTable,partition,limit,after);
            return response(200,{items:page.items.map(r=>this.publicMeta(r)),...(page.cursor?{cursor:Buffer.from(JSON.stringify(page.cursor)).toString('base64url')}:{})});
        }
        if(method==='GET' && id && parts.length===1) {const meta=await this.metadata(id);return response(200,{metadata:this.publicMeta(meta),...await this.version(id,meta.revision)});}
        if(method==='GET' && id && parts[1]==='revisions') {
            await this.metadata(id);
            if(parts.length===3) {const revision=Number(parts[2]);if(!Number.isSafeInteger(revision)||revision<1)throw new HttpError(400,'REVISION','Invalid revision.');return response(200,await this.version(id,revision));}
            if(parts.length===2) {
                const partition=this.pk(id),{limit,after}=this.page(req,partition,false), page=await this.store.list(this.config.dataTable,partition,limit,after,false);
                return response(200,{items:page.items.filter(r=>r.sk.startsWith('REV#')).map(({pk,sk,document,...r})=>r),...(page.cursor?{cursor:Buffer.from(JSON.stringify(page.cursor)).toString('base64url')}:{})});
            }
        }
        if(method==='PATCH' && id && parts[1]==='archive' && parts.length===2) {
            if(session.user.role!=='admin')throw new HttpError(403,'ADMIN_REQUIRED','Administrator access required.');
            const body=object(json(req,1024)), meta=await this.metadata(id);
            if(typeof body.archived!=='boolean' || body.expectedRevision!==meta.revision)throw new HttpError(409,'REVISION_CONFLICT','Reload the current robot before archiving.');
            if(body.archived===meta.archived)return response(200,this.publicMeta(meta));
            const set={archived:body.archived,updated:new Date().toISOString(),updatedBy:session.user.sub,gsi1pk:this.listPK(meta.seasonId,body.archived)};
            try {await this.store.transaction([{table:this.config.dataTable,key:{pk:meta.pk,sk:meta.sk},set,condition:{equals:{revision:meta.revision,archived:meta.archived}}}]);}
            catch(e) {if(e instanceof Conflict)throw new HttpError(409,'REVISION_CONFLICT','Robot changed. Reload before archiving.');throw e;}
            return response(200,this.publicMeta({...meta,...set}));
        }
        if(method==='DELETE' && id && parts.length===1)return this.remove(session.user,id);
        if(method==='POST' && id && parts[1]==='score' && parts.length===2)return this.score(req,session.user,id);
        if(method==='POST' && (!id || (parts.length===2 && parts[1]==='revisions')))return this.save(req,session.user,id);
        throw new HttpError(404,'NOT_FOUND','Route not found.');
    }
    /** Removes a robot and its history. Older revisions go first, so a request cut short leaves a robot that still opens and can be deleted again. */
    private async remove(user: User, id: string) {
        const table=this.config.dataTable, meta=await this.metadata(id), pk=this.pk(id);
        if(meta.createdBy!==user.sub)throw new HttpError(403,'OWNER_REQUIRED','Only the creator can delete this robot.');
        const changed=()=>new HttpError(409,'REVISION_CONFLICT','Robot changed or was archived. Reopen Robots and try again.');
        if(meta.archived)throw changed();
        const older=Array.from({length:meta.revision-1},(_,i)=>revKey(i+1));
        for(let i=0;i<older.length;i+=25)await Promise.all(older.slice(i,i+25).map(sk=>this.store.remove(table,pk,sk)));
        try {await this.store.transaction([
            {table,key:{pk,sk:'METADATA'},condition:{equals:{revision:meta.revision,archived:false}},delete:true},
            {table,key:{pk,sk:revKey(meta.revision)},delete:true},
        ]);} catch(e) {if(e instanceof Conflict)throw changed();throw e;}
        return response(204);
    }
    /** Keeps a finished match only if it beats the robot's high score. Anyone on the team can set one with any robot. */
    private async score(req: Request, user: User, id: string) {
        const {score,gear}=object(json(req,1024));
        if(!Number.isInteger(score) || Number(score)<0 || Number(score)>MAX_SCORE)throw new HttpError(400,'SCORE','Invalid score.');
        if(!gears.includes(gear as Gear))throw new HttpError(400,'GEAR','Invalid gear ratio.');
        const best=(row: Item)=>({highScore:row.highScore,highScoreBy:row.highScoreBy,highScoreGear:row.highScoreGear});
        const meta=await this.metadata(id);
        if(meta.archived || Number(score)<=(meta.highScore ?? 0))return response(200,{record:false,...best(meta)});
        const set={highScore:Number(score),highScoreBy:user.name,highScoreGear:gear};
        try {await this.store.transaction([{table:this.config.dataTable,key:{pk:meta.pk,sk:meta.sk},set,condition:{equals:{archived:false},below:{highScore:Number(score)}}}]);}
        // Someone else's better score, or a delete, got there first.
        catch(e) {if(e instanceof Conflict)return response(200,{record:false,...best(await this.metadata(id))});throw e;}
        return response(200,{record:true,...set});
    }
    private async save(req: Request, user: User, existingId?: string) {
        const body=object(json(req)), input=documentInput(body.document), id=existingId ?? input.document.id, pk=this.pk(id);
        if(id!==input.document.id)throw new HttpError(422,'ID_MISMATCH','Document ID must match the robot.');
        const expected=existingId?body.expectedRevision:0;
        if(!Number.isSafeInteger(expected) || Number(expected)<0 || (existingId && Number(expected)<1))throw new HttpError(400,'EXPECTED_REVISION','Supply expectedRevision.');
        const key=headers(req)['idempotency-key'];
        if(!key || !/^[A-Za-z0-9_-]{16,128}$/.test(key))throw new HttpError(400,'IDEMPOTENCY_KEY','Supply an Idempotency-Key of 16–128 letters, digits, underscores or dashes.');
        const requestHash=hash(canonical({document:input.document,expected})), idemPK='IDEMP#'+hash(user.sub+'|'+req.rawPath+'|'+key);
        const previous=async()=>{
            const row=await this.store.get(this.config.dataTable,idemPK,'REQUEST');
            if(!row)return undefined;
            if(row.requestHash!==requestHash)throw new HttpError(409,'IDEMPOTENCY_REUSE','Request key was already used for different content.');
            // The robot was deleted after that request, so this one saves it again.
            const saved=await this.store.get(this.config.dataTable,this.pk(row.robotId),revKey(row.revision));
            if(!saved) {await this.store.remove(this.config.dataTable,idemPK,'REQUEST');return undefined;}
            const {pk:_,sk:__,...result}=saved;
            return response(row.status,result);
        };
        const prior=await previous();if(prior)return prior;
        const meta=existingId?await this.metadata(id):undefined;
        if(meta && meta.createdBy!==user.sub)throw new HttpError(403,'OWNER_REQUIRED','Only the creator can edit this robot. Duplicate it to make your own copy.');
        if(meta && (meta.revision!==expected || meta.archived))throw new HttpError(409,'REVISION_CONFLICT','Robot changed or was archived. Your local draft is preserved.',{currentRevision:meta.revision,archived:meta.archived});
        const revision=Number(expected)+1, now=new Date().toISOString(), document={...input.document,revision};
        if(meta && meta.seasonId!==document.seasonId)throw new HttpError(422,'SEASON_IMMUTABLE','Duplicate a robot to change its season.');
        const record: Item={pk,sk:revKey(revision),document,revision,author:user.sub,created:now,issues:input.issues,runnable:input.runnable};
        const changes={name:document.name,revision,creatorName:meta?.creatorName ?? user.name,updated:now,updatedBy:user.sub,subsystems:document.subsystems.length,connections:document.edges.length,runnable:input.runnable,gsi1sk:now+'#'+id};
        const writes: Write[]=[
            {table:this.config.dataTable,item:record,condition:{absent:true}},
            // A revision leaves the high score alone, even one set while it is being saved.
            meta?{table:this.config.dataTable,key:{pk,sk:'METADATA'},set:changes,condition:{equals:{revision:expected,archived:false}}}
                :{table:this.config.dataTable,item:{pk,sk:'METADATA',id,seasonId:document.seasonId,archived:false,created:now,createdBy:user.sub,gsi1pk:this.listPK(document.seasonId),...changes},condition:{absent:true}},
            {table:this.config.dataTable,item:{pk:idemPK,sk:'REQUEST',requestHash,robotId:id,revision,status:meta?200:201,ttl:Math.floor(Date.now()/1000)+86400},condition:{absent:true}},
        ];
        // Document is capped separately; account for attribute names, validation and metadata overhead too.
        if(Buffer.byteLength(JSON.stringify(record))>300*1024)throw new HttpError(413,'DOCUMENT_TOO_LARGE','Revision exceeds storage budget.');
        try {await this.store.transaction(writes);} catch(e) {
            if(!(e instanceof Conflict))throw e;
            const retry=await previous();if(retry)return retry;
            throw new HttpError(409,'REVISION_CONFLICT','Robot changed. Your local draft is preserved. Reload or save a copy.');
        }
        const {pk:_,sk:__,...result}=record;
        return response(meta?200:201,result);
    }
}
