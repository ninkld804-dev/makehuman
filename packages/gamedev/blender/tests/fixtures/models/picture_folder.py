import os

from wasd_model import *

# A crate whose script leaves a folder where the driver puts the picture: the finishing step refuses it before it
# writes any file.
options(atlas=256)
os.makedirs(os.path.join(os.environ['WASD_OUTPUT_DIR'], 'picture.jpg'))
box('Crate', (0.4, 0.4, 0.4), at=(0, 0, 0.2), mat=material('wood'))
