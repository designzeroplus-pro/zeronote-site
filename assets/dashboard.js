// 운영자 대시보드: /api/dashboard(PostHog)와 GitHub 릴리스에서 숫자를 받아 그린다.
const TOKEN_KEY = 'zn-dashboard-token'
const PREFS_KEY = 'zn-dashboard-prefs'
const RELEASES = 'https://api.github.com/repos/designzeroplus-pro/zeronote-site/releases?per_page=100'
const SVG = 'http://www.w3.org/2000/svg'

const $ = (id) => document.getElementById(id)
const fmt = new Intl.NumberFormat('ko-KR')
const prefs = { days: 30, internal: false, ...readJson(localStorage.getItem(PREFS_KEY)) }
let current = null
let request = 0

function readJson(text) {
  try {
    return JSON.parse(text) ?? {}
  } catch {
    return {}
  }
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value
    else if (key === 'text') node.textContent = value
    else if (value !== undefined && value !== null) node.setAttribute(key, value)
  }
  for (const child of children) if (child != null) node.append(child)
  return node
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
  return node
}

const shortDate = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`
const longDate = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`)
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${'일월화수목금토'[d.getUTCDay()]})`
}

/* ---------- 로그인 ---------- */

function showLogin(message = '') {
  $('board').hidden = true
  $('logout').hidden = true
  $('login').hidden = false
  $('login-error').textContent = message
  $('password').focus()
}

function showBoard() {
  $('login').hidden = true
  $('board').hidden = false
  $('logout').hidden = false
}

const NOT_CONFIGURED =
  '대시보드 설정이 아직 끝나지 않았습니다. Vercel 환경 변수 DASHBOARD_PASSWORD와 POSTHOG_PERSONAL_API_KEY를 넣고 다시 배포하세요.'

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = event.submitter
  button.setAttribute('aria-disabled', 'true')
  $('login-error').textContent = ''
  try {
    const res = await fetch('/api/dashboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: $('password').value })
    })
    const body = await res.json().catch(() => ({}))
    if (res.ok && body.token) {
      localStorage.setItem(TOKEN_KEY, body.token)
      $('password').value = ''
      showBoard()
      load()
    } else if (body.error === 'not_configured') {
      $('login-error').textContent = NOT_CONFIGURED
    } else if (res.status === 401) {
      $('login-error').textContent = '비밀번호가 맞지 않습니다.'
    } else {
      $('login-error').textContent = `로그인하지 못했습니다 (HTTP ${res.status}).`
    }
  } catch {
    $('login-error').textContent = '인터넷 연결을 확인해 주세요.'
  } finally {
    button.removeAttribute('aria-disabled')
  }
})

$('logout').addEventListener('click', () => {
  localStorage.removeItem(TOKEN_KEY)
  showLogin()
})

/* ---------- 필터 ---------- */

function syncFilters() {
  for (const button of document.querySelectorAll('.seg button')) {
    const on = Number(button.dataset.days) === prefs.days
    button.setAttribute('aria-checked', String(on))
    button.tabIndex = on ? 0 : -1
  }
  $('internal').checked = prefs.internal
}

function setPrefs(next) {
  Object.assign(prefs, next)
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs))
  syncFilters()
  load()
}

for (const button of document.querySelectorAll('.seg button')) {
  button.addEventListener('click', () => setPrefs({ days: Number(button.dataset.days) }))
  button.addEventListener('keydown', (event) => {
    const buttons = [...document.querySelectorAll('.seg button')]
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = buttons[(buttons.indexOf(button) + step + buttons.length) % buttons.length]
    next.focus()
    setPrefs({ days: Number(next.dataset.days) })
  })
}
$('internal').addEventListener('change', (event) => setPrefs({ internal: event.target.checked }))
$('refresh').addEventListener('click', () => load({ fresh: true }))

/* ---------- 데이터 ---------- */

async function load({ fresh = false } = {}) {
  const token = localStorage.getItem(TOKEN_KEY)
  if (!token) return showLogin()
  // 받는 중에 기간을 바꾸면 마지막 요청의 결과만 쓴다
  const id = ++request
  const stale = () => id !== request
  $('board').classList.add('loading')
  $('board-error').textContent = ''
  $('updated').textContent = '불러오는 중…'
  const query = new URLSearchParams({ days: prefs.days, internal: prefs.internal ? '1' : '0' })
  if (fresh) query.set('fresh', '1')
  try {
    const res = await fetch(`/api/dashboard?${query}`, { headers: { authorization: `Bearer ${token}` } })
    const body = await res.json().catch(() => ({}))
    if (stale()) return
    if (res.status === 401) {
      localStorage.removeItem(TOKEN_KEY)
      return showLogin('다시 로그인해 주세요.')
    }
    if (!res.ok) {
      $('board-error').textContent =
        body.error === 'not_configured'
          ? NOT_CONFIGURED
          : body.error === 'posthog_failed'
            ? `PostHog에서 데이터를 받지 못했습니다${body.status ? ` (HTTP ${body.status})` : ''}. 개인 API 키와 권한을 확인해 주세요.`
            : `데이터를 받지 못했습니다 (HTTP ${res.status}).`
      $('updated').textContent = ''
      return
    }
    current = body
    render(body)
    const at = new Date(body.updatedAt)
    $('updated').textContent = `${at.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} 기준`
  } catch {
    if (stale()) return
    $('board-error').textContent = '인터넷 연결을 확인해 주세요.'
    $('updated').textContent = ''
  } finally {
    if (!stale()) $('board').classList.remove('loading')
  }
}

/* ---------- 지표 타일 ---------- */

function tile({ label, value, previous, days, lowerIsBetter = false, note }) {
  let delta
  if (note) {
    delta = el('p', { class: 'kpi-delta', text: note })
  } else {
    const diff = value - previous
    const good = lowerIsBetter ? diff < 0 : diff > 0
    const word = diff === 0 ? '같음' : `${diff > 0 ? '▲' : '▼'} ${fmt.format(Math.abs(diff))}`
    delta = el(
      'p',
      { class: 'kpi-delta' },
      `앞 ${days}일 ${fmt.format(previous)} · `,
      el('span', { class: diff === 0 ? '' : good ? 'up' : 'down', text: word })
    )
  }
  return el('article', { class: 'kpi' }, el('p', { class: 'kpi-label', text: label }), el('p', { class: 'kpi-value', text: value == null ? '–' : fmt.format(value) }), delta)
}

function renderKpis(data, downloads) {
  const k = (key) => data.kpi[key] ?? { current: 0, previous: 0 }
  const days = data.days
  $('site-kpis').replaceChildren(
    tile({ label: '방문', value: k('visits').current, previous: k('visits').previous, days }),
    tile({ label: '설치 파일 다운로드 클릭', value: k('downloads').current, previous: k('downloads').previous, days }),
    tile({
      label: 'GitHub 누적 다운로드',
      value: downloads?.total ?? null,
      note: downloads ? `최신 ${downloads.latestTag} ${fmt.format(downloads.latestTotal)}회` : 'GitHub에서 받는 중…'
    })
  )
  const failed = k('summary_failed')
  $('app-kpis').replaceChildren(
    tile({ label: '새 설치', value: k('installs').current, previous: k('installs').previous, days }),
    tile({ label: '활성 사용자', value: k('active').current, previous: k('active').previous, days }),
    tile({ label: '녹음 시작', value: k('recordings').current, previous: k('recordings').previous, days }),
    tile({ label: '회의록 요약', value: k('summaries').current, previous: k('summaries').previous, days }),
    tile({ label: '요약 실패', value: failed.current, previous: failed.previous, days, lowerIsBetter: true })
  )
  $('app-empty').hidden = k('active').current + k('installs').current > 0
}

/* ---------- 툴팁 ---------- */

const tip = $('tip')

function showTip(rows, title, anchor) {
  tip.replaceChildren(
    ...(title ? [el('div', { class: 'tip-title', text: title })] : []),
    ...rows.map(([value, label, keyed]) =>
      el('div', { class: 'tip-row' }, el('i', { class: `tip-key${keyed ? '' : ' none'}` }), el('b', { text: value }), el('span', { text: label }))
    )
  )
  tip.hidden = false
  const box = anchor.getBoundingClientRect()
  const w = tip.offsetWidth
  const h = tip.offsetHeight
  let left = box.left + box.width / 2 - w / 2
  left = Math.max(8, Math.min(left, innerWidth - w - 8))
  let top = box.top - h - 10
  if (top < 8) top = box.bottom + 10
  tip.style.left = `${left}px`
  tip.style.top = `${top}px`
}

function hideTip() {
  tip.hidden = true
}

/* ---------- 날짜별 막대 차트 ---------- */

function niceScale(max) {
  if (max <= 0) return { top: 4, step: 1 }
  const rough = max / 4
  const pow = 10 ** Math.floor(Math.log10(rough))
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= rough && s >= 1) ?? pow * 10
  return { top: Math.ceil(max / step) * step, step }
}

function barPath(x, y, w, h, r) {
  r = Math.min(r, w / 2, h)
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

/**
 * points: [{ date, value }], tipRows(point) → [[값, 이름, 선 표시 여부]], unit: 표 머리글
 */
function columnChart(host, { points, label, tipRows, columns }) {
  host.replaceChildren()
  const width = Math.max(host.clientWidth, 280)
  const height = 210
  const m = { top: 10, right: 4, bottom: 26, left: 34 }
  const plotW = width - m.left - m.right
  const plotH = height - m.top - m.bottom
  const max = Math.max(0, ...points.map((p) => p.value))
  const { top, step } = niceScale(max)
  const y = (v) => m.top + plotH - (v / top) * plotH
  const slot = plotW / points.length
  const barW = Math.min(24, Math.max(2, slot * 0.62))
  const total = points.reduce((sum, p) => sum + p.value, 0)

  const root = svg('svg', {
    viewBox: `0 0 ${width} ${height}`,
    height,
    tabindex: '0',
    role: 'img',
    'aria-label': `${label}: ${points.length}일 동안 합계 ${fmt.format(total)}, 가장 많은 날 ${fmt.format(max)}. 왼쪽·오른쪽 화살표로 날짜별 값을 볼 수 있습니다.`
  })

  for (let v = 0; v <= top; v += step) {
    const yy = Math.round(y(v)) + 0.5
    if (v > 0) root.append(svg('line', { class: 'grid-line', x1: m.left, x2: width - m.right, y1: yy, y2: yy }))
    const t = svg('text', { class: 'tick', x: m.left - 8, y: yy + 4, 'text-anchor': 'end' })
    t.textContent = fmt.format(v)
    root.append(t)
  }

  const band = svg('rect', { class: 'hover-band', y: m.top, height: plotH, width: slot, visibility: 'hidden' })
  root.append(band)

  const bars = points.map((p, i) => {
    const x = m.left + i * slot + (slot - barW) / 2
    const h = (p.value / top) * plotH
    const bar = svg('path', { class: 'bar', d: h > 0 ? barPath(x, y(p.value), barW, h, 4) : '' })
    root.append(bar)
    return bar
  })

  const baseY = Math.round(m.top + plotH) + 0.5
  root.append(svg('line', { class: 'base-line', x1: m.left, x2: width - m.right, y1: baseY, y2: baseY }))

  // 날짜 눈금: 너무 빽빽하지 않게 고르게, 마지막 날은 항상
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotW / 56))))
  points.forEach((p, i) => {
    const last = i === points.length - 1
    if (!last && (points.length - 1 - i) % every !== 0) return
    if (!last && points.length - 1 - i < every * 0.6) return
    const t = svg('text', { class: 'tick', x: m.left + i * slot + slot / 2, y: height - 6, 'text-anchor': 'middle' })
    t.textContent = shortDate(p.date)
    root.append(t)
  })

  let active = -1
  const select = (i) => {
    if (active >= 0) bars[active].classList.remove('on')
    active = i
    if (i < 0) {
      band.setAttribute('visibility', 'hidden')
      return hideTip()
    }
    bars[i].classList.add('on')
    band.setAttribute('x', m.left + i * slot)
    band.setAttribute('visibility', 'visible')
    showTip(tipRows(points[i]), longDate(points[i].date), hits[i])
  }

  const hits = points.map((p, i) => {
    const hit = svg('rect', { class: 'hit', x: m.left + i * slot, y: m.top, width: slot, height: plotH })
    hit.addEventListener('pointerenter', () => select(i))
    root.append(hit)
    return hit
  })
  root.addEventListener('pointerleave', () => select(-1))
  root.addEventListener('focus', () => select(active >= 0 ? active : points.length - 1))
  root.addEventListener('blur', () => select(-1))
  root.addEventListener('keydown', (event) => {
    const move = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[event.key]
    if (event.key === 'Escape') return select(-1)
    if (move === undefined) return
    event.preventDefault()
    const base = active < 0 ? points.length - 1 : active
    select(Math.max(0, Math.min(points.length - 1, move === -Infinity ? 0 : move === Infinity ? points.length - 1 : base + move)))
  })

  host.append(root, tableView(columns, [...points].reverse().map((p) => [longDate(p.date), ...p.cells])))
}

function tableView(columns, rows) {
  const table = el(
    'table',
    { class: 'data' },
    el('thead', {}, el('tr', {}, ...columns.map((c) => el('th', { scope: 'col', text: c })))),
    el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', { text: typeof c === 'number' ? fmt.format(c) : c })))))
  )
  return el('details', { class: 'table-view' }, el('summary', { text: '표로 보기' }), el('div', { class: 'table-wrap' }, table))
}

/* ---------- 순위 막대 ---------- */

function rankList(host, items, { unit = '', max, tip: tipFor } = {}) {
  host.replaceChildren()
  if (!items.length) {
    host.append(el('li', { class: 'empty', text: '이 기간에 기록이 없습니다.' }))
    return
  }
  const top = max ?? Math.max(...items.map((i) => i.value), 1)
  for (const item of items) {
    const pct = top > 0 ? (item.value / top) * 100 : 0
    const row = el(
      'li',
      { tabindex: '0', 'aria-label': `${item.label}: ${fmt.format(item.value)}${unit}` },
      el('span', { class: 'name', text: item.label, title: item.label }),
      el('span', { class: 'track' }, el('span', { class: `fill${item.value ? '' : ' zero'}`, style: `width:${pct}%` })),
      el('span', { class: 'val', text: `${fmt.format(item.value)}${unit}` })
    )
    if (tipFor) {
      const open = () => showTip(tipFor(item), item.label, row.querySelector('.track'))
      row.addEventListener('pointerenter', open)
      row.addEventListener('focus', open)
      row.addEventListener('pointerleave', hideTip)
      row.addEventListener('blur', hideTip)
    }
    host.append(row)
  }
}

const SOURCE_NAMES = {
  $direct: '직접 방문·앱 링크',
  'l.threads.com': 'Threads',
  'www.threads.net': 'Threads',
  'www.facebook.com': 'Facebook',
  'l.facebook.com': 'Facebook',
  'lm.facebook.com': 'Facebook',
  'www.instagram.com': 'Instagram',
  'l.instagram.com': 'Instagram',
  't.co': 'X (Twitter)',
  'www.google.com': 'Google 검색',
  'search.naver.com': '네이버 검색',
  'm.search.naver.com': '네이버 검색',
  'www.youtube.com': 'YouTube',
  'github.com': 'GitHub',
  'vercel.com': 'Vercel'
}
const PAGE_NAMES = { '/': '홈', '/download': '다운로드', '/privacy': '개인정보처리방침', '/changelog': '변경 기록' }
const FILE_NAMES = { 'mac-arm64': 'macOS (Apple 칩)', 'mac-intel': 'macOS (Intel)', windows: 'Windows' }
const OS_NAMES = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }
const ENGINE_NAMES = { local: '로컬 모델', claude: 'Claude', openai: 'ChatGPT', ollama: 'Ollama' }
const ERROR_NAMES = {
  auth: '키·로그인',
  quota: '사용량 한도',
  network: '네트워크',
  too_long: '너무 긴 회의',
  disk: '저장 공간',
  cancelled: '취소',
  other: '기타'
}

const sourceName = (key) =>
  key.startsWith('utm: ') ? `${key.slice(5)} (utm)` : SOURCE_NAMES[key] ?? key.replace(/^www\./, '')

function failureName(key) {
  const [engine, error] = key.split(' · ')
  return `${ENGINE_NAMES[engine] ?? engine} · ${ERROR_NAMES[error] ?? error}`
}

function versionSort(a, b) {
  const pa = a.name.split('.').map(Number)
  const pb = b.name.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((pb[i] || 0) !== (pa[i] || 0)) return (pb[i] || 0) - (pa[i] || 0)
  return 0
}

/* ---------- GitHub 다운로드 ---------- */

let github = null

async function loadGithub() {
  try {
    const res = await fetch(RELEASES, { headers: { accept: 'application/vnd.github+json' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const releases = (await res.json()).filter((r) => !r.draft && /^v\d+\.\d+\.\d+$/.test(r.tag_name))
    releases.sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''))
    const rows = releases.map((r) => {
      const count = (test) => r.assets.filter((a) => test(a.name)).reduce((sum, a) => sum + a.download_count, 0)
      const arm = count((n) => /\.dmg$/i.test(n) && /arm64/i.test(n))
      const intel = count((n) => /\.dmg$/i.test(n) && !/arm64/i.test(n))
      const win = count((n) => /\.exe$/i.test(n))
      return { tag: r.tag_name, date: r.published_at.slice(0, 10), arm, intel, win, total: arm + intel + win }
    })
    const sum = (key) => rows.reduce((s, r) => s + r[key], 0)
    github = { rows, total: sum('total'), latestTag: rows[0]?.tag ?? '', latestTotal: rows[0]?.total ?? 0, sum }
  } catch (error) {
    github = { error: String(error.message ?? error) }
  }
  renderGithub()
  if (current) renderKpis(current, github.error ? null : github)
}

function renderGithub() {
  const host = $('github')
  if (!github) return host.replaceChildren(el('p', { class: 'empty', text: 'GitHub에서 받는 중…' }))
  if (github.error) return host.replaceChildren(el('p', { class: 'empty', text: `GitHub 다운로드 수를 받지 못했습니다 (${github.error}). 잠시 뒤 새로고침해 주세요.` }))
  const head = ['버전', '올린 날', 'macOS (Apple 칩)', 'macOS (Intel)', 'Windows', '합계']
  const table = el(
    'table',
    { class: 'data' },
    el('thead', {}, el('tr', {}, ...head.map((c) => el('th', { scope: 'col', text: c })))),
    el(
      'tbody',
      {},
      ...github.rows.map((r) =>
        el('tr', {}, ...[r.tag, r.date.replaceAll('-', '. ') + '.', r.arm, r.intel, r.win, r.total].map((c) => el('td', { text: typeof c === 'number' ? fmt.format(c) : c })))
      )
    ),
    el(
      'tfoot',
      {},
      el('tr', {}, ...['합계', '', github.sum('arm'), github.sum('intel'), github.sum('win'), github.total].map((c) => el('td', { text: typeof c === 'number' ? fmt.format(c) : c })))
    )
  )
  host.replaceChildren(table)
}

/* ---------- 전체 그리기 ---------- */

function render(data) {
  renderKpis(data, github && !github.error ? github : null)

  columnChart($('site-chart'), {
    label: '날짜별 방문',
    points: data.siteDaily.map((d) => ({ date: d.date, value: d.visits, downloads: d.downloads, cells: [d.visits, d.downloads] })),
    tipRows: (p) => [
      [fmt.format(p.value), '방문', true],
      [fmt.format(p.downloads), '다운로드 클릭', false]
    ],
    columns: ['날짜', '방문', '다운로드 클릭']
  })
  rankList($('referrers'), data.referrers.map((r) => ({ label: sourceName(r.name), value: r.value })))
  rankList($('pages'), data.pages.map((p) => ({ label: PAGE_NAMES[p.name] ?? p.name, value: p.value })))

  columnChart($('app-chart'), {
    label: '날짜별 활성 사용자',
    points: data.appDaily.map((d) => ({ date: d.date, value: d.active, installs: d.installs, cells: [d.active, d.installs] })),
    tipRows: (p) => [
      [fmt.format(p.value), '활성 사용자', true],
      [fmt.format(p.installs), '새 설치', false]
    ],
    columns: ['날짜', '활성 사용자', '새 설치']
  })

  const f = data.funnel
  const steps = [
    ['설치', f.installs],
    ['시작 안내 마침', f.onboarding],
    ['받아쓰기 모델 받기', f.model],
    ['첫 녹음', f.recording],
    ['받아쓰기 완료', f.transcript],
    ['회의록 요약', f.summary]
  ]
  rankList(
    $('funnel'),
    f.installs ? steps.map(([label, value]) => ({ label, value })) : [],
    {
      unit: '명',
      max: f.installs,
      tip: (item) => [[`${Math.round((item.value / f.installs) * 100)}%`, `설치 ${fmt.format(f.installs)}명 중 ${fmt.format(item.value)}명`, true]]
    }
  )
  rankList($('versions'), [...data.versions].sort(versionSort).map((v) => ({ label: `v${v.name}`, value: v.value })), { unit: '명' })
  rankList($('os'), data.os.map((o) => ({ label: OS_NAMES[o.name] ?? o.name, value: o.value })), { unit: '명' })
  rankList($('failures'), data.failures.map((x) => ({ label: failureName(x.name), value: x.value })), { unit: '회' })
}

let resizeTimer
addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => current && render(current), 150)
})
addEventListener('scroll', hideTip, { passive: true })

/* ---------- 시작 ---------- */

syncFilters()
renderGithub()
if (localStorage.getItem(TOKEN_KEY)) {
  showBoard()
  load()
} else {
  showLogin()
}
loadGithub()
