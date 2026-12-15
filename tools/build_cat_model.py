"""Builds the stylised 3D cat used by the "3D" look.

Blender is a build tool only: the app, CI and the tests never need it. Written
for Blender 5.3.1; other versions may need small changes and will not give
byte-identical output.

    blender -b -P tools/build_cat_model.py -- --out assets/model/cat.glb [--renders DIR] [--no-anim]

What it makes (units are logical pixels; Blender is Z-up, the glTF export
turns that into Y-up):
  * one continuous body mesh: a smooth union of rounded shapes meshed with
    surface nets, so legs, tail, ears and neck join without seams (it is not
    built with the Skin modifier: that left creases at the head and legs),
    with automatic weights on a 24-bone armature (spine, neck, head, ears,
    three bones per leg, five tail bones; the scruff is the top of the neck);
  * separate small parts: eyes, pupils, an eye Shine (the catchlight), nose, a
    small mouth, inner ears, collar and tag. The collar and tag take the skin
    weights of the body under them, so they bend with the neck;
  * materials Coat, Eye, Pupil, Shine, Nose, EarIn, Collar, Tag;
  * COLOR_0 on every vertex, region masks for the coat shader:
      R chest and belly, G lower legs and paws, B muzzle and cheeks,
      A tail tip (all 0 on the small parts);
  * shape keys blink, happy, sleep, wide, twitch (one ear flick), fluffCheeks
    and fluffTail (long-haired coats). The mouth is tagged by its own vertex
    group while building, so `happy` lifts its corners and nothing else;
  * 14 animation clips on the armature (walk, stand, sit, loaf, sleep, stretch,
    jump, fall, climb, held, pet, bellyroll, bat, cuddle), each a named action
    on its own NLA track, exported as glTF animations at 30 fps. They are
    written as poses in code (see the Animation section), never touch the face
    keys, and leave the root in place: the app moves her;
  * standing at rest: feet on y = 0, facing +X, ear tips near y = 31.

--renders DIR writes 512 px stills (rest pose from several angles, each shape
key, two preview coats, the masks, one frame from the middle of every clip and
six frames of the walk) and sheet.png, a labelled contact sheet. The sheet
needs Pillow: pass --sheet-python <python with Pillow> if the python on the
PATH has none.
"""
import argparse
import math
import os
import subprocess
import sys

try:
    import bpy
    import bmesh
    from mathutils import Vector, Matrix, Quaternion
    from mathutils.bvhtree import BVHTree
    from mathutils.kdtree import KDTree
    import numpy as np
except ImportError:  # run with a plain python: only the contact sheet is available
    bpy = None

# --------------------------------------------------------------------------
# Shape data (Blender axes: +X forward, +Y her left, +Z up; 1 unit = 1 px)
# --------------------------------------------------------------------------

# Skin graph: name -> (x, y, z, radius). *_L nodes are mirrored to *_R.
NODES = {
    # spine, rump to head
    'rump': (-9.5, 0, 13.4, 6.0),
    'hip': (-6.0, 0, 13.8, 6.4),
    'mid': (-1.0, 0, 14.0, 6.1),
    'chest': (3.6, 0, 13.8, 6.5),
    'neck': (6.9, 0, 17.0, 5.3),
    'head': (11.0, 0, 19.8, 7.2),
    'muzzle': (16.4, 0, 17.4, 3.4),
    # ears (base, tip)
    'earB_L': (7.6, 6.4, 25.2, 2.7),
    'earT_L': (6.8, 8.4, 30.6, 0.55),
    # front leg (shoulder, wrist, paw)
    'fsh_L': (2.8, 4.2, 11.0, 3.4),
    'fwr_L': (3.2, 4.0, 5.2, 2.7),
    'fpaw_L': (4.2, 4.0, 1.7, 2.9),
    # hind leg (thigh, knee, hock, paw)
    'hth_L': (-8.0, 4.9, 11.0, 4.4),
    'hkn_L': (-5.8, 4.8, 6.4, 3.2),
    'hhk_L': (-9.2, 4.4, 3.7, 2.6),
    'hpaw_L': (-7.0, 4.4, 1.7, 2.9),
    # tail
    'tl1': (-12.5, 0, 13.6, 3.3),
    'tl2': (-18.0, 0, 13.2, 3.4),
    'tl3': (-23.5, 0, 15.4, 3.5),
    'tl4': (-26.5, 0, 19.2, 3.4),
    'tl5': (-26.0, 0, 21.2, 3.2),
    'tl6': (-22.9, 0, 23.0, 2.6),
}
HEAD_RADII = (8.2, 10.0, 7.8)   # x, y, z radii of the round head

# Bones: name -> (head node/pos, tail node/pos, parent). Positions by node name
# or explicit (x, y, z). "_L" bones are mirrored to "_R" (Blender names use
# underscores, not dots, because three.js strips dots from node names).
BONES = [
    ('pelvis', 'rump', 'hip', None),
    ('spine1', 'hip', 'mid', 'pelvis'),
    ('spine2', 'mid', 'chest', 'spine1'),
    ('neck', 'chest', 'neck', 'spine2'),   # its tail is the scruff point
    ('head', 'neck', (11.0, 0, 26.0), 'neck'),
    ('ear_L', 'earB_L', 'earT_L', 'head'),
    ('front_upper_L', 'fsh_L', 'fwr_L', 'spine2'),
    ('front_lower_L', 'fwr_L', 'fpaw_L', 'front_upper_L'),
    ('front_paw_L', 'fpaw_L', (6.4, 4.1, 1.0), 'front_lower_L'),
    ('hind_upper_L', 'hth_L', 'hkn_L', 'pelvis'),
    ('hind_lower_L', 'hkn_L', 'hhk_L', 'hind_upper_L'),
    ('hind_paw_L', 'hhk_L', 'hpaw_L', 'hind_lower_L'),
    ('tail1', 'tl1', 'tl2', 'pelvis'),
    ('tail2', 'tl2', 'tl3', 'tail1'),
    ('tail3', 'tl3', 'tl4', 'tail2'),
    ('tail4', 'tl4', 'tl5', 'tail3'),
    ('tail5', 'tl5', 'tl6', 'tail4'),
]

MATERIALS = [  # (name, flat preview colour, sRGB)
    ('Coat', (0.55, 0.38, 0.22)),
    ('Eye', (0.72, 0.78, 0.20)),
    ('Pupil', (0.05, 0.04, 0.04)),
    ('Nose', (0.92, 0.50, 0.55)),
    ('EarIn', (0.93, 0.62, 0.62)),
    ('Collar', (0.52, 0.22, 0.78)),
    ('Tag', (0.96, 0.80, 0.25)),
    ('Shine', (1.0, 1.0, 1.0)),
]
MAT_INDEX = {n: i for i, (n, _) in enumerate(MATERIALS)}

EAR_TIP_TARGET = 31.0


# --------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------

def srgb(c):
    """sRGB triple to linear (Blender stores linear)."""
    def f(v):
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (f(c[0]), f(c[1]), f(c[2]))


