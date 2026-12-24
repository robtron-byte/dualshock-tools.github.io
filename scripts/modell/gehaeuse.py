"""Schneidet den 3D-Scan eines PS5-Controllers in seine Gehäuseteile (GLB, Einheit: mm).

Aufruf:  python3 scripts/modell/gehaeuse.py <scan.glb> gehaeuse.glb
         npx @gltf-transform/cli optimize gehaeuse.glb assets/ps5-gehaeuse.glb --compress meshopt \
             --simplify false --join false --flatten false --instance false --palette false
Braucht: numpy scipy scikit-image trimesh fast-simplification

Scan: "Dualsense 5 Controller 3D Scan" von kentacles, CC BY 4.0
https://sketchfab.com/3d-models/dualsense-5-controller-3d-scan-1d0eb05c2e63486a9bd9d20fbf37595f

Achsen (Blick von vorne): x nach rechts, y nach oben (USB-Buchse), z zum Betrachter.
Nullpunkt: Mitte zwischen den Sticks, Vorderseite der Platine.

Aus dem Scan: Außenform, Tasten, Trigger und der Verlauf der Trennfugen (abgelesen).
Nicht aus dem Scan, sondern nachempfunden: Wandstärken, Schraubdome, Innenseiten.
"""
import sys
import numpy as np
from scipy.interpolate import RBFInterpolator
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates
from skimage.draw import polygon2mask
from skimage.measure import marching_cubes
import trimesh
import fast_simplification

H = 0.4  # Rasterweite in mm
X = np.arange(-83, 83.01, H, dtype=np.float32)
Y = np.arange(-58, 56.01, H, dtype=np.float32)
Z = np.arange(-45, 27.01, H, dtype=np.float32)
XX, YY = np.meshgrid(X, Y, indexing='ij')
x3, y3, z3 = XX[:, :, None], YY[:, :, None], Z[None, None, :]


def mirror(pts):
    return pts + [(-x, *r) for x, *r in pts if x != 0]


def poly_sdf(pts):
    """Abstand zum Rand eines Vielecks, innen negativ."""
    s = 4
    fx = (np.array([p[0] for p in pts]) - X[0]) / H * s
    fy = (np.array([p[1] for p in pts]) - Y[0]) / H * s
    m = polygon2mask((len(X) * s, len(Y) * s), np.stack([fx, fy], 1))
    d = np.where(m, -distance_transform_edt(m), distance_transform_edt(~m)) * H / s
    return d.reshape(len(X), s, len(Y), s).mean((1, 3)).astype(np.float32)


# ---------- Scan einlesen und ausrichten ----------
ANGLE = np.radians(62.247)  # Stick-Achse im Scan, Ausgleichsebene durch beide Stick-Kappen
sc = trimesh.load(sys.argv[1], process=False).to_mesh()
sv, sf = sc.vertices, sc.faces
sv = np.stack([sv[:, 0] - .01, sv[:, 1] * np.cos(ANGLE) - sv[:, 2] * np.sin(ANGLE) - 10.15,
               sv[:, 1] * np.sin(ANGLE) + sv[:, 2] * np.cos(ANGLE) - 58.1], 1)
print('Scan', np.round(np.ptp(sv, 0), 1).tolist(), 'mm')


def solid():
    """Füllt den Scan: Anteil jeder Rasterzelle, der im Inneren liegt (Strahlen entlang z)."""
    t = sv[sf]
    gx, gy = (t[:, :, 0] - X[0]) / H + 1e-4, (t[:, :, 1] - Y[0]) / H + 1e-4
    x0, x1 = np.ceil(gx.min(1)).astype(int), np.floor(gx.max(1)).astype(int)
    y0, y1 = np.ceil(gy.min(1)).astype(int), np.floor(gy.max(1)).astype(int)
    cols, zs = [], []
    for dx in range(int((x1 - x0).max()) + 1):
        for dy in range(int((y1 - y0).max()) + 1):
            k = np.nonzero((x0 + dx <= x1) & (y0 + dy <= y1))[0]
            if not len(k):
                continue
            px, py = x0[k] + dx, y0[k] + dy
            ax, bx, cx = gx[k].T; ay, by, cy = gy[k].T
            det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
            det = np.where(np.abs(det) < 1e-12, np.nan, det)
            u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det
            v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det
            ok = (u >= 0) & (v >= 0) & (u + v <= 1)
            tz = t[k[ok], :, 2]
            zs.append(u[ok] * tz[:, 0] + v[ok] * tz[:, 1] + (1 - u[ok] - v[ok]) * tz[:, 2])
            cols.append(px[ok] * len(Y) + py[ok])
    cols, zs = np.concatenate(cols), np.concatenate(zs)
    o = np.lexsort((zs, cols)); cols, zs = cols[o], zs[o]
    occ = np.zeros((len(X) * len(Y), len(Z)), np.float32)
    start = np.flatnonzero(np.r_[True, cols[1:] != cols[:-1]]); end = np.r_[start[1:], len(cols)]
    for a, b in zip(start, end):
        for lo, hi in ((zs[a], zs[b - 1]),) if (b - a) % 2 else zip(zs[a:b:2], zs[a + 1:b:2]):
            occ[cols[a]] += np.clip((np.minimum(hi, Z + H / 2) - np.maximum(lo, Z - H / 2)) / H, 0, 1)
    return np.clip(occ.reshape(len(X), len(Y), len(Z)), 0, 1)


