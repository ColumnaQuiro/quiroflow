"""Motor: posa el maniqui (FK columna + IK brazos/piernas), pinta musculos y renderiza."""
import bpy, numpy as np, math
from mathutils import Matrix, Vector
import os
R=os.environ.get('WORK','/tmp/exercise-muscle').rstrip('/')+'/'
z=np.load(R+'cuerpo.npz',allow_pickle=True)
P,Q,W,N,E=z['P'],z['Q'],z['W'],z['N'],z['E']; names=[str(n) for n in z['names']]; H=z['H'].item(); T=z['T'].item()
for d in(H,T):
    for k in d: d[k]=np.array(d[k],float)
u=lambda v: np.asarray(v,float)/np.linalg.norm(v)
def rx(a): a=math.radians(a); c,s=math.cos(a),math.sin(a); return np.array([[1,0,0],[0,c,-s],[0,s,c]])
def ry(a): a=math.radians(a); c,s=math.cos(a),math.sin(a); return np.array([[c,0,s],[0,1,0],[-s,0,c]])
def rz(a): a=math.radians(a); c,s=math.cos(a),math.sin(a); return np.array([[c,-s,0],[s,c,0],[0,0,1]])
def fr(d,ref):
    d=u(d); r=np.asarray(ref,float); r=u(r-d*(r@d)); return np.stack([d,r,np.cross(d,r)],1)
def al(d0,r0,d1,r1): return fr(d1,r1)@fr(d0,r0).T
SP=['spine05','spine04','spine03','spine02','spine01']; NK=['neck01','neck02','neck03','head']
def tronco(hip,tilt,sp,nk,prot=0.,giro=None):
    """hip: centro de caderas en mundo; tilt: giro X pelvis; sp/nk: flexion por segmento."""
    c=(H['upperleg.L']+H['upperleg.R'])/2; Rr=rx(tilt); M={}
    at=lambda R0,p0,h0,x: p0+R0@(x-h0)
    for b in('root','pelvis.L','pelvis.R'): M[b]=(Rr,hip+Rr@(H[b]-c))
    Rc=Rr; p=hip+Rr@(H['spine05']-c); prev=None
    for b,a in zip(SP,sp):
        if prev: p=at(*M[prev],H[prev],H[b])
        Rc=Rc@rx(a); M[b]=(Rc,p); prev=b
    for q in('.L','.R'):
        for b in('clavicle','shoulder01'):
            M[b+q]=(Rc,at(*M['spine01'],H['spine01'],H[b+q])+Rc@np.array([0,-prot,0]))
        M['_sh'+q]=M['shoulder01'+q][1]+Rc@(H['upperarm'+q]-H['shoulder01'+q])
    for b,a in zip(NK,nk):
        p=at(*M[prev],H[prev],H[b]); Rc=Rc@(rx(a) if np.isscalar(a) else ry(a[1])@rz(a[2])@rx(a[0])); M[b]=(Rc,p); prev=b
    return M
def ik(a,t,l1,l2,hint):
    d=t-a; D=min(np.linalg.norm(d),(l1+l2)*.9995); d=u(d); h=np.asarray(hint,float); h=u(h-d*(h@d))
    x=(l1*l1-l2*l2+D*D)/(2*D); return a+d*x+h*math.sqrt(max(l1*l1-x*x,0))
def pierna(M,q,hip,ankle,hint,fdir,fup):
    A,K,T0=H['upperleg'+q],H['lowerleg'+q],H['foot'+q]; l1,l2=np.linalg.norm(K-A),np.linalg.norm(T0-K)
    k=ik(hip,ankle,l1,l2,hint); F=np.array([0,-1,0.])
    M['upperleg'+q]=(al(K-A,F,k-hip,hint),hip)
    sd=u(ankle-k); td=u(k-hip); fl=np.asarray(hint)-0
    front=np.asarray(hint,float); front=front-sd*(front@sd)
    if np.linalg.norm(front)<.3: front=-td*-1
    M['lowerleg'+q]=(al(T0-K,F,sd,front if np.linalg.norm(front)>.3 else td),k)
    M['foot'+q]=(al([0,-1,0],[0,0,1],fdir,fup),k+u(ankle-k)*l2)
