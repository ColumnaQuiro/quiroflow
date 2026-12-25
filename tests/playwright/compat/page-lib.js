/* eslint-disable */
// Runs inside the page the first time a test looks at it (cy.ts, IN_PAGE),
// beside a jQuery that is `$` here and never leaks to the app. Finds elements and checks them the way Cypress
// does; cy.ts drives it.
window.__cy = (() => {
  const reg = new Map()
  let seq = 0
  const keep = (els) => {
    const id = ++seq
    reg.set(id, [...els])
    if (reg.size > 500) reg.delete(reg.keys().next().value)
    return id
  }
  const norm = (s) => String(s).replace(/\s+/g, ' ').trim()
  const squash = (s) => String(s).replace(/\s+/g, '').toLowerCase()
  const re = (v) => (v && v.__re ? new RegExp(v.__re[0], v.__re[1]) : v)

  const tester = (wanted) => {
    wanted = re(wanted)
    if (wanted instanceof RegExp) return { pre: () => true, test: (s) => new RegExp(wanted.source, wanted.flags.replace('g', '')).test(norm(s)) }
    const flat = squash(wanted)
    const clean = norm(wanted)
    return { pre: (s) => squash(s).includes(flat), test: (s) => norm(s).includes(clean) }
  }
  const isButtonInput = (el) => el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type)
  const matches = (el, t) => {
    if (isButtonInput(el)) return t.test(el.value)
    const content = el.textContent || ''
    if (!t.pre(content)) return false
    const shown = el.innerText || content
    // CSS capitals: the words as they were written count too.
    return t.test(shown) || (shown !== content && squash(shown) === squash(content) && t.test(content))
  }
  // The first element in document order whose text matches, then the deepest
  // one inside it that still does.
  const containsEl = (roots, selector, wanted) => {
    const t = tester(wanted)
    for (const root of roots) {
      const top = root.nodeType === 9 ? root.documentElement : root
      if (!top) continue
      let found = null
      if (selector) {
        for (const el of $(root).find(selector)) {
          if (found && !found.contains(el)) break
          if (matches(el, t)) found = el
        }
        if (!found && root.nodeType !== 9 && $(root).is(selector) && matches(root, t)) found = root
        if (found) return found
        continue
      }
      const visit = (el) => {
        if (/^(SCRIPT|STYLE|HEAD|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) return null
        const inputs = isButtonInput(el) || el.querySelector('input[type=submit],input[type=button],input[type=reset]')
        if (!t.pre(el.textContent || '') && !inputs) return null
        for (const child of el.children) {
          const hit = visit(child)
          if (hit) return hit
        }
        return el.tagName !== 'HTML' && matches(el, t) ? el : null
      }
      found = visit(top)
      if (found) {
        for (const s of ['input[type=submit]', 'button', 'a', 'label']) {
          const up = found.closest(s)
          if (up && (root.nodeType === 9 || root.contains(up))) return up
        }
        return found
      }
    }
    return null
  }

  // `reachable`: only scrolled away in a box that scrolls counts as visible.
  // Cypress puts what it clicks at the top, so specs see things a real click leaves lower down.
  const visible = (el, reachable) => {
    if (!el || !el.isConnected) return false
    if (el === document.body || el === document.documentElement) return true
    if (el.tagName === 'OPTION' || el.tagName === 'OPTGROUP') { const s = el.closest('select'); return !!s && visible(s, reachable) }
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.visibility === 'collapse' || style.display === 'none') return false
    for (let up = el; up; up = up.parentElement) if (getComputedStyle(up).opacity === '0') return false
    if (!el.getClientRects().length && style.display !== 'contents') return false
    const box = el.getBoundingClientRect()
    if ((box.width <= 0 || box.height <= 0) && style.display !== 'contents') {
      // A box of no size still shows children that overflow it.
      if (style.overflow === 'hidden' || ![...el.children].some((x) => visible(x, reachable))) {
        const range = document.createRange()
        range.selectNodeContents(el)
        const inner = range.getBoundingClientRect()
        if (inner.width <= 0 || inner.height <= 0 || style.overflow === 'hidden') return false
      }
    }
    // Cut off by an ancestor that clips.
    let position = style.position
    for (let up = el.parentElement; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
      if (position === 'fixed') break
      const s = getComputedStyle(up)
      if (position === 'absolute' && s.position === 'static') continue
      position = s.position
      if (!/hidden|clip|auto|scroll/.test(s.overflow + s.overflowX + s.overflowY)) continue
      const b = up.getBoundingClientRect()
      if (b.width <= 0 || b.height <= 0) return false
      if (box.width > 0 && box.height > 0 && (box.left >= b.right || box.right <= b.left || box.top >= b.bottom || box.bottom <= b.top)) {
        if (reachable === true && /auto|scroll/.test(s.overflow + s.overflowX + s.overflowY)) { position = 'fixed'; continue }
        return false
      }
    }
    return true
  }
  $.expr.pseudos.visible = (el) => visible(el)
  $.expr.pseudos.hidden = (el) => !visible(el)
  $.expr.pseudos.contains = $.expr.createPseudo((text) => { const t = tester(text); return (el) => matches(el, t) })

  // One step from the current elements to the next ones, or to a value.
  const step = (cur, s) => {
    const $c = $(cur)
    const a = (s.args || []).map(re)
    switch (s.op) {
      case 'root': return [document]
      case 'ids': return (reg.get(s.id) || []).filter((el) => el.isConnected !== false)
      case 'get': return $c.find(a[0]).toArray()
      case 'contains': { const el = containsEl(cur, a[0], a[1]); return el ? [el] : [] }
      case 'focused': { const el = document.activeElement; return el && el !== document.body ? [el] : [] }
      case 'shadow': return cur.map((el) => el.shadowRoot).filter(Boolean)
      case 'filter': case 'not': case 'find': case 'first': case 'last': case 'eq': case 'parent': case 'parents': case 'parentsUntil': case 'children':
      case 'closest': case 'next': case 'prev': case 'nextAll': case 'prevAll': case 'siblings':
        return $c[s.op](...a).toArray()
    }
    throw new Error('unknown step ' + s.op)
  }
  const describe = (els) => (els.length ? els.slice(0, 3).map((el) => (el.outerHTML || String(el)).slice(0, 200)).join(' | ') : 'nothing')

  const count = { 'have.length': (n, w) => n === w, 'have.length.at.least': (n, w) => n >= w, 'have.length.gte': (n, w) => n >= w, 'have.length.greaterThan': (n, w) => n > w, 'have.length.gt': (n, w) => n > w, 'have.length.above': (n, w) => n > w, 'have.length.at.most': (n, w) => n <= w, 'have.length.lte': (n, w) => n <= w, 'have.length.lessThan': (n, w) => n < w, 'have.length.lt': (n, w) => n < w, 'have.length.below': (n, w) => n < w }

  /** { pass, got, value? }: value replaces the subject, as have.attr does. */
  const check = (els, name, a) => {
    const $e = $(els)
    const text = () => $e.text()
    const eq = (got) => ({ pass: a.length ? String(got) === String(a[0]) : got !== undefined, got })
    if (count[name]) return { pass: count[name](els.length, Number(a[0])), got: els.length + ' elements' }
    switch (name) {
      case 'exist': return { pass: els.length > 0 && els.every((el) => el.isConnected !== false), got: els.length + ' elements' }
      case 'be.visible': return { pass: els.every((el) => visible(el, true)), all: els.every((el) => !visible(el)), got: 'visible: ' + els.map((el) => visible(el, true)) }
      case 'be.hidden': return { pass: els.every((el) => !visible(el)), got: 'visible: ' + els.map((el) => visible(el)) }
      case 'contain': case 'include': {
        const w = String(a[0]), t = tester(a[0])
        return { pass: els.some((el) => (el.textContent || '').includes(w) || norm(el.textContent || '').includes(norm(w)) || matches(el, t)), got: text().slice(0, 300) }
      }
      case 'contain.text': case 'include.text': return { pass: text().includes(String(a[0])), got: text().slice(0, 300) }
      case 'have.text': return { pass: text() === String(a[0]), got: text().slice(0, 300) }
      case 'have.value': return { pass: String($e.val()) === String(a[0]), got: $e.val() }
      case 'contain.value': return { pass: String($e.val()).includes(a[0]), got: $e.val() }
      case 'have.html': return { pass: $e.html() === a[0], got: $e.html() }
      case 'have.id': return { pass: $e.attr('id') === a[0], got: $e.attr('id') }
      case 'have.attr': {
        const got = $e.attr(a[0])
        if (a.length > 1) return { pass: got !== undefined && got === String(a[1]), got }
        return { pass: got !== undefined, got, value: got }
      }
      case 'have.prop': { const got = $e.prop(a[0]); return a.length > 1 ? { pass: got === a[1], got } : { pass: got !== undefined, got, value: got } }
      case 'have.css': {
        const got = $e.css(a[0])
        if (a.length < 2) return { pass: got !== undefined, got, value: got }
        const probe = document.createElement('div')
        probe.style.setProperty(a[0], a[1])
        document.body.append(probe)
        const wanted = getComputedStyle(probe).getPropertyValue(a[0])
        probe.remove()
        return { pass: got === a[1] || got === wanted, got }
      }
      case 'have.class': return { pass: $e.hasClass(a[0]), got: $e.attr('class') }
      case 'be.disabled': return { pass: els.some((el) => el.matches(':disabled')), got: 'disabled: ' + els.map((el) => el.matches(':disabled')) }
      case 'be.enabled': return { pass: els.some((el) => el.matches(':enabled')), got: '' }
      case 'be.checked': return { pass: els.some((el) => !!el.checked), got: 'checked: ' + els.map((el) => el.checked) }
      case 'be.selected': return { pass: els.some((el) => !!el.selected), got: '' }
      case 'be.focused': case 'have.focus': return { pass: els.some((el) => el === (el.ownerDocument || document).activeElement), got: 'focus on ' + describe([document.activeElement]) }
      case 'be.empty': return { pass: $e.is(':empty'), got: describe(els) }
      case 'have.descendants': return { pass: $e.has(a[0]).length > 0, got: describe(els) }
      case 'match': return { pass: $e.is(a[0]), got: describe(els) }
      case 'be.null': return { pass: false, got: describe(els) }
      case 'have.data': return eq($e.data(a[0]))
    }
    throw new Error("cy.should(): '" + name + "' is not a check on elements")
  }
  // Checks that say what must be true when there is no element at all.
  const countish = (name) => name.replace(/^not\./, '') === 'exist' || name.startsWith('have.length')

  /** Runs steps and checks once. */
  const once = (items) => {
    let cur = [document]
    let looked = false
    const hasCheck = (from) => items.slice(from).find((i) => i.should)
    for (let i = 0; i < items.length; i++) {
      const it = items[i]
      if (it.op === 'invoke' || it.op === 'its') {
        if (!cur.length) return { error: 'Expected to find element: ' + label(items.slice(0, i)) + ', but never found it.' }
        const $c = $(cur)
        let value = it.op === 'invoke' ? $c[it.args[0]](...it.args.slice(1)) : String(it.args[0]).split('.').reduce((v, k) => (v == null ? v : v[k]), $c)
        if (value && value.nodeType === 1) { cur = [value]; continue }
        if (value && value.jquery) { cur = value.toArray(); continue }
        if (value === undefined) return { error: `.${it.op}('${it.args[0]}') is undefined on ${describe(cur)}` }
        return { value, next: i + 1 }
      }
      if (it.op) {
        cur = step(cur, it)
        looked = true
        continue
      }
      const negated = it.should.startsWith('not.')
      const name = it.should.replace(/^not\./, '')
      if (!cur.length && !countish(it.should)) return { error: 'Expected to find element: ' + label(items.slice(0, i)) + ', but never found it.' }
      const r = check(cur, name, (it.args || []).map(re))
      const pass = negated ? (r.all !== undefined ? r.all : !r.pass) : r.pass
      if (!pass) return { error: `${label(items.slice(0, i))}: expected to ${it.should} ${(it.args || []).map((v) => (v && v.__re ? '/' + v.__re[0] + '/' : JSON.stringify(v))).join(', ')} -- got ${JSON.stringify(r.got)}` }
      if (!negated && 'value' in r) return { value: r.value, next: i + 1 }
      looked = false
    }
    if (looked && !cur.length && !hasCheck(0)) return { error: 'Expected to find element: ' + label(items) + ', but never found it.' }
    return { id: keep(cur), count: cur.length, next: items.length }
  }
  const label = (items) => items.filter((i) => i.op && i.op !== 'root').map((i) => `${i.op}(${(i.args || []).filter((v) => v !== null && v !== undefined).map((v) => (v && v.__re ? '/' + v.__re[0] + '/' : v)).join(', ')})`).join('.') || 'the page'

  /** The same, again on every frame until it passes or `ms` are up. */
  const poll = async (items, ms) => {
    const end = performance.now() + ms
    for (;;) {
      let r
      try { r = once(items) } catch (e) { return { fatal: String(e.message || e) } }
      if (!r.error || performance.now() > end) return r
      await new Promise((resolve) => { const t = setTimeout(resolve, 50); requestAnimationFrame(() => { clearTimeout(t); resolve() }) })
    }
  }

  const at = (el, where) => {
    const b = el.getBoundingClientRect()
    if (Array.isArray(where)) return [where[0], where[1]]
    const w = where || 'center'
    const x = /left/i.test(w) ? 1 : /right/i.test(w) ? b.width - 1 : b.width / 2
    const y = /top/i.test(w) ? 1 : /bottom/i.test(w) ? b.height - 1 : b.height / 2
    return [x, y]
  }
  const trigger = (el, type, where, options) => {
    const page = el === window || el === document
    const view = page ? window : el.ownerDocument.defaultView
    const b = page ? { left: 0, top: 0 } : el.getBoundingClientRect()
    const [x, y] = page ? [0, 0] : at(el, where)
    const init = { bubbles: true, cancelable: true, composed: true, view, clientX: b.left + x, clientY: b.top + y, ...options }
    const Type = /^pointer/.test(type) ? view.PointerEvent : /^(mouse|click|dblclick|contextmenu)/.test(type) ? view.MouseEvent : /^drag|^drop/.test(type) ? view.DragEvent : /^key/.test(type) ? view.KeyboardEvent : /^wheel/.test(type) ? view.WheelEvent : /^(focus|blur)/.test(type) ? view.FocusEvent : view.Event
    if (Type === view.DragEvent && !init.dataTransfer) init.dataTransfer = window.__cyDrag = type === 'dragstart' ? new DataTransfer() : window.__cyDrag || new DataTransfer()
    const event = new Type(type, init)
    for (const [k, v] of Object.entries(options || {})) if (event[k] !== v) try { Object.defineProperty(event, k, { value: v }) } catch {}
    el.dispatchEvent(event)
  }
  /** What Cypress does for { force: true }: the events, wherever the element is. */
  const forceClick = (el, where, options) => {
    trigger(el, 'pointerdown', where, { button: 0, pointerType: 'mouse', isPrimary: true, ...options })
    trigger(el, 'mousedown', where, { button: 0, ...options })
    if (el.isConnected) (el.closest('a[href],button,input,select,textarea,[tabindex],[contenteditable]') || document.body).focus?.({ preventScroll: true })
    trigger(el, 'pointerup', where, { button: 0, pointerType: 'mouse', isPrimary: true, ...options })
    trigger(el, 'mouseup', where, { button: 0, ...options })
    trigger(el, 'click', where, { button: 0, detail: 1, ...options })
  }

  return {
    $, reg, keep, check, once, poll, at, trigger, forceClick, visible,
    els: (id) => $(reg.get(id) || []),
    el: (id, i) => (reg.get(id) || [])[i || 0],
    caretToEnd: (el) => {
      if (el.isContentEditable) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return }
      try { if (el.selectionStart === el.selectionEnd) el.setSelectionRange(el.value.length, el.value.length) } catch {}
    },
    optionIndex: (el, wanted) => {
      if (typeof wanted === 'number') return wanted
      const o = [...el.options]
      const i = o.findIndex((x) => x.value === String(wanted))
      return i >= 0 ? i : o.findIndex((x) => norm(x.text) === norm(wanted))
    },
  }
})()
