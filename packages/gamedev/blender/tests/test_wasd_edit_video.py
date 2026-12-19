"""The planning half of ``py/wasd_edit_video.py``, the renderer of the ``edit_video`` tool: timeline layout, the checks
that reject an edit, captions and their .srt file, music levels, and sheet frames, with how a strip keeps its channel,
against a stand-in for Blender's strips, and the file that the render writes first, its name and how it stays apart
from other calls' renders, against a stand-in for Blender's render. It needs no Blender, so any Python 3 runs it:
``python3 -B -m unittest discover --start-directory packages/gamedev/blender/tests --pattern 'test_*.py'``."""

import os
import shutil
import sys
import tempfile
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'py'))

import wasd_edit_video as video  # noqa: E402

FPS = 30
CLIP = '/game/devlog/videos/jump.mp4'
TALL = '/game/devlog/videos/phone.mp4'
STILL = '/game/devlog/images/boss.png'
VOICE = '/game/devlog/episodes/1/voice-1.mp3'
VOICE_2 = '/game/devlog/episodes/1/voice-2.mp3'
MUSIC = '/game/devlog/episodes/1/music.mp3'
BLIP = '/game/sounds/blip.wav'

MEDIA = {
    CLIP: {'seconds': 8.0, 'width': 1280, 'height': 720},
    TALL: {'seconds': 5.0, 'width': 720, 'height': 1280},
    STILL: {'width': 1920, 'height': 1080},
    VOICE: {'seconds': 2.5, 'level': -20.0, 'peak': -3.0},
    VOICE_2: {'seconds': 3.0, 'level': -16.0, 'peak': -0.5},
    MUSIC: {'seconds': 60.0, 'level': -12.0, 'peak': -0.2},
    BLIP: {'seconds': 0.4, 'level': None, 'peak': None},
}


def video_shot(path=CLIP, start=0.0, end=None, speed=1.0, fit='fit', zoom=1.0):
    return {'kind': 'video', 'file': path, 'from': start, 'to': end, 'speed': speed, 'zoom': zoom, 'fit': fit}


def still_shot(seconds=2.0, zoom=1.0):
    return {'kind': 'image', 'file': STILL, 'seconds': seconds, 'zoom': zoom, 'fit': 'fit'}


def color_shot(seconds=3.0):
    return {'kind': 'color', 'color': [0.0, 0.0, 0.0], 'seconds': seconds, 'zoom': 1.0, 'fit': 'fit'}


def scene(*shots, transition='dissolve', label=None, title=None, subtitle=None, narration=None, delay=0.3, caption=None):
    return {
        'transition': transition, 'label': label, 'title': title, 'subtitle': subtitle, 'caption': caption,
        'narration': None if narration is None else {'file': narration, 'delay': delay}, 'shots': list(shots),
    }


def edit(*scenes, music=(), sounds=(), width=1920, height=1080, draft=False):
    return {
        'output': '/game/devlog/episodes/1/devlog.mp4', 'draft': draft, 'sheet': 'detail' if draft else 'overview',
        'width': width, 'height': height, 'fps': FPS, 'burn_captions': True, 'narration_db': 0.0, 'duck_db': -12.0,
        'end_fade': 1.0, 'scenes': list(scenes), 'music': list(music), 'sounds': list(sounds),
    }


def bed(start=0.0, end=None, skip=0.0, volume_db=0.0):
    return {'file': MUSIC, 'start': start, 'end': end, 'from': skip, 'volume_db': volume_db}


