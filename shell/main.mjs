// 맥 앱 껍데기: 창 하나, 메뉴, 알림, Dock 숫자. 판단은 서버가 하고 여기는 몇 달에 한 번 바뀐다.
import { app, BrowserWindow, Menu, Notification, ipcMain, net, screen, session, shell, systemPreferences } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const state = process.env.GYEOLJAE_STATE ?? join(homedir(), '.local/state/gyeoljae')
const connFile = join(state, 'conn.json')
const boundsFile = join(state, 'window.json')
const serverLog = join(state, 'server.log')
/** 시험: 창을 보이지도, 초점을 뺏지도 않는다 */
const HIDDEN = process.env.ADE_HIDDEN === '1'
const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }
/** 저장소와 node 자리. 앱을 만들 때 적어 넣는다(scripts/app.mjs) */
const where = readJson(join(here, 'where.json')) ?? { repo: join(here, '..'), node: 'node' }

mkdirSync(state, { recursive: true, mode: 0o700 })
app.setName('ADE')
app.setPath('userData', join(state, 'chromium'))
if (HIDDEN) app.setActivationPolicy('accessory')
// 가려졌다 돌아온 창이 입력을 안 받는 문제(electron#56266) 회피. 고쳐진 판이 나오면 뺀다
app.commandLine.appendSwitch('disable-features', 'MacWebContentsOcclusion')
// 앱을 다시 만들면 서명이 바뀌어 열쇠고리 창이 뜬다. 브라우저 쪽에 남길 비밀이 없으므로 열쇠고리를 쓰지 않는다
app.commandLine.appendSwitch('use-mock-keychain')

let win = null
let quitting = false
let origin = null
let token = null

const isOurs = (url) => { try { return origin !== null && new URL(url).origin === origin } catch { return false } }

function readConn() {
  try {
    const conn = readJson(connFile)
    const url = new URL(conn.url)
    // 파일이 잘못돼도 열쇠가 이 맥 밖으로 나가지 않게 한다
    if (url.hostname !== '127.0.0.1' || !conn.token) return null
    return { origin: url.origin, port: url.port, token: conn.token }
  } catch { return null }
}

function savedBounds() {
  const b = readJson(boundsFile)
  if (!b) return { width: 1440, height: 900 }
  // 떼어 낸 모니터 자리라면 크기만 살린다
  const visible = screen.getAllDisplays().some(({ workArea: a }) =>
    b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 1 && b.y < a.y + a.height - 40)
  return visible ? b : { width: b.width, height: b.height }
}

let boundsTimer
function rememberBounds() {
  clearTimeout(boundsTimer)
  boundsTimer = setTimeout(() => {
    if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return
    writeFileSync(boundsFile + '.tmp', JSON.stringify(win.getNormalBounds()), { mode: 0o600 })
    renameSync(boundsFile + '.tmp', boundsFile)
  }, 300)
}

// 대기 화면에 지금 무엇을 기다리는지와 실패한 까닭을 적는다
let status = { now: '화면 서버에 붙는 중입니다', why: '' }
function say(now, why = status.why) { status = { now, why }; paint() }
function paint() {
  if (!win || win.isDestroyed() || !win.webContents.getURL().startsWith('file:')) return
  // 대기 화면이 아직 덜 떴으면 지나간다. 다 뜨면 did-finish-load 가 다시 적는다
  win.webContents.executeJavaScript(`window.show?.(${JSON.stringify({ ...status, log: serverLog })})`).catch(() => {})
}

let loadSeq = 0
let up = false // 우리 서버임을 확인했고 알림 줄이 이어져 있다. 이때만 서버 화면을 읽고 열쇠를 붙인다
let ready = false // 화면이 다 읽혀 알림의 자리를 받을 수 있다
async function load() {
  if (!win || win.isDestroyed()) return
  ready = false
  const seq = ++loadSeq // 겹쳐 부르면 앞선 것은 ERR_ABORTED 로 끝난다. 그걸 '서버 죽음'으로 읽으면 안 된다
  let failed = false
  if (up) {
    try { return await win.loadURL(origin + '/') } catch (error) {
      if (seq !== loadSeq || error.code === 'ERR_ABORTED' || !win || win.isDestroyed()) return
      console.error('화면을 못 읽었습니다', String(error))
      failed = true
    }
  }
  await win.loadFile(join(here, 'offline.html')).catch(() => {})
  if (failed && up && seq === loadSeq) setTimeout(load, 1000)
}
const showsFile = () => win.webContents.getURL().startsWith('file:')

// 알림을 누른 자리. 화면이 다 읽히기 전에 보내면 사라지므로 붙들어 둔다
let pending = null
function flush() {
  if (pending === null || !ready || !win) return
  win.webContents.send('ade:goto', pending)
  pending = null
}

function front() {
  if (HIDDEN) return
  if (win.isMinimized()) win.restore()
  win.show()
  app.focus({ steal: true })
}

