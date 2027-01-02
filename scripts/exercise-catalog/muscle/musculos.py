"""Esculpe musculos sobre la malla en reposo. Cada musculo = haces (polilineas pegadas a la superficie)."""
import bpy, numpy as np, math
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import os
F_=os.environ.get('WORK','/tmp/exercise-muscle').rstrip('/')+'/cuerpo.npz'
z=dict(np.load(F_,allow_pickle=True)); z.setdefault('P0',z['P']); z['P']=z['P0']; P,Q,N,E=z['P'],z['Q'],z['N'],z['E']; H,T=z['H'].item(),z['T'].item()
bv=BVHTree.FromPolygons(P.tolist(),[list(map(int,q)) for q in Q]); u=lambda v:v/np.linalg.norm(v)
B={'ua':('upperarm','lowerarm'),'fa':('lowerarm','wrist'),'ul':('upperleg','lowerleg'),'ll':('lowerleg','foot')}
def pt(s):
    k=s[0]
    if k in 'FB':
        d=1 if k=='F' else -1; r=bv.ray_cast(Vector((s[1],-d,s[2])),Vector((0,d,0)))
    elif k=='C':
        a=math.radians(s[2]); zz=np.array([.93,1.1,1.3,1.45,1.6]); yy=np.interp(s[1],zz,[-.0,-.02,-.03,-.01,-.03])
        r=bv.ray_cast(Vector((0,yy,s[1])),Vector((math.sin(a),-math.cos(a),0)))
    else:
        a0=np.array(H[B[k][0]+'.L'],float); a1=np.array(H[B[k][1]+'.L'],float); d=u(a1-a0); fr=np.array([0,-1,0.]); fr=u(fr-d*(fr@d)); la=np.cross(d,fr)
        if (la[2] if k in('ua','fa') else la[0])<0: la=-la
        a=math.radians(s[2]); r=bv.ray_cast(Vector(a0+(a1-a0)*s[1]),Vector(fr*math.cos(a)+la*math.sin(a)))
    if r[0] is None: raise ValueError(s)
    return np.array(r[0])