class LayoutTest(unittest.TestCase):
    def test_scenes_play_in_order_and_a_dissolve_overlaps_the_previous_scene(self):
        laid = video.plan(edit(
            scene(video_shot(start=1.0, end=4.0), transition='fade'),
            scene(color_shot(3.0), title='Devlog #1'),
            scene(video_shot(end=2.0), still_shot(2.0), transition='cut', label='Double jump'),
        ), MEDIA)
        self.assertEqual([(s['start_frame'], s['end_frame']) for s in laid['scenes']], [(0, 90), (75, 165), (165, 285)])
        self.assertEqual([(s['start_frame'], s['end_frame']) for s in laid['shots']], [(0, 90), (75, 165), (165, 225), (225, 285)])
        self.assertEqual([s['group'] for s in laid['shots']], [0, 1, 0, 1])
        self.assertEqual(laid['total_frames'], 285)
        first, card = laid['shots'][0], laid['shots'][1]
        self.assertEqual(first['fade_in'], 15)
        # The card is on the upper group, so it fades in over the clip.
        self.assertEqual((card['dissolve_in'], first['dissolve_out']), (15, 0))
        self.assertEqual(laid['scenes'][1]['visible_frame'], 90)
        self.assertEqual(laid['shots'][-1]['fade_out'], 30)

    def test_the_shot_on_top_fades_in_a_dissolve(self):
        laid = video.plan(edit(scene(video_shot(end=2.0), video_shot(end=2.0)), scene(video_shot(end=2.0))), MEDIA)
        second, third = laid['shots'][1], laid['shots'][2]
        self.assertEqual((second['group'], third['group']), (1, 0))
        self.assertEqual((second['dissolve_out'], third['dissolve_in']), (15, 0))

    def test_a_fade_goes_through_black_without_overlap(self):
        laid = video.plan(edit(scene(video_shot(end=2.0)), scene(video_shot(end=2.0), transition='fade')), MEDIA)
        self.assertEqual(laid['scenes'][1]['start_frame'], 60)
        self.assertEqual((laid['shots'][0]['fade_out'], laid['shots'][1]['fade_in']), (15, 15))
        self.assertEqual(laid['scenes'][0]['text_end_frame'], 45)

    def test_a_first_scene_that_cuts_starts_without_a_fade(self):
        laid = video.plan(edit(scene(video_shot(end=2.0), transition='cut')), MEDIA)
        self.assertEqual(laid['shots'][0]['fade_in'], 0)

    def test_speed_and_trim_set_the_length_and_the_frames_left_out(self):
        laid = video.plan(edit(scene(video_shot(start=2.0, end=6.0, speed=2.0), video_shot(start=1.0, end=2.0, speed=0.5))), MEDIA)
        fast, slow = laid['shots']
        self.assertEqual((fast['end_frame'] - fast['start_frame'], fast['trim']), (60, (2.0, 6.0, 30)))
        self.assertEqual((slow['end_frame'] - slow['start_frame'], slow['trim']), (60, (1.0, 2.0, 60)))

    def test_a_shot_without_to_plays_to_the_end_of_its_file(self):
        laid = video.plan(edit(scene(video_shot(start=5.0))), MEDIA)
        self.assertEqual(laid['shots'][0]['end_frame'], 90)

    def test_a_picture_whose_shape_differs_gets_a_blurred_fill_unless_it_fills(self):
        laid = video.plan(edit(scene(video_shot(TALL, end=2.0), video_shot(TALL, end=2.0, fit='fill'), video_shot(end=2.0), color_shot())), MEDIA)
        self.assertEqual([shot['fill'] for shot in laid['shots']], [True, False, False, False])
        vertical = video.plan(edit(scene(video_shot(end=2.0), video_shot(TALL, end=2.0)), width=1080, height=1920), MEDIA)
        self.assertEqual([shot['fill'] for shot in vertical['shots']], [True, False])

    def test_short_shots_and_long_silences_are_warned_about(self):
        laid = video.plan(edit(scene(video_shot(end=0.5), video_shot(end=8.0), still_shot(), narration=VOICE)), MEDIA)
        self.assertEqual(len(laid['warnings']), 2)
        self.assertIn('Scene 1 shot 1 lasts 0.50 s', laid['warnings'][0])
        self.assertIn('runs 7.7 s past its narration', laid['warnings'][1])


