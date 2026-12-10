'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.resolve(__dirname, '..')
const MAIN_DIR = path.join(ROOT, 'src', 'main')
const DIST_ELECTRON_DIR = path.join(ROOT, 'dist-electron')

function collectJsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) collectJsFiles(full, out)
    else if (entry.name.endsWith('.js')) out.push(full)
  }
  return out
}

function getRegisteredMainEntries() {
  const viteConfig = fs.readFileSync(path.join(ROOT, 'vite.config.js'), 'utf-8')
  const entryRe = /entry:\s*resolve\(\s*__dirname\s*,\s*['"](src\/main\/[^'"]+)['"]\s*\)/g
  const entries = new Set()
  let m
  while ((m = entryRe.exec(viteConfig)) !== null) {
    entries.add(path.resolve(ROOT, m[1]))
  }
  return entries
}

test('vite.config.js registers every relative require() target in src/main', () => {
  const entries = getRegisteredMainEntries()
  assert.ok(entries.size > 0, 'Expected main entries in vite.config.js')

  const mainFiles = collectJsFiles(MAIN_DIR)
  const reqRe = /require\(\s*['"](\.[^'"]+)['"]\s*\)/g

  for (const file of mainFiles) {
    const src = fs.readFileSync(file, 'utf-8')
    let m
    while ((m = reqRe.exec(src)) !== null) {
      const spec = m[1]
      const resolvedBase = path.resolve(path.dirname(file), spec)
      const jsTarget = resolvedBase.endsWith('.js') ? resolvedBase : `${resolvedBase}.js`
      if (fs.existsSync(jsTarget)) {
        assert.ok(
          entries.has(jsTarget),
          `${path.relative(ROOT, file)} requires "${spec}", which is not registered in vite.config.js electron() entries`
        )
      }
    }
  }
})

test('dist-electron relative requires all resolve to built files', () => {
  if (!fs.existsSync(DIST_ELECTRON_DIR)) {
    return
  }

  const builtFiles = collectJsFiles(DIST_ELECTRON_DIR)
  const reqRe = /require\(\s*['"](\.[^'"]+)['"]\s*\)/g

  for (const file of builtFiles) {
    const src = fs.readFileSync(file, 'utf-8')
    let m
    while ((m = reqRe.exec(src)) !== null) {
      const spec = m[1]
      const resolved = path.resolve(path.dirname(file), spec)
      const candidates = [resolved, `${resolved}.js`, `${resolved}.json`, path.join(resolved, 'index.js')]
      const exists = candidates.some((c) => fs.existsSync(c))
      assert.ok(
        exists,
        `Built file ${path.relative(ROOT, file)} has unresolved relative require("${spec}")`
      )
    }
  }
})
