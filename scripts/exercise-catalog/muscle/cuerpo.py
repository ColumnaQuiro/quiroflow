"""Construye el maniqui: malla unica sin cara + pesos + mascaras musculares. Base: MakeHuman (CC0)."""
import bpy, json, numpy as np
from mathutils.kdtree import KDTree
import os
D=os.environ['MAKEHUMAN_DATA'].rstrip('/')+'/'
R=os.environ.get('WORK','/tmp/exercise-muscle').rstrip('/')+'/'; os.makedirs(R,exist_ok=True)
def OJOS(J): return [np.array([s*abs(J['eye.L____head'][0]),J['eye.L____head'][1],J['eye.L____head'][2]]) for s in(1,-1)]
def build(out=R+'cuerpo.npz'):
    V=[];F=[];g=''
    for l in open(D+'3dobjs/base.obj'):
        if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
        elif l.startswith('g '): g=l.split()[1]
        elif l.startswith('f ') and g=='body': F.append([int(t.split('/')[0])-1 for t in l.split()[1:]])
    V=np.array(V)
    def tgt(p,w):
        for l in open(D+'targets/'+p+'.target'):
            t=l.split()
            if len(t)==4 and t[0].isdigit(): V[int(t[0])]+=w*np.array([float(x) for x in t[1:]])
    tgt('macrodetails/caucasian-male-young',1)
    tgt('macrodetails/universal-male-young-maxmuscle-averageweight',1.0)
    tgt('torso/torso-vshape-incr',.3); tgt('torso/torso-muscle-dorsi-incr',.5); tgt('torso/torso-muscle-pectoral-incr',.4)
    s=json.load(open(D+'rigs/default.mhskel')); w=json.load(open(D+'rigs/default_weights.mhw'))['weights']
    conv=lambda P: np.stack([P[...,0],-P[...,2],P[...,1]],-1)*.1
    J={k:conv(V[v].mean(0)) for k,v in s['joints'].items()}
    V=conv(V); zmin=V[[i for f in F for i in f],2].min(); V[:,2]-=zmin
    for k in J: J[k][2]-=zmin
    def simp(b):
        for a in('upperarm','lowerarm','upperleg','lowerleg'):
            if b.startswith('lowerarm02'): return 'lowerarm2'+b[-2:]
            if b.startswith(a): return a+b[-2:]
        if b.startswith('breast'): return 'spine02'
        if b.startswith('toe'): return 'foot'+b[-2:]
        if b.startswith(('finger','metacarpal')): return b
        keep=('clavicle','shoulder01','spine','neck','pelvis','root','foot','wrist','head')
        return b if b.startswith(keep) else 'head'
    names=sorted({simp(b) for b in w}); ix={n:i for i,n in enumerate(names)}
    W=np.zeros((len(V),len(names)))
    for b,l in w.items():
        for i,x in l: W[i,ix[simp(b)]]+=x
    W/=np.maximum(W.sum(1,keepdims=True),1e-9)
    H={};T={}
    for b in s['bones']:
        n=simp(b); h,t=J[s['bones'][b]['head']],J[s['bones'][b]['tail']]
        if n==b: H[n],T[n]=h,t
        elif b[:-2].endswith('01') and n!='head': H[n]=h
        elif b[:-2].endswith('02') and n.split('.')[0] in('upperarm','lowerarm','upperleg','lowerleg'): T[n]=t
    for q in('.L','.R'): T['lowerarm'+q]=T['lowerarm2'+q]=J['lowerarm02'+q+'____tail']; H['lowerarm2'+q]=H['lowerarm'+q]
    H['head'],T['head']=J['neck03____tail'],J['head____tail']
    used=np.array(sorted({i for f in F for i in f})); hw=W[:,ix['head']]
    # cabeza propia: volumen de nariz, cejas, mandibula y orejas; ojos y boca cerrados y suavizados
    u=used.tolist(); m={i:k for k,i in enumerate(u)}
    me=bpy.data.meshes.new('b'); me.from_pydata(V[u].tolist(),[],[[m[i] for i in f] for f in F]); ob=bpy.data.objects.new('b',me); bpy.context.collection.objects.link(ob)
    eyes=[np.array(H0) for H0 in OJOS(J)]
    objs=[ob]
    for e in eyes:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=40,ring_count=24,radius=.0155,location=tuple(e+np.array([0,.0005,0]))); objs.append(bpy.context.object)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active=ob; bpy.ops.object.join()
    md=ob.modifiers.new('r','REMESH'); md.mode='VOXEL'; md.voxel_size=.0034; bpy.ops.object.modifier_apply(modifier='r')
    md=ob.modifiers.new('s','SMOOTH'); md.factor=.5; md.iterations=2; bpy.ops.object.modifier_apply(modifier='s')
    # quitar cavidades internas: quedarse con la isla mayor
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='LOOSE'); bpy.ops.object.mode_set(mode='OBJECT')
    isl=sorted([o for o in bpy.data.objects if o.type=='MESH'],key=lambda o:-len(o.data.vertices)); ob=isl[0]; [bpy.data.objects.remove(o) for o in isl[1:]]
    bpy.context.view_layer.objects.active=ob; ob.select_set(True)
    ec=(eyes[0]+eyes[1])/2; boca=np.array([0,V[used][(hw[used]>.9)][:,1].min()+.018,ec[2]-.068])
    def zona(nom,f,it):
        vg=ob.vertex_groups.new(name=nom)
        for v in ob.data.vertices:
            k=f(np.array(v.co))
            if k>0: vg.add([v.index],float(min(1,k)),'REPLACE')
        md=ob.modifiers.new(nom,'SMOOTH'); md.factor=.6; md.iterations=it; md.vertex_group=nom; bpy.ops.object.modifier_apply(modifier=nom)
    el=lambda p,c0,r: 2*(1-np.linalg.norm((p-c0)/np.array(r)))
    zona('ojos',lambda p: max(el(p,e+np.array([0,-.012,0]),(.027,.03,.019)) for e in eyes),70)
    zona('boca',lambda p: el(p,boca,(.040,.04,.024)),80)
    zona('cara',lambda p: min(1,(p[2]-(ec[2]-.115))/.02) if abs(p[0])<.11 else 0,7)
    print('ojos',eyes,'boca',boca)
    P=np.array([v.co for v in ob.data.vertices]); Q=[list(p.vertices) for p in ob.data.polygons]
    kd=KDTree(len(used)); [kd.insert(V[i],k) for k,i in enumerate(used)]; kd.balance()
    W2=np.zeros((len(P),len(names)))
    for a,p in enumerate(P):
        for _,k,d in kd.find_n(p,6): W2[a]+=W[used[k]]/(d+1e-4)
    W2/=W2.sum(1,keepdims=True)
    # suavizar pesos por vecindad
    E=np.array([(q[i],q[(i+1)%len(q)]) for q in Q for i in range(len(q))])
    deg=np.bincount(E[:,0],minlength=len(P))+np.bincount(E[:,1],minlength=len(P))
    for _ in range(20):
        A=np.zeros_like(W2); np.add.at(A,E[:,0],W2[E[:,1]]); np.add.at(A,E[:,1],W2[E[:,0]]); W2=.5*W2+.5*A/deg[:,None]
    W2/=W2.sum(1,keepdims=True)
    N=np.array([v.normal for v in ob.data.vertices])
    np.savez_compressed(out,P=P,Q=np.array(Q,dtype=object),W=W2,N=N,E=E,names=names,H=H,T=T)
    return
    print('verts',len(P),'bones',len(names)); 
    for k in H:
        if 'finger' not in k and not k.endswith('.R'): print(k,np.round(H[k],3),np.round(T[k],3))
if __name__=='__main__':
    bpy.ops.wm.read_factory_settings(use_empty=True); build()
