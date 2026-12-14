// Genera src/gfm/emoji-data.js (shortcode GitHub → emoji) dal pacchetto gemoji.
import { gemoji } from 'gemoji'
import { writeFileSync } from 'node:fs'
const map = {}
for (const g of gemoji) for (const n of g.names) map[n] = g.emoji
writeFileSync(new URL('../src/gfm/emoji-data.js', import.meta.url),
  '// Generato da tools/gen-emoji.mjs: non modificare a mano.\nexport default ' + JSON.stringify(map) + '\n')
console.log(Object.keys(map).length, 'shortcode')
