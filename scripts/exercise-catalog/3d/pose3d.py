"""Render one catalogue exercise with the MakeHuman person (run inside Blender).

  Blender -b human.blend --python pose3d.py -- JOB.json OUTDIR [--sheet]

JOB.json comes from export.py: every distinct pose of the exercise, already
solved into the catalogue's 2D joints, and the order frames play in.

The catalogue poses a flat figure by angles, in one plane: the side plane
('side' view: x forward, y up), or the front plane ('front', and 'top', which
is a front-plane pose lying on the floor seen from above). Here each bone of
the MakeHuman rig is aimed along the matching 2D segment in that plane. A
segment drawn shorter than it is ('scale', 'foot_len') points out of the
plane, and gets back the depth it lost. Hands and feet that the catalogue
puts on the floor, a wall, a seat or the body are then placed there with a
two-bone IK, because MakeHuman's proportions are not the flat figure's.

Writes OUTDIR/frames/NNNN.png (one per distinct pose), OUTDIR/key.png,
OUTDIR/mask.png and OUTDIR/start.png for the poster, and OUTDIR/meta.json
(where the breathing guide sits on screen, pose by pose). --sheet renders
only the start and every step's pose, small, into OUTDIR/sheet/.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
job = json.load(open(argv[0]))
outdir = argv[1]
SHEET = '--sheet' in argv
os.makedirs(outdir, exist_ok=True)

VIEW = job['view']
TOP = VIEW == 'top'
scene = bpy.context.scene
rig = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
human = [o for o in bpy.data.objects if o.parent == rig]
body = [o for o in human if o.name == 'Human'][0]
solid = [o for o in human if not any(k in o.name for k in ('ponytail', 'eyebrow', 'eyelash', 'high-poly'))]

# Catalogue metres -> world metres. MakeHuman's legs are 0.89 of the flat
# figure's; seats, boxes, walls and the floor follow the legs.
K = 0.89
SEG = dict(upper_arm=0.29, forearm=0.27, thigh=0.44, shin=0.42, foot=0.15)
UP = math.pi / 2

# The catalogue plane in armature space, and which rig side each limb is.
if VIEW == 'side':
    EX, EY = Vector((0, -1, 0)), Vector((0, 0, 1))
    SIDE = {'a': 'R', 'b': 'L'}            # the camera, at -X, sees the right side
    LAT = Vector((1, 0, 0))                 # across the catalogue plane
else:
    EX, EY = Vector((1, 0, 0)), Vector((0, 0, 1))
    SIDE = {'a': 'L', 'b': 'R'}            # facing the camera: _a is screen-right
    LAT = Vector((0, 1, 0))
NORMAL = EX.cross(EY)                       # 2D counter-clockwise turns about this
FWD = Vector((0, -1, 0))                    # where MakeHuman faces at rest


def out_of_plane(s):
    """Where a segment drawn short points: to its own side, seen from the
    side (an arm out sideways); at the camera, seen from the front."""
    if VIEW == 'side':
        return Vector((-1.0 if s == 'R' else 1.0, 0, 0))
    return Vector((0, -1, 0))


def to3(v):
    return EX * v[0] + EY * v[1]


def W(pt):
    """A catalogue point in world space (on the floor, seen from above)."""
    if TOP:
        return Vector((K * pt[0], K * pt[1], 0.0))
    return to3(pt) * K


def sub(a, b):
    return (a[0] - b[0], a[1] - b[1])


def ang(d):
    return math.atan2(d[1], d[0])


def upd():
    bpy.context.view_layer.update()


# ---- posing --------------------------------------------------------------------

def reset_pose():
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)
    rig.location = (0, 0, 0)
    rig.rotation_euler = (0, 0, 0)
    upd()


def turn_bone(name, R):
    """Rotate a posed bone (and so its children) about its head."""
    upd()
    pb = rig.pose.bones[name]
    M = pb.matrix.copy()
    h = M.translation.copy()
    N = R.to_4x4() @ M
    N.translation = h
    pb.matrix = N


def aim(name, d):
    upd()
    cur = (rig.pose.bones[name].matrix.to_3x3() @ Vector((0, 1, 0))).normalized()
    d = d.normalized()
    if cur.dot(d) < -0.999:
        turn_bone(name, Matrix.Rotation(math.pi, 3, NORMAL))
        return
    turn_bone(name, cur.rotation_difference(d).to_matrix())


def rest_dir(name):
    b = rig.data.bones[name]
    return (b.tail_local - b.head_local).normalized()


def aim_rel(name, delta):
    """The bone's own rest direction turned by delta in the catalogue plane,
    so MakeHuman's natural curves (spine, neck, foot) are kept."""
    aim(name, Matrix.Rotation(delta, 3, NORMAL) @ rest_dir(name))


def P(name, end='head'):
    pb = rig.pose.bones[name]
    return (pb.head if end == 'head' else pb.tail).copy()


def chain_len(names):
    return sum(rig.data.bones[n].length for n in names)


