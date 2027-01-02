from motor import *
CAM=((-2.25,-1.15,1.60),(0,-.015,1.485),74)
def pose(c):
    """c=0 cabeza adelantada ... 1 menton hacia atras. La mirada queda horizontal: abajo extiende, arriba flexiona."""
    L=lambda a,b:a+(b-a)*c
    nk=[L(9,-7),L(4,-4),L(-5,4),L(-8,10)]; sp=[-1,-1,0,0,1]
    hip=(H['upperleg.L']+H['upperleg.R'])/2; M=tronco(hip,0,sp,nk,0.)
    for q,s in(('.L',1),('.R',-1)):
        for b in('upperleg','lowerleg','foot'): M[b+q]=(np.eye(3),H[b+q])
        w=M['_sh'+q]+np.array([s*.085,-.035,-.505]); brazo(M,q,w,[s*.5,.85,0],[0,-.12,-1],[s*1,-.15,0],suelo=False)
    return M,None
LC=musc("largo_cuello")*(1-sm(W[:,names.index("head")],.25,.5)); N=33
rojo=lambda c: LC*(.15+.85*c)
