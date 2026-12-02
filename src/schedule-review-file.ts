export const hash=(v:unknown):v is string=>typeof v==='string'&&v.length===71&&/^sha256:[0-9a-f]{64}$/.test(v);
export const identifier=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(v);
export const fields=(v:unknown,names:string):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===names;

export function canonical(v:unknown):string {
 if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
 if(v!==null&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical((v as Record<string,unknown>)[k])).join(',')+'}';
 return JSON.stringify(v);
}
export async function readPacket(file:File):Promise<unknown>{
 if(file.size<1||file.size>16*1024*1024)throw new Error('review_size');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()),packet:unknown=JSON.parse(text);
 if(canonical(packet)!==text.trim())throw new Error('review_file');
 return packet;
}
export async function verifyDigest(value:unknown,expected:string){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonical(value)));
 if('sha256:'+Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')!==expected)throw new Error('review_file');
}
