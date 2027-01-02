from motor import *
CAM=((-2.9,-1.5,1.75),(0,-.10,.30),48); N=49
def FASE(t):   # fotogramas 0-24: lado A (ida); 25-48: lado B (ida). La vuelta se monta al reves
    i=round(t*48); return .5-.5*math.cos(math.pi*i/24) if i<=24 else -(.5-.5*math.cos(math.pi*(i-24)/24))
def objetos(sc): caja((0,-.05,.003),(.74,2.1,.008),color('esterilla',(.30,.52,.44),.85))
def pose(c):
    a={'.L':max(c,0),'.R':max(-c,0)}            # brazo L con pierna R
    hip=np.array([0,-.10,.106]); M=tronco(hip,-92.2,[2,1,0,-3,-5],[-4,-2,2,6])
    for q,s in(('.L',1),('.R',-1)):
        e=a[q]; ab=math.radians(90*(1-e)+9*e); fl=math.radians(90*(1-e)*1.0+6*e)   # elevacion muslo y flexion rodilla
        o='.R' if q=='.L' else '.L'; e=a[o]; ab=math.radians(92*(1-e)+10*e); kn=math.radians(90*(1-e)+6*e)
        hj=cadera(M,q,hip); th=np.array([0,-math.cos(ab),math.sin(ab)]); k=hj+th*LT; sh=np.array([0,-math.cos(ab-kn),math.sin(ab-kn)])
        pie(M,q,hj,k+sh*LL,[s*.02,.75*max(math.sin(ab),.05),1.0*math.cos(ab)+.75])
        b=a[q]; an=math.radians(90*(1-b)+168*b); d=u([s*(.04+.10*b),-math.cos(an),math.sin(an)]); sh_=M['_sh'+q]
        M['_sh'+q]=sh_+np.array([0,.035*b,.0])
        brazo(M,q,M['_sh'+q]+d*(LB+LF)*.985,[s*.9,-.45*(1-b),-.1+.3*b],d,[s*1,0,.15],suelo=False)
    return M,None
AB,OB=musc('recto0','recto1','recto2','recto3'),musc('oblicuo'); SE=musc('serrato')
rojo=lambda c: np.maximum(AB,OB*.85)*(.45+.55*abs(c))
