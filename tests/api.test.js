import {test} from 'node:test';
import assert from 'node:assert/strict';
import handler,{createAssistantHandler,assistantLimits} from '../api/assistant.js';
import {createForgeHandler,forgeLimits} from '../api/forge.js';
import {verifyAccount,bearerToken} from '../server/account.js';
import {createLimiter} from '../server/usage-limit.js';

const clientId='123-alfred.apps.googleusercontent.com';
const production={VERCEL:'1',VERCEL_ENV:'production',OPENAI_API_KEY:'private-test',VITE_GOOGLE_CLIENT_ID:clientId,FORGE_REMOTE_ENABLED:'true'};
const call=async(h,{method='POST',headers={},body={prompt:'x'}}={})=>{let status,data;const res={setHeader(){},status(s){status=s;return this;},json(d){data=d;return this;}};await h({method,headers:{host:'alfred.test',origin:'https://alfred.test','content-type':'application/json','x-real-ip':'1.1.1.1',...headers},body},res);return {status,data};};
// Google responde por token: el de Alfred es válido; uno de otra app tiene otro aud; uno vencido no pasa.
function fakeGoogle(){
 const calls=[];
 const fetcher=async(url,init)=>{
  calls.push({url,init});
  const token=new URLSearchParams(init.body).get('access_token'),exp=String(Math.floor(Date.now()/1000)+3000);
  const info={'tok-ana':{aud:clientId,sub:'ana',email:'Ana@example.com',email_verified:'true',exp},'tok-beto':{aud:clientId,sub:'beto',email:'beto@example.com',email_verified:'true',exp},
   'tok-otra-app':{aud:'999-otra.apps.googleusercontent.com',sub:'ana',exp},'tok-vencido':{aud:clientId,sub:'ana',exp:'1000'}}[token];
  return info?{ok:true,status:200,json:async()=>info}:{ok:false,status:400,json:async()=>({error:'invalid_token'})};
 };
 return {fetcher,calls};
}
const auth=token=>({authorization:'Bearer '+token});

test('guía sin código: estado y pedidos no dependen de ASSISTANT_ACCESS_CODE; origen se valida',async()=>{
 process.env.VERCEL='1';process.env.VERCEL_ENV='preview';delete process.env.OPENAI_API_KEY;delete process.env.ASSISTANT_ACCESS_CODE;
 const status=await call(handler,{method:'GET'});assert.equal(status.data.needsCode,false);
 assert.equal((await call(handler,{headers:{origin:'https://otro.sitio'}})).status,403);
 assert.equal((await call(handler,{headers:{'content-type':'text/plain'}})).status,415);
 const result=await call(handler);assert.equal(result.status,503);assert.match(result.data.error,/clave/);
 // A legacy server variable does not turn the code gate back on.
 process.env.ASSISTANT_ACCESS_CODE='legacy-value';
 assert.equal((await call(handler,{method:'GET'})).data.needsCode,false);
 assert.equal((await call(handler)).status,503);
 delete process.env.VERCEL_ENV;delete process.env.ASSISTANT_ACCESS_CODE;
});

test('producción: la IA pide la cuenta de Google de Alfred antes de gastar la clave',async()=>{
 const google=fakeGoogle();let runs=0;
 const h=createAssistantHandler({env:production,fetcher:google.fetcher,service:async()=>{runs++;return {route:'chat'};}});
 assert.equal((await call(h,{method:'GET'})).data.needsLogin,true);
 const anonymous=await call(h);assert.equal(anonymous.status,401);assert.equal(anonymous.data.code,'login');assert.match(anonymous.data.error,/Google/);
 assert.equal((await call(h,{headers:{authorization:'Basic abc'}})).status,401);
 // Un permiso emitido para otra app, uno vencido o uno inventado no alcanzan, aunque el Origin sea el correcto.
 for(const token of ['tok-otra-app','tok-vencido','tok-inventado'])assert.equal((await call(h,{headers:auth(token)})).status,401,token);
 assert.equal(runs,0);
 const ok=await call(h,{headers:auth('tok-ana')});assert.equal(ok.status,200);assert.equal(runs,1);
 // El permiso va por POST a Google, nunca en la URL.
 assert.ok(google.calls.every(c=>c.init.method==='POST'&&!c.url.includes('tok-')));
 const checks=google.calls.length;await call(h,{headers:auth('tok-ana')});assert.equal(google.calls.length,checks,'se reutiliza la verificación mientras el permiso siga vigente');
 // Sin ID de cliente en el servidor no se abre: se rechaza con un error claro.
 const unset=createAssistantHandler({env:{...production,VITE_GOOGLE_CLIENT_ID:''},fetcher:google.fetcher,service:async()=>({})});
 const r=await call(unset,{headers:auth('tok-ana')});assert.equal(r.status,503);assert.match(r.data.error,/no está configurado/);
 // Google caído: se avisa y no se usa la IA.
 const down=createAssistantHandler({env:production,fetcher:async()=>{throw Error('offline');},service:async()=>{runs++;return {};}});
 assert.equal((await call(down,{headers:auth('tok-nuevo')})).status,503);assert.equal(runs,2);
});