LEG1, LEG2 = ('upperleg01.', 'upperleg02.'), ('lowerleg01.', 'lowerleg02.')
ARM1, ARM2 = ('upperarm01.', 'upperarm02.'), ('lowerarm01.', 'lowerarm02.', 'wrist.')


def seg_dir(a2, b2, length, s, flip=False):
    """3D direction of a catalogue segment, with the depth a shortened one lost."""
    d = sub(b2, a2)
    f = min(1.0, math.hypot(*d) / length)
    v = to3(d) / length
    if f < 0.999:
        v = v + out_of_plane(s) * math.sqrt(1 - f * f) * (-1 if flip else 1)
    return v.normalized()


def ik(first, second, T, pole):
    """Two-bone IK in 3D: the end of `second` at T, the middle joint towards
    `pole`. A target out of reach is approached in a straight line."""
    upd()
    S = P(first[0])
    a, b = chain_len(first), chain_len(second)
    D = T - S
    d = D.length or 1e-6
    u = D / d
    d = max(abs(a - b) + 1e-4, min(d, (a + b) * 0.999))
    ca = max(-1.0, min(1.0, (a * a + d * d - b * b) / (2 * a * d)))
    q = pole - S
    q = q - u * q.dot(u)
    if q.length < 1e-5:
        q = NORMAL.cross(u)
    q.normalize()
    E = S + u * (a * ca) + q * (a * math.sqrt(1 - ca * ca))
    for n in first:
        aim(n, E - S)
    for n in second:
        aim(n, S + u * d - E)


def reach_floor(S, T, a, b):
    """Slide a floor target along the floor until the limb can reach it."""
    reach = (a + b) * 0.985
    dz = T.z - S.z
    h = Vector((T.x - S.x, T.y - S.y, 0))
    if abs(dz) >= reach:
        return T
    hl = math.sqrt(reach * reach - dz * dz)
    if h.length > hl:
        h = h.normalized() * hl
        return Vector((S.x + h.x, S.y + h.y, T.z))
    return T


def palm_down(s):
    """Twist the forearm so a hand on the floor lies palm down, thumb in."""
    for _ in range(2):
        upd()
        u = (P('lowerarm02.' + s, 'tail') - P('lowerarm02.' + s)).normalized()
        v = P('finger1-1.' + s) - P('finger5-1.' + s)
        t = (P('upperleg01.R') - P('upperleg01.L')) * (1 if s == 'L' else -1)
        v = (v - u * v.dot(u)).normalized()
        t = (t - u * t.dot(u)).normalized()
        a = math.atan2(u.dot(v.cross(t)), v.dot(t))
        turn_bone('lowerarm02.' + s, Matrix.Rotation(a, 3, u))


# ---- what the person rests on ------------------------------------------------------

MESHES = [o for o in human if o.type == 'MESH']


def meshes_live(on):
    """Posing aims ~100 bones a pose, each followed by a depsgraph update;
    with the meshes off those updates only evaluate the armature."""
    for o in MESHES:
        if o.hide_viewport == on:
            o.hide_viewport = not on


def mesh_points(objs):
    meshes_live(True)
    upd()
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in objs:
        e = o.evaluated_get(dg)
        n = len(e.data.vertices)
        a = np.empty(n * 3, np.float32)
        e.data.vertices.foreach_get('co', a)
        a = a.reshape(-1, 3)
        M = np.array(e.matrix_world)
        out.append(a @ M[:3, :3].T + M[:3, 3])
    meshes_live(False)
    return np.concatenate(out)


SUPPORTS = []       # ((x0, x1, y0, y1), top z) in world: seats and boxes
PROP_SURFACES = []  # catalogue walls ('x', x) and tops ('y', h, x0, x1)


def support_z(pts):
    z = np.zeros(len(pts), np.float32)
    for (x0, x1, y0, y1), top in SUPPORTS:
        inside = (pts[:, 0] >= x0) & (pts[:, 0] <= x1) & (pts[:, 1] >= y0) & (pts[:, 1] <= y1)
        z = np.where(inside, np.maximum(z, top), z)
    return z


def settle(lower_legs_free):
    """Lower (or raise) the person until they rest on the floor or a seat.
    Hair, hands and, when the trunk lies down, the lower legs are left out:
    they are placed afterwards, on whatever is under them."""
    upd()
    pts = mesh_points(solid)
    Wm = rig.matrix_world
    keep = np.ones(len(pts), bool)
    for s in 'LR':
        h = np.array(Wm @ P('finger3-1.' + s))
        keep &= np.linalg.norm(pts - h, axis=1) > 0.16
    if lower_legs_free:
        for s in 'LR':
            a = np.array(Wm @ P('lowerleg01.' + s))
            b = np.array(Wm @ P('foot.' + s, 'tail'))
            ab = b - a
            t = np.clip(((pts - a) @ ab) / (ab @ ab), 0, 1)
            keep &= np.linalg.norm(a + t[:, None] * ab - pts, axis=1) > 0.13
    pts = pts[keep]
    rig.location.z -= float(np.min(pts[:, 2] - support_z(pts)))
    upd()


