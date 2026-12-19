/**
 * The WASD Multiplayer add-on in a real Godot: sign-in messages count only from the configured site, on any of its
 * origins, a Web build asks the WASD game page that frames it at that page's own origin and never opens the sign-in
 * window there, nor anywhere but in the game's own build on the WASD website, so a copy hosted elsewhere says it can't
 * play online, sign-in failures read as players can act on them, a player token renews itself where no WASD game
 * page frames the game and stops once the site refuses, a lobby host takes its ICE servers from the lobby service's
 * welcome and asks for fresh ones before they run out, a joiner that never connects is dropped rather than kicked, a
 * refused relay is named in a failed join, and a closed signal socket's code and reason say why a join ended. Once
 * players are connected, a dropped signal socket ends nothing: the host keeps a connected joiner when the lobby service
 * says it left, gets four tries again after each reconnect that opens, and a joiner opens its socket again unless the
 * close says no reconnect can help. The add-on talks to stand-ins of the WASD play API, the signal socket, and the
 * page that frames a Web build, so no WASD service or browser runs.
 *
 * Set WASD_LIBGODOT_DIR to a folder holding `godot_runner` and the LibGodot library under the name that
 * `wasdengine/libgodot/build.sh` installs: `libgodot.<macos|linuxbsd|windows>.editor.<arm64|x86_64>.<dylib|so|dll>`.
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const GODOT_PLATFORMS: Partial<Record<NodeJS.Platform, { readonly name: string; readonly suffix: string }>> = {
  darwin: { name: 'macos', suffix: 'dylib' },
  linux: { name: 'linuxbsd', suffix: 'so' },
  win32: { name: 'windows', suffix: 'dll' },
}
const GODOT_ARCHES: Partial<Record<string, string>> = { arm64: 'arm64', x64: 'x86_64' }

const runtimeDir = process.env.WASD_LIBGODOT_DIR
const platform = GODOT_PLATFORMS[process.platform]
const arch = GODOT_ARCHES[process.arch]
const library = runtimeDir === undefined || platform === undefined || arch === undefined
  ? undefined
  : join(runtimeDir, `libgodot.${platform.name}.editor.${arch}.${platform.suffix}`)
const runner = runtimeDir === undefined ? undefined : join(runtimeDir, process.platform === 'win32' ? 'godot_runner.exe' : 'godot_runner')
const godot = runner !== undefined && library !== undefined && existsSync(runner) && existsSync(library) ? { runner, library } : undefined

const ADDON = fileURLToPath(new URL('../addon/wasd_multiplayer', import.meta.url))

const PROJECT = 'config_version=5\n\n[application]\n\nconfig/name="AddonTest"\nrun/main_scene="res://test.tscn"\nconfig/features=PackedStringArray("4.8")\n\n[autoload]\n\nWasdMultiplayer="*res://addons/wasd_multiplayer/wasd_multiplayer.gd"\n'
const SCENE = '[gd_scene format=3]\n\n[ext_resource type="Script" path="res://test.gd" id="1"]\n\n[node name="Test" type="Node"]\nscript = ExtResource("1")\n'
// The site's pages answer on its app_origin and on pages.site.test; the entry without a scheme is not an origin.
const CONFIG = '[wasd]\n\napi_origin="https://site.test"\napp_origin="https://site.test"\nsite_origins=PackedStringArray("https://Pages.Site.test/", "pages.site.test")\n'

// Drives the autoload through its own methods and prints one ADDON_RESULT line of JSON.
const TEST_SCRIPT = [
  'extends Node',
  '',
  'const Tokens := preload("res://addons/wasd_multiplayer/internal/tokens.gd")',
  'const Config := preload("res://addons/wasd_multiplayer/internal/config.gd")',
  '',
  '',
  '# A Web build\'s page bridge: the address of the page that runs the game, the page that frames it (parent, "" when the',
  '# browser does not say), and what the add-on posts to it and opens.',
  'class FakeWeb extends "res://addons/wasd_multiplayer/internal/web_bridge.gd":',
  '\tvar path := ""',
  '\tvar framed := true',
  '\tvar parent := ""',
  '\tvar posts: Array = []',
  '\tvar popups: Array = []',
  '',
  '\tfunc _init() -> void:',
  '\t\tavailable = true',
  '',
  '\tfunc location_path() -> String:',
  '\t\treturn path',
  '',
  '\tfunc is_framed() -> bool:',
  '\t\treturn framed',
  '',
  '\tfunc parent_origin() -> String:',
  '\t\treturn parent if framed else ""',
  '',
  '\tfunc post_parent(data: Dictionary, target_origin: String) -> void:',
  '\t\tposts.append(str(data.get("type", "")) + " " + target_origin)',
  '',
  '\tfunc open_popup(url: String) -> bool:',
  '\t\tpopups.append(url)',
  '\t\treturn false',
  '',
  '\tfunc popup_closed() -> bool:',
  '\t\treturn true',
  '',
  '\tfunc close_popup() -> void:',
  '\t\tpass',
  '',
  '',
  'class FakeApi extends "res://addons/wasd_multiplayer/internal/api.gd":',
  '\tvar calls: Array = []',
  '\tvar answers: Array = []',
  '',
  '\tfunc request(method: int, path: String, body: Variant = null, token := "", timeout := 15.0) -> Dictionary:',
  '\t\tcalls.append(path)',
  '\t\tawait _host.get_tree().process_frame',
  '\t\tif answers.is_empty():',
  '\t\t\treturn {"ok": false, "status": 0, "error": "network", "message": "offline"}',
  '\t\treturn answers.pop_front()',
  '',
  '',
  'class FakeSignal extends "res://addons/wasd_multiplayer/internal/signal_client.gd":',
  '\tvar sent: Array = []',
  '\tvar opens := 0',
  '',
  '\tfunc open(_url: String) -> Error:',
  '\t\topens += 1',
  '\t\treturn OK',
  '',
  '\tfunc send(message: Dictionary) -> bool:',
  '\t\tsent.append(message)',
  '\t\treturn true',
  '',
  '\tfunc is_open() -> bool:',
  '\t\treturn true',
  '',
  '\tfunc is_active() -> bool:',
  '\t\treturn false',
  '',
  '\tfunc poll(_now: float) -> void:',
  '\t\tpass',
  '',
  '',
  'func token(data: Dictionary) -> String:',
  '\treturn Tokens.sign("wpt1", data, "key".to_utf8_buffer())',
  '',
  '',
  'func frames(count: int) -> void:',
  '\tfor _i in count:',
  '\t\tawait get_tree().process_frame',
  '',
  '',
  'func types(messages: Array) -> Array:',
  '\treturn messages.map(func(message: Dictionary) -> String: return str(message.get("type", "")))',
  '',
  '',
  '# The framing page answers a moment later, as a page does.',
  'func answer_later(mp: Node, origin: String, data: Dictionary) -> void:',
  '\tawait get_tree().create_timer(0.3).timeout',
  '\tmp._on_web_message("parent", origin, data)',
  '',
  '',
  'func sign_out(mp: Node, web: FakeWeb, parent: String) -> void:',
  '\tmp._token = ""',
  '\tmp._token_exp = 0.0',
  '\tmp._renew_refused = ""',
  '\tmp._parent_wasd = false',
  '\tmp._page_origin = ""',
  '\tweb.framed = true',
  '\tweb.parent = parent',
  '\tweb.posts.clear()',
  '\tweb.popups.clear()',
  '',
  '',
  '# The page that runs the game is at [param path], as the add-on reads it once the game starts.',
  'func run_at(mp: Node, web: FakeWeb, path: String) -> void:',
  '\tweb.path = path',
  '\tmp._read_build_path()',
  '',
  '',
  'func _ready() -> void:',
  '\t_run.call_deferred()',
  '',
  '',
  'func _run() -> void:',
  '\tvar results := {}',
  '\tvar mp: Node = get_node("/root/WasdMultiplayer")',
  '\tvar now := Time.get_unix_time_from_system()',
  '\tvar api := FakeApi.new(mp)',
  '\tapi.origin = "https://site.test"',
  '\tmp._api = api',
  '\tvar game := "11111111-2222-3333-4444-555555555555"',
  '\tvar first := token({"g": game, "p": "player1", "n": "Ann", "s": "tag", "iat": int(now), "exp": int(now) + 3600})',
  '\tmp._on_web_message("parent", "https://evil.test", {"type": "wasd:play:token", "v": 1, "token": first})',
  '\tmp._on_web_message("parent", "https://evil.test", {"type": "wasd:play:context", "v": 1, "game_id": game})',
  '\tresults["foreign_origin_ignored"] = mp._token == "" and not mp._parent_wasd',
  '\tmp._on_web_message("popup", "https://site.test", {"type": "wasd:play:token", "v": 1, "token": first})',
  '\tresults["site_origin_accepted"] = mp._token == first and str(mp.player().get("id", "")) == "player1"',
  '',
  '\tvar renewed := token({"g": game, "p": "player1", "n": "Ann", "s": "tag", "iat": int(now), "exp": int(now) + 7200})',
  '\tapi.answers = [{"ok": true, "status": 200, "data": {"token": renewed, "player": {"id": "player1", "name": "Ann"}}}]',
  '\tmp._token_exp = now + 600.0',
  '\tawait frames(5)',
  '\tresults["renewed"] = mp._token == renewed and api.calls == ["/api/v1/play/token/renew"]',
  '\tapi.answers = [{"ok": false, "status": 401, "error": "sign_in_expired", "message": "The sign-in ended."}]',
  '\tmp._token_exp = now + 600.0',
  '\tmp._refresh_asked_at = -1.0e9',
  '\tawait frames(5)',
  '\tmp._refresh_asked_at = -1.0e9',
  '\tawait frames(5)',
  '\tresults["renewals_stop_when_refused"] = mp._renew_refused == "sign_in_expired" and api.calls.size() == 2',
  '',
  '\tvar link := FakeSignal.new()',
  '\tmp._signal = link',
  '\tmp._role = 1',
  '\tmp._on_signal_message({"type": "welcome", "lobby": {"id": "lobby-1", "code": "ABC123"},',
  '\t\t\t"ice_servers": [{"urls": ["stun:relay.test:3478"]}], "relay": {"available": true, "expires_in": 60}})',
  '\tawait frames(3)',
  '\tresults["ice_from_welcome"] = mp._ice_servers.size() == 1',
  '\tresults["ice_asked_again"] = types(link.sent).has("ice")',
  '\tmp._pending[2] = {"name": "Bob", "player_id": "player2", "since": now - 31.0}',
  '\tawait frames(3)',
  '\tresults["dropped_not_kicked"] = types(link.sent).has("drop") and not types(link.sent).has("kick")',
  '\tmp._on_signal_message({"type": "ice", "ice_servers": [], "relay": {"available": false, "code": "relay_paused",',
  '\t\t\t"message": "The relay is off for this game."}})',
  '\tresults["relay_note"] = mp._relay_note()',
  '\tmp._connections[3] = "connected"',
  '\tmp._players[3] = {"id": "player3", "name": "Cal"}',
  '\tmp._connections[4] = "connecting"',
  '\tmp._pending[4] = {"name": "Dee", "player_id": "player4", "since": Time.get_unix_time_from_system()}',
  '\tmp._on_signal_message({"type": "peer_left", "peer_id": 3})',
  '\tmp._on_signal_message({"type": "peer_left", "peer_id": 4})',
  '\tresults["peer_left_keeps_connected"] = mp._connections.has(3) and not mp._connections.has(4) \\',
  '\t\t\tand not mp._pending.has(4)',
  '\tfor _i in 6:',
  '\t\tmp._on_signal_closed(1006, "")',
  '\t\tmp._on_signal_opened()',
  '\tresults["host_retries_reset"] = mp._role == 1',
  '\tfor _i in 5:',
  '\t\tmp._on_signal_closed(1006, "")',
  '\tresults["host_gives_up"] = mp._role == 0',
  '',
  '\tmp._role = 2',
  '\tvar causes := []',
  '\tfor close in [[4002, ""], [4001, ""], [4409, "lobby_full: That lobby is full."],',
  '\t\t\t[4403, "lobby_locked: The host removed you from this lobby."], [4429, "rate_limited: Too many."], [1006, ""]]:',
  '\t\tmp._connect_result = {}',
  '\t\tmp._on_signal_closed(close[0], close[1])',
  '\t\tcauses.append(str(mp._connect_result.get("error", "")))',
  '\tresults["close_causes"] = causes',
  '\tmp._connect_result = {}',
  '\tmp._on_signal_closed(4409, "lobby_locked: That lobby is locked.")',
  '\tresults["close_message"] = str(mp._connect_result.get("message", ""))',
  '\tvar rejoin := FakeSignal.new()',
  '\tmp._signal = rejoin',
  '\tmp._signal_retries = 0',
  '\tmp._connect_result = {"ok": true}',
  '\tmp._on_signal_closed(1006, "")',
  '\tawait get_tree().create_timer(2.5).timeout',
  '\tresults["joiner_reopens"] = rejoin.opens == 1 and mp._role == 2',
  '\tfor code in [4000, 4401, 4403, 4404, 4409]:',
  '\t\tmp._on_signal_closed(code, "")',
  '\tresults["joiner_stays_after_refusals"] = mp._signal_retries == 1 and mp._role == 2',
  '\tmp._on_signal_closed(4001, "")',
  '\tresults["joiner_kicked_leaves"] = mp._role == 0',
  '\tmp._role = 0',
  '\tmp._signal = null',
  '',
  '\tmp._role = 3',
  '\tmp.config.max_players = 2',
  '\tvar ticket_key := "server-key".to_utf8_buffer()',
  '\tvar ann := Tokens.sign("wjt1", {"s": "server-1", "p": "pid-ann", "n": "Ann", "exp": int(now) + 120}, ticket_key)',
  '\tvar bob := Tokens.sign("wjt1", {"s": "server-1", "p": "pid-bob", "n": "Bob", "exp": int(now) + 120}, ticket_key)',
  '\tvar cal := Tokens.sign("wjt1", {"s": "server-1", "p": "pid-cal", "n": "Cal", "exp": int(now) + 120}, ticket_key)',
  '\tvar ann_again := Tokens.sign("wjt1", {"s": "server-1", "p": "pid-ann", "n": "Ann", "exp": int(now) + 121}, ticket_key)',
  '\tvar admissions := [mp._admission(10, ann, {"id": "pid-ann", "name": "Ann"})]',
  '\tmp._players[10] = {"id": "pid-ann", "name": "Ann"}',
  '\tadmissions.append(mp._admission(11, ann, {"id": "pid-ann", "name": "Ann"}))',
  '\tadmissions.append(mp._admission(11, bob, {"id": "pid-bob", "name": "Bob"}))',
  '\tmp._players[11] = {"id": "pid-bob", "name": "Bob"}',
  '\tadmissions.append(mp._admission(12, cal, {"id": "pid-cal", "name": "Cal"}))',
  '\tadmissions.append(mp._admission(13, ann_again, {"id": "pid-ann", "name": "Ann"}))',
  '\tresults["server_admissions"] = admissions',
  '\tmp._players.clear()',
  '\tmp._role = 4',
  '\tmp._connect_result = {}',
  '\tmp._on_auth(1, "wasd_refused:server_full".to_utf8_buffer())',
  '\tresults["client_hears_full"] = str(mp._connect_result.get("error", "")) + ": " + str(mp._connect_result.get("message", ""))',
  '\tmp._connect_result = {}',
  '\tmp._role = 0',
  '\tmp.config.max_players = 8',
  '',
  '\tresults["site_origins"] = Array(mp.config.site_origins)',
  '\tvar production := Config.new()',
  '\tproduction._normalize()',
  '\tresults["production_site_origins"] = Array(production.site_origins)',
  '\tvar local := Config.new()',
  '\tlocal.app_origin = "http://127.0.0.1:8003/"',
  '\tlocal._normalize()',
  '\tresults["local_site_origins"] = Array(local.site_origins)',
  '',
  '\tvar web := FakeWeb.new()',
  '\tmp._web = web',
  '\tvar played := "66666666-7777-8888-9999-000000000000"',
  '\tvar page_token := token({"g": played, "p": "player9", "n": "Pia", "s": "tag", "iat": int(now), "exp": int(now) + 3600})',
  '\tsign_out(mp, web, "https://pages.site.test")',
  '\tmp._say_hello()',
  '\tmp._on_web_message("parent", "https://pages.site.test", {"type": "wasd:play:context", "v": 1, "game_id": played,',
  '\t\t\t"version": 3})',
  '\tanswer_later(mp, "https://pages.site.test", {"type": "wasd:play:token", "v": 1, "token": page_token})',
  '\tvar page_sign_in: Dictionary = await mp.sign_in()',
  '\tresults["page_sign_in"] = {"ok": page_sign_in.get("ok", false), "player": str(mp.player().get("name", "")),',
  '\t\t\t"game": mp._game_id == played and mp._version == 3, "posts": web.posts.duplicate(), "popups": web.popups.size()}',
  '\tweb.posts.clear()',
  '\tmp._token_exp = now + 100.0',
  '\tmp._refresh_asked_at = -1.0e9',
  '\tawait frames(3)',
  '\tresults["page_refresh"] = web.posts.duplicate()',
  '',
  '\tsign_out(mp, web, "https://site.test")',
  '\tvar silent: Dictionary = await mp.sign_in()',
  '\tresults["silent_page"] = {"error": str(silent.get("error", "")), "message": str(silent.get("message", "")),',
  '\t\t\t"posts": web.posts.duplicate(), "popups": web.popups.size()}',
  '\tsign_out(mp, web, "https://site.test")',
  '\tvar calls_before: int = api.calls.size()',
  '\tvar silent_host: Dictionary = await mp.host_lobby({})',
  '\tresults["silent_page_host"] = [str(silent_host.get("error", "")), web.popups.size(), api.calls.size() - calls_before]',
  '',
  '\tsign_out(mp, web, "")',
  '\tresults["unknown_parent_hello"] = [mp._say_hello(), web.posts.duplicate()]',
  '\tsign_out(mp, web, "https://evil.test")',
  '\tresults["foreign_parent_hello"] = [mp._say_hello(), web.posts.duplicate()]',
  '\tmp._on_web_message("parent", "https://evil.test", {"type": "wasd:play:context", "v": 1, "game_id": played})',
  '\tmp._on_web_message("parent", "https://site.test.evil.test", {"type": "wasd:play:context", "v": 1, "game_id": played})',
  '\tresults["foreign_parent_ignored"] = not mp._parent_wasd and mp._page_origin == ""',
  '\trun_at(mp, web, "/games/" + played + "/versions/3/index.html")',
  '\tvar foreign: Dictionary = await mp.sign_in()',
  '\tresults["foreign_parent_window"] = [str(foreign.get("error", "")), str(foreign.get("message", "")), web.popups.duplicate()]',
  '',
  '\tsign_out(mp, web, "")',
  '\tweb.framed = false',
  '\tvar listed: Dictionary = await mp.list_lobbies()',
  '\tvar hosted: Dictionary = await mp.host_lobby({})',
  '\tresults["unframed_list_and_host"] = [str(listed.get("message", "")), web.popups.size() == 1, str(hosted.get("error", ""))]',
  '',
  '\tsign_out(mp, web, "https://games.other.test")',
  '\trun_at(mp, web, "/html/1234/index.html")',
  '\tvar calls_offsite: int = api.calls.size()',
  '\tvar offsite: Array = []',
  '\toffsite.append(await mp.sign_in())',
  '\toffsite.append(await mp.host_lobby({}))',
  '\toffsite.append(await mp.join_lobby("ABC123"))',
  '\toffsite.append(await mp.join_server())',
  '\toffsite.append(await mp.list_lobbies())',
  '\tweb.framed = false',
  '\toffsite.append(await mp.join_lobby("ABC123"))',
  '\tresults["offsite"] = {',
  '\t\t"errors": offsite.map(func(result: Dictionary) -> String: return str(result.get("error", ""))),',
  '\t\t"messages": offsite.map(func(result: Dictionary) -> String: return str(result.get("message", ""))),',
  '\t\t"popups": web.popups.size(),',
  '\t\t"api_calls": api.calls.size() - calls_offsite,',
  '\t}',
  '\tvar paths := []',
  '\tfor path in ["/games/%s/versions/3/index.html" % played, "/game-files/games/%s/versions/12/index.html" % played,',
  '\t\t\t"/games/%s/index.html" % played, "/"]:',
  '\t\trun_at(mp, web, path)',
  '\t\tpaths.append(mp.get("_hosted"))',
  '\tresults["hosted_paths"] = paths',
  '\tresults["page_errors"] = [',
  '\t\tstr(mp._finish_sign_in({"error": "permission_error", "message": "Confirm this account\'s email address."}).get("message")),',
  '\t\tstr(mp._finish_sign_in({"error": "unavailable"}).get("message")),',
  '\t\tstr(mp._finish_sign_in({"error": "signed_out", "sign_in_url": "https://site.test/login"}).get("message")),',
  '\t\tstr(mp._finish_sign_in({"token": token({"g": played, "p": "p", "exp": int(now) - 10})}).get("message")),',
  '\t]',
  '\tprint("ADDON_RESULT " + JSON.stringify(results))',
  '\tget_tree().quit()',
  '',
].join('\n')

/** Run LibGodot's runner on `args`, killing it after `timeoutMs`; resolves with its exit code and output. */
function runGodot(
  tools: { readonly runner: string; readonly library: string }, args: readonly string[], timeoutMs: number,
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    // The add-on reads WASD_* variables at start; the test's own settings come from its project only.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('WASD_')))
    const child = spawn(tools.runner, ['--libgodot', tools.library, '--', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output })
    })
  })
}

