// CallBack · Offline Job Tracker (iPhone-first PWA shell)
// Keeps 100% backward compatibility with Blood schema v1/v2/v3 snapshots in localStorage.
// Zero backend, zero paid APIs, zero tracking.

const STORAGE_KEY = 'callback.m3.tracker.v1'
const PREP_KEY = 'callback.prep.v1'
const THEME_KEY = 'callback.theme.v1'
const PRE_V3_BACKUP_KEY = 'callback.backup.pre-v3'
const SCHEMA_VERSION = 3
const STORAGE_LIMIT_BYTES = 5 * 1024 * 1024
const SEVEN_DAYS_S = 604800

const STATUSES = ['Called', 'Applied', 'Interview', 'Offer', 'Closed']
const STAGES = ['Saved', 'Applied', 'Screening', 'Interview', 'Offer', 'Rejected', 'Withdrawn', 'NoResponse', 'Closed']
const STAGE_LABELS = {
  Saved: 'Saved',
  Applied: 'Applied',
  Screening: 'Screening',
  Interview: 'Interview',
  Offer: 'Offer',
  Rejected: 'Rejected',
  Withdrawn: 'Withdrawn',
  NoResponse: 'No response',
  Closed: 'Closed',
}
const CLOSED_STAGES = new Set(['Rejected', 'Withdrawn', 'NoResponse', 'Closed'])
const SOURCES = ['Naukri', 'LinkedIn', 'Referral', 'Other']
const ACTION_TYPES = [
  ['CallBack', 'Call back'],
  ['SendResume', 'Send resume'],
  ['ReplyEmail', 'Reply email'],
  ['AttendInterview', 'Attend interview'],
  ['FollowUp', 'Follow up'],
]
const PREP_ITEMS = [
  'Resume updated & ready',
  'Job description reviewed',
  '2-3 project stories prepared',
  'Questions for interviewer',
  'Meeting link / address checked',
  'Quiet spot & phone charged',
]

// ── State ─────────────────────────────────────────────────────────────────────
const state = {
  screen: 'today', // today | jobs | add | detail | settings
  selectedJobId: null,
  tracker: emptyTracker(),
  lastBackupAt: 0,
  prep: {}, // { [interviewId]: boolean[] }
  corruptRaw: null,
  search: '',
  filterStatus: 'All', // All | Missing | Called | Applied | Interview | Offer | Closed
  dupMatches: null,
  pendingAdd: null,
  undoSnapshot: null,
  undoTimer: null,
  toastTimer: null,
  confirmDeleteId: null,
  theme: localStorage.getItem(THEME_KEY) || 'system',
  parsedSuggestion: null,
  qSearch: '',
  suggestedFollowup: null,
}

function emptyProfile() {
  return {
    current_ctc: '',
    expected_ctc: '',
    notice_period: '',
    last_working_day: '',
  }
}

function emptyTracker() {
  return {
    next_job_id: 1,
    next_contact_id: 1,
    next_event_id: 1,
    next_action_id: 1,
    next_interview_id: 1,
    next_stage_change_id: 1,
    next_interview_change_id: 1,
    next_question_id: 1,
    next_offer_id: 1,
    jobs: [],
    contacts: [],
    events: [],
    actions: [],
    interviews: [],
    stage_changes: [],
    interview_changes: [],
    questions: [],
    offers: [],
    profile: emptyProfile(),
    quiet_days: 7,
  }
}

// ── Time & formatting helpers (local timezone!) ───────────────────────────────
const nowS = () => Math.floor(Date.now() / 1000)

function localDayStartS(epochS) {
  const d = new Date(epochS * 1000)
  d.setHours(0, 0, 0, 0)
  return Math.floor(d.getTime() / 1000)
}

function localDayEndS(epochS) {
  const d = new Date(epochS * 1000)
  d.setHours(24, 0, 0, 0)
  return Math.floor(d.getTime() / 1000)
}

function localDateKey(epochS = nowS()) {
  const d = new Date(epochS * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function localTimeInput(epochS) {
  const d = new Date(epochS * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function combineLocalDateTime(dateStr, timeStr) {
  const [y, m, d] = (dateStr || '').split('-').map(Number)
  const [hh, mm] = (timeStr || '10:00').split(':').map(Number)
  if (!y || !m || !d) return null
  const dt = new Date(y, m - 1, d, isFinite(hh) ? hh : 10, isFinite(mm) ? mm : 0, 0, 0)
  return Math.floor(dt.getTime() / 1000)
}

function fmtLocal(epochS) {
  if (!epochS || epochS <= 0) return ''
  const d = new Date(epochS * 1000)
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d)
}

function fmtTimeOnly(epochS) {
  return new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(epochS * 1000))
}

function snoozeTargets() {
  const now = nowS()
  const d = new Date(now * 1000)
  const evening = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 18, 0, 0, 0)
  const eveningS = Math.floor(evening.getTime() / 1000)
  const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 10, 0, 0, 0)
  return {
    plus1h: now + 3600,
    evening: eveningS > now + 900 ? eveningS : now + 7200,
    tomorrow: Math.floor(tomorrow.getTime() / 1000),
  }
}

// ── Phone normalization & links (India + international) ───────────────────────
function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '')
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2)
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1)
  return digits
}

function telHref(raw) {
  const n = normalizePhone(raw)
  if (!n) return ''
  return n.length === 10 ? `tel:+91${n}` : `tel:+${n}`
}

function waHref(raw, text = '') {
  const n = normalizePhone(raw)
  if (!n) return ''
  const intl = n.length === 10 ? `91${n}` : n
  const q = text ? `?text=${encodeURIComponent(text)}` : ''
  return `https://wa.me/${intl}${q}`
}

// ── RFC 5545 .ics export (matches export/ics.blood) ───────────────────────────
function formatIcsUtc(epochS) {
  const d = new Date(epochS * 1000)
  const p = (x, w = 2) => String(x).padStart(w, '0')
  return `${p(d.getUTCFullYear(), 4)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}

function escapeIcs(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
    .replace(/\r?\n/g, '\\n')
}

function buildIcs(uid, summary, location, startS, endS) {
  const s = escapeIcs(summary)
  const loc = escapeIcs(location)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CallBack//Job Tracker//EN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTART:${formatIcsUtc(startS)}`,
    `DTEND:${formatIcsUtc(endS)}`,
    `SUMMARY:${s}`,
    ...(loc ? [`LOCATION:${loc}`] : []),
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${s}`,
    'TRIGGER:-P1D',
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${s}`,
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

// ── Schema v1/v2 -> v3 migration & safe storage ──────────────────────────────
function migrateStatusToStage(status) {
  if (status === 'Called') return 'Screening'
  if (status === 'Applied') return 'Applied'
  if (status === 'Interview') return 'Interview'
  if (status === 'Offer') return 'Offer'
  if (status === 'Closed') return 'Closed'
  return 'Screening'
}

function migrateResultToState(result) {
  if (result === 'Pending') return 'Scheduled'
  if (result === 'Passed' || result === 'Rejected') return 'Done'
  if (result === 'Missed') return 'Missed'
  return 'Scheduled'
}

function maxNextId(list, given) {
  const n = Number(given)
  const items = Array.isArray(list) ? list : []
  const computed = Math.max(1, ...items.map((x) => (Number(x?.id) || 0) + 1), 1)
  return Number.isFinite(n) && n >= computed ? n : computed
}

function migrateSnapshot(parsed) {
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid backup object')
  const v = Number(parsed.schema_version)
  if (!Number.isInteger(v) || v < 1 || v > SCHEMA_VERSION) {
    throw new Error(`Unsupported backup version: ${parsed.schema_version}`)
  }
  const t = parsed.tracker
  if (!t || typeof t !== 'object' || !Array.isArray(t.jobs)) {
    throw new Error('Backup is missing tracker jobs')
  }

  const jobs = t.jobs.map((j) => ({
    ...j,
    stage: j.stage || migrateStatusToStage(j.status),
    job_link: j.job_link || '',
    description: j.description || '',
    resume_name: j.resume_name || '',
    stated_ctc: j.stated_ctc || '',
    stated_notice: j.stated_notice || '',
  }))
  const contacts = Array.isArray(t.contacts) ? t.contacts : []
  const events = Array.isArray(t.events) ? t.events : []
  const actions = Array.isArray(t.actions) ? t.actions : []
  const interviews = (Array.isArray(t.interviews) ? t.interviews : []).map((iv) => ({
    ...iv,
    round_type: iv.round_type || '',
    interviewer: iv.interviewer || '',
    state: iv.state || migrateResultToState(iv.result),
    join_link: iv.join_link || iv.link || '',
    address: iv.address || '',
    next_step: iv.next_step || '',
  }))
  const stage_changes = Array.isArray(t.stage_changes) ? t.stage_changes : []
  const interview_changes = Array.isArray(t.interview_changes) ? t.interview_changes : []
  const questions = Array.isArray(t.questions) ? t.questions : []
  const offers = Array.isArray(t.offers) ? t.offers : []
  const p = t.profile && typeof t.profile === 'object' ? t.profile : {}
  const profile = {
    current_ctc: p.current_ctc || '',
    expected_ctc: p.expected_ctc || '',
    notice_period: p.notice_period || '',
    last_working_day: p.last_working_day || '',
  }
  const quiet_days = Number(t.quiet_days) > 0 ? Number(t.quiet_days) : 7

  const migrated = {
    next_job_id: maxNextId(jobs, t.next_job_id),
    next_contact_id: maxNextId(contacts, t.next_contact_id),
    next_event_id: maxNextId(events, t.next_event_id),
    next_action_id: maxNextId(actions, t.next_action_id),
    next_interview_id: maxNextId(interviews, t.next_interview_id),
    next_stage_change_id: maxNextId(stage_changes, t.next_stage_change_id),
    next_interview_change_id: maxNextId(interview_changes, t.next_interview_change_id),
    next_question_id: maxNextId(questions, t.next_question_id),
    next_offer_id: maxNextId(offers, t.next_offer_id),
    jobs,
    contacts,
    events,
    actions,
    interviews,
    stage_changes,
    interview_changes,
    questions,
    offers,
    profile,
    quiet_days,
  }
  return {
    source_version: v,
    schema_version: SCHEMA_VERSION,
    last_backup_at: Number(parsed.last_backup_at) || 0,
    tracker: migrated,
    prep: parsed.prep && typeof parsed.prep === 'object' ? parsed.prep : null,
  }
}

function storageUsageBytes() {
  let total = 0
  for (const key of [STORAGE_KEY, PREP_KEY, THEME_KEY, PRE_V3_BACKUP_KEY]) {
    try {
      const val = localStorage.getItem(key)
      if (val) total += new Blob([key, val]).size
    } catch (_) {}
  }
  return total
}

function loadState() {
  let raw = null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
    if (raw && raw.trim().length > 0) {
      const snap = migrateSnapshot(JSON.parse(raw))
      // Keep an untouched copy of pre-v3 data before writing the migrated v3 payload.
      if (snap.source_version < SCHEMA_VERSION && !localStorage.getItem(PRE_V3_BACKUP_KEY)) {
        localStorage.setItem(PRE_V3_BACKUP_KEY, raw)
      }
      state.tracker = snap.tracker
      state.lastBackupAt = snap.last_backup_at
      if (snap.source_version < SCHEMA_VERSION) {
        saveState()
      }
    }
  } catch (_) {
    // CRITICAL (C1): never overwrite corrupt or unmigrated localStorage automatically!
    state.corruptRaw = raw !== null ? raw : localStorage.getItem(STORAGE_KEY)
    state.tracker = emptyTracker()
  }
  try {
    const rawPrep = localStorage.getItem(PREP_KEY)
    if (rawPrep) state.prep = JSON.parse(rawPrep) || {}
  } catch (_) {
    state.prep = {}
  }
}

