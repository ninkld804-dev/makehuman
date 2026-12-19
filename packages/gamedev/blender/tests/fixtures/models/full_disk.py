from wasd_model import *
from wasd_model import sheet as pictures

# A crate whose picture cannot be written, as on a full disk: the finishing step then writes none of the model's files.
options(atlas=256)
box('Crate', (0.4, 0.4, 0.4), at=(0, 0, 0.2), mat=material('wood'))


def full(array, path):
    raise OSError(28, 'No space left on device', path)


pictures.save_picture = full