class RejectionTest(unittest.TestCase):
    def assert_rejected(self, value, words):
        with self.assertRaises(video.EditError) as raised:
            video.plan(value, MEDIA)
        self.assertIn(words, str(raised.exception))

    def test_trims_must_lie_inside_the_file(self):
        self.assert_rejected(edit(scene(video_shot(start=8.5))), 'from 8.50 s is not before the end of jump.mp4, which lasts 8.00 s')
        self.assert_rejected(edit(scene(video_shot(end=9.0))), 'to 9.00 s is past the end of jump.mp4')
        self.assert_rejected(edit(scene(video_shot(start=3.0, end=2.0))), 'to (2.00 s) must come after from (3.00 s)')
        self.assert_rejected(edit(scene(video_shot(start=1.0, end=1.03))), 'lasts less than two frames')

    def test_narration_must_fit_its_scene(self):
        self.assert_rejected(
            edit(scene(video_shot(end=2.0), narration=VOICE)),
            'Scene 1: its narration lasts 2.5 s from 0.3 s into the scene, 0.8 s longer than the scene\'s 2.0 s of shots')

    def test_narrations_must_not_overlap(self):
        self.assert_rejected(
            edit(scene(video_shot(end=2.8), narration=VOICE), scene(video_shot(end=4.0), narration=VOICE_2, delay=0.0)),
            'Scene 2: its narration starts at 0:02.3, before scene 1\'s ends at 0:02.8')

    def test_a_dissolve_needs_shots_longer_than_itself(self):
        self.assert_rejected(edit(scene(video_shot(end=0.4)), scene(video_shot(end=2.0))), 'Scene 2 dissolves into scene 1')

    def test_a_scene_that_dissolves_in_and_out_needs_a_shot_as_long_as_both(self):
        # Shots alternate between two groups of channels, so the shots on either side of this one would share frames.
        self.assert_rejected(edit(scene(video_shot(end=2.0)), scene(video_shot(end=0.8)), scene(video_shot(end=2.0))),
                             'Scene 2 dissolves in and out over 0.5 s each, so its shot must last at least 1.0 s')
        laid = video.plan(edit(scene(video_shot(end=2.0)), scene(video_shot(end=1.0)), scene(video_shot(end=2.0))), MEDIA)
        self.assertEqual([(s['start_frame'], s['end_frame']) for s in laid['shots']], [(0, 60), (45, 75), (60, 120)])

    def test_music_must_cover_its_span(self):
        self.assert_rejected(edit(scene(video_shot(end=8.0)), music=[bed(skip=55.0)]),
                             'the video needs 8.0 s of it from 55.0 s into the file, which has 5.0 s there')
        self.assert_rejected(edit(scene(video_shot(end=8.0)), music=[bed(start=9.0)]), 'starts at 9.0 s, after the video ends at 8.0 s')
        self.assert_rejected(edit(scene(video_shot(end=8.0)), music=[bed(start=7.5)]), 'plays less than a second')

    def test_sounds_must_start_before_the_end(self):
        self.assert_rejected(edit(scene(video_shot(end=2.0)), sounds=[{'file': BLIP, 'at': 2.0, 'volume_db': 0.0}]),
                             'plays at 2.0 s, after the video ends at 2.0 s')

    def test_a_caption_needs_room(self):
        self.assert_rejected(edit(scene(video_shot(end=0.9), caption='Hello there.', transition='cut')), 'too short to show its caption')


class StripTest(unittest.TestCase):
    class Strip:
        """A strip that, as Blender's do, moves to the next free channel whenever it overlaps another strip of its
        channel; ``taken`` lists those as ``(channel, first frame, frame after the last)``."""

        def __init__(self, channel, taken, length=399):
            self.taken = taken
            self._channel = channel
            self._content_start = 1
            self._left_handle = 1
            self._right_handle = 1 + length
            self.lift()

        @property
        def content_start(self):
            return self._content_start

        @content_start.setter
        def content_start(self, value):
            # The handles move with the content.
            shift = value - self._content_start
            self._content_start, self._left_handle, self._right_handle = value, self._left_handle + shift, self._right_handle + shift
            self.lift()

        @property
        def left_handle(self):
            return self._left_handle

        @left_handle.setter
        def left_handle(self, value):
            self._left_handle = value
            self.lift()

        @property
        def right_handle(self):
            return self._right_handle

        @right_handle.setter
        def right_handle(self, value):
            self._right_handle = value
            self.lift()

        @property
        def channel(self):
            return self._channel

        @channel.setter
        def channel(self, value):
            self._channel = value
            self.lift()

        def lift(self):
            while any(channel == self._channel and start < self._right_handle and self._left_handle < end for channel, start, end in self.taken):
                self._channel += 1

    def test_a_strip_goes_back_to_its_channel_once_its_handles_are_set(self):
        # Frames 1-60 of channel 4 are taken, so the clip's 399 frames from frame -100 overlap them until its handles move.
        strip = self.Strip(4, [(4, 1, 61)])
        video.place(strip, -100, 121, 181, 'shot 1.3', 4)
        self.assertEqual((strip.channel, strip.left_handle, strip.right_handle), (4, 121, 181))

    def test_a_strip_that_cannot_keep_its_channel_fails(self):
        strip = self.Strip(4, [(4, 1, 400)])
        with self.assertRaises(RuntimeError) as raised:
            video.place(strip, 100, 121, 181, 'shot 1.3', 4)
        self.assertEqual(str(raised.exception), 'shot 1.3 landed on channel 5, not 4')

    def test_a_sound_keeps_whichever_channel_it_lands_on(self):
        strip = self.Strip(20, [(20, 1, 400)])
        video.place(strip, 100, 121, 181, 'sound voice.mp3')
        self.assertEqual((strip.channel, strip.left_handle, strip.right_handle), (21, 121, 181))