# ---- applying a pose --------------------------------------------------------------

def mh_joints():
    """MakeHuman's version of the catalogue's joints, in armature space."""
    upd()
    j = {'pelvis': (P('upperleg01.L') + P('upperleg01.R')) / 2, 'neck': P('neck01'),
         'head': P('head') + (P('head', 'tail') - P('head')) * 0.45}
    for c, s in SIDE.items():
        j['hip_' + c] = P('upperleg01.' + s)
        j['knee_' + c] = P('lowerleg01.' + s)
        j['ankle_' + c] = P('foot.' + s)
        f, t = P('foot.' + s), P('foot.' + s, 'tail')
        j['toe_' + c] = t + (t - f) * 1.2
        j['sh_' + c] = P('upperarm01.' + s)
        j['elbow_' + c] = P('lowerarm01.' + s)
        j['hand_' + c] = P('finger3-1.' + s)
    return j


def anchored_target(t2, j2, own, root2, mh, E0):
    """Where a catalogue hand or foot target goes on MakeHuman: on the prop
    surface it touches, or beside the body joint it touches. None in free
    air, where the limb's angles already say where it goes."""
    L = rig.location
    for kind, *v in PROP_SURFACES:
        if kind == 'x' and abs(t2[0] - v[0]) < 0.05:
            back = 0.035 if v[0] > root2[0] else -0.035
            want = EX.dot(to3((v[0], 0)) * K) - EX.dot(EX) * back
            return E0 + EX * (want - EX.dot(E0 + L))
        if kind == 'y' and v[1] - 0.05 <= t2[0] <= v[2] + 0.05 and abs(t2[1] - v[0]) < 0.09:
            T = to3(t2) * K - L
            return T + LAT * LAT.dot(E0 - T)
    best, bd = None, 0.2
    for name, q in j2.items():
        if name in own or name not in mh or name.startswith(('hand_', 'elbow_')):
            continue  # the other arm is still moving, so it is no anchor
        d = math.hypot(t2[0] - q[0], t2[1] - q[1])
        if d < bd:
            best, bd = name, d
    if best is None:
        return None
    T = mh[best] + to3(sub(t2, j2[best])) * K
    if best.endswith(('_a', '_b')) and best[-1] == own[0][-1]:
        return T  # same side of the body: keep that joint's depth
    return T + LAT * LAT.dot(E0 - T)


SUIT = [o for o in human if 'suit' in o.name][0]


def own_side(s):
    return Vector((1.0 if s == 'L' else -1.0, 0, 0))


def body_hit(origin, direction):
    """Where a ray in armature space first meets the clothes."""
    from mathutils.bvhtree import BVHTree
    meshes_live(True)
    upd()
    dg = bpy.context.evaluated_depsgraph_get()
    tree = BVHTree.FromObject(SUIT.evaluated_get(dg), dg)
    meshes_live(False)
    hit = tree.ray_cast(origin, direction, 1.5)
    return hit[0]


def trunk_target(t2, j2, s, mh):
    """A hand the catalogue puts on the trunk (belly, chest, ribs, the
    other collarbone, the small of the back): found on MakeHuman's own
    surface, since the flat figure's trunk is not MakeHuman's.
    Returns (target, outward) or None."""
    pts2 = [j2['pelvis'], j2['mid'], j2['neck']]
    upd()
    pts3 = [mh['pelvis'], P('spine03'), mh['neck']]
    best = None
    for k in range(2):
        a, b = pts2[k], pts2[k + 1]
        ab = sub(b, a)
        L2 = ab[0] ** 2 + ab[1] ** 2
        t = max(0.0, min(1.0, ((t2[0] - a[0]) * ab[0] + (t2[1] - a[1]) * ab[1]) / L2))
        q = (a[0] + ab[0] * t, a[1] + ab[1] * t)
        d = math.hypot(t2[0] - q[0], t2[1] - q[1])
        if best is None or d < best[0]:
            best = (d, k, t, ab)
    d, k, t, ab = best
    if d > 0.2 or (k == 0 and t < 0.15):
        return None
    if k == 1 and t > 0.97 and VIEW == 'side':
        return None
    base = pts3[k] + (pts3[k + 1] - pts3[k]) * t
    up = (mh['neck'] - mh['pelvis']).normalized()
    lat = (P('upperarm01.L') - P('upperarm01.R')).normalized()
    fwd = lat.cross(up).normalized()
    off = sub(t2, (pts2[k][0] + ab[0] * t, pts2[k][1] + ab[1] * t))
    if VIEW == 'side':
        n2 = (ab[1], -ab[0])
        front = off[0] * n2[0] + off[1] * n2[1] > 0
        side = own_side(s) * 0.07
        out = fwd if front else -fwd
        origin = base + side + out * 0.5
    else:
        x = to3(off).dot(lat) * K
        if abs(off[0]) >= 0.11 and abs(off[1]) < 0.25 and own_side(s).dot(lat) * x > 0:
            out = lat if x > 0 else -lat           # on the flank
            origin = base + out * 0.6 + fwd * 0.02
        else:
            out = fwd                             # on the front
            origin = base + lat * x + up * (to3(off).dot(up) * K) + fwd * 0.5
    hit = body_hit(origin, -out)
    if hit is None:
        return None
    return hit + out * 0.035, out


