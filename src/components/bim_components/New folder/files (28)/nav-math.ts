import * as THREE from 'three';
type V=THREE.Vector3;
export type NamedView='Top'|'Bottom'|'Front'|'Back'|'Left'|'Right'|'SE'|'NE'|'NW'|'SW';
export interface Pose{position:V;target:V}
export const clamp=(v:number,a:number,b:number)=>Math.min(b,Math.max(a,v));
export const fin=(n:number,d=0)=>Number.isFinite(n)?n:d;
export const ease=(t:number)=>t<0.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const Z=()=>new THREE.Vector3(0,0,1);
const DIRS:Record<NamedView,[number,number,number]>={Top:[0,-1e-3,1],Bottom:[0,-1e-3,-1],Front:[0,-1,0],Back:[0,1,0],Left:[-1,0,0],Right:[1,0,0],SE:[1,-1,1],NE:[1,1,1],NW:[-1,1,1],SW:[-1,-1,1]};
export const NAMED_VIEWS=Object.keys(DIRS) as NamedView[];
export const viewDir=(n:NamedView):V=>new THREE.Vector3(...DIRS[n]).normalize();
export function faceOf(d:V):NamedView{const x=Math.abs(d.x),y=Math.abs(d.y),z=Math.abs(d.z);return z>=x&&z>=y?(d.z>=0?'Top':'Bottom'):y>=x?(d.y<0?'Front':'Back'):(d.x>0?'Right':'Left')}
export const polarOf=(o:V)=>{const l=o.length();return l>0?Math.acos(clamp(o.z/l,-1,1)):0};
export const halfHeightFromDist=(d:number,fovDeg:number)=>d*Math.tan(fovDeg*Math.PI/360);
export const distFromHalfHeight=(h:number,fovDeg:number)=>h/Math.tan(fovDeg*Math.PI/360);
export function orbit(pos:V,target:V,pivot:V,dAz:number,dPol:number,polMin=1e-4,polMax=Math.PI-1e-4):Pose{
  const o=pos.clone().sub(pivot),pol=polarOf(o),dp=clamp(pol+fin(dPol),polMin,polMax)-pol;
  const qz=new THREE.Quaternion().setFromAxisAngle(Z(),fin(dAz)),o1=o.clone().applyQuaternion(qz),ax=Z().cross(o1);
  const qp=ax.lengthSq()>1e-12?new THREE.Quaternion().setFromAxisAngle(ax.normalize(),dp):new THREE.Quaternion();
  const q=qp.multiply(qz),rot=(p:V)=>p.clone().sub(pivot).applyQuaternion(q).add(pivot);
  return{position:rot(pos),target:rot(target)};
}
export const panVec=(right:V,up:V,dx:number,dy:number):V=>right.clone().multiplyScalar(-fin(dx)).addScaledVector(up,fin(dy));
export function zoomToCursor(pos:V,target:V,p:V,s:number,ortho?:{right:V;up:V}):Pose{
  s=clamp(fin(s,1),1e-3,1e3);
  if(!ortho){const f=(v:V)=>p.clone().add(v.clone().sub(p).multiplyScalar(s));return{position:f(pos),target:f(target)}}
  const d=p.clone().sub(pos),sh=ortho.right.clone().multiplyScalar(d.dot(ortho.right)*(1-s)).addScaledVector(ortho.up,d.dot(ortho.up)*(1-s));
  return{position:pos.clone().add(sh),target:target.clone().add(sh)};
}
export function slerpPose(a:Pose,b:Pose,t:number):Pose{
  const oa=a.position.clone().sub(a.target),ob=b.position.clone().sub(b.target),la=oa.length(),lb=ob.length(),tg=a.target.clone().lerp(b.target,t);
  if(la<1e-12||lb<1e-12)return{position:a.position.clone().lerp(b.position,t),target:tg};
  const q=new THREE.Quaternion().setFromUnitVectors(oa.clone().normalize(),ob.clone().normalize()),qi=new THREE.Quaternion().slerp(q,t);
  const o=oa.normalize().applyQuaternion(qi).multiplyScalar(la+(lb-la)*t);
  return{position:tg.clone().add(o),target:tg};
}
export function slideResolve(move:V,normals:V[]):V{
  const m=move.clone();
  for(let k=0;k<2;k++)for(const n of normals){if(!Number.isFinite(n.x+n.y+n.z))continue;const d=m.dot(n);if(d<0)m.addScaledVector(n,-d)}
  return m;
}
export function closestOnAxis(c:V,n:V,o:V,d:V):number|null{
  const w=c.clone().sub(o),b=n.dot(d),dd=n.dot(w),e=d.dot(w),cc=d.lengthSq(),den=n.lengthSq()*cc-b*b;
  if(!(Math.abs(den)>1e-9))return null;
  const s=(b*e-cc*dd)/den;return Number.isFinite(s)?s:null;
}
