from wasd_model import *

# A furry ball whose tufts alone would take more than half of a small budget, beside a pebble the budget simplifies.
options(atlas=256, tris=1200, cull=False)
body = blob('Body', [ball((0, 0, 0.3), 0.25)], res=0.03, mat=material('fur'))
join('Body', [body, tufts('Coat', body, 200, 0.06)])
sphere('Pebble', 0.1, at=(0.5, 0, 0.1), sides=24, mat=material('stone'))