def apply_pose(p, j):
    reset_pose()
    lying = TOP or min(j['neck'][1], j['mid'][1], j['sh_a'][1]) < 0.22
    Pv, M_, N = j['pelvis'], j['mid'], j['neck']
    c = (2 * M_[0] - (Pv[0] + N[0]) / 2, 2 * M_[1] - (Pv[1] + N[1]) / 2)

    def at(t):
        return ((1 - t) ** 2 * Pv[0] + 2 * (1 - t) * t * c[0] + t * t * N[0],
                (1 - t) ** 2 * Pv[1] + 2 * (1 - t) * t * c[1] + t * t * N[1])

    aim_rel('root', ang(sub(at(0.08), at(0.0))) - UP)
    spine = ['spine05', 'spine04', 'spine03', 'spine02', 'spine01']
    lens = [rig.data.bones[b].length for b in spine]
    tot, acc = sum(lens), 0.0
    for b_, L in zip(spine, lens):
        aim_rel(b_, ang(sub(at((acc + L) / tot), at(acc / tot))) - UP)
        acc += L
    nd = ang(sub(j['neck_top'], j['neck'])) - UP
    for b_ in ('neck01', 'neck02', 'neck03'):
        aim_rel(b_, nd)
    aim_rel('head', math.radians(p['head']) - UP)
    head_turns(p)

    sh = p.get('sh', (0, 0))
    if abs(sh[0]) + abs(sh[1]) > 1e-4:
        for s in 'LR':
            upd()
            aim('clavicle.' + s, P('clavicle.' + s, 'tail') + to3(sh) * K * 1.3 - P('clavicle.' + s))

    def foot(c_, s, leg):
        f2 = sub(j['toe_' + c_], j['ankle_' + c_])
        if VIEW == 'side' and leg.get('foot_len', 1.0) > 0.9:
            aim_rel('foot.' + s, ang(f2))
            return
        f3 = seg_dir(j['ankle_' + c_], j['toe_' + c_], SEG['foot'] * 1.0, s)
        if FWD.dot(f3) < -0.95:
            aim_rel('foot.' + s, math.pi)
            return
        aim('foot.' + s, FWD.rotation_difference(f3) @ rest_dir('foot.' + s))

    def directional():
        for c_, s in SIDE.items():
            leg = p['leg_' + c_]
            d1 = seg_dir(j['hip_' + c_], j['knee_' + c_], SEG['thigh'], s)
            # Seen from the front, a thigh that comes at the camera has its
            # shin going back (a bent knee), not on towards the camera.
            back = VIEW != 'side' and leg.get('scale', (1, 1))[0] < 0.95
            d2 = seg_dir(j['knee_' + c_], j['ankle_' + c_], SEG['shin'], s, flip=back)
            for n in LEG1:
                aim(n + s, d1)
            for n in LEG2:
                aim(n + s, d2)
            foot(c_, s, leg)
            d1 = seg_dir(j['sh_' + c_], j['elbow_' + c_], SEG['upper_arm'], s)
            d2 = seg_dir(j['elbow_' + c_], j['hand_' + c_], SEG['forearm'], s)
            for n in ARM1:
                aim(n + s, d1)
            for n in ARM2:
                aim(n + s, d2)

    def contacts():
        """Put the hands and feet where the catalogue rests them."""
        if TOP:
            return
        upd()
        floor = -rig.location.z
        mh = mh_joints()
        for c_, s in SIDE.items():
            leg = p['leg_' + c_]
            first, second = [n + s for n in LEG1], [n + s for n in LEG2]
            E0 = P('foot.' + s)
            T = None
            if j['ankle_' + c_][1] < 0.15:
                T = E0.copy()
                T.z = floor + 0.068 * max(j['ankle_' + c_][1], 0.0) / 0.07
                T = reach_floor(P(first[0]), T, chain_len(first), chain_len(second))
            elif 't' in leg:
                T = anchored_target(leg['t'], j, ('ankle_' + c_, 'knee_' + c_, 'toe_' + c_, 'hip_' + c_), j['hip_' + c_], mh, E0)
            if T is not None:
                ik(first, second, T, P('lowerleg01.' + s))
                foot(c_, s, leg)
            arm = p['arm_' + c_]
            first, second = [n + s for n in ARM1], [n + s for n in ARM2]
            E0 = P('wrist.' + s)
            if j['elbow_' + c_][1] < 0.12:
                # On the forearms: the elbow is what rests on the floor.
                upd()
                S, el = P(first[0]), P('lowerarm01.' + s)
                el.z = floor + 0.035
                for n in first:
                    aim(n, el - S)
                d2 = seg_dir(j['elbow_' + c_], j['hand_' + c_], SEG['forearm'], s)
                for n in second:
                    aim(n, d2)
                palm_down(s)
            elif j['hand_' + c_][1] < 0.15 and math.hypot(j['hand_' + c_][0] - j['head'][0], j['hand_' + c_][1] - j['head'][1]) > 0.2:
                T = E0.copy()
                T.z = floor + 0.04
                T = reach_floor(P(first[0]), T, chain_len(first), chain_len(second[:2]))
                ik(first, second[:2], T, P('lowerarm01.' + s))
                palm_down(s)
            elif 't' in arm:
                tt = trunk_target(arm['t'], j, s, mh)
                if tt is not None:
                    T, out = tt
                    upd()
                    ik(first, second[:2], T, P('lowerarm01.' + s) + out * 0.15 + own_side(s) * 0.12)
                    continue
                T = anchored_target(arm['t'], j, ('hand_' + c_, 'elbow_' + c_, 'sh_' + c_), j['sh_' + c_], mh, E0)
                if T is None and VIEW != 'side':
                    mid_x = j['neck'][0]
                    h2 = arm['t']
                    if (h2[0] - mid_x) * (j['sh_' + c_][0] - mid_x) < 0 and j['pelvis'][1] < h2[1] < j['neck'][1] + 0.15:
                        upd()
                        S = P(first[0])
                        T = S + to3(sub(h2, j['sh_' + c_])) * K * 0.9 + FWD * 0.24
                        ik(first, second[:2], T, S + FWD * 0.3 - Vector((0, 0, 0.25)))
                        continue
                if T is not None:
                    pole = P('lowerarm01.' + s)
                    hd = j['head']
                    if math.hypot(arm['t'][0] - hd[0], arm['t'][1] - hd[1]) < 0.2:
                        pole = P(first[0]) + own_side(s) * 0.4   # hands on the head: elbows out
                    ik(first, second[:2], T, pole)

    directional()
    place(p, j)
    settle(lying and not TOP)
    for _ in range(2):
        contacts()
        settle(lying and not TOP)
    contacts()
    if lying and not TOP and j['head'][1] < 0.2:
        rest_head(p, j, nd)