def sdf(occ):
    o = gaussian_filter(occ, .9)
    far = np.where(o > .5, -distance_transform_edt(o > .5), distance_transform_edt(o <= .5)) * H
    g = np.sqrt(sum(k * k for k in np.gradient(o, H)))
    near = (.5 - o) / np.maximum(g, .12)
    w = np.clip((np.abs(far) - .8) / .8, 0, 1)
    return (near * (1 - w) + far * w).astype(np.float32)


OCC = solid()
FULL = sdf(OCC)  # mit Sticks
for s in (-1, 1):
    OCC[(np.sqrt((XX - 25.05 * s) ** 2 + YY ** 2) < 11.2)[:, :, None] & (z3 > 9)] = 0
BODY = sdf(OCC)
top = np.where(OCC > .5, z3, -99).max(2)
F = np.where(top > -90, top, 0).astype(np.float32)


def field(ctrl):
    c = np.array(mirror(ctrl), float)
    gx, gy = np.meshgrid(X[::5], Y[::5], indexing='ij')
    f = RBFInterpolator(c[:, :2], c[:, 2], smoothing=2, kernel='thin_plate_spline')
    v = f(np.stack([gx.ravel(), gy.ravel()], 1)).reshape(gx.shape)
    return map_coordinates(v, np.mgrid[:len(X), :len(Y)] / 5, order=1, mode='nearest').astype(np.float32)


# Trennfuge zwischen Vorder- und Rückseite, am Scan abgelesen
P = field([(-62, 44, 1.5), (-68.5, 30, 2.3), (-72, 20, 0), (-75, 10, -4.5), (-77.5, 0, -10), (-79, -10, -15), (-80, -20, -19.5),
           (-79.5, -30, -23), (-78, -40, -26), (-75, -45, -26.5), (0, -16.7, -7.2), (-20, -16.6, -7), (-30, -16.5, -5.5), (-40, -18, -4),
           (-45, -26, -5.5), (-50, -38, -10), (-55, -48, -18), (-59, -53, -24), (0, 49, 7), (-28, 47.5, 7), (-36, 47, 9)])


def box(c, h, r=0.0, rz=0.0, rx=0.0):
    px, py, pz = x3 - c[0], y3 - c[1], z3 - c[2]
    if rz:
        a = np.radians(rz); px, py = px * np.cos(a) + py * np.sin(a), -px * np.sin(a) + py * np.cos(a)
    if rx:
        a = np.radians(rx); py, pz = py * np.cos(a) + pz * np.sin(a), -py * np.sin(a) + pz * np.cos(a)
    q = [np.abs(p) - (k - r) for p, k in zip((px, py, pz), h)]
    o = np.sqrt(sum(np.maximum(k, 0) ** 2 for k in q))
    return o + np.minimum(np.maximum(np.maximum(q[0], q[1]), q[2]), 0) - r


def cyl(x, y, r):  # unendlich in z
    return np.sqrt((x3 - x) ** 2 + (y3 - y) ** 2) - r


def hollow(outer, inner):  # Schicht zwischen den Tiefen outer und inner unter der Oberfläche
    return np.maximum(BODY + outer, -(BODY + inner))


U = lambda *a: np.minimum.reduce(np.broadcast_arrays(*a))
I = lambda *a: np.maximum.reduce(np.broadcast_arrays(*a))
STICK = 25.05  # halber Abstand der Sticks, aus dem Scan


def pair(f):
    return U(f(-1), f(1))


# ---------- Flächen auf der Vorderseite ----------
half_trim = [(-18, 14.2), (-24.3, 16.8), (-26.7, 22), (-29.6, 33), (-30.4, 33), (-28.8, 20), (-31, 15.5), (-37.5, 7.5), (-43, 0),
             (-50.3, -14), (-57, -27.5), (-64.5, -49), (-66, -57), (-40, -57), (-30, -30)]
