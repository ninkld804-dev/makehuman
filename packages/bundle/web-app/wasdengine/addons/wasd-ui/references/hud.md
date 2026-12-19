# WASD UI: the parts of a HUD

Each call returns its part, a node to keep and change; its class is global, as in `var health: WasdBar`. Lengths are in pixels at a scale of 1, which WasdUi multiplies for the window. A part lets clicks through to the game, leaves with `queue_free()`, and its place closes up when it hides.

## Places

`where` is `"top_left"`, `"top"`, `"top_right"`, `"left"`, `"center"`, `"right"`, `"bottom_left"`, `"bottom"`, or `"bottom_right"`. Corners and sides stack downward, and the middles of the top and the bottom fill sideways. Toasts come in under the top's middle, between its corners or under the shorter one; a long one wraps, and the oldest gives way to what is below. A banner stands under them, its words clear of the HUD where there is room, and the prompt over the bottom's middle.

- `WasdUi.place(control, where)` puts any Control into a place; a plain Label becomes a `"HudLabel"`.
- `var line := WasdUi.row("top_right")` gives a row for things side by side: `WasdUi.stat("coins", 0, line)`, `WasdUi.place(control, line)`.

What players expect: health and what the character spends at the top left, score, money, objectives, or a radar at the top right, a timer or a boss's bar at the top, the hotbar at the bottom, key hints at the bottom left. Leave the middle to the game, and show a number only if the player acts on it.

## With the scene

A part belongs to the scene that is current when it is placed. When the game changes to another scene or loads that one again, as `get_tree().reload_current_scene()` does, WasdUi frees the scene's parts, its hints, and its feed and hides its prompt, so each scene builds its HUD in `_ready()`, frees none of it, and never shows two.

- `WasdUi.clear_hud()` frees the same at any time: call it before building the HUD anew in a game that restarts without reloading its scene. Menus, screens, and dialogs stay.
- What an autoload of the game places in its own `_ready()`, as the game starts, stays for the whole game, and so do the key hints it sets. The autoload may come before or after WasdUi.
- A part with the meta `wasd_kept` stays too: `health.set_meta("wasd_kept", true)`.
- A node that the scene outlives, such as a level the scene swaps for the next, frees what it placed: `func _exit_tree() -> void: health.queue_free()`.

## Bar

`WasdUi.bar(label, color, where)` gives a WasdBar, at the top left unless `where` says otherwise.

| Member | What it sets |
|---|---|
| `max_value`, `value` | the most it holds (100) and how much now; set `max_value` first. A new `value` glides there, shows what was lost for a moment, and flashes |
| `color`, `label`, `icon` | the fill's color, a word before the bar, and an icon's name or a Texture2D before that. Bars in one place begin at one line, after the longest word |
| `numbers` | true writes "62 / 100" on the bar |
| `pieces` | cuts the bar into that many pieces, as for hearts or ammunition |
| `low_at` | the share (0.25) under which the bar pulses |
| `length`, `height` | 260 by 20 |
| `emptied` | a signal, each time the value falls to 0 from above it |

```gdscript
var boss := WasdUi.bar("Stone Warden", Color(0.62, 0.3, 0.86), "top")
boss.length = 520.0
var life := WasdBar.new()              # a small bar over an enemy's head
life.length = 72.0
life.height = 8.0
WasdUi.follow(life, enemy, Vector3(0, 2.2, 0))   # in 2D a Vector2, such as Vector2(0, -48)
```

## Stat chip

`WasdUi.stat(icon, value, where, caption)` gives a WasdStat, at the top right unless `where` says otherwise.

| Member | What it sets |
|---|---|
| `value` | an int or a float counts to its new value and shows as "12,480"; a String shows as it is ("3 / 5", "02:41") |
| `icon`, `tone` | an icon's name, a word of games such as "ammo", or a Texture2D, and its color: a Color, or `"accent"`, `"good"`, `"warn"`, `"bad"`, `"info"` |
| `caption` | a small word over the number, such as "SCORE" |
| `format` | how a number is written, as for `%`: `"%d / 30"`, `"x%d"`, or `"%.1f s"` with a fraction; a conversion of whole numbers rounds it |
| `plate` | false takes the plate away: white with a dark outline, over the game itself |
| `large` | true for the one number that matters most |
| `bump()` | makes the chip jump without a change, as for a purchase that cannot be paid |