def head_turns(p):
    upd()
    lat = (P('upperarm01.L') - P('upperarm01.R')).normalized()
    axis = (P('head', 'tail') - P('head')).normalized()
    if p.get('nod'):
        turn_bone('head', Matrix.Rotation(-p['nod'] * math.radians(28), 3, lat))
    if p.get('turn'):
        turn_bone('head', Matrix.Rotation(p['turn'] * math.radians(65), 3, axis))


def place(p, j):
    """Put MakeHuman's pelvis where the catalogue's is; the height is then
    settled by what the person rests on."""
    upd()
    pel = (P('upperleg01.L') + P('upperleg01.R')) / 2
    if TOP:
        rig.rotation_euler = (math.radians(-90 if p.get('face', 1.0) >= 0.5 else 90), 0, 0)
        upd()
        w = rig.matrix_world.to_3x3() @ pel
        rig.location = Vector((K * j['pelvis'][0], K * j['pelvis'][1], 0)) - w
    else:
        rig.location = to3(j['pelvis']) * K - pel
    upd()


def head_low():
    upd()
    pts = mesh_points([body])
    sk = np.array(rig.matrix_world @ (P('head') + (P('head', 'tail') - P('head')) * 0.5))
    near = pts[np.linalg.norm(pts - sk, axis=1) < 0.14]
    return float(np.min(near[:, 2] - support_z(near))) if len(near) else 0.0


def rest_head(p, j, nd):
    """The trunk lies down; bend the neck until the head rests on the floor
    too, rather than floating above it or sinking in."""
    step = math.radians(2.0) * (1 if j['head'][0] < j['neck'][0] else -1)
    if VIEW != 'side':
        step = -step
    z = head_low()
    sgn = 1 if z > 0.004 else -1 if z < -0.004 else 0
    base_head = math.radians(p['head']) - UP - nd
    for _ in range(25):
        if sgn == 0:
            break
        nd += step * sgn
        for b_ in ('neck01', 'neck02', 'neck03'):
            aim_rel(b_, nd)
        aim_rel('head', base_head + nd)
        head_turns(p)
        z2 = head_low()
        if (sgn > 0 and z2 <= 0.004) or (sgn < 0 and z2 >= -0.004):
            break


def snapshot():
    return ([(pb.name, pb.matrix_basis.copy()) for pb in rig.pose.bones], rig.location.copy(), rig.rotation_euler.copy())


def restore(s):
    for name, M in s[0]:
        rig.pose.bones[name].matrix_basis = M
    rig.location = s[1]
    rig.rotation_euler = s[2]
    upd()


# ---- props -------------------------------------------------------------------------

def srgb(c):
    return tuple(((x / 255) / 12.92) if x / 255 <= 0.04045 else ((x / 255 + 0.055) / 1.055) ** 2.4 for x in c) + (1.0,)


_mats = {}


def mat(name, rgb, rough=0.9, metal=0.0):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = srgb(rgb)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    _mats[name] = m
    return m