class RenderTest(unittest.TestCase):
    @staticmethod
    def render(output, token, fail):
        """``render_video`` against a stand-in for Blender whose render writes the file that ``render.filepath`` names,
        and then fails when ``fail`` says so."""
        render = types.SimpleNamespace(image_settings=types.SimpleNamespace(), ffmpeg=types.SimpleNamespace())

        def render_animation(animation):
            with open(render.filepath, 'w', encoding='utf-8') as handle:
                handle.write('frames')
            if fail:
                raise RuntimeError('Error: the render failed')

        bpy = types.SimpleNamespace(ops=types.SimpleNamespace(render=types.SimpleNamespace(render=render_animation)))
        return video.render_video(bpy, types.SimpleNamespace(render=render), {'output': output, 'fps': FPS, 'render_token': token}, 90)

    def test_the_render_writes_a_temporary_file_whose_name_blender_reads_as_it_is(self):
        self.assertEqual(video.partial_path('/game/devlog/episode #1.mp4', '0a1b2c3d'), '/game/devlog/.episode _1.0a1b2c3d.rendering.mp4')
        self.assertEqual(video.partial_path('/game/#dir/devlog.mp4', '0a1b2c3d'), '/game/#dir/.devlog.0a1b2c3d.rendering.mp4')
        self.assertEqual(video.partial_path('/game/devlog.MP4', '0a1b2c3d'), '/game/.devlog.0a1b2c3d.rendering.mp4')
        self.assertEqual(video.partial_path('/game/v1.2.mp4', '0a1b2c3d'), '/game/.v1.2.0a1b2c3d.rendering.mp4')
        self.assertEqual(video.partial_path('/game/.mp4', '0a1b2c3d'), '/game/..mp4.0a1b2c3d.rendering.mp4')

    def test_calls_to_one_output_render_into_temporary_files_of_their_own(self):
        folder = tempfile.mkdtemp(prefix='wasd_edit_video_test_')
        self.addCleanup(shutil.rmtree, folder, True)
        output = os.path.join(folder, 'devlog.mp4')
        other = video.partial_path(output, 'ffff0000')
        self.assertNotEqual(video.partial_path(output, '0000ffff'), other)
        with open(other, 'w', encoding='utf-8') as handle:
            handle.write('another call renders')
        # A render that fails removes its own temporary file and leaves the other call's.
        with self.assertRaises(RuntimeError):
            self.render(output, '0000ffff', fail=True)
        self.assertEqual(os.listdir(folder), [os.path.basename(other)])
        self.assertEqual(self.render(output, '0000ffff', fail=False), len('frames'))
        self.assertEqual(sorted(os.listdir(folder)), sorted([os.path.basename(other), 'devlog.mp4']))


