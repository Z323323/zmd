// Nodi e sintassi GFM aggiuntivi: blocchi di codice con anteprima
// (```math, ```mermaid, $$…$$), blocchi HTML, formule inline, definizioni
// di riferimento conservate come testo.

import { Node, Extension, mergeAttributes, markInputRule } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import Code from '@tiptap/extension-code'
import { renderPreview, renderMath, whenVisible } from './render.js'
import { hooks, isEscaped } from './util.js'

// ---------- vista con anteprima, condivisa da codice e HTML ----------
// chiave del plugin delle decorazioni (impostata da live.js, evita import circolari)
export const decoKeyRef = { key: null }

function previewKind(node) {
  if (node.type.name === 'htmlBlock') return 'html'
  const lang = (node.attrs.language || '').toLowerCase()
  return lang === 'math' ? 'math' : lang === 'mermaid' ? 'mermaid' : null
}

function blockView({ node, view, getPos, decorations }) {
  const dom = document.createElement('div')
  dom.className = 'zblock'
  const label = document.createElement('span')
  label.className = 'zlabel'
  label.contentEditable = 'false'
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  pre.append(code)
  const preview = document.createElement('div')
  preview.className = 'zpreview'
  preview.contentEditable = 'false'
  dom.append(label, pre, preview)

  let current = node
  let lastSrc = null
  let lastKind = null
  let details = null

  function sync(n, decos) {
    current = n
    const kind = previewKind(n)
    const active = decos.some((d) => d.spec && d.spec.zActive)
    dom.classList.toggle('active', active)
    dom.dataset.type = n.type.name
    if (kind) dom.dataset.preview = kind
    else delete dom.dataset.preview
    const lang = n.attrs.language || ''
    label.textContent = n.type.name === 'htmlBlock' ? 'html' : (n.attrs.fence === '$$' ? 'math' : lang)
    code.className = lang ? 'language-' + lang : ''
    if (kind) {
      const src = n.textContent
      if (src !== lastSrc || kind !== lastKind) {
        lastSrc = src
        lastKind = kind
        renderPreview(kind, src, preview)
      }
    } else if (lastKind) {
      preview.textContent = ''
      lastKind = lastSrc = null
    }
    const d = decos.find((x) => x.spec && x.spec.zDetails)
    details = d ? d.spec.zDetails : null
    const el = details && preview.querySelector('details')
    if (el && el.open !== details.open) el.open = details.open
  }
  sync(node, decorations)

  // apertura/chiusura di <details>: la ricorda il plugin delle decorazioni
  preview.addEventListener('toggle', (e) => {
    if (!details || e.target.tagName !== 'DETAILS' || e.target.open === details.open) return
    view.dispatch(view.state.tr.setMeta(decoKeyRef.key, { details: details.pos, open: e.target.open }))
  }, true)

  dom.addEventListener('zmd-rerender', () => { lastSrc = null; sync(current, []) })

  // clic sull'anteprima → cursore dentro il sorgente
  preview.addEventListener('mousedown', (e) => {
    const a = e.target.closest && e.target.closest('a[href]')
    if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); hooks.openLink(a.getAttribute('href')); return }
    if (e.target.closest && e.target.closest('summary')) return
    e.preventDefault()
    const pos = getPos()
    if (typeof pos !== 'number') return
    const end = pos + 1 + current.content.size
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)))
    view.focus()
  })

  return {
    dom,
    contentDOM: code,
    update(n, decos) {
      if (n.type !== node.type) return false
      sync(n, decos)
      return true
    },
    ignoreMutation(m) {
      if (m.type === 'selection') return false
      return !code.contains(m.target) || (m.target === code && m.type === 'attributes')
    },
    stopEvent(e) {
      return preview.contains(e.target) || label.contains(e.target)
    },
  }
}

// ---------- blocco di codice ----------
// Non parte più scrivendo ``` (si crea con Invio, vedi blocks.js); conserva
// il tipo di recinzione ($$ o ~~~) per salvare il file com'era.
function fenceFor(text, ch) {
  let n = 3
  const runs = text.match(new RegExp(`${ch === '`' ? '`' : '~'}{3,}`, 'g')) || []
  for (const r of runs) n = Math.max(n, r.length + 1)
  return ch.repeat(n)
}