FLOOR = (240, 239, 236)
BACKDROP = 0.9   # the far wall glows a little, so the background reads near white
WALL = (247, 246, 243)
MAT_C = (200, 205, 214)
WOOD = (196, 170, 136)
PROP_C = (226, 225, 228)
PROP_DARK = (150, 154, 166)
BAND_C = (226, 140, 40)
STRAP_C = (88, 92, 104)
WEIGHT_C = (70, 74, 86)

env, props_static, dynamic = [], [], []


def box(name, center, size, color, rough=0.9, bevel=0.004):
    bpy.ops.mesh.primitive_cube_add(location=center)
    o = bpy.context.object
    o.name = name
    o.scale = (size[0] / 2, size[1] / 2, size[2] / 2)
    o.data.materials.append(mat(name, color, rough))
    if bevel:
        m = o.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = 2
    props_static.append(o)
    upd()
    return o


def span_box(name, x0, x1, y0, y1, lat0, lat1, color, rough=0.9, bevel=0.004):
    """A box over catalogue x0..x1 and heights y0..y1, lat0..lat1 metres
    across the catalogue plane."""
    a, b = to3((x0, y0)) * K + LAT * lat0, to3((x1, y1)) * K + LAT * lat1
    lo = Vector((min(a.x, b.x), min(a.y, b.y), min(a.z, b.z)))
    hi = Vector((max(a.x, b.x), max(a.y, b.y), max(a.z, b.z)))
    return box(name, (lo + hi) / 2, hi - lo, color, rough, bevel)


def cylinder(name, a, b, r, color, rough=0.6, verts=32):
    d = b - a
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=d.length, location=(a + b) / 2)
    o = bpy.context.object
    o.name = name
    o.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    o.data.materials.append(mat(name, color, rough))
    bpy.ops.object.shade_smooth()
    props_static.append(o)
    return o


def add_support(o):
    upd()
    bb = [o.matrix_world @ Vector(c) for c in o.bound_box]
    xs, ys, zs = [v.x for v in bb], [v.y for v in bb], [v.z for v in bb]
    SUPPORTS.append(((min(xs), max(xs), min(ys), max(ys)), max(zs)))


def seat(kind, x0, x1, h):
    th = 0.035
    depth = 0.8 if kind == 'table' else 0.42
    top = span_box(kind, x0, x1, h - th / K, h, -depth / 2, depth / 2, WOOD, 0.6, 0.006)
    add_support(top)
    PROP_SURFACES.append(('y', h, x0, x1))
    for lx in (x0 + 0.035, x1 - 0.035):
        for lz in (-depth / 2 + 0.04, depth / 2 - 0.04):
            c0 = to3((lx, 0)) * K + LAT * lz
            c1 = to3((lx, h - th / K)) * K + LAT * lz
            cylinder(kind + '_leg', c0, c1, 0.014, PROP_DARK, 0.5, 12)
    if kind == 'chair':
        span_box('chair_back', x0, x0 + 0.04, h, h + 0.45, -depth / 2, depth / 2, WOOD, 0.6, 0.006)


def build_props():
    for prop in job['props']:
        kind = prop[0]
        if kind == 'mat':
            span_box('mat', prop[1], prop[2], 0.0, 0.007 / K, -0.31, 0.31, MAT_C, 0.95, 0.003)
        elif kind == 'mat_top':
            x0, y0, x1, y1 = prop[1:5]
            box('mat', (K * (x0 + x1) / 2, K * (y0 + y1) / 2, 0.0035), (K * (x1 - x0), K * (y1 - y0), 0.007), MAT_C, 0.95, 0.003)
        elif kind == 'wall':
            x = prop[1]
            span_box('wall_prop', x, x + 0.07, 0.0, 2.6, -1.6, 1.6, PROP_C, 0.9, 0.0)
            PROP_SURFACES.extend([('x', x), ('x', x + 0.07)])
        elif kind == 'door':
            x, far = prop[1], 0.46
            span_box('door_post', x, x + 0.06, 0.0, 2.05, far, far + 0.12, PROP_DARK, 0.7, 0.003)
            span_box('door_lintel', x - 0.25, x + 0.31, 2.0, 2.08, -far - 0.12, far + 0.12, PROP_DARK, 0.7, 0.003)
            PROP_SURFACES.extend([('x', x), ('x', x + 0.06)])
        elif kind == 'roller':
            x, r = prop[1], prop[2]
            c = to3((x, r)) * K
            cylinder('roller', c - LAT * 0.45, c + LAT * 0.45, K * r, (120, 132, 150), 0.7)
        elif kind == 'ball':
            bpy.ops.mesh.primitive_uv_sphere_add(radius=K * prop[3], location=to3((prop[1], prop[2])) * K, segments=48, ring_count=24)
            o = bpy.context.object
            bpy.ops.object.shade_smooth()
            o.data.materials.append(mat('ball', BAND_C, 0.5))
            props_static.append(o)
        elif kind == 'box':
            o = span_box('box', prop[1], prop[2], 0.0, prop[3], -0.3, 0.3, PROP_C, 0.8, 0.008)
            add_support(o)
            PROP_SURFACES.append(('y', prop[3], prop[1], prop[2]))
        elif kind == 'towel':
            x0, x1, h = prop[1], prop[2], prop[3]
            cylinder('towel', to3((x0, h / 2)) * K, to3((x1, h / 2)) * K, K * h / 2, (214, 206, 190), 0.95)
        elif kind in ('stool', 'chair', 'table'):
            seat(kind, prop[1], prop[2], prop[3])


