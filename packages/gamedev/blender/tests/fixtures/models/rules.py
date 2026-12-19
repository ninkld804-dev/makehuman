from wasd_model import *

# The finishing rules the runtime tests read from the .glb: mirrored shapes keep their faces outward through part()
# and join(); materials the game finds by name keep that name; scatter() stands each copy on the surface wherever
# the piece was built; and the shapes that once built differently on every run (sphere, eye, blocks) build the same.
options(atlas=256, glow_size=64, cull=False)
metal = material('iron', name='Metal')
handle = material('wood', '#5a3d24')
handle.name = 'Handle'
stone = material('stone')

left = box('Left', (0.3, 0.2, 0.4), at=(-0.4, 0, 0.2), mat=metal)
left.scale = (1, -1.5, 1)
part(left, pivot=(-0.4, 0, 0))

right = box('RightBlock', (0.3, 0.2, 0.4), at=(0.4, 0, 0.2), mat=handle)
right.scale = (1, -1, 1)
joined = join('Joined', [right, planks('Boards', (0.4, 0.05, 0.3), n=3, at=(0.4, -0.2, 0.2), mat=handle)])
part(joined, pivot=(0.4, 0, 0))

wall = blocks('Wall', (1.0, 0.2, 0.6), at=(0, 0.6, 0.3), rows=3, cols=3, holes=[(0.35, 0, 0.65, 0.4)], mat=stone)
ball_ = sphere('Ball', 0.12, at=(0, -0.5, 0.12), mat=stone)
piece = cylinder('Stud', 0.015, 0.02, at=(5, 5, 5), sides=6, mat=metal)
studs = scatter('Studs', ball_, piece, 12, seed=2, where=lambda points, normals: normals[:, 2] > 0.3)
eye('Eye', (0.2, -0.5, 0.3), 0.03, mat_name='EmitEyes')
tint(wall, (0.01, 0.01, 0.01), where=lambda points, normals: normals[:, 1] < -0.5, amount=0.8)
