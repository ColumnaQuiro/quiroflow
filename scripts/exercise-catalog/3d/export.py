"""Write one job file per exercise for the 3D renderer: every distinct pose
(the pose itself and its solved 2D joints), the order frames play in, and
which poses the poster uses.

  python3 export.py REPO_SCRIPTS_DIR JOBS_DIR [slug ...]"""
import json
import os
import sys

sys.path.insert(0, sys.argv[1])
import render  # noqa: E402
from exercises import EXERCISES  # noqa: E402
from figure import solve  # noqa: E402

out = sys.argv[2]
only = set(sys.argv[3:])
os.makedirs(out, exist_ok=True)
for ex in EXERCISES:
    if only and ex['slug'] not in only:
        continue
    view = ex.get('view', 'side')
    frames = render.timeline(ex)
    poses, index, order = [], {}, []
    for p in frames:
        k = json.dumps(p, sort_keys=True)
        if k not in index:
            index[k] = len(poses)
            poses.append(p)
        order.append(index[k])
    def add(p):
        k = json.dumps(p, sort_keys=True)
        if k not in index:
            index[k] = len(poses)
            poses.append(p)
        return index[k]

    steps = ex['seq'] or [(ex['start'], 0, 0)]
    targets = sorted({add(s[0]) for s in steps} | {add(ex['start'])})
    job = dict(slug=ex['slug'], view=view, props=ex.get('props', []), fps=render.FPS,
               poses=[dict(pose=p, joints=solve(p, render.solve_view(view))) for p in poses],
               order=order, key=add(steps[ex.get('poster', 0)][0]), start=add(ex['start']), targets=targets)
    with open(os.path.join(out, ex['slug'] + '.json'), 'w') as f:
        json.dump(job, f)
    print(ex['slug'], view, len(frames), 'frames', len(poses), 'poses')