def smoothstep(a, b, x):
    if a == b:
        return 1.0 if x >= b else 0.0
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def lerp3(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def seg_dist(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
    return (p - (a + ab * t)).length, t


class Graph:
    """Node positions after the final z shift, with the mirrored side."""

    def __init__(self, shift):
        self.shift = shift
        self.pos = {}
        self.rad = {}
        for k, (x, y, z, r) in NODES.items():
            names = [(k, y)]
            if k.endswith('_L'):
                names = [(k, y), (k[:-2] + '_R', -y)]
            for n, yy in names:
                self.pos[n] = Vector((x, yy, z - shift))
                self.rad[n] = r

    def p(self, ref):
        if isinstance(ref, str):
            return self.pos[ref].copy()
        return Vector((ref[0], ref[1], ref[2] - self.shift))


# --------------------------------------------------------------------------
# Building blocks
# --------------------------------------------------------------------------

def new_object(name, me, link=True):
    ob = bpy.data.objects.new(name, me)
    if link:
        bpy.context.scene.collection.objects.link(ob)
    return ob


def make_materials():
    mats = {}
    for name, col in MATERIALS:
        m = bpy.data.materials.new(name)
        c = srgb(col)
        m.diffuse_color = (c[0], c[1], c[2], 1.0)
        m.use_nodes = True
        bsdf = m.node_tree.nodes.get('Principled BSDF')
        if bsdf:
            bsdf.inputs['Base Color'].default_value = (c[0], c[1], c[2], 1.0)
            bsdf.inputs['Roughness'].default_value = 0.9
        mats[name] = m
    return mats


# --------------------------------------------------------------------------
# The body: a smooth union of rounded shapes, meshed with surface nets.
# Every join is a soft blend, so legs, tail, ears and neck have no seams.
# --------------------------------------------------------------------------

CELL = 0.85          # grid cell size of the body mesh, in px
RELAX_PASSES = 4     # smoothing passes (each followed by a pull back onto the shape)
EAR_THICKNESS = 0.55  # the ears are flattened to this fraction of their width


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0.0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def sd_cone(P, a, b, ra, rb):
    """Distance to a capsule whose radius changes from ra to rb."""
    a = np.asarray(a, float)
    ab = np.asarray(b, float) - a
    t = np.clip(((P - a) @ ab) / (ab @ ab), 0.0, 1.0)
    c = a + t[:, None] * ab
    return np.linalg.norm(P - c, axis=1) - (ra + (rb - ra) * t)


def sd_ellipsoid(P, c, r):
    r = np.asarray(r, float)
    q = (P - np.asarray(c, float)) / r
    return (np.linalg.norm(q, axis=1) - 1.0) * float(r.min())


def sd_flat_cone(P, a, b, ra, rb, thick):
    """A capsule squashed to `thick` of its width along the front-back axis."""
    a = np.asarray(a, float)
    ax = np.asarray(b, float) - a
    ax_n = ax / np.linalg.norm(ax)
    d = np.array([1.0, 0, 0])
    d = d - ax_n * d.dot(ax_n)
    d /= np.linalg.norm(d)
    Q = P - a
    along = (Q @ d)[:, None]
    Q = Q + d[None, :] * along * (1.0 / thick - 1.0)
    return sd_cone(Q + a, a, b, ra, rb) * thick


def body_sdf(P, g):
    """Signed distance of the whole cat (negative inside)."""
    p = g.p

    def tube(a, b):
        return sd_cone(P, p(a), p(b), g.rad[a], g.rad[b])

    sides = ('L', 'R')
    # torso, neck, tail
    f = tube('rump', 'hip')
    for a, b in (('hip', 'mid'), ('mid', 'chest'), ('chest', 'neck')):
        f = smin(f, tube(a, b), 3.0)
    tail = tube('tl1', 'tl2')
    for a, b in (('tl2', 'tl3'), ('tl3', 'tl4'), ('tl4', 'tl5'), ('tl5', 'tl6')):
        tail = smin(tail, tube(a, b), 2.0)
    f = smin(f, tail, 3.5)
    # a fuller chest, so the bib reads from the front
    f = smin(f, sd_ellipsoid(P, (8.6, 0, 10.4), (3.9, 4.7, 4.6)), 3.0)
    # head: a round ellipsoid, small muzzle, full cheeks
    head = sd_ellipsoid(P, p('head') + Vector((0.0, 0, 0.1)), HEAD_RADII)
    head = smin(head, sd_ellipsoid(P, (16.0, 0, 16.8), (3.9, 4.4, 3.1)), 3.0)
    for s in (1, -1):
        head = smin(head, sd_ellipsoid(P, (12.4, s * 7.0, 16.8), (4.0, 3.3, 3.3)), 3.2)
    neck = tube('neck', 'head')
    f = smin(f, smin(head, neck, 4.0), 3.5)
    # ears
    for s in sides:
        ear = sd_flat_cone(P, p('earB_' + s), p('earT_' + s),
                           g.rad['earB_' + s], g.rad['earT_' + s], EAR_THICKNESS)
        f = smin(f, ear, 1.6)
    # legs
    for s in sides:
        sg = 1 if s == 'L' else -1
        leg = tube('fsh_' + s, 'fwr_' + s)
        leg = smin(leg, tube('fwr_' + s, 'fpaw_' + s), 1.5)
        leg = smin(leg, sd_ellipsoid(P, (4.7, sg * 4.1, 1.7), (4.3, 3.2, 2.6)), 1.5)
        f = smin(f, leg, 1.8)
        hind = sd_ellipsoid(P, (-8.0, sg * 5.0, 10.4), (5.8, 4.3, 5.4))
        hind = smin(hind, tube('hkn_' + s, 'hhk_' + s), 2.5)
        hind = smin(hind, tube('hhk_' + s, 'hpaw_' + s), 1.5)
        hind = smin(hind, sd_ellipsoid(P, (-6.5, sg * 4.4, 1.7), (4.6, 3.3, 2.6)), 1.5)
        f = smin(f, hind, 2.2)
    # flat feet on the floor (y = 0 in the exported model)
    return smax(f, -P[:, 2], 0.5)


def surface_nets(F, origin, h):
    """Naive surface nets on a grid of signed distances: (verts, quads)."""
    nx, ny, nz = F.shape
    inside = F < 0
    s = np.zeros((nx - 1, ny - 1, nz - 1), dtype=np.int8)
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                s += inside[a:nx - 1 + a, b:ny - 1 + b, c:nz - 1 + c]
    mixed = (s > 0) & (s < 8)
    cells = np.argwhere(mixed)
    index = -np.ones(mixed.shape, dtype=np.int64)
    index[mixed] = np.arange(len(cells))
    acc = np.zeros((len(cells), 3))
    cnt = np.zeros(len(cells))
    corners = [(a, b, c) for a in (0, 1) for b in (0, 1) for c in (0, 1)]
    for p in corners:
        for q in corners:
            if p < q and sum(abs(p[i] - q[i]) for i in range(3)) == 1:
                f0 = F[cells[:, 0] + p[0], cells[:, 1] + p[1], cells[:, 2] + p[2]]
                f1 = F[cells[:, 0] + q[0], cells[:, 1] + q[1], cells[:, 2] + q[2]]
                m = (f0 < 0) != (f1 < 0)
                t = f0[m] / (f0[m] - f1[m])
                p0 = cells[m] + np.array(p)
                p1 = cells[m] + np.array(q)
                acc[m] += p0 + t[:, None] * (p1 - p0)
                cnt[m] += 1
    verts = origin + h * (acc / cnt[:, None])
    quads = []
    for axis in range(3):
        u, v = (axis + 1) % 3, (axis + 2) % 3
        sl = [slice(1, n - 1) for n in F.shape]
        sl[axis] = slice(0, F.shape[axis] - 1)
        sl2 = list(sl)
        sl2[axis] = slice(1, F.shape[axis])
        flip = inside[tuple(sl)] != inside[tuple(sl2)]
        ids = np.argwhere(flip)
        base = ids + np.array([1 if i != axis else 0 for i in range(3)])
        start_in = inside[tuple(base[:, i] for i in range(3))]
        offs = ((-1, -1), (0, -1), (0, 0), (-1, 0))
        cell_ids = []
        for du, dv in offs:
            c = base.copy()
            c[:, u] += du
            c[:, v] += dv
            cell_ids.append(index[c[:, 0], c[:, 1], c[:, 2]])
        quad = np.stack(cell_ids, axis=1)
        quad[start_in] = quad[start_in][:, ::-1]
        quads.append(quad)
    return verts, np.concatenate(quads)


def body_mesh(g):
    h = CELL
    lo = np.array([-33.0, -13.0, -2.0])
    hi = np.array([25.0, 13.0, 35.0])
    n = np.ceil((hi - lo) / h).astype(int) + 1
    xs = lo[0] + h * np.arange(n[0])
    ys = lo[1] + h * np.arange(n[1])
    zs = lo[2] + h * np.arange(n[2])
    P = np.stack(np.meshgrid(xs, ys, zs, indexing='ij'), axis=-1).reshape(-1, 3)
    F = body_sdf(P, g).reshape(n[0], n[1], n[2])
    verts, quads = surface_nets(F, lo, h)
    bm = bmesh.new()
    bv = [bm.verts.new(tuple(v)) for v in verts]
    bm.verts.ensure_lookup_table()
    for q in quads:
        try:
            bm.faces.new([bv[i] for i in q])
        except ValueError:
            pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # smooth, then pull the vertices back onto the exact shape
    for _ in range(RELAX_PASSES):
        bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=0.6,
                              use_axis_x=True, use_axis_y=True, use_axis_z=True)
        pts = np.array([tuple(v.co) for v in bm.verts])
        fv = body_sdf(pts, g)
        eps = 0.05
        grad = np.stack([
            body_sdf(pts + np.array([eps, 0, 0]), g) - body_sdf(pts - np.array([eps, 0, 0]), g),
            body_sdf(pts + np.array([0, eps, 0]), g) - body_sdf(pts - np.array([0, eps, 0]), g),
            body_sdf(pts + np.array([0, 0, eps]), g) - body_sdf(pts - np.array([0, 0, eps]), g)],
            axis=1) / (2 * eps)
        gn = np.maximum((grad ** 2).sum(axis=1), 1e-6)
        pts = pts - (fv / gn)[:, None] * grad * 0.9
        for v, q in zip(bm.verts, pts):
            v.co = Vector((float(q[0]), float(q[1]), max(float(q[2]), 0.0)))
    me = bpy.data.meshes.new('Cat')
    bm.to_mesh(me)
    bm.free()
    me.update()
    return me



def bvh_of(me):
    bm = bmesh.new()
    bm.from_mesh(me)
    bvh = BVHTree.FromBMesh(bm)
    bm.free()
    return bvh


def surface_hit(bvh, origin, direction):
    hit = bvh.ray_cast(origin, direction)
    if hit[0] is None:
        raise RuntimeError('ray missed the body from %s' % (tuple(origin),))
    return hit[0], hit[1]


def frame_from_normal(n):
    """Orthonormal frame (n, horizontal, vertical) for a surface point."""
    n = n.normalized()
    h = Vector((0, 1, 0)) - n * n.y
    if h.length < 1e-4:
        h = Vector((0, 1, 0))
    h.normalize()
    v = n.cross(h)
    if v.z < 0:
        v = -v
        h = -h
    return n, h, v


def ellipsoid(name, centre, frame, radii, mat, segs=20, rings=12, flat_back=False):
    """UV sphere scaled along the frame (n, h, v) by radii (rn, rh, rv)."""
    n, h, v = frame
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    m = Matrix(((n.x, h.x, v.x), (n.y, h.y, v.y), (n.z, h.z, v.z)))
    for vert in bm.verts:
        c = vert.co
        local = Vector((c.x * radii[0], c.y * radii[1], c.z * radii[2]))
        vert.co = centre + m @ local
    for f in bm.faces:
        f.smooth = True
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    ob = new_object(name, me)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def make_mouth(bvh, nose_z, mats):
    """A tiny 'w' mouth under the nose: a chain of small flat beads on the face."""
    pts = []
    z0 = nose_z - 1.25
    for i in range(4):                       # the stem
        pts.append((0.0, z0 - 1.0 * i / 3.0))
    zs = z0 - 1.0
    for sgn in (1, -1):                      # two small arcs, bowl-shaped
        for i in range(1, 8):
            t = i / 7.0
            pts.append((sgn * 2.1 * t, zs - 0.75 * math.sin(math.pi * t) + 0.35 * t))
    bm = bmesh.new()
    for y, z in pts:
        hit, nrm = surface_hit(bvh, Vector((40, y, z)), Vector((-1, 0, 0)))
        n, h, v = frame_from_normal(nrm)
        m = Matrix(((n.x, h.x, v.x), (n.y, h.y, v.y), (n.z, h.z, v.z)))
        res = bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=5, radius=1.0)
        for vert in res['verts']:
            c = vert.co
            vert.co = hit + n * 0.02 + m @ Vector((c.x * 0.16, c.y * 0.24, c.z * 0.24))
    me = bpy.data.meshes.new('Mouth')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mats['Pupil'])
    for p in me.polygons:
        p.use_smooth = True
    return new_object('Mouth', me)


def make_collar(bvh, g, mats):
    """A band that follows the neck, found by casting rays at the body."""
    centre = g.p('neck').lerp(g.p('chest'), 0.3) + Vector((0.4, 0, 0))
    axis = (g.p('neck') - g.p('chest')).normalized()
    side = Vector((0, 1, 0))
    up = axis.cross(side).normalized()
    side = up.cross(axis).normalized()
    n_ring = 36
    ring = []
    for i in range(n_ring):
        ang = 2 * math.pi * i / n_ring
        d = side * math.cos(ang) + up * math.sin(ang)
        origin = centre + d * 14.0
        hit, nrm = surface_hit(bvh, origin, -d)
        ring.append((hit, nrm, d))
    bm = bmesh.new()
    prof = 8
    half_w, thick = 1.25, 0.55
    rows = []
    for hit, nrm, d in ring:
        base = hit + d * 0.05
        row = []
        for k in range(prof):
            a = 2 * math.pi * k / prof
            row.append(bm.verts.new(base + axis * (math.cos(a) * half_w)
                                    + d * (math.sin(a) * thick + thick * 0.55)))
        rows.append(row)
    for i in range(n_ring):
        r0, r1 = rows[i], rows[(i + 1) % n_ring]
        for k in range(prof):
            f = bm.faces.new((r0[k], r0[(k + 1) % prof], r1[(k + 1) % prof], r1[k]))
            f.smooth = True
    bm.normal_update()
    me = bpy.data.meshes.new('Collar')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mats['Collar'])
    for p in me.polygons:
        p.use_smooth = True
    ob = new_object('Collar', me)
    # the tag hangs at the front of the collar
    dirv = Vector((0.45, 0, -0.9)).normalized()
    dirv = (dirv - axis * dirv.dot(axis)).normalized()
    best = max(ring, key=lambda r: r[2].dot(dirv))
    hit, nrm, dd = best
    tag_c = hit + dd * 0.9 - Vector((0, 0, 1.3))
    tn, th, tv = frame_from_normal(dd)
    tag = ellipsoid('Tag', tag_c, (tn, th, tv), (0.35, 1.5, 1.5), mats['Tag'], segs=20, rings=10)
    return ob, tag, dict(centre=centre, axis=axis)