class AudioTest(unittest.TestCase):
    def test_narration_music_and_sounds_are_brought_to_their_levels(self):
        laid = video.plan(edit(
            scene(video_shot(end=4.0), narration=VOICE), scene(video_shot(end=4.0), narration=VOICE_2, transition='cut'),
            music=[bed(volume_db=2.0)], sounds=[{'file': BLIP, 'at': 1.0, 'volume_db': -3.0}],
        ), MEDIA)
        self.assertEqual([n['gain_db'] for n in laid['narrations']], [2.0, -2.0])
        self.assertEqual(laid['music'][0]['volume_db'], -7.0)
        self.assertEqual(laid['sounds'][0]['volume_db'], -3.0)
        self.assertEqual(laid['sounds'][0]['end_frame'] - laid['sounds'][0]['start_frame'], 12)

    def test_gated_level_leaves_out_silence_and_quiet_blocks(self):
        self.assertIsNone(video.gated_level([0.0, 1e-9]))
        self.assertAlmostEqual(video.gated_level([0.01] * 4), -20.0)
        self.assertAlmostEqual(video.gated_level([0.01] * 4 + [1e-5] * 4), -20.0)

    def test_level_gain_keeps_the_peak_below_the_ceiling(self):
        self.assertEqual(video.level_gain({'level': -30.0, 'peak': -6.0}, -18.0, 0.0), 5.0)
        self.assertEqual(video.level_gain({'level': -30.0, 'peak': -20.0}, -18.0, 1.0), 13.0)
        self.assertEqual(video.level_gain({'level': None, 'peak': None}, -18.0, -2.0), -2.0)

    def test_music_fades_and_drops_under_narration(self):
        narrations = [{'start_frame': 60, 'end_frame': 120}, {'start_frame': 140, 'end_frame': 200}, {'start_frame': 400, 'end_frame': 460}]
        levels = video.music_levels({'start_frame': 0, 'end_frame': 600, 'volume_db': 0.0}, narrations, FPS, -12.0)
        level = dict(levels)
        self.assertEqual((level[0], level[45]), (0.0, 1.0))
        self.assertAlmostEqual(level[60], video.gain(-12.0))
        # The pause from 120 to 140 is shorter than the attack, release, and hold, so the music stays down.
        self.assertNotIn(120, level)
        self.assertAlmostEqual(level[200], video.gain(-12.0))
        self.assertEqual(level[218], 1.0)
        self.assertAlmostEqual(level[460], video.gain(-12.0))
        self.assertEqual((level[525], level[600]), (1.0, 0.0))

    def test_music_stays_down_under_narration_that_runs_to_the_end_of_the_bed(self):
        laid = video.plan(edit(scene(video_shot(end=4.0)),
                               scene(video_shot(end=2.8), narration=VOICE, transition='cut'), music=[bed()]), MEDIA)
        spoken, music = laid['narrations'][0], laid['music'][0]
        self.assertEqual((spoken['end_frame'], music['end_frame']), (204, 204))
        span = range(spoken['start_frame'], spoken['end_frame'] + 1)
        levels = [video.value_at(music['levels'], frame) for frame in span]
        self.assertAlmostEqual(levels[0], video.gain(music['volume_db'] - 12.0))
        # From the drop on, the music only fades out.
        for before, after in zip(levels, levels[1:]):
            self.assertLessEqual(after, before + 1e-12)

    def test_music_that_starts_under_narration_fades_in_to_its_drop(self):
        laid = video.plan(edit(scene(video_shot(end=4.0), narration=VOICE),
                               scene(video_shot(end=4.0), transition='cut'), music=[bed(start=1.0)]), MEDIA)
        spoken, music = laid['narrations'][0], laid['music'][0]
        self.assertEqual((spoken['start_frame'], music['start_frame'], spoken['end_frame']), (9, 30, 84))
        ducked = video.gain(music['volume_db'] - 12.0)
        for frame in range(music['start_frame'], spoken['end_frame'] + 1):
            self.assertLessEqual(video.value_at(music['levels'], frame), ducked + 1e-12)
        self.assertAlmostEqual(video.value_at(music['levels'], spoken['end_frame']), ducked)

    def test_srt_times_each_caption(self):
        self.assertEqual(video.srt_text([(0, 45, 'Hello.'), (45, 3600 * 30 + 15, 'Bye.')], FPS),
                         '1\n00:00:00,000 --> 00:00:01,500\nHello.\n\n2\n00:00:01,500 --> 01:00:00,500\nBye.\n')

    def test_captions_go_beside_the_video_and_a_render_without_them_removes_the_earlier_ones(self):
        folder = tempfile.mkdtemp(prefix='wasd_edit_video_test_')
        self.addCleanup(shutil.rmtree, folder, True)
        output, srt = os.path.join(folder, 'devlog.mp4'), os.path.join(folder, 'devlog.srt')
        self.assertEqual(video.write_captions(output, [(0, 45, 'Hello.')], FPS), (srt, None))
        with open(srt, encoding='utf-8') as handle:
            self.assertEqual(handle.read(), '1\n00:00:00,000 --> 00:00:01,500\nHello.\n')
        # Players would show the earlier render's captions with the new video.
        self.assertEqual(video.write_captions(output, [], FPS), (None, srt))
        self.assertEqual(os.listdir(folder), [])
        self.assertEqual(video.write_captions(output, [], FPS), (None, None))


