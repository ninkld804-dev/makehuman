from wasd_model import *

# A block whose side is in beside.txt, which the script opens by a relative path: build_models runs a script in its
# own folder.
options(atlas=256)
with open('beside.txt', encoding='utf-8') as file:
    side = float(file.read())
box('Block', (side, side, side), at=(0, 0, side / 2), mat=material('stone'))
