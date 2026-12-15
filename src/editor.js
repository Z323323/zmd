// zmd — editor Markdown WYSIWYG (TipTap/ProseMirror) dentro una WebView GTK.
// Comunica con zmd.py tramite window.webkit.messageHandlers.zmd (JS → Python)
// e window.zmd.* (Python → JS).

import { Editor, Extension } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import { TableKit } from '@tiptap/extension-table'
import Image from '@tiptap/extension-image'
import { Placeholder } from '@tiptap/extensions'
import BubbleMenu from '@tiptap/extension-bubble-menu'
import { Markdown } from '@tiptap/markdown'
import { common, createLowlight } from 'lowlight'
import latex from 'highlight.js/lib/languages/latex'
import { CodeBlock, MathBlockSyntax, HtmlBlock, MathInline, ReferenceDefs, InlineCode } from './gfm/nodes.js'
import { LiveMarkdown } from './gfm/live.js'
import { patchMarkdown } from './gfm/markdown-io.js'
import { hooks, loadScript } from './gfm/util.js'
import { rerenderThemed, renderAll } from './gfm/render.js'
import { setupCaret, updateCaret } from './caret.js'
import { TextSelection } from '@tiptap/pm/state'

const lowlight = createLowlight(common)
lowlight.register({ latex })
lowlight.registerAlias({ latex: ['math', 'tex'] })
// Gli altri ~150 linguaggi di highlight.js stanno in vendor/hljs-all.js,
// caricato solo la prima volta che un blocco usa un linguaggio non incluso.
let allLanguages = null
function loadAllLanguages() {
  allLanguages ||= loadScript('vendor/hljs-all.js').then(() => {
    const all = window.zmdHljsAll || {}
    const missing = {}
    for (const name in all) if (!lowlight.registered(name)) missing[name] = all[name]
    lowlight.register(missing)
    // ricolora i blocchi interessati (passo senza modifiche reali)
    const tr = editor.state.tr
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'codeBlock' && node.attrs.language && lowlight.registered(node.attrs.language)) {
        tr.setNodeMarkup(pos, undefined, node.attrs)
      }
      return !node.isTextblock
    })
    if (tr.docChanged) editor.view.dispatch(tr.setMeta('addToHistory', false).setMeta('preventUpdate', true))
  }).catch((e) => console.error(e))
}
// Come GitHub: senza linguaggio (o con uno sconosciuto) niente colori a caso.
const plainLowlight = {
  highlight: (lang, code) => lowlight.highlight(lang, code),
  highlightAuto: (code) => ({ type: 'root', children: [{ type: 'text', value: code }], data: {} }),
  listLanguages: () => lowlight.listLanguages(),
  registered: (lang) => {
    if (lowlight.registered(lang)) return true
    if (lang && !allLanguages) setTimeout(loadAllLanguages)
    return false
  },
}

function post(msg) {
  try { window.webkit.messageHandlers.zmd.postMessage(JSON.stringify(msg)) }
  catch (e) { console.log('zmd →', msg) }
}

// ---------- bubble menu (formattazione sulla selezione) ----------
const bubble = document.getElementById('bubble')
const linkBox = document.getElementById('linkbox')
const linkInput = linkBox.querySelector('input')

// ---------- scorciatoie extra ----------
const Shortcuts = Extension.create({
  name: 'zmdShortcuts',
  addKeyboardShortcuts() {
    return {
      'Mod-k': () => { openLinkBox(); return true },
    }
  },
})

const editor = new Editor({
  element: document.getElementById('editor'),
  extensions: [
    StarterKit.configure({
      codeBlock: false,
      code: false,
      underline: false,
      link: { openOnClick: false, autolink: true, linkOnPaste: true },
    }),
    CodeBlock.configure({ lowlight: plainLowlight, defaultLanguage: null }),
    InlineCode,
    MathBlockSyntax,
    HtmlBlock,
    MathInline,
    ReferenceDefs,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    Image.configure({ inline: true, allowBase64: true }),
    Placeholder.configure({ placeholder: 'Write something…' }),
    Markdown.configure({ indentation: { style: 'space', size: 2 } }),
    BubbleMenu.configure({
      element: bubble,
      shouldShow: ({ editor, state }) => {
        if (source) return false
        const { empty } = state.selection
        if (empty) return false
        if (editor.isActive('codeBlock') || editor.isActive('image')) return false
        return true
      },
    }),
    Shortcuts,
    LiveMarkdown,
  ],
  content: '',
  contentType: 'markdown',
  autofocus: true,
  editorProps: {
    handlePaste(view, event) {
      const cb = event.clipboardData
      if (!cb) return false
      const html = cb.getData('text/html')
      const text = cb.getData('text/plain')
      if (html || !text) return false
      if (editor.isActive('codeBlock')) return false
      if (!/(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|~~~|\$\$|<|\|)|\*\*|__|~~|\$[^\s$]|\[[^\]]*\]\(/.test(text)) return false
      editor.commands.insertContent(text, { contentType: 'markdown' })
      return true
    },
    handleClickOn(view, pos, node, nodePos, event) {
      const a = event.target.closest && event.target.closest('a[href]')
      if (a && (event.ctrlKey || event.metaKey)) {
        post({ type: 'open-link', href: a.getAttribute('href') })
        return true
      }
      return false
    },
  },
})

