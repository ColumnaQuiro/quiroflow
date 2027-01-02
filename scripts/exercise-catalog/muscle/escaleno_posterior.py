from motor import *
CAM=((-2.42,-1.12,1.74),(0,-.02,1.47),62); N=25
def pose(c):
    hip=CH; M=tronco(hip,0,[0,0,0,0,0],[(3*c,7*c,1*c),(3*c,8*c,2*c),(3*c,8*c,2*c),(4*c,8*c,2*c)]); de_pie(M,hip)
    w=M['_sh.R']+np.array([-.075,-.02,-.508]); M['_sh.R']=M['_sh.R']+np.array([0,0,-.014*c]); brazo(M,'.R',w+np.array([0,0,-.014*c]),[-.4,.85,0],[0,-.08,-1],[-1,-.15,0],suelo=False)
    R0,p=M['head']; f=lambda v: p+R0@(np.array(v)-H['head']); hd=R0@u([-1,-.06,.0]); hb=R0@u([0,0,1])
    M['_sh.L']=M['_sh.L']+np.array([-.015,0,.03]); brazo(M,'.L',f((.072,-.055,1.768)),[1,-.35,.1],hd,hb,suelo=False,puno=20)
    return M,None
ES=musc('escaleno_p')*sm(-X,-.004,.004)
rojo=lambda c: ES*(.15+.85*c)