function saveState() {
  if (state.corruptRaw !== null) return false
  try {
    const payload = JSON.stringify({
      schema_version: SCHEMA_VERSION,
      last_backup_at: state.lastBackupAt,
      tracker: state.tracker,
    })
    localStorage.setItem(STORAGE_KEY, payload)
    localStorage.setItem(PREP_KEY, JSON.stringify(state.prep))
    return true
  } catch (err) {
    showToast('Storage full — export a backup and free space')
    return false
  }
}

function captureUndo(label) {
  state.undoSnapshot = {
    label,
    tracker: JSON.stringify(state.tracker),
    prep: JSON.stringify(state.prep),
  }
}

function performUndo() {
  if (!state.undoSnapshot) return
  state.tracker = JSON.parse(state.undoSnapshot.tracker)
  state.prep = JSON.parse(state.undoSnapshot.prep)
  state.undoSnapshot = null
  saveState()
  showToast('Undone')
  render()
}

// ── Offline HR message parser (R5, zero AI/API) ───────────────────────────────
function parseHrMessage(text) {
  const s = String(text || '')
  const out = { phone: '', date: '', time: '' }

  // Phone number (Indian +91 / 10-digit)
  const phoneMatch = s.match(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}|(?:\+?91[\s-]?)?[6-9]\d{9}/)
  if (phoneMatch) out.phone = phoneMatch[0].trim()

  // Time (e.g. "3:30 pm", "11 AM", "15:00")
  const timeMatch = s.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i) || s.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)
  if (timeMatch) {
    let hh = Number(timeMatch[1])
    const mm = Number(timeMatch[2] || 0)
    const ampm = (timeMatch[3] || '').toLowerCase()
    if (ampm === 'pm' && hh < 12) hh += 12
    if (ampm === 'am' && hh === 12) hh = 0
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      out.time = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
    }
  }

  // Date ("today", "tomorrow", "DD Mon", "YYYY-MM-DD")
  const lower = s.toLowerCase()
  const base = new Date()
  if (/\btomorrow\b/.test(lower)) {
    base.setDate(base.getDate() + 1)
    out.date = localDateKey(Math.floor(base.getTime() / 1000))
  } else if (/\btoday\b/.test(lower)) {
    out.date = localDateKey()
  } else {
    const iso = s.match(/\b(\d{4}-\d{2}-\d{2})\b/)
    const dm = s.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i)
    if (iso) {
      out.date = iso[1]
    } else if (dm) {
      const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 }
      const d = Number(dm[1])
      const m = months[dm[2].toLowerCase().slice(0, 3)]
      const cand = new Date(base.getFullYear(), m, d)
      if (cand.getTime() < base.getTime() - 86400_000 * 30) cand.setFullYear(base.getFullYear() + 1)
      out.date = localDateKey(Math.floor(cand.getTime() / 1000))
    }
  }
  return out
}

// ── Domain queries ────────────────────────────────────────────────────────────
const actionLabel = (k) => (ACTION_TYPES.find(([id]) => id === k) || [k, k])[1]
const contactFor = (jobId) => state.tracker.contacts.find((c) => c.job_id === jobId) || null
const jobById = (jobId) => state.tracker.jobs.find((j) => j.id === jobId) || null
const displayName = (job) => {
  if (!job) return 'Job'
  if (job.company && job.company.trim()) return job.company.trim()
  const c = contactFor(job.id)
  return (c && c.phone) ? c.phone : `Job #${job.id}`
}
const stageLabel = (s) => STAGE_LABELS[s] || s || 'Screening'
const jobStage = (j) => (j && j.stage) ? j.stage : migrateStatusToStage(j?.status)
const isStageClosed = (stage) => CLOSED_STAGES.has(stage)
function stageToStatus(stage) {
  if (stage === 'Saved' || stage === 'Applied') return 'Applied'
  if (stage === 'Screening') return 'Called'
  if (stage === 'Interview') return 'Interview'
  if (stage === 'Offer') return 'Offer'
  return 'Closed'
}
function safeHttpUrl(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  return /^https?:\/\//i.test(s) ? s : ''
}
function setJobStage(job, toStage, atS = nowS()) {
  if (!job || !STAGES.includes(toStage)) return false
  const fromStage = jobStage(job)
  if (fromStage === toStage) return false
  job.stage = toStage
  job.status = stageToStatus(toStage)
  if (!Array.isArray(state.tracker.stage_changes)) state.tracker.stage_changes = []
  const cid = state.tracker.next_stage_change_id++
  state.tracker.stage_changes.push({ id: cid, job_id: job.id, from_stage: fromStage, to_stage: toStage, time: atS })
  return true
}
function lastActivityAt(jobId) {
  let latest = 0
  const job = jobById(jobId)
  if (job && job.created_at > latest) latest = job.created_at
  for (const e of (state.tracker.events || [])) {
    if (e.job_id === jobId && e.time > latest) latest = e.time
  }
  for (const sc of (state.tracker.stage_changes || [])) {
    if (sc.job_id === jobId && sc.time > latest) latest = sc.time
  }
  for (const iv of (state.tracker.interviews || [])) {
    if (iv.job_id === jobId && iv.starts_at > latest) latest = iv.starts_at
  }
  return latest
}
function quietJobIds(atS = nowS()) {
  const days = Number(state.tracker.quiet_days) > 0 ? Number(state.tracker.quiet_days) : 7
  const threshold = atS - days * 86400
  return state.tracker.jobs
    .filter((j) => !isStageClosed(jobStage(j)) && lastActivityAt(j.id) <= threshold)
    .map((j) => j.id)
}
const hasPendingAction = (jobId) => state.tracker.actions.some((a) => a.job_id === jobId && !a.done)
const missingActionIds = () => state.tracker.jobs.filter((j) => !isStageClosed(jobStage(j)) && !hasPendingAction(j.id)).map((j) => j.id)
const backupOverdue = () => state.lastBackupAt <= 0 || (nowS() - state.lastBackupAt) > SEVEN_DAYS_S

function findDuplicates(company, role, phone) {
  const seen = new Set()
  const norm = normalizePhone(phone)
  const comp = (company || '').trim().toLowerCase()
  const rl = (role || '').trim().toLowerCase()
  if (norm) {
    for (const c of state.tracker.contacts) {
      if (normalizePhone(c.phone) === norm && norm.length >= 6) seen.add(c.job_id)
    }
  }
  if (comp && rl) {
    for (const j of state.tracker.jobs) {
      if ((j.company || '').trim().toLowerCase() === comp && (j.role || '').trim().toLowerCase() === rl) {
        seen.add(j.id)
      }
    }
  }
  return [...seen]
}

function interviewState(iv) {
  return iv?.state || migrateResultToState(iv?.result)
}

function directionsHref(address) {
  const a = String(address || '').trim()
  return a ? `https://maps.google.com/?q=${encodeURIComponent(a)}` : ''
}

function rescheduleInterview(iv, newTime, reason = '', atS = nowS()) {
  if (!iv || !newTime) return false
  const oldTime = iv.starts_at
  iv.starts_at = newTime
  iv.state = 'Scheduled'
  if (!Array.isArray(state.tracker.interview_changes)) state.tracker.interview_changes = []
  const cid = state.tracker.next_interview_change_id++
  const r = String(reason || '').trim()
  state.tracker.interview_changes.push({ id: cid, interview_id: iv.id, old_time: oldTime, new_time: newTime, reason: r, time: atS })
  state.tracker.events.push({
    id: state.tracker.next_event_id++,
    job_id: iv.job_id,
    kind: 'Note',
    time: atS,
    text: r ? `Rescheduled ${iv.round} (${r}) — replace the old calendar entry.` : `Rescheduled ${iv.round} — replace the old calendar entry.`,
  })
  return true
}

function cancelInterview(iv, reason = '', atS = nowS()) {
  if (!iv || interviewState(iv) === 'Cancelled') return false
  const oldTime = iv.starts_at
  iv.state = 'Cancelled'
  if (!Array.isArray(state.tracker.interview_changes)) state.tracker.interview_changes = []
  const cid = state.tracker.next_interview_change_id++
  const r = String(reason || '').trim()
  state.tracker.interview_changes.push({ id: cid, interview_id: iv.id, old_time: oldTime, new_time: 0, reason: r, time: atS })
  state.tracker.events.push({
    id: state.tracker.next_event_id++,
    job_id: iv.job_id,
    kind: 'Note',
    time: atS,
    text: r ? `Cancelled ${iv.round} (${r}) — remove the old calendar entry.` : `Cancelled ${iv.round} — remove the old calendar entry.`,
  })
  return true
}

function searchQuestions(query) {
  const needle = String(query || '').trim().toLowerCase()
  const list = state.tracker.questions || []
  if (!needle) return list
  return list.filter((q) => {
    const comp = (jobById(q.job_id)?.company || '').toLowerCase()
    return (q.topic || '').toLowerCase().includes(needle)
      || (q.question || '').toLowerCase().includes(needle)
      || (q.answer || '').toLowerCase().includes(needle)
      || comp.includes(needle)
  })
}

function offerForJob(jobId) {
  return (state.tracker.offers || []).find((o) => o.job_id === jobId) || null
}

function upsertOffer(jobId, fixed_pay, variable_pay, location, work_mode, joining_date, reply_by) {
  if (!Array.isArray(state.tracker.offers)) state.tracker.offers = []
  const j = jobById(jobId)
  if (j) setJobStage(j, 'Offer')
  const existing = offerForJob(jobId)
  if (existing) {
    existing.fixed_pay = fixed_pay
    existing.variable_pay = variable_pay
    existing.location = location
    existing.work_mode = work_mode
    existing.joining_date = joining_date
    existing.reply_by = reply_by
    return existing.id
  }
  const oid = state.tracker.next_offer_id++
  state.tracker.offers.push({ id: oid, job_id: jobId, fixed_pay, variable_pay, location, work_mode, joining_date, reply_by })
  return oid
}

function jobHasHistory(jobId) {
  return (state.tracker.stage_changes || []).some((sc) => sc.job_id === jobId)
}

function jobReachedStage(job, target) {
  if (jobStage(job) === target) return true
  return (state.tracker.stage_changes || []).some((sc) => sc.job_id === job.id && sc.to_stage === target)
}

function pipelineFunnel() {
  let applied = 0, screening = 0, interview = 0, offer = 0, jobsWithoutHistory = 0
  for (const j of state.tracker.jobs) {
    if (!jobHasHistory(j.id)) jobsWithoutHistory++
    if (jobReachedStage(j, 'Applied')) applied++
    if (jobReachedStage(j, 'Screening')) screening++
    if (jobReachedStage(j, 'Interview')) interview++
    if (jobReachedStage(j, 'Offer')) offer++
  }
  return { applied, screening, interview, offer, jobsWithoutHistory }
}

function sourceResults() {
  return SOURCES.map((source) => {
    const jobs = state.tracker.jobs.filter((j) => (j.source || 'Other') === source)
    return {
      source,
      jobs: jobs.length,
      interviews: jobs.filter((j) => jobReachedStage(j, 'Interview')).length,
      offers: jobs.filter((j) => jobReachedStage(j, 'Offer')).length,
    }
  })
}

function findOverlaps(startS, durationMins, excludeId = null) {
  const endS = startS + durationMins * 60
  return state.tracker.interviews.filter((iv) => {
    if (excludeId && iv.id === excludeId) return false
    if (interviewState(iv) === 'Cancelled' || iv.result === 'Missed' || iv.result === 'Rejected') return false
    const ivEnd = iv.starts_at + (iv.duration_mins || 60) * 60
    return startS < ivEnd && iv.starts_at < endS
  })
}

