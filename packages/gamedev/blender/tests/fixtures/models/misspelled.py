from wasd_model import *

handle = cylinder('Handle', 0.02, 0.3, mat=material('wood'))
blade = box('Blade', (0.2, 0.01, 0.1), at=(0, 0, 0.2), mat=material('leathr'))
