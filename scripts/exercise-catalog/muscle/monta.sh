# bash monta.sh <carpeta> <ultimo> <pausa_ini> <pausa_fin> <salida>   (16 fps, interpolado a 32)
L=$2; rm -rf s; mkdir s; k=0; add(){ ln -s ../$D/$(printf %03d $1).png s/$(printf %04d $k).png; k=$((k+1)); }; D=$1
for h in $(seq $3); do add 0; done; for i in $(seq 1 $((L-1))); do add $i; done; for h in $(seq $4); do add $L; done; for i in $(seq $((L-1)) -1 0); do add $i; done; add 0
ffmpeg -v error -y -f lavfi -i color=0xE9EFEB:s=1280x720:r=16 -framerate 16 -i s/%04d.png -filter_complex "[0][1]overlay=shortest=1,minterpolate=fps=32:mi_mode=mci:mc_mode=aobmc:vsbmc=1:scd=none,format=yuv420p" -c:v libx264 -crf 18 -movflags +faststart $5
