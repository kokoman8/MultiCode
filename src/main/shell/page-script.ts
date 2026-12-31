// Runs in the pages of the Browser pane, in a world of its own: the page's
// scripts cannot see it, and it can only look at and touch the document.
export const PAGE_SCRIPT = String.raw`
(() => {
  if (globalThis.__switchboard) return true
  const refs = new Map()
  const known = new WeakMap()
  let next = 0
  const refOf = (el) => {
    let id = known.get(el)
    if (!id) {
      id = 'e' + ++next
      known.set(el, id)
      refs.set(id, new WeakRef(el))
    }
    return id
  }
  const get = (id) => {
    const el = refs.get(id)?.deref()
    if (!el || !el.isConnected) throw new Error(id + ' is not on the page any more. Read the page again.')
    return el
  }
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link'])
  const ROLES = { a: 'link', button: 'button', select: 'combobox', textarea: 'textbox', img: 'image', nav: 'navigation', main: 'main', header: 'banner', footer: 'contentinfo', form: 'form', table: 'table', tr: 'row', td: 'cell', th: 'columnheader', ul: 'list', ol: 'list', li: 'listitem', dialog: 'dialog', summary: 'button', option: 'option', label: 'label', h1: 'heading', h2: 'heading', h3: 'heading', h4: 'heading', h5: 'heading', h6: 'heading', iframe: 'frame', video: 'video', audio: 'audio', canvas: 'canvas', section: 'region', article: 'article', aside: 'complementary', p: 'paragraph', pre: 'code', progress: 'progressbar', fieldset: 'group' }
  const INPUTS = { checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', image: 'button', range: 'slider', number: 'spinbutton', search: 'searchbox', file: 'file input', color: 'color input' }
  const ACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,option,[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=combobox],[role=textbox],[role=slider],[role=treeitem],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])'
  const LEAF = new Set(['button', 'link', 'heading', 'option', 'tab', 'menuitem', 'checkbox', 'radio', 'switch', 'columnheader', 'treeitem', 'label', 'paragraph'])
  const tidy = (text, max = 160) => {
    const line = String(text ?? '').replace(/\s+/g, ' ').trim()
    return line.length > max ? line.slice(0, max) + '…' : line
  }
  const visible = (el) => {
    if (el.getAttribute('aria-hidden') === 'true') return false
    const style = getComputedStyle(el)
    return style.display !== 'none' && style.visibility !== 'hidden' && style.visibility !== 'collapse'
  }
  const roleOf = (el) => el.getAttribute('role')?.split(' ')[0] || (el.localName === 'input' ? INPUTS[el.type] || 'textbox' : el.localName === 'a' && !el.hasAttribute('href') ? '' : ROLES[el.localName] || '')
  const nameOf = (el) => {
    const by = el.getAttribute('aria-labelledby')
    if (by) return tidy(by.split(/\s+/).map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' '))
    const own = el.getAttribute('aria-label') || el.getAttribute('alt')
    if (own) return tidy(own)
    if (/^(input|select|textarea)$/.test(el.localName)) {
      if (el.type === 'submit' || el.type === 'button' || el.type === 'reset') return tidy(el.value || el.type)
      return tidy([...(el.labels ?? [])].map((l) => l.innerText).join(' ') || el.placeholder || el.title || el.name)
    }
    if (LEAF.has(roleOf(el)) || el.matches(ACTIVE)) return tidy(el.innerText || el.textContent || el.title)
    return tidy(el.title)
  }
  const stateOf = (el) => {
    const parts = []
    if (el.localName === 'input' && (el.type === 'checkbox' || el.type === 'radio')) parts.push(el.checked ? 'checked' : 'not checked')
    else if (el.getAttribute('aria-checked')) parts.push(el.getAttribute('aria-checked') === 'true' ? 'checked' : 'not checked')
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') parts.push('disabled')
    if (el.getAttribute('aria-expanded')) parts.push(el.getAttribute('aria-expanded') === 'true' ? 'expanded' : 'collapsed')
    if (el.getAttribute('aria-selected') === 'true' || (el.localName === 'option' && el.selected)) parts.push('selected')
    if (el.required) parts.push('required')
    if (el === el.ownerDocument.activeElement) parts.push('focused')
    if (/^(input|textarea)$/.test(el.localName) && !/^(checkbox|radio|submit|button|reset|password|file)$/.test(el.type) && el.value) parts.push('value=' + JSON.stringify(tidy(el.value, 80)))
    if (el.type === 'password' && el.value) parts.push('filled in')
    if (el.localName === 'select') parts.push('value=' + JSON.stringify(tidy(el.selectedOptions[0]?.textContent, 80)))
    if (el.localName === 'a' && el.getAttribute('href')) parts.push('to ' + tidy(el.getAttribute('href'), 100))
    if (/^h[1-6]$/.test(el.localName)) parts.push('level ' + el.localName[1])
    return parts.length ? ' (' + parts.join(', ') + ')' : ''
  }
  const lineOf = (el) => {
    const role = roleOf(el) || el.localName
    const name = nameOf(el)
    return role + (name ? ' ' + JSON.stringify(name) : '') + stateOf(el)
  }
  const inner = (el) => {
    if (el.localName === 'iframe') {
      try { return el.contentDocument?.body ? [el.contentDocument.body] : [] } catch { return [] }
    }
    return el.shadowRoot ? [...el.shadowRoot.childNodes] : el.localName === 'slot' ? el.assignedNodes({ flatten: true }) : [...el.childNodes]
  }
  const snapshot = ({ interactive, root, max }) => {
    const out = []
    let size = 0
    let cut = false
    const put = (depth, text) => {
      const line = '  '.repeat(Math.min(depth, 12)) + '- ' + text
      if (size + line.length > max) cut = true
      else {
        out.push(line)
        size += line.length + 1
      }
    }
    const walk = (node, depth) => {
      if (cut) return
      if (node.nodeType === 3) {
        const text = tidy(node.data, 400)
        if (text && !interactive) put(depth, 'text: ' + text)
        return
      }
      if (node.nodeType !== 1 || SKIP.has(node.localName) || !visible(node)) return
      const role = roleOf(node)
      const acts = node.matches(ACTIVE)
      const shown = interactive ? acts : acts || role
      if (shown) put(depth, lineOf(node) + (acts || !interactive ? ' [' + refOf(node) + ']' : ''))
      if (node.localName === 'svg' || node.localName === 'select' && !node.multiple) return
      if (shown && LEAF.has(role) && !node.querySelector(ACTIVE + ',img[alt]')) return
      for (const child of inner(node)) walk(child, shown ? depth + 1 : depth)
    }
    walk(root ? get(root) : document.body ?? document.documentElement, 0)
    return { title: document.title, url: location.href, text: out.join('\n'), cut }
  }
  const everything = function* (root) {
    for (const child of inner(root)) {
      if (child.nodeType !== 1 || SKIP.has(child.localName) || !visible(child)) continue
      yield child
      yield* everything(child)
    }
  }
  const find = (query) => {
    const wanted = query.toLowerCase()
    const found = []
    for (const el of everything(document.body)) {
      if (!roleOf(el) && !el.matches(ACTIVE) && [...el.children].length) continue
      const line = lineOf(el) + (roleOf(el) || el.matches(ACTIVE) ? '' : ' ' + JSON.stringify(tidy(el.textContent)))
      if (line.toLowerCase().includes(wanted)) found.push(line + ' [' + refOf(el) + ']')
      if (found.length >= 20) break
    }
    return found
  }
  const place = (el) => {
    let { left, top, width, height } = el.getBoundingClientRect()
    for (let view = el.ownerDocument.defaultView; view && view !== window; view = view.parent) {
      const frame = view.frameElement
      if (!frame) break
      const outer = frame.getBoundingClientRect()
      left += outer.left + frame.clientLeft
      top += outer.top + frame.clientTop
    }
    return { x: left, y: top, width, height }
  }
  const locate = (ref) => {
    const el = get(ref)
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const box = place(el)
    if (!box.width && !box.height) throw new Error(ref + ' has no size, so it cannot be clicked. It may be hidden.')
    const x = Math.round(box.x + box.width / 2)
    const y = Math.round(box.y + box.height / 2)
    const top = document.elementFromPoint(x, y)
    const covered = top && el.ownerDocument === document && !el.contains(top) && !top.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(top))) ? lineOf(top) : undefined
    return { ...box, x, y, covered }
  }
  const box = (ref) => {
    const el = get(ref)
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    return place(el)
  }
  const change = (el) => {
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const fill = (ref, value) => {
    const named = get(ref)
    // The text beside a field stands for the field.
    const el = (named.localName === 'label' && named.control) || named
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    el.focus()
    if (el.localName === 'select') {
      const wanted = String(value).toLowerCase()
      const option = [...el.options].find((o) => o.value === String(value)) ?? [...el.options].find((o) => o.textContent.trim().toLowerCase() === wanted) ?? [...el.options].find((o) => o.textContent.toLowerCase().includes(wanted))
      if (!option) throw new Error('There is no such option. It has: ' + [...el.options].map((o) => tidy(o.textContent, 40)).join(', '))
      el.value = option.value
      change(el)
      return 'Chose ' + JSON.stringify(tidy(option.textContent))
    }
    if (el.type === 'checkbox' || el.type === 'radio') {
      const on = value === true || /^(true|on|yes|1|checked)$/i.test(String(value))
      if (el.checked !== on) el.click()
      return el.checked ? 'Checked' : 'Not checked'
    }
    if (el.isContentEditable) {
      el.textContent = String(value)
      change(el)
      return 'Filled in'
    }
    if (!/^(input|textarea)$/.test(el.localName)) throw new Error(ref + ' is not a form field.')
    if (el.type === 'file') throw new Error('Files cannot be chosen this way.')
    el.value = String(value)
    change(el)
    return 'Filled in'
  }
  const text = (max) => {
    const from = [...document.querySelectorAll('article, main, [role=main]')].filter(visible).sort((a, b) => b.innerText.length - a.innerText.length)[0]
    const whole = (from && from.innerText.length > 200 ? from : document.body)?.innerText ?? ''
    return { title: document.title, url: location.href, text: whole.slice(0, max), cut: whole.length > max }
  }
  const selectorOf = (el) => {
    const parts = []
    for (let at = el; at && at.nodeType === 1 && parts.length < 5; at = at.parentElement) {
      if (at.id && /^[A-Za-z][\w-]*$/.test(at.id)) {
        parts.unshift('#' + at.id)
        break
      }
      const alike = at.parentElement ? [...at.parentElement.children].filter((c) => c.localName === at.localName) : [at]
      parts.unshift(at.localName + (alike.length > 1 ? ':nth-of-type(' + (alike.indexOf(at) + 1) + ')' : ''))
    }
    return parts.join(' > ')
  }
  const describe = (el) => {
    const style = getComputedStyle(el)
    const names = ['color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height', 'display', 'margin', 'padding', 'border', 'border-radius']
    const box = place(el)
    return {
      name: roleOf(el) || el.localName, label: tidy(nameOf(el) || el.innerText, 60), selector: selectorOf(el), html: el.outerHTML.replace(/\s+/g, ' ').slice(0, 1500), url: location.href,
      styles: Object.fromEntries(names.map((n) => [n, style.getPropertyValue(n)])), box
    }
  }
  let endPick
  const pick = () => new Promise((resolve) => {
    endPick?.()
    const frame = document.createElement('div')
    frame.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #2f80ed;background:rgba(47,128,237,.15);border-radius:3px;transition:all 60ms ease-out;left:-9999px;top:0'
    const tip = document.createElement('div')
    tip.style.cssText = 'position:absolute;left:-2px;top:100%;margin-top:4px;background:#1f1f1e;color:#fff;font:12px/1.4 system-ui;padding:3px 7px;border-radius:5px;white-space:nowrap'
    frame.append(tip)
    document.documentElement.append(frame)
    let over = null
    const move = (event) => {
      const el = document.elementFromPoint(event.clientX, event.clientY)
      if (!el || el === over) return
      over = el
      const box = el.getBoundingClientRect()
      Object.assign(frame.style, { left: box.left - 2 + 'px', top: box.top - 2 + 'px', width: box.width + 'px', height: box.height + 'px' })
      tip.textContent = el.localName + (el.id ? '#' + el.id : '') + '  ' + Math.round(box.width) + ' × ' + Math.round(box.height)
    }
    const stop = (event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    const click = (event) => {
      stop(event)
      const el = over ?? document.elementFromPoint(event.clientX, event.clientY)
      done(el ? describe(el) : null)
    }
    const key = (event) => {
      if (event.key !== 'Escape') return
      stop(event)
      done(null)
    }
    const listeners = [['mousemove', move], ['click', click], ['mousedown', stop], ['mouseup', stop], ['pointerdown', stop], ['pointerup', stop], ['keydown', key]]
    const done = (answer) => {
      endPick = undefined
      for (const [name, run] of listeners) removeEventListener(name, run, true)
      frame.remove()
      resolve(answer)
    }
    for (const [name, run] of listeners) addEventListener(name, run, true)
    endPick = () => done(null)
  })
  globalThis.__switchboard = { snapshot, find, locate, box, fill, text, pick, cancel: () => endPick?.(), view: () => ({ width: innerWidth, height: innerHeight, scrollY: Math.round(scrollY), page: document.documentElement.scrollHeight }) }
  return true
})()
`
