import {createHash} from 'node:crypto';
// La IA y Forge piden la cuenta de Google con la que se entra en Alfred. El navegador manda el permiso de Google
// (Authorization: Bearer) y acá se le pregunta a Google si es válido y si lo emitió el ID de cliente de Alfred.
// Un permiso de otra app no sirve. No se guarda el permiso ni se usa para nada más: solo el identificador de la
// cuenta, en memoria, para contar cuántos pedidos hizo en la última hora y en el día.
// AI_ALLOWED_EMAILS (opcional, separados por coma) limita la IA a esos correos verificados.
export const loginMessage='Para que Alfred diseñe con inteligencia artificial, entrá con tu cuenta de Google.';
const tokenInfo='https://oauth2.googleapis.com/tokeninfo';
const cache=new Map(),maxCache=2000;

export const clientIdOf=env=>String(env.GOOGLE_CLIENT_ID||env.VITE_GOOGLE_CLIENT_ID||'').trim();
// Las vistas previas de Vercel ya están detrás de la protección de despliegues y Google no acepta su dirección
// para entrar, así que ahí no se pide la cuenta. AI_REQUIRE_LOGIN=true la exige también en vistas previas.
export const loginRequired=env=>env.VERCEL_ENV!=='preview'||env.AI_REQUIRE_LOGIN==='true';
const allowedOf=env=>String(env.AI_ALLOWED_EMAILS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
const error=(message,status,code)=>Object.assign(Error(message),{status,code});
const denied=()=>error(loginMessage,401,'login');

export function bearerToken(req){
 const m=/^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(String(req.headers?.authorization||'').trim());
 return m&&m[1].length<=4096?m[1]:null;
}

function allowed(account,env){
 const list=allowedOf(env);
 if(list.length&&!(account.verified&&list.includes(account.email)))throw error('Tu cuenta de Google todavía no tiene acceso a la IA de Alfred.',403,'not_allowed');
 return account;
}

// Devuelve {id,email,verified}, o null si este despliegue no pide cuenta. Si la pide y no es válida, lanza un
// error con status 401 (sin sesión), 403 (cuenta no habilitada) o 503 (sin configurar o Google no responde).
export async function verifyAccount(req,env,{fetcher=fetch,now=Date.now()}={}){
 if(!loginRequired(env))return null;
 const clientId=clientIdOf(env);
 if(!clientId)throw error('El acceso con Google no está configurado en el servidor.',503,'login_unavailable');
 const token=bearerToken(req);if(!token)throw denied();
 const key=createHash('sha256').update(token).digest('hex');
 const hit=cache.get(key);
 if(hit&&hit.expires>now)return allowed(hit.account,env);
 let info=null;
 try{
  // POST para que el permiso no quede en ninguna URL ni registro.
  const r=await fetcher(tokenInfo,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({access_token:token}).toString(),signal:AbortSignal.timeout(8000)});
  if(r.ok)info=await r.json();
  else if(r.status>=500)throw Error('google');
 }catch{throw error('No se pudo comprobar tu cuenta de Google. Probá de nuevo en unos segundos.',503,'login_unavailable');}
 const expires=Number(info?.exp)*1000;
 if(!info?.sub||info.aud!==clientId||!(expires>now))throw denied();
 const account={id:String(info.sub),email:String(info.email||'').toLowerCase(),verified:info.email_verified===true||info.email_verified==='true'};
 if(cache.size>=maxCache){for(const [k,v] of cache)if(v.expires<=now)cache.delete(k);if(cache.size>=maxCache)cache.clear();}
 cache.set(key,{account,expires});
 return allowed(account,env);
}