# --------------------------------------------------------------------------
# Masks, preview painting
# --------------------------------------------------------------------------

def region_masks(p, n, g):
    """(chest/belly, socks, muzzle/cheeks, tail tip) for a coat vertex."""
    # chest and belly: a bib down the front of the chest, and the underside
    chest = g.p('chest')
    bib_a = chest + Vector((6.4, 0, -0.2))
    bib_b = chest + Vector((5.6, 0, -7.0))
    d_bib, _ = seg_dist(p, bib_a, bib_b)
    bib = (1.0 - smoothstep(4.4, 7.2, d_bib)) * smoothstep(-0.3, 0.25, n.x)
    if p.z > chest.z + 3.2 or p.x < chest.x - 1.0:
        bib = 0.0
    belly = smoothstep(-0.15, -0.55, n.z) * smoothstep(-10.5, -6.0, p.x) * (1.0 - smoothstep(2.0, 5.5, p.x))
    belly *= 1.0 - smoothstep(9.5, 12.0, p.z) if p.z > 9.5 else 1.0
    r = max(bib, belly * 0.95)
    # socks: lower legs and paws, not the tail
    s = 0.0
    for leg in ('front_L', 'front_R', 'hind_L', 'hind_R'):
        if leg.startswith('front'):
            side = leg[-1]
            a, b = g.p('fwr_' + side), g.p('fpaw_' + side)
        else:
            side = leg[-1]
            a, b = g.p('hhk_' + side), g.p('hpaw_' + side)
        dist, _ = seg_dist(p, a, b)
        s = max(s, 1.0 - smoothstep(3.6, 5.2, dist))
    s *= 1.0 - smoothstep(5.0, 8.2, p.z)
    if p.x < -11.5 and p.z > 5.5:
        s = 0.0
    # muzzle and cheeks: anisotropic distance from the muzzle centre
    mc = g.p('muzzle') + Vector((-1.2, 0, -0.8))
    dm = Vector(((p.x - mc.x) * 1.0, (p.y - mc.y) * 0.62, (p.z - mc.z) * 1.15)).length
    b = (1.0 - smoothstep(4.2, 8.0, dm))
    if p.x < 7.0:
        b = 0.0
    # tail tip
    tip = g.p('tl6')
    dt = (p - tip).length
    a = (1.0 - smoothstep(2.0, 5.2, dt)) if p.x < -13.5 else 0.0
    return r, s, b, a


def stripes(p):
    """Tabby stripes, 0..1 (1 = dark)."""
    s = math.sin(1.0 * p.x + 1.3 * math.sin(0.28 * p.z) + 0.6 * math.sin(0.4 * p.y))
    return smoothstep(0.5, 0.72, s)


def tail_rings(p, g):
    best = 99.0
    pts = [g.p(n) for n in ('tl1', 'tl2', 'tl3', 'tl4', 'tl5', 'tl6')]
    run = 0.0
    out = 0.0
    for i in range(len(pts) - 1):
        d, t = seg_dist(p, pts[i], pts[i + 1])
        L = (pts[i + 1] - pts[i]).length
        if d < best:
            best = d
            out = run + t * L
        run += L
    return out


def paint_values(p, n, mask, mat, coat, g):
    """Preview colour (sRGB tuple) of one vertex under a preview coat."""
    name = MATERIALS[mat][0]
    if name != 'Coat':
        if name == 'Collar':
            return coat['collar']
        return MATERIALS[mat][1]
    r, s, b, a = mask
    base = coat['base']
    dark = coat['stripe']
    st = stripes(p)
    # forehead lines and cheek bars
    if p.x > 6.5 and p.z > 15.5:
        st = 0.0 if (abs(p.y) > 3.6 or p.z < 24.5) else smoothstep(0.55, 0.85, math.cos(p.y * 1.9)) * 0.9
    if p.x < -12.8:
        ring = math.sin(tail_rings(p, g) * 0.95)
        st = smoothstep(0.2, 0.6, ring)
    if p.z < 7 and p.x > -12:
        st *= 0.6
    col = lerp3(base, dark, st * coat['stripe_amt'])
    if coat.get('patches'):
        col = coat['patches'](p, col, st, g)
    col = lerp3(col, coat['light'], b * coat['light_amt'])
    if a > 0:
        col = lerp3(col, coat['tip'], a)
    col = lerp3(col, coat['white'], max(r * coat['chest'], s * coat['socks'], b * coat['muzzle_white']))
    return col


def tabby_coat():
    return dict(
        base=(0.62, 0.46, 0.29), stripe=(0.30, 0.19, 0.11), stripe_amt=0.85,
        light=(0.78, 0.64, 0.46), light_amt=0.75, tip=(0.18, 0.12, 0.08),
        white=(1, 1, 1), chest=0.0, socks=0.0, muzzle_white=0.0,
        collar=(0.50, 0.22, 0.80), patches=None)


def calico_patches(p, col, st, g):
    # a dark patch over the back and the right side of the face, the left
    # side of the face and the rest stay orange
    dark = (0.16, 0.11, 0.09)
    back = smoothstep(14.0, 15.5, p.z) * (1.0 - smoothstep(-5.0, 1.0, p.x)) * smoothstep(-15.0, -9.0, p.x)
    face_r = smoothstep(2.0, 4.0, -p.y) * smoothstep(21.5, 23.5, p.z) * smoothstep(5.0, 8.0, p.x)
    m = max(back, face_r)
    col = lerp3(col, lerp3(dark, (0.30, 0.20, 0.12), st * 0.5), m)
    return col


def calico_coat():
    return dict(
        base=(0.88, 0.52, 0.20), stripe=(0.62, 0.30, 0.10), stripe_amt=0.8,
        light=(0.96, 0.84, 0.66), light_amt=0.55, tip=(0.50, 0.25, 0.08),
        white=(0.97, 0.96, 0.94), chest=1.0, socks=1.0, muzzle_white=0.55,
        collar=(0.85, 0.12, 0.12), patches=calico_patches)


def debug_coat(channel):
    # grey coat with one mask shown in a hot colour
    return dict(mask=channel)


# --------------------------------------------------------------------------
# The whole model
# --------------------------------------------------------------------------

class Model:
    pass


