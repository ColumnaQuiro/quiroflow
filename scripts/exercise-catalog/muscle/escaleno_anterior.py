from motor import *
CAM=((-1.85,-1.95,1.64),(0,-.02,1.43),64); N=29
def pose(c):
    a,b=float(sm(c,0,.65)),float(sm(c,.35,1)); hip=CH
    M=tronco(hip,0,[0,0,0,-1,0],[(-2*b,7*a,-3*b),(-3*b,8*a,-4*b),(-4*b,8*a,-5*b),(-9*b,7*a,-9*b)]); de_pie(M,hip)
    for q,w,hd,hb,hi in(('.L',(.062,-.138,1.418),(-.95,.25,.19),(-.22,-.78,.60),(.7,-.5,-.7)),('.R',(-.118,-.176,1.262),(.12,.20,.97),(-.27,-.93,.24),(-.55,.25,-.8))):
        brazo(M,q,np.array(w),hi,hd,hb,suelo=False,puno=5)
    return M,None
ES=musc('escaleno_a')*sm(-X,-.004,.004)
rojo=lambda c: ES*(.15+.85*c)
