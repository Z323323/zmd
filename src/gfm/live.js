// Rendering "mentre scrivi" in stile GitHub.
//
// 1. Conversioni: guardano il documento dopo ogni modifica (appendTransaction),
//    non i tasti. Così funzionano con qualunque metodo di input (IBus,
//    AltGr, tasti morti…), dove le input rule di ProseMirror non partono.
// 2. Decorazioni: escape (\#), entità (&copy;), emoji (:smile:), note
//    ([^1]), alert (> [!NOTE]), HTML inline (<kbd>, <sub>…) restano testo nel
//    documento, quindi il file si salva identico, ma si vedono renderizzati.
//    Vicino al cursore torna visibile la sintassi.

import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, NodeSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { findWrapping } from '@tiptap/pm/transform'
import { sinkListItem } from '@tiptap/pm/schema-list'
import emoji from './emoji-data.js'
import { codeRanges, overlaps, isEscaped, decodeEntity, sanitizeHTML, hooks } from './util.js'
import { matchInlineMath, mathSource, decoKeyRef } from './nodes.js'

const WS = /[  ]/
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})[  ]*([^\s`]*)[  ]*$/
const TABLE_SEP = /^ {0,3}\|?[  ]*:?-+:?[  ]*(\|[  ]*:?-+:?[  ]*)*\|?[  ]*$/
const HEADING = /^ {0,3}(#{1,6})(?:[  ]+|$)/

// transazioni da non toccare: caricamento, annulla/ripeti, incolla
function isUserEdit(tr) {
  if (tr.getMeta('preventUpdate') || tr.getMeta('history$') || tr.getMeta('zmd')) return false
  const ui = tr.getMeta('uiEvent')
  return ui !== 'paste' && ui !== 'drop'
}

// La transazione ha inserito proprio il testo `text` subito prima di `pos`?
function insertedBefore(tr, pos) {
  if (tr.steps.length !== 1) return null
  const step = tr.steps[0]
  if (!step.slice || step.slice.content.childCount !== 1) return null
  const node = step.slice.content.firstChild
  if (!node.isText) return null
  const end = tr.mapping.map(step.to)
  // lo step inserisce a [from, to); dopo la mappatura il testo finisce a `end`
  if (end !== pos) return null
  return node.text
}

// ---------- tabelle ----------
export function splitRow(text) {
  if (!text.includes('|')) return null
  const cuts = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue }
    if (text[i] === '|') cuts.push(i)
  }
  if (!cuts.length) return null
  let start = 0, end = text.length
  const t = text.trimEnd(), lead = text.length - text.trimStart().length
  if (cuts[0] === lead) { start = lead + 1; cuts.shift() }
  if (cuts.length && cuts[cuts.length - 1] === t.length - 1) { end = t.length - 1; cuts.pop() }
  const cells = []
  let from = start
  for (const c of [...cuts, end]) {
    let a = from, b = c
    while (a < b && /\s/.test(text[a])) a++
    while (b > a && /\s/.test(text[b - 1])) b--
    cells.push([a, b])
    from = c + 1
  }
  return cells
}

function sepAligns(text) {
  return (splitRow(text) || [[0, text.length]]).map(([a, b]) => {
    const s = text.slice(a, b)
    const l = s.startsWith(':'), r = s.endsWith(':')
    return l && r ? 'center' : r ? 'right' : l ? 'left' : null
  })
}

function rowNode(schema, para, text, cellType, aligns, count) {
  const { tableRow, paragraph } = schema.nodes
  const cells = text == null ? [] : splitRow(text) || []
  const out = []
  for (let i = 0; i < count; i++) {
    const c = cells[i]
    const content = c ? para.content.cut(c[0], c[1]) : null
    out.push(cellType.create(aligns[i] ? { align: aligns[i] } : null, paragraph.create(null, content)))
  }
  return tableRow.create(null, out)
}

// Intestazione (figlio sepIndex-1) + riga |---| (figlio sepIndex) del
// contenitore a profondità `depth` → tabella. Le righe con | che seguono
// diventano il corpo. Con `onEnter` il paragrafo vuoto appena creato da
// Invio viene assorbito e il cursore va nella prima cella del corpo.
function makeTable(state, tr, $pos, depth, sepIndex, onEnter) {
  const { schema } = state
  if (!schema.nodes.table || sepIndex < 1) return false
  const container = $pos.node(depth)
  const sep = container.child(sepIndex), head = container.child(sepIndex - 1)
  if (sep.type.name !== 'paragraph' || head.type.name !== 'paragraph') return false
  const sepText = sep.textContent
  if (!TABLE_SEP.test(sepText) || !sepText.includes('-') || !sepText.includes('|')) return false
  const cells = splitRow(head.textContent)
  const aligns = sepAligns(sepText)
  if (!cells || cells.length !== aligns.length) return false
  const { table, tableHeader, tableCell } = schema.nodes
  const n = aligns.length
  const rows = [rowNode(schema, head, head.textContent, tableHeader, aligns, n)]
  let last = sepIndex
  let i = sepIndex + 1
  if (onEnter && i < container.childCount && container.child(i).content.size === 0) { last = i; i++ }
  for (; i < container.childCount; i++) {
    const p = container.child(i)
    if (p.type.name !== 'paragraph' || !splitRow(p.textContent)) break
    rows.push(rowNode(schema, p, p.textContent, tableCell, aligns, n))
    last = i
  }
  const body = rows.length > 1
  if (!body) rows.push(rowNode(schema, head, null, tableCell, aligns, n))
  const start = $pos.posAtIndex(sepIndex - 1, depth)
  const end = $pos.posAtIndex(last + 1, depth)
  tr.replaceWith(start, end, table.create(null, rows))
  if (onEnter) tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1 + rows[0].nodeSize + 3)))
  return true
}

// Il cursore ha lasciato un paragrafo: la sintassi a blocco completata
// senza Invio (riga |---| inserita sotto un'intestazione, ---, $$x$$,
// "## titolo" rimasto testo) si converte ora.
function onLeave(state, tr, pos) {
  const $p = state.doc.resolve(pos)
  const para = $p.parent
  if (para.type.name !== 'paragraph' || !para.content.size) return false
  const { schema } = state
  const text = para.textContent
  const depth = $p.depth - 1
  const index = $p.index(depth)
  if (index >= 1 && makeTable(state, tr, $p, depth, index, false)) return true
  if (index + 1 < $p.node(depth).childCount && makeTable(state, tr, $p, depth, index + 1, false)) return true
  const plain = para.childCount <= 1 && !(para.firstChild && para.firstChild.marks.length)
  const from = $p.before(), to = $p.after()
  const oneLine = plain && text.match(/^ {0,3}\$\$(.+?)\$\$[  ]*$/)
  if (oneLine) {
    tr.replaceWith(from, to, schema.nodes.codeBlock.create({ language: 'math', fence: '$$' }, schema.text(oneLine[1])))
    return true
  }
  if (plain && /^ {0,3}([-*_])[  ]*(\1[  ]*){2,}$/.test(text) && schema.nodes.horizontalRule) {
    tr.replaceWith(from, to, schema.nodes.horizontalRule.create())
    return true
  }
  const h = text.match(HEADING)
  if (h && schema.nodes.heading && text.length > h[0].length) {
    tr.delete(from + 1, from + 1 + h[0].length)
    tr.setBlockType(from + 1, from + 1, schema.nodes.heading, { level: h[1].length })
    return true
  }
  // "- voce", "1. voce", "> citazione" rimasti testo
  const marker = text.match(/^ {0,3}(?:[-*+]|\d{1,9}[.)]|>)[  ]/)
  if (marker && text.length > marker[0].length && onSpace(state, tr, state.doc.resolve(from + 1 + marker[0].length))) return true
  return false
}

// ---------- conversioni su Invio ----------
// Invio ha appena diviso il paragrafo `prev` lasciando il cursore in `cur`
// (vuoto): se `prev` contiene sintassi a blocco, la si converte.
function onEnter(state, tr, $head, oldState) {
  const { schema } = state
  const depth = $head.depth
  const cur = $head.parent
  // Invio a fine titolo deve tornare al testo normale (anche se il browser,
  // gestendo da solo l'Invio, ha duplicato il titolo)
  if (cur.type.name === 'heading' && cur.content.size === 0 && $head.parentOffset === 0 && depth >= 1) {
    const index = $head.index(depth - 1)
    const prev = index > 0 && $head.node(depth - 1).child(index - 1)
    const old = oldState.selection.$head
    if (prev && prev.type.name === 'heading' && old.parent.type.name === 'heading' &&
        old.parentOffset === old.parent.content.size && old.parent.textContent === prev.textContent) {
      tr.setBlockType($head.pos, $head.pos, schema.nodes.paragraph)
      return true
    }
  }
  if (cur.type.name !== 'paragraph' || cur.content.size !== 0 || $head.parentOffset !== 0) return false
  const container = $head.node(depth - 1)
  const index = $head.index(depth - 1)
  if (index === 0) return false
  const prev = container.child(index - 1)
  if (prev.type.name !== 'paragraph') return false
  const old = oldState.selection.$head
  if (old.parent.type.name !== 'paragraph' || old.parentOffset !== old.parent.content.size) return false
  if (old.parent.textContent !== prev.textContent) return false

  const curStart = $head.before()
  const prevStart = curStart - prev.nodeSize
  const curEnd = $head.after()
  const text = prev.textContent
  const plain = prev.childCount <= 1 && !(prev.firstChild && prev.firstChild.marks.length)

  // ```linguaggio  /  ~~~  /  $$
  const fence = plain && text.match(FENCE_OPEN)
  if (fence || (plain && /^ {0,3}\$\$[  ]*$/.test(text))) {
    const lang = fence ? fence[2] || null : 'math'
    const attrs = fence ? { language: lang, fence: fence[1][0] === '~' ? '~' : null } : { language: 'math', fence: '$$' }
    tr.replaceWith(prevStart, curEnd, schema.nodes.codeBlock.create(attrs))
    tr.setSelection(TextSelection.create(tr.doc, prevStart + 1))
    return true
  }

  // $$formula$$ su una riga → blocco formula
  const oneLine = plain && text.match(/^ {0,3}\$\$(.+?)\$\$[  ]*$/)
  if (oneLine) {
    tr.replaceWith(prevStart, prevStart + prev.nodeSize,
      schema.nodes.codeBlock.create({ language: 'math', fence: '$$' }, schema.text(oneLine[1])))
    return true
  }

  // riga |---|---| sotto l'intestazione → tabella
  if (index >= 2 && makeTable(state, tr, $head, depth - 1, index - 1, true)) return true

  // | a | b | subito dopo una tabella → nuova riga della tabella
  if (index >= 2 && /^\s*\|/.test(text)) {
    const tableNode = container.child(index - 2)
    if (tableNode.type.name === 'table') {
      const cols = tableNode.firstChild.childCount
      const cells = splitRow(text)
      if (cells && cells.length === cols) {
        const aligns = []
        tableNode.firstChild.forEach((c) => aligns.push(c.attrs.align || null))
        const row = rowNode(schema, prev, text, schema.nodes.tableCell, aligns, cols)
        const tableEnd = prevStart - 1
        tr.delete(prevStart, prevStart + prev.nodeSize)
        tr.insert(tableEnd, row)
        return true
      }
    }
  }

  // titolo rimasto testo (regola non partita): "## titolo" + Invio
  const h = text.match(HEADING)
  if (h && schema.nodes.heading && text.length > h[0].length) {
    tr.delete(prevStart + 1, prevStart + 1 + h[0].length)
    tr.setBlockType(prevStart + 1, prevStart + 1, schema.nodes.heading, { level: h[1].length })
    return true
  }

  // --- / *** / ___ → linea orizzontale
  if (plain && /^ {0,3}([-*_])[  ]*(\1[  ]*){2,}$/.test(text) && schema.nodes.horizontalRule) {
    tr.replaceWith(prevStart, prevStart + prev.nodeSize, schema.nodes.horizontalRule.create())
    return true
  }
  return false
}

// ``` (o $$) da solo sull'ultima riga di un blocco di codice + Invio → chiude
function onCodeClose(state, tr, $head, typed) {
  const block = $head.parent
  if (block.type.name !== 'codeBlock' || typed !== '\n') return false
  if ($head.parentOffset !== block.content.size) return false
  const text = block.textContent
  const fence = block.attrs.fence
  const closer = fence === '$$' ? /(^|\n) {0,3}\$\$[  ]*\n$/ : fence === '~' ? /(^|\n) {0,3}~{3,}[  ]*\n$/ : /(^|\n) {0,3}`{3,}[  ]*\n$/
  const m = text.match(closer)
  if (!m) return false
  const start = $head.start()
  tr.delete(start + m.index, start + text.length)
  const after = tr.mapping.map($head.after())
  const next = tr.doc.resolve(after).nodeAfter
  // riusa il paragrafo vuoto che segue, se c'è, invece di aggiungerne un altro
  if (!(next && next.type.name === 'paragraph' && next.content.size === 0)) tr.insert(after, state.schema.nodes.paragraph.create())
  tr.setSelection(TextSelection.create(tr.doc, after + 1))
  return true
}

// "[ ] " o "[x] " → casella di spunta (anche dentro un elenco "- ")
function onTask(state, tr, $head, text) {
  const m = text.match(/^\[([ xX]?)\][ \u00a0]$/)
  const { taskList, taskItem, bulletList, listItem } = state.schema.nodes
  if (!m || !taskList || !taskItem) return false
  const checked = m[1].toLowerCase() === 'x'
  const start = $head.start()
  const d = $head.depth
  const li = d >= 2 && $head.node(d - 1)
  if (li && li.type === listItem && $head.index(d - 1) === 0 && $head.node(d - 2).type === bulletList) {
    const list = $head.node(d - 2)
    const idx = $head.index(d - 2)
    const para = $head.parent.cut(text.length)
    const content = [para]
    for (let i = 1; i < li.childCount; i++) content.push(li.child(i))
    const item = taskItem.create({ checked }, content)
    const parts = []
    const before = [], after = []
    list.forEach((c, _, i) => { if (i < idx) before.push(c); else if (i > idx) after.push(c) })
    if (before.length) parts.push(bulletList.create(list.attrs, before))
    parts.push(taskList.create(null, item))
    if (after.length) parts.push(bulletList.create(list.attrs, after))
    const listPos = $head.before(d - 2)
    tr.replaceWith(listPos, listPos + list.nodeSize, parts)
    const itemPos = listPos + (before.length ? parts[0].nodeSize : 0) + 1
    tr.setSelection(TextSelection.create(tr.doc, itemPos + 2))
    return true
  }
  tr.delete(start, start + text.length)
  const range = tr.doc.resolve(start).blockRange()
  const wrapping = range && findWrapping(range, taskList)
  if (!wrapping) return false
  tr.wrap(range, wrapping.map((w) => (w.type === taskItem ? { type: taskItem, attrs: { checked } } : w)))
  return true
}

// ---------- conversioni sullo spazio (se l'input rule non è partita) ----------
// "  - " o "  1. " all'inizio di una voce di elenco: la voce rientra di un
// livello (come Tab), con il tipo di elenco indicato dal marcatore.
function onListIndent(state, tr, $head, text) {
  const m = text.match(/^(\s*)([-*+]|\d{1,9}[.)])[  ]$/)
  if (!m || $head.depth < 2) return false
  const item = $head.node(-1)
  if (item.type.name !== 'listItem' || $head.index(-1) !== 0) return false
  if (!m[1] && $head.parent.content.size > text.length) return false
  if ($head.index(-2) === 0) return false // nessuna voce sopra in cui rientrare
  const { schema } = state
  const start = $head.start()
  tr.delete(start, start + text.length)
  let sunk = null
  sinkListItem(item.type)(state.apply(tr), (t) => { sunk = t })
  if (!sunk) return false
  for (const step of sunk.steps) tr.step(step)
  tr.setSelection(TextSelection.create(tr.doc, sunk.selection.head))
  const ordered = /\d/.test(m[2])
  const want = ordered ? schema.nodes.orderedList : schema.nodes.bulletList
  const $n = tr.selection.$head
  const list = $n.node(-2)
  const attrs = ordered ? { start: parseInt(m[2], 10) } : null
  if (want && list.type !== want) {
    if (list.childCount === 1) {
      tr.setNodeMarkup($n.before(-2), want, attrs)
    } else if ($n.index(-2) === list.childCount - 1) {
      // la voce è finita in coda a un sotto-elenco dell'altro tipo: se ne
      // fa un elenco a sé subito dopo
      const offset = $n.pos - $n.before(-1)
      const item = $n.node(-1)
      const listEnd = $n.after(-2)
      tr.delete($n.before(-1), $n.after(-1))
      const at = listEnd - item.nodeSize
      tr.insert(at, want.create(attrs, item))
      tr.setSelection(TextSelection.create(tr.doc, at + 1 + offset))
    }
  }
  return true
}

// "  - " o "   1. " su una riga subito dopo un elenco: come su GitHub, la
// riga diventa un sotto-elenco dell'ultima voce.
function onIndentAfterList(state, tr, $head, text) {
  const m = text.match(/^(?: {2,}|\t)([-*+]|\d{1,9}[.)])[  ]$/)
  if (!m || $head.depth !== 1) return false
  const index = $head.index(0)
  const list = index > 0 ? state.doc.child(index - 1) : null
  const { schema } = state
  if (!list || (list.type !== schema.nodes.bulletList && list.type !== schema.nodes.orderedList)) return false
  const ordered = /\d/.test(m[1])
  const want = ordered ? schema.nodes.orderedList : schema.nodes.bulletList
  const para = $head.parent
  const item = schema.nodes.listItem.create(null, para.type.create(para.attrs, para.content.cut(text.length)))
  const listEnd = $head.before() // fine dell'elenco = inizio del paragrafo
  const last = list.lastChild
  const lastEnd = listEnd - 1 // fine del contenuto dell'ultima voce + 1
  tr.delete($head.before(), $head.after())
  let caret
  if (last.lastChild.type === want) {
    const at = lastEnd - 2 // dentro il sotto-elenco esistente, dopo la sua ultima voce
    tr.insert(at, item)
    caret = at + 2
  } else {
    const at = lastEnd - 1 // in fondo all'ultima voce
    tr.insert(at, want.create(ordered ? { start: parseInt(m[1], 10) } : null, item))
    caret = at + 3
  }
  tr.setSelection(TextSelection.create(tr.doc, caret))
  return true
}

function onSpace(state, tr, $head) {
  const para = $head.parent
  if (para.type.name !== 'paragraph') return false
  const text = para.textContent.slice(0, $head.parentOffset)
  const { schema } = state
  const start = $head.start()

  const h = text.match(/^ {0,3}(#{1,6})[  ]$/)
  if (h && schema.nodes.heading) {
    tr.delete(start, start + h[0].length)
    tr.setBlockType(start, start, schema.nodes.heading, { level: h[1].length })
    return true
  }

  if (onTask(state, tr, $head, text)) return true
  if (onListIndent(state, tr, $head, text)) return true
  if (onIndentAfterList(state, tr, $head, text)) return true
  // un marcatore all'inizio di una voce esistente senza voce precedente: resta testo
  if ($head.depth >= 2 && $head.node(-1).type.name === 'listItem' && $head.index(-1) === 0 &&
      /^\s*([-*+]|\d{1,9}[.)])[  ]$/.test(text)) return false

  let wrap = null, attrs = null
  if (/^ {0,3}[-*+][  ]$/.test(text)) wrap = schema.nodes.bulletList
  else if (/^ {0,3}>[  ]$/.test(text)) wrap = schema.nodes.blockquote
  else {
    const o = text.match(/^ {0,3}(\d{1,9})[.)][  ]$/)
    if (o) { wrap = schema.nodes.orderedList; attrs = { start: +o[1] } }
  }
  if (!wrap) return false
  tr.delete(start, start + text.length)
  const $s = tr.doc.resolve(start)
  const range = $s.blockRange()
  const wrapping = range && findWrapping(range, wrap, attrs)
  if (!wrapping) return false
  tr.wrap(range, wrapping)
  return true
}

// ---------- formattazione inline se l'input rule non è partita ----------
// Delimitatori inline: si riconosce la coppia anche se il delimitatore
// appena scritto è quello di apertura (testo scritto prima, simboli dopo)
// o se i due delimitatori sono stati scritti in momenti diversi.
const DELIMS = [['**', 'bold'], ['__', 'bold'], ['~~', 'strike'], ['*', 'italic'], ['_', 'italic'], ['~', 'strike'], ['`', 'code']]
const OPEN_BEFORE = /[\s(\[{"' ￼]/

function runOk(text, at, d) {
  // il delimitatore deve essere una sequenza esatta: `**` non chiude `*`
  return text[at - 1] !== d[0] && text[at + d.length] !== d[0] && !isEscaped(text, at)
}

function canOpen(text, at, d) {
  if (!runOk(text, at, d)) return false
  if (d === '`') return true
  const next = text[at + d.length]
  return (at === 0 || OPEN_BEFORE.test(text[at - 1])) && next !== undefined && !/\s/.test(next)
}

function canClose(text, at, d, from) {
  if (!runOk(text, at, d) || at <= from) return false
  if (d === '`') return true
  if (/\s/.test(text[at - 1])) return false
  return !(d[0] === '_' && /[\p{L}\p{N}]/u.test(text[at + d.length] || ''))
}

// Coppia che usa il carattere in posizione p come parte di un delimitatore.
function findSpan(text, p) {
  for (const [d, mark] of DELIMS) {
    const len = d.length
    for (let s = p - len + 1; s <= p; s++) { // p dentro il delimitatore di apertura
      if (s < 0 || text.substr(s, len) !== d || !canOpen(text, s, d)) continue
      for (let k = text.indexOf(d, s + len + 1); k !== -1; k = text.indexOf(d, k + 1)) {
        if (canClose(text, k, d, s + len)) return { from: s, to: k + len, len, mark }
      }
    }
    for (let e = p + 1; e <= p + len; e++) { // p dentro il delimitatore di chiusura
      const c = e - len
      if (c < 0 || text.substr(c, len) !== d) continue
      for (let k = c - len - 1 >= 0 ? text.lastIndexOf(d, c - len - 1) : -1; k >= 0; k = k > 0 ? text.lastIndexOf(d, k - 1) : -1) {
        if (canOpen(text, k, d) && canClose(text, c, d, k + len)) return { from: k, to: e, len, mark }
      }
    }
  }
  return null
}

function onInlineMark(state, tr, $head, typed) {
  if (!/^[*_~`]$/.test(typed)) return false
  const para = $head.parent
  if (!para.isTextblock || para.type.spec.code) return false
  const text = para.textBetween(0, para.content.size, null, '￼')
  const span = findSpan(text, $head.parentOffset - 1)
  if (!span) return false
  const type = state.schema.marks[span.mark]
  if (!type) return false
  const codes = codeRanges(para)
  if (span.mark !== 'code' && overlaps(codes, span.from, span.to - 1)) return false
  const start = $head.start()
  const a = start + span.from, b = start + span.to
  tr.delete(b - span.len, b)
  tr.delete(a, a + span.len)
  tr.addMark(a, b - 2 * span.len, type.create())
  tr.removeStoredMark(type)
  return true
}

// | in una cella di tabella → \| (altrimenti romperebbe la tabella nel file)
function onPipeInCell(state, tr, $head, typed) {
  if (typed !== '|') return false
  for (let d = $head.depth; d > 0; d--) {
    const n = $head.node(d).type.name
    if (n === 'tableCell' || n === 'tableHeader') {
      const before = $head.parent.textBetween(0, $head.parentOffset - 1, null, '\ufffc')
      if (before.endsWith('\\') && isEscaped(before + '|', before.length)) return false
      tr.insertText('\\', $head.pos - 1)
      return true
    }
  }
  return false
}

// ---------- link, immagini e formule scritti a mano ----------
const LINK_RE = /(!?)\[((?:\\.|[^\]\\\n])+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:[  ]+"([^"\n]*)")?\)/g

function convertInline(state, tr, blockPos, head) {
  const block = tr.doc.nodeAt(blockPos)
  if (!block || !block.isTextblock || block.type.spec.code) return false
  const text = block.textBetween(0, block.content.size, null, '\ufffc')
  if (!text.includes('$') && !text.includes('](')) return false
  const codes = codeRanges(block)
  const start = blockPos + 1
  const found = []

  if (state.schema.nodes.mathInline && text.includes('$')) {
    for (const m of matchInlineMath(text)) {
      if (overlaps(codes, m.from, m.to)) continue
      if (head > start + m.from && head < start + m.to) continue
      found.push({ ...m, kind: 'math' })
    }
  }
  if (text.includes('](')) {
    LINK_RE.lastIndex = 0
    let m
    while ((m = LINK_RE.exec(text))) {
      const from = m.index, to = m.index + m[0].length
      if (isEscaped(text, from) || overlaps(codes, from, to)) continue
      if (head > start + from && head < start + to) continue
      if (found.some((f) => from < f.to && to > f.from)) continue
      const linkMark = state.schema.marks.link
      if (m[1] && state.schema.nodes.image) found.push({ from, to, kind: 'image', alt: m[2], src: m[3], title: m[4] || null })
      else if (!m[1] && linkMark) {
        // il testo del link conserva i suoi mark: prende il frammento originale
        found.push({ from, to, kind: 'link', textFrom: from + 1, textTo: from + 1 + m[2].length, href: m[3], title: m[4] || null })
      }
    }
  }
  if (!found.length) return false
  found.sort((a, b) => b.from - a.from)
  const { schema } = state
  for (const f of found) {
    const a = start + f.from, b = start + f.to
    if (f.kind === 'math') {
      tr.replaceWith(a, b, schema.nodes.mathInline.create({ latex: f.latex, form: f.form }))
    } else if (f.kind === 'image') {
      tr.replaceWith(a, b, schema.nodes.image.create({ src: f.src, alt: f.alt, title: f.title }))
    } else {
      const content = block.content.cut(f.textFrom, f.textTo)
      tr.replaceWith(a, b, content)
      tr.addMark(a, a + content.size, schema.marks.link.create({ href: f.href, title: f.title }))
    }
  }
  return true
}

// Formula selezionata (clic o frecce) → torna testo $…$ modificabile.
function unrenderMath(state, tr, oldState) {
  const sel = state.selection
  if (!(sel instanceof NodeSelection) || sel.node.type.name !== 'mathInline') return false
  const { latex, form } = sel.node.attrs
  const src = mathSource(latex, form)
  const pos = sel.from
  tr.replaceWith(pos, pos + 1, state.schema.text(src))
  const open = form === 'inline' ? 1 : 2
  // arrivando da destra il cursore va prima del $ finale, altrimenti dopo quello iniziale
  const fromRight = oldState.selection.head > pos
  tr.setSelection(TextSelection.create(tr.doc, fromRight ? pos + src.length - open : pos + open))
  tr.setMeta('zmd', 'unrender')
  return true
}

// Titolo svuotato cancellando: torna subito testo normale (vale per
// qualunque percorso di input, anche la cancellazione nativa del browser).
function onHeadingEmptied(state, tr, $head, oldState) {
  if ($head.parent.type.name !== 'heading' || $head.parent.content.size) return false
  const $old = oldState.selection.$head
  if ($old.parent.type.name !== 'heading' || !$old.parent.content.size) return false
  tr.setBlockType($head.pos, $head.pos, state.schema.nodes.paragraph)
  return true
}

// Backspace all'inizio di un blocco "speciale": si esce dal blocco invece
// di unirlo alla riga sopra (che altrimenti ne erediterebbe l'aspetto).
const EXIT_BLOCKS = new Set(['heading', 'codeBlock', 'htmlBlock'])
export function backspaceExit(state, dispatch) {
  const { selection } = state
  if (!selection.empty) return false
  const $c = selection.$head
  const node = $c.parent
  if (!EXIT_BLOCKS.has(node.type.name)) return false
  if ($c.parentOffset !== 0) {
    if (node.type.name === 'heading') return false
    // dentro codice e formule la cancellazione nativa di WebKit è inaffidabile:
    // si toglie il carattere qui (coppie surrogate comprese)
    const before = node.textBetween(Math.max(0, $c.parentOffset - 2), $c.parentOffset)
    const n = before.length === 2 && /[\ud800-\udbff][\udc00-\udfff]/.test(before) ? 2 : 1
    if (dispatch) dispatch(state.tr.delete($c.pos - n, $c.pos).scrollIntoView())
    return true
  }
  // codice/formula non vuoti: all'inizio Backspace non fa nulla
  if (node.type.name !== 'heading' && node.content.size) return true
  if (dispatch) dispatch(state.tr.setBlockType($c.pos, $c.pos, state.schema.nodes.paragraph).scrollIntoView())
  return true
}

const convertKey = new PluginKey('zmdConvert')

function convertPlugin() {
  return new Plugin({
    key: convertKey,
    appendTransaction(trs, oldState, state) {
      try { return convert(trs, oldState, state) } catch (e) { console.error('zmd convert', e); return null }
    },
  })
}

function convert(trs, oldState, state) {
  {
    {
      const tr = trs[trs.length - 1]
      if (trs.some((t) => t.getMeta('preventUpdate') || t.getMeta('history$'))) return null
      const out = state.tr
      out.setMeta('addToHistory', true)

      if (unrenderMath(state, out, oldState)) return out

      const docChanged = trs.some((t) => t.docChanged)
      const $head = state.selection.$head
      if (docChanged && trs.length === 1 && isUserEdit(tr)) {
        const typed = insertedBefore(tr, $head.pos)
        if (typed === '\n' && onCodeClose(state, out, $head, typed)) return out
        if (onEnter(state, out, $head, oldState)) return out
        if (onHeadingEmptied(state, out, $head, oldState)) return out
        if (typed && typed.length === 1) {
          if (WS.test(typed) && onSpace(state, out, $head)) return out
          // marcatore scritto davanti a uno spazio già presente ("#" prima di " Ciao")
          if (/^[>*+\-.)\]]$/.test(typed) && WS.test(state.doc.textBetween($head.pos, Math.min($head.pos + 1, $head.end()))) &&
              onSpace(state, out, state.doc.resolve($head.pos + 1))) return out
          if (onPipeInCell(state, out, $head, typed)) return out
          if (onInlineMark(state, out, $head, typed)) return out
        }
      }

      // link e formule: si rendono quando il cursore non è più dentro
      if (trs.some((t) => t.getMeta('zmd') === 'unrender')) return null
      const userish = !docChanged || isUserEdit(tr)
      if (!userish) return null
      const oldHeadPos = trs.reduce((p, t) => t.mapping.map(p), oldState.selection.head)
      if (oldHeadPos >= 0 && oldHeadPos <= state.doc.content.size) {
        const $o = state.doc.resolve(oldHeadPos)
        if ($o.parent.isTextblock && $o.depth > 0 && !($head.depth === $o.depth && $head.before() === $o.before()) &&
            onLeave(state, out, oldHeadPos)) return out
      }
      const blocks = new Set()
      const head = state.selection.head
      const add = ($p) => { if ($p.parent.isTextblock && $p.depth > 0) blocks.add($p.before()) }
      add($head)
      const oldHead = trs.reduce((p, t) => t.mapping.map(p), oldState.selection.head)
      if (oldHead >= 0 && oldHead <= state.doc.content.size) add(state.doc.resolve(oldHead))
      let changed = false
      for (const pos of [...blocks].sort((a, b) => b - a)) {
        if (convertInline(state, out, out.mapping.map(pos), out.mapping.map(head))) changed = true
      }
      return changed ? out : null
    }
  }
}

// ---------- decorazioni ----------
const ALERTS = {
  note: ['Note', 'M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z'],
  tip: ['Tip', 'M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z'],
  important: ['Important', 'M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z'],
  warning: ['Warning', 'M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z'],
  caution: ['Caution', 'M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z'],
}
const ALERT_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][  ]*(?:\n|$)/i

function alertTitle(type) {
  const [label, path] = ALERTS[type]
  const el = document.createElement('span')
  el.className = 'zalert-title'
  el.contentEditable = 'false'
  el.innerHTML = `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="${path}"/></svg>${label}`
  return el
}

const INLINE_TAGS = new Set(['kbd', 'sub', 'sup', 'b', 'strong', 'i', 'em', 's', 'del', 'strike', 'ins', 'u', 'mark', 'small', 'code', 'tt', 'samp', 'var', 'abbr', 'span', 'q', 'cite', 'dfn', 'a', 'big', 'font', 'center'])
const TAG_RE = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s(?:[^<>"'/]|"[^"]*"|'[^']*'|\/(?!>))*)?)(\/?)>/g
const ESC_RE = /\\[!-\/:-@\[-`{-~]/g
const ENTITY_RE = /&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g
const EMOJI_RE = /:([a-z0-9_+\-]+):/g
const FNREF_RE = /\[\^([^\]\s]+)\](?!:)/g
const REFLINK_RE = /\[((?:\\.|[^\]\\\n])+)\]\[([^\]\n]*)\](?!\()/g

// Specifiche (offset relativi al blocco) per un blocco di testo; in cache
// per nodo, perché i nodi ProseMirror sono immutabili.
const specCache = new WeakMap()
function blockSpecs(node) {
  let specs = specCache.get(node)
  if (specs) return specs
  specs = []
  const text = node.textBetween(0, node.content.size, null, '\ufffc')
  const codes = codeRanges(node)
  const skip = (a, b) => overlaps(codes, a, b)
  const escaped = new Set()
  let m

  // \X → X (il backslash si nasconde)
  ESC_RE.lastIndex = 0
  while ((m = ESC_RE.exec(text))) {
    if (skip(m.index, m.index + 2)) continue
    escaped.add(m.index + 1)
    specs.push({ from: m.index, to: m.index + 2, hide: [[m.index, m.index + 1]] })
  }
  const isEsc = (i) => escaped.has(i)

  // footnote e link di definizione a inizio blocco
  const def = node.type.name === 'paragraph' && text.match(/^ {0,3}\[(\^?)([^\]\n]+)\]:/)
  if (def) {
    specs.push({ node: def[1] ? 'zfn-def' : 'zlink-def' })
    if (def[1]) specs.push({ from: 0, to: def[0].length, cls: 'zfn-label' })
  }

  if (text.includes('&')) {
    ENTITY_RE.lastIndex = 0
    while ((m = ENTITY_RE.exec(text))) {
      const a = m.index, b = a + m[0].length
      if (skip(a, b) || isEsc(a)) continue
      const ch = decodeEntity(m[0])
      if (ch === m[0]) continue
      specs.push({ from: a, to: b, hide: [[a, b]], widgets: [{ pos: b, text: ch, cls: 'zentity' }] })
    }
  }

  if (text.includes(':')) {
    EMOJI_RE.lastIndex = 0
    while ((m = EMOJI_RE.exec(text))) {
      const e = emoji[m[1]]
      if (!e) { EMOJI_RE.lastIndex = m.index + m[0].length - 1; continue }
      const a = m.index, b = a + m[0].length
      if (skip(a, b) || isEsc(a)) continue
      specs.push({ from: a, to: b, hide: [[a, b]], widgets: [{ pos: b, text: e, cls: 'zemoji', title: m[0] }] })
    }
  }

  if (text.includes('[')) {
    FNREF_RE.lastIndex = 0
    while ((m = FNREF_RE.exec(text))) {
      const a = m.index, b = a + m[0].length
      if (skip(a, b) || isEsc(a) || (def && a === text.indexOf('['))) continue
      specs.push({ from: a, to: b, hide: [[a, a + 2], [b - 1, b]], cls: 'zfn-ref', clsRange: [a + 2, b - 1] })
    }
    REFLINK_RE.lastIndex = 0
    while ((m = REFLINK_RE.exec(text))) {
      const a = m.index, b = a + m[0].length
      if (skip(a, b) || isEsc(a) || m[1].startsWith('^')) continue
      const textEnd = a + 1 + m[1].length
      specs.push({ from: a, to: b, hide: [[a, a + 1], [textEnd, b]], cls: 'zreflink', clsRange: [a + 1, textEnd] })
    }
  }

  // HTML inline
  if (text.includes('<')) {
    TAG_RE.lastIndex = 0
    const stack = []
    while ((m = TAG_RE.exec(text))) {
      const a = m.index, b = a + m[0].length
      if (skip(a, b) || isEsc(a)) continue
      if (m[0].startsWith('<!--')) { specs.push({ from: a, to: b, hide: [[a, b]], reveal: 'zcomment' }); continue }
      const closing = !!m[1], tag = m[2].toLowerCase(), selfClose = !!m[4]
      if (tag === 'br' || tag === 'wbr') {
        specs.push({ from: a, to: b, hide: [[a, b]], widgets: tag === 'br' ? [{ pos: b, html: '<br>' }] : [] })
      } else if (tag === 'img' && !closing) {
        const html = sanitizeHTML(m[0])
        if (html.startsWith('<img')) specs.push({ from: a, to: b, hide: [[a, b]], widgets: [{ pos: b, html, cls: 'zinline-img' }] })
      } else if (INLINE_TAGS.has(tag)) {
        if (!closing && !selfClose) stack.push({ tag, a, b, attrs: m[3] })
        else if (closing) {
          for (let k = stack.length - 1; k >= 0; k--) {
            if (stack[k].tag !== tag) continue
            const open = stack.splice(k)[0]
            const spec = { from: open.a, to: b, hide: [[open.a, open.b], [a, b]], cls: 'zh-' + tag, clsRange: [open.b, a], tagOnly: true }
            if (tag === 'a') { const href = open.attrs.match(/href\s*=\s*["']?([^"'\s>]+)/i); if (href) spec.href = href[1] }
            specs.push(spec)
            break
          }
        }
      }
    }
  }

  specCache.set(node, specs)
  return specs
}

function alertSpec(node) {
  let s = specCache.get(node)
  if (s !== undefined) return s
  s = null
  const first = node.firstChild
  if (first && first.type.name === 'paragraph') {
    const m = first.textContent.match(ALERT_RE)
    if (m) s = { type: m[1].toLowerCase(), len: m[0].replace(/\n$/, '').length }
  }
  specCache.set(node, s)
  return s
}

// <details> a blocchi (come su GitHub): se chiuso, nasconde i blocchi fino a </details>
function detailsDecorations(doc, openSet, head, decos) {
  let group = null
  doc.forEach((node, pos) => {
    const end = pos + node.nodeSize
    if (node.type.name === 'htmlBlock') {
      const t = node.textContent
      const opens = (t.match(/<details\b/gi) || []).length
      const closes = (t.match(/<\/details\s*>/gi) || []).length
      if (group && closes > opens) {
        group = null
        if (/^\s*(<\/[a-z][^>]*>\s*)+$/i.test(t)) decos.push(Decoration.node(pos, end, { class: 'zhtml-closing' }))
        return
      }
      if (!group && opens > closes) {
        const open = openSet.has(pos) ? openSet.get(pos) : /<details\b[^>]*\sopen\b/i.test(t)
        group = { open }
        decos.push(Decoration.node(pos, end, {}, { zDetails: { pos, open } }))
        return
      }
    }
    if (group && !group.open && !(head >= pos && head <= end)) decos.push(Decoration.node(pos, end, { class: 'zcollapsed' }))
  })
}

// Decorazioni di un blocco di testo (escape, entità, emoji, HTML inline…).
function textblockDecos(node, pos, head, decos) {
  if (node.type.spec.code) return
  const inside = (a, b) => head >= a && head <= b
  const start = pos + 1
  for (const s of blockSpecs(node)) {
    if (s.node) { decos.push(Decoration.node(pos, pos + node.nodeSize, { class: s.node })); continue }
    const a = start + s.from, b = start + s.to
    const revealed = inside(a, b) && !(s.tagOnly && !s.hide.some(([x, y]) => inside(start + x, start + y)))
    if (s.cls && !s.clsRange) decos.push(Decoration.inline(a, b, { class: s.cls }))
    if (s.cls && s.clsRange && s.clsRange[1] > s.clsRange[0]) {
      const attrs = { class: s.cls }
      if (s.href) attrs['data-href'] = s.href
      decos.push(Decoration.inline(start + s.clsRange[0], start + s.clsRange[1], attrs))
    }
    if (revealed) {
      if (s.hide) for (const [x, y] of s.hide) decos.push(Decoration.inline(start + x, start + y, { class: 'zsyntax' + (s.reveal ? ' ' + s.reveal : '') }))
      continue
    }
    if (s.hide) for (const [x, y] of s.hide) if (y > x) decos.push(Decoration.inline(start + x, start + y, { class: 'zhide' }))
    if (s.widgets) for (const w of s.widgets) {
      decos.push(Decoration.widget(start + w.pos, () => {
        const el = document.createElement('span')
        if (w.cls) el.className = w.cls
        if (w.title) el.title = w.title
        if (w.html) el.innerHTML = w.html
        else el.textContent = w.text
        return el
      }, { side: -1, key: (w.cls || 'w') + (w.text || w.html) }))
    }
  }
}

function fullInline(doc, head) {
  const decos = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    textblockDecos(node, pos, head, decos)
    return false
  })
  return DecorationSet.create(doc, decos)
}

// blocchi di testo che toccano l'intervallo [from, to]
function textblocksIn(doc, from, to, out) {
  const size = doc.content.size
  from = Math.max(0, Math.min(from, size))
  to = Math.max(from, Math.min(to, size))
  const $f = doc.resolve(from)
  if ($f.parent.isTextblock && $f.depth > 0) out.add($f.before())
  if (to > from) doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) { out.add(pos); return false }
    return true
  })
}

// Decorazioni inline aggiornate in modo incrementale: a ogni tasto si
// ricalcola solo il blocco modificato (e quelli del cursore, per la sintassi
// che compare/scompare), non tutto il documento.
const inlineKey = new PluginKey('zmdInline')
function inlinePlugin() {
  return new Plugin({
    key: inlineKey,
    state: {
      init: (_, state) => ({ set: fullInline(state.doc, state.selection.head), head: state.selection.head }),
      apply(tr, value, oldState, state) {
        const head = state.selection.head
        if (!tr.docChanged && head === value.head) return value
        const doc = state.doc
        const dirty = new Set()
        let set = value.set
        if (tr.docChanged) {
          const maps = tr.mapping.maps
          let touched = 0
          maps.forEach((m, i) => m.forEach((_oa, _ob, s, e) => {
            for (let j = i + 1; j < maps.length; j++) { s = maps[j].map(s, -1); e = maps[j].map(e, 1) }
            touched += e - s
            textblocksIn(doc, s, e, dirty)
          }))
          if (touched > doc.content.size / 2) return { set: fullInline(doc, head), head }
          set = set.map(tr.mapping, doc)
        }
        const oldHead = tr.mapping.map(value.head)
        textblocksIn(doc, oldHead, oldHead, dirty)
        textblocksIn(doc, head, head, dirty)
        for (const pos of dirty) {
          const node = doc.nodeAt(pos)
          if (!node || !node.isTextblock) continue
          const end = pos + node.nodeSize
          const stale = set.find(pos, end, () => true).filter((d) => d.from >= pos && d.to <= end)
          if (stale.length) set = set.remove(stale)
          const fresh = []
          textblockDecos(node, pos, head, fresh)
          if (fresh.length) set = set.add(doc, fresh)
        }
        return { set, head }
      },
    },
    props: {
      decorations: (state) => inlineKey.getState(state).set,
    },
  })
}

// Decorazioni "di struttura": alert, <details> e blocco attivo. Riguardano
// solo i blocchi di primo livello, quindi costano poco anche se rifatte.
function globalDecos(doc, head, open) {
  const decos = []
  detailsDecorations(doc, open, head, decos)
  const inside = (a, b) => head >= a && head <= b
  doc.forEach((node, pos) => {
    if (node.type.name !== 'blockquote') return
    const al = alertSpec(node)
    if (!al) return
    decos.push(Decoration.node(pos, pos + node.nodeSize, { class: `zalert zalert-${al.type}` }))
    const p = pos + 2
    if (!inside(p, p + al.len)) {
      decos.push(Decoration.inline(p, p + al.len, { class: 'zhide' }))
      decos.push(Decoration.widget(p, () => alertTitle(al.type), { side: -1, key: 'alert-' + al.type }))
    } else {
      decos.push(Decoration.inline(p, p + al.len, { class: 'zalert-marker' }))
    }
  })
  return DecorationSet.create(doc, decos)
}

// Blocco di codice/HTML/formula che contiene il cursore: mostra il sorgente.
function activeBlock(state) {
  const { $head } = state.selection
  for (let d = $head.depth; d > 0; d--) {
    const n = $head.node(d)
    if (n.type.name === 'codeBlock' || n.type.name === 'htmlBlock') {
      return Decoration.node($head.before(d), $head.after(d), {}, { zActive: true })
    }
  }
  if (state.selection instanceof NodeSelection) {
    const n = state.selection.node
    if (n.type.name === 'codeBlock' || n.type.name === 'htmlBlock') {
      return Decoration.node(state.selection.from, state.selection.to, {}, { zActive: true })
    }
  }
  return null
}

const decoKey = new PluginKey('zmdDecorations')
decoKeyRef.key = decoKey
function decorationPlugin() {
  return new Plugin({
    key: decoKey,
    state: {
      init: (_, state) => ({ set: globalDecos(state.doc, state.selection.head, new Map()), head: state.selection.head, open: new Map() }),
      apply(tr, value, oldState, state) {
        const head = state.selection.head
        const meta = tr.getMeta(decoKey)
        if (!tr.docChanged && head === value.head && !meta) return value
        let open = value.open
        if (tr.docChanged && open.size) {
          open = new Map()
          for (const [p, v] of value.open) {
            const r = tr.mapping.mapResult(p)
            if (!r.deleted) open.set(r.pos, v)
          }
        }
        if (meta && meta.details != null) { open = new Map(open); open.set(meta.details, meta.open) }
        return { set: globalDecos(state.doc, head, open), head, open }
      },
    },
    props: {
      decorations(state) {
        const { set } = decoKey.getState(state)
        const act = activeBlock(state)
        return act ? set.add(state.doc, [act]) : set
      },
      handleClickOn(view, pos, node, nodePos, event) {
        const el = event.target.closest && event.target.closest('[data-href]')
        if (el && (event.ctrlKey || event.metaKey)) {
          hooks.openLink(el.getAttribute('data-href'))
          return true
        }
        return false
      },
    },
  })
}

export const LiveMarkdown = Extension.create({
  name: 'zmdLiveMarkdown',
  priority: 1000,
  addProseMirrorPlugins() {
    const editor = this.editor
    // Invio arrivato come "insertParagraph" senza keydown (succede con alcuni
    // metodi di input): si esegue lo stesso comando del tasto Invio.
    const enterFallback = new Plugin({
      key: new PluginKey('zmdEnterFallback'),
      props: {
        handleDOMEvents: {
          beforeinput(view, event) {
            if (event.inputType !== 'insertParagraph' && event.inputType !== 'insertLineBreak') return false
            if (event.isComposing) return false
            view.domObserver.forceFlush()
            event.preventDefault()
            editor.commands.keyboardShortcut(event.inputType === 'insertLineBreak' ? 'Shift-Enter' : 'Enter')
            return true
          },
        },
      },
    })
    // Backspace arrivato senza keydown (metodi di input, tasti morti): a
    // inizio blocco si usa la stessa logica del tasto.
    const backspaceFallback = new Plugin({
      key: new PluginKey('zmdBackspaceFallback'),
      props: {
        handleDOMEvents: {
          beforeinput(view, event) {
            if (event.inputType !== 'deleteContentBackward' || event.isComposing) return false
            view.domObserver.forceFlush()
            if (!backspaceExit(view.state, view.dispatch)) return false
            event.preventDefault()
            return true
          },
        },
      },
    })
    return [enterFallback, backspaceFallback, convertPlugin(), inlinePlugin(), decorationPlugin()]
  },
  addKeyboardShortcuts() {
    return { Backspace: ({ editor }) => backspaceExit(editor.state, editor.view.dispatch) }
  },
})
