// Lettura/scrittura del Markdown "fedele al sorgente".
//
// Il serializzatore di TipTap aggiunge backslash davanti a * _ [ ] ~ ` \ e
// trasforma < > & in entità; il parser fa il contrario. Così "\#" diventava
// "#" e al salvataggio un titolo, "[!NOTE]" diventava "\[!NOTE\]" ecc.
// Qui il testo resta com'è scritto nel file: escape, entità, HTML inline e
// link di riferimento rimangono nel documento come testo (zmd li mostra
// renderizzati con le decorazioni di live.js) e si salvano identici.

const amp = (s) => s.replace(/&/g, '&amp;') // sopravvive al decodeHtmlEntities di TipTap

function asText(raw) {
  return { type: 'text', raw, text: amp(raw), escaped: false }
}

function fixInline(t) {
  switch (t.type) {
    case 'escape':
    case 'html':
      return asText(t.raw)
    case 'text':
      return t.tokens ? t : asText(t.raw ?? t.text ?? '')
    case 'link':
    case 'image':
      // [testo][rif] e [rif]: restano testo, altrimenti la definizione si perde
      if (/^!?\[/.test(t.raw || '') && !/\]\(/.test(t.raw)) return asText(t.raw)
      return t
    default:
      return t
  }
}

// marked toglie il backslash da "\|" nelle celle: va rimesso
function escapePipes(tokens) {
  for (const t of tokens || []) {
    if (t.type === 'text' && !t.tokens) t.raw = (t.raw ?? t.text ?? '').replace(/\\?\|/g, (m) => (m.length === 2 ? m : '\\|'))
    else if (t.type === 'codespan') t.text = (t.text || '').replace(/\|/g, '\\|')
    if (t.tokens) escapePipes(t.tokens)
  }
}

export function patchMarkdown(editor) {
  const mgr = editor.markdown
  const parseInline = mgr.parseInlineTokens.bind(mgr)
  mgr.parseInlineTokens = (tokens) => parseInline((tokens || []).map(fixInline))

  const parseToken = mgr.parseToken.bind(mgr)
  mgr.parseToken = (token, ...rest) => {
    if (token && token.type === 'table') {
      for (const cell of token.header || []) escapePipes(cell.tokens)
      for (const row of token.rows || []) for (const cell of row) escapePipes(cell.tokens)
    }
    return parseToken(token, ...rest)
  }

  mgr.escapeMarkdownSyntax = (text) => text
  mgr.encodeTextForMarkdown = (text) => text
}

// ---------- tokenizer di TipTap più veloci ----------
// marked prova ogni tokenizer a ogni blocco: quelli di elenchi numerati e
// tabelle e caselle di spunta leggevano tutto il resto del file ogni volta (costo quadratico:
// un file di 3000 righe impiegava quasi un secondo). Un controllo rapido
// sulla prima riga evita il lavoro inutile.
import { OrderedList, TaskList } from '@tiptap/extension-list'
import { Table } from '@tiptap/extension-table'

const ol = OrderedList.config.markdownTokenizer
if (ol && !ol.zmdFast) {
  const tokenize = ol.tokenize
  ol.tokenize = function (src, tokens, lexer) {
    if (!/^[ \t]*\d{1,9}[.)](?:[ \t]|\n|$)/.test(src)) return undefined
    return tokenize.call(this, src, tokens, lexer)
  }
  ol.zmdFast = true
}

const tl = TaskList.config.markdownTokenizer
if (tl && !tl.zmdFast) {
  const tokenize = tl.tokenize
  // stessa condizione del suo start(): il blocco deve iniziare con "- [ ] "
  tl.tokenize = function (src, tokens, lexer) {
    if (!/^\s*[-+*]\s+\[[ xX]\]\s+/.test(src)) return undefined
    return tokenize.call(this, src, tokens, lexer)
  }
  tl.zmdFast = true
}

const tb = Table.config.markdownTokenizer
if (tb && !tb.zmdFast) {
  tb.start = (src) => {
    const [first, sep] = src.split('\n', 2)
    if (sep === undefined || !sep.includes('|') || !/^[ \t|:]*-[ \t|:-]*$/.test(sep)) return -1
    return first.includes('|') ? 0 : -1
  }
  tb.zmdFast = true
}