patchMarkdown(editor)

// ProseMirror, su WebKit (che considera Safari), ignora Invio se arriva entro
// 200 ms dalla fine di una composizione (pensato per gli IME giapponesi).
// In WebKitGTK con IBus anche caratteri come "#" con AltGr passano da una
// composizione: Invio finiva al browser, che duplicava il titolo o perdeva
// l'a capo. Qui lo si esegue comunque con i comandi dell'editor.
// Solo su Linux: sul Safari vero (macOS) quel ritardo serve davvero agli IME.
const isMac = /Mac/.test(navigator.platform)
if (!isMac) document.getElementById('editor').addEventListener('keydown', (e) => {
  const view = editor.view
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.ctrlKey || e.altKey || e.metaKey) return
  if (!view.hasFocus() || !(view.input && view.input.compositionEndedAt > Date.now() - 200)) return
  e.preventDefault()
  view.domObserver.forceFlush()
  editor.commands.keyboardShortcut(e.shiftKey ? 'Shift-Enter' : 'Enter')
}, true)
hooks.openLink = (href) => post({ type: 'open-link', href })

// ---------- stato documento ----------
let baseline = ''
let baselineDoc = null // documento salvato: confronto diretto, senza serializzare
let dirty = false
let source = false
let timer = null
const sourceEl = document.getElementById('source')

// cursore alto quanto il carattere, non quanto la riga (vedi caret.js)
setupCaret({
  prose: editor.view.dom,
  source: sourceEl,
  allowed: () => editor.state.selection instanceof TextSelection && editor.state.selection.empty,
})
editor.on('transaction', updateCaret)

// Il serializzatore lascia a volte 2+ righe vuote (es. attorno alle tabelle):
// le riduce a una, senza toccare il contenuto dei blocchi di codice.
function tidy(md) {
  const out = []
  let fence = null, blank = 0
  for (const line of md.split('\n')) {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fence) {
      out.push(line)
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.trim().slice(m[1].length).trim()) fence = null
      continue
    }
    if (m) fence = m[1]
    if (line.trim() === '') { if (++blank > 1) continue } else blank = 0
    out.push(line)
  }
  return out.join('\n').replace(/^\n+/, '')
}

function currentMarkdown() {
  return source ? sourceEl.value : tidy(editor.getMarkdown())
}

function checkDirty() {
  const d = (!source && baselineDoc) ? !editor.state.doc.eq(baselineDoc) : currentMarkdown() !== baseline
  if (d !== dirty) { dirty = d; post({ type: 'dirty', value: d }) }
}
function scheduleCheck() {
  clearTimeout(timer)
  timer = setTimeout(checkDirty, 120)
}

editor.on('update', scheduleCheck)
sourceEl.addEventListener('input', scheduleCheck)

// ---------- bubble menu: azioni ----------
const actions = {
  bold: () => editor.chain().focus().toggleBold().run(),
  italic: () => editor.chain().focus().toggleItalic().run(),
  strike: () => editor.chain().focus().toggleStrike().run(),
  code: () => editor.chain().focus().toggleCode().run(),
  h1: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
  h2: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
  h3: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
  quote: () => editor.chain().focus().toggleBlockquote().run(),
  link: () => openLinkBox(),
}
bubble.addEventListener('mousedown', (e) => e.preventDefault())
bubble.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-a]')
  if (b) actions[b.dataset.a]()
})

function refreshBubble() {
  for (const b of bubble.querySelectorAll('button[data-a]')) {
    const a = b.dataset.a
    let on = false
    if (a === 'h1') on = editor.isActive('heading', { level: 1 })
    else if (a === 'h2') on = editor.isActive('heading', { level: 2 })
    else if (a === 'h3') on = editor.isActive('heading', { level: 3 })
    else if (a === 'quote') on = editor.isActive('blockquote')
    else on = editor.isActive(a)
    b.classList.toggle('on', on)
  }
}
editor.on('selectionUpdate', refreshBubble)
editor.on('transaction', refreshBubble)

function openLinkBox() {
  if (source) return
  const { from, to } = editor.state.selection
  const coords = editor.view.coordsAtPos(from)
  const end = editor.view.coordsAtPos(to)
  linkInput.value = editor.getAttributes('link').href || ''
  linkBox.style.display = 'flex'
  const w = linkBox.offsetWidth
  const x = Math.max(8, Math.min(window.innerWidth - w - 8, (coords.left + end.right) / 2 - w / 2))
  linkBox.style.left = x + 'px'
  linkBox.style.top = (end.bottom + window.scrollY + 8) + 'px'
  linkInput.focus()
  linkInput.select()
}
function closeLinkBox(apply) {
  if (apply) {
    const href = linkInput.value.trim()
    const chain = editor.chain().focus().extendMarkRange('link')
    if (href) chain.setLink({ href }).run()
    else chain.unsetLink().run()
  } else {
    editor.commands.focus()
  }
  linkBox.style.display = 'none'
}
linkInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); closeLinkBox(true) }
  if (e.key === 'Escape') { e.preventDefault(); closeLinkBox(false) }
})
linkInput.addEventListener('blur', () => { if (linkBox.style.display !== 'none') closeLinkBox(true) })

