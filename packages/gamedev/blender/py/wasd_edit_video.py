"""Render a video edit with Blender's Video Sequence Editor: the ``edit_video`` tool of the WASD Engine Blender server.

The server runs this file through its script runs, as ``blender --background --python wasd_edit_video.py -- <edit>``
runs it, where ``<edit>`` is the path of a JSON file that holds the edit with every default filled in. The run
measures each file with Blender, lays the scenes out on one timeline, renders the video to an .mp4 file (H.264 with
AAC sound) unless the edit is a draft, writes the captions beside it as an .srt file, or without captions removes the
one an earlier render left there, renders sheets of frames, and writes ``report.json`` into the folder that
``WASD_OUTPUT_DIR`` names. An edit that cannot be laid out, such as a shot that ends past the end of its file or
narration longer than its scene, writes ``error.json`` with a message for the agent instead, prints that message after
``edit_video:``, and exits with code 2.

The timeline counts whole frames from 0; Blender's frame is the timeline frame plus 1. Scenes play in order and the
shots of a scene play in order with cuts between them. A scene that dissolves into the previous one starts
``TRANSITION_SECONDS`` before that one ends; a fade goes through black without overlap. Shots alternate between two
groups of channels so that a dissolve can overlap them, and the shot on top fades. The planning functions use no
``bpy``, so the tests run them under any Python.
"""

import json
import math
import os
import re
import shutil
import sys
import time

TRANSITION_SECONDS = 0.5
"""Length of a dissolve, and of each half of a fade through black."""

CAPTION_GAP = 0.1
"""Seconds that consecutive narrations must keep apart."""

NARRATION_TOLERANCE = 0.1
"""Seconds that narration may run past the end of its scene."""

DUCK_ATTACK = 0.25
"""Seconds over which music drops before narration starts."""

DUCK_RELEASE = 0.6
"""Seconds over which music returns after narration ends."""

DUCK_HOLD = 1.0
"""Pauses between narrations shorter than this keep the music down."""

MUSIC_FADE_IN = 1.5
MUSIC_FADE_OUT = 2.5
TEXT_FADE = 0.25
LABEL_SECONDS = 3.5
TITLE_DIM = 0.45
"""Opacity of the black layer under a title."""

FILL_DARKEN = 0.45
"""Brightness of the blurred copy behind a picture whose shape differs from the video's."""

VOICE_LEVEL = -18.0
"""Level of narration, in decibels of full scale, as ``gated_level`` measures it."""

MUSIC_LEVEL = -21.0
"""Level of music where no narration plays."""

SOUND_LEVEL = -20.0
"""Level of sounds."""

PEAK_CEILING = -1.0
"""Highest peak, in decibels of full scale, that raising a file's level may give it."""

ASPECT_TOLERANCE = 0.02
SHEET_TILE_EDGE = 480
"""Longest edge of a frame on a sheet, in pixels."""

SHEET_MAX_EDGE = 1568
SHEET_PAD = 8
SHEET_LABEL_PIXELS = 15
"""Height of the labels on a sheet's frames, in the sheet's pixels."""

MAX_SHEETS = 12

CJK = re.compile('[\u1100-\u11ff\u3000-\u30ff\u3130-\u318f\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]')
SENTENCE_END = '.!?。！？'
BREAK_AFTER = SENTENCE_END + ',;:、，；：'


class EditError(Exception):
    """A problem in the edit that the agent can fix, worded for the agent."""


def frames(seconds, fps):
    """Whole timeline frames of ``seconds``."""
    return int(round(seconds * fps))


