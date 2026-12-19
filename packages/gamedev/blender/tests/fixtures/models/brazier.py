from wasd_model import *

# A small brazier for the runtime test: an iron bowl on three legs with glowing coals, the coals a part of their own.
options(atlas=256, glow_size=64)
iron = material('iron')
bowl = lathe('Bowl', [(0.0, 0.5), (0.18, 0.52), (0.24, 0.62), (0.22, 0.62), (0.16, 0.55), (0.0, 0.54)], sides=16,
             mat=iron)
legs = [cylinder(f'Leg{i}', 0.02, 0.52, at=(0.15 * math.cos(a), 0.15 * math.sin(a), 0.26), sides=8, mat=iron)
        for i, a in enumerate((0.5, 2.6, 4.7))]
stand = join('Brazier', [bowl, *legs])
coals = blob('Coals', [ball((0, 0, 0.57), (0.15, 0.15, 0.05))], res=0.03, mat=glow('embers', strength=3.0))
part(stand, pivot=(0, 0, 0))
part(coals, pivot=(0, 0, 0.55), parent=stand)
empty('FirePoint', (0, 0, 0.65), parent=coals)