function weeklyStats() {
  const now = nowS()
  const weekStart = localDayStartS(now) - 6 * 86400
  const weekEnd = localDayEndS(now) + 6 * 86400
  const calls = state.tracker.events.filter((e) => (e.kind === 'Call' || e.kind === 'MissedCall') && e.time >= weekStart && e.time < localDayEndS(now)).length
  const jobs = state.tracker.jobs.filter((j) => j.created_at >= weekStart && j.created_at < localDayEndS(now)).length
  const interviews = state.tracker.interviews.filter((iv) => iv.starts_at >= weekStart && iv.starts_at < weekEnd).length
  const offers = state.tracker.jobs.filter((j) => j.status === 'Offer').length
  return { calls, jobs, interviews, offers }
}

// ── Toast & Theme ─────────────────────────────────────────────────────────────
function showToast(msg, allowUndo = false) {
  const el = document.getElementById('toast')
  const msgEl = document.getElementById('toast-msg')
  const undoBtn = document.getElementById('toast-undo')
  msgEl.textContent = msg
  undoBtn.hidden = !allowUndo
  el.hidden = false
  clearTimeout(state.toastTimer)
  state.toastTimer = setTimeout(() => {
    el.hidden = true
    if (allowUndo) state.undoSnapshot = null
  }, allowUndo ? 6000 : 2800)
}

