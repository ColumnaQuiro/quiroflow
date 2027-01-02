import sys; from motor import *
def pose(c):
    """c=0 camello (arco suave) ... 1 gato (redondeado)"""
    L=lambda a,b:a+(b-a)*c
    sp=[L(-9,16),L(-9,19),L(-5,17),L(-3,15),L(-4,10)]; nk=[L(-8,9),L(-8,10),L(-8,10),L(-6,12)]; prot=L(-.012,.03)
    la=.0; l1=np.linalg.norm(H['lowerarm.L']-H['upperarm.L'])+np.linalg.norm(H['wrist.L']-H['lowerarm.L'])
    lt=np.linalg.norm(H['lowerleg.L']-H['upperleg.L']); kz=.060; wz=.041
    tgtz=wz+l1*.972; hy=.235
    def f(v): 
        hip=np.array([0,hy+math.sin(v[1])*lt,kz+math.cos(v[1])*lt*.995]); M=tronco(hip,v[0],sp,nk,prot); return M,hip,np.array([M['_sh.L'][2]-tgtz,M['_sh.L'][1]+.235])
    v=np.array([90.,0.])
    for _ in range(25):
        r=f(v)[2]; J=np.stack([(f(v+d)[2]-r)/e for d,e in((np.array([.1,0]),.1),(np.array([0,.001]),.001))],1); v=v-np.linalg.solve(J,r)
    M,hip,_=f(v)
    for q,s in(('.L',1),('.R',-1)):
        hj=hip+M['root'][0]@((H['upperleg'+q]-(H['upperleg.L']+H['upperleg.R'])/2)); ll=np.linalg.norm(H['foot'+q]-H['lowerleg'+q])
        k=np.array([s*.115,hy,kz]); pierna(M,q,hj,k+np.array([s*.0,ll*.9995,-.020]),[0,-1,-.3],[0,1,-.30],[0,-.30,-1])
        brazo(M,q,np.array([s*.185,-.245,wz]),[s*.55,.8,0],[s*.05,-1,-.17],[0,-.17,1])
    return M,v
AB,OB,LU,PV=musc('recto0','recto1','recto2','recto3'),musc('oblicuo'),musc('erector_l'),musc('erector_t')
N=33
def objetos(sc): caja((0,.08,.000),(.86,1.75,.008),color("esterilla",(.30,.52,.44),.85))
rojo=lambda c: np.maximum(np.maximum(AB,OB*.85)*(.12+.88*c),np.maximum(LU,PV*.9)*(1-.75*c))
if __name__=='__main__':
    sc,ob,ao=escena(samples=24)
    for i,c in enumerate((0,.5,1)):
        M,v=pose(c); print(c,v); aplica(ob,ao,M,rojo(c)); sc.render.filepath=R+f't{i}.png'; bpy.ops.render.render(write_still=True)