export const CodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      fence: { default: null, rendered: false },
    }
  },
  addInputRules() { return [] },
  addNodeView() { return blockView },
  parseMarkdown: (token, helpers) => {
    const raw = token.raw || ''
    const indented = token.codeBlockStyle === 'indented'
    if (!indented && !/^\s*(```|~~~)/.test(raw)) return []
    const lang = (token.lang || '').trim().split(/\s+/)[0] || null
    return helpers.createNode(
      'codeBlock',
      { language: lang, fence: /^\s*~/.test(raw) ? '~' : null },
      token.text ? [helpers.createTextNode(token.text)] : [],
    )
  },
  renderMarkdown: (node) => {
    const text = (node.content || []).map((c) => c.text || '').join('')
    const lang = node.attrs?.language || ''
    if (node.attrs?.fence === '$$') return `$$\n${text}\n$$`
    const f = fenceFor(text, node.attrs?.fence === '~' ? '~' : '`')
    return `${f}${lang}\n${text}\n${f}`
  },
})

// $$ … $$ su più righe (o su una) → codeBlock "math" che si salva come $$
export const MathBlockSyntax = Extension.create({
  name: 'mathBlockSyntax',
  markdownTokenName: 'mathBlock',
  markdownTokenizer: {
    name: 'mathBlock',
    level: 'block',
    // cerca solo fino alla prossima riga vuota: marked chiama start() per ogni
    // paragrafo e cercare in tutto il resto del file costerebbe O(n²)
    start: (src) => {
      const stop = src.indexOf('\n\n')
      const m = (stop < 0 ? src : src.slice(0, stop)).match(/(^|\n) {0,3}\$\$/)
      return m ? m.index + m[1].length : -1
    },
    tokenize: (src) => {
      const m = src.match(/^ {0,3}\$\$([^\n]*?)\$\$[ \t]*(?:\n|$)/) ||
        src.match(/^ {0,3}\$\$[ \t]*([^\n]*)\n([\s\S]*?)\n? {0,3}\$\$[ \t]*(?:\n|$)/)
      if (!m) return undefined
      const latex = m.length === 3 ? (m[1] ? m[1] + '\n' : '') + m[2] : m[1].trim()
      return { type: 'mathBlock', raw: m[0], latex }
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode(
    'codeBlock', { language: 'math', fence: '$$' },
    token.latex ? [helpers.createTextNode(token.latex)] : [],
  ),
})

// ---------- blocco HTML (come GitHub: si vede renderizzato) ----------
export const HtmlBlock = Node.create({
  name: 'htmlBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  markdownTokenName: 'html',
  parseHTML() { return [{ tag: 'div[data-type="html-block"]', preserveWhitespace: 'full' }] },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'html-block' }), ['pre', ['code', 0]]]
  },
  addNodeView() { return blockView },
  parseMarkdown: (token, helpers) => {
    if (token.block === false) return []
    const text = (token.raw || token.text || '').replace(/\n+$/, '')
    if (!text.trim()) return []
    return helpers.createNode('htmlBlock', null, [helpers.createTextNode(text)])
  },
  renderMarkdown: (node) => (node.content || []).map((c) => c.text || '').join(''),
})