// ---------- API per Python ----------
window.zmd = {
  setMarkdown(md, baseDir) {
    const base = document.getElementById('base')
    base.href = baseDir ? 'file://' + encodeURI(baseDir.replace(/\/?$/, '/')) : document.baseURI
    if (source) { sourceEl.value = md; baseline = md }
    else {
      editor.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
      baseline = currentMarkdown()
      baselineDoc = editor.state.doc
    }
    dirty = false
    window.scrollTo(0, 0)
    if (!source) editor.commands.focus('start')
    reveal()
    return true
  },
  getMarkdown() {
    let md = currentMarkdown()
    if (md && !md.endsWith('\n')) md += '\n'
    return md
  },
  markSaved() {
    baseline = currentMarkdown()
    baselineDoc = source ? null : editor.state.doc
    dirty = false
    return true
  },
  setTheme(t) {
    if (document.documentElement.dataset.theme !== t) {
      document.documentElement.dataset.theme = t
      rerenderThemed()
    }
    return true
  },
  setFont(f) { document.documentElement.dataset.font = f; updateCaret(); return true },
  setSource(on) {
    if (on === source) return source
    if (on) {
      const md = currentMarkdown()
      const wasBaseline = md === baseline
      sourceEl.value = md
      if (wasBaseline) baseline = md
      source = true
      document.body.classList.add('source')
      sourceEl.focus()
      sourceEl.setSelectionRange(0, 0)
    } else {
      const md = sourceEl.value
      const wasBaseline = md === baseline
      editor.commands.setContent(md, { contentType: 'markdown', emitUpdate: false })
      if (wasBaseline) { source = false; baseline = currentMarkdown(); baselineDoc = editor.state.doc }
      source = false
      document.body.classList.remove('source')
      editor.commands.focus()
    }
    checkDirty()
    return source
  },
  focus() { source ? sourceEl.focus() : editor.commands.focus(); return true },
  // Inerzia del touchpad che WebKitGTK annulla (vedi FlingFix in zmd.py): stessa
  // curva di ScrollAnimationKinetic, posizione = inizio + v/4·(1 − e^(−4t))
  // prima di stampare: formule e diagrammi fuori dallo schermo non sono ancora disegnati
  async renderAll() { await renderAll(); return true },
  fling(v) { startFling(v); return true },
  stopFling() { stopFling(); return true },
  undo() { source ? document.execCommand('undo') : editor.commands.undo(); return true },
  redo() { source ? document.execCommand('redo') : editor.commands.redo(); return true },
}

let flingFrame = 0
function stopFling() {
  if (flingFrame) cancelAnimationFrame(flingFrame)
  flingFrame = 0
}
function startFling(v) {
  stopFling()
  const friction = 4
  const y0 = scrollY
  let t0 = null, last = y0
  const step = (now) => {
    if (t0 === null) t0 = now
    const t = (now - t0) / 1000
    const decay = Math.exp(-friction * t)
    const max = document.scrollingElement.scrollHeight - innerHeight
    const y = Math.min(max, Math.max(0, y0 + v / friction * (1 - decay)))
    scrollTo(scrollX, y)
    const ended = Math.abs(v * decay) < 1 || (t > 0 && Math.abs(y - last) < 0.5) || (v < 0 ? y <= 0 : y >= max)
    last = y
    flingFrame = ended ? 0 : requestAnimationFrame(step)
  }
  flingFrame = requestAnimationFrame(step)
}
for (const ev of ['mousedown', 'keydown', 'touchstart']) addEventListener(ev, stopFling, { capture: true, passive: true })

// Su macOS i suggerimenti mostrano ⌘ ⌥ ⇧ invece di Ctrl/Alt/Shift
if (isMac) {
  for (const b of document.querySelectorAll('#bubble [title]')) {
    b.title = b.title.replace('Ctrl+', '⌘').replace('Alt+', '⌥').replace('Shift+', '⇧')
  }
}

// Tab nel sorgente inserisce spazi
sourceEl.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && !e.ctrlKey) {
    e.preventDefault()
    const s = sourceEl.selectionStart, t = sourceEl.selectionEnd
    sourceEl.setRangeText('  ', s, t, 'end')
    scheduleCheck()
  }
})

// Click sul margine vuoto in fondo → cursore alla fine
document.getElementById('page').addEventListener('mousedown', (e) => {
  if (e.target.id === 'page' && !source) {
    e.preventDefault()
    editor.commands.focus('end')
  }
})

// Mostra la pagina al primo documento caricato (o subito dopo, se la finestra è vuota)
function reveal() {
  if (!document.documentElement.classList.contains('zloading')) return
  requestAnimationFrame(() => document.documentElement.classList.remove('zloading'))
}
post({ type: 'ready' })
setTimeout(reveal, 250)