M=[] # nombre, puntos, semiancho, relieve
def m(n,w,a,*p): M.append((n,p,w*(1.34 if n.startswith(('oblicuo','dorsal','gluteo','deltoides','vasto','recto_f','isquio','gemelo','trapecio','romb','infra','redondo')) else 1.2),a))
# torso delante
for i,(z0,t,zm) in enumerate([(1.425,.30,1.415),(1.385,.27,1.385),(1.345,.22,1.35),(1.305,.17,1.325)]): m(f'pectoral{i}',.034,.9,('F',.012 if i else .04,z0),('F',.09,zm-.003*i),('ua',t,-15))
for i,(a,w) in enumerate([(1.235,.029),(1.180,.027),(1.127,.027)]): m(f'recto{i}',w,.9,('F',.026,a),('F',.050,a+.003))
m('recto3',.034,.8,('F',.034,1.085),('F',.030,1.02),('F',.016,.945))
for i,(za,aa,zb,ab) in enumerate([(1.225,88,1.13,47),(1.185,100,1.075,50),(1.14,112,1.03,54),(1.085,118,.995,62)]): m(f'oblicuo{i}',.027,.6,('C',za,aa),('C',(za+zb)/2,(aa+ab)/2),('C',zb,ab))
for i,a in enumerate((1.285,1.255,1.225)): m(f'serrato{i}',.014,.7,('C',a+.012,82),('C',a-.008,58))
# espalda
m('erector_l',.030,1.0,('B',.030,.965),('B',.036,1.06),('B',.036,1.25)); m('erector_t',.022,.7,('B',.036,1.06),('B',.030,1.28),('B',.026,1.42))
for i,(x,a,b,c,d) in enumerate([(.055,1.07,1.17,138,1.27),(.060,1.13,1.215,142,1.30),(.062,1.19,1.26,146,1.325)]): m(f'dorsal{i}',.030,.7,('B',x,a),('C',b,c),('C',d,122))
m('trapecio_s',.028,.8,('B',.022,1.50),('B',.075,1.462),('B',.135,1.445)); m('trapecio_c',.020,.6,('C',1.545,135),('C',1.487,118),('C',1.458,104)); m('trapecio_m',.022,.6,('B',.022,1.425),('B',.125,1.420)); m('trapecio_i',.022,.6,('B',.014,1.24),('B',.055,1.33),('B',.095,1.395))
m('romboides',.020,.4,('B',.040,1.375),('B',.080,1.335)); m('infraespinoso',.026,.7,('B',.090,1.345),('B',.155,1.375)); m('redondo',.018,.7,('B',.100,1.295),('B',.165,1.345))
# hombro y brazo
m('deltoides_a',.027,1,('ua',-.10,30),('ua',.2,38),('ua',.52,72)); m('deltoides_l',.027,1,('ua',-.12,90),('ua',.2,88),('ua',.54,86)); m('deltoides_p',.027,1,('ua',-.10,142),('ua',.2,138),('ua',.52,102))
m('biceps0',.022,1,('ua',.28,18),('ua',.6,14),('ua',.93,5)); m('biceps1',.022,1,('ua',.28,-28),('ua',.6,-26),('ua',.93,-8))
m('braquial',.015,.6,('ua',.55,62),('ua',.95,45)); m('triceps_l',.024,1,('ua',.25,-150),('ua',.5,-155),('ua',.80,-175)); m('triceps_x',.024,1,('ua',.28,138),('ua',.5,145),('ua',.80,168))
for i in range(7): m(f'antebrazo{i}',.016,.7,('fa',.04,i*51),('fa',.35,i*51+10),('fa',.82,i*51+22))
# cadera y pierna
for i,(a,b,c,d) in enumerate([(.045,1.005,.14,128),(.035,.960,.20,140),(.035,.915,.24,158)]): m(f'gluteo_mayor{i}',.036,.7,('B',a,b),('B',.095,b-.045),('ul',c,d))
m('gluteo_medio',.034,.7,('C',1.005,112),('ul',.03,98)); m('tensor',.018,.6,('C',.985,68),('ul',.22,70))
m('recto_femoral',.030,1,('ul',.10,18),('ul',.45,8),('ul',.84,2)); m('vasto_l',.033,1,('ul',.15,62),('ul',.5,52),('ul',.90,42)); m('vasto_m',.028,1,('ul',.48,-32),('ul',.75,-42),('ul',.94,-32))
m('sartorio',.012,.5,('ul',.03,40),('ul',.28,-28),('ul',.60,-72),('ul',.95,-100)); m('aductor0',.028,.7,('ul',.14,-62),('ul',.48,-72)); m('aductor1',.030,.7,('ul',.14,-105),('ul',.58,-104))
m('isquio_l',.030,1,('ul',.24,152),('ul',.6,148),('ul',.97,128)); m('isquio_m',.030,1,('ul',.24,-162),('ul',.6,-160),('ul',.97,-135)); m('cintilla',.016,.4,('ul',.2,98),('ul',.92,84))
m('gemelo_m',.031,1,('ll',.03,-158),('ll',.24,-148),('ll',.46,-160)); m('gemelo_l',.029,1,('ll',.03,158),('ll',.22,148),('ll',.42,160))
m('soleo0',.017,.7,('ll',.30,112),('ll',.72,148)); m('soleo1',.017,.7,('ll',.30,-112),('ll',.72,-148)); m('tibial',.017,.8,('ll',.07,32),('ll',.4,28),('ll',.80,5)); m('peroneo',.014,.6,('ll',.08,82),('ll',.78,100)); m('aquiles',.009,.6,('ll',.58,180),('ll',.92,180))
m('ecom',.013,.8,('C',1.575,105),('C',1.52,60),('F',.022,1.452)); m('largo_cuello',.014,.45,('C',1.512,16),('F',.014,1.462)); m('escaleno_a',.017,.6,('C',1.555,80),('C',1.475,64)); m('escaleno_p',.017,.6,('C',1.555,103),('C',1.480,93))
def campo(pts,w,tp=.55):
    K=np.array([pt(s) for s in pts]); D=[]
    for a,b in zip(K[:-1],K[1:]):
        for t in np.linspace(0,1,24,endpoint=False): D.append(a+(b-a)*t)
    D=np.array(D+[K[-1]]); TG=np.gradient(D,axis=0); TG/=np.linalg.norm(TG,axis=1)[:,None]; S=[];NN=[]
    for d in D: c,n,_,_=bv.find_nearest(Vector(d)); S.append(c); NN.append(n)
    S,NN=np.array(S),np.array(NN); h=np.zeros(len(P)); fb=np.zeros(len(P)); LA=np.cross(TG,NN); mir=np.array([-1,1,1])
    for sg in(1,-1):
        X=P*(mir if sg<0 else 1); NX=N*(mir if sg<0 else 1); near=np.nonzero(((X>S.min(0)-w*1.1)&(X<S.max(0)+w*1.1)).all(1))[0]
        dd=np.linalg.norm(X[near,None]-S[None],axis=2); k=dd.argmin(1); t=k/(len(S)-1); wt=w*(tp+(1-tp)*np.sin(np.pi*np.clip(t,.0,1))**.7)
        lat=((X[near]-S[k])*LA[k]).sum(1)/(wt/w)
        v=np.clip(1-(dd.min(1)/wt)**2,0,1)*np.clip(((NX[near]*NN[k]).sum(1)-.1)/.4,0,1); fd=np.clip(np.minimum(t,1-t)/.30,0,1); v=v*(1 if tp>.9 else .0+1.0*fd*fd*(3-2*fd)); q_=v>h[near]; h[near]=np.where(q_,v,h[near]); fb[near]=np.where(q_,lat,fb[near])
    return h,fb