def set_color_attr(me, name, values):
    attr = me.color_attributes.get(name)
    if attr is None:
        attr = me.color_attributes.new(name, 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(values):
        attr.data[i].color = v
    return attr


def names_of(M, vi):
    return MATERIALS[M.vmat[vi]][0]


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    mats = make_materials()
    M = Model()
    M.mats = mats

    g = Graph(0.0)
    M.g = g

    # --- body ----------------------------------------------------------
    me = body_mesh(g)
    me.materials.append(mats['Coat'])
    for p in me.polygons:
        p.use_smooth = True
    body = new_object('Cat', me)
    bvh = bvh_of(me)

    # --- armature ------------------------------------------------------
    arm_data = bpy.data.armatures.new('CatArmature')
    arm = new_object('Armature', arm_data)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    made = {}
    for name, a, b, parent in BONES:
        for side in (('_L', '_R') if name.endswith('_L') else ('',)):
            nm = name[:-2] + side if side else name
            ha = g.p(a.replace('_L', side) if isinstance(a, str) else a)
            hb = g.p(b.replace('_L', side) if isinstance(b, str) else b)
            if side == '_R' and not isinstance(a, str):
                ha.y = -ha.y
            if side == '_R' and not isinstance(b, str):
                hb.y = -hb.y
            eb = arm_data.edit_bones.new(nm)
            eb.head, eb.tail = ha, hb
            eb.roll = 0.0
            made[nm] = (eb, parent.replace('_L', side) if parent and parent.endswith('_L') else parent)
    for nm, (eb, parent) in made.items():
        if parent:
            eb.parent = made[parent][0]
    bpy.ops.object.mode_set(mode='OBJECT')
    M.arm = arm

    # --- automatic weights for the body -------------------------------
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')

    # --- masks on the body ---------------------------------------------
    nrm = [v.normal.copy() for v in me.vertices]
    masks = []
    for v, n in zip(me.vertices, nrm):
        masks.append(region_masks(v.co, n, g))
    M.body_vcount = len(me.vertices)

    # --- small parts ---------------------------------------------------
    parts = []   # (object, bone name or None)
    M.eye_frames = {}
    head_c = g.p('head')
    for side, sgn in (('L', 1), ('R', -1)):
        origin = Vector((40, sgn * 4.4, head_c.z + 0.6))
        hit, nr = surface_hit(bvh, origin, Vector((-1, 0, 0)))
        fr = frame_from_normal(nr)
        centre = hit - fr[0] * 0.55
        eye = ellipsoid('Eye_' + side, centre, fr, (0.7, 2.3, 2.9), mats['Eye'], segs=24, rings=14)
        pc = centre + fr[0] * 0.38 + fr[2] * -0.1
        pupil = ellipsoid('Pupil_' + side, pc, fr, (0.5, 1.3, 1.95), mats['Pupil'], segs=20, rings=12)
        M.eye_frames[side] = (centre, fr)
        shine_c = pc + fr[0] * 0.42 + fr[1] * -0.5 + fr[2] * 0.8
        shine = ellipsoid('Shine_' + side, shine_c, fr, (0.3, 0.62, 0.62), mats['Shine'], segs=12, rings=8)
        parts += [(eye, 'head'), (pupil, 'head'), (shine, 'head')]
    # nose
    hit, nr = surface_hit(bvh, Vector((40, 0, g.p('muzzle').z + 1.0)), Vector((-1, 0, 0)))
    fr = frame_from_normal(nr)
    nose = ellipsoid('Nose', hit - fr[0] * 0.2, fr, (0.85, 1.55, 1.05), mats['Nose'], segs=16, rings=10)
    parts.append((nose, 'head'))
    mouth = make_mouth(bvh, hit.z, mats)
    parts.append((mouth, 'head'))
    # inner ears
    for side, sgn in (('L', 1), ('R', -1)):
        b = g.p('earB_' + side)
        t = g.p('earT_' + side)
        a = (t - b).normalized()
        mid = b.lerp(t, 0.5)
        origin = mid + Vector((9, 0, 0))
        hit, nr = surface_hit(bvh, origin, Vector((-1, 0, 0)))
        n_ = nr.normalized()
        v_ = (a - n_ * a.dot(n_)).normalized()
        h_ = v_.cross(n_).normalized()
        ear_in = ellipsoid('EarIn_' + side, hit - n_ * 0.12, (n_, h_, v_), (0.55, 1.5, 3.1), mats['EarIn'], segs=16, rings=10)
        parts.append((ear_in, 'ear_' + side))
    # collar and tag
    collar, tag, cinfo = make_collar(bvh, g, mats)
    parts += [(collar, 'neck'), (tag, 'neck')]

    # vertex groups and attributes on the parts, then join into the body
    for ob, bone in parts:
        vg = ob.vertex_groups.new(name=bone)
        vg.add(list(range(len(ob.data.vertices))), 1.0, 'REPLACE')
        zero = [(0.0, 0.0, 0.0, 0.0)] * len(ob.data.vertices)
        set_color_attr(ob.data, 'COLOR_0', zero)
        set_color_attr(ob.data, 'PREVIEW', zero)
    # the mouth has its own vertex group, so no key can mistake it for a pupil
    mouth.vertex_groups.new(name='Mouth').add(list(range(len(mouth.data.vertices))), 1.0, 'REPLACE')
    set_color_attr(me, 'COLOR_0', [(m[0], m[1], m[2], m[3]) for m in masks])
    set_color_attr(me, 'PREVIEW', [(0, 0, 0, 1)] * len(me.vertices))
    bpy.ops.object.select_all(action='DESELECT')
    for ob, _ in parts:
        ob.select_set(True)
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    me = body.data
    M.body = body
    M.g = g

    # materials: make sure every slot is in the contract order
    names = [s.material.name for s in body.material_slots]
    M.slot_names = names

    # per-vertex info used by the preview painter and the shape keys
    vmat = [0] * len(me.vertices)
    for pl in me.polygons:
        mname = names[pl.material_index]
        for vi in pl.vertices:
            vmat[vi] = MAT_INDEX[mname]
    M.vmat = vmat
    ca = me.color_attributes['COLOR_0']
    M.vmask = [tuple(ca.data[i].color) for i in range(len(me.vertices))]
    M.vnorm = [v.normal.copy() for v in me.vertices]
    mouth_idx = body.vertex_groups['Mouth'].index
    M.mouth_verts = [v.index for v in me.vertices if any(ge.group == mouth_idx for ge in v.groups)]

    # the collar and its tag ride on the neck skin: they take the skin weights of
    # the nearest body vertex, so they bend with the neck instead of floating off it
    kd = KDTree(M.body_vcount)
    for i in range(M.body_vcount):
        kd.insert(me.vertices[i].co, i)
    kd.balance()
    for v in me.vertices:
        if v.index < M.body_vcount or names_of(M, v.index) not in ('Collar', 'Tag'):
            continue
        for ge in list(v.groups):
            body.vertex_groups[ge.group].remove([v.index])
        _, j, _ = kd.find(v.co)
        for ge in list(me.vertices[j].groups):
            if body.vertex_groups[ge.group].name != 'Mouth':
                body.vertex_groups[ge.group].add([v.index], ge.weight, 'REPLACE')

    # vertex weights by bone for shape keys
    M.weights = {}
    for vg in body.vertex_groups:
        M.weights[vg.name] = {}
    for v in me.vertices:
        for ge in v.groups:
            M.weights[body.vertex_groups[ge.group].name][v.index] = ge.weight

    add_shape_keys(M)

    # keep the armature modifier, ensure the parent
    M.bvh = bvh
    return M


# --------------------------------------------------------------------------
# Shape keys
# --------------------------------------------------------------------------

def add_shape_keys(M):
    body = M.body
    me = body.data
    body.shape_key_add(name='Basis', from_mix=False)
    basis = [v.co.copy() for v in me.vertices]
    eye_verts = {'L': [], 'R': []}
    pupil_verts = {'L': [], 'R': []}
    shine_verts = {'L': [], 'R': []}
    mouth_set = set(M.mouth_verts)
    for pl in me.polygons:
        mname = M.slot_names[pl.material_index]
        for vi in pl.vertices:
            side = 'L' if basis[vi].y > 0 else 'R'
            if mname == 'Eye' and vi not in eye_verts[side]:
                eye_verts[side].append(vi)
            if mname == 'Pupil' and vi not in mouth_set and vi not in pupil_verts[side]:
                pupil_verts[side].append(vi)
            if mname == 'Shine' and vi not in shine_verts[side]:
                shine_verts[side].append(vi)

    def key(name):
        k = body.shape_key_add(name=name, from_mix=False)
        k.slider_min, k.slider_max = 0.0, 1.0
        return k

    def eye_edit(k, ky_eye, kx_eye, ky_pup, kx_pup, sink, arch_pup, arch_eye=0.0, lift=0.0, shine=None):
        for side in ('L', 'R'):
            centre, (n, h, v) = M.eye_frames[side]
            for vi_list, ky, kx, arch, sk in ((eye_verts[side], ky_eye, kx_eye, arch_eye, sink),
                                              (pupil_verts[side], ky_pup, kx_pup, arch_pup, 0.0),
                                              (shine_verts[side], shine[0], shine[1], 0.0, shine[2])):
                for vi in vi_list:
                    d = basis[vi] - centre
                    a, b_, c = d.dot(n), d.dot(h), d.dot(v)
                    hw = 2.3
                    cc = c * ky + lift + arch * (1.0 - min(1.0, (b_ * kx / hw) ** 2))
                    k.data[vi].co = centre + n * (a - sk) + h * (b_ * kx) + v * cc

    # blink: lids shut (eye sinks away, the pupil becomes a thin dark line)
    k = key('blink')
    eye_edit(k, 0.1, 1.0, 0.10, 1.55, 1.3, 0.0, shine=(0.1, 1.0, 2.6))
    # happy: the line curves up into an arch ^ ^
    k = key('happy')
    eye_edit(k, 0.1, 1.0, 0.16, 1.5, 1.3, 0.85, lift=-0.2, shine=(0.1, 1.0, 2.6))
    for vi in M.mouth_verts:   # a smile: the corners of the mouth lift
        d = basis[vi]
        k.data[vi].co = d + Vector((0, 0, 0.55 * min(1.0, abs(d.y) / 2.1) ** 1.5))
    # sleep: closed, curving gently down like a sleeping cat
    k = key('sleep')
    eye_edit(k, 0.1, 1.0, 0.13, 1.55, 1.3, -0.55, lift=0.15, shine=(0.1, 1.0, 2.6))
    # wide: bigger eyes, big pupils
    k = key('wide')
    eye_edit(k, 1.15, 1.12, 1.25, 1.3, 0.0, 0.0, shine=(1.2, 1.25, -0.1))
    # twitch: one ear (her left) flicks out and down
    k = key('twitch')
    b = M.g.p('earB_L')
    wL = M.weights.get('ear_L', {})
    axis = Vector((1, 0, 0))   # flick about the front-back axis through the ear base
    ang = math.radians(-26)
    rot = Matrix.Rotation(ang, 3, axis)
    for vi, w in wL.items():
        if w < 0.05:
            continue
        p = basis[vi]
        q = b + rot @ (p - b)
        q += Vector((-0.6, 0, 0)) * w
        k.data[vi].co = p.lerp(q, w)
    # fluffCheeks: ruffs of fur out and back from each cheek
    k = key('fluffCheeks')
    for sgn in (1, -1):
        c = Vector((12.0, sgn * 7.4, 16.2))
        for vi, w in M.weights.get('head', {}).items():
            p = basis[vi]
            if M.vmat[vi] != 0:
                continue
            dd = Vector(((p.x - c.x) * 0.8, (p.y - c.y) * 0.9, (p.z - c.z) * 0.9)).length
            f = math.exp(-(dd / 4.6) ** 2)
            if f > 0.01:
                k.data[vi].co = p + Vector((-1.4, sgn * 3.2, -1.3)) * f
    # fluffTail: a fuller tail, fattest towards the tip
    k = key('fluffTail')
    line = [M.g.p(n) for n in ('tl1', 'tl2', 'tl3', 'tl4', 'tl5', 'tl6')]
    seglen = [(line[i + 1] - line[i]).length for i in range(5)]
    total = sum(seglen)
    for vi in range(len(basis)):
        if M.vmat[vi] != 0:
            continue
        tw = sum(M.weights.get('tail%d' % i, {}).get(vi, 0.0) for i in range(1, 6))
        if tw < 0.3:
            continue
        p = basis[vi]
        best, run, along = 1e9, 0.0, 0.0
        cpt = line[0]
        for i in range(5):
            d, t = seg_dist(p, line[i], line[i + 1])
            if d < best:
                best, along, cpt = d, run + t * seglen[i], line[i].lerp(line[i + 1], t)
            run += seglen[i]
        out = p - cpt
        if out.length < 1e-3:
            continue
        amt = (0.5 + 1.7 * (along / total)) * smoothstep(0.3, 0.7, tw)
        k.data[vi].co = p + out.normalized() * amt
    me.update()


# --------------------------------------------------------------------------
# Animation: the 14 clips, keyed as named actions on the armature
#
# A pose is one rotation per bone, written in the cat's own axes at rest
# (roll about X, pitch about Y, yaw about Z; see Q) and carried along by the
# parent bones, plus a translation of the pelvis. Legs that stand on
# something are placed with a two-link solver, so feet stay where they are
# put whatever the body does. The root never travels: the app moves her.
# --------------------------------------------------------------------------

FPS = 30
WALK_SPEED = 20.0        # logical px per second on screen, at every size
WALK_CYCLE = 0.6         # seconds per walk cycle (so 12 px per cycle)
FOOT_Z = 1.7             # height of a paw's ankle when it stands on the floor


def Q(roll=0.0, pitch=0.0, yaw=0.0):
    """Rotation in degrees about the cat's axes at rest. Roll about X (+ lifts
    her left side), pitch about Y (+ lifts the forward end: nose up, and a
    leg's foot swings forward), yaw about Z (+ turns to her left). Roll is
    applied first, then pitch, then yaw."""
    return (Quaternion((0, 0, 1), math.radians(yaw))
            @ Quaternion((0, 1, 0), math.radians(-pitch))
            @ Quaternion((1, 0, 0), math.radians(roll)))


def ease(t, soft=0.65):
    """Between linear (soft = 0) and smoothstep (soft = 1)."""
    return t + (smoothstep(0.0, 1.0, t) - t) * soft


class Rig:
    """Rest data of the armature (armature space, object transform = identity)."""

    def __init__(self, arm):
        self.names, self.head, self.tail = [], {}, {}
        self.parent, self.qrest = {}, {}
        for b in arm.data.bones:
            self.names.append(b.name)
            self.head[b.name] = b.head_local.copy()
            self.tail[b.name] = b.tail_local.copy()
            self.parent[b.name] = b.parent.name if b.parent else None
            self.qrest[b.name] = b.matrix_local.to_3x3().to_quaternion()

    def vec(self, n):
        return self.tail[n] - self.head[n]


class Pose:
    def __init__(self, rig):
        self.rig = rig
        self.rel = {n: Quaternion() for n in rig.names}
        self.loc = Vector((0.0, 0.0, 0.0))     # pelvis translation (armature space)

    # -- forward kinematics ------------------------------------------------
    def D(self, n):
        par = self.rig.parent[n]
        return self.rel[n] if par is None else self.D(par) @ self.rel[n]

    def head(self, n):
        par = self.rig.parent[n]
        if par is None:
            return self.rig.head[n] + self.loc
        return self.head(par) + self.D(par) @ (self.rig.head[n] - self.rig.head[par])

    def tail(self, n):
        return self.head(n) + self.D(n) @ self.rig.vec(n)

    # -- editing -------------------------------------------------------------
    def set(self, n, roll=0.0, pitch=0.0, yaw=0.0):
        self.rel[n] = Q(roll, pitch, yaw)

    def set_abs(self, n, d_abs):
        par = self.rig.parent[n]
        self.rel[n] = d_abs.copy() if par is None else self.D(par).inverted() @ d_abs

    def aim(self, n, direction):
        """Turn bone n (leaving its twist alone) so it points along `direction`."""
        self.set_abs(n, self.rig.vec(n).normalized().rotation_difference(direction.normalized()))

    def put(self, n, x=None, y=None, z=None):
        """Shift the whole body so bone n's head is at the given coordinates."""
        h = self.head(n)
        if x is not None:
            self.loc.x += x - h.x
        if y is not None:
            self.loc.y += y - h.y
        if z is not None:
            self.loc.z += z - h.z

    def copy(self):
        c = Pose(self.rig)
        c.rel = {n: q.copy() for n, q in self.rel.items()}
        c.loc = self.loc.copy()
        return c

    def apply(self, arm, prev=None):
        """Write this pose to the armature's pose bones (keeps quaternions on
        the same side of the sphere as `prev`, so interpolation is short)."""
        rig = self.rig
        for n in rig.names:
            qr = rig.qrest[n]
            q = qr.inverted() @ self.rel[n] @ qr
            if prev is not None and n in prev and q.dot(prev[n]) < 0:
                q.negate()
            pb = arm.pose.bones[n]
            pb.rotation_mode = 'QUATERNION'
            pb.rotation_quaternion = q
            if prev is not None:
                prev[n] = q.copy()
        arm.pose.bones['pelvis'].location = rig.qrest['pelvis'].inverted() @ self.loc


def blend(a, b, t):
    p = Pose(a.rig)
    for n in a.rig.names:
        p.rel[n] = a.rel[n].slerp(b.rel[n], t)
    p.loc = a.loc.lerp(b.loc, t)
    return p


def from_keys(keys, u, soft=0.65):
    """keys: [(u, Pose)] ascending, first at 0 and last at 1."""
    for (u0, a), (u1, b) in zip(keys, keys[1:]):
        if u <= u1 or (u1, b) is keys[-1]:
            t = 0.0 if u1 == u0 else min(1.0, max(0.0, (u - u0) / (u1 - u0)))
            return blend(a, b, ease(t, soft))
    return keys[-1][1].copy()


# -- legs ---------------------------------------------------------------------

def _ik2(root, target, l1, l2, pole):
    """Two-link solver: the joint between the links, and the end actually reached."""
    d = target - root
    dist = min(max(d.length, abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3)
    n = d.normalized()
    a = (l1 * l1 - l2 * l2 + dist * dist) / (2.0 * dist)
    h = math.sqrt(max(l1 * l1 - a * a, 0.0))
    perp = pole - n * pole.dot(n)
    if perp.length < 1e-6:
        perp = Vector((0, 0, 1)) - n * n.z
    return root + n * a + perp.normalized() * h, root + n * dist


def leg_front(p, side, ankle, foot=0.0, pole=(1, 0, 0)):
    """Front leg to an ankle position; `foot` is the paw's pitch from its rest."""
    rig = p.rig
    up, lo, paw = 'front_upper_' + side, 'front_lower_' + side, 'front_paw_' + side
    root = p.head(up)
    mid, end = _ik2(root, Vector(ankle), rig.vec(up).length, rig.vec(lo).length, Vector(pole))
    p.aim(up, mid - root)
    p.aim(lo, end - mid)
    p.set_abs(paw, Q(pitch=foot))


def leg_hind(p, side, toe, foot=0.0, pole=(1, 0, 0)):
    """Hind leg to a toe position (the hock follows from the foot's pitch)."""
    rig = p.rig
    up, lo, paw = 'hind_upper_' + side, 'hind_lower_' + side, 'hind_paw_' + side
    root = p.head(up)
    hock = Vector(toe) - Q(pitch=foot) @ rig.vec(paw)
    mid, end = _ik2(root, hock, rig.vec(up).length, rig.vec(lo).length, Vector(pole))
    p.aim(up, mid - root)
    p.aim(lo, end - mid)
    p.set_abs(paw, Q(pitch=foot))


def stand_on(p, dx_front=0.0, dx_hind=0.0, pole_f=(1, 0, 0), pole_h=(1, 0, 0), hind_foot=0.0):
    """All four paws on the spot where they stand at rest (optionally shifted)."""
    rig = p.rig
    for s in 'LR':
        a = rig.head['front_paw_' + s]
        leg_front(p, s, (a.x + dx_front, a.y, a.z), pole=pole_f)
        t = rig.tail['hind_paw_' + s]
        leg_hind(p, s, (t.x + dx_hind, t.y, t.z), foot=hind_foot, pole=pole_h)


def tail_wave(p, u, k=1, amp=6.0, lag=0.6, pitch=0.0, yaw=0.0, phase=0.0):
    for i in range(1, 6):
        pi = pitch[i - 1] if isinstance(pitch, (list, tuple)) else pitch
        yw = yaw[i - 1] if isinstance(yaw, (list, tuple)) else yaw
        p.rel['tail%d' % i] = Q(pitch=pi, yaw=yw + amp * math.sin(2 * math.pi * k * u - lag * i + phase))


def breathe(p, u, amt=1.0, k=1):
    """A slow breath: the chest lifts a little and the head stays level."""
    s = math.sin(2 * math.pi * k * u) * amt
    p.rel['spine1'] = p.rel['spine1'] @ Q(pitch=0.5 * s)
    p.rel['spine2'] = p.rel['spine2'] @ Q(pitch=1.1 * s)
    p.rel['neck'] = p.rel['neck'] @ Q(pitch=-0.9 * s)


def ears(p, pitch=0.0, spread=0.0):
    p.rel['ear_L'] = Q(roll=spread, pitch=pitch)
    p.rel['ear_R'] = Q(roll=-spread, pitch=pitch)


# -- the clips ----------------------------------------------------------------

def pose_stand(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    p.rel['head'] = Q(pitch=1.2 * math.sin(w + 0.9), yaw=2.5 * math.sin(w + 2.0))
    breathe(p, u)
    tail_wave(p, u, amp=5.0, lag=0.55, pitch=1.0)
    stand_on(p)
    return p


def gait(uf, duty, stroke, lift):
    """Foot offset along the stride and its height, for foot phase uf (0..1)."""
    uf %= 1.0
    if uf < duty:                                  # on the ground, sliding back
        return stroke * (0.5 - uf / duty), 0.0, 0.0
    s = (uf - duty) / (1.0 - duty)                 # swinging forward
    return stroke * (-0.5 + smoothstep(0.0, 1.0, s)), lift * math.sin(math.pi * s), s


def pose_walk(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    duty = 0.65
    stroke = WALK_SPEED * duty * WALK_CYCLE        # the foot on the ground moves at 20 px/s
    # the body: a little lower (bent legs), bobbing twice a cycle, hips and
    # shoulders twisting against each other with the head kept still
    p.loc.z = -1.5 + 0.3 * math.cos(2 * w - 0.6)
    yaw = 3.2 * math.sin(w)
    p.rel['pelvis'] = Q(roll=1.4 * math.sin(w + 0.5), yaw=yaw)
    p.rel['spine1'] = Q(yaw=-yaw)
    p.rel['spine2'] = Q(roll=-1.4 * math.sin(w + 0.5), yaw=-yaw)
    p.rel['neck'] = Q(pitch=-2.0, yaw=yaw)
    p.rel['head'] = Q(pitch=2.0 + 1.2 * math.sin(2 * w + 1.0))
    tail_wave(p, u, amp=7.0, lag=0.7, pitch=1.2, phase=1.0)
    ears(p, pitch=2.0)
    rig = p.rig
    order = {'LH': 0.0, 'LF': 0.25, 'RH': 0.5, 'RF': 0.75}   # lateral sequence
    for s in 'LR':
        x, lz, sw = gait(u - order[s + 'F'], duty, stroke, 2.6)
        a = rig.head['front_paw_' + s]
        leg_front(p, s, (a.x + 0.4 + x, a.y, FOOT_Z + lz), foot=-16.0 * math.sin(math.pi * sw), pole=(1, 0, 0.2))
        x, lz, sw = gait(u - order[s + 'H'], duty, stroke, 2.4)
        t = rig.tail['hind_paw_' + s]
        leg_hind(p, s, (t.x + 0.4 + x, t.y, FOOT_Z + lz), foot=-12.0 * math.sin(math.pi * sw), pole=(1, 0, 0.2))
    return p


def sit_base():
    """Haunches down, chest up, paws in front: shared by sit and pet."""
    p = Pose(RIG)
    p.rel['pelvis'] = Q(pitch=32)
    p.rel['spine1'] = Q(pitch=7)
    p.rel['spine2'] = Q(pitch=5)
    p.rel['neck'] = Q(pitch=-30)
    p.rel['head'] = Q(pitch=-12)
    p.put('pelvis', x=-7.5, z=6.7)
    return p


def sit_legs(p):
    rig = p.rig
    for s in 'LR':
        sh = p.head('front_upper_' + s)
        leg_front(p, s, (sh.x + 1.2, rig.head['front_paw_' + s].y, FOOT_Z), pole=(1, 0, 0))
        hip = p.head('hind_upper_' + s)
        leg_hind(p, s, (hip.x + 3.2, rig.tail['hind_paw_' + s].y + 0.6, FOOT_Z + 0.8), foot=20.0, pole=(1, 0, 0.3))


def pose_sit(u):
    p = sit_base()
    w = 2 * math.pi * u
    p.rel['head'] = Q(pitch=-12 + 1.0 * math.sin(w + 0.9), yaw=3.0 * math.sin(w + 2.0))
    breathe(p, u)
    tail_wave(p, u, amp=4.0, lag=0.5, pitch=[-34, -4, -2, 0, 0], yaw=[0, 8, 8, 8, 8])
    sit_legs(p)
    return p


def lie_legs(p, front_reach=3.2, hind_foot=42.0):
    rig = p.rig
    for s in 'LR':
        sh = p.head('front_upper_' + s)
        base = p.D('spine2')
        leg_front(p, s, sh + base @ Vector((front_reach, 0, -2.4 + 0.0)), foot=0.0, pole=(0, 0.4, 1))
        hip = p.head('hind_upper_' + s)
        leg_hind(p, s, (hip.x + 4.0, rig.tail['hind_paw_' + s].y + 0.4, FOOT_Z + 1.7), foot=hind_foot, pole=(1, 0, 0.5))


def pose_loaf(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    p.loc.z = -6.6
    p.rel['spine2'] = Q(pitch=2)
    p.rel['neck'] = Q(pitch=-3)
    p.rel['head'] = Q(pitch=-6 + 0.8 * math.sin(w + 0.9))
    breathe(p, u, 0.8)
    tail_wave(p, u, amp=3.0, lag=0.5, pitch=0.5)
    ears(p, pitch=0.0)
    lie_legs(p)
    return p


def pose_sleep(u):
    p = Pose(RIG)
    p.loc.z = -5.4
    p.rel['pelvis'] = Q(yaw=6)
    p.rel['spine1'] = Q(yaw=30)
    p.rel['spine2'] = Q(yaw=34, pitch=-4)
    p.rel['neck'] = Q(yaw=18, pitch=-8)
    p.rel['head'] = Q(yaw=22, pitch=-20, roll=-8)
    breathe(p, u, 1.0)
    tail_wave(p, u, amp=1.5, lag=0.4, pitch=0.0, yaw=26.0)
    ears(p, pitch=10.0)
    lie_legs(p, front_reach=2.4)
    return p


def pose_cuddle(u):
    p = Pose(RIG)
    p.loc.z = -5.0
    p.loc.x = 1.5
    p.rel['pelvis'] = Q(pitch=-2, yaw=-6)
    p.rel['spine1'] = Q(yaw=12, pitch=-2)
    p.rel['spine2'] = Q(yaw=10, pitch=-3)
    p.rel['neck'] = Q(pitch=2, yaw=-8)
    p.rel['head'] = Q(pitch=-4, yaw=-10, roll=8)
    breathe(p, u, 1.0)
    tail_wave(p, u, amp=2.0, lag=0.4, pitch=0.0, yaw=22.0)
    ears(p, pitch=8.0)
    lie_legs(p, front_reach=6.5)
    return p


def pose_pet(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    n = math.sin(w)                                # the nuzzle: pushing up into the hand
    p.loc.z = -1.2 + 0.3 * n
    p.rel['pelvis'] = Q(pitch=-3)
    p.rel['spine1'] = Q(pitch=-3)
    p.rel['spine2'] = Q(pitch=-4)
    p.rel['neck'] = Q(pitch=10 + 3 * n)
    p.rel['head'] = Q(pitch=14 + 5 * n, roll=7 + 3 * math.sin(w + 0.7), yaw=3 * math.sin(w + 1.3))
    breathe(p, u, 1.0, k=2)
    tail_wave(p, u, amp=9.0, lag=0.6, pitch=2.0, phase=0.4)
    ears(p, pitch=12.0, spread=8.0)
    stand_on(p, dx_front=1.0)
    return p


def pose_bellyroll(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    p.rel['pelvis'] = Q(roll=165 + 22 * math.sin(w), yaw=5 * math.sin(w + 1.0))
    p.rel['spine1'] = Q(roll=8 * math.sin(w + 0.6), pitch=4)
    p.rel['spine2'] = Q(roll=6 * math.sin(w + 1.0), pitch=4)
    p.rel['neck'] = Q(pitch=-52, roll=-10 * math.sin(w))
    p.rel['head'] = Q(pitch=-10, yaw=14 * math.sin(w + 2.0), roll=-22)
    tail_wave(p, u, amp=14.0, lag=0.6, pitch=[4, 18, 20, 16, 12], phase=2.0)
    ears(p, pitch=18.0, spread=-75.0)
    for s, sg in (('L', 1), ('R', -1)):
        ph = 0.0 if s == 'L' else math.pi
        p.rel['front_upper_' + s] = Q(pitch=-55 + 28 * math.sin(w + ph), roll=sg * (20 + 10 * math.sin(w + ph + 1)))
        p.rel['front_lower_' + s] = Q(pitch=60 + 25 * math.sin(w + ph + 0.8))
        p.rel['front_paw_' + s] = Q(pitch=20 * math.sin(w + ph + 1.6))
        p.rel['hind_upper_' + s] = Q(pitch=-30 + 24 * math.sin(w + ph + 2.4), roll=sg * 14)
        p.rel['hind_lower_' + s] = Q(pitch=40 + 22 * math.sin(w + ph + 3.0))
        p.rel['hind_paw_' + s] = Q(pitch=-10 + 14 * math.sin(w + ph + 3.6))
    p.put('pelvis', x=-4.0, z=8.6)
    return p


CLIMB_WALL_X = 8.0


def pose_climb(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    p.rel['pelvis'] = Q(pitch=88, roll=3 * math.sin(w))
    p.rel['spine1'] = Q(pitch=-2, yaw=3 * math.sin(w + 0.5))
    p.rel['spine2'] = Q(pitch=-2, yaw=-3 * math.sin(w + 0.5))
    p.rel['neck'] = Q(pitch=-14)
    p.rel['head'] = Q(pitch=-12, yaw=4 * math.sin(w + 1.0))
    tail_wave(p, u, amp=8.0, lag=0.7, pitch=-2.0, phase=0.5)
    ears(p, pitch=6.0)
    p.put('pelvis', x=-2.5, z=21.8)
    duty, stroke = 0.6, 6.5
    rig = p.rig
    ankle_x = CLIMB_WALL_X - FOOT_Z - 0.9          # a paw's sole is 1.7 below its ankle, and the toes reach 0.9 further
    pair = {'LF': 0.0, 'RH': 0.0, 'RF': 0.5, 'LH': 0.5}
    for s, sg in (('L', 1), ('R', -1)):
        z0 = p.head('front_upper_' + s).z + 5.5
        d, lift, sw = gait(u - pair[s + 'F'], duty, stroke, 2.0)
        leg_front(p, s, (ankle_x - lift, sg * 4.8, z0 - d), foot=90 - 10 * math.sin(math.pi * sw),
                  pole=(0, sg, -0.4))
        z0 = p.head('hind_upper_' + s).z - 6.5
        d, lift, sw = gait(u - pair[s + 'H'], duty, stroke, 2.0)
        leg_hind(p, s, (ankle_x + 0.8 - lift, sg * 5.2, z0 - d), foot=90 - 10 * math.sin(math.pi * sw),
                 pole=(0.3, sg, 0.3))
    return p


HELD_HEAD = (-50.0, -75.0)     # neck and head pitch of the limp head


def pose_held(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    sway = 2.5 * math.sin(w)
    p.rel['pelvis'] = Q(pitch=101 + sway)
    p.rel['spine1'] = Q(pitch=-6)
    p.rel['spine2'] = Q(pitch=-8)
    p.rel['neck'] = Q(pitch=HELD_HEAD[0])
    p.rel['head'] = Q(pitch=HELD_HEAD[1] + 3 * math.sin(w + 1.0))
    tail_wave(p, u, amp=7.0, lag=0.8, pitch=-4.0, phase=1.5)
    ears(p, pitch=80.0, spread=-25.0)
    for s, sg in (('L', 1), ('R', -1)):
        ph = 0.0 if s == 'L' else 1.1
        p.rel['front_upper_' + s] = Q(pitch=-78 + 6 * math.sin(w + ph), roll=sg * 6)
        p.rel['front_lower_' + s] = Q(pitch=-8 + 6 * math.sin(w + ph + 0.7))
        p.rel['front_paw_' + s] = Q(pitch=-18)
        p.rel['hind_upper_' + s] = Q(pitch=-60 + 7 * math.sin(w + ph + 1.5), roll=sg * 8)
        p.rel['hind_lower_' + s] = Q(pitch=24 + 8 * math.sin(w + ph + 2.0))
        p.rel['hind_paw_' + s] = Q(pitch=-30)
    p.put('head', x=-1.3, z=39.4)
    return p


def pose_fall(u):
    p = Pose(RIG)
    w = 2 * math.pi * u
    p.rel['pelvis'] = Q(roll=10 * math.sin(w + 0.5), pitch=6, yaw=5 * math.sin(w))
    p.rel['spine1'] = Q(roll=8 * math.sin(w + 1.0))
    p.rel['spine2'] = Q(roll=-6 * math.sin(w + 0.3), pitch=-4)
    p.rel['neck'] = Q(pitch=8)
    p.rel['head'] = Q(pitch=4 + 2 * math.sin(2 * w), roll=-10 * math.sin(w + 0.9))
    tail_wave(p, u, k=2, amp=18.0, lag=0.5, pitch=4.0, phase=0.0)
    ears(p, pitch=22.0, spread=-14.0)
    for s, sg in (('L', 1), ('R', -1)):
        ph = 0.0 if s == 'L' else math.pi
        p.rel['front_upper_' + s] = Q(pitch=30 + 38 * math.sin(w + ph), roll=sg * 46)
        p.rel['front_lower_' + s] = Q(pitch=-14 + 24 * math.sin(w + ph + 1.1))
        p.rel['front_paw_' + s] = Q(pitch=18 * math.sin(w + ph + 2.0))
        p.rel['hind_upper_' + s] = Q(pitch=-20 + 34 * math.sin(w + ph + math.pi), roll=sg * 42)
        p.rel['hind_lower_' + s] = Q(pitch=14 + 22 * math.sin(w + ph + math.pi + 1.0))
        p.rel['hind_paw_' + s] = Q(pitch=-8 + 14 * math.sin(w + ph + math.pi + 2.0))
    p.loc.z = 4.0
    return p


def pose_jump(u):
    rig = RIG
    # take-off crouch
    a = Pose(rig)
    a.loc = Vector((-0.5, 0, -3.4))
    a.rel['pelvis'] = Q(pitch=-6)
    a.rel['spine1'] = Q(pitch=-4)
    a.rel['spine2'] = Q(pitch=-6)
    a.rel['neck'] = Q(pitch=10)
    a.rel['head'] = Q(pitch=10)
    tail_wave(a, 0, amp=0, pitch=-4.0)
    stand_on(a, dx_front=1.0, dx_hind=1.0)
    # push off: a long stretch, front paws reaching up and forward
    b = Pose(rig)
    b.rel['pelvis'] = Q(pitch=24)
    b.rel['spine1'] = Q(pitch=4)
    b.rel['spine2'] = Q(pitch=4)
    b.rel['neck'] = Q(pitch=-10)
    b.rel['head'] = Q(pitch=-14)
    tail_wave(b, 0, amp=0, pitch=-3.0)
    ears(b, pitch=14.0)
    for s in 'LR':
        b.rel['front_upper_' + s] = Q(pitch=105)
        b.rel['front_lower_' + s] = Q(pitch=-10)
        b.rel['front_paw_' + s] = Q(pitch=-20)
        b.rel['hind_upper_' + s] = Q(pitch=-45)
        b.rel['hind_lower_' + s] = Q(pitch=-8)
        b.rel['hind_paw_' + s] = Q(pitch=-35)
    b.loc = Vector((1.0, 0, 1.5))
    # tuck at the top
    c = Pose(rig)
    c.rel['pelvis'] = Q(pitch=6)
    c.rel['spine1'] = Q(pitch=-8)
    c.rel['spine2'] = Q(pitch=-10)
    c.rel['neck'] = Q(pitch=4)
    c.rel['head'] = Q(pitch=8)
    tail_wave(c, 0, amp=0, pitch=5.0)
    ears(c, pitch=10.0)
    for s in 'LR':
        c.rel['front_upper_' + s] = Q(pitch=-30)
        c.rel['front_lower_' + s] = Q(pitch=-70)
        c.rel['front_paw_' + s] = Q(pitch=30)
        c.rel['hind_upper_' + s] = Q(pitch=62)
        c.rel['hind_lower_' + s] = Q(pitch=-85)
        c.rel['hind_paw_' + s] = Q(pitch=45)
    c.loc = Vector((0.0, 0, 3.0))
    # reach for the landing: paws forward and down, head up, tail trailing
    d = Pose(rig)
    d.rel['pelvis'] = Q(pitch=-10)
    d.rel['spine1'] = Q(pitch=-2)
    d.rel['spine2'] = Q(pitch=-6)
    d.rel['neck'] = Q(pitch=10)
    d.rel['head'] = Q(pitch=14)
    tail_wave(d, 0, amp=0, pitch=-2.0)
    ears(d, pitch=18.0)
    for s in 'LR':
        d.rel['front_upper_' + s] = Q(pitch=38)
        d.rel['front_lower_' + s] = Q(pitch=-6)
        d.rel['front_paw_' + s] = Q(pitch=-8)
        d.rel['hind_upper_' + s] = Q(pitch=22)
        d.rel['hind_lower_' + s] = Q(pitch=-30)
        d.rel['hind_paw_' + s] = Q(pitch=-6)
    d.loc = Vector((0.5, 0, 1.0))
    return from_keys([(0.0, a), (0.2, a), (0.4, b), (0.62, c), (0.88, d), (1.0, d)], u, 0.5)


def pose_stretch(u):
    rig = RIG
    s0 = pose_stand(0.0)
    # lowering the front
    a = Pose(rig)
    a.loc = Vector((0.0, 0, -2.0))
    a.rel['spine2'] = Q(pitch=-10)
    a.rel['neck'] = Q(pitch=8)
    tail_wave(a, 0, amp=0, pitch=1.0)
    stand_on(a, dx_front=2.5)
    # the long stretch: chest down, front paws out, rump high, tail up
    b = Pose(rig)
    b.rel['pelvis'] = Q(pitch=-30)
    b.rel['spine1'] = Q(pitch=-3)
    b.rel['spine2'] = Q(pitch=-6)
    b.rel['neck'] = Q(pitch=26)
    b.rel['head'] = Q(pitch=12)
    tail_wave(b, 0, amp=0, pitch=[-8, 4, 4, 4, 4])
    ears(b, pitch=14.0)
    b.put('pelvis', z=15.8)
    b.loc.x = 1.0
    for s in 'LR':
        sh = b.head('front_upper_' + s)
        leg_front(b, s, (sh.x + 6.0, rig.head['front_paw_' + s].y, FOOT_Z), foot=0.0, pole=(1, 0, 0.3))
        leg_hind(b, s, (rig.tail['hind_paw_' + s].x - 0.5, rig.tail['hind_paw_' + s].y, FOOT_Z), foot=-6.0,
                 pole=(1, 0, 0))
    # still stretching, a tremble later
    c = blend(b, b, 0.0)
    c.rel['spine2'] = Q(pitch=-8)
    c.rel['head'] = Q(pitch=10)
    # arching the back as she comes up
    d = Pose(rig)
    d.rel['pelvis'] = Q(pitch=10)
    d.rel['spine1'] = Q(pitch=-10)
    d.rel['spine2'] = Q(pitch=-12)
    d.rel['neck'] = Q(pitch=14)
    d.rel['head'] = Q(pitch=2)
    tail_wave(d, 0, amp=0, pitch=2.0)
    d.loc.z = 0.8
    stand_on(d, dx_front=1.0)
    return from_keys([(0.0, s0), (0.16, a), (0.42, b), (0.62, c), (0.84, d), (1.0, s0)], u, 0.6)


def pose_bat(u):
    rig = RIG
    s0 = pose_stand(0.0)
    # weight back, paw cocked
    a = Pose(rig)
    a.loc = Vector((-1.0, 0, -0.6))
    a.rel['pelvis'] = Q(pitch=2)
    a.rel['spine2'] = Q(pitch=6)
    a.rel['neck'] = Q(pitch=-6)
    a.rel['head'] = Q(pitch=-4, roll=-6)
    tail_wave(a, 0, amp=0, pitch=1.0, yaw=8)
    stand_on(a)
    a.rel['front_upper_R'] = Q(pitch=78, roll=-6)
    a.rel['front_lower_R'] = Q(pitch=-62)
    a.rel['front_paw_R'] = Q(pitch=-10)
    # strike: lunge forward, paw out and down
    b = Pose(rig)
    b.loc = Vector((1.8, 0, -1.0))
    b.rel['pelvis'] = Q(pitch=-3)
    b.rel['spine1'] = Q(pitch=-3)
    b.rel['spine2'] = Q(pitch=-8)
    b.rel['neck'] = Q(pitch=2)
    b.rel['head'] = Q(pitch=-6, roll=-4)
    tail_wave(b, 0, amp=0, pitch=1.0, yaw=-6)
    ears(b, pitch=-4.0)
    stand_on(b, dx_front=1.0, dx_hind=-0.6)
    b.rel['front_upper_R'] = Q(pitch=88, roll=-14)
    b.rel['front_lower_R'] = Q(pitch=6)
    b.rel['front_paw_R'] = Q(pitch=-22)
    # a quick pull back
    c = blend(s0, a, 0.5)
    c.rel['front_upper_R'] = Q(pitch=40)
    c.rel['front_lower_R'] = Q(pitch=-30)
    return from_keys([(0.0, s0), (0.3, a), (0.55, b), (0.78, c), (1.0, s0)], u, 0.5)


# name: (seconds, loops, pose function)
CLIPS = {
    'walk':      (WALK_CYCLE, True, pose_walk),
    'stand':     (2.4, True, pose_stand),
    'sit':       (2.4, True, pose_sit),
    'loaf':      (2.8, True, pose_loaf),
    'sleep':     (3.2, True, pose_sleep),
    'stretch':   (1.5, False, pose_stretch),
    'jump':      (0.8, False, pose_jump),
    'fall':      (0.5, True, pose_fall),
    'climb':     (0.8, True, pose_climb),
    'held':      (2.0, True, pose_held),
    'pet':       (1.6, True, pose_pet),
    'bellyroll': (1.6, True, pose_bellyroll),
    'bat':       (0.45, False, pose_bat),
    'cuddle':    (3.0, True, pose_cuddle),
}
RIG = None


def clip_frames(name):
    secs, loops, _ = CLIPS[name]
    return max(2, int(round(secs * FPS)))


def clip_pose(name, f):
    """The pose of clip `name` at integer frame f (0..N). A looping clip's last
    frame is its first."""
    secs, loops, fn = CLIPS[name]
    n = clip_frames(name)
    if loops:
        return fn((f % n) / n)
    return fn(min(1.0, f / n))


GROUND_FIT = ('bellyroll',)     # clips whose lowest point is held on the floor, whatever she does


def setup_rig(M):
    global RIG
    RIG = Rig(M.arm)


def body_coords(M):
    """The skinned body's vertices as they are with the armature's current pose."""
    bpy.context.view_layer.update()
    ev = M.body.evaluated_get(bpy.context.evaluated_depsgraph_get())
    me = ev.to_mesh()
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    ev.to_mesh_clear()
    return co.reshape(-1, 3)


def clip_poses(M, name):
    n = clip_frames(name)
    poses = [clip_pose(name, f) for f in range(n + 1)]
    if name in GROUND_FIT:
        low = []
        for f in range(n):
            poses[f].apply(M.arm)
            low.append(float(body_coords(M)[:, 2].min()))
        for f in range(n):                          # smoothed round the loop
            z = sum(low[(f + k) % n] for k in range(-3, 4)) / 7.0
            poses[f].loc.z -= z
        poses[n].loc.z = poses[0].loc.z
    return poses


def add_animation_clips(M):
    """Key every clip as a named action on the armature, each on its own NLA track."""
    arm = M.arm
    if RIG is None:
        setup_rig(M)
    bpy.context.scene.render.fps = FPS
    ad = arm.animation_data_create()
    # all the poses first: once a track exists the armature is animated, and
    # the ground fit measures the body in the pose it has just been given
    all_poses = {name: clip_poses(M, name) for name in CLIPS}
    for name in CLIPS:
        act = bpy.data.actions.new(name)
        ad.action = act
        prev = {}
        for f, pose in enumerate(all_poses[name]):
            pose.apply(arm, prev)
            for pb in arm.pose.bones:
                pb.keyframe_insert('rotation_quaternion', frame=f, group=pb.name)
            arm.pose.bones['pelvis'].keyframe_insert('location', frame=f, group='pelvis')
        ad.action = None
        track = ad.nla_tracks.new()
        track.name = name
        strip = track.strips.new(name, 0, act)
        strip.name = name
    rest_pose(M)
    M.clips = list(CLIPS)


def rest_pose(M):
    for pb in M.arm.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)


# --------------------------------------------------------------------------
# Export
# --------------------------------------------------------------------------

def export_glb(M, path, with_anim):
    bpy.ops.object.select_all(action='DESELECT')
    M.body.select_set(True)
    M.arm.select_set(True)
    me = M.body.data
    me.color_attributes.active_color = me.color_attributes['COLOR_0']
    me.color_attributes.render_color_index = list(me.color_attributes.keys()).index('COLOR_0')
    if 'Mouth' in M.body.vertex_groups:      # only a build-time tag, not a bone
        M.body.vertex_groups.remove(M.body.vertex_groups['Mouth'])
    # the preview colours are for stills only
    if 'PREVIEW' in me.color_attributes:
        me.color_attributes.remove(me.color_attributes['PREVIEW'])
        me.color_attributes.active_color = me.color_attributes['COLOR_0']
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    kwargs = dict(
        filepath=path, export_format='GLB', use_selection=True,
        export_apply=False, export_skins=True, export_morph=True,
        export_morph_normal=False, export_try_sparse_sk=True,
        export_animations=bool(with_anim), export_yup=True,
        export_animation_mode='NLA_TRACKS', export_nla_strips=True,
        export_optimize_animation_size=True,
        export_cameras=False, export_lights=False,
        export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True,
        export_texcoords=False, export_materials='EXPORT', export_image_format='NONE')
    bpy.ops.export_scene.gltf(**kwargs)


# --------------------------------------------------------------------------
# Renders
# --------------------------------------------------------------------------

def setup_render(size):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.render.resolution_x = sc.render.resolution_y = size
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.view_settings.view_transform = 'Standard'
    sc.display.render_aa = '8'
    sh = sc.display.shading
    sh.light = 'MATCAP'
    sh.color_type = 'VERTEX'
    sh.show_specular_highlight = False
    sh.show_object_outline = True
    sh.object_outline_color = (0.10, 0.07, 0.05)
    sh.show_cavity = False
    sh.show_shadows = False
    try:
        sh.studio_light = 'toon_light.exr'
    except TypeError:
        pass
    cam = bpy.data.cameras.new('PreviewCam')
    cam.type = 'ORTHO'
    cam.clip_start, cam.clip_end = 1, 400
    cob = new_object('PreviewCam', cam)
    sc.camera = cob
    return cob


def aim(cob, target, az, el, scale, dist=120.0):
    a, e = math.radians(az), math.radians(el)
    pos = Vector(target) + Vector((math.cos(e) * math.cos(a), -math.cos(e) * math.sin(a), math.sin(e))) * dist
    cob.location = pos
    d = Vector(target) - pos
    cob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    cob.data.ortho_scale = scale


def paint_preview(M, coat):
    me = M.body.data
    g = M.g
    attr = me.color_attributes['PREVIEW']
    for i, v in enumerate(me.vertices):
        mk = M.vmask[i]
        if 'mask' in coat:
            if M.vmat[i] == 0:
                ch = coat['mask']
                grey = (0.74, 0.70, 0.64)
                hot = ((0.95, 0.15, 0.15), (0.2, 0.45, 0.95), (0.15, 0.8, 0.25), (0.95, 0.75, 0.1))[ch]
                col = lerp3(grey, hot, mk[ch])
            else:
                col = MATERIALS[M.vmat[i]][1] if M.vmat[i] != 5 else (0.5, 0.5, 0.5)
        else:
            col = paint_values(Vector(M.base_pos[i]), M.vnorm[i], mk, M.vmat[i], coat, g)
        c = srgb(col)
        attr.data[i].color = (c[0], c[1], c[2], 1.0)


# camera (azimuth, elevation) for the clip stills
CLIP_VIEWS = {'walk': (90, 3), 'stand': (38, 8), 'sit': (38, 8), 'loaf': (38, 8), 'sleep': (38, 14),
              'stretch': (60, 8), 'jump': (75, 6), 'fall': (38, 8), 'climb': (90, 3), 'held': (38, 6),
              'pet': (38, 8), 'bellyroll': (38, 14), 'bat': (50, 8), 'cuddle': (38, 8)}


def render_clips(M, cob, outdir):
    """One still from the middle of every clip, and six frames of the walk."""
    sc = bpy.context.scene
    paint_preview(M, tabby_coat())
    me = M.body.data
    for k in ('fluffCheeks', 'fluffTail'):
        me.shape_keys.key_blocks[k].value = 1.0

    def still(name, pose, view, fname):
        pose.apply(M.arm)
        co = body_coords(M)
        lo, hi = co.min(axis=0), co.max(axis=0)
        centre = tuple((lo + hi) / 2.0)
        aim(cob, centre, view[0], view[1], max(60.0, float((hi - lo).max()) + 12.0))
        sc.render.filepath = os.path.join(outdir, fname + '.png')
        bpy.ops.render.render(write_still=True)

    for name in CLIPS:
        poses = clip_poses(M, name)
        still(name, poses[len(poses) // 2], CLIP_VIEWS[name], 'clip_' + name)
        if name == 'walk':
            for i in range(6):
                still(name, poses[(i * (len(poses) - 1)) // 6], CLIP_VIEWS['walk'], 'walk_%d' % i)
    for k in ('fluffCheeks', 'fluffTail'):
        me.shape_keys.key_blocks[k].value = 0.0
    rest_pose(M)


def render_all(M, outdir):
    outdir = os.path.abspath(outdir)
    os.makedirs(outdir, exist_ok=True)
    me = M.body.data
    M.base_pos = [tuple(v.co) for v in me.vertices]
    # activate the preview colour layer for Workbench
    me.color_attributes.active_color = me.color_attributes['PREVIEW']
    me.color_attributes.render_color_index = list(me.color_attributes.keys()).index('PREVIEW')
    cob = setup_render(512)
    sc = bpy.context.scene
    keys = me.shape_keys.key_blocks

    def shot(name, target, az, el, scale):
        aim(cob, target, az, el, scale)
        sc.render.filepath = os.path.join(outdir, name + '.png')
        bpy.ops.render.render(write_still=True)

    body_c = (-4.5, 0, 15.5)
    head_c = (12.0, 0, 20.5)
    paint_preview(M, tabby_coat())
    for k in keys:
        k.value = 0.0
    for nm, az, el in (('front', 0, 4), ('side', 90, 3), ('threeq', 38, 5), ('above', 38, 17), ('back', 180, 6)):
        shot('rest_' + nm, body_c, az, el, 54)
    shot('face_open', head_c, 22, 6, 30)
    for nm in ('blink', 'happy', 'sleep', 'wide', 'twitch'):
        keys[nm].value = 1.0
        shot('key_' + nm, head_c, 22, 6, 30)
        keys[nm].value = 0.0
    for cname, coat in (('tabby', tabby_coat()), ('calico', calico_coat())):
        paint_preview(M, coat)
        fl = 1.0 if cname == 'tabby' else 0.0     # tabby previews are fluffy, calico short
        keys['fluffCheeks'].value = fl
        keys['fluffTail'].value = fl
        shot(cname + '_threeq', body_c, 38, 12, 54)
        shot(cname + '_side', body_c, 90, 6, 54)
        shot(cname + '_front', body_c, 0, 8, 54)
        shot(cname + '_above', body_c, 38, 22, 54)
    # the fluff keys on their own, and the calico face close-up
    paint_preview(M, tabby_coat())
    keys['fluffCheeks'].value = 1.0
    keys['fluffTail'].value = 0.0
    shot('fluff_cheeks', head_c, 22, 6, 30)
    keys['fluffCheeks'].value = 0.0
    keys['fluffTail'].value = 1.0
    shot('fluff_tail', body_c, 38, 12, 54)
    keys['fluffCheeks'].value = 1.0
    shot('fluff_both', body_c, 38, 12, 54)
    shot('fluff_front', body_c, 0, 8, 54)
    keys['fluffCheeks'].value = 0.0
    keys['fluffTail'].value = 0.0
    paint_preview(M, calico_coat())
    shot('calico_face', head_c, 12, 6, 30)
    shot('calico_bib', (6, 0, 12), 0, 6, 30)
    for ch, nm in enumerate(('chest', 'socks', 'muzzle', 'tailtip')):
        paint_preview(M, debug_coat(ch))
        shot('mask_' + nm, body_c, 38, 12, 54)
    render_clips(M, cob, outdir)


# --------------------------------------------------------------------------
# Contact sheet (needs Pillow)
# --------------------------------------------------------------------------

def make_sheet(outdir):
    from PIL import Image, ImageDraw, ImageFont
    rows = [
        ('Rest pose, from the front, side, three-quarter, above and behind',
         [('front', 'rest_front'), ('side', 'rest_side'), ('three-quarter', 'rest_threeq'),
          ('from above (17 deg)', 'rest_above'), ('back', 'rest_back')]),
        ('Face shape keys, each at 1',
         [('open (rest)', 'face_open'), ('blink', 'key_blink'), ('happy', 'key_happy'),
          ('sleep', 'key_sleep'), ('wide', 'key_wide'), ('twitch (one ear)', 'key_twitch')]),
        ('Preview coats: brown tabby, purple collar  |  calico, white bib and socks, red collar',
         [('tabby 3/4', 'tabby_threeq'), ('tabby side', 'tabby_side'), ('tabby above', 'tabby_above'),
          ('calico 3/4', 'calico_threeq'), ('calico side', 'calico_side'), ('calico above', 'calico_above')]),
        ('Coat masks in COLOR_0 (R chest/belly, G socks, B muzzle/cheeks, A tail tip)',
         [('R chest + belly', 'mask_chest'), ('G lower legs', 'mask_socks'), ('B muzzle + cheeks', 'mask_muzzle'),
          ('A tail tip', 'mask_tailtip'), ('calico front', 'calico_front'), ('tabby front', 'tabby_front')]),
        ('New keys: fluffCheeks, fluffTail (tabby, long-haired), and the calico (short) face and bib',
         [('fluffCheeks = 1', 'fluff_cheeks'), ('fluffTail = 1', 'fluff_tail'),
          ('both fluff keys, 3/4', 'fluff_both'), ('both fluff keys, front', 'fluff_front'),
          ('calico face (short), shine + mouth', 'calico_face'), ('calico bib from the front', 'calico_bib')]),
        ('Clips, one frame from the middle of each (the app drives the face, so the eyes here are open)',
         [('walk', 'clip_walk'), ('stand', 'clip_stand'), ('sit', 'clip_sit'), ('loaf', 'clip_loaf'),
          ('sleep', 'clip_sleep'), ('stretch', 'clip_stretch')]),
        ('Clips, continued',
         [('jump', 'clip_jump'), ('fall', 'clip_fall'), ('climb (wall at x = +8, on the right)', 'clip_climb'),
          ('held', 'clip_held'), ('pet', 'clip_pet'), ('bellyroll', 'clip_bellyroll')]),
        ('Clips, continued, then the walk at 0, 1/6, 2/6 and 3/6 of a cycle',
         [('bat', 'clip_bat'), ('cuddle', 'clip_cuddle'), ('walk 0', 'walk_0'), ('walk 1/6', 'walk_1'),
          ('walk 2/6', 'walk_2'), ('walk 3/6', 'walk_3')]),
    ]
    cell, cols, pad, head = 300, 6, 10, 34
    W = cols * cell + (cols + 1) * pad
    H = len(rows) * (cell + head + 26) + pad
    sheet = Image.new('RGB', (W, H), (226, 230, 236))
    d = ImageDraw.Draw(sheet)
    try:
        f_big = ImageFont.load_default(size=20)
        f_small = ImageFont.load_default(size=15)
    except TypeError:
        f_big = f_small = ImageFont.load_default()
    y = pad
    for title, items in rows:
        d.text((pad, y + 4), title, fill=(40, 40, 50), font=f_big)
        y += head
        for i, (label, fn) in enumerate(items):
            x = pad + i * (cell + pad)
            d.rectangle((x, y, x + cell, y + cell), fill=(238, 241, 245))
            p = os.path.join(outdir, fn + '.png')
            if os.path.exists(p):
                im = Image.open(p).convert('RGBA').resize((cell, cell), Image.LANCZOS)
                sheet.paste(im, (x, y), im)
            d.text((x + 6, y + cell + 3), label, fill=(60, 60, 70), font=f_small)
        y += cell + 26
    sheet.save(os.path.join(outdir, 'sheet.png'))
    print('sheet written', os.path.join(outdir, 'sheet.png'))


def run_sheet(outdir, py):
    try:
        import PIL  # noqa: F401
        make_sheet(outdir)
        return
    except ImportError:
        pass
    me = os.path.abspath(__file__)
    for cand in ([py] if py else []) + ['python', 'py']:
        try:
            r = subprocess.run([cand, '-I', me, '--sheet-only', outdir])
            if r.returncode == 0:
                return
        except OSError:
            continue
    print('warning: no python with Pillow found, so no sheet.png (use --sheet-python)')


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def measure(M):
    me = M.body.data
    coords = [v.co for v in me.vertices]
    feet = min(v.z for v in coords)
    ear = max(v.z for v in coords if v.x > 4 and v.z > 22)
    print('MEASURE feet z=%.2f ear tip z=%.2f nose x=%.2f tail min x=%.2f verts=%d' % (
        feet, ear, max(v.x for v in coords), min(v.x for v in coords), len(coords)))


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', help='path of the .glb to write')
    ap.add_argument('--renders', help='directory for preview stills and sheet.png')
    ap.add_argument('--no-anim', action='store_true', help='skip the animation clips')
    ap.add_argument('--sheet-python', help='a python with Pillow, for sheet.png')
    ap.add_argument('--sheet-only', help='only make sheet.png from the stills in DIR')
    a = ap.parse_args(argv)
    if a.sheet_only:
        make_sheet(a.sheet_only)
        return
    if bpy is None:
        sys.exit('run this inside Blender: blender -b -P tools/build_cat_model.py -- ...')
    M = build()
    measure(M)
    setup_rig(M)
    if a.renders:
        render_all(M, a.renders)
    if not a.no_anim:
        add_animation_clips(M)
    if a.out:
        export_glb(M, a.out, not a.no_anim)
        print('wrote', a.out, os.path.getsize(a.out), 'bytes')
    if a.renders:
        run_sheet(a.renders, a.sheet_python)


if __name__ == '__main__':
    main()