test('producción: límites por cuenta y por acción; las imágenes tienen el tope más bajo',async()=>{
 const google=fakeGoogle();let t=Date.parse('2026-12-09T10:00:00Z');
 const h=createAssistantHandler({env:production,fetcher:google.fetcher,now:()=>t,service:async()=>({ok:true})});
 const image={action:'generateVisual',spec:{}};
 for(let i=0;i<assistantLimits.generateVisual.perHour;i++)assert.equal((await call(h,{headers:auth('tok-ana'),body:image})).status,200);
 const over=await call(h,{headers:auth('tok-ana'),body:image});assert.equal(over.status,429);assert.match(over.data.error,/por hora/);
 // Otra acción y otra cuenta siguen disponibles.
 assert.equal((await call(h,{headers:auth('tok-ana')})).status,200);
 assert.equal((await call(h,{headers:auth('tok-beto'),body:image,})).status,200);
 // Al pasar la hora vuelve a andar, hasta llegar al máximo del día.
 for(let hour=1;hour<6;hour++){t+=3600e3;for(let i=0;i<assistantLimits.generateVisual.perHour;i++)await call(h,{headers:{...auth('tok-ana'),'x-real-ip':'2.2.2.'+hour},body:image});}
 const daily=await call(h,{headers:{...auth('tok-ana'),'x-real-ip':'3.3.3.3'},body:image});assert.equal(daily.status,429);assert.match(daily.data.error,/diario/);
});

test('AI_ALLOWED_EMAILS deja usar la IA solo a esos correos',async()=>{
 const google=fakeGoogle();
 const h=createAssistantHandler({env:{...production,AI_ALLOWED_EMAILS:' ana@example.com , otra@example.com'},fetcher:google.fetcher,service:async()=>({ok:true})});
 assert.equal((await call(h,{headers:auth('tok-ana')})).status,200);
 const beto=await call(h,{headers:auth('tok-beto')});assert.equal(beto.status,403);assert.match(beto.data.error,/no tiene acceso/);
});

test('Forge en producción: generar, recompilar y la pieza de ejemplo piden cuenta',async()=>{
 const google=fakeGoogle();let runs=0;
 const h=createForgeHandler({env:production,fetcher:google.fetcher,run:async()=>{runs++;return {ok:true};}});
 assert.equal((await call(h,{method:'GET'})).data.needsLogin,true);
 assert.equal((await call(h,{body:{action:'generate',prompt:'gato'}})).status,401);
 assert.equal((await call(h,{body:{action:'compile',scad:'cube(1);'}})).status,401);
 assert.equal((await call(h,{body:{action:'example'}})).status,401);
 assert.equal(runs,0);
 for(let i=0;i<forgeLimits.example.perHour;i++)assert.equal((await call(h,{headers:auth('tok-beto'),body:{action:'example'}})).status,200);
 assert.equal((await call(h,{headers:auth('tok-beto'),body:{action:'example'}})).status,429);
 for(let i=0;i<forgeLimits.generate.perHour;i++)assert.equal((await call(h,{headers:{...auth('tok-ana'),'x-real-ip':'4.4.4.'+i},body:{action:'generate',prompt:'gato'}})).status,200);
 assert.equal((await call(h,{headers:{...auth('tok-ana'),'x-real-ip':'5.5.5.5'},body:{action:'generate',prompt:'gato'}})).status,429);
 assert.equal(runs,forgeLimits.example.perHour+forgeLimits.generate.perHour);
});

test('verifyAccount y el limitador: casos de borde',async()=>{
 assert.equal(bearerToken({headers:{authorization:'Bearer abc.DEF-1_2'}}),'abc.DEF-1_2');
 assert.equal(bearerToken({headers:{authorization:'Bearer a b'}}),null);
 assert.equal(bearerToken({headers:{authorization:'Bearer '+'x'.repeat(5000)}}),null);
 assert.equal(await verifyAccount({headers:{}},{VERCEL_ENV:'preview'}),null,'las vistas previas no piden cuenta');
 await assert.rejects(()=>verifyAccount({headers:{}},{VERCEL_ENV:'preview',AI_REQUIRE_LOGIN:'true',VITE_GOOGLE_CLIENT_ID:clientId}),e=>e.status===401);
 const limiter=createLimiter(),now=Date.now();
 assert.equal(limiter.take('k',{perHour:1},now),null);assert.equal(limiter.take('k',{perHour:1},now),'hour');
 limiter.undo('k',now);assert.equal(limiter.take('k',{perHour:1},now),null);
});
