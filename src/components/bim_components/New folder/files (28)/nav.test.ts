import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import type {Vec3} from './bim-contract';
import {orbit,zoomToCursor,halfHeightFromDist,viewDir,slideResolve,NAMED_VIEWS} from './nav-math';
import {NavigationController} from './nav-controller';
import {WalkthroughController} from './walkthrough';
import {SectionBox} from './section-box';
const V=(x:number,y:number,z:number)=>new THREE.Vector3(x,y,z);
const dom=()=>({addEventListener(){},removeEventListener(){},getBoundingClientRect:()=>({left:0,top:0,width:800,height:600}),tabIndex:-1,style:{}}) as unknown as HTMLElement;
const bounds={min:{x:-10,y:-10,z:0},max:{x:10,y:10,z:6}};
const mkNav=(pick?:()=>Vec3)=>{const cam=new THREE.PerspectiveCamera(50,800/600,0.1,1000);cam.position.set(15,-15,10);return{cam,nav:new NavigationController(cam,dom(),{getBounds:()=>bounds,onChange(){},pickPoint:pick})}};
const ndcOf=(pos:THREE.Vector3,tg:THREE.Vector3,p:THREE.Vector3)=>{const c=new THREE.PerspectiveCamera(50,4/3,0.1,1000);c.up.set(0,0,1);c.position.copy(pos);c.lookAt(tg);c.updateMatrixWorld();return p.clone().project(c)};
const dirOf=(nav:NavigationController)=>{const t=nav.target,p=nav.camera.position;return V(p.x-t.x,p.y-t.y,p.z-t.z).normalize()};
type Hit={distance:number;normal:Vec3};
const mock=(wallX:number|null,slab:{x0:number;top:number}|null)=>(o:Vec3,d:Vec3,max:number):Hit|null=>{
  const hits:Hit[]=[];
  if(wallX!==null&&d.x>1e-9&&o.x<wallX)hits.push({distance:(wallX-o.x)/d.x,normal:{x:-1,y:0,z:0}});
  if(d.z<-1e-9){const top=slab&&o.x>=slab.x0?slab.top:0;if(o.z>=top)hits.push({distance:(o.z-top)/-d.z,normal:{x:0,y:0,z:1}})}
  return hits.filter(h=>h.distance<=max).sort((a,b)=>a.distance-b.distance)[0]??null;
};
const walk=(rc:ReturnType<typeof mock>,frames:number)=>{
  const w=new WalkthroughController(new THREE.PerspectiveCamera(70,1,0.1,100),dom(),{raycast:rc,onChange(){}});
  w.enable({x:0,y:0,z:0},0);w.setMove(0,1);for(let i=0;i<frames;i++)w.update(1000/60);return w.getPosition();
};
describe('nav-math',()=>{
  it('orbit preserves distance',()=>{
    const pos=V(5,-5,4),tg=V(0,0,1),pv=V(1,1,0),r=orbit(pos,tg,pv,0.7,-0.4);
    expect(r.position.distanceTo(pv)).toBeCloseTo(pos.distanceTo(pv),9);
    expect(r.position.distanceTo(r.target)).toBeCloseTo(pos.distanceTo(tg),9);
  });
  it('zoom to cursor keeps point fixed on screen',()=>{
    const pos=V(8,-6,5),tg=V(0,0,1),p=V(2,1,1.5),a=ndcOf(pos,tg,p),r=zoomToCursor(pos,tg,p,0.5),b=ndcOf(r.position,r.target,p);
    expect(b.x).toBeCloseTo(a.x,9);expect(b.y).toBeCloseTo(a.y,9);
    expect(r.position.distanceTo(r.target)).toBeCloseTo(pos.distanceTo(tg)*0.5,9);
  });
  it('slide removes into-wall component',()=>{
    const m=slideResolve(V(1,1,0),[V(-1,0,0)]);expect(m.x).toBeCloseTo(0);expect(m.y).toBeCloseTo(1);
  });
});
describe('NavigationController',()=>{
  it('controller zoomAt keeps picked point fixed',()=>{
    const p=V(2,1,1.5),{cam,nav}=mkNav(()=>({x:p.x,y:p.y,z:p.z})),a=p.clone().project(cam);
    nav.zoomAt(0.6,500,200);const b=p.clone().project(nav.camera);
    expect(b.x).toBeCloseTo(a.x,8);expect(b.y).toBeCloseTo(a.y,8);
  });
  it('ortho/persp switch preserves visible height at target',()=>{
    const {cam,nav}=mkNav(),d=cam.position.distanceTo(V(nav.target.x,nav.target.y,nav.target.z)),h=halfHeightFromDist(d,cam.fov);
    nav.setProjection('orthographic');const o=nav.camera as THREE.OrthographicCamera;
    expect((o.top-o.bottom)/2).toBeCloseTo(h,9);expect(o.right).toBeCloseTo(h*800/600,9);
    nav.toggleProjection();expect(nav.projection).toBe('perspective');
  });
  it('named views give expected directions',()=>{
    const {nav}=mkNav();
    for(const n of NAMED_VIEWS){nav.setView(n,true);nav.update(500);expect(dirOf(nav).distanceTo(viewDir(n))).toBeLessThan(1e-6)}
    nav.setView('Front',false);expect(dirOf(nav).y).toBeCloseTo(-1,9);expect(nav.currentFace().face).toBe('Front');
    nav.setView('Top',false);expect(nav.currentFace().face).toBe('Top');expect(dirOf(nav).z).toBeGreaterThan(0.999);
  });
  it('saveView/restoreView round-trips',()=>{
    const {nav}=mkNav(),v=nav.saveView('My View');nav.setView('Back',false);nav.setProjection('orthographic');
    expect(nav.restoreView(v,false)).toBe(true);const w=nav.saveView('My View');
    expect(w.projection).toBe('perspective');
    for(const k of ['position','target'] as const)for(const c of ['x','y','z'] as const)expect(w[k][c]).toBeCloseTo(v[k][c],9);
    expect(w.fov).toBe(v.fov);
  });
});
describe('walkthrough',()=>{
  it('cannot pass through a wall',()=>{const p=walk(mock(5,null),900);expect(p.x).toBeLessThanOrEqual(4.7+1e-6);expect(p.x).toBeGreaterThan(4.5)});
  it('steps up 0.25 m',()=>{const p=walk(mock(null,{x0:3,top:0.25}),400);expect(p.x).toBeGreaterThan(3);expect(p.z).toBeCloseTo(0.25,6)});
});
describe('SectionBox',()=>{
  it('planes cull outside points and invert flips',()=>{
    const sb=new SectionBox(null,{getCamera:()=>new THREE.PerspectiveCamera(),onChange(){}});
    sb.setBox({min:{x:0,y:0,z:0},max:{x:2,y:2,z:2}});sb.enable();
    const ins={x:1,y:1,z:1},out=[{x:3,y:1,z:1},{x:1,y:-1,z:1},{x:1,y:1,z:5}];
    expect(sb.getPlanes()).toHaveLength(6);expect(sb.isClipped(ins)).toBe(false);for(const o of out)expect(sb.isClipped(o)).toBe(true);
    sb.invert();expect(sb.isClipped(ins)).toBe(true);for(const o of out)expect(sb.isClipped(o)).toBe(false);
    sb.fitToStorey(1,3);expect(sb.getState().box.max.z).toBe(4);sb.dispose();
  });
});
