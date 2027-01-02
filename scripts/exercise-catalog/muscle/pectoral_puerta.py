from motor import *
CAM=((-2.1,-3.9,1.4),(0,.0,.98),41); N=25
def pose(c):
    hip=CH+np.array([0,.06-.15*c,-.012-.02*c]); M=tronco(hip,0,[1,0,-1,-1,0],[0,0,0,0],-.006*c)
    de_pie(M,hip,{'.R':(-.15,-.24,0),'.L':(.15,.20,.02+.05*c)})
    for q,s in(('.L',1),('.R',-1)):
        sh=M['_sh'+q]; ey=-.045; dx=math.sqrt(LB**2-min((sh[1]-ey)**2,.04)); el=np.array([sh[0]+s*dx,ey,sh[2]+.0]); M_=el+np.array([0,0,LF])
        brazo(M,q,M_,[s*1,0,-1],[0,0,1],[0,1,0],suelo=False)
    return M,None
def objetos(sc):
    m=color('marco',(.62,.50,.38),.7)
    for s in(1,-1): caja((s*.455,-.135,1.05),(.032,.10,2.1),m)
    caja((0,-.135,2.13),(.94,.10,.05),m)
PE,DA=musc('pectoral'),musc('deltoides_a')
rojo=lambda c: np.maximum(PE,DA*.7)*(.15+.85*c)
