import * as THREE from 'three';
import type {Storey,Vec3} from './bim-contract';
import {clamp,fin,slideResolve} from './nav-math';
export interface WalkHit{distance:number;normal:Vec3}
export interface WalkOptions{raycast:(origin:Vec3,dir:Vec3,maxDist:number)=>WalkHit|null;onChange:()=>void;getStoreys?:()=>Pick<Storey,'elevation'>[];eyeHeight?:number;walkSpeed?:number;radius?:number;sensitivity?:number}
const STEP=0.3,RAY_H=0.35,G=9.81,V3=THREE.Vector3;
export class WalkthroughController{
  fly=false;enabled=false;
  private pos=new V3();private yaw=0;private pitch=0;private vz=0;
  private keys=new Set<string>();private mv={x:0,y:0};private lk={x:0,y:0};private drag:{x:number;y:number}|null=null;
  private raf=0;private last=0;private rays:THREE.Vector3[];private win:Window|null=typeof window!=='undefined'?window:null;
  constructor(readonly camera:THREE.PerspectiveCamera,private dom:HTMLElement,private o:WalkOptions){
    this.rays=Array.from({length:8},(_,i)=>new V3(Math.cos(i*Math.PI/4),Math.sin(i*Math.PI/4),0));camera.up.set(0,0,1);
  }
  private get eye(){return this.o.eyeHeight??1.6}
  private hit(o:THREE.Vector3,d:THREE.Vector3,max:number){
    const h=this.o.raycast({x:o.x,y:o.y,z:o.z},{x:d.x,y:d.y,z:d.z},max);
    return h&&Number.isFinite(h.distance)&&h.distance>=0?h:null;
  }
  enable(feet?:Vec3,yaw?:number){
    if(feet)this.setPosition(feet,yaw);
    if(this.enabled)return;this.enabled=true;this.sync();
    const d=this.dom;d.addEventListener('pointerdown',this.onDown);d.addEventListener('pointermove',this.onMove);d.addEventListener('pointerup',this.onUp);d.addEventListener('pointercancel',this.onUp);
    this.win?.addEventListener('keydown',this.onKey);this.win?.addEventListener('keyup',this.onKeyUp);this.win?.addEventListener('blur',this.onBlur);
    if(typeof requestAnimationFrame==='function'){this.last=performance.now();const t=(n:number)=>{this.update(n-this.last);this.last=n;this.raf=this.enabled?requestAnimationFrame(t):0};this.raf=requestAnimationFrame(t)}
  }
  disable(){
    this.enabled=false;this.keys.clear();this.drag=null;
    if(this.raf&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(this.raf);this.raf=0;
    const d=this.dom;d.removeEventListener('pointerdown',this.onDown);d.removeEventListener('pointermove',this.onMove);d.removeEventListener('pointerup',this.onUp);d.removeEventListener('pointercancel',this.onUp);
    this.win?.removeEventListener('keydown',this.onKey);this.win?.removeEventListener('keyup',this.onKeyUp);this.win?.removeEventListener('blur',this.onBlur);
  }
  dispose(){this.disable()}
  setPosition(feet:Vec3,yaw?:number){
    if(Number.isFinite(feet.x+feet.y+feet.z))this.pos.set(feet.x,feet.y,feet.z);
    if(yaw!==undefined)this.yaw=fin(yaw,this.yaw);this.vz=0;this.sync();
  }
  getPosition():Vec3{return{x:this.pos.x,y:this.pos.y,z:this.pos.z}}
  setFly(f:boolean){this.fly=f;this.vz=0}
  toggleFly(){this.setFly(!this.fly)}
  setMove(x:number,y:number){this.mv.x=clamp(fin(x),-1,1);this.mv.y=clamp(fin(y),-1,1)}
  setLook(dx:number,dy:number){this.lk.x+=fin(dx);this.lk.y+=fin(dy)}
  setFov(deg:number){this.camera.fov=clamp(fin(deg,this.camera.fov),20,120);this.camera.updateProjectionMatrix();this.o.onChange()}
  jumpToStorey(i:number){const s=this.o.getStoreys?.()[i];if(s&&Number.isFinite(s.elevation)){this.pos.z=s.elevation;this.vz=0;this.sync()}}
  private onKey=(e:KeyboardEvent)=>{
    const k=e.key.toLowerCase();
    if(k==='f'&&!e.repeat)this.toggleFly();else if(/^[1-9]$/.test(k))this.jumpToStorey(Number(k)-1);else this.keys.add(k);
  };
  private onKeyUp=(e:KeyboardEvent)=>{this.keys.delete(e.key.toLowerCase())};
  private onBlur=()=>{this.keys.clear()};
  private locked(){return typeof document!=='undefined'&&document.pointerLockElement===this.dom}
  private onDown=(e:PointerEvent)=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    this.drag={x:e.clientX,y:e.clientY};try{this.dom.setPointerCapture?.(e.pointerId)}catch{/* unsupported */}
    if(e.pointerType==='mouse'&&typeof this.dom.requestPointerLock==='function'&&!this.locked()){try{void this.dom.requestPointerLock()}catch{/* denied */}}
  };
  private onMove=(e:PointerEvent)=>{
    if(this.locked())this.setLook(e.movementX,e.movementY);
    else if(this.drag){this.setLook(e.clientX-this.drag.x,e.clientY-this.drag.y);this.drag={x:e.clientX,y:e.clientY}}
  };
  private onUp=()=>{this.drag=null};
  private ground():number|null{
    const o=new V3(this.pos.x,this.pos.y,this.pos.z+STEP),h=this.hit(o,new V3(0,0,-1),100);return h?o.z-h.distance:null;
  }
  private moveH(m:THREE.Vector3){
    const R=this.o.radius??0.3,o=new V3();
    for(let it=0;it<3&&m.lengthSq()>0;it++){
      o.set(this.pos.x,this.pos.y,this.pos.z+RAY_H);
      const ns:THREE.Vector3[]=[],push=new V3();
      for(const d of this.rays){
        const reach=R+Math.max(0,m.dot(d)),h=this.hit(o,d,reach);if(!h)continue;
        const n=new V3(h.normal.x,h.normal.y,0);if(n.lengthSq()<1e-12)n.copy(d).negate();n.normalize();if(n.dot(d)>0)n.negate();
        ns.push(n);if(it===0&&h.distance<R)push.addScaledVector(n,R-h.distance);
      }
      if(!ns.length)break;
      m=slideResolve(m,ns);if(it===0)m.add(push);
    }
    if(Number.isFinite(m.x+m.y)){this.pos.x+=m.x;this.pos.y+=m.y;}
  }
  update(ms:number){
    if(!this.enabled)return;
    const dt=clamp(fin(ms),0,100)/1000;if(dt<=0)return;
    const s=this.o.sensitivity??0.0025,k=this.keys,prev=this.pos.clone();
    this.yaw-=this.lk.x*s;this.pitch=clamp(this.pitch-this.lk.y*s,-1.54,1.54);this.lk.x=this.lk.y=0;
    const f=(k.has('w')?1:0)-(k.has('s')?1:0)+this.mv.y,r=(k.has('d')?1:0)-(k.has('a')?1:0)+this.mv.x,l=Math.hypot(f,r),n=l>1?1/l:1;
    const sp=(this.o.walkSpeed??1.4)*(k.has('shift')?3:1)*dt,cy=Math.cos(this.yaw),sy=Math.sin(this.yaw),cp=this.fly?Math.cos(this.pitch):1;
    const m=new V3(cy*cp,sy*cp,this.fly?Math.sin(this.pitch):0).multiplyScalar(f*n*sp).add(new V3(sy,-cy,0).multiplyScalar(r*n*sp));
    if(this.fly)m.z+=((k.has('e')?1:0)-(k.has('q')?1:0))*sp;
    const mz=m.z;m.z=0;this.moveH(m);
    const gz=this.ground();
    if(this.fly){this.vz=0;this.pos.z+=mz;if(gz!==null&&this.pos.z<gz)this.pos.z=gz}
    else if(gz!==null&&this.pos.z-gz<=STEP&&this.vz<=0){this.pos.z=gz;this.vz=0}
    else{this.vz=Math.max(-50,this.vz-G*dt);const nz=this.pos.z+this.vz*dt;if(gz!==null&&nz<=gz){this.pos.z=gz;this.vz=0}else this.pos.z=nz}
    if(!Number.isFinite(this.pos.x+this.pos.y+this.pos.z)){this.pos.copy(prev);this.vz=0}
    this.sync();
  }
  private sync(){
    const c=this.camera,cp=Math.cos(this.pitch);
    c.position.set(this.pos.x,this.pos.y,this.pos.z+this.eye);
    c.lookAt(c.position.x+Math.cos(this.yaw)*cp,c.position.y+Math.sin(this.yaw)*cp,c.position.z+Math.sin(this.pitch));
    c.updateMatrixWorld();this.o.onChange();
  }
}