TRIM = poly_sdf(half_trim + [(-x, y) for x, y in reversed(half_trim)])[:, :, None]
half_pad = [(-19, 16.2), (-22, 16.9), (-25.2, 20), (-27.5, 28), (-30.6, 41), (-30.6, 55)]
PAD = poly_sdf(half_pad + [(-x, y) for x, y in reversed(half_pad)])[:, :, None]
front_z = z3 - P[:, :, None]
TIP = .879 * y3 + .477 * z3 + 54.9  # Endstück der Blende am Griff

# Öffnung für L1/L2: Umriss von oben gesehen
xz = [(-58.9, 6), (-57, 9.6), (-54, 10.6), (-43, 10.4), (-40, 9), (-38.6, 5), (-38.6, -12), (-40, -20), (-43, -25), (-46, -26.5), (-50, -25), (-54, -20), (-57.5, -10)]


def poly_xz(pts):
    s = 4
    fx, fz = (np.array([p[0] for p in pts]) - X[0]) / H * s, (np.array([p[1] for p in pts]) - Z[0]) / H * s
    m = polygon2mask((len(X) * s, len(Z) * s), np.stack([fx, fz], 1))
    d = np.where(m, -distance_transform_edt(m), distance_transform_edt(~m)) * H / s
    return d.reshape(len(X), s, len(Z), s).mean((1, 3)).astype(np.float32)[:, None, :]


TRIG = {-1: poly_xz(xz), 1: poly_xz([(-x, z) for x, z in xz])}
EDGE = np.interp(Z, [-27, -16, -8, 10], [33, 39, 43.5, 45.5]).astype(np.float32)[None, None, :]

# ---------- Tasten ----------
DP, FB, BY = -49.0, 48.6, 21.4


def dpad_arm(k, grow=0.0):
    a = np.radians(90 * k)
    px, py = x3 - DP, y3 - BY
    u, v = px * np.cos(a) + py * np.sin(a), -px * np.sin(a) + py * np.cos(a)
    q1, q2 = np.maximum(np.abs(v) - 2.0, 0), np.maximum(u - 10.9, 0)
    body = I(np.sqrt(q1 ** 2 + q2 ** 2) - 2.2, 3.0 - u)
    tip = (np.abs(v) - u) * 0.707 + 1.6
    return I(body, tip) - 0.3 - grow


def face(k, r):
    a = np.radians(90 * k)
    return cyl(FB + 11.3 * np.cos(a), BY + 11.3 * np.sin(a), r)


def pill(x, y, hx, hy, rz=0.0):
    a = np.radians(rz); px, py = x3 - x, y3 - y
    u, v = px * np.cos(a) + py * np.sin(a), -px * np.sin(a) + py * np.cos(a)
    r = min(hx, hy)
    return np.sqrt(np.maximum(np.abs(u) - hx + r, 0) ** 2 + np.maximum(np.abs(v) - hy + r, 0) ** 2) - r


DPAD = U(*[dpad_arm(k) for k in range(4)])
DPAD_H = U(*[dpad_arm(k, .45) for k in range(4)])
FACE = U(*[face(k, 5.3) for k in range(4)])
FACE_H = U(*[face(k, 5.7) for k in range(4)])
SMALL = U(pill(-36.4, 38.9, 2.3, 4.1, 6), pill(36.8, 38.6, 2.3, 4.1, -6))
SMALL_H = U(pill(-36.4, 38.9, 2.65, 4.45, 6), pill(36.8, 38.6, 2.65, 4.45, -6))
PSB, PSB_H = box((0, 0, 14), (5.6, 4, 9), 2.4), box((0, 0, 14), (6.0, 4.4, 9), 2.8)
MUTE, MUTE_H = pill(0, -8.4, 4.0, 1.0), pill(0, -8.4, 4.3, 1.3)

TRIGCUT = pair(lambda s: I(TRIG[s] - .45, EDGE - 1 - y3))
JACK = box((0, -17, -4), (8.6, 6, 3.4), 1)
USB = box((0, 50, .9), (4.6, 6, 1.6), 1.5)
SX, SY = 68.0, -45.0  # Schrauben in den Griffen (aus Foto, ungefähr)
TX, TY = 43.0, 40.5   # Schrauben hinter L1 und R1 (aus Foto, ungefähr)

parts = {}

trim = U(I(hollow(0, 1.7), TRIM + .15, -(front_z - .1)), I(hollow(0, 1.7), TIP + .15))
trim = I(trim, -pair(lambda s: cyl(STICK * s, 0, 10.6)), -PSB_H, -MUTE_H, -JACK)
parts['blende'] = trim

