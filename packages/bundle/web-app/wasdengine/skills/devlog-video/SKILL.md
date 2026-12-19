---
name: devlog-video
description: Make a devlog video of a game from its devlog, with gameplay clips, new footage recorded in the game, narration from ElevenLabs, music, and Blender's edit_video. Load it before making a devlog video, as the Create devlog button asks, or a trailer or progress video from the devlog's clips.
---

# Devlog videos

A good devlog shows real play on screen at every moment while the developer's voice says what changed, why, and one detail worth knowing, over music that sits under the voice. Work in the order below. Keep every file of the video in its folder under `devlog/episodes/`: narration and music in `audio/`, new recordings in `footage/`, the script in `script.md`, and the video itself in the folder. Change none of the game's files, and add no devlog entry for the video: it changes nothing in the game.

## 1. Gather

- Read `episode.json` in the folder: the entries the video covers, their clips, its format, and the user's notes, which win over this guide. Read each entry in `devlog/DEVLOG.md`, the design document if there is one, and enough of the project to know the game's name, genre, and controls.
- See every clip before writing: call `mcp__wasd_blender__edit_video` with `draft: true` and one scene per clip, each whole. The sheets show three frames of each, labeled with the clip's own seconds; note where each one's best moment is.
- Record new footage for a change without a clip, for one whose clips miss it (too short, off screen, a menu instead of play), and for the opening: the game at its best-looking. Run the game with `godot_run` and `engine_args` `["--fixed-fps", "30"]`, bring it to the moment with `godot_input` or `godot_eval` (never by editing files), then `godot_record` 6 to 12 seconds at `max_width` 1920 into `footage/`, with input events that play like a person: move, aim, jump, fight, use the feature. Check its frames and record again until the change is plain to see.

## 2. Write the script

Structure a landscape video, one to four minutes, as:
1. **Hook**, 3 to 6 s: the most striking clip and one sentence that makes a viewer stay, such as the change's payoff or a question.
2. **Title**, 2 to 3 s: the game's name and `Devlog #N` as title, a few words on what is inside as subtitle, over gameplay.
3. **One segment per change**, 10 to 30 s each, ordered to build: what it is, why it was made, how it works, and one concrete detail from the devlog, such as a number, a trick, or a problem it solved. Show it while saying it.
4. **Outro**, 5 to 8 s: what comes next and one call to action (play it, follow, wishlist), ending on the game's name.

A vertical video stays under 60 s: the hook in the first 2 s, the 2 to 4 most visual changes at 8 to 15 s each, and a 3 s ending.

Write as the developer speaks: first person, conversational, specific, short sentences. No hype words, no filler such as "in this video", no list read out. Speech runs about 150 words a minute, so a 20 s segment holds about 50 words. Narrate in the language of the request unless the notes ask for another. Put each scene's narration, shots, and on-screen text in `script.md` before generating audio.

## 3. Voice and music

- Use the voice the notes name. Otherwise choose one narrator that suits the game's tone with `elevenlabs_voices`, such as use_case `narrative_story` or `conversational` in the narration's language. Keep one voice and the same settings for every line.
- Make one file per scene with `elevenlabs_speech`, such as `audio/scene-03.mp3`, passing `previous_text` and `next_text` so the delivery flows. When a line runs longer than its footage, shorten the words or add footage; never push speed past 1.1.
- Music: the game's own soundtrack when it fits the video; otherwise `elevenlabs_music`, instrumental, in the game's genre and mood with tempo and instruments, about 5 s longer than the video, into `audio/music.mp3`. A vertical video wants energy from the first beat.
- The video credits ACE Music when it composed the music. A piece you make now says so at the end of its result: `Credit: ACE Music, https://acemusic.ai`. For a piece made earlier, such as the game's own soundtrack, read `.wasdengine/music.json` beside `project.godot`: ACE Music composed it when the entry with its `path` in the project has the `model` `ace-music-v1-flash`.

## 4. Edit

Call `mcp__wasd_blender__edit_video`, output `<game>-devlog-<N>.mp4` in the folder, 1920x1080, or 1080x1920 for vertical:
- Each scene's shots cover its narration plus about half a second. Shots last 2 to 6 s, cut on action, and never show the same moment twice; trim every clip to its best seconds with `from` and `to`. Use speed 0.5 for one moment worth savoring and 2 to 4 to compress a long process. A still image needs a slow `zoom` of 1.05 to 1.1.
- Scenes dissolve into each other; `fade` marks a new topic. Give each change's scene its name as `label`, the title and the end card `title` and `subtitle`, and every narrated scene its narration as `caption`. Set `burn_captions` for vertical videos.
- Render a draft first. In its sheets, every frame must show what its narration talks about, with text readable and clear of the action; fix the edit and draft again until they do. Then render, check the final sheets and timeline, and render again if anything is off.

## 5. Deliver

Add to `script.md` a post description: a title, two or three sentences, and, for landscape videos, chapters at the timeline's scene starts (`0:00 Intro`). When ACE Music composed the music, end the post description with `Music by ACE Music (https://acemusic.ai)`. Tell the user where the video and its captions are, how long it is, what it covers, the voice and music used, with ACE Music's credit and that it goes with the video wherever they post it when ACE Music composed the music, and a good frame for a thumbnail.
