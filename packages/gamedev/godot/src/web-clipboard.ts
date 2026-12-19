/**
 * Clipboard shortcuts of Web exports: the page script that the Web export preset puts in the head of the exported page
 * ({@link WEB_CLIPBOARD_HEAD_INCLUDE}), so that a player pastes into a game's text fields, and copies from them, in any
 * browser and in a page that frames the game.
 *
 * Godot 4.8's Web runtime, which the Web export template builds, cancels the default action of every key press that
 * reaches its canvas or its text input element, so the browser never pastes: Ctrl+V (Command+V where Godot's Web
 * runtime counts the device as Apple's, by `Mac`, `iPhone`, `iPad`, or `iPod` in the user agent) reaches the game,
 * whose text field pastes the text that Godot last saw and then asks the asynchronous Clipboard API for newer text,
 * which the browser refuses in a frame or asks the player for. The script runs before the engine starts and changes
 * three things while Godot has the keyboard focus:
 *
 * - It keeps a paste shortcut, Ctrl+V or Shift+Insert (Command+V on Apple devices), from Godot's listeners, so the
 *   browser pastes, and cancels that paste, so Godot's text input element takes no text. Godot's own `paste` listener
 *   records the pasted text; afterwards the script gives Godot the shortcut's press and release, so the focused text
 *   field pastes the text. A paste from the browser's menu gives Godot the Ctrl+V (Command+V) chord the same way. When
 *   the browser sends no `paste` event within 1 second of the shortcut, Godot gets the shortcut alone, as without the
 *   script.
 * - The Clipboard API's `readText` answers with the text that the page last pasted or wrote, until the page loses
 *   focus or is hidden, or a `copy` or `cut` event fires, so the browser asks the player nothing.
 * - When the Clipboard API refuses `writeText`, as in a frame whose page does not allow clipboard writes, or lacks it,
 *   as on a page served over HTTP from another computer, the text is copied with `document.execCommand('copy')`, which
 *   browsers allow shortly after a key press or click. Without the Clipboard API, the script provides its `readText`
 *   and `writeText`.
 *
 * The script follows the listeners of Godot 4.8's Web runtime; a template of another Godot version needs it checked.
 * @module @deepseek-ai/dsh-godot/src/web-clipboard
 */

/**
 * The script's source. It contains no comment, template literal, or line-dependent statement, so that
 * {@link WEB_CLIPBOARD_SCRIPT} joins its lines.
 */
const SOURCE = `
(function () {
  'use strict';
  var HOLD_MS = 1000;
  var apple = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
  var clipboard = navigator.clipboard;
  var nativeRead = clipboard && typeof clipboard.readText === 'function' ? clipboard.readText.bind(clipboard) : null;
  var nativeWrite = clipboard && typeof clipboard.writeText === 'function' ? clipboard.writeText.bind(clipboard) : null;
  var menuChord = { key: 'v', code: 'KeyV', ctrlKey: !apple, metaKey: apple };
  var known = null;
  var held = null;
  var pressing = false;
  function godotFocus() {
    var node = document.activeElement;
    if (node instanceof HTMLCanvasElement) return node;
    if (node instanceof HTMLElement && node.classList.contains('ime')) return node;
    return null;
  }
  function pasteShortcut(event) {
    if (event.altKey || event.isComposing) return false;
    var v = event.keyCode === 86 || event.key === 'v' || event.key === 'V';
    if (apple) return v && event.metaKey && !event.ctrlKey && !event.shiftKey;
    if (v) return event.ctrlKey && !event.metaKey && !event.shiftKey;
    return event.key === 'Insert' && event.shiftKey && !event.ctrlKey && !event.metaKey;
  }
  function press(chord, target) {
    var node = godotFocus() || target;
    if (!node || !node.isConnected) return;
    pressing = true;
    try {
      ['keydown', 'keyup'].forEach(function (type) {
        node.dispatchEvent(new KeyboardEvent(type, {
          key: chord.key, code: chord.code, location: chord.location || 0,
          ctrlKey: chord.ctrlKey, shiftKey: !!chord.shiftKey, altKey: !!chord.altKey, metaKey: chord.metaKey,
          bubbles: true, cancelable: true, composed: true
        }));
      });
    } finally {
      pressing = false;
    }
  }
  window.addEventListener('keydown', function (event) {
    var node = godotFocus();
    if (pressing || !node || event.target !== node || !pasteShortcut(event)) return;
    event.stopImmediatePropagation();
    if (held) return;
    var chord = { key: event.key, code: event.code, location: event.location, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, altKey: event.altKey, metaKey: event.metaKey };
    held = { chord: chord, target: node, timer: setTimeout(function () { held = null; press(chord, node); }, HOLD_MS) };
  }, true);
  window.addEventListener('beforepaste', function (event) {
    if (godotFocus()) event.preventDefault();
  }, true);
  window.addEventListener('paste', function (event) {
    known = { text: event.clipboardData ? event.clipboardData.getData('text') : '' };
    var node = godotFocus();
    var hold = held;
    held = null;
    if (hold) clearTimeout(hold.timer);
    if (!node && !hold) return;
    event.preventDefault();
    var chord = hold ? hold.chord : menuChord;
    var target = hold ? hold.target : node;
    setTimeout(function () { press(chord, target); }, 0);
  }, true);
  function forget() {
    known = null;
  }
  window.addEventListener('blur', forget);
  window.addEventListener('copy', forget, true);
  window.addEventListener('cut', forget, true);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) forget();
  });
  function copyByCommand(text) {
    var filled = false;
    function fill(event) {
      if (!event.clipboardData) return;
      event.clipboardData.setData('text/plain', text);
      event.preventDefault();
      event.stopImmediatePropagation();
      filled = true;
    }
    window.addEventListener('copy', fill, true);
    try {
      return document.execCommand('copy') && filled;
    } catch (error) {
      return false;
    } finally {
      window.removeEventListener('copy', fill, true);
    }
  }
  function writeText(text) {
    var value = String(text);
    function fallback(error) {
      if (!copyByCommand(value)) throw error;
      known = { text: value };
    }
    if (!nativeWrite) {
      return new Promise(function (resolve) {
        resolve(fallback(new DOMException('The clipboard cannot be written here.', 'NotAllowedError')));
      });
    }
    return nativeWrite(value).then(function () {
      known = { text: value };
    }, fallback);
  }
  function readText() {
    if (known) return Promise.resolve(known.text);
    if (nativeRead) return nativeRead();
    return Promise.reject(new DOMException('The clipboard cannot be read here.', 'NotAllowedError'));
  }
  try {
    if (clipboard) {
      clipboard.readText = readText;
      clipboard.writeText = writeText;
    } else {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: readText, writeText: writeText } });
    }
  } catch (refused) {
    void refused;
  }
})();
`

/** The page script ({@link SOURCE}) as one line of JavaScript. */
export const WEB_CLIPBOARD_SCRIPT: string = SOURCE.trim().replaceAll(/\s*\n\s*/gu, ' ')

/** The `<script>` element holding {@link WEB_CLIPBOARD_SCRIPT}: the Web export preset's `html/head_include`. */
export const WEB_CLIPBOARD_HEAD_INCLUDE = `<script>${WEB_CLIPBOARD_SCRIPT}</script>`
