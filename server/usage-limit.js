// Contadores de pedidos por hora y por día. Viven en la memoria de cada instancia de Vercel: frenan el uso
// excesivo de una cuenta o una IP, pero no reemplazan el tope de gasto en OpenAI.
const hour=3600e3,day=24*hour;

export function createLimiter(){
 const hits=new Map();
 const recent=(key,now)=>{const list=(hits.get(key)||[]).filter(t=>now-t<day);if(list.length)hits.set(key,list);else hits.delete(key);return list;};
 const prune=now=>{if(hits.size>5000)for(const key of [...hits.keys()])recent(key,now);};
 return {
  // Registra el pedido si entra en los límites; si no, devuelve 'hour' o 'day' sin registrarlo.
  take(key,{perHour=Infinity,perDay=Infinity},now=Date.now()){
   prune(now);
   const list=recent(key,now);
   if(list.filter(t=>now-t<hour).length>=perHour)return 'hour';
   if(list.length>=perDay)return 'day';
   list.push(now);hits.set(key,list);return null;
  },
  // Para devolver un pedido que no llegó a usar la IA (por ejemplo, rechazado por otra regla).
  undo(key,now){const list=hits.get(key);const i=list?.lastIndexOf(now)??-1;if(i>=0)list.splice(i,1);}
 };
}

export const limitMessage=(what,period)=>period==='day'
 ?'Llegaste al máximo diario de '+what+'. Mañana podés seguir.'
 :'Llegaste al máximo de '+what+' por hora. Probá de nuevo en un rato.';
