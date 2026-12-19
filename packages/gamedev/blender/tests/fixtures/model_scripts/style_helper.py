"""A shared helper beside the model scripts, as a game's style.py would be."""


def trim(width):
    if width <= 0:
        raise ValueError(f'trim: width must be above 0; got {width}')
    return width