def tube(name, color, r):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    cu.bevel_depth = r
    cu.bevel_resolution = 4
    sp = cu.splines.new('POLY')
    sp.points.add(1)
    o = bpy.data.objects.new(name, cu)
    scene.collection.objects.link(o)
    o.data.materials.append(mat(name, color, 0.6))
    return o


def build_dynamic():
    for prop in job['props']:
        kind = prop[0]
        if kind in ('band', 'strap', 'stick'):
            col, r = {'band': (BAND_C, 0.007), 'strap': (STRAP_C, 0.012), 'stick': (WOOD, 0.013)}[kind]
            dynamic.append((prop, tube(kind, col, r)))
        elif kind == 'weight':
            bpy.ops.object.empty_add()
            e = bpy.context.object
            for dz, rr, ln in ((0, 0.016, 0.13), (-0.055, 0.038, 0.035), (0.055, 0.038, 0.035)):
                bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=rr, depth=ln, location=(0, 0, dz))
                o = bpy.context.object
                bpy.ops.object.shade_smooth()
                o.data.materials.append(mat('weight', WEIGHT_C, 0.35, 0.6))
                o.parent = e
            dynamic.append((prop, e))
        elif kind == 'grip':
            bpy.ops.mesh.primitive_uv_sphere_add(radius=0.035, segments=32, ring_count=16)
            o = bpy.context.object
            bpy.ops.object.shade_smooth()
            o.data.materials.append(mat('grip', BAND_C, 0.6))
            dynamic.append((prop, o))


def end_point(spec, mh, other=None):
    if isinstance(spec, str):
        return rig.matrix_world @ mh[spec]
    w = W(spec)
    if other is not None and not TOP:
        w = w + LAT * LAT.dot(other)  # an anchor sits level with the hand, across the plane
    return w


def update_dynamic(p):
    upd()
    mh = mh_joints()
    for prop, o in dynamic:
        kind = prop[0]
        if kind in ('band', 'strap', 'stick'):
            a = end_point(prop[1], mh)
            b = end_point(prop[2], mh, a)
            if kind == 'stick':
                d = (b - a).normalized()
                a, b = a - d * 0.12, b + d * 0.12
            pts = o.data.splines[0].points
            pts[0].co = (*a, 1)
            pts[1].co = (*b, 1)
        elif kind in ('weight', 'grip'):
            s = SIDE[prop[1][-1]]
            Wm = rig.matrix_world
            h = Wm @ (P('finger3-1.' + s) * 0.55 + P('wrist.' + s) * 0.45)
            o.location = h
            if kind == 'weight':
                axis = (Wm @ P('finger1-1.' + s) - Wm @ P('finger5-1.' + s)).normalized()
                o.rotation_euler = axis.to_track_quat('Z', 'Y').to_euler()
            else:
                sq = 1 - 0.35 * p.get('breath', 0.0)
                o.scale = (1 / math.sqrt(sq), 1 / math.sqrt(sq), sq)


# ---- scene ---------------------------------------------------------------------------

def setup_scene():
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, 0))
    fl = bpy.context.object
    fl.data.materials.append(mat('floor', FLOOR))
    env.append(fl)
    if not TOP:
        back = Vector((6, 0, 20)) if VIEW == 'side' else Vector((0, 6, 20))
        rot = (0, math.radians(90), 0) if VIEW == 'side' else (math.radians(90), 0, 0)
        bpy.ops.mesh.primitive_plane_add(size=60, location=back, rotation=rot)
        wl = bpy.context.object
        m = mat('wall', WALL)
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Emission Color'].default_value = srgb(WALL)
        b.inputs['Emission Strength'].default_value = BACKDROP
        wl.data.materials.append(m)
        env.append(wl)
    w = scene.world or bpy.data.worlds.new('w')
    scene.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs['Color'].default_value = srgb((244, 243, 240))
    w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
    scene.eevee.taa_render_samples = 24
    scene.eevee.use_shadows = True
    scene.eevee.use_raytracing = False
    scene.render.resolution_x, scene.render.resolution_y = (480, 270) if SHEET else (960, 540)
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.render.image_settings.file_format = 'PNG'


def lights(cam, c):
    f = (cam.matrix_world.to_3x3() @ Vector((0, 0, -1))).normalized()
    r = (cam.matrix_world.to_3x3() @ Vector((1, 0, 0))).normalized()
    up = Vector((0, 0, 1))
    for loc, energy, size in ((c - f * 2.2 + r * 2.0 + up * 3.2, 900, 2.5), (c - f * 3.0 - r * 1.5 + up * 1.2, 250, 3.0)):
        bpy.ops.object.light_add(type='AREA', location=loc)
        L = bpy.context.object
        L.data.energy = energy
        L.data.size = size
        L.rotation_euler = (c - L.location).to_track_quat('-Z', 'Y').to_euler()


