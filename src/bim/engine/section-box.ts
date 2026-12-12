import * as THREE from 'three';
import type {Box3 as CBox3,Vec3} from './bim-contract';
import {closestOnAxis,fin} from './nav-math';
export interface SectionBoxState{enabled:boolean;inverted:boolean;box:CBox3}
export interface SectionBoxOptions{getCamera:()=>THREE.Camera;onChange:()=>void;onDragging?:(d:boolean)=>void;minSize?:number}
const V3=THREE.Vector3,P=(v:THREE.Vector3):Vec3=>({x:v.x,y:v.y,z:v.z});
const okV=(v:Vec3)=>Number.isFinite(v.x+v.y+v.z);
export class SectionBox{
  readonly helper=new THREE.Group();
  private box=new THREE.Box3(new V3(-1,-1,-1),new V3(1,1,1));private on=false;private inv=false;
  private planes=Array.from({length:6},()=>new THREE.Plane());
  private handles:THREE.Mesh[];private frameLines:THREE.LineSegments;private hover=-1;
  private drag:{f:number;c0:THREE.Vector3;n:THREE.Vector3;s0:number;e0:number}|null=null;
  constructor(private dom:HTMLElement|null,private o:SectionBoxOptions){
    const bg=new THREE.BoxGeometry(1,1,1);
    this.frameLines=new THREE.LineSegments(new THREE.EdgesGeometry(bg),new THREE.LineBasicMaterial({color:0x2f80ed,depthTest:false}));
    this.frameLines.renderOrder=998;this.helper.add(this.frameLines);
    this.handles=Array.from({length:6},(_,i)=>{const m=new THREE.Mesh(bg,new THREE.MeshBasicMaterial({color:0x2f80ed,depthTest:false}));m.renderOrder=999;m.userData.face=i;this.helper.add(m);return m});
    this.sync(false);
    if(dom){dom.addEventListener('pointerdown',this.onDown,{capture:true});dom.addEventListener('pointermove',this.onMove);dom.addEventListener('pointerup',this.onUp);dom.addEventListener('pointercancel',this.onUp)}
  }
  private static axis(i:number){return{a:i>>1,s:i&1?-1:1}}
  private sync(notify=true){
    const c=this.box.getCenter(new V3()),sz=this.box.getSize(new V3()),hs=Math.max(0.15,sz.length()*0.03);
    this.frameLines.position.copy(c);this.frameLines.scale.set(Math.max(sz.x,1e-6),Math.max(sz.y,1e-6),Math.max(sz.z,1e-6));
    this.planes.forEach((pl,i)=>{
      const {a,s}=SectionBox.axis(i),n=new V3().setComponent(a,-s),edge=s>0?this.box.max.getComponent(a):this.box.min.getComponent(a);
      pl.set(n,s*edge);if(this.inv)pl.negate();
      const h=this.handles[i];h.position.copy(c).setComponent(a,edge);
      h.scale.setScalar(hs*1.5).setComponent(a,hs*0.3);
      (h.material as THREE.MeshBasicMaterial).color.setHex(i===this.hover||this.drag?.f===i?0xffa500:0x2f80ed);
    });
    this.helper.visible=this.on;if(notify)this.o.onChange();
  }
  setBox(b:CBox3):boolean{
    if(!okV(b.min)||!okV(b.max))return false;
    this.box.set(new V3(Math.min(b.min.x,b.max.x),Math.min(b.min.y,b.max.y),Math.min(b.min.z,b.max.z)),new V3(Math.max(b.min.x,b.max.x),Math.max(b.min.y,b.max.y),Math.max(b.min.z,b.max.z)));
    this.sync();return true;
  }
  fitToBounds(b:CBox3){return this.setBox(b)}
  fitToStorey(elevation:number,height:number):boolean{
    if(!Number.isFinite(elevation)||!(height>0)||!Number.isFinite(height))return false;
    return this.setBox({min:{x:this.box.min.x,y:this.box.min.y,z:elevation},max:{x:this.box.max.x,y:this.box.max.y,z:elevation+height}});
  }
  enable(){this.on=true;this.sync()}
  disable(){this.on=false;this.hover=-1;this.sync()}
  invert(v?:boolean){this.inv=v??!this.inv;this.sync()}
  get enabled(){return this.on}
  get inverted(){return this.inv}
  get clipIntersection(){return this.inv}
  getPlanes():THREE.Plane[]{return this.on?this.planes.map(p=>p.clone()):[]}
  isClipped(p:Vec3):boolean{
    if(!this.on)return false;const v=new V3(p.x,p.y,p.z),d=this.planes.map(pl=>pl.distanceToPoint(v)<0);
    return this.inv?d.every(Boolean):d.some(Boolean);
  }
  getState():SectionBoxState{return{enabled:this.on,inverted:this.inv,box:{min:P(this.box.min),max:P(this.box.max)}}}
  setState(s:SectionBoxState):boolean{
    if(!s||!s.box||!okV(s.box.min)||!okV(s.box.max))return false;
    this.on=!!s.enabled;this.inv=!!s.inverted;return this.setBox(s.box);
  }
  private ray(e:PointerEvent){
    const r=this.dom!.getBoundingClientRect(),rc=new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((e.clientX-r.left)/(r.width||1))*2-1,-((e.clientY-r.top)/(r.height||1))*2+1),this.o.getCamera());return rc;
  }
  private pick(rc:THREE.Raycaster){
    if(!this.on)return -1;this.helper.updateMatrixWorld(true);
    const h=rc.intersectObjects(this.handles,false)[0];return h?Number(h.object.userData.face):-1;
  }
  private onDown=(e:PointerEvent)=>{
    if(e.pointerType==='mouse'&&e.button!==0)return;
    const rc=this.ray(e),f=this.pick(rc);if(f<0)return;
    const {a,s}=SectionBox.axis(f),n=new V3().setComponent(a,s),c0=this.handles[f].position.clone(),s0=closestOnAxis(c0,n,rc.ray.origin,rc.ray.direction);
    if(s0===null)return;
    e.stopImmediatePropagation();e.preventDefault();try{this.dom!.setPointerCapture?.(e.pointerId)}catch{/* unsupported */}
    this.drag={f,c0,n,s0,e0:s>0?this.box.max.getComponent(a):this.box.min.getComponent(a)};this.o.onDragging?.(true);this.sync();
  };
  private onMove=(e:PointerEvent)=>{
    const rc=this.ray(e);
    if(!this.drag){const f=this.pick(rc);if(f!==this.hover){this.hover=f;this.sync(false)}return}
    const d=this.drag,s=closestOnAxis(d.c0,d.n,rc.ray.origin,rc.ray.direction);if(s===null)return;
    const {a,s:sg}=SectionBox.axis(d.f),ms=this.o.minSize??0.05,v=d.e0+sg*fin(s-d.s0);
    if(sg>0)this.box.max.setComponent(a,Math.max(v,this.box.min.getComponent(a)+ms));else this.box.min.setComponent(a,Math.min(v,this.box.max.getComponent(a)-ms));
    this.sync();
  };
  private onUp=(e:PointerEvent)=>{
    if(!this.drag)return;this.drag=null;try{this.dom!.releasePointerCapture?.(e.pointerId)}catch{/* not captured */}
    this.o.onDragging?.(false);this.sync(false);
  };
  dispose(){
    const d=this.dom;if(d){d.removeEventListener('pointerdown',this.onDown,{capture:true});d.removeEventListener('pointermove',this.onMove);d.removeEventListener('pointerup',this.onUp);d.removeEventListener('pointercancel',this.onUp)}
    this.frameLines.geometry.dispose();(this.frameLines.material as THREE.Material).dispose();
    this.handles[0].geometry.dispose();this.handles.forEach(h=>(h.material as THREE.Material).dispose());this.helper.clear();this.drag=null;
  }
}