function openWindow() {
  if (win && !win.isDestroyed()) return front()
  ready = false
  win = new BrowserWindow({
    ...savedBounds(), minWidth: 480, minHeight: 360, show: false, backgroundColor: '#282c34',
    webPreferences: {
      preload: join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false,
    },
  })
  win.once('ready-to-show', () => { if (!HIDDEN) win.show() })
  win.on('resize', rememberBounds)
  win.on('move', rememberBounds)
  // 닫기 = 숨기기. 전체 화면째 숨기면 검은 화면이 남아 먼저 빠져나온다
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    if (!win.isFullScreen()) return win.hide()
    win.once('leave-full-screen', () => win.hide())
    win.setFullScreen(false)
  })
  win.on('closed', () => { win = null; ready = false })
  const web = win.webContents
  // 막은 바깥 이동에도 시작 알림은 오므로, 화면이 실제로 바뀐 때(did-navigate)만 준비를 거둔다
  web.on('did-navigate', () => { ready = false })
  web.on('did-finish-load', () => { ready = isOurs(web.getURL()); flush(); paint() })
  web.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') setTimeout(load, 500) })
  web.on('will-navigate', (e, url) => { if (!isOurs(url)) { e.preventDefault(); openOutside(url) } })
  web.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' } })
  void load()
}

function openOutside(url) {
  let scheme
  try { scheme = new URL(url).protocol } catch { return }
  if (['http:', 'https:', 'ingstory:', 'mailto:'].includes(scheme)) void shell.openExternal(url)
}

// 여기 없는 조합(⌘W·⌘T·⌘N·⌘K·⌘숫자 …)은 전부 화면의 keydown 으로 간다
function installMenu() {
  const item = (role, label, accelerator) => ({ role, label, accelerator })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'ADE', submenu: [item('hide', 'ADE 가리기', 'Cmd+H'), { type: 'separator' }, item('quit', 'ADE 종료', 'Cmd+Q')] },
    { label: '편집', submenu: [
      item('undo', '실행 취소', 'Cmd+Z'), { type: 'separator' },
      item('cut', '오려 두기', 'Cmd+X'), item('copy', '복사', 'Cmd+C'), item('paste', '붙여넣기', 'Cmd+V'), item('selectAll', '모두 선택', 'Cmd+A')] },
    { label: '보기', submenu: [item('togglefullscreen', '전체 화면', 'Ctrl+Cmd+F')] },
    { label: '창', submenu: [item('minimize', '최소화', 'Cmd+M'), { label: '창 열기', click: () => openWindow() }] },
  ]))
}

// 서버가 안 떠 있으면 띄운다. 띄운 서버가 곧 꺼지기를 되풀이해도 몰아치지 않게 간격을 두 배씩 늘린다
let starting = false
let nextStart = 0
let gap = 1000
function bootServer() {
  if (starting || quitting || Date.now() < nextStart) return
  starting = true
  const boot = join(where.repo, 'src/boot.ts')
  say('서버를 띄우는 중입니다')
  execFile(where.node, [boot, 'server'], { cwd: homedir(), timeout: 40_000 }, (error, _out, stderr) => {
    starting = false
    nextStart = Date.now() + gap
    gap = Math.min(gap * 2, 60_000)
    if (!error) return say('서버가 켜지기를 기다리고 있습니다', '')
    // 옛 서버 화면에 머물러 있으면 까닭을 볼 길이 없다
    if (!up && win && !showsFile()) void load()
    const said = stderr.split('\n').filter((l) => /[가-힣]/.test(l) && !/^\s+at /.test(l)).slice(-3).join('\n')
    say('서버를 띄우지 못했습니다. 잠시 뒤 다시 시도합니다',
      !existsSync(boot) ? `${boot} 파일이 없습니다. 저장소 자리가 바뀌었으면 앱을 다시 만들어 주세요.`
        : error.code === 'ENOENT' ? `node 를 찾지 못했습니다(${where.node}). 앱을 다시 만들어 주세요.`
          : said || '까닭을 알 수 없습니다. 아래 기록을 봐 주세요.')
  })
}

const notes = new Map()
function heard(ev) {
  if (ev.type === 'badge') app.dock?.setBadge(ev.count > 99 ? '99+' : ev.count > 0 ? String(ev.count) : ev.count === 0 ? '' : '?')
  else if (ev.type === 'reload') void load()
  else if (ev.type === 'notify') {
    const n = new Notification({ id: ev.id, title: ev.title, body: ev.body, silent: !!ev.silent })
    notes.set(ev.id, n) // 참조를 놓으면 눌러도 click 이 안 온다
    n.on('click', () => { notes.delete(ev.id); pending = ev.path; openWindow(); flush() })
    n.on('close', () => notes.delete(ev.id))
    n.on('failed', (_e, error) => console.error('알림을 띄우지 못했습니다', error))
    n.show()
  }
}