// ---------- formula inline: $…$, $$…$$ e $`…`$ ----------
// Regole di GitHub: dopo il $ di apertura niente spazio, prima di quello di
// chiusura niente spazio, e dopo la chiusura niente cifra.
export function matchInlineMath(text, from = 0) {
  const out = []
  for (let i = from; i < text.length; i++) {
    if (text[i] !== '$' || isEscaped(text, i)) continue
    // $`…`$
    if (text[i + 1] === '`') {
      const end = text.indexOf('`$', i + 2)
      if (end > i + 2 && !text.slice(i + 2, end).includes('\n')) {
        out.push({ from: i, to: end + 2, latex: text.slice(i + 2, end), form: 'code' })
        i = end + 1
        continue
      }
    }
    const display = text[i + 1] === '$'
    const open = display ? 2 : 1
    const start = i + open
    if (start >= text.length || /\s/.test(text[start]) || text[start] === '$') continue
    let j = start
    let found = -1
    for (; j < text.length; j++) {
      const c = text[j]
      if (c === '\n' || c === '\ufffc') break
      if (c === '\\') { j++; continue }
      if (c === '$') {
        if (display) { if (text[j + 1] === '$') { found = j; break } continue }
        found = j
        break
      }
    }
    if (found < 0) continue
    if (/\s/.test(text[found - 1])) continue
    const after = text[found + open]
    if (!display && after !== undefined && /[0-9]/.test(after)) continue
    out.push({ from: i, to: found + open, latex: text.slice(start, found), form: display ? 'display' : 'inline' })
    i = found + open - 1
  }
  return out
}

export const MathInline = Node.create({
  name: 'mathInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      latex: { default: '', parseHTML: (el) => el.getAttribute('data-latex'), renderHTML: (a) => ({ 'data-latex': a.latex }) },
      form: { default: 'inline', parseHTML: (el) => el.getAttribute('data-form'), renderHTML: (a) => ({ 'data-form': a.form }) },
    }
  },
  parseHTML() { return [{ tag: 'span[data-type="math-inline"]' }] },
  renderHTML({ HTMLAttributes }) { return ['span', mergeAttributes(HTMLAttributes, { 'data-type': 'math-inline' })] },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span')
      dom.className = 'zmath-inline'
      dom.contentEditable = 'false'
      let latex = null, form = null
      const draw = (n) => {
        if (n.attrs.latex === latex && n.attrs.form === form) return
        latex = n.attrs.latex
        form = n.attrs.form
        dom.classList.toggle('display', form === 'display')
        // KaTeX solo quando la formula sta per entrare nello schermo
        whenVisible(dom, () => { dom.innerHTML = renderMath(latex, form === 'display') }, latex)
      }
      draw(node)
      return {
        dom,
        update(n) { if (n.type !== node.type) return false; draw(n); return true },
        ignoreMutation: () => true,
      }
    }
  },
  markdownTokenizer: {
    name: 'mathInline',
    level: 'inline',
    start: (src) => {
      for (let i = src.indexOf('$'); i >= 0; i = src.indexOf('$', i + 1)) if (!isEscaped(src, i)) return i
      return -1
    },
    tokenize: (src) => {
      if (src[0] !== '$') return undefined
      const m = matchInlineMath(src.split('\n', 1)[0])[0]
      if (!m || m.from !== 0) return undefined
      return { type: 'mathInline', raw: src.slice(0, m.to), latex: m.latex, form: m.form }
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode('mathInline', { latex: token.latex, form: token.form }),
  renderMarkdown: (node) => mathSource(node.attrs?.latex || '', node.attrs?.form),
})

export function mathSource(latex, form) {
  if (form === 'code') return `$\`${latex}\`$`
  if (form === 'display') return `$$${latex}$$`
  return `$${latex}$`
}

// ---------- definizioni di riferimento [x]: url, [^1]: nota ----------
// marked le consuma senza produrre nulla: così andrebbero perse al salvataggio.
export const ReferenceDefs = Extension.create({
  name: 'referenceDefs',
  markdownTokenName: 'def',
  parseMarkdown: (token, helpers) => {
    const text = (token.raw || '').replace(/\n+$/, '')
    return text ? helpers.createNode('paragraph', null, [helpers.createTextNode(text)]) : []
  },
})

// ---------- codice inline: `x` ma non \`x` ----------
export const InlineCode = Code.extend({
  addInputRules() {
    return [markInputRule({
      type: this.type,
      find: (text) => {
        const m = /`([^`]+)`(?!`)$/.exec(text)
        if (!m) return null
        if (m.index > 0 && text[m.index - 1] === '`') return null
        if (isEscaped(text, m.index)) return null
        return { index: m.index, text: m[0], replaceWith: m[1] }
      },
    })]
  },
})