class CaptionTest(unittest.TestCase):
    def test_a_long_sentence_splits_into_even_lines_at_a_comma(self):
        text = 'Pressing jump again in the air now gives a second, smaller jump, and coyote time keeps late jumps from failing.'
        self.assertEqual(video.caption_chunks(text, 84), [
            'Pressing jump again in the air now gives a second,', 'smaller jump, and coyote time keeps late jumps from failing.'])

    def test_a_short_sentence_shares_its_neighbor_s_line(self):
        self.assertEqual(video.caption_chunks('This week the cube learned to jump. Twice.', 84), ['This week the cube learned to jump. Twice.'])

    def test_cjk_text_splits_at_punctuation_and_counts_double(self):
        text = '空中再按一次跳跃键会进行第二次较小的跳跃，土狼时间让稍晚的跳跃也能成功。这周我们还做了新的头目。'
        self.assertEqual(video.caption_chunks(text, 42), ['空中再按一次跳跃键会进行第二次较小的跳跃，', '土狼时间让稍晚的跳跃也能成功。', '这周我们还做了新的头目。'])

    def test_captions_cover_the_narration_end_to_end(self):
        timed = video.caption_times(['One two three.', 'Four.'], 30, 120)
        self.assertEqual(timed, [(30, 96, 'One two three.'), (96, 120, 'Four.')])

    def test_captions_follow_narration_or_fill_a_silent_scene(self):
        laid = video.plan(edit(
            scene(video_shot(end=4.0), narration=VOICE, caption='Spoken words.'),
            scene(video_shot(end=4.0), caption='Silent words.', transition='cut'),
        ), MEDIA)
        # The silent scene ends the video, so its caption ends 0.3 s before the half of the final fade.
        self.assertEqual(laid['captions'], [(9, 84, 'Spoken words.'), (129, 216, 'Silent words.')])


class SheetTest(unittest.TestCase):
    def test_a_detailed_sheet_shows_three_frames_of_each_shot_with_their_source_times(self):
        laid = video.plan(edit(scene(video_shot(start=1.0, end=3.0), color_shot(2.0))), MEDIA)
        detail = video.sheet_frames(laid, True)
        self.assertEqual([frame for frame, _ in detail], [6, 30, 53, 66, 90, 113])
        self.assertEqual(detail[0][1], '1.1 0:00.2 · jump.mp4 1.2s')
        self.assertEqual(detail[3][1], '1.2 0:02.2')
        self.assertEqual([frame for frame, _ in video.sheet_frames(laid, False)], [30, 90])

    def test_the_report_gives_seconds(self):
        value = edit(scene(video_shot(start=1.0, end=3.0, speed=2.0), label='Jump', narration=None), music=[bed()])
        report = video.report_of(video.plan(value, MEDIA), value)
        self.assertEqual(report['seconds'], 1.0)
        self.assertEqual(report['scenes'][0], {
            'scene': 1, 'start': 0.0, 'end': 1.0, 'label': 'Jump',
            'shots': [{'start': 0.0, 'end': 1.0, 'kind': 'video', 'file': CLIP, 'from': 1.0, 'to': 3.0, 'speed': 2.0}],
        })
        self.assertEqual(report['music'], [{'file': MUSIC, 'start': 0.0, 'end': 1.0}])


if __name__ == '__main__':
    unittest.main()
