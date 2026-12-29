// Tries multiplayer on this computer: the real app and API with an in-memory store and a stand-in player.
// Open the address in several windows. It listens on this computer only and never reaches AWS or Google.
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {createApplication} from '../service/app';
import {hash,random} from '../service/http';
import {MemoryStore} from '../service/memory-store';
import {production} from '../cdk/lib/config';
const port=Number(process.env.PORT ?? 4174),origin=`http://localhost:${port}`,store=new MemoryStore(),root=resolve('dist');
const app=createApplication({origin,allowedDomain:production.allowedDomain,googleClientId:'local',secretParameter:'',dataTable:'data',sessionsTable:'sessions',secureCookies:false,adminEmails:[],sessionSeconds:86400},store,{exchange:async()=>{throw Error('No Google sign-in here');}});
const token=random();
await store.put('sessions',{pk:'SESSION#'+hash(token),sk:'SESSION',ttl:Math.floor(Date.now()/1000)+86400,user:{sub:'local',email:'player@'+production.allowedDomain,name:'Local player',role:'member'}});
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css','.woff2':'font/woff2','.ttf':'font/ttf','.svg':'image/svg+xml'};
createServer(async(req,res)=>{
    try {
        const url=new URL(req.url ?? '/',origin);
        if(url.pathname.startsWith('/api/')) {
            const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));
            const result=await app.handle({rawPath:url.pathname,queryStringParameters:Object.fromEntries(url.searchParams),headers:Object.fromEntries(Object.entries(req.headers).map(([k,v])=>[k,String(v)])),body:Buffer.concat(chunks).toString(),isBase64Encoded:false,requestContext:{requestId:randomUUID(),http:{method:req.method ?? 'GET'}}});
            res.writeHead(result.statusCode,result.headers).end(result.body);return;
        }
        const file=resolve(root,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));
        if(!file.startsWith(root+sep)){res.writeHead(404).end();return;}
        const body=await readFile(file);
        res.writeHead(200,{'content-type':types[extname(file)] ?? 'application/octet-stream','cache-control':'no-store','set-cookie':`polysim-local-session=${token}; Path=/; HttpOnly; SameSite=Lax`}).end(body);
    } catch {res.writeHead(404).end('Not found');}
}).listen(port,'127.0.0.1',()=>console.log(`Multiplayer test server: ${origin}`));