## Slots

`WasdUi.slots(count, where)` gives a WasdSlots of 1 to 12 slots, at the bottom unless `where` says otherwise. While the game is paused it stands still: cooldowns wait, and no key or click picks a slot. `hotbar.process_mode = Node.PROCESS_MODE_ALWAYS` keeps it going.

| Member | What it does |
|---|---|
| `set_slot(index, icon, amount)` | puts an icon's name or a Texture2D into a slot; `amount` shows from 2, and an empty name empties the slot |
| `set_count(index, amount)` | shows another count; a slot at 0 dims |
| `set_off(index, off)` | dims a slot that cannot be used now |
| `cooldown(index, seconds)`, `is_cooling(index)` | runs a cooldown down over a slot |
| `selected` | the slot in hand, from 0; -1 for none |
| `keys` | true (as it is) shows 1, 2, 3 on the slots, and the number row picks them on any layout |
| `clickable` | true lets a click or a touch pick a slot |
| `slot_size` | 58 |
| `picked(index)` | a signal: the player picked a slot, which is `selected` by then |

## Panel

`WasdUi.panel(title, where)` gives a small WasdPanel in a place: objectives, a score table, a quest.

- `row(id, text, value, icon)` is a word and its value; calling it again with the same id changes the row.
- `check(id, text, done)` is a thing to do with its mark; done, it goes quiet.
- `text(words, id)` is a paragraph, `line()` a line across, `remove(id)` takes a line away, and `clear()` empties the panel.

## Messages and marks

| Call | Options |
|---|---|
| `WasdUi.toast(text, options)` | `seconds` (2.5), `icon` (a name or a Texture2D), `tone` (its color, as a stat chip's), `color` (the text's); four show at the most |
| `WasdUi.feed(text, options)` | `seconds` (5), `icon`, `tone`, and on the first call `where` (`"bottom_left"`); six lines at the most |
| `WasdUi.banner(title, subtitle, options)` | `seconds` (2), `color`, `icon` |
| `WasdUi.pop(text, at, color, options)` | `at` is a node, a Vector3, or a Vector2 of the world, read at the call, so the node may be freed after it; `size` (1, more for a critical hit), `seconds` (0.8) |
| `WasdUi.follow(control, node, offset)` | a control made in code, with no parent; `offset` is a Vector3 in 3D, a Vector2 in 2D; it is freed with the node and hides while the node is behind the camera |
| `WasdUi.prompt(key, text)` | `key` is a letter or a Texture2D; `WasdUi.prompt()` takes it away |
| `WasdUi.hints(pairs, where)` | each pair a key and a word, at the bottom left unless `where` says otherwise; a later call replaces and moves them to its `where`, and `[]` takes them away. More than fit a third of the screen's width stand on lines under one another |
| `WasdUi.hurt(strength, color)` | `strength` from 0 to 1; green for poison, white for a flash of light |
| `WasdUi.fade(color, seconds)`, `WasdUi.clear(seconds)` | each returns a Tween to await; the cover hides the HUD too and stays through a change of scene, until `clear()` |

Use a toast for what the player must not miss, the feed for what happened, and a banner for a moment of the whole game, such as a wave or a boss.

## Crosshair and radar

`WasdUi.crosshair()` gives a WasdCrosshair: `shape` (`WasdCrosshair.Shape.DOT`, `CROSS`, `RING`, or `CROSS_AND_DOT`), `color`, `spread` (how far the aim has opened, in pixels from 0 at rest: set it each frame from movement and fire), `arm` (8), `gap` (5), and `hit(strong)`, the mark of a shot that landed.

`WasdUi.radar(player, where)` gives a WasdRadar round a Node3D or a Node2D, at the top right unless `where` says otherwise: `reach` (40 meters, or pixels in 2D, to the rim), `turns` (true turns it so what lies ahead is at the top; false keeps north there), `keeps_far` (true shows what lies beyond the rim on the rim), `width` (140), `track(node, color, large)`, and `untrack(node)`. A tracked node leaves the radar when it is freed.
