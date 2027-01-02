# Muscle figure for the exercise videos

Renders the catalogue videos that show a grey anatomical figure with the
working muscles in red. They replace, one exercise at a time, the clothed
person drawn by `../3d/`. Same file names in `public/exercise-catalog/`, so
nothing in the app changes.

**`../3d/render.sh` with no arguments writes over these.** Done so far:
`chin-tuck`, `dead-bug`, `doorway-pec-stretch`, `band-row`,
`anterior-scalene-stretch`, `posterior-scalene-stretch`, `cat-camel`.

The body is MakeHuman's base mesh (CC0). The muscle relief, poses and props
are made here. The muscles are simplified, not an anatomical atlas.

## Rendering

Needs `pip install bpy numpy`, ffmpeg, and a checkout of
`makehumancommunity/makehuman`.

```bash
export MAKEHUMAN_DATA=/path/to/makehuman/makehuman/data WORK=/tmp/exercise-muscle
python3 cuerpo.py && python3 musculos.py    # the body, once
python3 video.py chin_tuck ct               # frames, into $WORK/ct
cd $WORK && bash <here>/monta.sh ct 32 12 40 chin-tuck.mp4
```

`monta.sh` takes the folder, the last frame, the hold at the start and at the
end (in frames at 16 fps) and the output. `dead_bug` renders two sides (frames
0-24 and 25-48), each played out and back, so its frames are put together by
hand.

- `cuerpo.py`: mesh, weights and the plain face.
- `musculos.py`: each muscle is a strip laid on the surface; its name is what
  an exercise lights up with `musc('name')`.
- `motor.py`: posing (spine angles, IK for arms and legs), materials, lights.
- One file per exercise: `pose(c)` with `c` from 0 to 1, and `rojo(c)`.
