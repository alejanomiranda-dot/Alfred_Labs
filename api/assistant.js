import {designService} from '../server/design-service.js';
import {verifyAccount,loginRequired} from '../server/account.js';
import {createLimiter,limitMessage} from '../server/usage-limit.js';
export const config={maxDuration:180};
// No hay código de acceso: la IA pide la cuenta de Google con la que se entra en Alfred (server/account.js).
// Límites por cuenta y acción, más un límite general por IP. Las imágenes y las figuras son lo más caro.
export const assistantLimits={
 chat:{perHour:60,perDay:300,what:'pedidos al asistente'},
 generateVisual:{perHour:10,perDay:30,what:'imágenes generadas'},
 sculpt:{perHour:15,perDay:40,what:'figuras'},
 critique:{perHour:30,perDay:100,what:'revisiones de forma'}
};
const perIp={perHour:120};

export function createAssistantHandler({env,service=designService,fetcher=fetch,now=Date.now}={}){
 let active=0;const limits=createLimiter();
 return async function handler(req,res){
  const vars=env||process.env;
  const send=(status,data)=>res.status(status).json(data);
  res.setHeader('Cache-Control','no-store');
  if(req.method==='GET')return send(200,{enabled:Boolean(vars.OPENAI_API_KEY),needsCode:false,needsLogin:loginRequired(vars),provider:'OpenAI'});
  if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return send(405,{error:'Método no permitido.'});}
  if(!vars.VERCEL)return send(503,{error:'Este endpoint requiere el entorno de Vercel.'});
  const origin=req.headers.origin,host=req.headers['x-forwarded-host']||req.headers.host;
  if(!origin||origin!=='https://'+host)return send(403,{error:'Solicitud de otro origen no permitida.'});
  if(!req.headers['content-type']?.startsWith('application/json'))return send(415,{error:'Se requiere JSON.'});
  let body;
  try{body=typeof req.body==='string'?JSON.parse(req.body):req.body;}catch{return send(400,{error:'JSON inválido.'});}
  if(!body||typeof body!=='object'||JSON.stringify(body).length>4000000)return send(413,{error:'Pedido demasiado grande.'});
  let account;
  try{account=await verifyAccount(req,vars,{fetcher,now:now()});}
  catch(e){return send(e.status||401,{error:e.message,code:e.code||'login'});}
  const action=Object.hasOwn(assistantLimits,body.action)?body.action:'chat',rule=assistantLimits[action];
  const ip=String(req.headers['x-real-ip']||req.headers['x-forwarded-for']||'').split(',')[0].trim()||'desconocido',time=now();
  if(active>=2)return send(429,{error:'El asistente está ocupado. Intentá en unos segundos.'});
  const key=(account?'cuenta:'+account.id:'ip:'+ip)+':'+action,byAccount=limits.take(key,rule,time);
  if(byAccount)return send(429,{error:limitMessage(rule.what,byAccount),code:'limit'});
  if(limits.take('ip:'+ip,perIp,time)){limits.undo(key,time);return send(429,{error:'Se alcanzó el límite de pedidos de esta hora. Probá más tarde.',code:'limit'});}
  active++;
  const controller=new AbortController();res.on?.('close',()=>{if(!res.writableEnded)controller.abort();});
  try{return send(200,await service(body,vars,fetcher,{signal:controller.signal}));}
  catch(error){return send(error.status||500,{error:error.name==='TimeoutError'?'La solicitud tardó demasiado. Intentá nuevamente.':error.status?error.message:'No se pudo preparar una propuesta.'});}
  finally{active--;}
 };
}
export default createAssistantHandler();
