import {remoteForgeStatus,runRemoteForge} from '../server/forge-remote.js';
import {verifyAccount,loginRequired} from '../server/account.js';
import {createLimiter,limitMessage} from '../server/usage-limit.js';
export const config={maxDuration:300};
// Generar y recompilar piden la cuenta de Google (server/account.js). La pieza de ejemplo no usa IA y sigue
// abierta para ver cómo funciona Alfred sin entrar, con un límite por IP más bajo.
export const forgeLimits={
 generate:{perHour:10,perDay:30,what:'piezas del generador avanzado'},
 compile:{perHour:20,perDay:60,what:'recompilaciones'}
};
const perIp={perHour:20},examplePerIp={perHour:5,perDay:20};

export function createForgeHandler({env=process.env,run=runRemoteForge,now=Date.now,fetcher=fetch}={}){
 let active=0;const limits=createLimiter();
 return async function handler(req,res){
  const send=(status,data)=>res.status(status).json(data);
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const status=remoteForgeStatus(env);
  if(req.method==='GET')return send(200,{...status,needsLogin:loginRequired(env)});
  if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return send(405,{error:'Método no permitido.'});}
  if(!env.VERCEL||!status.enabled)return send(503,{error:'Forge en línea todavía no está habilitado.'});
  const host=req.headers['x-forwarded-host']||req.headers.host;
  if(!host||req.headers.origin!=='https://'+host)return send(403,{error:'Solicitud de otro origen no permitida.'});
  const ip=String(req.headers['x-real-ip']||'unknown'),time=now();
  if(req.headers['content-type']?.split(';')[0].trim()!=='application/json')return send(415,{error:'Se requiere JSON.'});
  let body;try{body=typeof req.body==='string'?JSON.parse(req.body):req.body;}catch{return send(400,{error:'JSON inválido.'});}
  if(!body||Buffer.byteLength(JSON.stringify(body))>100000)return send(413,{error:'Pedido demasiado grande.'});
  const example=body.action==='example';
  let key=null;
  if(example){
   const over=limits.take('ejemplo:'+ip,examplePerIp,time);
   if(over)return send(429,{error:limitMessage('piezas de ejemplo',over),code:'limit'});
  }else{
   let account;
   try{account=await verifyAccount(req,env,{fetcher,now:time});}
   catch(e){return send(e.status||401,{error:e.message,code:e.code||'login'});}
   const rule=forgeLimits[body.action]||forgeLimits.generate;key=(account?'cuenta:'+account.id:'ip:'+ip)+':'+(forgeLimits[body.action]?body.action:'generate');
   const over=limits.take(key,rule,time);
   if(over)return send(429,{error:limitMessage(rule.what,over),code:'limit'});
  }
  if(limits.take('ip:'+ip,perIp,time)){if(key)limits.undo(key,time);return send(429,{error:'Se alcanzó el límite de 20 pedidos por hora. Probá más tarde.',code:'limit'});}
  if(active>=1){if(key)limits.undo(key,time);limits.undo('ip:'+ip,time);return send(429,{error:'Forge está ocupado. Intentá en unos segundos.'});}
  active++;const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),290000);res.on?.('close',()=>{if(!res.writableEnded)controller.abort();});
  try{return send(200,await run(body,{env,signal:controller.signal}));}
  catch(e){return send(e.status||500,{error:e.status?e.message:'No se pudo completar la propuesta.',code:e.code||'forge_error'});}
  finally{clearTimeout(timer);active--;}
 };
}
export default createForgeHandler();
