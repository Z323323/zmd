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
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import { Markdown } from '@tiptap/markdown'
import { common, createLowlight } from 'lowlight'

const lowlight = createLowlight(common)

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
      underline: false,
      link: { openOnClick: false, autolink: true, linkOnPaste: true },
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false } }),
    Image.configure({ inline: false, allowBase64: true }),
    Placeholder.configure({ placeholder: 'Scrivi qualcosa…' }),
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
      if (!/(^|\n)\s{0,3}(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|\|)|\*\*|__|\[[^\]]*\]\(/.test(text)) return false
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

// ---------- stato documento ----------
let baseline = ''
let dirty = false
let source = false
let timer = null
const sourceEl = document.getElementById('source')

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
  const d = currentMarkdown() !== baseline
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
    }
    dirty = false
    window.scrollTo(0, 0)
    if (!source) editor.commands.focus('start')
    return true
  },
  getMarkdown() {
    let md = currentMarkdown()
    if (md && !md.endsWith('\n')) md += '\n'
    return md
  },
  markSaved() {
    baseline = currentMarkdown()
    dirty = false
    return true
  },
  setTheme(t) { document.documentElement.dataset.theme = t; return true },
  setFont(f) { document.documentElement.dataset.font = f; return true },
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
      if (wasBaseline) { source = false; baseline = currentMarkdown() }
      source = false
      document.body.classList.remove('source')
      editor.commands.focus()
    }
    checkDirty()
    return source
  },
  focus() { source ? sourceEl.focus() : editor.commands.focus(); return true },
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

post({ type: 'ready' })
