// 운영자 대시보드 데이터 (/dashboard). PostHog에서 홈페이지·앱 지표를 모아 한 번에 돌려준다.
// Vercel 환경 변수:
//   DASHBOARD_PASSWORD          대시보드 비밀번호
//   POSTHOG_PERSONAL_API_KEY    PostHog 개인 API 키 (phx_…, 읽기 전용 Query 권한이면 충분)
import crypto from 'node:crypto'

const POSTHOG = 'https://us.posthog.com'
const PROJECT = '742110'
const TZ = 'Asia/Seoul'
const TOKEN_DAYS = 30
const CACHE_MS = 5 * 60_000
const PERIODS = [7, 30, 90]
const cache = new Map()

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }
  })

const digest = (value) => crypto.createHash('sha256').update(String(value)).digest()
const sameText = (a, b) => crypto.timingSafeEqual(digest(a), digest(b))
const sign = (exp, secret) => crypto.createHmac('sha256', secret).update(`zeronote-dashboard:${exp}`).digest('base64url')

function validToken(req, secret) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const [exp, sig] = token.split('.')
  if (!/^\d{13}$/.test(exp ?? '') || !sig || Number(exp) < Date.now()) return false
  return sameText(sig, sign(exp, secret))
}

function configured() {
  return Boolean(process.env.DASHBOARD_PASSWORD && process.env.POSTHOG_PERSONAL_API_KEY)
}

/** 비밀번호 확인 → 30일 동안 쓰는 토큰 */
export async function POST(req) {
  if (!configured()) return json({ error: 'not_configured' }, 503)
  const password = process.env.DASHBOARD_PASSWORD
  let body = {}
  try {
    body = await req.json()
  } catch {
    /* 빈 요청 */
  }
  if (typeof body.password !== 'string' || !sameText(body.password, password)) {
    // 비밀번호를 빠르게 대입해 보지 못하게 늦춘다
    await new Promise((resolve) => setTimeout(resolve, 1500))
    return json({ error: 'wrong_password' }, 401)
  }
  const exp = String(Date.now() + TOKEN_DAYS * 86_400_000)
  return json({ token: `${exp}.${sign(exp, password)}` })
}

export async function GET(req) {
  if (!configured()) return json({ error: 'not_configured' }, 503)
  if (!validToken(req, process.env.DASHBOARD_PASSWORD)) return json({ error: 'unauthorized' }, 401)

  const params = new URL(req.url).searchParams
  const days = PERIODS.includes(Number(params.get('days'))) ? Number(params.get('days')) : 30
  const internal = params.get('internal') === '1'
  const key = `${days}:${internal}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS && params.get('fresh') !== '1') return json(hit.data)

  try {
    const { main, funnel } = buildQueries(days, internal)
    const [rows, steps] = await Promise.all([hogql(main), hogql(funnel)])
    const data = shape(days, internal, rows, steps[0] ?? [])
    cache.set(key, { at: Date.now(), data })
    return json(data)
  } catch (error) {
    console.error('dashboard query failed', error)
    return json({ error: 'posthog_failed', status: error.status ?? null }, 502)
  }
}

async function hogql(query) {
  const res = await fetch(`${POSTHOG}/api/projects/${PROJECT}/query/`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.POSTHOG_PERSONAL_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query }, name: 'zeronote-dashboard' }),
    signal: AbortSignal.timeout(25_000)
  })
  if (!res.ok) {
    const error = new Error(`PostHog query returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
    error.status = res.status
    throw error
  }
  return (await res.json()).results ?? []
}

