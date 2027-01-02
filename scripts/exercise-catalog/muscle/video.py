"""uso: python3 video.py <ejercicio> <carpeta> [indices]"""
import sys,os,importlib
import motor; from motor import *
ej=importlib.import_module(sys.argv[1]); d=R+sys.argv[2]+'/'; os.makedirs(d,exist_ok=True); n=getattr(ej,'N',49)
if not isinstance(n,int): n=49
sel=[int(x) for x in sys.argv[3].split(',')] if len(sys.argv)>3 else range(n)
kw={'cam':ej.CAM} if hasattr(ej,'CAM') else {}
sc,ob,ao=escena(res=eval(os.environ.get('RES','(1280,720)')),samples=int(os.environ.get('MU',12)),**kw)
if hasattr(ej,'objetos'): ej.objetos(sc)
for i in sel:
    if os.path.exists(d+f'{i:03d}.png') and len(sys.argv)<4: continue
    c=.5-.5*math.cos(math.pi*i/(n-1)) if not hasattr(ej,'FASE') else ej.FASE(i/(n-1)); M,_=ej.pose(c); aplica(ob,ao,M,ej.rojo(c)); hasattr(ej,'anima') and ej.anima(c,M); sc.render.filepath=d+f'{i:03d}.png'; bpy.ops.render.render(write_still=True)
print('FIN')