def brazo(M,q,wrist,hint,hdir,hback,suelo=True,puno=0.):
    """hint: hacia donde apunta el codo; hdir: dedos; hback: dorso de la mano."""
    A,K,T0=H['upperarm'+q],H['lowerarm'+q],H['wrist'+q]; l1,l2=np.linalg.norm(K-A),np.linalg.norm(T0-K)
    s=M['_sh'+q]; k=ik(s,wrist,l1,l2,hint); w=k+u(wrist-k)*l2
    h0=u((A+T0)/2-K)*-1  # codo en reposo
    M['upperarm'+q]=(al(K-A,h0,k-s,hint),s); RL=al(T0-K,h0,w-k,hint); M['lowerarm'+q]=(RL,k)
    f0=u(T['metacarpal3'+q]-H['metacarpal3'+q]); f0=u(np.mean([u(T['metacarpal%d'%i+q]-T0) for i in(2,3)],0))
    side=u(T['metacarpal2'+q]-T['metacarpal4'+q]) # hacia pulgar
    b0=np.cross(f0,side)*(-1 if q=='.L' else 1); b0=u(b0)
    RH=al(f0,b0,hdir,hback)
    # giro del antebrazo repartido
    D=RH@RL.T; ax=u(w-k); r=Matrix(D.tolist()).to_quaternion(); tw=2*math.atan2(np.dot(np.array(r)[1:],ax),r[0]); tw=(tw+math.pi)%(2*math.pi)-math.pi
    ESC={'palma':(.96,1.0),'dedo':(.90,1.13),'pulgar':(.88,1.10)}
    def es(Rb,d0,k): l,a=ESC[k]; d0=u(d0); return Rb@(np.eye(3)*a+(l-a)*np.outer(d0,d0))
    RS=es(RH,f0,'palma')
    M['lowerarm2'+q]=(np.array(Matrix.Rotation(tw*.65,3,Vector(ax)))@RL,k); M['wrist'+q]=(RS,w)
    for b in names:
        if b.endswith(q) and b.startswith('metacarpal'): M[b]=(RS,w+RS@(H[b]-T0))
    # dedos: apoyados planos en el suelo, pulgar separado
    hb=np.asarray(hback,float); s1=1 if q=='.L' else -1
    for f in range(1,6):
        pr=None
        for j in(1,2,3):
            b='finger%d-%d%s'%(f,j,q)
            if b not in names: continue
            d0=T[b]-H[b]; L=np.linalg.norm(d0)*.9; p=(w+RS@(H[b]-T0)) if pr is None else M[pr][1]+M[pr][0]@(H[b]-H[pr])
            base=RH@u(d0)
            if not suelo and f>1:
                jn=u(u(base)*.22+u(hdir)*.78); RJ=np.array(Vector(base).rotation_difference(Vector(jn)).to_matrix())@RH; base=jn
                if not puno: M[b]=(es(RJ,d0,'dedo'),p); pr=b; continue
                ej_=u(np.cross(base,hb)); Rp=np.array(Matrix.Rotation(math.radians(puno*(j-.25)),3,Vector(-ej_ if False else ej_)))
                if (Rp@base)@hb>base@hb: Rp=Rp.T
                Rb=Rp@RJ; M[b]=(es(Rb,d0,'dedo'),p); pr=b; continue
            if not suelo: M[b]=(es(RH,d0,'pulgar' if f==1 else 'dedo'),p); pr=b; continue
            if f==1: flat=u(hdir)*(.80+.06*j)+u(np.cross(hdir,hb))*s1*(.62-.08*j)
            else: flat=base-hb*(base@hb); flat=u(flat)*.6+u(hdir)*.4
            flat=u(flat-hb*(flat@hb)); zt=APOYO[j-1]+(.003 if f==1 else 0); dz=np.clip((zt-p[2])/L,-.55,.2)
            dr=flat*math.sqrt(1-dz*dz)+hb*dz
            if f==1: Rb=np.array(Vector(base).rotation_difference(Vector(dr)).to_matrix())@RH
            else: Rb=al(d0,b0,dr,hb)
            M[b]=(es(Rb,d0,'pulgar' if f==1 else 'dedo'),p); pr=b
APOYO=(.0145,.0108,.0088)
def sm(x,a,b): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def banda(x,a,b,s): return sm(x,a-s,a+s)*(1-sm(x,b-s,b+s))
HM={k:v for k,v in zip([str(n) for n in z['mn']],z['mh'].T)}; SURCO=z['surco']
X,Y,Z=P.T; AX=abs(X)
def musc(*ns): return sm(np.max([HM[n] for k in ns for n in HM if n.startswith(k)],0),.04,.32)
def suaviza(v,n):
    deg=np.bincount(E.ravel(),minlength=len(P))
    for _ in range(n): v=.5*v+.5*(np.bincount(E[:,0],v[E[:,1]],len(P))+np.bincount(E[:,1],v[E[:,0]],len(P)))/deg
    return v