function applyTheme() {
  if (state.theme === 'light' || state.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', state.theme)
  } else {
    document.documentElement.removeAttribute('data-theme')
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

// ── Navigation ────────────────────────────────────────────────────────────────
function go(screen, jobId = null) {
  state.screen = screen
  state.selectedJobId = jobId
  state.confirmDeleteId = null
  state.dupMatches = null
  state.pendingAdd = null
  state.parsedSuggestion = null
  state.suggestedFollowup = null
  render()
  window.scrollTo({ top: 0 })
}

// ── Views ─────────────────────────────────────────────────────────────────────
function renderCorruptBanner() {
  return `
    <div class="card card-overdue">
      <h2 class="item-title text-danger">Saved data needs attention</h2>
      <p class="item-sub">Your previous data could not be read automatically. Nothing has been erased.</p>
      <div class="row-wrap">
        <button class="btn btn-primary" type="button" id="btn-dl-raw">Download Raw Backup</button>
        <button class="btn btn-danger-outline" type="button" id="btn-reset-corrupt">Start Fresh</button>
      </div>
    </div>
  `
}

function renderToday() {
  const now = nowS()
  const endOfToday = localDayEndS(now)
  const pending = state.tracker.actions
    .filter((a) => !a.done && a.due_at < endOfToday)
    .sort((a, b) => a.due_at - b.due_at)
  const overdue = pending.filter((a) => a.due_at < now)
  const today = pending.filter((a) => a.due_at >= now)
  const missing = missingActionIds()
  const quiet = quietJobIds(now)
  const quietDays = Number(state.tracker.quiet_days) > 0 ? Number(state.tracker.quiet_days) : 7
  const upcomingIvs = state.tracker.interviews
    .filter((iv) => interviewState(iv) === 'Scheduled' && iv.starts_at >= localDayStartS(now))
    .sort((a, b) => a.starts_at - b.starts_at)
  const stats = weeklyStats()
  const dateLabel = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())

  const actionCard = (a, isOverdue) => {
    const job = jobById(a.job_id)
    const c = contactFor(a.job_id)
    const tel = c ? telHref(c.phone) : ''
    const wa = c ? waHref(c.phone, `Hi${c.name ? ' ' + c.name : ''}, calling back regarding the ${job?.role || 'role'} at ${displayName(job)}.`) : ''
    return `
      <div class="card ${isOverdue ? 'card-overdue' : ''}">
        <div class="row between">
          <div class="grow">
            <p class="item-title">${escapeHtml(actionLabel(a.kind))} · ${escapeHtml(displayName(job))}</p>
            <p class="item-time">${isOverdue ? 'Overdue · ' : ''}${escapeHtml(fmtLocal(a.due_at))}</p>
          </div>
          ${isOverdue ? '<span class="badge badge-overdue">Overdue</span>' : ''}
        </div>
        <div class="row-wrap">
          <button class="btn btn-primary btn-sm" type="button" data-done="${a.id}">Done</button>
          <button class="btn btn-sm" type="button" data-snooze-open="${a.id}">Snooze</button>
          <button class="btn btn-sm" type="button" data-ics-action="${a.id}">Calendar</button>
          ${tel ? `<a class="btn btn-sm" href="${tel}">Call</a>` : ''}
          ${wa ? `<a class="btn btn-wa btn-sm" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ''}
          <button class="btn btn-sm" type="button" data-open-job="${a.job_id}">Open</button>
        </div>
        <div class="row-wrap" data-snooze-bar="${a.id}" hidden>
          <button class="btn btn-sm" type="button" data-snooze="${a.id}:1h">+1 hour</button>
          <button class="btn btn-sm" type="button" data-snooze="${a.id}:eve">Evening 6 PM</button>
          <button class="btn btn-sm" type="button" data-snooze="${a.id}:tmr">Tomorrow 10 AM</button>
        </div>
      </div>
    `
  }

  return `
    ${state.corruptRaw !== null ? renderCorruptBanner() : ''}
    <p class="item-sub" style="margin:0 2px">${escapeHtml(dateLabel)}</p>

    ${backupOverdue() && state.tracker.jobs.length > 0 ? `
      <div class="card card-warn">
        <div class="row between">
          <div class="grow">
            <strong>Backup reminder</strong>
            <div class="item-sub" style="color:inherit">Save a copy to stay safe.</div>
          </div>
          <button class="btn btn-sm" type="button" id="btn-go-backup">Backup</button>
        </div>
      </div>
    ` : ''}

    <div class="card">
      <div class="section-title" style="margin:0">This week</div>
      <div class="stats-grid">
        <div class="stat-box"><div class="stat-num">${stats.calls}</div><div class="stat-lbl">Calls</div></div>
        <div class="stat-box"><div class="stat-num">${stats.jobs}</div><div class="stat-lbl">Jobs</div></div>
        <div class="stat-box"><div class="stat-num">${stats.interviews}</div><div class="stat-lbl">Interviews</div></div>
        <div class="stat-box"><div class="stat-num">${stats.offers}</div><div class="stat-lbl">Offers</div></div>
      </div>
    </div>

    ${upcomingIvs.length > 0 ? `
      <div class="section-title">Upcoming interviews (${upcomingIvs.length})</div>
      ${upcomingIvs.slice(0, 5).map((iv) => {
        const job = jobById(iv.job_id)
        const joinUrl = safeHttpUrl(iv.join_link || iv.link)
        const dirUrl = directionsHref(iv.address)
        return `
          <div class="card">
            <div class="row between">
              <div class="grow">
                <p class="item-title">${escapeHtml(displayName(job))} · ${escapeHtml(iv.round)}</p>
                <p class="item-time">${escapeHtml(fmtLocal(iv.starts_at))} · ${iv.duration_mins} min${iv.round_type ? ` · ${escapeHtml(iv.round_type)}` : ''}</p>
                ${iv.interviewer ? `<p class="item-sub">Interviewer: ${escapeHtml(iv.interviewer)}</p>` : ''}
              </div>
              <span class="badge badge-Interview">${escapeHtml(iv.mode)}</span>
            </div>
            <div class="row-wrap">
              ${joinUrl ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(joinUrl)}" target="_blank" rel="noopener">Join</a>` : ''}
              ${dirUrl ? `<a class="btn btn-sm" href="${escapeHtml(dirUrl)}" target="_blank" rel="noopener">Directions</a>` : ''}
              <button class="btn btn-sm" type="button" data-ics-iv="${iv.id}">Calendar</button>
              <button class="btn btn-sm" type="button" data-open-job="${iv.job_id}">Open</button>
            </div>
          </div>
        `
      }).join('')}
    ` : ''}

    ${overdue.length > 0 ? `
      <div class="section-title overdue">Overdue (${overdue.length})</div>
      ${overdue.map((a) => actionCard(a, true)).join('')}
    ` : ''}

    <div class="section-title">Due today (${today.length})</div>
    ${today.length > 0
      ? today.map((a) => actionCard(a, false)).join('')
      : `<div class="card empty">
          <div class="empty-icon">&#10003;</div>
          <p class="empty-title">${overdue.length > 0 ? 'Nothing else due today' : 'All caught up'}</p>
          <p class="empty-desc">Tap <strong>+ Add Call</strong> to log a new call in under 30 seconds.</p>
        </div>`
    }

    ${missing.length > 0 ? `
      <div class="card card-warn">
        <div class="row between">
          <div class="grow">
            <strong>${missing.length} open job${missing.length === 1 ? '' : 's'} need a next action</strong>
          </div>
          <button class="btn btn-sm" type="button" id="btn-show-missing">View</button>
        </div>
      </div>
    ` : ''}

    ${quiet.length > 0 ? `
      <div class="card card-warn">
        <div class="row between">
          <div class="grow">
            <strong>${quiet.length} job${quiet.length === 1 ? '' : 's'} gone quiet (${quietDays}+ days)</strong>
          </div>
          <button class="btn btn-sm" type="button" id="btn-show-quiet">View</button>
        </div>
      </div>
    ` : ''}

    ${(() => {
      const offers = state.tracker.offers || []
      const deadlines = offers.filter((o) => o.reply_by > 0 && o.reply_by >= localDayStartS(now)).sort((a, b) => a.reply_by - b.reply_by)
      const funnel = pipelineFunnel()
      const srcRows = sourceResults()
      return `
        ${deadlines.length > 0 ? `
          <div class="section-title overdue">Offer deadlines (${deadlines.length})</div>
          ${deadlines.map((o) => `
            <div class="card card-warn">
              <div class="row between">
                <div class="grow">
                  <p class="item-title">Offer reply due · ${escapeHtml(displayName(jobById(o.job_id)))}</p>
                  <p class="item-time">Reply by ${escapeHtml(localDateKey(o.reply_by))}${o.fixed_pay ? ` · ${escapeHtml(o.fixed_pay)}` : ''}</p>
                </div>
                <button class="btn btn-sm" type="button" data-open-job="${o.job_id}">Open</button>
              </div>
            </div>
          `).join('')}
        ` : ''}

        <div class="card">
          <details ${offers.length > 0 ? 'open' : ''}>
            <summary>Insights &amp; offer comparison</summary>
            <div style="display:flex;flex-direction:column;gap:12px;padding-top:8px">
              <div>
                <div class="section-title" style="margin:0 0 6px">Funnel</div>
                <div class="stats-grid">
                  <div class="stat-box"><div class="stat-num">${funnel.applied}</div><div class="stat-lbl">Applied</div></div>
                  <div class="stat-box"><div class="stat-num">${funnel.screening}</div><div class="stat-lbl">Screening</div></div>
                  <div class="stat-box"><div class="stat-num">${funnel.interview}</div><div class="stat-lbl">Interview</div></div>
                  <div class="stat-box"><div class="stat-num">${funnel.offer}</div><div class="stat-lbl">Offer</div></div>
                </div>
                ${funnel.jobsWithoutHistory > 0 ? `<p class="item-sub" style="margin-top:4px">${funnel.jobsWithoutHistory} job${funnel.jobsWithoutHistory === 1 ? '' : 's'} have no stage history yet (pre-V2).</p>` : ''}
              </div>

              <div>
                <div class="section-title" style="margin:0 0 6px">By source</div>
                <div style="overflow-x:auto">
                  <table style="width:100%;border-collapse:collapse;font-size:13px">
                    <thead>
                      <tr style="text-align:left;border-bottom:1px solid var(--border)">
                        <th style="padding:4px 6px">Source</th>
                        <th style="padding:4px 6px">Jobs</th>
                        <th style="padding:4px 6px">Interviews</th>
                        <th style="padding:4px 6px">Offers</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${srcRows.map((r) => `
                        <tr style="border-bottom:1px solid var(--border)">
                          <td style="padding:4px 6px">${escapeHtml(r.source)}</td>
                          <td style="padding:4px 6px">${r.jobs}</td>
                          <td style="padding:4px 6px">${r.interviews}</td>
                          <td style="padding:4px 6px">${r.offers}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </div>

              ${offers.length > 0 ? `
                <div>
                  <div class="section-title" style="margin:0 0 6px">Compare offers (${offers.length})</div>
                  <div style="overflow-x:auto">
                    <table style="width:100%;border-collapse:collapse;font-size:13px;min-width:440px">
                      <thead>
                        <tr style="text-align:left;border-bottom:1px solid var(--border)">
                          <th style="padding:4px 6px">Company</th>
                          <th style="padding:4px 6px">Fixed</th>
                          <th style="padding:4px 6px">Variable</th>
                          <th style="padding:4px 6px">Location</th>
                          <th style="padding:4px 6px">Mode</th>
                          <th style="padding:4px 6px">Joining</th>
                          <th style="padding:4px 6px">Reply by</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${offers.map((o) => `
                          <tr style="border-bottom:1px solid var(--border)">
                            <td style="padding:4px 6px"><strong>${escapeHtml(displayName(jobById(o.job_id)))}</strong></td>
                            <td style="padding:4px 6px">${escapeHtml(o.fixed_pay || '—')}</td>
                            <td style="padding:4px 6px">${escapeHtml(o.variable_pay || '—')}</td>
                            <td style="padding:4px 6px">${escapeHtml(o.location || '—')}</td>
                            <td style="padding:4px 6px">${escapeHtml(o.work_mode || '—')}</td>
                            <td style="padding:4px 6px">${escapeHtml(o.joining_date || '—')}</td>
                            <td style="padding:4px 6px">${o.reply_by > 0 ? escapeHtml(localDateKey(o.reply_by)) : '—'}</td>
                          </tr>
                        `).join('')}
                      </tbody>
                    </table>
                  </div>
                </div>
              ` : ''}
            </div>
          </details>
        </div>
      `
    })()}
  `
}

function renderJobs() {
  const q = state.search.trim().toLowerCase()
  const normQ = normalizePhone(q)
  const missingSet = new Set(missingActionIds())
  const quietSet = new Set(quietJobIds())

  const filtered = state.tracker.jobs.filter((j) => {
    const stg = jobStage(j)
    if (state.filterStatus === 'Missing' && !missingSet.has(j.id)) return false
    if (state.filterStatus === 'Quiet' && !quietSet.has(j.id)) return false
    if (state.filterStatus !== 'All' && state.filterStatus !== 'Missing' && state.filterStatus !== 'Quiet' && stg !== state.filterStatus && j.status !== state.filterStatus) return false
    if (!q) return true
    const c = contactFor(j.id)
    const haystack = `${j.company} ${j.role} ${j.location} ${c?.name || ''}`.toLowerCase()
    if (haystack.includes(q)) return true
    if (normQ && c?.phone && normalizePhone(c.phone).includes(normQ)) return true
    return false
  }).sort((a, b) => (b.created_at || 0) - (a.created_at || 0))

  const chip = (id, label) => `<button class="chip ${state.filterStatus === id ? 'active' : ''}" type="button" data-filter="${id}">${label}</button>`
  const allQuestions = state.tracker.questions || []
  const matchedQs = searchQuestions(state.qSearch)

  return `
    <div class="field">
      <input id="jobs-search" type="search" placeholder="Search company, phone, HR, role..." value="${escapeHtml(state.search)}" aria-label="Search jobs">
    </div>
    <div class="chips">
      ${chip('All', 'All')}
      ${chip('Missing', 'Needs action')}
      ${chip('Quiet', 'Gone quiet')}
      ${STAGES.map((s) => chip(s, stageLabel(s))).join('')}
    </div>
    <div class="card">
      <details ${state.qSearch ? 'open' : ''}>
        <summary>Question bank (${allQuestions.length})</summary>
        <div style="display:flex;flex-direction:column;gap:8px;padding-top:8px">
          <div class="field">
            <input id="qbank-search" type="search" placeholder="Search topic, question, or company..." value="${escapeHtml(state.qSearch)}" aria-label="Search question bank">
          </div>
          ${matchedQs.length === 0
            ? `<p class="item-sub">${allQuestions.length === 0 ? 'Log interview questions inside any job round to build your bank.' : 'No matching questions.'}</p>`
            : matchedQs.slice(0, 15).map((item) => `
              <div style="border-top:1px solid var(--border);padding-top:6px">
                <div class="row between">
                  <strong>${escapeHtml(item.topic || 'General')}</strong>
                  <span class="item-time">${escapeHtml(displayName(jobById(item.job_id)))}</span>
                </div>
                <div class="item-sub" style="color:var(--text)">${escapeHtml(item.question)}</div>
                ${item.answer ? `<div class="item-sub">Answer: ${escapeHtml(item.answer)}</div>` : ''}
                ${item.to_study ? '<span class="badge badge-missing">To study</span>' : ''}
              </div>
            `).join('')
          }
        </div>
      </details>
    </div>
    ${filtered.length === 0 ? `
      <div class="card empty">
        <div class="empty-icon">&#128269;</div>
        <p class="empty-title">No matching jobs</p>
        <p class="empty-desc">${state.tracker.jobs.length === 0 ? 'Add your first recruiter call to get started.' : 'Try clearing your search or changing the filter.'}</p>
      </div>
    ` : filtered.map((j) => {
      const c = contactFor(j.id)
      const tel = c ? telHref(c.phone) : ''
      const needsAct = missingSet.has(j.id)
      const isQuiet = quietSet.has(j.id)
      const stg = jobStage(j)
      return `
        <div class="card" data-open-job="${j.id}" style="cursor:pointer">
          <div class="row between">
            <div class="grow">
              <p class="item-title">${escapeHtml(displayName(j))}</p>
              <p class="item-sub">${escapeHtml([j.role, c?.name, j.location].filter(Boolean).join(' · ') || c?.phone || 'No extra details')}</p>
            </div>
            <span class="badge badge-${stageToStatus(stg)}">${escapeHtml(stageLabel(stg))}</span>
          </div>
          <div class="row-wrap">
            ${needsAct ? '<span class="badge badge-missing">No next action</span>' : ''}
            ${isQuiet ? '<span class="badge badge-overdue">Gone quiet</span>' : ''}
            ${tel ? `<a class="btn btn-sm" href="${tel}" onclick="event.stopPropagation()">Call</a>` : ''}
            <button class="btn btn-sm" type="button" data-open-job="${j.id}">Open</button>
          </div>
        </div>
      `
    }).join('')}
  `
}

function renderAdd() {
  const sug = state.parsedSuggestion
  return `
    <div class="card">
      <div class="field">
        <label for="add-company">Company</label>
        <input id="add-company" type="text" placeholder="e.g. Acme Corp" autocomplete="organization">
      </div>
      <div class="field">
        <label for="add-phone">Phone number</label>
        <input id="add-phone" type="tel" inputmode="tel" placeholder="+91 98765 43210" autocomplete="tel">
      </div>
      <p class="item-sub">Only company or phone is required.</p>
      <div class="grid-2">
        <button class="btn btn-primary" type="button" id="btn-save-call">Save Call</button>
        <button class="btn btn-danger" type="button" id="btn-save-missed">Missed (+1h)</button>
      </div>
    </div>

    ${state.dupMatches ? `
      <div class="card card-warn">
        <strong>Possible duplicate found</strong>
        <p class="item-sub" style="color:inherit">Matches: ${state.dupMatches.map((id) => escapeHtml(displayName(jobById(id)))).join(', ')}</p>
        <div class="row-wrap">
          <button class="btn btn-sm" type="button" data-open-job="${state.dupMatches[0]}">Open existing</button>
          <button class="btn btn-primary btn-sm" type="button" id="btn-add-anyway">Add anyway</button>
        </div>
      </div>
    ` : ''}

    <div class="card">
      <details>
        <summary>More details (optional)</summary>
        <div style="display:flex;flex-direction:column;gap:10px;padding-top:6px">
          <div class="field"><label for="add-hr">HR / Recruiter name</label><input id="add-hr" type="text" placeholder="Priya"></div>
          <div class="field"><label for="add-role">Role</label><input id="add-role" type="text" placeholder="Backend Engineer"></div>
          <div class="grid-2">
            <div class="field">
              <label for="add-source">Source</label>
              <select id="add-source">${SOURCES.map((s) => `<option value="${s}">${s}</option>`).join('')}</select>
            </div>
            <div class="field"><label for="add-salary">Salary</label><input id="add-salary" type="text" placeholder="20 LPA"></div>
          </div>
          <div class="field"><label for="add-location">Location</label><input id="add-location" type="text" placeholder="Bengaluru"></div>
          <div class="field"><label for="add-notes">Notes</label><textarea id="add-notes" placeholder="What was discussed..."></textarea></div>
        </div>
      </details>
    </div>

    <div class="card">
      <details ${sug ? 'open' : ''}>
        <summary>Paste HR message to auto-fill</summary>
        <div style="display:flex;flex-direction:column;gap:10px;padding-top:6px">
          <textarea id="parse-input" placeholder="Paste email or WhatsApp message..."></textarea>
          <button class="btn" type="button" id="btn-parse-msg">Find phone, date &amp; time</button>
          ${sug ? `
            <div class="template-box">Suggested — Phone: ${escapeHtml(sug.phone || 'none')} · Date: ${escapeHtml(sug.date || 'none')} · Time: ${escapeHtml(sug.time || 'none')}</div>
            <button class="btn btn-primary btn-sm" type="button" id="btn-apply-parsed">Use suggested phone</button>
          ` : ''}
        </div>
      </details>
    </div>
  `
}

function renderDetail() {
  const j = jobById(state.selectedJobId)
  if (!j) return renderJobs()
  const c = contactFor(j.id)
  const tel = c ? telHref(c.phone) : ''
  const waBase = (msg) => c ? waHref(c.phone, msg) : ''
  const interviews = state.tracker.interviews.filter((iv) => iv.job_id === j.id).sort((a, b) => a.starts_at - b.starts_at)
  const actions = state.tracker.actions.filter((a) => a.job_id === j.id && !a.done).sort((a, b) => a.due_at - b.due_at)
  const timeline = state.tracker.events.filter((e) => e.job_id === j.id).sort((a, b) => b.time - a.time)
  const defaultDate = localDateKey(nowS() + 86400)
  const templates = [
    ['Missed call', `Hi${c?.name ? ' ' + c.name : ''}, sorry I missed your call regarding the ${j.role || 'opening'} at ${displayName(j)}. When is a good time to connect?`],
    ['Confirm slot', `Hi${c?.name ? ' ' + c.name : ''}, confirming my interview for ${j.role || 'the role'} at ${displayName(j)}. Looking forward to speaking with the team.`],
    ['Follow up', `Hi${c?.name ? ' ' + c.name : ''}, thank you for the conversation about ${j.role || 'the role'} at ${displayName(j)}. Checking in on the next steps.`],
    ['Reschedule', `Hi${c?.name ? ' ' + c.name : ''}, could we please reschedule our interview for ${j.role || 'the role'} at ${displayName(j)}? Happy to share alternate slots.`],
  ]

  const stg = jobStage(j)
  const stageHist = (state.tracker.stage_changes || []).filter((sc) => sc.job_id === j.id).sort((a, b) => b.time - a.time)
  const isQuiet = quietJobIds().includes(j.id)
  const safeLink = safeHttpUrl(j.job_link)

  return `
    <div class="card">
      <div class="row between">
        <div class="grow">
          <p class="item-title">${escapeHtml(displayName(j))}</p>
          <p class="item-sub">${escapeHtml([j.role, j.source, j.salary, j.location].filter(Boolean).join(' · '))}</p>
          ${c?.name || c?.phone ? `<p class="item-sub">${escapeHtml([c.name, c.phone].filter(Boolean).join(' · '))}</p>` : ''}
        </div>
        <span class="badge badge-${stageToStatus(stg)}">${escapeHtml(stageLabel(stg))}</span>
      </div>
      ${isQuiet ? `<p class="item-sub text-warn">No update for ${Number(state.tracker.quiet_days) || 7}+ days — follow up or close this job.</p>` : ''}
      ${tel ? `
        <div class="grid-2">
          <a class="btn btn-primary" href="${tel}">Call</a>
          <a class="btn btn-wa" href="${waBase(templates[0][1])}" target="_blank" rel="noopener">WhatsApp</a>
        </div>
      ` : ''}
      <div class="chips">
        ${STAGES.map((s) => `<button class="chip ${stg === s ? 'active' : ''}" type="button" data-set-stage="${s}">${escapeHtml(stageLabel(s))}</button>`).join('')}
      </div>
      <details>
        <summary>Stage history (${stageHist.length})</summary>
        <div style="display:flex;flex-direction:column;gap:6px;padding-top:6px">
          ${stageHist.length === 0
            ? '<p class="item-sub">No stage changes recorded yet (pre-V2 jobs start without history).</p>'
            : stageHist.map((sc) => `<div class="item-sub">${escapeHtml(stageLabel(sc.from_stage))} → <strong>${escapeHtml(stageLabel(sc.to_stage))}</strong> · ${escapeHtml(fmtLocal(sc.time))}</div>`).join('')
          }
        </div>
      </details>
    </div>

    <div class="card">
      <details ${j.job_link || j.description || j.resume_name || j.stated_ctc || j.stated_notice ? 'open' : ''}>
        <summary>Job details &amp; what I told HR</summary>
        <div style="display:flex;flex-direction:column;gap:10px;padding-top:8px">
          <div class="field">
            <label for="detail-resume-name">Resume sent</label>
            <input id="detail-resume-name" type="text" placeholder="e.g. Anshul_Backend_v3.pdf" value="${escapeHtml(j.resume_name || '')}">
          </div>
          <div class="field">
            <label for="detail-job-link">Job link</label>
            <input id="detail-job-link" type="url" placeholder="https://..." value="${escapeHtml(j.job_link || '')}">
          </div>
          ${safeLink ? `<a class="btn btn-sm" href="${escapeHtml(safeLink)}" target="_blank" rel="noopener">Open job posting</a>` : ''}
          <div class="field">
            <label for="detail-job-desc">Job description (saved offline)</label>
            <textarea id="detail-job-desc" placeholder="Paste JD so you keep it even if the posting is removed...">${escapeHtml(j.description || '')}</textarea>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="detail-stated-ctc">CTC quoted</label>
              <input id="detail-stated-ctc" type="text" placeholder="e.g. 22 LPA" value="${escapeHtml(j.stated_ctc || '')}">
            </div>
            <div class="field">
              <label for="detail-stated-notice">Notice quoted</label>
              <input id="detail-stated-notice" type="text" placeholder="e.g. 30 days" value="${escapeHtml(j.stated_notice || '')}">
            </div>
          </div>
          <div class="grid-2">
            <button class="btn btn-primary btn-sm" type="button" id="btn-save-job-details">Save details</button>
            <button class="btn btn-sm" type="button" id="btn-use-profile">Use my card</button>
          </div>
        </div>
      </details>
    </div>

    <div class="card">
      <div class="section-title" style="margin:0">Next actions (${actions.length})</div>
      ${actions.map((a) => `
        <div class="row between">
          <div class="grow">
            <strong>${escapeHtml(actionLabel(a.kind))}</strong>
            <div class="item-time">${escapeHtml(fmtLocal(a.due_at))}</div>
          </div>
          <button class="btn btn-primary btn-sm" type="button" data-done="${a.id}">Done</button>
          <button class="btn btn-sm" type="button" data-ics-action="${a.id}">.ics</button>
        </div>
      `).join('')}
      <div class="grid-2">
        <select id="new-act-type" aria-label="Action type">
          ${ACTION_TYPES.map(([id, lbl]) => `<option value="${id}">${lbl}</option>`).join('')}
        </select>
        <select id="new-act-when" aria-label="When due">
          <option value="1h">In 1 hour</option>
          <option value="eve">Evening 6 PM</option>
          <option value="tmr">Tomorrow 10 AM</option>
        </select>
      </div>
      <button class="btn btn-primary btn-sm" type="button" id="btn-add-action">Add Action</button>
    </div>

    <div class="card">
      <div class="section-title" style="margin:0">Interviews (${interviews.length})</div>
      ${state.suggestedFollowup && state.suggestedFollowup.jobId === j.id ? `
        <div class="card card-warn" style="margin:4px 0">
          <strong>Send thank-you / follow-up tomorrow?</strong>
          <p class="item-sub" style="color:inherit">After ${escapeHtml(state.suggestedFollowup.round)} · Due ${escapeHtml(fmtLocal(state.suggestedFollowup.dueAt))}</p>
          <div class="grid-2">
            <button class="btn btn-primary btn-sm" type="button" id="btn-accept-followup">Add reminder</button>
            <button class="btn btn-sm" type="button" id="btn-dismiss-followup">Dismiss</button>
          </div>
        </div>
      ` : ''}
      ${interviews.map((iv) => {
        const checks = state.prep[iv.id] || []
        const doneCount = checks.filter(Boolean).length
        const ivSt = interviewState(iv)
        const joinUrl = safeHttpUrl(iv.join_link || iv.link)
        const dirUrl = directionsHref(iv.address)
        const hist = (state.tracker.interview_changes || []).filter((hc) => hc.interview_id === iv.id).sort((a, b) => b.time - a.time)
        const ivQs = (state.tracker.questions || []).filter((qq) => qq.interview_id === iv.id)
        const badgeCls = ivSt === 'Cancelled' ? 'badge-overdue' : iv.result === 'Passed' ? 'badge-Offer' : iv.result === 'Missed' || iv.result === 'Rejected' ? 'badge-overdue' : 'badge-Interview'
        const badgeTxt = ivSt === 'Cancelled' ? 'Cancelled' : iv.result
        return `
          <div style="border-top:1px solid var(--border);padding-top:10px;display:flex;flex-direction:column;gap:8px">
            <div class="row between">
              <div class="grow">
                <strong>${escapeHtml(iv.round)} (${escapeHtml(iv.mode)})</strong>
                <div class="item-time">${escapeHtml(fmtLocal(iv.starts_at))} · ${iv.duration_mins} min${iv.round_type ? ` · ${escapeHtml(iv.round_type)}` : ''}</div>
                ${iv.interviewer ? `<div class="item-sub">Interviewer: ${escapeHtml(iv.interviewer)}</div>` : ''}
                ${iv.join_link || iv.link ? `<div class="item-sub">${escapeHtml(iv.join_link || iv.link)}</div>` : ''}
                ${iv.address ? `<div class="item-sub">${escapeHtml(iv.address)}</div>` : ''}
                ${iv.next_step ? `<div class="item-sub">Next step: ${escapeHtml(iv.next_step)}</div>` : ''}
              </div>
              <span class="badge ${badgeCls}">${escapeHtml(badgeTxt)}</span>
            </div>
            <div class="row-wrap">
              ${ivSt === 'Scheduled' && joinUrl ? `<a class="btn btn-primary btn-sm" href="${escapeHtml(joinUrl)}" target="_blank" rel="noopener">Join</a>` : ''}
              ${ivSt === 'Scheduled' && dirUrl ? `<a class="btn btn-sm" href="${escapeHtml(dirUrl)}" target="_blank" rel="noopener">Directions</a>` : ''}
              ${ivSt === 'Scheduled' && iv.result === 'Pending' ? `
                <button class="btn btn-primary btn-sm" type="button" data-iv-res="${iv.id}:Passed">Passed</button>
                <button class="btn btn-sm" type="button" data-iv-res="${iv.id}:Rejected">Rejected</button>
                <button class="btn btn-danger-outline btn-sm" type="button" data-iv-res="${iv.id}:Missed">Missed</button>
              ` : ''}
              <button class="btn btn-sm" type="button" data-ics-iv="${iv.id}">Add to Calendar</button>
            </div>
            ${ivSt === 'Scheduled' ? `
              <details>
                <summary>Reschedule or cancel</summary>
                <div style="display:flex;flex-direction:column;gap:8px;padding-top:6px">
                  <div class="grid-2">
                    <div class="field"><label>New date</label><input type="date" id="resched-date-${iv.id}" value="${localDateKey(iv.starts_at)}"></div>
                    <div class="field"><label>New time</label><input type="time" id="resched-time-${iv.id}" value="${localTimeInput(iv.starts_at)}"></div>
                  </div>
                  <div class="field"><label>Reason (optional)</label><input type="text" id="resched-reason-${iv.id}" placeholder="HR requested new slot"></div>
                  <div class="grid-2">
                    <button class="btn btn-primary btn-sm" type="button" data-resched="${iv.id}">Save New Time</button>
                    <button class="btn btn-danger-outline btn-sm" type="button" data-cancel-iv="${iv.id}">Cancel Interview</button>
                  </div>
                  <p class="item-sub">Reminder: replace or remove the old calendar entry after changing.</p>
                </div>
              </details>
            ` : ''}
            ${hist.length > 0 ? `
              <details>
                <summary>Change history (${hist.length})</summary>
                <div style="display:flex;flex-direction:column;gap:4px;padding-top:6px">
                  ${hist.map((hc) => `<div class="item-sub">${hc.new_time === 0 ? `Cancelled (was ${escapeHtml(fmtLocal(hc.old_time))})` : `${escapeHtml(fmtLocal(hc.old_time))} → <strong>${escapeHtml(fmtLocal(hc.new_time))}</strong>`}${hc.reason ? ` · ${escapeHtml(hc.reason)}` : ''}</div>`).join('')}
                </div>
              </details>
            ` : ''}
            <details>
              <summary>Questions asked (${ivQs.length})</summary>
              <div style="display:flex;flex-direction:column;gap:8px;padding-top:6px">
                ${ivQs.map((qq) => `
                  <div style="border-top:1px solid var(--border);padding-top:6px">
                    <div class="row between">
                      <strong>${escapeHtml(qq.topic || 'General')}</strong>
                      ${qq.to_study ? '<span class="badge badge-missing">To study</span>' : ''}
                    </div>
                    <div class="item-sub" style="color:var(--text)">${escapeHtml(qq.question)}</div>
                    ${qq.answer ? `<div class="item-sub">Answer: ${escapeHtml(qq.answer)}</div>` : ''}
                  </div>
                `).join('')}
                <div class="field"><label>Topic</label><input type="text" id="q-topic-${iv.id}" placeholder="e.g. Databases"></div>
                <div class="field"><label>Question</label><input type="text" id="q-text-${iv.id}" placeholder="What were you asked?"></div>
                <div class="field"><label>How I answered</label><textarea id="q-ans-${iv.id}" placeholder="Notes or follow-up study points..."></textarea></div>
                <label class="check-row"><input type="checkbox" id="q-study-${iv.id}"><span>Need to study this</span></label>
                <button class="btn btn-primary btn-sm" type="button" data-add-q="${iv.id}">Save Question</button>
              </div>
            </details>
            <details>
              <summary>Prep checklist (${doneCount}/${PREP_ITEMS.length})</summary>
              ${PREP_ITEMS.map((item, idx) => `
                <label class="check-row">
                  <input type="checkbox" data-prep="${iv.id}:${idx}" ${checks[idx] ? 'checked' : ''}>
                  <span class="${checks[idx] ? 'check-done' : ''}">${escapeHtml(item)}</span>
                </label>
              `).join('')}
            </details>
          </div>
        `
      }).join('')}

      <details>
        <summary>+ Schedule interview</summary>
        <div style="display:flex;flex-direction:column;gap:10px;padding-top:6px">
          <div class="grid-2">
            <div class="field"><label for="iv-round">Round</label><input id="iv-round" type="text" placeholder="Round 1"></div>
            <div class="field">
              <label for="iv-round-type">Type</label>
              <select id="iv-round-type">
                <option value="HR">HR</option>
                <option value="Technical">Technical</option>
                <option value="System Design">System Design</option>
                <option value="Managerial">Managerial</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>
          <div class="grid-2">
            <div class="field"><label for="iv-date">Date</label><input id="iv-date" type="date" value="${defaultDate}"></div>
            <div class="field"><label for="iv-time">Time</label><input id="iv-time" type="time" value="11:00"></div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="iv-mode">Mode</label>
              <select id="iv-mode"><option>Video</option><option>Phone</option><option>Onsite</option></select>
            </div>
            <div class="field">
              <label for="iv-dur">Duration (min)</label>
              <input id="iv-dur" type="number" inputmode="numeric" value="60" min="15" max="240">
            </div>
          </div>
          <div class="field"><label for="iv-interviewer">Interviewer (optional)</label><input id="iv-interviewer" type="text" placeholder="Name / role"></div>
          <div class="field"><label for="iv-link">Meeting link (for video)</label><input id="iv-link" type="url" placeholder="https://meet.google.com/..."></div>
          <div class="field"><label for="iv-address">Address (for onsite)</label><input id="iv-address" type="text" placeholder="Office address"></div>
          <div class="field"><label for="iv-next-step">Next step (optional)</label><input id="iv-next-step" type="text" placeholder="e.g. Await HR call"></div>
          <div id="iv-overlap-warn" class="item-sub text-warn" hidden></div>
          <button class="btn btn-primary" type="button" id="btn-sched-iv">Schedule Interview</button>
        </div>
      </details>
    </div>

    ${(() => {
      const off = offerForJob(j.id)
      const replyDate = off && off.reply_by > 0 ? localDateKey(off.reply_by) : ''
      const mode = off?.work_mode || 'Hybrid'
      return `
        <div class="card">
          <details ${off ? 'open' : ''}>
            <summary>Offer details${off ? ` (${escapeHtml(off.fixed_pay || 'saved')})` : ''}</summary>
            <div style="display:flex;flex-direction:column;gap:10px;padding-top:8px">
              <div class="grid-2">
                <div class="field"><label for="off-fixed">Fixed pay</label><input id="off-fixed" type="text" placeholder="e.g. 22 LPA" value="${escapeHtml(off?.fixed_pay || '')}"></div>
                <div class="field"><label for="off-var">Variable pay</label><input id="off-var" type="text" placeholder="e.g. 2 LPA" value="${escapeHtml(off?.variable_pay || '')}"></div>
              </div>
              <div class="grid-2">
                <div class="field"><label for="off-loc">Location</label><input id="off-loc" type="text" placeholder="Bengaluru" value="${escapeHtml(off?.location || '')}"></div>
                <div class="field">
                  <label for="off-mode">Work mode</label>
                  <select id="off-mode">
                    <option ${mode === 'Remote' ? 'selected' : ''}>Remote</option>
                    <option ${mode === 'Hybrid' ? 'selected' : ''}>Hybrid</option>
                    <option ${mode === 'Onsite' ? 'selected' : ''}>Onsite</option>
                  </select>
                </div>
              </div>
              <div class="grid-2">
                <div class="field"><label for="off-join">Joining date</label><input id="off-join" type="date" value="${escapeHtml(off?.joining_date || '')}"></div>
                <div class="field"><label for="off-reply">Reply by</label><input id="off-reply" type="date" value="${escapeHtml(replyDate)}"></div>
              </div>
              <button class="btn btn-primary btn-sm" type="button" id="btn-save-offer">Save Offer</button>
            </div>
          </details>
        </div>
      `
    })()}

    <div class="card">
      <div class="section-title" style="margin:0">Quick replies</div>
      <details>
        <summary>Reply templates</summary>
        <div style="display:flex;flex-direction:column;gap:10px;padding-top:6px">
          ${templates.map(([title, body], idx) => `
            <div>
              <strong>${escapeHtml(title)}</strong>
              <div class="template-box" style="margin:4px 0 6px">${escapeHtml(body)}</div>
              <div class="row-wrap">
                <button class="btn btn-sm" type="button" data-copy-tpl="${idx}">Copy</button>
                ${tel ? `<a class="btn btn-wa btn-sm" href="${waBase(body)}" target="_blank" rel="noopener">Send on WhatsApp</a>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      </details>
    </div>

    <div class="card">
      <div class="section-title" style="margin:0">Timeline (${timeline.length})</div>
      <div class="field">
        <textarea id="paste-email" placeholder="Paste email, message, or call note..."></textarea>
      </div>
      <div class="row-wrap">
        <button class="btn btn-primary btn-sm" type="button" id="btn-add-email">Save to Timeline</button>
        <button class="btn btn-sm" type="button" id="btn-parse-detail">Extract date &amp; time</button>
      </div>
      ${timeline.map((e) => `
        <div style="border-top:1px solid var(--border);padding-top:8px">
          <div class="item-time">${escapeHtml(e.kind === 'MissedCall' ? 'Missed call' : e.kind)} · ${escapeHtml(fmtLocal(e.time))}</div>
          <div class="item-sub" style="color:var(--text);white-space:pre-wrap">${escapeHtml(e.text)}</div>
        </div>
      `).join('')}
    </div>

    <div class="card">
      ${state.confirmDeleteId === j.id ? `
        <p class="item-title text-danger">Delete ${escapeHtml(displayName(j))} and all its history?</p>
        <div class="grid-2">
          <button class="btn btn-danger" type="button" id="btn-del-confirm">Delete</button>
          <button class="btn" type="button" id="btn-del-cancel">Cancel</button>
        </div>
      ` : `
        <button class="btn btn-danger-outline btn-block" type="button" id="btn-del-req">Delete Job</button>
      `}
    </div>
  `
}

function renderSettings() {
  const overdue = backupOverdue()
  const usedBytes = storageUsageBytes()
  const usedKb = (usedBytes / 1024).toFixed(1)
  const nearLimit = usedBytes > STORAGE_LIMIT_BYTES * 0.8
  const hasPreV3 = !!localStorage.getItem(PRE_V3_BACKUP_KEY)
  const profile = state.tracker.profile || emptyProfile()
  const quietDays = Number(state.tracker.quiet_days) > 0 ? Number(state.tracker.quiet_days) : 7
  return `
    ${state.corruptRaw !== null ? renderCorruptBanner() : ''}
    <div class="card">
      <div class="section-title" style="margin:0">My CTC &amp; Notice Card</div>
      <p class="item-sub">Keep these handy so you answer HR consistently.</p>
      <div class="grid-2">
        <div class="field"><label for="prof-cur-ctc">Current CTC</label><input id="prof-cur-ctc" type="text" placeholder="e.g. 18 LPA" value="${escapeHtml(profile.current_ctc || '')}"></div>
        <div class="field"><label for="prof-exp-ctc">Expected CTC</label><input id="prof-exp-ctc" type="text" placeholder="e.g. 24 LPA" value="${escapeHtml(profile.expected_ctc || '')}"></div>
      </div>
      <div class="grid-2">
        <div class="field"><label for="prof-notice">Notice period</label><input id="prof-notice" type="text" placeholder="e.g. 60 days" value="${escapeHtml(profile.notice_period || '')}"></div>
        <div class="field"><label for="prof-lwd">Last working day</label><input id="prof-lwd" type="date" value="${escapeHtml(profile.last_working_day || '')}"></div>
      </div>
      <div class="field">
        <label for="setting-quiet-days">Flag jobs gone quiet after (days)</label>
        <input id="setting-quiet-days" type="number" inputmode="numeric" min="1" max="90" value="${quietDays}">
      </div>
      <button class="btn btn-primary btn-sm" type="button" id="btn-save-profile">Save Card &amp; Settings</button>
    </div>

    <div class="card">
      <div class="section-title" style="margin:0">Backup &amp; Restore</div>
      <p class="item-title ${overdue ? 'text-warn' : 'text-ok'}">
        ${state.lastBackupAt <= 0 ? 'No backup saved yet' : overdue ? 'Backup is over 7 days old' : 'Backup is up to date'}
      </p>
      ${state.lastBackupAt > 0 ? `<p class="item-sub">Last backup: ${escapeHtml(fmtLocal(state.lastBackupAt))}</p>` : ''}
      <p class="item-sub">${state.tracker.jobs.length} jobs · ${state.tracker.actions.length} actions · ${state.tracker.interviews.length} interviews</p>
      <p class="item-sub ${nearLimit ? 'text-warn' : ''}">Storage used: ${usedKb} KB / ~5 MB${nearLimit ? ' (getting full — export a backup)' : ''}</p>
      <div class="grid-2">
        <button class="btn btn-primary" type="button" id="btn-export-json">Export Backup</button>
        <button class="btn" type="button" id="btn-import-json">Import Backup</button>
      </div>
      ${hasPreV3 ? `<button class="btn btn-block" type="button" id="btn-dl-prev3">Download Pre-V2 Backup</button>` : ''}
      <p class="item-sub">Invalid or damaged backup files are rejected safely without changing your existing data.</p>
    </div>

    <div class="card">
      <div class="section-title" style="margin:0">Appearance</div>
      <div class="chips">
        ${['system', 'light', 'dark'].map((t) => `
          <button class="chip ${state.theme === t ? 'active' : ''}" type="button" data-theme-pick="${t}">
            ${t === 'system' ? 'Auto' : t[0].toUpperCase() + t.slice(1)}
          </button>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-title" style="margin:0">Privacy</div>
      <p class="item-sub">All your data stays on this iPhone. There is no account, no server, no tracking, and no cost.</p>
    </div>
  `
}

// ── Render & Event Wiring ─────────────────────────────────────────────────────
function render() {
  const titleEl = document.getElementById('page-title')
  const backBtn = document.getElementById('back-btn')
  const fab = document.getElementById('fab-add')
  const view = document.getElementById('view')

  const titles = { today: 'Today', jobs: 'Jobs', add: 'Quick Add', detail: 'Job Detail', settings: 'Settings' }
  titleEl.textContent = titles[state.screen] || 'CallBack'
  backBtn.hidden = state.screen !== 'detail' && state.screen !== 'add'
  fab.hidden = state.screen === 'add' || state.screen === 'detail' || state.screen === 'settings'

  document.querySelectorAll('.tab').forEach((btn) => {
    const active = btn.dataset.tab === state.screen || (btn.dataset.tab === 'jobs' && state.screen === 'detail')
    if (active) btn.setAttribute('aria-current', 'page')
    else btn.removeAttribute('aria-current')
  })

  if (state.screen === 'today') view.innerHTML = renderToday()
  else if (state.screen === 'jobs') view.innerHTML = renderJobs()
  else if (state.screen === 'add') view.innerHTML = renderAdd()
  else if (state.screen === 'detail') view.innerHTML = renderDetail()
  else view.innerHTML = renderSettings()

  wireView()
}

function submitQuickAdd(missed, force = false) {
  const company = (document.getElementById('add-company')?.value || '').trim()
  const phone = (document.getElementById('add-phone')?.value || '').trim()
  const hr_name = (document.getElementById('add-hr')?.value || '').trim()
  const role = (document.getElementById('add-role')?.value || '').trim()
  const source = document.getElementById('add-source')?.value || 'Other'
  const salary = (document.getElementById('add-salary')?.value || '').trim()
  const location = (document.getElementById('add-location')?.value || '').trim()
  const notes = (document.getElementById('add-notes')?.value || '').trim()

  if (!company && !normalizePhone(phone)) {
    showToast('Enter a company name or phone number')
    return
  }

  if (!force) {
    const dups = findDuplicates(company, role, phone)
    if (dups.length > 0) {
      state.dupMatches = dups
      state.pendingAdd = { company, phone, hr_name, role, source, salary, location, notes, missed }
      render()
      return
    }
  }

  const now = nowS()
  const jobId = state.tracker.next_job_id++
  state.tracker.jobs.push({
    id: jobId, company, role, source, salary, location, status: 'Called', created_at: now,
    stage: 'Screening', job_link: '', description: '', resume_name: '', stated_ctc: '', stated_notice: '',
  })
  if (hr_name || phone) {
    state.tracker.contacts.push({ id: state.tracker.next_contact_id++, job_id: jobId, name: hr_name, phone, email: '' })
  }
  if (notes) {
    state.tracker.events.push({ id: state.tracker.next_event_id++, job_id: jobId, kind: 'Note', time: now, text: notes })
  }
  if (missed) {
    state.tracker.events.push({ id: state.tracker.next_event_id++, job_id: jobId, kind: 'MissedCall', time: now, text: 'Missed call' })
    state.tracker.actions.push({ id: state.tracker.next_action_id++, job_id: jobId, kind: 'CallBack', due_at: now + 3600, done: false })
  }
  saveState()
  showToast(missed ? 'Missed call saved (+1h reminder)' : 'Call saved')
  go('detail', jobId)
}

function wireView() {
  // Corrupt recovery
  document.getElementById('btn-dl-raw')?.addEventListener('click', () => {
    downloadFile(`callback-raw-recovery-${localDateKey()}.txt`, state.corruptRaw || '', 'text/plain;charset=utf-8')
  })
  document.getElementById('btn-reset-corrupt')?.addEventListener('click', () => {
    state.corruptRaw = null
    state.tracker = emptyTracker()
    saveState()
    render()
  })

  // Today shortcuts
  document.getElementById('btn-go-backup')?.addEventListener('click', () => go('settings'))
  document.getElementById('btn-show-missing')?.addEventListener('click', () => {
    state.filterStatus = 'Missing'
    go('jobs')
  })
  document.getElementById('btn-show-quiet')?.addEventListener('click', () => {
    state.filterStatus = 'Quiet'
    go('jobs')
  })

  // Open job
  document.querySelectorAll('[data-open-job]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation()
      go('detail', Number(el.dataset.openJob))
    })
  })

  // Done with Undo
  document.querySelectorAll('[data-done]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const aid = Number(btn.dataset.done)
      const act = state.tracker.actions.find((a) => a.id === aid)
      if (!act) return
      captureUndo('Action done')
      act.done = true
      saveState()
      render()
      showToast('Marked done', true)
    })
  })

  // Snooze toggle & presets
  document.querySelectorAll('[data-snooze-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const bar = document.querySelector(`[data-snooze-bar="${btn.dataset.snoozeOpen}"]`)
      if (bar) bar.hidden = !bar.hidden
    })
  })
  document.querySelectorAll('[data-snooze]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [idStr, mode] = btn.dataset.snooze.split(':')
      const act = state.tracker.actions.find((a) => a.id === Number(idStr))
      if (!act) return
      const t = snoozeTargets()
      act.due_at = mode === 'eve' ? t.evening : mode === 'tmr' ? t.tomorrow : t.plus1h
      saveState()
      render()
      showToast(`Moved to ${fmtLocal(act.due_at)}`)
    })
  })

  // Calendar .ics
  document.querySelectorAll('[data-ics-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = state.tracker.actions.find((a) => a.id === Number(btn.dataset.icsAction))
      if (!act) return
      const job = jobById(act.job_id)
      const ics = buildIcs(`action-${act.id}@callback.local`, `${actionLabel(act.kind)} - ${displayName(job)}`, '', act.due_at, act.due_at + 1800)
      downloadFile(`callback-action-${act.id}.ics`, ics, 'text/calendar;charset=utf-8')
      showToast('Calendar reminder ready')
    })
  })
  document.querySelectorAll('[data-ics-iv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const iv = state.tracker.interviews.find((x) => x.id === Number(btn.dataset.icsIv))
      if (!iv) return
      const job = jobById(iv.job_id)
      const endS = iv.starts_at + (iv.duration_mins || 60) * 60
      const loc = iv.join_link || iv.link || iv.address || ''
      const ics = buildIcs(`interview-${iv.id}@callback.local`, `${displayName(job)} - ${iv.round}`, loc, iv.starts_at, endS)
      downloadFile(`callback-interview-${iv.id}.ics`, ics, 'text/calendar;charset=utf-8')
      showToast('Calendar reminder ready')
    })
  })

  // Jobs search & filters
  const searchEl = document.getElementById('jobs-search')
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      const pos = searchEl.selectionStart
      state.search = searchEl.value
      render()
      const next = document.getElementById('jobs-search')
      if (next) {
        next.focus()
        next.setSelectionRange(pos, pos)
      }
    })
  }
  const qbankEl = document.getElementById('qbank-search')
  if (qbankEl) {
    qbankEl.addEventListener('input', () => {
      const pos = qbankEl.selectionStart
      state.qSearch = qbankEl.value
      render()
      const next = document.getElementById('qbank-search')
      if (next) {
        next.focus()
        next.setSelectionRange(pos, pos)
      }
    })
  }
  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.filterStatus = btn.dataset.filter
      render()
    })
  })

  // Quick Add
  document.getElementById('btn-save-call')?.addEventListener('click', () => submitQuickAdd(false))
  document.getElementById('btn-save-missed')?.addEventListener('click', () => submitQuickAdd(true))
  document.getElementById('btn-add-anyway')?.addEventListener('click', () => {
    const p = state.pendingAdd
    if (!p) return
    const now = nowS()
    const jobId = state.tracker.next_job_id++
    state.tracker.jobs.push({
      id: jobId, company: p.company, role: p.role, source: p.source, salary: p.salary, location: p.location, status: 'Called', created_at: now,
      stage: 'Screening', job_link: '', description: '', resume_name: '', stated_ctc: '', stated_notice: '',
    })
    if (p.hr_name || p.phone) state.tracker.contacts.push({ id: state.tracker.next_contact_id++, job_id: jobId, name: p.hr_name, phone: p.phone, email: '' })
    if (p.notes) state.tracker.events.push({ id: state.tracker.next_event_id++, job_id: jobId, kind: 'Note', time: now, text: p.notes })
    if (p.missed) {
      state.tracker.events.push({ id: state.tracker.next_event_id++, job_id: jobId, kind: 'MissedCall', time: now, text: 'Missed call' })
      state.tracker.actions.push({ id: state.tracker.next_action_id++, job_id: jobId, kind: 'CallBack', due_at: now + 3600, done: false })
    }
    saveState()
    showToast('Added')
    go('detail', jobId)
  })
  document.getElementById('btn-parse-msg')?.addEventListener('click', () => {
    const txt = document.getElementById('parse-input')?.value || ''
    state.parsedSuggestion = parseHrMessage(txt)
    render()
  })
  document.getElementById('btn-apply-parsed')?.addEventListener('click', () => {
    const sug = state.parsedSuggestion
    if (sug && sug.phone) {
      const ph = document.getElementById('add-phone')
      if (ph) ph.value = sug.phone
      showToast('Phone filled — check & save')
    }
  })

  // Detail stage, job details, actions, interviews, prep, templates, timeline, delete
  document.querySelectorAll('[data-set-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const j = jobById(state.selectedJobId)
      if (!j) return
      const next = btn.dataset.setStage
      if (setJobStage(j, next)) {
        saveState()
        render()
        showToast(`Stage: ${stageLabel(next)}`)
      }
    })
  })
  document.getElementById('btn-save-job-details')?.addEventListener('click', () => {
    const j = jobById(state.selectedJobId)
    if (!j) return
    j.resume_name = (document.getElementById('detail-resume-name')?.value || '').trim()
    j.job_link = (document.getElementById('detail-job-link')?.value || '').trim()
    j.description = (document.getElementById('detail-job-desc')?.value || '').trim()
    j.stated_ctc = (document.getElementById('detail-stated-ctc')?.value || '').trim()
    j.stated_notice = (document.getElementById('detail-stated-notice')?.value || '').trim()
    if (saveState()) {
      render()
      showToast('Job details saved')
    }
  })
  document.getElementById('btn-use-profile')?.addEventListener('click', () => {
    const p = state.tracker.profile || emptyProfile()
    const ctcEl = document.getElementById('detail-stated-ctc')
    const noticeEl = document.getElementById('detail-stated-notice')
    if (!p.expected_ctc && !p.current_ctc && !p.notice_period) {
      showToast('Fill your CTC & Notice card in Settings first')
      return
    }
    if (ctcEl && (p.expected_ctc || p.current_ctc)) ctcEl.value = p.expected_ctc || p.current_ctc
    if (noticeEl && p.notice_period) noticeEl.value = p.notice_period
    showToast('Filled from your card — tap Save details')
  })
  document.getElementById('btn-add-action')?.addEventListener('click', () => {
    const kind = document.getElementById('new-act-type')?.value || 'FollowUp'
    const when = document.getElementById('new-act-when')?.value || '1h'
    const t = snoozeTargets()
    const due = when === 'eve' ? t.evening : when === 'tmr' ? t.tomorrow : t.plus1h
    state.tracker.actions.push({ id: state.tracker.next_action_id++, job_id: state.selectedJobId, kind, due_at: due, done: false })
    saveState()
    render()
    showToast(`Added: ${actionLabel(kind)}`)
  })

  const checkOverlap = () => {
    const warnEl = document.getElementById('iv-overlap-warn')
    const start = combineLocalDateTime(document.getElementById('iv-date')?.value, document.getElementById('iv-time')?.value)
    const dur = Number(document.getElementById('iv-dur')?.value) || 60
    if (!warnEl || !start) return
    const ov = findOverlaps(start, dur)
    if (ov.length > 0) {
      warnEl.textContent = `Heads up: overlaps with ${ov.length} existing interview${ov.length === 1 ? '' : 's'}.`
      warnEl.hidden = false
    } else {
      warnEl.hidden = true
    }
  }
  document.getElementById('iv-date')?.addEventListener('change', checkOverlap)
  document.getElementById('iv-time')?.addEventListener('change', checkOverlap)
  document.getElementById('iv-dur')?.addEventListener('input', checkOverlap)

  document.getElementById('btn-sched-iv')?.addEventListener('click', () => {
    const round = (document.getElementById('iv-round')?.value || '').trim() || 'Interview'
    const round_type = (document.getElementById('iv-round-type')?.value || '').trim()
    const start = combineLocalDateTime(document.getElementById('iv-date')?.value, document.getElementById('iv-time')?.value)
    const dur = Math.max(15, Number(document.getElementById('iv-dur')?.value) || 60)
    const mode = document.getElementById('iv-mode')?.value || 'Video'
    const interviewer = (document.getElementById('iv-interviewer')?.value || '').trim()
    const join_link = (document.getElementById('iv-link')?.value || '').trim()
    const address = (document.getElementById('iv-address')?.value || '').trim()
    const next_step = (document.getElementById('iv-next-step')?.value || '').trim()
    if (!start) {
      showToast('Pick a valid date and time')
      return
    }
    const ov = findOverlaps(start, dur)
    const id = state.tracker.next_interview_id++
    state.tracker.interviews.push({
      id, job_id: state.selectedJobId, round, starts_at: start, duration_mins: dur, mode,
      link: join_link || address, contact: '', result: 'Pending',
      round_type, interviewer, state: 'Scheduled', join_link, address, next_step,
    })
    const j = jobById(state.selectedJobId)
    if (j) setJobStage(j, 'Interview')
    saveState()
    render()
    showToast(ov.length > 0 ? 'Scheduled (note: overlaps another slot)' : 'Interview scheduled')
  })

  document.querySelectorAll('[data-iv-res]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [idStr, result] = btn.dataset.ivRes.split(':')
      const iv = state.tracker.interviews.find((x) => x.id === Number(idStr))
      if (!iv) return
      iv.result = result
      iv.state = migrateResultToState(result)
      const now = nowS()
      state.tracker.events.push({ id: state.tracker.next_event_id++, job_id: iv.job_id, kind: 'Note', time: now, text: `Interview ${iv.round}: ${result}` })
      if (result === 'Missed') {
        state.tracker.actions.push({ id: state.tracker.next_action_id++, job_id: iv.job_id, kind: 'FollowUp', due_at: now + 3600, done: false })
        state.suggestedFollowup = null
      } else {
        state.suggestedFollowup = { jobId: iv.job_id, round: iv.round, dueAt: now + 86400 }
      }
      saveState()
      render()
      showToast(result === 'Missed' ? 'Marked Missed — follow-up added' : `Marked ${result}`)
    })
  })

  document.getElementById('btn-accept-followup')?.addEventListener('click', () => {
    const sug = state.suggestedFollowup
    if (!sug) return
    state.tracker.actions.push({ id: state.tracker.next_action_id++, job_id: sug.jobId, kind: 'FollowUp', due_at: sug.dueAt, done: false })
    state.suggestedFollowup = null
    saveState()
    render()
    showToast('Follow-up reminder added')
  })
  document.getElementById('btn-dismiss-followup')?.addEventListener('click', () => {
    state.suggestedFollowup = null
    render()
  })

  document.querySelectorAll('[data-add-q]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ivId = Number(btn.dataset.addQ)
      const iv = state.tracker.interviews.find((x) => x.id === ivId)
      if (!iv) return
      const topic = (document.getElementById(`q-topic-${ivId}`)?.value || '').trim()
      const question = (document.getElementById(`q-text-${ivId}`)?.value || '').trim()
      const answer = (document.getElementById(`q-ans-${ivId}`)?.value || '').trim()
      const to_study = !!document.getElementById(`q-study-${ivId}`)?.checked
      if (!question) {
        showToast('Enter the question first')
        return
      }
      if (!Array.isArray(state.tracker.questions)) state.tracker.questions = []
      state.tracker.questions.push({
        id: state.tracker.next_question_id++,
        interview_id: ivId,
        job_id: iv.job_id,
        topic,
        question,
        answer,
        to_study,
      })
      saveState()
      render()
      showToast('Question saved to bank')
    })
  })

  document.querySelectorAll('[data-resched]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.resched)
      const iv = state.tracker.interviews.find((x) => x.id === id)
      if (!iv) return
      const newTime = combineLocalDateTime(
        document.getElementById(`resched-date-${id}`)?.value,
        document.getElementById(`resched-time-${id}`)?.value,
      )
      const reason = (document.getElementById(`resched-reason-${id}`)?.value || '').trim()
      if (!newTime) {
        showToast('Pick a valid new date and time')
        return
      }
      if (rescheduleInterview(iv, newTime, reason)) {
        saveState()
        render()
        showToast('Rescheduled — replace old calendar entry')
      }
    })
  })

  document.querySelectorAll('[data-cancel-iv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.cancelIv)
      const iv = state.tracker.interviews.find((x) => x.id === id)
      if (!iv) return
      const reason = (document.getElementById(`resched-reason-${id}`)?.value || '').trim()
      if (cancelInterview(iv, reason)) {
        saveState()
        render()
        showToast('Cancelled — remove old calendar entry')
      }
    })
  })

  document.querySelectorAll('[data-prep]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const [ivId, idx] = cb.dataset.prep.split(':')
      if (!state.prep[ivId]) state.prep[ivId] = []
      state.prep[ivId][Number(idx)] = cb.checked
      saveState()
      const lbl = cb.nextElementSibling
      if (lbl) lbl.classList.toggle('check-done', cb.checked)
      const details = cb.closest('details')
      const summary = details?.querySelector('summary')
      if (summary) {
        const doneCount = (state.prep[ivId] || []).filter(Boolean).length
        summary.textContent = `Prep checklist (${doneCount}/${PREP_ITEMS.length})`
      }
    })
  })

  document.querySelectorAll('[data-copy-tpl]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const boxes = document.querySelectorAll('.template-box')
      const txt = boxes[Number(btn.dataset.copyTpl)]?.textContent || ''
      try {
        await navigator.clipboard.writeText(txt)
        showToast('Copied reply')
      } catch (_) {
        showToast('Long-press text to copy')
      }
    })
  })

  document.getElementById('btn-add-email')?.addEventListener('click', () => {
    const txt = (document.getElementById('paste-email')?.value || '').trim()
    if (!txt) {
      showToast('Paste a message or note first')
      return
    }
    state.tracker.events.push({ id: state.tracker.next_event_id++, job_id: state.selectedJobId, kind: 'Email', time: nowS(), text: txt })
    saveState()
    render()
    showToast('Saved to timeline')
  })

  document.getElementById('btn-parse-detail')?.addEventListener('click', () => {
    const txt = (document.getElementById('paste-email')?.value || '').trim()
    const sug = parseHrMessage(txt)
    if (!sug.date && !sug.time && !sug.phone) {
      showToast('No date, time, or phone spotted')
      return
    }
    const parts = []
    if (sug.date) parts.push(`Date ${sug.date}`)
    if (sug.time) parts.push(`Time ${sug.time}`)
    if (sug.phone) parts.push(`Phone ${sug.phone}`)
    showToast(`Found: ${parts.join(' · ')}`)
  })

  document.getElementById('btn-save-offer')?.addEventListener('click', () => {
    const fixed_pay = (document.getElementById('off-fixed')?.value || '').trim()
    const variable_pay = (document.getElementById('off-var')?.value || '').trim()
    const location = (document.getElementById('off-loc')?.value || '').trim()
    const work_mode = document.getElementById('off-mode')?.value || 'Hybrid'
    const joining_date = (document.getElementById('off-join')?.value || '').trim()
    const replyRaw = (document.getElementById('off-reply')?.value || '').trim()
    const reply_by = replyRaw ? (combineLocalDateTime(replyRaw, '18:00') || 0) : 0
    upsertOffer(state.selectedJobId, fixed_pay, variable_pay, location, work_mode, joining_date, reply_by)
    if (saveState()) {
      render()
      showToast('Offer saved')
    }
  })

  document.getElementById('btn-del-req')?.addEventListener('click', () => {
    state.confirmDeleteId = state.selectedJobId
    render()
  })
  document.getElementById('btn-del-cancel')?.addEventListener('click', () => {
    state.confirmDeleteId = null
    render()
  })
  document.getElementById('btn-del-confirm')?.addEventListener('click', () => {
    const jid = state.confirmDeleteId
    if (!jid) return
    captureUndo('Job deleted')
    state.tracker.jobs = state.tracker.jobs.filter((j) => j.id !== jid)
    state.tracker.contacts = state.tracker.contacts.filter((c) => c.job_id !== jid)
    state.tracker.events = state.tracker.events.filter((e) => e.job_id !== jid)
    state.tracker.actions = state.tracker.actions.filter((a) => a.job_id !== jid)
    state.tracker.interviews = state.tracker.interviews.filter((iv) => iv.job_id !== jid)
    state.tracker.stage_changes = (state.tracker.stage_changes || []).filter((sc) => sc.job_id !== jid)
    state.tracker.questions = (state.tracker.questions || []).filter((q) => q.job_id !== jid)
    state.tracker.offers = (state.tracker.offers || []).filter((o) => o.job_id !== jid)
    state.confirmDeleteId = null
    saveState()
    go('jobs')
    showToast('Job deleted', true)
  })

  // Settings: Profile card, Gone quiet, Export / Import / Theme
  document.getElementById('btn-save-profile')?.addEventListener('click', () => {
    state.tracker.profile = {
      current_ctc: (document.getElementById('prof-cur-ctc')?.value || '').trim(),
      expected_ctc: (document.getElementById('prof-exp-ctc')?.value || '').trim(),
      notice_period: (document.getElementById('prof-notice')?.value || '').trim(),
      last_working_day: (document.getElementById('prof-lwd')?.value || '').trim(),
    }
    const rawDays = Number(document.getElementById('setting-quiet-days')?.value)
    state.tracker.quiet_days = Number.isFinite(rawDays) && rawDays >= 1 ? Math.floor(rawDays) : 7
    if (saveState()) {
      render()
      showToast('Card & settings saved')
    }
  })
  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    const ts = nowS()
    const json = JSON.stringify({
      schema_version: SCHEMA_VERSION,
      last_backup_at: ts,
      tracker: state.tracker,
      prep: state.prep,
    }, null, 2)
    try {
      downloadFile(`callback-backup-${localDateKey(ts)}.json`, json, 'application/json')
      state.lastBackupAt = ts
      saveState()
      render()
      showToast('Backup exported')
    } catch (_) {
      showToast('Export failed — please try again')
    }
  })

  document.getElementById('btn-import-json')?.addEventListener('click', () => {
    document.getElementById('import-input')?.click()
  })

  document.getElementById('btn-dl-prev3')?.addEventListener('click', () => {
    const rawPre = localStorage.getItem(PRE_V3_BACKUP_KEY)
    if (!rawPre) return
    downloadFile(`callback-pre-v2-backup-${localDateKey()}.json`, rawPre, 'application/json')
    showToast('Pre-V2 backup downloaded')
  })

  document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.theme = btn.dataset.themePick
      localStorage.setItem(THEME_KEY, state.theme)
      applyTheme()
      render()
    })
  })
}

// ── Global wiring & boot ──────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => go(btn.dataset.tab))
})
document.getElementById('fab-add').addEventListener('click', () => go('add'))
document.getElementById('back-btn').addEventListener('click', () => {
  go(state.screen === 'detail' ? 'jobs' : 'today')
})
document.getElementById('toast-undo').addEventListener('click', performUndo)
document.getElementById('theme-toggle').addEventListener('click', () => {
  state.theme = state.theme === 'dark' ? 'light' : 'dark'
  localStorage.setItem(THEME_KEY, state.theme)
  applyTheme()
})
document.getElementById('import-input').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    const text = await file.text()
    const snap = migrateSnapshot(JSON.parse(text))
    captureUndo('Backup restored')
    state.corruptRaw = null
    state.tracker = snap.tracker
    state.lastBackupAt = snap.last_backup_at
    if (snap.prep) state.prep = snap.prep
    saveState()
    go('today')
    showToast(`Restored ${snap.tracker.jobs.length} jobs`, true)
  } catch (_) {
    showToast('Invalid backup file — nothing changed')
  }
})

// Boot
applyTheme()
loadState()
render()

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {})
}
