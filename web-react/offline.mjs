// Keep the offline demo independent of a local service and of all account settings.
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const html = await readFile('dist/index.html', 'utf8')
const js = html.match(/<script type="module" crossorigin src="(\/assets\/[\w-]+\.js)"><\/script>/)
const css = html.match(/<link rel="stylesheet" crossorigin href="(\/assets\/[\w-]+\.css)">/)
assert(js && css, 'Expected a single Vite entry')
const script = (await readFile('dist' + js[1], 'utf8')).replace(/<\/script/gi, '<\\/script')
const styles = await readFile('dist' + css[1], 'utf8')
const offline = html
  .replace(js[0], () => '<script type="module">' + script + '</script>')
  .replace(css[0], () => '<style>' + styles + '</style>')
await writeFile('dist/demo.html', offline)