// 배지·알림은 화면이 아니라 여기서 서버를 직접 듣는다. 창을 숨기거나 화면이 죽어도 숫자가 맞아야 해서다
async function listen() {
  while (!quitting) {
    let since = 0, ping, stalled = false
    const stop = new AbortController()
    // 포트만 잡고 대답하지 않는 서버에 매달리지 않는다
    const first = setTimeout(() => stop.abort(), 5000)
    try {
      const conn = readConn()
      if (!conn) throw new Error('접속 파일 없음')
      // 열쇠를 안다는 것을 저쪽이 먼저 보인 뒤에만 열쇠를 보낸다(src/boot.ts 의 proof 와 같은 계산)
      const n = randomBytes(16).toString('hex')
      const hello = await net.fetch(`${conn.origin}/hello?n=${n}`, { signal: stop.signal })
      if ((await hello.text()) !== createHmac('sha256', conn.token).update(`ade:${conn.port}:${n}`).digest('hex')) throw new Error(`우리 서버가 아닙니다(응답 ${hello.status})`)
      const res = await net.fetch(conn.origin + '/shell/events', { headers: { authorization: 'Bearer ' + conn.token }, signal: stop.signal })
      if (!res.ok || !res.headers.get('content-type')?.startsWith('text/event-stream')) throw new Error(`응답 ${res.status}`)
      clearTimeout(first)
      origin = conn.origin
      token = conn.token
      up = true
      since = Date.now()
      // 대기 화면이거나 포트가 바뀌었으면 화면을 읽는다
      if (win && !isOurs(win.webContents.getURL())) void load()
      const reader = res.body.getReader()
      stop.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}))
      // 멈춘 서버는 줄을 끊지 않으므로 따로 물어본다. 대답이 오기만 하면 살아 있는 것이다
      ping = setInterval(() => {
        net.fetch(conn.origin + '/favicon.ico', { signal: AbortSignal.timeout(20_000) })
          .then((r) => r.body?.cancel(), () => { stalled = true; stop.abort() })
      }, 15_000)
      let buf = ''
      const dec = new TextDecoder()
      for (let r; !(r = await reader.read()).done;) {
        buf += dec.decode(r.value, { stream: true })
        for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
          const line = buf.slice(0, i)
          if (line.startsWith('data: ')) heard(JSON.parse(line.slice(6)))
        }
      }
    } catch (error) { console.error('서버에 붙지 못했거나 끊겼습니다', String(error)) }
    clearTimeout(first)
    clearInterval(ping)
    stop.abort()
    up = false
    app.dock?.setBadge('?') // 모르는 것을 0 으로 보이지 않는다
    // 멈춘 서버의 화면은 눌러도 반응이 없으므로 바로 대기 화면으로 간다
    if (stalled) void load()
    if (since) {
      if (Date.now() - since > 60_000) gap = 1000
      // 누가 서버를 다시 켜는 중일 수 있어 잠깐 기다렸다 띄운다
      nextStart = Math.max(nextStart, Date.now() + gap)
      say('서버와 끊겨 다시 붙는 중입니다', '')
    }
    bootServer()
    await new Promise((r) => setTimeout(r, 1000))
  }
}

function start() {
  // 글자를 길게 누르면 뜨는 창 대신 키가 반복되게 한다. 이 앱의 설정에만 적힌다
  systemPreferences.setUserDefault('ApplePressAndHoldEnabled', 'boolean', false)
  // 열쇠는 우리 서버로 가는 요청에만 붙인다
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['http://127.0.0.1/*', 'ws://127.0.0.1/*'] },
    (d, cb) => cb({ requestHeaders: up && isOurs(d.url.replace(/^ws/, 'http')) ? { ...d.requestHeaders, Authorization: 'Bearer ' + token } : d.requestHeaders }))
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb, d) => cb(isOurs(d.requestingUrl ?? '') && ['clipboard-read', 'clipboard-sanitized-write', 'local-fonts'].includes(perm)))
  installMenu()
  app.dock?.setBadge('?')
  openWindow()
  void listen()
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => openWindow())
  app.on('activate', () => openWindow())
  // 쓰시던 답은 화면의 저장소에 있다. 아래에서 강제로 끝내기 전에 파일로 옮겨 둔다
  app.on('before-quit', () => { quitting = true; session.defaultSession.flushStorageData() })
  // 창이 사라진 뒤에도 크로미움이 뒤쪽 저장을 기다리며 30초 넘게 남은 적이 있다. 남아 있는 동안은 앱을 다시 켜실 수 없다
  app.on('quit', () => { spawn('/bin/sh', ['-c', `sleep 3; kill -9 ${process.pid}`], { detached: true, stdio: 'ignore' }).unref() })
  app.on('window-all-closed', () => {})
  ipcMain.on('ade:hide', () => win?.close()) // 전체 화면에서 빠져나오는 일까지 닫기와 똑같이 한다
  ipcMain.on('ade:open', (_e, url) => openOutside(url))
  // 최상위 await 로 ready 를 기다리면 영영 안 온다(진입 모듈 평가가 끝나야 ready 가 난다)
  void app.whenReady().then(start)
}
