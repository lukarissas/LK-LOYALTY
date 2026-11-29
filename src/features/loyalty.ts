export type Customer={id:string;name:string;phone:string;points:number;visits:number}
export type Reward={id:string;name:string;cost:number;disabled?:boolean}
export type Movement={id:string;customer:string;delta:number;kind:string;date:string}
export type State={customers:Customer[];rewards:Reward[];movements:Movement[];rate:number;visitPoints:number;brand:string;color:string}
export const seed:State={customers:[{id:'demo',name:'Cliente demo',phone:'0000000000',points:120,visits:3}],rewards:[{id:'r1',name:'Producto gratis',cost:100},{id:'r2',name:'Descuento especial',cost:50}],movements:[],rate:1,visitPoints:10,brand:'Negocio demo',color:'#b18b45'}
export function positiveInteger(n:number){return Number.isSafeInteger(n)&&n>0}
export function transact(s:State,id:string,delta:number,kind:string):State{
 const c=s.customers.find(x=>x.id===id); if(!c||!Number.isSafeInteger(delta)||delta===0||!Number.isSafeInteger(c.points+delta)||c.points+delta<0)throw Error('Operación inválida o saldo insuficiente');
 return {...s,customers:s.customers.map(x=>x.id===id?{...x,points:x.points+delta,visits:x.visits+(kind==='Visita'||kind==='Compra'?1:0)}:x),movements:[{id:crypto.randomUUID(),customer:id,delta,kind,date:new Date().toISOString()},...s.movements]}
}