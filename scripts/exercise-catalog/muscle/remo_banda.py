from motor import *
CAM=((-2.9,2.0,1.75),(0,-.34,1.17),60); N=25; AN=np.array([0,-1.25,1.06]); B=[]
def pose(c):
    hip=CH+np.array([0,0,-.006]); M=tronco(hip,0,[1,0,0,-1*c,-1],[0,0,0,0],.022-.040*c)
    de_pie(M,hip,{'.L':(.15,-.02,0),'.R':(-.15,-.02,0)})
    for q,s in(('.L',1),('.R',-1)):
        sh=M['_sh'+q]; a=np.array([s*.15,sh[1]-(LB+LF)*.93,1.13]); b=np.array([s*.215,sh[1]-.10,1.13]); w=a+(b-a)*c
        brazo(M,q,w,[s*.18,1,-.9],[0,-1,-.05],[s*1,0,.05],suelo=False,puno=62)
    return M,None
def mano(M,q): return M['wrist'+q][1]+np.array([0,-.075,-.012])
def objetos(sc):
    m=color('poste',(.62,.50,.38),.7); caja((0,-1.30,.8),(.09,.07,1.6),m)
    v=color('banda',(.05,.42,.30),.5); B[:]=[tubo([AN,AN],.006,v) for _ in range(2)]+[tubo([AN,AN],.011,v) for _ in range(2)]
def anima(c,M):
    for i,q in enumerate(('.L','.R')): h=mano(M,q); mueve(B[i],[AN,h]); mueve(B[i+2],[h-np.array([0,0,.05]),h+np.array([0,0,.05])])
N2=z['N']; IE=suaviza(banda(AX,.014,.098,.010)*banda(Z+.5*AX,1.262,1.452,.022)*banda(Z-.55*AX,1.215,1.5,.03)*sm(N2[:,1],.1,.5),8); DP,DO=musc('deltoides_p'),musc('dorsal')
rojo=lambda c: np.max([IE,DP*.75,DO*.5],0)*(.12+.88*c)