describe.skipIf(godot === undefined)('the WASD Multiplayer add-on on the real LibGodot runner', () => {
  const folders: string[] = []
  afterAll(async () => { await Promise.all(folders.map(folder => rm(folder, { recursive: true, force: true }))) })

  it('signs in on any of the site\'s pages, renews its token, takes ICE from the welcome, says why a join ended, and outlasts a dropped signal socket', async () => {
    if (godot === undefined) return
    const dir = await mkdtemp(join(tmpdir(), 'dsh-wasd-addon-'))
    folders.push(dir)
    await cp(ADDON, join(dir, 'addons', 'wasd_multiplayer'), { recursive: true })
    await writeFile(join(dir, 'project.godot'), PROJECT)
    await writeFile(join(dir, 'test.tscn'), SCENE)
    await writeFile(join(dir, 'test.gd'), TEST_SCRIPT)
    await writeFile(join(dir, 'wasd_multiplayer.cfg'), CONFIG)
    const { output } = await runGodot(godot, ['--headless', '--path', dir], 60_000)
    const line = output.split('\n').find(entry => entry.startsWith('ADDON_RESULT '))
    expect(line, output.slice(-3000)).toBeDefined()
    expect(JSON.parse((line ?? '').slice('ADDON_RESULT '.length))).toEqual({
      foreign_origin_ignored: true,
      site_origin_accepted: true,
      renewed: true,
      renewals_stop_when_refused: true,
      ice_from_welcome: true,
      ice_asked_again: true,
      dropped_not_kicked: true,
      relay_note: ' The relay is off for this game.',
      close_causes: ['dropped', 'kicked', 'lobby_full', 'lobby_locked', 'rate_limited', 'signal_failed'],
      close_message: 'That lobby is locked.',
      peer_left_keeps_connected: true,
      host_retries_reset: true,
      host_gives_up: true,
      joiner_reopens: true,
      joiner_stays_after_refusals: true,
      joiner_kicked_leaves: true,
      // One connection per ticket, max_players at a time, and a player who connects again replaces their connection.
      server_admissions: ['', 'ticket_used', '', 'server_full', ''],
      client_hears_full: 'server_full: The server is full. Try again when a player leaves.',
      site_origins: ['https://pages.site.test', 'https://site.test'],
      production_site_origins: ['https://wasdengine.com', 'https://app.wasdengine.com', 'https://api.wasdengine.com'],
      local_site_origins: ['http://127.0.0.1:8003'],
      // A game page on another of the site's hostnames gets the hello, answers, and is asked for the token, and later
      // for a fresh one, at its own origin.
      page_sign_in: {
        ok: true,
        player: 'Pia',
        game: true,
        posts: ['wasd:play:hello https://pages.site.test', 'wasd:play:token-request https://pages.site.test'],
        popups: 0,
      },
      page_refresh: ['wasd:play:token-request https://pages.site.test'],
      // A page of the site that does not answer never leads to the sign-in window, nor a lobby to the lobby service.
      silent_page: {
        error: 'page_unavailable',
        message: 'The WASD Engine page didn\'t answer the game. Reload the page, then try again.',
        posts: ['wasd:play:hello https://site.test'],
        popups: 0,
      },
      silent_page_host: ['page_unavailable', 0, 0],
      unknown_parent_hello: [true, ['wasd:play:hello https://pages.site.test', 'wasd:play:hello https://site.test']],
      foreign_parent_hello: [false, []],
      foreign_parent_ignored: true,
      // The game's own build on the WASD website, which another site's page frames, signs in through the sign-in window.
      foreign_parent_window: [
        'popup_blocked',
        'The browser blocked the WASD Engine sign-in window. Allow pop-ups for this page, then try again.',
        ['https://site.test/play/connect?game=66666666-7777-8888-9999-000000000000&v=3'],
      ],
      // In a tab of its own, that build's lobby list only asks the player to sign in, while hosting opens the sign-in
      // window.
      unframed_list_and_host: ['Sign in to WASD Engine to play online.', true, 'popup_blocked'],
      // A copy of the Web build hosted anywhere but the WASD website, framed by another site's page or on its own, never
      // opens the sign-in window, which could never hand it a token, nor calls the WASD service: signing in, hosting,
      // joining, and listing say so in words for players.
      offsite: {
        errors: Array<string>(6).fill('sign_in_unavailable'),
        messages: Array<string>(6).fill('This copy of the game can\'t play online. Play it on the WASD Engine website.'),
        popups: 0,
        api_calls: 0,
      },
      // The game's own build on the WASD website, also as the site serves it locally, under /game-files/.
      hosted_paths: [true, true, false, false],
      page_errors: [
        'Confirm this account\'s email address.',
        'WASD Engine sign-in didn\'t work. Try again in a moment.',
        'Sign in to WASD Engine to play online.',
        'WASD Engine sign-in didn\'t work on this device. Check that its clock is right, then try again.',
      ],
    })
  })
})