def camera(lo, hi):
    """Frame every pose, with the floor near the bottom of the picture."""
    bpy.ops.object.camera_add()
    cam = bpy.context.object
    cam.data.lens = 85
    cam.data.clip_end = 200
    if TOP:
        cx, cy = (lo.x + hi.x) / 2, (lo.y + hi.y) / 2
        width = max(hi.x - lo.x + 0.4, (hi.y - lo.y + 0.3) * 16 / 9)
        dist = width * cam.data.lens / cam.data.sensor_width
        cam.location = (cx, cy, dist)
        cam.rotation_euler = (0, 0, 0)
        target = Vector((cx, cy, 0.2))
    else:
        a0, a1 = sorted((EX.dot(lo), EX.dot(hi)))
        width = max(a1 - a0 + 0.4, (hi.z + 0.3) * 16 / 9, 1.0 * K * 16 / 9)
        height = width * 9 / 16
        target = EX * ((a0 + a1) / 2) + Vector((0, 0, height / 2 - 0.09))
        dist = width * cam.data.lens / cam.data.sensor_width
        elev = math.radians(5)
        towards = Vector((-1, 0, 0)) if VIEW == 'side' else Vector((0, -1, 0))
        cam.location = target + towards * dist * math.cos(elev) + Vector((0, 0, dist * math.sin(elev)))
        cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    lights(cam, target)
    return cam


def bbox_now():
    pts = mesh_points([o for o in human if 'high-poly' not in o.name])[::3]
    return Vector(pts.min(0).tolist()), Vector(pts.max(0).tolist())


# ---- run -------------------------------------------------------------------------------

setup_scene()
build_props()
build_dynamic()

wanted = job['targets'] if SHEET else sorted(set(job['order']) | {job['key'], job['start']})
frame_from = set(job['targets']) | set(wanted[::6])
meshes_live(False)
snaps = {}
lo, hi = Vector((1e9, 1e9, 1e9)), Vector((-1e9, -1e9, -1e9))
for i in sorted(set(wanted) | frame_from):
    e = job['poses'][i]
    apply_pose(e['pose'], e['joints'])
    snaps[i] = snapshot()
    if i in frame_from:
        a, b = bbox_now()
        lo, hi = Vector(map(min, lo, a)), Vector(map(max, hi, b))
for prop in job['props']:
    if prop[0] in ('wall', 'door', 'roller', 'ball', 'box', 'stool', 'chair', 'table', 'towel', 'mat'):
        for x in [prop[1]] + ([prop[2]] if prop[0] in ('box', 'stool', 'chair', 'table', 'towel', 'mat') else []):
            w = to3((x, 0)) * K
            lo, hi = Vector(map(min, lo, w)), Vector(map(max, hi, w))
cam = camera(lo, hi)
meshes_live(True)


def breath_meta(p):
    out = []
    for prop in job['props']:
        if prop[0] == 'breath':
            pc = world_to_camera_view(scene, cam, W((prop[1], prop[2])))
            pe = world_to_camera_view(scene, cam, W((prop[1] + prop[3], prop[2])))
            out.append(dict(x=pc.x, y=1 - pc.y, r=math.hypot(pe.x - pc.x, (pe.y - pc.y) * 9 / 16), fill=p.get('breath', 0.0)))
    return out


def render_to(path, figure_only=False):
    # Toggling visibility re-syncs the whole scene, so only when it changes.
    if scene.render.film_transparent != figure_only:
        for o in env + props_static:
            o.hide_render = figure_only
        scene.render.film_transparent = figure_only
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


meta = {'breath': {}}
if SHEET:
    os.makedirs(os.path.join(outdir, 'sheet'), exist_ok=True)
    for i in wanted:
        restore(snaps[i])
        update_dynamic(job['poses'][i]['pose'])
        render_to(os.path.join(outdir, 'sheet', '%04d.png' % i))
else:
    fdir = os.path.join(outdir, 'frames')
    os.makedirs(fdir, exist_ok=True)
    for i in sorted(set(job['order'])):
        p = job['poses'][i]['pose']
        meta['breath'][i] = breath_meta(p)
        path = os.path.join(fdir, '%04d.png' % i)
        if os.path.exists(path):
            continue
        restore(snaps[i])
        update_dynamic(p)
        render_to(path)
    for name, i, fig in (('key', job['key'], False), ('mask', job['key'], True), ('start', job['start'], False)):
        restore(snaps[i])
        p = job['poses'][i]['pose']
        update_dynamic(p)
        meta['breath'][name] = breath_meta(p)
        render_to(os.path.join(outdir, name + '.png'), fig)
json.dump(meta, open(os.path.join(outdir, 'meta.json'), 'w'))
print('DONE', job['slug'])
