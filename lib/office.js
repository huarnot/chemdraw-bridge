/**
 * ChemDraw interoperability helpers.
 *
 * - convertChemDraw: open any structure format ChemDraw understands and save
 *   it as CDXML/CDX/PNG/SVG/PDF/MOL/SDF.
 * - insertChemDraw: place a real ChemDraw OLE object (not a flat image) into a
 *   Word document or PowerPoint slide, so it remains editable.
 */

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url))
const OPEN_SAVE_SCRIPT = path.join(PACKAGE_ROOT, 'scripts', 'open_save.ps1')
const OFFICE_INSERT_SCRIPT = path.join(PACKAGE_ROOT, 'scripts', 'office_insert.ps1')

const INPUT_EXTENSIONS = new Set(['.cdxml', '.cdx', '.mol', '.sdf'])
const OUTPUT_EXTENSIONS = new Set(['.cdxml', '.cdx', '.png', '.svg', '.mol', '.sdf'])

function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

function killTree(pid) {
  if (!pid) return
  try {
    spawnSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
  } catch {
    // Best effort.
  }
}

function runPowerShell(script, requestFile, resultFile, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(powershellPath(), [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', script, '-RequestFile', requestFile, '-ResultFile', resultFile,
    ], { windowsHide: true, stdio: 'ignore' })
    let settled = false
    const finish = (callback, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      callback(value)
    }
    const onAbort = () => {
      killTree(child.pid)
      finish(reject, new Error('操作已取消。'))
    }
    const timer = setTimeout(() => {
      killTree(child.pid)
      finish(reject, new Error('ChemDraw/Office 操作超时。'))
    }, timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (error) => finish(reject, error))
    child.on('close', (code) => finish(resolve, code))
  })
}

async function readJson(file) {
  const text = await fs.readFile(file, 'utf8')
  return JSON.parse(text.replace(/^\uFEFF/, ''))
}

async function callScript(script, payload, timeoutMs, signal) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-office-'))
  const request = path.join(tempDir, 'request.json')
  const result = path.join(tempDir, 'result.json')
  try {
    await fs.writeFile(request, JSON.stringify(payload), 'utf8')
    const code = await runPowerShell(script, request, result, timeoutMs, signal)
    const data = await readJson(result).catch(() => null)
    if (!data) throw new Error(`脚本没有返回结果（退出码 ${code}）。`)
    if (!data.ok) throw new Error(`操作失败（${data.stage ?? '未知阶段'}）：${data.error ?? '未知错误'}`)
    return data
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}

function tempRoot() {
  const roots = [os.tmpdir(), 'C:\\Windows\\Temp', path.join(process.env.ProgramData || 'C:\\ProgramData', 'Temp')]
  return roots.find((root) => /^[\x20-\x7E]+$/.test(root)) ?? roots[0]
}

/**
 * Convert a structure file with ChemDraw itself.
 */
export async function convertChemDraw(options) {
  const input = path.resolve(String(options.inputPath ?? ''))
  const output = path.resolve(String(options.outputPath ?? ''))
  const inExt = path.extname(input).toLowerCase()
  const outExt = path.extname(output).toLowerCase()
  if (!INPUT_EXTENSIONS.has(inExt)) {
    throw new Error(`不支持的输入格式：${inExt || '无扩展名'}。支持 ${[...INPUT_EXTENSIONS].join('、')}。`)
  }
  if (!OUTPUT_EXTENSIONS.has(outExt)) {
    throw new Error(`不支持的输出格式：${outExt || '无扩展名'}。支持 ${[...OUTPUT_EXTENSIONS].join('、')}。`)
  }
  await fs.access(input)
  if (!options.overwrite) {
    const existing = await fs.stat(output).catch(() => null)
    if (existing) throw new Error(`输出文件已存在：${output}。设置 overwrite=true 覆盖。`)
  }
  await fs.mkdir(path.dirname(output), { recursive: true })

  const tempDir = await fs.mkdtemp(path.join(tempRoot(), 'dsh-convert-'))
  const stagedIn = path.join(tempDir, `input${inExt}`)
  const stagedOut = path.join(tempDir, `output${outExt}`)
  try {
    await fs.copyFile(input, stagedIn)
    await callScript(OPEN_SAVE_SCRIPT, {
      inCdxml: stagedIn,
      outCdx: stagedOut,
      outPng: '',
    }, 180_000, options.signal)
    const stat = await fs.stat(stagedOut).catch(() => null)
    if (!stat || stat.size === 0) throw new Error('ChemDraw 没有写出转换结果。')
    await fs.copyFile(stagedOut, output)
    return {
      ok: true,
      input,
      output,
      format: outExt.slice(1),
      bytes: (await fs.stat(output)).size,
      message: `已用 ChemDraw 转换：${path.basename(input)} → ${path.basename(output)}`,
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * Insert a ChemDraw OLE object into Word or PowerPoint.
 */
export async function insertChemDraw(options) {
  const input = path.resolve(String(options.filePath ?? ''))
  const target = path.resolve(String(options.targetPath ?? ''))
  const targetExt = path.extname(target).toLowerCase()
  if (!['.docx', '.pptx'].includes(targetExt)) {
    throw new Error('目标文件必须是 .docx 或 .pptx。')
  }
  await fs.access(input)
  await fs.mkdir(path.dirname(target), { recursive: true })

  let cdx = input
  let tempCdx = ''
  let aspect = 1.4
  if (path.extname(input).toLowerCase() === '.cdxml') {
    try {
      const xml = await fs.readFile(input, 'utf8')
      const match = /<CDXML[\s\S]*?BoundingBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(xml)
      if (match) {
        const width = Number(match[3]) - Number(match[1])
        const height = Number(match[4]) - Number(match[2])
        if (width > 0 && height > 0) aspect = width / height
      }
    } catch {}
  }
  // Always round-trip through ChemDraw so the embedded OLE object carries the
  // ACS Document 1996 style, even when the input is an older .cdx/.cdxml.
  tempCdx = path.join(await fs.mkdtemp(path.join(tempRoot(), 'dsh-ole-')), 'structure.cdx')
  await convertChemDraw({
    inputPath: input,
    outputPath: tempCdx,
    overwrite: true,
    signal: options.signal,
  })
  cdx = tempCdx

  try {
    const data = await callScript(OFFICE_INSERT_SCRIPT, {
      kind: targetExt === '.docx' ? 'word' : 'powerpoint',
      target,
      cdx,
      slide: Number.isFinite(options.slide) ? Math.max(1, Math.round(options.slide)) : 0,
      aspect,
    }, 180_000, options.signal)
    return {
      ok: true,
      target,
      kind: data.kind,
      shape: {
        width: Number(data.shape?.width) || 0,
        height: Number(data.shape?.height) || 0,
      },
      bytes: (await fs.stat(target)).size,
      message: `已插入 ChemDraw OLE 对象：${path.basename(target)}${data.slide ? `（第 ${data.slide} 页）` : ''}`,
    }
  } finally {
    if (tempCdx) await fs.rm(path.dirname(tempCdx), { recursive: true, force: true }).catch(() => {})
  }
}