/** 기간은 한국 시간 달력 기준: 오늘을 포함한 최근 N일, 비교는 그 앞의 N일 */
export function buildQueries(days, includeInternal) {
  const START = `(toStartOfDay(toTimeZone(now(), '${TZ}')) - interval ${days - 1} day)`
  const PREV = `(${START} - interval ${days} day)`
  const CUR = `timestamp >= ${START}`
  const BOTH = `timestamp >= ${PREV}`
  const DAY = `toString(toDate(toTimeZone(timestamp, '${TZ}')))`
  // 앱: 설치마다 무작위 ID. PostHog에서 내부·테스트 사용자로 표시한 설치는 뺀다
  const APP =
    `properties.$lib = 'zeronote-desktop'` +
    (includeInternal ? '' : ` and person_id not in (select id from persons where properties.$internal_or_test_user = true)`)
  // 사이트: 검색 로봇·로컬·미리보기 주소는 뺀다
  const SITE =
    `properties.$lib = 'web' and ifNull(properties.$browser, '') != ''` +
    ` and not (toString(properties.$raw_user_agent) ilike '%bot%')` +
    ` and not (properties.$host ilike '%localhost%' or properties.$host like '127.%'` +
    ` or (properties.$host like '%.vercel.app' and properties.$host != 'zeronote-app.vercel.app'))`
  const FILE = `properties.file != 'none'`
  const kpi = (key, agg, from) =>
    `select 'kpi' as s, '${key}' as k, toFloat(${agg(CUR)}) as a, toFloat(${agg(`not (${CUR})`)}) as b from events where ${from} and ${BOTH}`
  const list = (section, keyExpr, valueExpr, from) =>
    `select '${section}' as s, ${keyExpr} as k, toFloat(${valueExpr}) as a, toFloat(0) as b from events where ${from} and ${CUR} group by k`
  // /zeronote-site/download.html, /download, /index.html → /download, /download, /
  const PATH = ['^/zeronote-site', '\\\\.html$', '/index$', '/$'].reduce(
    (expr, pattern) => `replaceRegexpOne(${expr}, '${pattern}', '')`,
    'toString(properties.$pathname)'
  )
  const PAGE = `if(${PATH} = '', '/', ${PATH})`
  const SOURCE =
    `multiIf(ifNull(properties.utm_source, '') != '', concat('utm: ', toString(properties.utm_source)),` +
    ` ifNull(properties.$referring_domain, '$direct') = '$direct', '$direct', toString(properties.$referring_domain))`
  const OWN = `ifNull(properties.$referring_domain, '') not in ('zeronote-app.vercel.app', 'zeronote-app.netlify.app', 'designzeroplus-pro.github.io')`

  const main = [
    kpi('visits', (c) => `countDistinctIf(distinct_id, ${c})`, `event = '$pageview' and ${SITE}`),
    kpi('downloads', (c) => `countIf(${c})`, `event = 'download_clicked' and ${FILE} and ${SITE}`),
    kpi('installs', (c) => `countDistinctIf(person_id, ${c})`, `event = 'app_installed' and ${APP}`),
    kpi('active', (c) => `countDistinctIf(person_id, ${c})`, `event = 'app_active' and ${APP}`),
    kpi('recordings', (c) => `countIf(${c})`, `event = 'recording_started' and ${APP}`),
    kpi('summaries', (c) => `countIf(${c})`, `event = 'summary_completed' and ${APP}`),
    kpi('summary_failed', (c) => `countIf(${c})`, `event = 'summary_failed' and ${APP}`),
    `select 'site_day' as s, ${DAY} as k, toFloat(countDistinctIf(distinct_id, event = '$pageview')) as a,` +
      ` toFloat(countIf(event = 'download_clicked' and ${FILE})) as b` +
      ` from events where event in ('$pageview', 'download_clicked') and ${SITE} and ${CUR} group by k`,
    `select 'app_day' as s, ${DAY} as k, toFloat(countDistinctIf(person_id, event = 'app_active')) as a,` +
      ` toFloat(countDistinctIf(person_id, event = 'app_installed')) as b` +
      ` from events where event in ('app_active', 'app_installed') and ${APP} and ${CUR} group by k`,
    list('ref', SOURCE, 'count(distinct distinct_id)', `event = '$pageview' and ${SITE} and ${OWN}`),
    list('page', PAGE, 'count()', `event = '$pageview' and ${SITE}`),
    list('version', 'toString(properties.app_version)', 'count(distinct person_id)', `event = 'app_active' and ${APP}`),
    list('os', 'toString(properties.os)', 'count(distinct person_id)', `event = 'app_active' and ${APP}`),
    list(
      'failure',
      `concat(ifNull(toString(properties.engine), '?'), ' · ', ifNull(toString(properties.error), '?'))`,
      'count()',
      `event = 'summary_failed' and ${APP}`
    )
  ].join('\nunion all\n')

  // 설치 후 7일 안에 각 단계를 한 번이라도 해 본 설치 수 (순서와 무관)
  const within = (t) => `countIf(${t} >= t0 and ${t} <= t0 + interval 7 day)`
  const funnel = `select count(), ${['t1', 't2', 't3', 't4', 't5'].map(within).join(', ')}
from (
  select person_id,
    minIf(timestamp, event = 'app_installed') as t0,
    minIf(timestamp, event = 'onboarding_finished') as t1,
    minIf(timestamp, event = 'speech_model_download_completed') as t2,
    minIf(timestamp, event = 'recording_started') as t3,
    minIf(timestamp, event = 'transcript_finished' and properties.has_text = true) as t4,
    minIf(timestamp, event = 'summary_completed') as t5
  from events
  where ${APP} and ${CUR}
    and event in ('app_installed', 'onboarding_finished', 'speech_model_download_completed', 'recording_started', 'transcript_finished', 'summary_completed')
  group by person_id
)
where t0 >= ${START}`
  return { main, funnel }
}

/** 오늘(한국 시간)부터 거슬러 N일의 날짜 */
function dateRange(days) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
  const today = new Date(`${fmt.format(new Date())}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) => new Date(today.getTime() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}

export function shape(days, internal, rows, steps) {
  const kpi = {}
  const lists = { ref: [], page: [], version: [], os: [], failure: [] }
  const site = new Map()
  const app = new Map()
  for (const [section, key, a, b] of rows) {
    if (section === 'kpi') kpi[key] = { current: a, previous: b }
    else if (section === 'site_day') site.set(key, [a, b])
    else if (section === 'app_day') app.set(key, [a, b])
    else if (lists[section] && key) lists[section].push({ name: key, value: a })
  }
  for (const items of Object.values(lists)) items.sort((x, y) => y.value - x.value || x.name.localeCompare(y.name))
  const dates = dateRange(days)
  const [installs = 0, onboarding = 0, model = 0, recording = 0, transcript = 0, summary = 0] = steps
  return {
    days,
    internal,
    updatedAt: new Date().toISOString(),
    kpi,
    siteDaily: dates.map((date) => ({ date, visits: site.get(date)?.[0] ?? 0, downloads: site.get(date)?.[1] ?? 0 })),
    appDaily: dates.map((date) => ({ date, active: app.get(date)?.[0] ?? 0, installs: app.get(date)?.[1] ?? 0 })),
    referrers: lists.ref,
    pages: lists.page,
    versions: lists.version,
    os: lists.os,
    failures: lists.failure,
    funnel: { installs, onboarding, model, recording, transcript, summary }
  }
}