white = I(hollow(0, 2.0), -(TRIM - .1), -(TIP - .1))
SMOOTH = gaussian_filter(BODY, 3)  # unter der Blende ohne die feinen Rillen des Scans
under = I(SMOOTH + 2.5, -(SMOOTH + 4.3), BODY + 2.2, TRIM - 1.5, -(PSB_H - 1.5), -(MUTE_H - 1.5))
front = I(U(white, under), -front_z, -(PAD - .35))
ring = pair(lambda s: I(np.abs(np.sqrt((x3 - STICK * s) ** 2 + y3 ** 2) - 12.6) - 1.0, z3 - 13.5, 8.5 - z3))
posts = pair(lambda s: U(I(cyl(SX * s, SY, 2.8), -24 - z3), I(cyl(TX * s, TY, 2.6), z3 - 12, -6.6 - z3)))
front = U(front, I(ring, BODY + 2), I(posts, BODY + .6))
front = I(front, -pair(lambda s: cyl(STICK * s, 0, 11.6)), -DPAD_H, -FACE_H, -SMALL_H, -PSB_H, -MUTE_H, -JACK, -USB,
          -I(TRIGCUT, -posts), -pair(lambda s: I(U(cyl(SX * s, SY, 1.0), cyl(TX * s, TY, 1.0)), z3 - 0)))
parts['front'] = front

pad = I(hollow(0, 2.0), PAD + .1, -front_z)
parts['touchpad'] = pad

button = lambda s2, depth: I(hollow(0, depth), s2, 4 - z3)
parts['tasten'] = U(button(DPAD, 5), button(FACE, 5), button(SMALL, 4))
parts['tasten_schwarz'] = U(button(PSB, 5), button(MUTE, 4))

rear = U(I(hollow(0, 2.0), -(TIP - .1)), I(hollow(2.1, 3.8), TIP - 1))
rposts = pair(lambda s: I(cyl(SX * s, SY, 3.6), z3 + 24.3, -31 - z3))
tabs = pair(lambda s: box((41.5 * s, 40, -8), (5.0, 3.6, 1.2), .6))
rear = I(U(rear, I(rposts, BODY + 2.1)), front_z)
rear = U(I(rear, -TRIGCUT), I(tabs, BODY + 1))
rear = I(rear, -pair(lambda s: I(cyl(SX * s, SY, 2.9), z3 + 27.5)), -pair(lambda s: cyl(SX * s, SY, 1.2)),
         -pair(lambda s: cyl(TX * s, TY, 1.2)), -JACK, -USB)
parts['rueckseite'] = rear

for s, n1, n2 in ((-1, 'l1', 'l2'), (1, 'r1', 'r2')):
    shell = I(np.maximum(FULL, -(FULL + 2.6)), TRIG[s] + .1, EDGE - .7 - y3)
    parts[n1] = I(shell, -5.0 - z3)
    parts[n2] = I(U(shell, I(FULL, TRIG[s] + .1, EDGE - .7 - y3, 40 - y3)), z3 + 5.7)

BUDGET = {'blende': 40000, 'front': 60000, 'touchpad': 3000, 'tasten': 12000, 'tasten_schwarz': 3000, 'rueckseite': 34000,
          'l1': 3000, 'r1': 3000, 'l2': 4000, 'r2': 4000}
scene = trimesh.Scene()
for name, f in parts.items():
    f = np.broadcast_to(f, BODY.shape).astype(np.float32)
    v, t, _, _ = marching_cubes(f, 0.0, spacing=(H, H, H))
    m = trimesh.Trimesh(v, t[:, ::-1], process=True)
    comps = m.split(only_watertight=False)
    m = trimesh.util.concatenate([c for c in comps if len(c.faces) > 150])
    trimesh.smoothing.filter_taubin(m, lamb=.5, nu=.53, iterations=6)
    if len(m.faces) > BUDGET[name]:
        vs, fs = fast_simplification.simplify(m.vertices.astype(np.float32), m.faces, target_count=BUDGET[name], agg=6)
        m = trimesh.Trimesh(vs, fs, process=True)
    m.vertices += [X[0], Y[0], Z[0]]
    if m.volume < 0:
        m.invert()
    _ = m.vertex_normals
    print(f'{name:15s} {len(m.faces):6d} Dreiecke  Grenzen {np.round(m.bounds, 1).tolist()}')
    scene.add_geometry(m, node_name=name, geom_name=name)
scene.export(sys.argv[2])
allb = scene.bounds
print('gesamt', np.round(allb, 1).tolist(), 'Größe', np.round(allb[1] - allb[0], 1).tolist())