def clock(frame, fps):
    """A timeline frame as m:ss.s."""
    seconds = frame / fps
    minutes = int(seconds // 60)
    return f'{minutes}:{seconds - minutes * 60:04.1f}'


def gain(db):
    """The amplitude factor of a level in decibels."""
    return 10 ** (db / 20)


def name_of(path):
    """The file name that messages give for a path."""
    return os.path.basename(path)


def text_weight(text):
    """How long a caption reads: CJK characters count twice."""
    return sum(2 if CJK.match(char) else 1 for char in text)


def split_long(word, max_weight):
    """Split a word longer than a line, such as CJK text without spaces, after punctuation in the second half of a line,
    or else where the line fills."""
    pieces = []
    while text_weight(word) > max_weight:
        cut, weight, punctuation = 0, 0, 0
        for index, char in enumerate(word):
            weight += text_weight(char)
            if weight > max_weight:
                break
            cut = index + 1
            if char in BREAK_AFTER and weight >= max_weight / 2:
                punctuation = index + 1
        cut = punctuation or max(1, cut)
        pieces.append(word[:cut])
        word = word[cut:]
    return pieces + ([word] if word else [])


def join_words(words):
    """Words as one line: CJK characters join without a space."""
    line = ''
    for word in words:
        line = line + word if not line or (CJK.match(line[-1]) and CJK.match(word[0])) else f'{line} {word}'
    return line


def caption_chunks(text, max_weight):
    """Split caption text into lines of at most ``max_weight``: each sentence on lines of its own, and a sentence too
    long for one line into lines of about equal length that end, where they can, after a comma or other break."""
    sentences, current = [], []
    for word in text.split():
        for piece in split_long(word, max_weight):
            current.append(piece)
            if piece[-1] in SENTENCE_END:
                sentences.append(current)
                current = []
    if current:
        sentences.append(current)
    chunks = []
    for words in sentences:
        weight = text_weight(join_words(words))
        count = math.ceil(weight / max_weight)
        target = weight / count
        line, made = [], 0
        for index, word in enumerate(words):
            candidate = join_words(line + [word])
            if line and text_weight(candidate) > max_weight:
                chunks.append(join_words(line))
                line, made = [word], made + 1
                continue
            line.append(word)
            filled = text_weight(candidate)
            if index + 1 < len(words) and made < count - 1 and filled >= target * 0.75 and (word[-1] in BREAK_AFTER or filled >= target):
                chunks.append(candidate)
                line, made = [], made + 1
        if line:
            chunks.append(join_words(line))
    merged = []
    for chunk in chunks:
        # A short sentence shares a line with its neighbor, so that it stays on screen long enough to read.
        if merged and text_weight(join_words([merged[-1], chunk])) <= max_weight and min(text_weight(merged[-1]), text_weight(chunk)) < max_weight / 3:
            merged[-1] = join_words([merged[-1], chunk])
        else:
            merged.append(chunk)
    return merged


def caption_times(chunks, start, end):
    """Time ``chunks`` across the frames from ``start`` to ``end`` in proportion to their reading weight.

    Returns ``(start, end, text)`` triples that touch end to start.
    """
    weights = [max(1, text_weight(chunk)) for chunk in chunks]
    total = sum(weights)
    span = end - start
    timed, position, done = [], start, 0
    for chunk, weight in zip(chunks, weights):
        done += weight
        finish = start + int(round(span * done / total))
        if finish > position:
            timed.append((position, finish, chunk))
            position = finish
    return timed


def srt_time(frame, fps):
    """A timeline frame as an SRT timestamp."""
    milliseconds = int(round(frame / fps * 1000))
    hours, rest = divmod(milliseconds, 3_600_000)
    minutes, rest = divmod(rest, 60_000)
    seconds, milliseconds = divmod(rest, 1000)
    return f'{hours:02d}:{minutes:02d}:{seconds:02d},{milliseconds:03d}'


def srt_text(captions, fps):
    """The SubRip text of timed captions."""
    blocks = []
    for index, (start, end, text) in enumerate(captions, 1):
        blocks.append(f'{index}\n{srt_time(start, fps)} --> {srt_time(end, fps)}\n{text}\n')
    return '\n'.join(blocks)


def write_captions(output, captions, fps):
    """Write timed ``captions`` beside the video ``output`` as an .srt file of the same name, or, without captions,
    remove the .srt file of that name, such as one that an earlier render left there, which video players would show
    with this video.

    Returns the path written and the path removed, each None when there is none.
    """
    srt = os.path.splitext(output)[0] + '.srt'
    if captions:
        with open(srt, 'w', encoding='utf-8') as handle:
            handle.write(srt_text(captions, fps))
        return srt, None
    if os.path.isfile(srt):
        os.remove(srt)
        return None, srt
    return None, None


def gated_level(powers):
    """The level of audio in decibels of full scale from the mean power of its blocks: blocks below -70 dB are left
    out, then blocks more than 10 dB below the mean of the rest, as ITU-R BS.1770 gates loudness, without its frequency
    weighting. Returns None for silence."""
    loud = [power for power in powers if power > 1e-7]
    if not loud:
        return None
    mean = sum(loud) / len(loud)
    kept = [power for power in loud if power > mean / 10] or loud
    return 10 * math.log10(sum(kept) / len(kept))


def level_gain(measured, target, adjust):
    """Decibels that bring a file measured at ``measured`` (its ``level`` and ``peak``) to ``target``, plus ``adjust``,
    without raising its peak above PEAK_CEILING."""
    if measured.get('level') is None:
        return adjust
    gain_db = target - measured['level'] + adjust
    if measured.get('peak') is not None:
        gain_db = min(gain_db, PEAK_CEILING - measured['peak'])
    return gain_db


def envelope(points):
    """Sorted ``(frame, value)`` breakpoints of a piecewise linear function, keeping the last value at each frame."""
    merged = {}
    for frame, value in points:
        merged[frame] = value
    return sorted(merged.items())


def value_at(points, frame):
    """The value of a piecewise linear function at ``frame``, constant beyond its ends."""
    if frame <= points[0][0]:
        return points[0][1]
    for (left, low), (right, high) in zip(points, points[1:]):
        if frame <= right:
            return low if right == left else low + (high - low) * (frame - left) / (right - left)
    return points[-1][1]


def music_levels(bed, narrations, fps, duck_db):
    """The volume keyframes of one music bed: its fades and its drop under narration, as ``(frame, factor)`` pairs.
    Narration that plays across the bed's start or end keeps the music down there too."""
    start, end = bed['start_frame'], bed['end_frame']
    length = end - start
    fade_in = min(frames(MUSIC_FADE_IN, fps), length // 4)
    fade_out = min(frames(MUSIC_FADE_OUT, fps), length // 4)
    fades = envelope([(start, 0.0), (start + fade_in, 1.0), (end - fade_out, 1.0), (end, 0.0)])
    full, ducked = gain(bed['volume_db']), gain(bed['volume_db'] + duck_db)
    attack, release, hold = frames(DUCK_ATTACK, fps), frames(DUCK_RELEASE, fps), frames(DUCK_HOLD, fps)
    spans = []
    for narration in narrations:
        if narration['end_frame'] <= start or narration['start_frame'] >= end:
            continue
        span = [narration['start_frame'], narration['end_frame']]
        if spans and span[0] - spans[-1][1] <= attack + release + hold:
            spans[-1][1] = span[1]
        else:
            spans.append(span)
    duck = []
    for low, high in spans:
        duck += [(low - attack, full), (low, ducked), (high, ducked), (high + release, full)]
    # No breakpoints at the bed's own ends, where one would lift a drop that is still under way: value_at holds the
    # envelope's ends, and the fades' keys give the bed's ends their values.
    duck = envelope(duck) or [(start, full)]
    keys = sorted({frame for frame, _ in fades} | {frame for frame, _ in duck if start <= frame <= end})
    return [(frame, value_at(fades, frame) * value_at(duck, frame)) for frame in keys]


def shot_frames(shot, media, fps, where):
    """Timeline length of a shot, and for a video its trim: seconds of its file, and the timeline frames that the trim
    leaves out before it, counted as Blender counts them once the clip plays at the shot's speed.

    Raises EditError for a trim that does not lie inside the file.
    """
    if shot['kind'] != 'video':
        return frames(shot['seconds'], fps), None
    seconds = media[shot['file']]['seconds']
    start = shot['from']
    end = seconds if shot['to'] is None else shot['to']
    if start >= seconds:
        raise EditError(f'{where}: from {start:.2f} s is not before the end of {name_of(shot["file"])}, which lasts {seconds:.2f} s.')
    if end > seconds + 1 / fps:
        raise EditError(f'{where}: to {end:.2f} s is past the end of {name_of(shot["file"])}, which lasts {seconds:.2f} s.')
    end = min(end, seconds)
    if end <= start:
        raise EditError(f'{where}: to ({end:.2f} s) must come after from ({start:.2f} s).')
    speed = shot['speed']
    offset = frames(start / speed, fps)
    length = min(frames(end / speed, fps), frames(seconds / speed, fps)) - offset
    if length < 2:
        raise EditError(f'{where} lasts less than two frames; lengthen it.')
    return length, (start, end, offset)


def plan(edit, media):
    """Lay an edit out on the timeline.

    ``media`` maps each file to what Blender measured: ``seconds`` for videos and audio, and ``width`` and ``height``
    for videos and images. Returns the plan that ``build`` turns into strips and the report describes; raises
    EditError for an edit that does not fit together.
    """
    fps = edit['fps']
    overlap = frames(TRANSITION_SECONDS, fps)
    aspect = edit['width'] / edit['height']
    scenes, shots, narrations, warnings = [], [], [], []
    cursor = 0
    for index, scene in enumerate(edit['scenes']):
        number = index + 1
        transition = scene['transition']
        if index > 0 and transition == 'dissolve':
            start = cursor - overlap
        else:
            start = cursor
        position = start
        scene_shots = []
        for shot_index, shot in enumerate(scene['shots']):
            where = f'Scene {number} shot {shot_index + 1}'
            length, trim = shot_frames(shot, media, fps, where)
            fill = False
            if shot['kind'] != 'color' and shot['fit'] == 'fit':
                size = media[shot['file']]
                fill = abs(size['width'] / size['height'] - aspect) / aspect > ASPECT_TOLERANCE
            planned = {
                'scene': number, 'number': shot_index + 1, 'kind': shot['kind'], 'start_frame': position,
                'end_frame': position + length, 'shot': shot, 'trim': trim, 'fill': fill, 'group': len(shots) % 2,
                'fade_in': 0, 'fade_out': 0, 'dissolve_in': 0, 'dissolve_out': 0,
            }
            if length < frames(1.0, fps):
                warnings.append(f'{where} lasts {length / fps:.2f} s; shots under a second flash by.')
            scene_shots.append(planned)
            shots.append(planned)
            position += length
        first, last = scene_shots[0], scene_shots[-1]
        if index == 0:
            if transition != 'cut':
                first['fade_in'] = overlap
        elif transition == 'dissolve':
            previous = shots[len(shots) - len(scene_shots) - 1]
            if previous['end_frame'] - previous['start_frame'] <= overlap or first['end_frame'] - first['start_frame'] <= overlap:
                raise EditError(f'Scene {number} dissolves into scene {number - 1} over {TRANSITION_SECONDS} s, so the shots on '
                                f'either side must each last longer than that; lengthen them or use a cut.')
            if first['group'] > previous['group']:
                first['dissolve_in'] = overlap
            else:
                previous['dissolve_out'] = overlap
        elif transition == 'fade':
            previous = shots[len(shots) - len(scene_shots) - 1]
            half = min(overlap, (previous['end_frame'] - previous['start_frame']) // 2, (first['end_frame'] - first['start_frame']) // 2)
            previous['fade_out'] = half
            first['fade_in'] = half
        end = position
        visible = start + (overlap if index > 0 and transition == 'dissolve' else 0)
        narration = None
        if scene['narration'] is not None:
            seconds = media[scene['narration']['file']]['seconds']
            narration_start = start + frames(scene['narration']['delay'], fps)
            narration_end = narration_start + frames(seconds, fps)
            if narration_end > end + frames(NARRATION_TOLERANCE, fps):
                over = (narration_end - end) / fps
                raise EditError(f'Scene {number}: its narration lasts {seconds:.1f} s from {scene["narration"]["delay"]:.1f} s into the '
                                f'scene, {over:.1f} s longer than the scene\'s {(end - start) / fps:.1f} s of shots. Add or lengthen '
                                'shots, or shorten the narration.')
            if narrations and narration_start < narrations[-1]['end_frame'] + frames(CAPTION_GAP, fps):
                previous_narration = narrations[-1]
                raise EditError(f'Scene {number}: its narration starts at {clock(narration_start, fps)}, before scene '
                                f'{previous_narration["scene"]}\'s ends at {clock(previous_narration["end_frame"], fps)}. Lengthen scene '
                                f'{previous_narration["scene"]}\'s shots or delay this narration.')
            narration = {
                'scene': number, 'file': scene['narration']['file'], 'start_frame': narration_start, 'end_frame': narration_end,
                'gain_db': level_gain(media[scene['narration']['file']], VOICE_LEVEL, edit['narration_db']),
            }
            narrations.append(narration)
            if (end - narration_end) / fps > 6:
                warnings.append(f'Scene {number} runs {(end - narration_end) / fps:.1f} s past its narration.')
        scenes.append({
            'number': number, 'start_frame': start, 'end_frame': end, 'visible_frame': visible, 'transition': transition,
            'label': scene['label'], 'title': scene['title'], 'subtitle': scene['subtitle'], 'caption': scene['caption'],
            'narration': narration, 'shots': scene_shots,
        })
        cursor = end
    # Shots alternate between two groups of channels; one shot must end before the next of its group starts.
    for index in range(2, len(shots)):
        if shots[index]['start_frame'] < shots[index - 2]['end_frame']:
            raise EditError(f'Scene {shots[index - 1]["scene"]} dissolves in and out over {TRANSITION_SECONDS} s each, so its shot must '
                            f'last at least {2 * TRANSITION_SECONDS} s; lengthen it or use a cut.')
    total = cursor
    shots[-1]['fade_out'] = max(shots[-1]['fade_out'], min(frames(edit['end_fade'], fps), (shots[-1]['end_frame'] - shots[-1]['start_frame']) // 2))
    for position, scene in enumerate(scenes):
        following = scenes[position + 1] if position + 1 < len(scenes) else None
        scene['text_end_frame'] = scene['end_frame'] - (overlap if following is not None and following['transition'] == 'dissolve' else 0)
        if following is None or following['transition'] == 'fade':
            scene['text_end_frame'] -= scene['shots'][-1]['fade_out'] // (2 if following is None else 1)
    music = []
    for index, bed in enumerate(edit['music']):
        where = f'Music {index + 1} ({name_of(bed["file"])})'
        start = frames(bed['start'], fps)
        end = total if bed['end'] is None else min(total, frames(bed['end'], fps))
        if start >= total:
            raise EditError(f'{where} starts at {bed["start"]:.1f} s, after the video ends at {total / fps:.1f} s.')
        if end - start < frames(1.0, fps):
            raise EditError(f'{where} plays less than a second; give it a later end or an earlier start.')
        needed = (end - start) / fps
        available = media[bed['file']]['seconds'] - bed['from']
        if needed > available + 0.05:
            raise EditError(f'{where}: the video needs {needed:.1f} s of it from {bed["from"]:.1f} s into the file, which has '
                            f'{max(0.0, available):.1f} s there. Make a longer track, or change from, start, or end.')
        music.append({
            'file': bed['file'], 'from': bed['from'], 'start_frame': start, 'end_frame': end,
            'volume_db': level_gain(media[bed['file']], MUSIC_LEVEL, bed['volume_db']),
        })
    for bed in music:
        bed['levels'] = music_levels(bed, narrations, fps, edit['duck_db'])
    sounds = []
    for index, sound in enumerate(edit['sounds']):
        at = frames(sound['at'], fps)
        if at >= total:
            raise EditError(f'Sound {index + 1} ({name_of(sound["file"])}) plays at {sound["at"]:.1f} s, after the video ends at {total / fps:.1f} s.')
        length = min(frames(media[sound['file']]['seconds'], fps), total - at)
        sounds.append({
            'file': sound['file'], 'start_frame': at, 'end_frame': at + length,
            'volume_db': level_gain(media[sound['file']], SOUND_LEVEL, sound['volume_db']),
        })
    captions = []
    vertical = edit['height'] > edit['width']
    for scene in scenes:
        if not scene['caption']:
            continue
        if scene['narration'] is not None:
            low, high = scene['narration']['start_frame'], scene['narration']['end_frame']
        else:
            low, high = scene['visible_frame'] + frames(0.3, fps), scene['text_end_frame'] - frames(0.3, fps)
        if high - low < frames(0.5, fps):
            raise EditError(f'Scene {scene["number"]} is too short to show its caption; lengthen it or drop the caption.')
        chunks = caption_chunks(scene['caption'], 42 if vertical else 84)
        captions += caption_times(chunks, low, high)
    return {
        'fps': fps, 'width': edit['width'], 'height': edit['height'], 'total_frames': total, 'scenes': scenes, 'shots': shots,
        'narrations': narrations, 'music': music, 'sounds': sounds, 'captions': captions, 'warnings': warnings,
    }


def sheet_frames(plan_value, detail):
    """The frames a sheet shows, with their labels: three of each shot (near its start, its middle, and near its end) for
    a detailed sheet, and the middle of each shot otherwise."""
    fps = plan_value['fps']
    chosen = []
    for shot in plan_value['shots']:
        start, end = shot['start_frame'], shot['end_frame']
        length = end - start
        margin = max(1, int(round(length * 0.1)))
        picks = [start + margin, start + length // 2, end - 1 - margin] if detail else [start + length // 2]
        for frame in picks:
            frame = min(max(frame, start), end - 1)
            label = f'{shot["scene"]}.{shot["number"]} {clock(frame, fps)}'
            if shot['trim'] is not None:
                source = shot['trim'][0] + (frame - start) / fps * shot['shot']['speed']
                name = name_of(shot['shot']['file'])
                label += f' · {name if len(name) <= 16 else name[:15] + "…"} {source:.1f}s'
            chosen.append((frame, label))
    return chosen


def report_of(plan_value, edit):
    """The report's timeline: each scene's and shot's times in seconds, the narration and music, and the warnings."""
    fps = plan_value['fps']

    def seconds(frame):
        return round(frame / fps, 2)

    scenes = []
    for scene in plan_value['scenes']:
        entry = {'scene': scene['number'], 'start': seconds(scene['start_frame']), 'end': seconds(scene['end_frame'])}
        for key in ('label', 'title'):
            if scene[key]:
                entry[key] = scene[key]
        if scene['narration'] is not None:
            entry['narration'] = {'start': seconds(scene['narration']['start_frame']), 'end': seconds(scene['narration']['end_frame'])}
        entry['shots'] = []
        for shot in scene['shots']:
            item = {'start': seconds(shot['start_frame']), 'end': seconds(shot['end_frame']), 'kind': shot['kind']}
            if shot['kind'] != 'color':
                item['file'] = shot['shot']['file']
            if shot['trim'] is not None:
                item['from'], item['to'] = round(shot['trim'][0], 2), round(shot['trim'][1], 2)
                if shot['shot']['speed'] != 1:
                    item['speed'] = shot['shot']['speed']
            entry['shots'].append(item)
        scenes.append(entry)
    return {
        'draft': edit['draft'], 'width': edit['width'], 'height': edit['height'], 'fps': fps, 'seconds': seconds(plan_value['total_frames']),
        'scenes': scenes,
        'music': [{'file': bed['file'], 'start': seconds(bed['start_frame']), 'end': seconds(bed['end_frame'])} for bed in plan_value['music']],
        'captions': len(plan_value['captions']), 'warnings': plan_value['warnings'],
    }


# Blender from here on. Blender 5 renamed the strip collection and the strip frame properties; the old names serve an
# installed Blender 4.


def strip_collection(scene):
    """The scene's strips: ``strips`` since Blender 5, ``sequences`` before."""
    editor = scene.sequence_editor
    return editor.strips if hasattr(editor, 'strips') else editor.sequences


def read(strip, name, old):
    """A strip frame property under its Blender 5 name, or its Blender 4 one."""
    return getattr(strip, name) if hasattr(strip, name) else getattr(strip, old)


def write(strip, name, old, value):
    setattr(strip, name if hasattr(strip, name) else old, value)


def place(strip, content_start, start, end, what, channel=None):
    """Move a strip's content to ``content_start`` and its handles to ``start`` and ``end``, in Blender frames, and keep
    it on ``channel`` when one is given.

    Blender lifts a strip that overlaps another one on its channel to a free channel as it moves, and a video's content
    reaches past its handles until they are set, so the strip goes back to ``channel`` once they are. Raises
    RuntimeError when the strip did not land on those frames and that channel.
    """
    write(strip, 'content_start', 'frame_start', content_start)
    write(strip, 'left_handle', 'frame_final_start', start)
    write(strip, 'right_handle', 'frame_final_end', end)
    if channel is not None and strip.channel != channel:
        strip.channel = channel
    placed = (read(strip, 'left_handle', 'frame_final_start'), read(strip, 'right_handle', 'frame_final_end'))
    if placed != (start, end):
        raise RuntimeError(f'{what} landed at frames {placed[0]}-{placed[1]}, not {start}-{end}')
    if channel is not None and strip.channel != channel:
        raise RuntimeError(f'{what} landed on channel {strip.channel}, not {channel}')


def new_effect(strips, name, kind, channel, start, length, input1=None):
    """An effect strip of ``length`` frames from Blender frame ``start``, with Blender 5's or Blender 4's arguments."""
    try:
        if input1 is None:
            return strips.new_effect(name, kind, channel, start, length=length)
        return strips.new_effect(name, kind, channel, start, length=length, input1=input1)
    except TypeError:
        if input1 is None:
            return strips.new_effect(name, kind, channel, start, frame_end=start + length)
        return strips.new_effect(name, kind, channel, start, frame_end=start + length, seq1=input1)


def measure(bpy, edit):
    """Measure every file of the edit with Blender: seconds of videos and audio, pixels of videos and images.

    Raises EditError for a file that Blender cannot read as the kind the edit uses it as.
    """
    strips = strip_collection(bpy.context.scene)
    fps = edit['fps']
    media = {}
    wanted = []
    for scene_index, item in enumerate(edit['scenes']):
        for shot in item['shots']:
            if shot['kind'] != 'color':
                wanted.append((shot['file'], shot['kind'], f'Scene {scene_index + 1}'))
        if item['narration'] is not None:
            wanted.append((item['narration']['file'], 'audio', f'Scene {scene_index + 1}\'s narration'))
    wanted += [(bed['file'], 'audio', 'Music') for bed in edit['music']]
    wanted += [(sound['file'], 'audio', 'A sound') for sound in edit['sounds']]
    for path, kind, where in wanted:
        if path in media:
            continue
        if kind == 'image':
            try:
                image = bpy.data.images.load(path, check_existing=False)
            except RuntimeError:
                raise EditError(f'{where}: Blender cannot read {name_of(path)} as an image.') from None
            width, height = image.size
            bpy.data.images.remove(image)
            if width <= 0 or height <= 0:
                raise EditError(f'{where}: Blender cannot read {name_of(path)} as an image.')
            media[path] = {'width': width, 'height': height}
            continue
        try:
            strip = strips.new_movie('measure', path, 128, 1) if kind == 'video' else strips.new_sound('measure', path, 128, 1)
        except RuntimeError:
            raise EditError(f'{where}: Blender cannot read {name_of(path)} as {"a video" if kind == "video" else "audio"}.') from None
        length = read(strip, 'duration', 'frame_final_duration')
        if kind == 'video':
            element = strip.elements[0] if len(strip.elements) else None
            width, height = (element.orig_width, element.orig_height) if element is not None else (0, 0)
            clip_fps = strip.fps
            strips.remove(strip)
            if length < 1 or width <= 0 or clip_fps <= 0:
                raise EditError(f'{where}: Blender cannot read {name_of(path)} as a video.')
            media[path] = {'seconds': length / clip_fps, 'width': width, 'height': height}
        else:
            readable = strip.sound is not None
            strips.remove(strip)
            if not readable or length < 1:
                raise EditError(f'{where}: Blender cannot read {name_of(path)} as audio.')
            media[path] = {'seconds': length / fps, **audio_level(path)}
    return media


def audio_level(path):
    """The ``level`` (see ``gated_level``) and ``peak`` of an audio file, in decibels of full scale, from 400 ms blocks
    every 100 ms of its samples at 16 kHz, averaging the power of its channels."""
    import aud
    import numpy

    samples = aud.Sound(path).resample(16000, 1).data().astype(numpy.float64)
    if samples.size == 0:
        return {'level': None, 'peak': None}
    peak = float(numpy.max(numpy.abs(samples)))
    power = numpy.mean(samples * samples, axis=1)
    block, hop = 6400, 1600
    sums = numpy.concatenate(([0.0], numpy.cumsum(power)))
    starts = numpy.arange(0, max(1, power.size - block + 1), hop)
    ends = numpy.minimum(starts + block, power.size)
    powers = (sums[ends] - sums[starts]) / (ends - starts)
    return {'level': gated_level(powers.tolist()), 'peak': 20 * math.log10(peak) if peak > 0 else None}


class Builder:
    """Turns a plan into strips of the current scene's sequence editor.

    Blender takes a retiming key for one of the first strip without retiming keys before its own, and can crash on
    moving it, and it misplaces keys once the scene has keyframes. ``build`` therefore makes the video strips before any
    other strip and gives each retiming keys, even at its own speed, and ``keys`` queues keyframes, which ``build``
    inserts last.
    """

    BASE = 1
    GROUPS = (2, 5)
    DIM = 8
    LABEL = 9
    TITLE = 10
    SUBTITLE = 11
    CAPTION = 12
    SHEET_LABEL = 13
    NARRATION = 20
    MUSIC = 21
    SOUNDS = 30

    def __init__(self, bpy, edit, plan_value):
        self.bpy = bpy
        self.edit = edit
        self.plan = plan_value
        self.scene = bpy.context.scene
        self.strips = strip_collection(self.scene)
        self.fps = plan_value['fps']
        self.base = min(edit['width'], edit['height'])
        self.vertical = edit['height'] > edit['width']
        self.fonts = {}
        self.count = 0
        self.queued = []

    def name(self, kind):
        self.count += 1
        return f'{kind}-{self.count}'

    def font(self, text):
        """Inter for text it covers, Noto Sans CJK for Chinese, Japanese, and Korean; Blender's own font when neither ships."""
        file = 'Noto Sans CJK Regular.woff2' if CJK.search(text) else 'Inter.woff2'
        if file not in self.fonts:
            folder = self.bpy.utils.system_resource('DATAFILES', path='fonts')
            path = os.path.join(folder, file) if folder else ''
            self.fonts[file] = self.bpy.data.fonts.load(path, check_existing=True) if path and os.path.isfile(path) else None
        return self.fonts[file]

    def keys(self, target, prop, points):
        """Queue keyframes of ``prop`` at timeline frames, as ``(frame, value)`` pairs."""
        self.queued.append((target, prop, points))

    def insert_keys(self):
        for target, prop, points in self.queued:
            for frame, value in points:
                setattr(target, prop, value)
                target.keyframe_insert(prop, frame=frame + 1)
        self.queued = []

    def alpha(self, strip, start, end, fade_in, fade_out, peak=1.0):
        """Fade a strip's opacity in over its first ``fade_in`` frames and out over its last ``fade_out``."""
        strip.blend_alpha = peak
        points = []
        if fade_in > 0:
            points += [(start, 0.0), (start + fade_in, peak)]
        if fade_out > 0:
            points += [(end - fade_out, peak), (end, 0.0)]
        if points:
            self.keys(strip, 'blend_alpha', points)

    def picture(self, shot, channel, fit, mute=False):
        """One strip that shows a shot's file or color from its timeline start to its end."""
        start, end = shot['start_frame'] + 1, shot['end_frame'] + 1
        source = shot['shot']
        what = f'shot {shot["scene"]}.{shot["number"]}'
        if shot['kind'] == 'color':
            strip = new_effect(self.strips, self.name('color'), 'COLOR', channel, start, end - start)
            strip.color = source['color']
            return strip
        if shot['kind'] == 'image':
            strip = self.strips.new_image(self.name('image'), source['file'], channel, start, fit_method=fit)
            write(strip, 'duration', 'frame_final_duration', end - start)
            place(strip, start, start, end, what, channel)
        else:
            strip = self.strips.new_movie(self.name('video'), source['file'], channel, start, fit_method=fit)
            content = read(strip, 'duration', 'frame_final_duration')
            clip_fps = strip.fps if strip.fps > 0 else self.fps
            rate = clip_fps / self.fps * source['speed']
            retiming = strip.retiming_keys
            if len(retiming) == 0:
                retiming.add(timeline_frame=start)
            if abs(rate - 1) > 1e-6:
                retiming[len(retiming) - 1].timeline_frame = start + max(1, int(round(content / rate)))
            place(strip, start - shot['trim'][2], start, end, what, channel)
        strip.mute = mute
        return strip

    def pictures(self, shot):
        """The picture strips of a video or image shot: its picture, and a hidden copy that fills the frame when their
        shapes differ, which ``effects`` blurs."""
        channel = self.GROUPS[shot['group']]
        hidden = self.picture(shot, channel, 'FILL', mute=True) if shot['fill'] else None
        main = self.picture(shot, channel + 2, 'FILL' if shot['shot']['fit'] == 'fill' else 'FIT')
        return {'hidden': hidden, 'main': main}

    def effects(self, shot, strips):
        """A shot's color, the blur behind its picture, its zoom, and its fades."""
        channel = self.GROUPS[shot['group']]
        start, end = shot['start_frame'] + 1, shot['end_frame'] + 1
        faded = []
        if shot['kind'] == 'color':
            main = self.picture(shot, channel + 2, 'FIT')
        else:
            main = strips['main']
            if strips['hidden'] is not None:
                blur = new_effect(self.strips, self.name('blur'), 'GAUSSIAN_BLUR', channel + 1, start, end - start, input1=strips['hidden'])
                blur.size_x = blur.size_y = max(8.0, self.base * 0.03)
                blur.color_multiply = FILL_DARKEN
                faded.append(blur)
        faded.append(main)
        zoom = shot['shot']['zoom']
        if zoom != 1:
            # The fit already scaled the picture; the zoom multiplies that scale.
            for axis in ('scale_x', 'scale_y'):
                fitted = getattr(main.transform, axis)
                self.keys(main.transform, axis, [(shot['start_frame'], fitted), (shot['end_frame'], fitted * zoom)])
        fade_in = max(shot['fade_in'], shot['dissolve_in'])
        fade_out = max(shot['fade_out'], shot['dissolve_out'])
        for strip in faded:
            self.alpha(strip, shot['start_frame'], shot['end_frame'], fade_in, fade_out)

    def text(self, channel, start, end, value, size, location, align, anchor_y, bold=False, box=0.0, wrap=0.9, fade=None):
        """A white text strip with a soft shadow from timeline frame ``start`` to ``end`` that fades in and out."""
        strip = new_effect(self.strips, self.name('text'), 'TEXT', channel, start + 1, end - start)
        strip.text = value
        font = self.font(value)
        if font is not None:
            strip.font = font
        strip.font_size = size
        strip.use_bold = bold
        strip.color = (1.0, 1.0, 1.0, 1.0)
        strip.location = location
        strip.alignment_x = align
        strip.anchor_x = align
        strip.anchor_y = anchor_y
        strip.wrap_width = wrap
        strip.use_shadow = True
        strip.shadow_color = (0.0, 0.0, 0.0, 0.6)
        for prop, value in (('shadow_offset', 0.04), ('shadow_blur', 0.4)):
            if hasattr(strip, prop):
                setattr(strip, prop, value)
        if box > 0:
            strip.use_box = True
            strip.box_color = (0.0, 0.0, 0.0, box)
            strip.box_margin = 0.012
            if hasattr(strip, 'box_roundness'):
                strip.box_roundness = 0.35
        length = frames(TEXT_FADE, self.fps) if fade is None else fade
        length = min(length, (end - start) // 3)
        self.alpha(strip, start, end, length, length)
        return strip

    def scene_text(self, scene):
        """A scene's label, and its title and subtitle over a dimmed picture."""
        fps = self.fps
        start, end = scene['visible_frame'], scene['text_end_frame']
        if scene['label']:
            label_start = start + frames(0.2, fps)
            label_end = min(end - frames(0.1, fps), label_start + frames(LABEL_SECONDS, fps))
            if label_end - label_start >= frames(0.8, fps):
                location = (0.06, 0.875) if self.vertical else (0.04, 0.93)
                self.text(self.LABEL, label_start, label_end, scene['label'], round(self.base * 0.036), location, 'LEFT', 'TOP', bold=True, box=0.5)
        if scene['title']:
            title_start = start + frames(0.15, fps)
            title_end = end - frames(0.1, fps)
            if title_end - title_start >= frames(0.8, fps):
                fade = min(frames(0.35, fps), (title_end - title_start) // 3)
                dim = new_effect(self.strips, self.name('dim'), 'COLOR', self.DIM, title_start + 1, title_end - title_start)
                dim.color = (0.0, 0.0, 0.0)
                self.alpha(dim, title_start, title_end, fade, fade, TITLE_DIM)
                has_subtitle = bool(scene['subtitle'])
                self.text(self.TITLE, title_start, title_end, scene['title'], round(self.base * 0.085), (0.5, 0.53 if has_subtitle else 0.5),
                          'CENTER', 'BOTTOM' if has_subtitle else 'CENTER', bold=True, wrap=0.86, fade=fade)
                if has_subtitle:
                    self.text(self.SUBTITLE, title_start, title_end, scene['subtitle'], round(self.base * 0.042), (0.5, 0.5), 'CENTER',
                              'TOP', wrap=0.8, fade=fade)

    def captions(self):
        location = (0.5, 0.2) if self.vertical else (0.5, 0.075)
        for start, end, value in self.plan['captions']:
            self.text(self.CAPTION, start, end, value, round(self.base * 0.042), location, 'CENTER', 'BOTTOM', box=0.55,
                      wrap=0.86 if self.vertical else 0.8, fade=0)

    def sound(self, path, channel, start, end, offset_frames):
        """A sound strip that plays ``path`` from ``offset_frames`` into it, between timeline frames ``start`` and ``end``."""
        strip = self.strips.new_sound(self.name('sound'), path, channel, start + 1 - offset_frames)
        place(strip, start + 1 - offset_frames, start + 1, end + 1, f'sound {name_of(path)}')
        return strip

    def audio(self):
        for narration in self.plan['narrations']:
            strip = self.sound(narration['file'], self.NARRATION, narration['start_frame'], narration['end_frame'], 0)
            strip.volume = gain(narration['gain_db'])
        for index, bed in enumerate(self.plan['music']):
            strip = self.sound(bed['file'], self.MUSIC + index % 2, bed['start_frame'], bed['end_frame'], frames(bed['from'], self.fps))
            self.keys(strip, 'volume', bed['levels'])
        ends = []
        for sound in self.plan['sounds']:
            lane = next((index for index, end in enumerate(ends) if end <= sound['start_frame']), len(ends))
            if lane == len(ends):
                ends.append(0)
            ends[lane] = sound['end_frame']
            strip = self.sound(sound['file'], self.SOUNDS + lane, sound['start_frame'], sound['end_frame'], 0)
            strip.volume = gain(sound['volume_db'])

    def build(self):
        """Videos first, then images, effects, text, and sound, then the keyframes (see the class documentation)."""
        shots = self.plan['shots']
        strips = {}
        for kind in ('video', 'image'):
            for index, shot in enumerate(shots):
                if shot['kind'] == kind:
                    strips[index] = self.pictures(shot)
        black = new_effect(self.strips, self.name('black'), 'COLOR', self.BASE, 1, self.plan['total_frames'])
        black.color = (0.0, 0.0, 0.0)
        for index, shot in enumerate(shots):
            self.effects(shot, strips.get(index))
        for scene in self.plan['scenes']:
            self.scene_text(scene)
        if self.edit['burn_captions']:
            self.captions()
        self.audio()
        self.insert_keys()


def setup_scene(bpy, edit):
    """Size the scene, keep colors as the files have them, and give it an empty sequence editor."""
    scene = bpy.context.scene
    render = scene.render
    render.resolution_x, render.resolution_y, render.resolution_percentage = edit['width'], edit['height'], 100
    render.fps, render.fps_base = edit['fps'], 1.0
    render.film_transparent = False
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.look = 'None'
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    if scene.sequence_editor is None:
        scene.sequence_editor_create()
    bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'
    return scene


def output_format(settings, video):
    """Choose between video and still output: Blender 5 sets the media type before the file format."""
    if hasattr(settings, 'media_type'):
        settings.media_type = 'VIDEO' if video else 'IMAGE'
    settings.file_format = 'FFMPEG' if video else 'PNG'


def partial_path(output, token):
    """The temporary file beside ``output`` that the render writes first, ``.<name>.<token>.rendering.mp4``, where
    ``token`` is the edit's ``render_token``, random for each call of the tool, so calls that render one output never
    share the file. Blender reads a run of ``#`` in a file name as a frame number, so the temporary file's name has
    ``_`` in their place."""
    stem = os.path.splitext(os.path.basename(output))[0].replace('#', '_')
    return os.path.join(os.path.dirname(output), f'.{stem}.{token}.rendering.mp4')


def render_video(bpy, scene, edit, total):
    """Render the timeline to the output file through a temporary file beside it; returns the file's size in bytes."""
    render = scene.render
    output = edit['output']
    os.makedirs(os.path.dirname(output), exist_ok=True)
    partial = partial_path(output, edit['render_token'])
    scene.frame_start, scene.frame_end = 1, total
    output_format(render.image_settings, True)
    ffmpeg = render.ffmpeg
    ffmpeg.format = 'MPEG4'
    ffmpeg.codec = 'H264'
    ffmpeg.constant_rate_factor = 'HIGH'
    ffmpeg.ffmpeg_preset = 'GOOD'
    ffmpeg.gopsize = edit['fps'] * 2
    ffmpeg.audio_codec = 'AAC'
    ffmpeg.audio_bitrate = 192
    ffmpeg.audio_mixrate = 48000
    ffmpeg.audio_channels = 'STEREO'
    render.filepath = partial
    render.use_file_extension = False
    try:
        bpy.ops.render.render(animation=True)
        os.replace(partial, output)
    finally:
        if os.path.exists(partial):
            os.remove(partial)
    return os.path.getsize(output)


def render_sheets(bpy, scene, builder, picks, columns_cap, folder):
    """Render the picked frames small, label each, and tile them into JPEG sheets of at most SHEET_MAX_EDGE pixels.

    Returns the sheets' paths and how many frames they show; frames beyond MAX_SHEETS sheets are left out.
    """
    import numpy

    width, height = builder.edit['width'], builder.edit['height']
    percent = max(5, min(100, int(round(SHEET_TILE_EDGE * 100 / max(width, height)))))
    tile_w, tile_h = width * percent // 100, height * percent // 100
    columns = max(1, min(columns_cap, (SHEET_MAX_EDGE - SHEET_PAD) // (tile_w + SHEET_PAD)))
    rows = max(1, (SHEET_MAX_EDGE - SHEET_PAD) // (tile_h + SHEET_PAD))
    per_page = columns * rows
    picks = picks[:per_page * MAX_SHEETS]
    render = scene.render
    output_format(render.image_settings, False)
    render.image_settings.color_mode = 'RGB'
    render.use_file_extension = True
    render.resolution_percentage = percent
    tiles_dir = os.path.join(folder, 'tiles')
    os.makedirs(tiles_dir, exist_ok=True)
    label = new_effect(builder.strips, 'sheet-label', 'TEXT', builder.SHEET_LABEL, 1, builder.plan['total_frames'])
    label.font_size = round(SHEET_LABEL_PIXELS * 100 / percent)
    # Top right, where no label, title, or caption of the edit goes.
    label.location = (0.988, 0.985)
    label.anchor_x, label.anchor_y, label.alignment_x = 'RIGHT', 'TOP', 'RIGHT'
    label.use_box, label.box_color, label.box_margin = True, (0.0, 0.0, 0.0, 0.75), 0.006
    label.wrap_width = 1.0
    label.color = (1.0, 0.85, 0.3, 1.0)
    tiles = []
    try:
        for index, (frame, text) in enumerate(picks):
            label.text = text
            scene.frame_set(frame + 1)
            path = os.path.join(tiles_dir, f'{index:04d}.png')
            render.filepath = path
            bpy.ops.render.render(write_still=True)
            image = bpy.data.images.load(path, check_existing=False)
            pixels = numpy.empty(image.size[0] * image.size[1] * 4, dtype=numpy.float32)
            image.pixels.foreach_get(pixels)
            tiles.append(pixels.reshape(image.size[1], image.size[0], 4)[:tile_h, :tile_w])
            bpy.data.images.remove(image)
    finally:
        builder.strips.remove(label)
        render.resolution_percentage = 100
        shutil.rmtree(tiles_dir, ignore_errors=True)
    sheets = []
    for first in range(0, len(tiles), per_page):
        page_tiles = tiles[first:first + per_page]
        page_w = SHEET_PAD + columns * (tile_w + SHEET_PAD)
        page_h = SHEET_PAD + math.ceil(len(page_tiles) / columns) * (tile_h + SHEET_PAD)
        page = numpy.empty((page_h, page_w, 4), dtype=numpy.float32)
        page[:, :] = (0.09, 0.09, 0.1, 1.0)
        for index, tile in enumerate(page_tiles):
            row, column = divmod(index, columns)
            # Blender's pixel rows run from the bottom up.
            top = page_h - SHEET_PAD - row * (tile_h + SHEET_PAD)
            left = SHEET_PAD + column * (tile_w + SHEET_PAD)
            page[top - tile.shape[0]:top, left:left + tile.shape[1]] = tile
        image = bpy.data.images.new(f'sheet-{len(sheets) + 1}', page_w, page_h, alpha=False)
        image.pixels.foreach_set(page.ravel())
        path = os.path.join(folder, f'sheet-{len(sheets) + 1}.jpg')
        image.filepath_raw = path
        image.file_format = 'JPEG'
        image.save(quality=85)
        bpy.data.images.remove(image)
        sheets.append(path)
    return sheets, len(tiles)


def run(bpy, edit, folder):
    """Measure, plan, build, render, and report one edit."""
    began = time.monotonic()
    scene = setup_scene(bpy, edit)
    media = measure(bpy, edit)
    plan_value = plan(edit, media)
    builder = Builder(bpy, edit, plan_value)
    builder.build()
    report = report_of(plan_value, edit)
    if not edit['draft']:
        report['output'] = edit['output']
        report['bytes'] = render_video(bpy, scene, edit, plan_value['total_frames'])
        written, removed = write_captions(edit['output'], plan_value['captions'], plan_value['fps'])
        if written is not None:
            report['srt'] = written
        if removed is not None:
            report['warnings'].append(f'Removed {removed}, the .srt file of the video\'s name, which players would show with it, as this edit '
                                      'has no captions.')
    detail = edit['sheet'] == 'detail'
    sheets, shown = render_sheets(bpy, scene, builder, sheet_frames(plan_value, detail), 3 if detail else 6, folder)
    report['sheets'] = sheets
    report['sheet_frames'] = shown
    report['render_seconds'] = round(time.monotonic() - began, 1)
    return report


def main():
    args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    if len(args) != 1:
        sys.stderr.write('usage: wasd_edit_video.py -- <edit.json>\n')
        sys.exit(64)
    with open(args[0], encoding='utf-8') as handle:
        edit = json.load(handle)
    folder = os.environ.get('WASD_OUTPUT_DIR') or os.path.dirname(os.path.abspath(args[0]))
    import bpy

    try:
        report = run(bpy, edit, folder)
    except EditError as error:
        with open(os.path.join(folder, 'error.json'), 'w', encoding='utf-8') as handle:
            json.dump({'message': str(error)}, handle, ensure_ascii=False)
        print(f'edit_video: {error}')
        sys.exit(2)
    with open(os.path.join(folder, 'report.json'), 'w', encoding='utf-8') as handle:
        json.dump(report, handle, ensure_ascii=False)
    print(f'edit_video: rendered {report["seconds"]} s in {report["render_seconds"]} s')


if __name__ == '__main__':
    main()