CC=[campo(p,w,.97 if n in('recto0','recto1','recto2') else .55) for n,p,w,_ in M]; HH=np.stack([c[0] for c in CC],1); FB=np.stack([c[1] for c in CC],1); A=np.array([a for *_,a in M]); WW=np.array([w for _,_,w,_ in M])
deg=np.bincount(E.ravel(),minlength=len(P))
def suav(v,n):
    for _ in range(n): v=.5*v+.5*(np.bincount(E[:,0],v[E[:,1]],len(P))+np.bincount(E[:,1],v[E[:,0]],len(P)))/deg
    return v
GR={}
for i,(n,*_) in enumerate(M): GR.setdefault((n.rstrip('0123456789').split('_')[0]) if n[:3] in('pec','obl','dor','ant','adu') or n.startswith(('gluteo_mayor','deltoides','trapecio')) else n,[]).append(i)
rel=np.max([(1-np.prod(1-HH[:,g]**.8,1))**.6*A[g[0]]*(WW[g[0]]/.03)**.5 for g in GR.values()],0); cue=np.clip((1.53-P[:,2])/.05,0,1)*.75+.25; rel=suav(rel,5)*np.where((abs(P[:,0])<.09)&(P[:,2]>1.42),cue,1); amp=.0074
base=suav(rel,260); P2=P+N*(amp*(rel-base*.5))[:,None]
# cavidad: lo hundido respecto al entorno
z['P']=P2; z['surco']=np.clip((suav(rel,30)-rel)*2.5,0,1)
best=(HH*A).argmax(1); own=np.zeros_like(HH); own[np.arange(len(P)),best]=HH[np.arange(len(P)),best]
z['fib']=FB[np.arange(len(P)),best]; o2=np.sort(HH*A,1); z['vientre']=suav(np.clip(HH[np.arange(len(P)),best]*2.2-.25,0,1)*np.clip((o2[:,-1]-o2[:,-2])*5,0,1),4)
z['mh']=np.stack([suav(own[:,i],2) for i in range(len(M))],1).astype('f4'); z['mn']=np.array([n for n,*_ in M])
np.savez_compressed(F_,**z); print('musculos',len(M),'verts',len(P))
