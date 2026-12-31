// Turns "ctrl+shift+Enter" into the key events a page expects.

export interface KeyPress {
  key: string
  code: string
  keyCode: number
  text?: string
  modifiers: number
}

const BITS: Record<string, number> = { alt: 1, option: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, win: 4, shift: 8 }

const NAMED: Record<string, [key: string, code: string, keyCode: number, text?: string]> = {
  enter: ['Enter', 'Enter', 13, '\r'], return: ['Enter', 'Enter', 13, '\r'], tab: ['Tab', 'Tab', 9], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], insert: ['Insert', 'Insert', 45], space: [' ', 'Space', 32, ' '],
  up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39],
  arrowup: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40], arrowleft: ['ArrowLeft', 'ArrowLeft', 37], arrowright: ['ArrowRight', 'ArrowRight', 39],
  home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34]
}

const SIGNS: Record<string, [code: string, keyCode: number]> = {
  '-': ['Minus', 189], '=': ['Equal', 187], '[': ['BracketLeft', 219], ']': ['BracketRight', 221], '\\': ['Backslash', 220], ';': ['Semicolon', 186], "'": ['Quote', 222], ',': ['Comma', 188], '.': ['Period', 190], '/': ['Slash', 191], '`': ['Backquote', 192], ' ': ['Space', 32]
}

/** What Shift makes of a key on the usual keyboard. */
const SHIFTED: Record<string, string> = {
  '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')',
  '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?', '`': '~'
}

export function keyEvents(combo: string): KeyPress {
  // A plus sign at the end is the key itself.
  const parts = combo === '+' ? ['+'] : combo.replace(/\+\+$/, '+plus').split('+').filter(Boolean)
  let modifiers = 0
  while (parts.length && BITS[parts[0]!.toLowerCase()] !== undefined) modifiers |= BITS[parts.shift()!.toLowerCase()]!
  const name = parts.join('+').replace(/^plus$/, '+')
  if (!name) return { key: '', code: '', keyCode: 0, modifiers }
  const named = NAMED[name.toLowerCase()]
  if (named) return { key: named[0], code: named[1], keyCode: named[2], modifiers, ...(named[3] && !(modifiers & 7) ? { text: named[3] } : {}) }
  const f = /^f(\d{1,2})$/i.exec(name)
  if (f) return { key: `F${f[1]}`, code: `F${f[1]}`, keyCode: 111 + Number(f[1]), modifiers }
  if ([...name].length !== 1) throw new Error(`There is no key "${name}".`)
  const key = modifiers & 8 ? (SHIFTED[name] ?? name.toUpperCase()) : name
  // With Ctrl, Alt or Win held, a key does not write anything.
  const text = modifiers & 7 ? {} : { text: key }
  if (/[a-z]/i.test(name)) return { key, code: `Key${name.toUpperCase()}`, keyCode: name.toUpperCase().charCodeAt(0), modifiers, ...text }
  if (/\d/.test(name)) return { key, code: `Digit${name}`, keyCode: name.charCodeAt(0), modifiers, ...text }
  const sign = SIGNS[name]
  return { key, code: sign?.[0] ?? '', keyCode: sign?.[1] ?? 0, modifiers, ...text }
}
