import { describe, expect, it } from 'vitest'
import { load } from './interface.ts'

const { addressOf } = await load<{ addressOf(text: string): string }>('panes/Browser.tsx')
const { parseEnv } = await load<{ parseEnv(text: string): { name: string; value: string }[] }>('dialogs/Environment.tsx')

const search = (words: string): string => `https://duckduckgo.com/?q=${encodeURIComponent(words)}`

describe('the address line of the Browser pane', () => {
  it.each([
    ['https://example.com/a?b=1#c', 'https://example.com/a?b=1#c'],
    ['HTTP://example.com', 'HTTP://example.com'],
    ['file:///C:/work/page.html', 'file:///C:/work/page.html'],
    ['about:blank', 'about:blank'],
    ['example.com', 'https://example.com'],
    ['  docs.example.co.uk/guide  ', 'https://docs.example.co.uk/guide'],
    ['example.com:8443/a', 'https://example.com:8443/a']
  ])('opens %s', (typed, address) => expect(addressOf(typed)).toBe(address))

  it.each([
    ['3000', 'http://localhost:3000'],
    [':5173/admin', 'http://localhost:5173/admin'],
    ['localhost', 'http://localhost'],
    ['localhost:3000/a?b=1', 'http://localhost:3000/a?b=1'],
    ['127.0.0.1:8080', 'http://127.0.0.1:8080'],
    ['[::1]:8080/x', 'http://[::1]:8080/x'],
    ['shop.localhost:3000', 'http://shop.localhost:3000'],
    ['my-site.test/a', 'http://my-site.test/a']
  ])('opens %s on this computer', (typed, address) => expect(addressOf(typed)).toBe(address))

  // A dev server's address with a question mark or hash must not be sent to a search engine.
  it.each([
    ['localhost:3000?debug=1', 'http://localhost:3000?debug=1'],
    ['localhost:3000#top', 'http://localhost:3000#top'],
    ['3000?debug=1', 'http://localhost:3000?debug=1'],
    ['127.0.0.1:8080?token=x', 'http://127.0.0.1:8080?token=x'],
    ['shop.localhost:3000?a=1', 'http://shop.localhost:3000?a=1']
  ])('keeps %s on this computer', (typed, address) => expect(addressOf(typed)).toBe(address))

  it.each([
    ['example.com?q=1', 'https://example.com?q=1'],
    ['example.com#top', 'https://example.com#top'],
    ['háčkyčárky.cz', 'https://háčkyčárky.cz']
  ])('knows that %s is an address', (typed, address) => expect(addressOf(typed)).toBe(address))

  // Devices at home answer without TLS.
  it.each([
    ['192.168.1.5:3000', 'http://192.168.1.5:3000'],
    ['10.0.0.7', 'http://10.0.0.7'],
    ['172.20.1.1/admin', 'http://172.20.1.1/admin']
  ])('opens %s in the home network without https', (typed, address) => expect(addressOf(typed)).toBe(address))

  it('searches for everything else', () => {
    for (const words of ['how to centre a div', 'electron', 'what is 3.5', 'a.b c']) expect(addressOf(words)).toBe(search(words))
    expect(addressOf('   ')).toBe('')
  })

  it('never runs anything', () => {
    for (const text of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'ms-settings:']) expect(addressOf(text)).toBe(search(text))
  })
})

describe('pasted .env lines', () => {
  const read = (text: string): Record<string, string> => Object.fromEntries(parseEnv(text).map((v) => [v.name, v.value]))

  it('reads names and values, also with export, spaces and Windows line ends', () => {
    expect(read('A=1\r\nexport B_2 = two words \n  _c=x=y=z\nEMPTY=\n')).toEqual({ A: '1', B_2: 'two words', _c: 'x=y=z', EMPTY: '' })
  })

  it('leaves out comments, empty lines and what is no variable', () => {
    expect(read('# A=1\n\n   # B=2\nnot a variable\n1A=2\nA-B=3\n=4')).toEqual({})
  })

  it('takes quotes off, and keeps what is inside', () => {
    expect(read(`A="one # two"\nB='x y'\nC=""\nD="it's"\nE=a"b"c`)).toEqual({ A: 'one # two', B: 'x y', C: '', D: "it's", E: 'a"b"c' })
  })

  it('takes a comment off the end of a line, but not a # inside a value', () => {
    expect(read('A=1 # the first\nB=#fff\nC=a#b')).toEqual({ A: '1', B: '#fff', C: 'a#b' })
  })

  it('takes a comment off after a quoted value', () => {
    expect(read('A="one" # the first\nB=\'two\'   # "second"')).toEqual({ A: 'one', B: 'two' })
  })

  it('takes the last of two values for one name, like the programs that read these files', () => {
    expect(read('A=1\nA=2')).toEqual({ A: '2' })
  })
})
