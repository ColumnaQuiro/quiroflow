# Exercise catalogue in 3D

The catalogue's demonstration videos (`public/exercise-catalog/<slug>.mp4`
and the `<slug>.jpg` posters) are rendered with a MakeHuman person in Blender.
The movements are still the ones in `../exercises.py`. Each pose there is a
flat figure posed by angles. Here the person's bones are aimed along the
same segments, so an exercise is changed in one place, as before.

`../render.py` still draws the flat version. It is the quick way to check a
new or changed movement (`python3 ../render.py --sheet DIR slug`) before
spending time on 3D.

## What it needs (once per machine)

- **Blender 4.5 LTS**: `brew install --cask blender`.
- **MPFB**, MakeHuman for Blender, from Blender's extension platform:
  `Blender -b --online-mode -c extension install --enable mpfb`.
- **MakeHuman's system assets**, the CC0 pack. Unzip
  `https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip`
  into MPFB's user data folder, which on macOS is
  `~/Library/Application Support/Blender/4.5/extensions/.user/blender_org/mpfb/data`
  (it then holds `clothes/`, `hair/`, `skins/`, …).
- **ffmpeg** with libx264: on `PATH`, or `pip install imageio-ffmpeg`.
- Pillow and numpy for the system `python3`.

Everything the videos show is ours to ship. The person, the clothes and the
skin come from MakeHuman's CC0 assets; the props are plain shapes made here.
The casual suit's printed texture carries MakeHuman's logo, so
`build_human.py` replaces it with two flat colours.

## Rendering

```bash
scripts/exercise-catalog/3d/render.sh                  # every exercise
scripts/exercise-catalog/3d/render.sh bridge plank     # just these
scripts/exercise-catalog/3d/render.sh --sheet bridge   # key poses only, small, to check them
```

The work happens in `$TMPDIR/exercise-catalog-3d` (override with
`WORK=…`): the person (`human.blend`, built once by `build_human.py`), one
job file per exercise, and one PNG per distinct pose. Only the finished
`.mp4` and `.jpg` are written into `public/exercise-catalog/`. A pose that is
already rendered is not rendered again. After changing the person, the
lighting or the posing, delete the work folder.

A frame takes about 1.4 s on an M-series Mac, and posing about 0.3 s. The
catalogue has ~6,700 distinct poses, so every exercise takes about 3 hours.
Holds and repeats reuse frames.

## How a flat pose becomes a 3D one (`pose3d.py`)

- **The plane.** 'side' poses lie in the side plane (x forward, y up).
  'front' poses lie in the front plane. 'top' is a front-plane pose laid on
  the floor and seen from above (`face: 0` lies face down). Spine, neck and
  head keep MakeHuman's own curve: each bone's rest direction is turned by
  the catalogue's angle in that plane.
- **Depth.** A segment the catalogue draws shorter than it is (`scale`,
  `foot_len`) points out of the plane, and gets back the depth it lost.
  Seen from the side it points to its own side (an arm out sideways); seen
  from the front it points at the camera. A front-view thigh that comes
  forward has its shin go back, as a bent knee does.
- **Contacts.** MakeHuman's proportions are not the flat figure's: its
  legs are 0.89 of the figure's, and every prop is scaled to them (`K`).
  So hands and feet the catalogue puts somewhere are placed there with a
  two-bone IK. That covers the floor (below 0.15 m), the elbows on the
  floor in a forearm plank, a wall, the top of a seat or box, and a body
  joint the catalogue target touches (a hand on the hip, behind the head,
  on the knee). A hand on the trunk (belly, chest, ribs, the other
  collarbone) is put on the person's own clothes, found with a ray, since
  the flat figure's trunk is not MakeHuman's. Seen from the front, a hand
  that reaches across the body passes in front of the chest. A target in
  free air keeps the angles.
- **Resting.** The person is lowered onto whatever is under them: the
  floor, or a seat or box. Hair and hands are left out of that test, and so
  are the lower legs when lying down. Lying down, the neck bends until the
  head rests on the floor too.
- The breathing guide (`breath`) is drawn over the frames afterwards, where
  the camera sees its catalogue position (`assemble.py`).