def escena(res=(960,540),samples=32,cam=((-3.35,-1.25,1.5),(0,.07,.33),62)):
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene
    sc.render.engine='CYCLES'; sc.cycles.device='CPU'; sc.cycles.samples=samples; sc.cycles.use_denoising=True; sc.cycles.max_bounces=3; sc.cycles.use_adaptive_sampling=True; sc.cycles.adaptive_threshold=.04
    sc.render.resolution_x,sc.render.resolution_y=res; sc.render.use_persistent_data=True; sc.view_settings.view_transform='Standard'; sc.render.film_transparent=True; sc.render.image_settings.color_mode='RGBA'
    me=bpy.data.meshes.new('m'); me.from_pydata(P.tolist(),[],[list(map(int,q)) for q in Q]); me.shade_smooth(); ob=bpy.data.objects.new('m',me); sc.collection.objects.link(ob)
    for i,n in enumerate(names):
        vg=ob.vertex_groups.new(name=n)
        for v in np.nonzero(W[:,i]>.003)[0]: vg.add([int(v)],float(W[v,i]),'REPLACE')
    ar=bpy.data.armatures.new('a'); ao=bpy.data.objects.new('a',ar); sc.collection.objects.link(ao); bpy.context.view_layer.objects.active=ao
    bpy.ops.object.mode_set(mode='EDIT')
    for n in names: b=ar.edit_bones.new(n); b.head=H[n]; b.tail=H[n]+np.array([0,.03,0])
    bpy.ops.object.mode_set(mode='OBJECT'); ao.hide_render=True
    md=ob.modifiers.new('a','ARMATURE'); md.object=ao
    md=ob.modifiers.new('c','CORRECTIVE_SMOOTH'); md.iterations=6; md.factor=.5
    at=me.attributes.new('rojo','FLOAT','POINT'); me.attributes.new('surco','FLOAT','POINT').data.foreach_set('value',SURCO.astype('f'))
    for k in('fib','vientre'): me.attributes.new(k,'FLOAT','POINT').data.foreach_set('value',z[k].astype('f'))
    m=bpy.data.materials.new('piel'); m.use_nodes=True; nt=m.node_tree; bs=nt.nodes['Principled BSDF'] if 'Principled BSDF' in nt.nodes else nt.nodes.new('ShaderNodeBsdfPrincipled')
    a=nt.nodes.new('ShaderNodeAttribute'); a.attribute_name='rojo'; mx=nt.nodes.new('ShaderNodeMix'); mx.data_type='RGBA'
    mx.inputs[6].default_value=(.36,.385,.40,1); mx.inputs[7].default_value=(.78,.045,.030,1)
    nt.links.new(a.outputs['Fac'],mx.inputs[0]); sa=nt.nodes.new('ShaderNodeAttribute'); sa.attribute_name='surco'; m2=nt.nodes.new('ShaderNodeMix'); m2.data_type='RGBA'; m2.blend_type='MULTIPLY'; m2.inputs[7].default_value=(.30,.32,.34,1)
    nt.links.new(sa.outputs['Fac'],m2.inputs[0]); nt.links.new(mx.outputs[2],m2.inputs[6]); nt.links.new(m2.outputs[2],bs.inputs['Base Color']); bs.inputs['Roughness'].default_value=.42
    def nd(t,**k):
        n=nt.nodes.new(t)
        for a_,v in k.items(): setattr(n,a_,v)
        return n
    def ma(op,a_,b_=0.,c_=0.):
        n=nd('ShaderNodeMath',operation=op)
        for i,v in enumerate((a_,b_,c_)):
            if isinstance(v,(int,float)): n.inputs[i].default_value=v
            else: nt.links.new(v,n.inputs[i])
        return n.outputs[0]
    fa=nd('ShaderNodeAttribute'); fa.attribute_name='fib'; va=nd('ShaderNodeAttribute'); va.attribute_name='vientre'
    co=nd('ShaderNodeAttribute'); co.attribute_name='pos0'; nz=nd('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=45; nt.links.new(co.outputs['Vector'],nz.inputs['Vector'])
    x=ma('ADD',fa.outputs['Fac'],ma('MULTIPLY',nz.outputs['Fac'],.0035))
    fb=ma('ADD',ma('MULTIPLY',ma('SINE',ma('MULTIPLY',x,2*math.pi/.0042)),.6),ma('MULTIPLY',ma('SINE',ma('MULTIPLY',x,2*math.pi/.0019)),.4))
    fb=ma('MULTIPLY',fb,va.outputs['Fac']); bp=nd('ShaderNodeBump'); bp.inputs['Strength'].default_value=.38; bp.inputs['Distance'].default_value=.0011
    nt.links.new(fb,bp.inputs['Height']); nt.links.new(bp.outputs['Normal'],bs.inputs['Normal'])
    me.attributes.new('pos0','FLOAT_VECTOR','POINT').data.foreach_set('vector',P.astype('f').ravel())
    me.materials.append(m)
    def mat(n,c,r=.9): k=bpy.data.materials.new(n); k.use_nodes=True; b=k.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; return k
    bpy.ops.mesh.primitive_plane_add(size=60); bpy.context.object.data.materials.append(mat('suelo',(.8,.8,.8))); bpy.context.object.is_shadow_catcher=True
    w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; bg=w.node_tree.nodes.get('Background') or w.node_tree.nodes.new('ShaderNodeBackground'); bg.inputs[0].default_value=(.86,.9,.88,1); bg.inputs[1].default_value=.72
    def luz(loc,e,s):
        l=bpy.data.lights.new('l','AREA'); l.energy=e; l.size=s; o=bpy.data.objects.new('l',l); o.location=loc; o.rotation_euler=(Vector((0,0,.4))-Vector(loc)).to_track_quat('-Z','Y').to_euler(); sc.collection.objects.link(o)
    luz((-2.2,-2.2,3.2),42,2.6); luz((1.8,2.2,2.6),42,1.8); luz((-3.0,1.8,1.2),16,1.0)
    c=bpy.data.cameras.new('c'); c.lens=cam[2]; co=bpy.data.objects.new('c',c); co.location=cam[0]; co.rotation_euler=(Vector(cam[1])-Vector(cam[0])).to_track_quat('-Z','Y').to_euler(); sc.collection.objects.link(co); sc.camera=co
    return sc,ob,ao
def aplica(ob,ao,M,rojo):
    for n in names:
        if n not in M: raise KeyError(n)
        R0,p=M[n]; pb=ao.pose.bones[n]; rest=pb.bone.matrix_local
        G=Matrix.Translation(Vector(p))@Matrix(R0.tolist()).to_4x4()@Matrix.Translation(-Vector(H[n])); pb.matrix_basis=rest.inverted()@G@rest
    ob.data.attributes['rojo'].data.foreach_set('value',np.clip(rojo,0,1).astype('f')); ob.data.update_tag()

def lbs(M):
    """malla posada (aprox. lineal) para comprobar contactos"""
    O=np.zeros_like(P)
    for i,n in enumerate(names):
        k=W[:,i]>.003; R0,p=M[n]; O[k]+=W[k,i,None]*((P[k]-H[n])@R0.T+p)
    return O/np.maximum((W*(W>.003)).sum(1),1e-9)[:,None]
LT=np.linalg.norm(H['lowerleg.L']-H['upperleg.L']); LL=np.linalg.norm(H['foot.L']-H['lowerleg.L']); LB=np.linalg.norm(H['lowerarm.L']-H['upperarm.L']); LF=np.linalg.norm(H['wrist.L']-H['lowerarm.L'])
def cadera(M,q,hip): return hip+M['root'][0]@(H['upperleg'+q]-(H['upperleg.L']+H['upperleg.R'])/2)
def pie(M,q,hj,ankle,hint,fdir=None,fup=None):
    """pierna con el pie neutro si no se indica direccion"""
    k=ik(hj,ankle,LT,LL,hint); s=u(ankle-k); fr_=np.asarray(hint,float); fr_=u(fr_-s*(fr_@s)); pierna(M,q,hj,ankle,hint,fr_*.9+s*.45 if fdir is None else fdir,-s*.9+fr_*.45 if fup is None else fup)
def de_pie(M,hip,pies=None):
    """piernas de pie: pies={'.L':(x,y,talon)}"""
    for q,s in(('.L',1),('.R',-1)):
        x,y,t=(pies or {}).get(q,(s*.13,0,0)); a=np.array([x,y,H['foot.L'][2]+t]); pi_=math.asin(min(.9,t/.16)) if t>0 else 0
        pie(M,q,cadera(M,q,hip),a,[s*.12,-1,0],[s*.12,-math.cos(pi_),-math.sin(pi_)],[0,-math.sin(pi_),math.cos(pi_)])
CH=(H['upperleg.L']+H['upperleg.R'])/2
def color(n,c,r=.6,alfa=1.):
    k=bpy.data.materials.new(n); k.use_nodes=True; b=k.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; b.inputs['Alpha'].default_value=alfa; return k
def caja(c,d,m_,bis=.008):
    bpy.ops.mesh.primitive_cube_add(size=1,location=c); o=bpy.context.object; o.scale=d; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); md=o.modifiers.new('b','BEVEL'); md.width=bis; md.segments=3; o.data.materials.append(m_); return o
def tubo(pts,r,m_):
    cu=bpy.data.curves.new('t','CURVE'); cu.dimensions='3D'; cu.bevel_depth=r; cu.bevel_resolution=4; sp=cu.splines.new('POLY'); sp.points.add(len(pts)-1); o=bpy.data.objects.new('t',cu); bpy.context.collection.objects.link(o); cu.materials.append(m_); mueve(o,pts); return o
def mueve(o,pts):
    for a,b in zip(o.data.splines[0].points,pts): a.co=(*b,1)
