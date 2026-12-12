import * as THREE from 'three';
import type {Box3 as CBox3,Id,SavedView3D,Vec2,Vec3} from './bim-contract';
import type {NamedView,Pose} from './nav-math';
import {clamp,distFromHalfHeight,ease,faceOf,fin,halfHeightFromDist,orbit,panVec,polarOf,slerpPose,viewDir,zoomToCursor} from './nav-math';
export interface NavOptions{pickPoint?:(ndc:Vec2)=>Vec3|null;getBounds:()=>CBox3;onChange:()=>void;getElementBounds?:(ids:Id[])=>CBox3|null;damping?:number;minDistance?:number;maxDistance?:number;polarMin?:number;polarMax?:number;rotateSpeed?:number;animMs?:number}
type Cam=THREE.PerspectiveCamera|THREE.OrthographicCamera;
const V3=THREE.Vector3;
const toV=(v:Vec3)=>new V3(v.x,v.y,v.z),toP=(v:THREE.Vector3):Vec3=>({x:v.x,y:v.y,z:v.z});
const okBox=(b:CBox3)=>[b.min.x,b.min.y,b.min.z,b.max.x,b.max.y,b.max.z].every(Number.isFinite)&&b.max.x>=b.min.x&&b.max.y>=b.min.y&&b.max.z>=b.min.z;
interface Ptr{x:number;y:number;t:number}
export class NavigationController{
  private persp:THREE.PerspectiveCamera;private ortho:THREE.OrthographicCamera;private isOrtho:boolean;
  private tgt=new V3();private off=new V3(1,-1,1);
  private ptrs=new Map<number,Ptr>();private mode:'none'|'orbit'|'pan'='none';private pivot=new V3();private pinch:{x:number;y:number;d:number}|null=null;
  private vel={az:0,pol:0,pan:new V3()};private lastMove=0;
  private anim:{t:number;dur:number;from:Pose;to:Pose}|null=null;
  private raf=0;private last=0;private damp:number;private rs:number;
  constructor(camera:Cam,private dom:HTMLElement,private o:NavOptions){
    if(camera instanceof THREE.PerspectiveCamera){this.persp=camera;this.ortho=new THREE.OrthographicCamera(-1,1,1,-1,0.1,1000);this.isOrtho=false}
    else{this.ortho=camera;this.persp=new THREE.PerspectiveCamera(50,1,0.1,1000);this.isOrtho=true}
    const b=o.getBounds(),c=okBox(b)?new V3((b.min.x+b.max.x)/2,(b.min.y+b.max.y)/2,(b.min.z+b.max.z)/2):new V3();
    this.tgt.copy(c);this.off.copy(camera.position).sub(c);
    if(this.off.lengthSq()<1e-12)this.off.set(1,-1,1).multiplyScalar(10);
    this.damp=Math.max(0,fin(o.damping??6));this.rs=o.rotateSpeed??1;
    if(dom.style)dom.style.touchAction='none';
    if(!(dom.tabIndex>=0))dom.tabIndex=0;
    dom.addEventListener('pointerdown',this.onDown);dom.addEventListener('pointermove',this.onMove);dom.addEventListener('pointerup',this.onUp);dom.addEventListener('pointercancel',this.onUp);
    dom.addEventListener('wheel',this.onWheel,{passive:false});dom.addEventListener('keydown',this.onKey);
    this.apply();
  }
  get camera():Cam{return this.isOrtho?this.ortho:this.persp}
  get projection():'perspective'|'orthographic'{return this.isOrtho?'orthographic':'perspective'}
  get target():Vec3{return toP(this.tgt)}
  setProjection(p:'perspective'|'orthographic'){const t=p==='orthographic';if(t===this.isOrtho)return;this.isOrtho=t;this.apply()}
  toggleProjection(){this.setProjection(this.isOrtho?'perspective':'orthographic')}
  private size(){const r=this.dom.getBoundingClientRect();return{w:r.width||1,h:r.height||1,l:r.left,t:r.top}}
  private ndc(x:number,y:number):Vec2{const s=this.size();return{x:((x-s.l)/s.w)*2-1,y:-((y-s.t)/s.h)*2+1}}
  private lim(){const b=this.o.getBounds(),dg=okBox(b)?Math.hypot(b.max.x-b.min.x,b.max.y-b.min.y,b.max.z-b.min.z):0;return{min:this.o.minDistance??0.05,max:this.o.maxDistance??Math.max(1000,dg*20),dg:Math.max(1,dg)}}
  private fix(){
    const l=this.lim();
    if(!Number.isFinite(this.off.x+this.off.y+this.off.z+this.tgt.x+this.tgt.y+this.tgt.z)||this.off.lengthSq()<1e-18){this.off.set(1,-1,1).setLength(Math.max(l.min,10));if(!Number.isFinite(this.tgt.x+this.tgt.y+this.tgt.z))this.tgt.set(0,0,0)}
    const d=clamp(this.off.length(),l.min,l.max),pol=clamp(polarOf(this.off),this.o.polarMin??1e-4,this.o.polarMax??Math.PI-1e-4),az=Math.atan2(this.off.y,this.off.x),s=Math.sin(pol);
    this.off.set(d*s*Math.cos(az),d*s*Math.sin(az),d*Math.cos(pol));
  }
  private apply(){
    this.fix();
    const c=this.camera,d=this.off.length(),dg=this.lim().dg,s=this.size(),asp=s.w/s.h;
    c.position.copy(this.tgt).add(this.off);c.up.set(0,0,1);c.lookAt(this.tgt);
    if(c instanceof THREE.PerspectiveCamera){c.aspect=asp;c.near=clamp(d*0.01,0.01,1);c.far=Math.max(100,dg*3+d*2)}
    else{const h=halfHeightFromDist(d,this.persp.fov);c.left=-h*asp;c.right=h*asp;c.top=h;c.bottom=-h;c.near=-dg*2;c.far=dg*3+d*2;c.zoom=1}
    c.updateProjectionMatrix();c.updateMatrixWorld();this.o.onChange();
  }
  private setPose(p:Pose){this.tgt.copy(p.target);this.off.copy(p.position).sub(p.target);this.apply()}
  private go(to:Pose,animate:boolean){
    const ms=this.o.animMs??400;
    if(!animate||ms<=0){this.anim=null;this.setPose(to);return}
    this.anim={t:0,dur:ms,from:{target:this.tgt.clone(),position:this.tgt.clone().add(this.off)},to};this.kick();
  }
  private cancelAnim(){this.anim=null}
  private rot(az:number,pol:number){const r=orbit(this.tgt.clone().add(this.off),this.tgt,this.pivot,az,pol,this.o.polarMin,this.o.polarMax);this.tgt.copy(r.target);this.off.copy(r.position).sub(r.target)}
  private pan(dx:number,dy:number){
    const c=this.camera,w=2*halfHeightFromDist(this.off.length(),this.persp.fov)/this.size().h;
    const d=panVec(new V3().setFromMatrixColumn(c.matrixWorld,0),new V3().setFromMatrixColumn(c.matrixWorld,1),dx*w,dy*w);this.tgt.add(d);return d;
  }
  private pickAt(x:number,y:number):THREE.Vector3|null{
    const p=this.o.pickPoint?.(this.ndc(x,y));return p&&Number.isFinite(p.x+p.y+p.z)?toV(p):null;
  }
  zoomAt(s:number,cx:number,cy:number){
    const d=this.off.length(),l=this.lim(),ns=clamp(d*clamp(fin(s,1),1e-3,1e3),l.min,l.max)/d;
    if(Math.abs(ns-1)<1e-9)return;
    const c=this.camera;let p=this.pickAt(cx,cy);
    if(!p){
      const n=this.ndc(cx,cy),rc=new THREE.Raycaster();rc.setFromCamera(new THREE.Vector2(n.x,n.y),c);
      p=rc.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(this.off.clone().normalize(),this.tgt),new V3())??this.tgt.clone();
    }
    const r=zoomToCursor(c.position,this.tgt,p,ns,this.isOrtho?{right:new V3().setFromMatrixColumn(c.matrixWorld,0),up:new V3().setFromMatrixColumn(c.matrixWorld,1)}:undefined);
    this.tgt.copy(r.target);this.off.multiplyScalar(ns);this.apply();
  }
  private begin(m:'orbit'|'pan',x:number,y:number){this.mode=m;this.vel.az=this.vel.pol=0;this.vel.pan.set(0,0,0);if(m==='orbit')this.pivot.copy(this.pickAt(x,y)??this.tgt)}
  private onDown=(e:PointerEvent)=>{
    const mouse=e.pointerType==='mouse';if(mouse&&e.button!==1)return;
    e.preventDefault();this.cancelAnim();try{this.dom.setPointerCapture?.(e.pointerId)}catch{/* unsupported */}
    this.ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY,t:e.timeStamp});
    if(this.ptrs.size>=2){const a=[...this.ptrs.values()];this.mode='none';this.vel.az=this.vel.pol=0;this.vel.pan.set(0,0,0);this.pinch={x:(a[0].x+a[1].x)/2,y:(a[0].y+a[1].y)/2,d:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y)}}
    else this.begin(mouse&&e.shiftKey?'pan':'orbit',e.clientX,e.clientY);
    this.lastMove=e.timeStamp;
  };
  private onMove=(e:PointerEvent)=>{
    const p=this.ptrs.get(e.pointerId);if(!p)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y,dt=Math.max(1,e.timeStamp-p.t)/1000;p.x=e.clientX;p.y=e.clientY;p.t=e.timeStamp;
    if(this.ptrs.size>=2&&this.pinch){
      const a=[...this.ptrs.values()],x=(a[0].x+a[1].x)/2,y=(a[0].y+a[1].y)/2,d=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);
      if(d>1&&this.pinch.d>1)this.zoomAt(this.pinch.d/d,x,y);
      this.pan(x-this.pinch.x,y-this.pinch.y);this.pinch={x,y,d};this.apply();return;
    }
    if(e.pointerType==='mouse'){const w=e.shiftKey?'pan':'orbit';if(w!==this.mode)this.begin(w,e.clientX,e.clientY)}
    if(this.mode==='orbit'){const k=2*Math.PI/this.size().h*this.rs,a=-dx*k,pl=-dy*k;this.rot(a,pl);this.vel.az=a/dt;this.vel.pol=pl/dt}
    else if(this.mode==='pan')this.vel.pan.copy(this.pan(dx,dy)).divideScalar(dt);
    else return;
    this.lastMove=e.timeStamp;this.apply();
  };
  private onUp=(e:PointerEvent)=>{
    if(!this.ptrs.delete(e.pointerId))return;
    try{this.dom.releasePointerCapture?.(e.pointerId)}catch{/* not captured */}
    if(this.ptrs.size===0){
      const fresh=e.timeStamp-this.lastMove<80;this.mode='none';this.pinch=null;
      if(!fresh||this.damp<=0){this.vel.az=this.vel.pol=0;this.vel.pan.set(0,0,0)}
      this.kick();
    }else if(this.ptrs.size===1){const [q]=[...this.ptrs.values()];this.pinch=null;this.begin('orbit',q.x,q.y)}
  };
  private onWheel=(e:WheelEvent)=>{
    e.preventDefault();this.cancelAnim();
    const u=e.deltaMode===1?16:e.deltaMode===2?400:1;this.zoomAt(Math.exp(fin(e.deltaY)*u*(e.ctrlKey?0.01:0.0015)),e.clientX,e.clientY);
  };
  private onKey=(e:KeyboardEvent)=>{
    if(e.key==='Home'){e.preventDefault();this.frameAll();return}
    const A:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]},a=A[e.key];if(!a)return;
    e.preventDefault();this.cancelAnim();
    if(e.shiftKey){const c=this.camera,h=halfHeightFromDist(this.off.length(),this.persp.fov)*0.1;this.tgt.addScaledVector(new V3().setFromMatrixColumn(c.matrixWorld,0),a[0]*h).addScaledVector(new V3().setFromMatrixColumn(c.matrixWorld,1),a[1]*h)}
    else{this.pivot.copy(this.tgt);this.rot(-a[0]*Math.PI/36,-a[1]*Math.PI/36)}
    this.apply();
  };
  private hasVel(){return this.vel.az!==0||this.vel.pol!==0||this.vel.pan.lengthSq()>0}
  private kick(){
    if(this.raf||typeof requestAnimationFrame!=='function')return;
    this.last=performance.now();
    const tick=(t:number)=>{this.raf=0;this.update(t-this.last);this.last=t;if(this.anim||this.hasVel())this.raf=requestAnimationFrame(tick)};
    this.raf=requestAnimationFrame(tick);
  }
  update(ms:number){
    const raw=Math.max(0,fin(ms));
    if(this.anim){const a=this.anim;a.t+=raw;const k=clamp(a.t/a.dur,0,1);this.setPose(slerpPose(a.from,a.to,ease(k)));if(k>=1)this.anim=null;return}
    if(this.mode!=='none'||!this.hasVel())return;
    const dt=Math.min(raw,100)/1000,v=this.vel;
    if(v.az||v.pol)this.rot(v.az*dt,v.pol*dt);
    this.tgt.addScaledVector(v.pan,dt);
    const f=Math.exp(-this.damp*dt);v.az*=f;v.pol*=f;v.pan.multiplyScalar(f);
    if(Math.abs(v.az)+Math.abs(v.pol)<1e-4)v.az=v.pol=0;
    if(v.pan.length()<1e-5)v.pan.set(0,0,0);
    this.apply();
  }
  frame(arg:CBox3|Id[],animate=true):boolean{
    const b=Array.isArray(arg)?this.o.getElementBounds?.(arg)??null:arg;
    if(!b||!okBox(b))return false;
    const c=new V3((b.min.x+b.max.x)/2,(b.min.y+b.max.y)/2,(b.min.z+b.max.z)/2),r=Math.max(0.25,Math.hypot(b.max.x-b.min.x,b.max.y-b.min.y,b.max.z-b.min.z)/2);
    const s=this.size(),v=this.persp.fov*Math.PI/180,hf=2*Math.atan(Math.tan(v/2)*s.w/s.h),l=this.lim();
    const d=clamp(r/Math.sin(Math.min(v,hf)/2)*1.05,l.min,l.max);
    this.go({target:c,position:c.clone().addScaledVector(this.off.clone().normalize(),d)},animate);return true;
  }
  frameAll(animate=true){return this.frame(this.o.getBounds(),animate)}
  setView(name:NamedView,animate=true){this.go({target:this.tgt.clone(),position:this.tgt.clone().addScaledVector(viewDir(name),this.off.length())},animate)}
  currentFace(){const d=this.off.clone().normalize();return{face:faceOf(d),dir:toP(d),azimuth:Math.atan2(d.y,d.x),polar:polarOf(d)}}
  saveView(name:string,extra:Partial<SavedView3D>={}):SavedView3D{
    return{id:`view:${name.trim().toLowerCase().replace(/\s+/g,'-')}`,name,projection:this.projection,position:toP(this.tgt.clone().add(this.off)),target:toP(this.tgt),zoom:halfHeightFromDist(this.off.length(),this.persp.fov),fov:this.persp.fov,hiddenStoreys:[],hiddenDisciplines:[],ghost:false,...extra};
  }
  restoreView(v:SavedView3D,animate=true):boolean{
    const p=toV(v.position),t=toV(v.target);
    if(!Number.isFinite(p.x+p.y+p.z+t.x+t.y+t.z))return false;
    if(Number.isFinite(v.fov)&&v.fov>1&&v.fov<170){this.persp.fov=v.fov;this.persp.updateProjectionMatrix()}
    if(p.distanceTo(t)<1e-9){if(!(v.zoom>0))return false;p.copy(t).addScaledVector(this.off.clone().normalize(),distFromHalfHeight(v.zoom,this.persp.fov))}
    this.isOrtho=v.projection==='orthographic';this.go({position:p,target:t},animate);return true;
  }
  dispose(){
    const d=this.dom;d.removeEventListener('pointerdown',this.onDown);d.removeEventListener('pointermove',this.onMove);d.removeEventListener('pointerup',this.onUp);d.removeEventListener('pointercancel',this.onUp);
    d.removeEventListener('wheel',this.onWheel);d.removeEventListener('keydown',this.onKey);
    if(this.raf&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(this.raf);
    this.raf=0;this.anim=null;this.ptrs.clear();this.vel.az=this.vel.pol=0;this.vel.pan.set(0,0,0);
  }
}
