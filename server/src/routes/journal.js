// Journal de l'enfant (NAR-152) : appels sortants, reçus et bloqués, déverrouillages
// (device_events) et messages rapides (quick_messages), du plus récent au plus ancien.
//   GET /children/:id/journal/days?from=&to= : jours avec activité (NAR-290, voir plus bas).
//   GET /children/:id/usage : comptes d'usage sur 7 et 12 jours (NAR-299, voir plus bas).
//   GET /children/:id/week?end=AAAA-MM-JJ : bilan d'une semaine du lundi au dimanche (NAR-311, voir plus bas).
//   GET /children/:id/journal?kind=all|calls|blocked|messages|unlocks|sos&before=<curseur>&limit=&counts=1&day=AAAA-MM-JJ|today
// day (NAR-233) : un seul jour, à l'heure de Madagascar, comme les nombres du jour ; « today » : le
// jour du serveur (NAR-244). La réponse rend alors `day`, la date retenue, que l'app renvoie pour les
// pages suivantes (jamais « today » de nouveau : passé minuit, ce serait un autre jour). Sans day :
// tous les jours (accueil) et nombres d'aujourd'hui.
// Tous les membres de la famille ; jamais l'admin de la plateforme (pas membre). Pages
// par curseur (date, identifiant) : ni doublon ni trou si de nouveaux événements arrivent
// pendant la lecture. Numéros et noms déchiffrés ici seulement, champ par champ.
// SOS en ligne (NAR-252) : une ligne par alerte (sos_alerts), à son heure de début, avec son issue
// (prise en charge et par qui, membre actuel seulement ; annulée ; sans prise en charge) ; jamais
// sa position, qui reste sur l'écran de l'alerte. Alertes du téléphone : NAR-147, pas au journal.
// `kind=all` ne les rend qu'avec `include=sos` : un bundle antérieur ne sait pas afficher cette
// ligne (il planterait) ; `kind=sos` les rend toujours, le nombre du jour `sos` aussi (ignoré par lui).
// SOS resté hors ligne (NAR-256) : le déroulé d'un SOS natif (sos_runs) sans alerte en ligne, à son
// heure de début (horloge du serveur), `offline: true`, son issue (`outcome`) et, s'il a été répondu,
// le contact qui a décroché (nom de la liste actuelle). Sans position. Rendu seulement avec
// `offline=1` (un bundle antérieur ne sait pas l'afficher ; paramètre à part : un serveur antérieur
// lit toujours `include=sos` tel quel), compté alors dans `sos` du jour s'il n'a pas été annulé.
// Jamais un déroulé dont l'alerte a été purgée (alert_id remis à NULL, purge à 90 jours après son
// début) : seuls les déroulés commencés depuis moins de 90 jours moins une heure de marge.
// Sortie du verrou en cours (NAR-253) : le téléphone n'envoie sa ligne qu'à la fermeture (durée
// réelle) ; d'ici là, la sortie qu'il a rapportée (child_devices, NAR-216) apparaît « en cours »
// (`ongoing`, `until`), à son heure d'ouverture (horloge du serveur), identifiant = le téléphone.
// Elle s'efface dès que ce téléphone a envoyé une ligne de sortie reçue après cette ouverture
// (la ligne définitive arrive souvent avant le rapport « verrouillé ») : jamais de doublon.
import { HttpError, isUuid } from '../lib.js'
import { ROLES, requireOwnFamily } from '../families.js'
import { openField } from '../crypto-fields.js'
import { eventAad } from './devices.js'
import { readersOf, sentText } from './messages.js'
import { STATUS_CASE, answeredContactId, contactNames } from './sos.js'

const KINDS = {
  all: { events: ['call_out', 'call_in', 'call_blocked', 'unlock'], messages: true, sos: true },
  calls: { events: ['call_out', 'call_in'], messages: false, sos: false },
  blocked: { events: ['call_blocked'], messages: false, sos: false },
  messages: { events: [], messages: true, sos: false },
  unlocks: { events: ['unlock'], messages: false, sos: false },
  sos: { events: [], messages: false, sos: true }
}
// Sortie rapportée ouverte par un téléphone actif, sans sa ligne définitive. Celle-ci est reconnue
// à l'horloge du serveur seule (celle du téléphone peut être fausse) : même téléphone, même
// origine, reçue environ « sa durée » après l'ouverture (1 min avant à 3 min après : arrondis,
// trajet réseau). Une ligne d'une sortie précédente arrivée en retard ne l'efface donc pas.
const ONGOING = `d.revoked_at IS NULL AND d.unlocked_until > now() AND d.unlock_started_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM device_events e WHERE e.device_id = d.id AND e.kind = 'unlock'
                    AND e.unlock_source = d.unlock_source AND e.duration_s IS NOT NULL
                    AND e.created_at BETWEEN d.unlock_started_at + make_interval(secs => e.duration_s - 60)
                                         AND d.unlock_started_at + make_interval(secs => e.duration_s + 180))`
const childNotFound = () => new HttpError(404, 'Enfant introuvable.', 'child_not_found')
// Jour « AAAA-MM-JJ » qui existe vraiment (pas de 2026-02-30 ramené au 2 mars), année 2000 à 2999
// (l'an 0 ferait échouer PostgreSQL : 400, jamais 500).
export function parseDay(raw) {
  if (typeof raw !== 'string' || !/^2\d{3}-\d{2}-\d{2}$/.test(raw)) return null
  const d = new Date(`${raw}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === raw ? raw : null
}

export async function journalRoutes(app) {
  const { db, config } = app

  // Jours avec activité (« Journal plus vivant », NAR-290) : point sous les jours de la carte semaine et du
  // calendrier. GET /children/:id/journal/days?from=AAAA-MM-JJ&to=AAAA-MM-JJ (62 jours au plus, jour de
  // Madagascar). Tous les membres. Rend seulement les jours où il s'est passé quelque chose (appel, appel
  // bloqué, sortie du verrou, message, SOS, annulé compris) et, pour chacun, s'il y a eu un SOS non annulé. Aucun détail.
  app.get('/children/:id/journal/days', async (req) => {
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    const unknown = Object.keys(req.query).filter((k) => k !== 'from' && k !== 'to')
    const from = parseDay(req.query.from), to = parseDay(req.query.to)
    if (unknown.length || !from || !to || to < from || (Date.parse(to) - Date.parse(from)) / 86400000 > 61) throw new HttpError(400, 'Requête invalide.', 'invalid_range')
    const { rows } = await db.query(
      `WITH span AS (SELECT $3::date::timestamp AT TIME ZONE 'Indian/Antananarivo' AS start,
                            ($4::date + 1)::timestamp AT TIME ZONE 'Indian/Antananarivo' AS stop),
       ev AS (
         SELECT e.started_at AS at, false AS sos FROM device_events e, span WHERE e.child_id = $1 AND e.family_id = $2 AND e.started_at >= span.start AND e.started_at < span.stop
         UNION ALL SELECT q.created_at, false FROM quick_messages q, span WHERE q.child_id = $1 AND q.family_id = $2 AND q.created_at >= span.start AND q.created_at < span.stop
         UNION ALL SELECT a.started_at, a.cancelled_at IS NULL FROM sos_alerts a, span WHERE a.child_id = $1 AND a.family_id = $2 AND a.started_at >= span.start AND a.started_at < span.stop
         UNION ALL SELECT r.started_at, r.outcome <> 'cancelled' FROM sos_runs r, span WHERE r.child_id = $1 AND r.family_id = $2 AND r.alert_id IS NULL
                     AND r.started_at > now() - interval '90 days' + interval '1 hour' AND r.started_at >= span.start AND r.started_at < span.stop)
       SELECT to_char(at AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS day, bool_or(sos) AS sos
         FROM ev GROUP BY 1 ORDER BY 1`,
      [child.id, own.familyId, from, to])
    return { days: rows.map((r) => ({ day: r.day, sos: r.sos })) }
  })

  // Comptes d'usage (NAR-299) : tirés du journal déjà gardé 90 jours, rien de nouveau collecté.
  // GET /children/:id/usage — tous les membres ; autre famille ou inconnu : 404 ; aucun paramètre (sinon 400).
  // Rend, sur les 7 derniers jours (glissants, horloge du serveur) : messages par emplacement et appels
  // (passés ou reçus) par contact de la liste, avec l'heure du dernier ; sur les 12 derniers jours de
  // Madagascar : les jours où le téléphone s'est manifesté (appel, appel bloqué, sortie du verrou, message,
  // SOS). Aucun numéro, nom, texte ni position : des nombres et des identifiants de contact.
  app.get('/children/:id/usage', async (req) => {
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    if (Object.keys(req.query).length) throw new HttpError(400, 'Requête invalide.', 'invalid_query')
    const [messages, calls, days] = await Promise.all([
      db.query(
        `SELECT slot, count(*)::int AS n FROM quick_messages
          WHERE child_id = $1 AND family_id = $2 AND created_at > now() - interval '7 days' GROUP BY slot`,
        [child.id, own.familyId]),
      db.query(
        `SELECT e.contact_id, count(*)::int AS n, max(e.started_at) AS last_at FROM device_events e
           JOIN allowed_contacts c ON c.id = e.contact_id AND c.child_id = e.child_id AND c.family_id = e.family_id
          WHERE e.child_id = $1 AND e.family_id = $2 AND e.kind IN ('call_out', 'call_in')
            AND e.started_at > now() - interval '7 days'
          GROUP BY e.contact_id`,
        [child.id, own.familyId]),
      db.query(
        `WITH since AS (SELECT (((now() AT TIME ZONE 'Indian/Antananarivo')::date - 11)::timestamp AT TIME ZONE 'Indian/Antananarivo') AS start),
         ev AS (
           SELECT e.started_at AS at FROM device_events e, since WHERE e.child_id = $1 AND e.family_id = $2 AND e.started_at >= since.start
           UNION ALL SELECT q.created_at FROM quick_messages q, since WHERE q.child_id = $1 AND q.family_id = $2 AND q.created_at >= since.start
           UNION ALL SELECT a.started_at FROM sos_alerts a, since WHERE a.child_id = $1 AND a.family_id = $2 AND a.started_at >= since.start)
         SELECT DISTINCT to_char(at AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS day FROM ev ORDER BY 1`,
        [child.id, own.familyId])
    ])
    return {
      messages: Object.fromEntries(messages.rows.map((r) => [String(r.slot), r.n])),
      calls: calls.rows.map((r) => ({ contactId: r.contact_id, count: r.n, lastAt: new Date(r.last_at).toISOString() })),
      activeDays: days.rows.map((r) => r.day)
    }
  })

  // « La semaine de Rasoa » (NAR-311, canvas « Encore plus loin », board F) : bilan d'une semaine du lundi au
  // dimanche, jour de Madagascar, tiré du journal déjà gardé 90 jours. GET /children/:id/week?end=AAAA-MM-JJ —
  // tous les membres ; autre famille ou inconnu : 404 ; tout autre paramètre : 400. end : un jour de la semaine
  // voulue ; sans lui, la semaine qui finit le dimanche le plus récent (aujourd'hui si c'est dimanche).
  // Rend des nombres seulement : activité par jour (7 barres, SOS non annulés à part), totaux, jours des SOS,
  // jour le plus actif, emplacement du message le plus envoyé, sorties du verrou et leurs minutes. Ni position,
  // ni numéro, ni nom, ni texte. Une sortie du verrou encore ouverte n'est pas comptée (pas de durée).
  app.get('/children/:id/week', async (req) => {
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()
    const unknown = Object.keys(req.query).filter((k) => k !== 'end')
    const end = req.query.end === undefined ? null : parseDay(req.query.end)
    if (unknown.length || (req.query.end !== undefined && !end)) throw new HttpError(400, 'Requête invalide.', 'invalid_week')
    const shift = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
    let ref = end
    if (!ref) {
      const { rows: [r] } = await db.query("SELECT to_char(now() AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS d")
      ref = r.d
    }
    const dow = new Date(`${ref}T00:00:00Z`).getUTCDay() // 0 = dimanche
    const monday = end ? shift(ref, -((dow + 6) % 7)) : shift(ref, -dow - 6)
    const keys = Array.from({ length: 7 }, (_, i) => shift(monday, i))
    const { rows } = await db.query(
      `WITH span AS (SELECT $3::date::timestamp AT TIME ZONE 'Indian/Antananarivo' AS start,
                            ($3::date + 7)::timestamp AT TIME ZONE 'Indian/Antananarivo' AS stop),
       ev AS (
         SELECT e.started_at AS at, CASE WHEN e.kind IN ('call_out', 'call_in') THEN 'call' WHEN e.kind = 'call_blocked' THEN 'blocked' ELSE 'unlock' END AS type,
                e.duration_s AS dur, NULL::smallint AS slot, false AS handled
           FROM device_events e, span WHERE e.child_id = $1 AND e.family_id = $2 AND e.started_at >= span.start AND e.started_at < span.stop
         UNION ALL SELECT q.created_at, 'message', NULL, q.slot, false
           FROM quick_messages q, span WHERE q.child_id = $1 AND q.family_id = $2 AND q.created_at >= span.start AND q.created_at < span.stop
         UNION ALL SELECT a.started_at, 'sos', NULL, NULL, a.handled_by IS NOT NULL OR a.resolved_by IS NOT NULL
           FROM sos_alerts a, span WHERE a.child_id = $1 AND a.family_id = $2 AND a.cancelled_at IS NULL AND a.started_at >= span.start AND a.started_at < span.stop
         UNION ALL SELECT r.started_at, 'sos', NULL, NULL, r.outcome IN ('answered', 'handled')
           FROM sos_runs r, span WHERE r.child_id = $1 AND r.family_id = $2 AND r.alert_id IS NULL AND r.outcome <> 'cancelled'
            AND r.started_at > now() - interval '90 days' + interval '1 hour' AND r.started_at >= span.start AND r.started_at < span.stop)
       SELECT to_char(at AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS day, type, slot,
              count(*)::int AS n, COALESCE(sum(dur), 0)::int AS dur, count(*) FILTER (WHERE handled)::int AS handled
         FROM ev GROUP BY 1, 2, 3`,
      [child.id, own.familyId, monday])
    const days = keys.map((day) => ({ day, count: 0, sos: 0 }))
    const totals = { calls: 0, messages: 0, sos: 0, sosHandled: 0, blocked: 0, unlocks: 0 }
    const slots = new Map()
    let unlockS = 0
    for (const r of rows) {
      const d = days.find((x) => x.day === r.day)
      if (!d) continue
      d.count += r.n
      if (r.type === 'call') totals.calls += r.n
      else if (r.type === 'blocked') totals.blocked += r.n
      else if (r.type === 'unlock') { totals.unlocks += r.n; unlockS += r.dur }
      else if (r.type === 'message') { totals.messages += r.n; slots.set(r.slot, (slots.get(r.slot) ?? 0) + r.n) }
      else { totals.sos += r.n; totals.sosHandled += r.handled; d.sos += r.n }
    }
    // À égalité : le premier jour de la semaine, le plus petit emplacement.
    const busiest = days.reduce((best, d) => (d.count > (best?.count ?? 0) ? d : best), null)
    const favourite = [...slots.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
    return {
      start: monday,
      end: keys[6],
      days,
      totals,
      sosDays: days.filter((d) => d.sos > 0).map((d) => d.day),
      busiestDay: busiest?.day ?? null,
      favouriteSlot: favourite ? favourite[0] : null,
      unlockMinutes: Math.round(unlockS / 60)
    }
  })

  app.get('/children/:id/journal', async (req) => {
    if (!isUuid(req.params.id)) throw childNotFound()
    const own = await requireOwnFamily(db, req, ROLES)
    const { rows: [child] } = await db.query('SELECT id FROM children WHERE id = $1 AND family_id = $2', [req.params.id, own.familyId])
    if (!child) throw childNotFound()

    const kindName = typeof req.query.kind === 'string' && KINDS[req.query.kind] ? req.query.kind : 'all'
    const include = typeof req.query.include === 'string' ? req.query.include.split(',') : []
    const kind = kindName === 'all' && !include.includes('sos') ? { ...KINDS.all, sos: false } : KINDS[kindName]
    const offline = req.query.offline === '1'
    // Jour demandé : validé avant toute lecture ; mal formé → 400 (jamais « tous les jours »).
    // « today » (NAR-244) : le jour courant du serveur à Madagascar, même horloge que les nombres
    // du jour (jamais celle du téléphone). Sans day : tous les jours (accueil).
    let day = null
    if (req.query.day === 'today') {
      const { rows: [r] } = await db.query("SELECT to_char(now() AT TIME ZONE 'Indian/Antananarivo', 'YYYY-MM-DD') AS d")
      day = r.d
    } else if (req.query.day !== undefined) {
      day = parseDay(req.query.day)
      if (!day) throw new HttpError(400, 'Jour invalide.', 'invalid_day')
    }
    const limit = Math.min(50, Math.max(1, Number.parseInt(String(req.query.limit ?? '30'), 10) || 30))
    // Curseur « date_identifiant » du dernier élément de la page précédente.
    let cursor = [null, null]
    if (req.query.before !== undefined) {
      // Curseur abîmé : refusé (renvoyer la première page la doublerait à l'écran).
      const [beforeAt, beforeId] = typeof req.query.before === 'string' ? req.query.before.split('_') : []
      if (!beforeAt || Number.isNaN(Date.parse(beforeAt)) || !isUuid(beforeId)) throw new HttpError(400, 'Curseur invalide.', 'invalid_cursor')
      cursor = [new Date(beforeAt), beforeId]
    }

    // Messages : à l'heure de réception (horloge du serveur, NAR-150) ; appels : à l'heure
    // où ils ont eu lieu. Une seule liste, triée sur (date, identifiant).
    const { rows } = await db.query(
      `SELECT * FROM (
         SELECT 'event' AS source, id, kind, date_trunc('milliseconds', started_at) AS at, contact_id, name_enc, phone_enc, duration_s, unlock_source, emergency_window, NULL::smallint AS slot, NULL::bytea AS text_enc, NULL::timestamptz AS until, NULL::text AS sos_status, NULL::text AS handler, NULL::timestamptz AS handled_at
           FROM device_events WHERE child_id = $1 AND family_id = $2 AND kind = ANY($3::text[])
         UNION ALL
         -- Millisecondes : le curseur (ISO) n'en garde pas plus ; sinon un message de la même
         -- milliseconde que le dernier de la page tomberait entre deux pages.
         SELECT 'message', id, 'message', date_trunc('milliseconds', created_at), NULL, NULL, NULL, NULL, NULL, NULL, slot, text_enc, NULL, NULL, NULL, NULL
           FROM quick_messages WHERE child_id = $1 AND family_id = $2 AND $4
         UNION ALL
         SELECT 'ongoing', d.id, 'unlock', date_trunc('milliseconds', d.unlock_started_at), NULL, NULL, NULL, NULL, d.unlock_source, NULL, NULL, NULL, d.unlocked_until, NULL, NULL, NULL
           FROM child_devices d WHERE d.child_id = $1 AND d.family_id = $2 AND 'unlock' = ANY($3::text[]) AND ${ONGOING}
         UNION ALL
         SELECT 'sos', a.id, 'sos', date_trunc('milliseconds', a.started_at), NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
                -- « En sécurité » se lit « pris en charge » au journal (par qui l'a prise, sinon qui l'a terminée).
                CASE WHEN a.cancelled_at IS NULL AND a.resolved_at IS NOT NULL THEN 'handled' ELSE ${STATUS_CASE} END,
                (SELECT u.name FROM users u JOIN memberships m ON m.user_id = u.id AND m.family_id = a.family_id WHERE u.id = COALESCE(a.handled_by, a.resolved_by)),
                COALESCE(a.handled_at, a.resolved_at)
           FROM sos_alerts a WHERE a.child_id = $1 AND a.family_id = $2 AND $9
         UNION ALL
         SELECT 'sos_run', r.id, 'sos', date_trunc('milliseconds', r.started_at), NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, r.outcome, NULL, NULL
           FROM sos_runs r WHERE r.child_id = $1 AND r.family_id = $2 AND r.alert_id IS NULL AND $9 AND $10
             AND r.started_at > now() - interval '90 days' + interval '1 hour'
       ) j
       WHERE ($5::timestamptz IS NULL OR (at, id) < ($5, $6::uuid))
         AND ($8::date IS NULL OR (at >= ($8::date::timestamp AT TIME ZONE 'Indian/Antananarivo')
                                AND at < (($8::date + 1)::timestamp AT TIME ZONE 'Indian/Antananarivo')))
       ORDER BY at DESC, id DESC LIMIT $7`,
      [child.id, own.familyId, kind.events, kind.messages, cursor[0], cursor[1], limit + 1, day, kind.sos, offline])
    const page = rows.slice(0, limit)
    // SOS hors ligne : contact qui a décroché, nommé par la liste actuelle (retiré : sans nom).
    const runIds = page.filter((r) => r.source === 'sos_run').map((r) => r.id)
    const { rows: runSteps } = runIds.length
      ? await db.query('SELECT id, steps FROM sos_runs WHERE id = ANY($1::uuid[]) AND child_id = $2 AND family_id = $3', [runIds, child.id, own.familyId])
      : { rows: [] }
    const answeredOf = new Map(runSteps.map((r) => [r.id, answeredContactId(r.steps)]))
    const answeredNames = await contactNames(db, config, own.familyId, [...answeredOf.values()])
    const readers = await readersOf(db, config, own.familyId, child.id, page.filter((r) => r.source === 'message').map((r) => r.id))

    const items = page.map((r) => {
      if (r.source === 'message') {
        const readBy = readers.get(r.id) ?? []
        // text : texte modifié tel qu'envoyé (NAR-173) ; null = texte par défaut traduit.
        return { id: r.id, kind: 'message', at: r.at, slot: r.slot, text: sentText(config, r), readBy: readBy.map((x) => ({ name: x.name, readAt: x.readAt })), readByMe: readBy.some((x) => x.userId === req.user.id) }
      }
      // Champs nommés un à un : ni position, ni téléphone, ni identifiant de compte.
      if (r.source === 'sos') return { id: r.id, kind: 'sos', at: r.at, status: r.sos_status, handledBy: r.handler ?? null, handledAt: r.handled_at ?? null }
      if (r.source === 'sos_run') {
        const contactId = answeredOf.get(r.id)
        return { id: r.id, kind: 'sos', at: r.at, offline: true, outcome: r.sos_status, answeredBy: (contactId && answeredNames.get(contactId)) || null }
      }
      if (r.source === 'ongoing') return { id: r.id, kind: 'unlock', at: r.at, source: r.unlock_source, durationS: null, ongoing: true, until: r.until }
      return {
        id: r.id,
        kind: r.kind,
        at: r.at,
        contactId: r.contact_id,
        name: r.name_enc ? openField(r.name_enc, config.dataKey, eventAad(r.id, 'name')) : null,
        phone: r.phone_enc ? openField(r.phone_enc, config.dataKey, eventAad(r.id, 'phone')) : null,
        durationS: r.duration_s,
        ...(r.kind === 'unlock' ? { source: r.unlock_source } : {}),
        // Appel reçu laissé sonner par la fenêtre des secours (NAR-196).
        ...(r.emergency_window ? { emergencyWindow: true } : {})
      }
    })
    const last = page.at(-1)
    const next = rows.length > limit && last ? `${last.at.toISOString()}_${last.id}` : null
    const dayOut = day ? { day } : {}
    if (cursor[0] || req.query.counts !== '1') return { items, next, ...dayOut }
    // Nombres du jour (tuiles de synthèse, NAR-175) : jour de Madagascar, borné des deux
    // côtés (un téléphone en avance ne compte jamais demain dans aujourd'hui). Seulement sur
    // demande et en première page : ils ne dépendent ni du filtre ni de la page. Jour choisi
    // (day, NAR-233) : ses nombres, rendus sous la même clé « today ».
    const { rows: [c] } = await db.query(
      `WITH d AS (SELECT COALESCE($3::date, (now() AT TIME ZONE 'Indian/Antananarivo')::date) AS v),
       day AS (
         SELECT d.v::timestamp AT TIME ZONE 'Indian/Antananarivo' AS start,
                (d.v + 1)::timestamp AT TIME ZONE 'Indian/Antananarivo' AS stop FROM d)
       SELECT
         count(*) FILTER (WHERE e.kind IN ('call_out', 'call_in'))::int AS calls,
         count(*) FILTER (WHERE e.kind = 'call_blocked')::int AS blocked,
         count(*) FILTER (WHERE e.kind = 'unlock')::int AS unlocks,
         (SELECT count(*)::int FROM quick_messages q, day WHERE q.child_id = $1 AND q.family_id = $2 AND q.created_at >= day.start AND q.created_at < day.stop) AS messages,
         (SELECT count(*)::int FROM child_devices d, day WHERE d.child_id = $1 AND d.family_id = $2 AND ${ONGOING}
             AND d.unlock_started_at >= day.start AND d.unlock_started_at < day.stop) AS ongoing,
         (SELECT count(*)::int FROM sos_alerts a, day WHERE a.child_id = $1 AND a.family_id = $2 AND a.cancelled_at IS NULL
             AND a.started_at >= day.start AND a.started_at < day.stop)
         + (SELECT count(*)::int FROM sos_runs r, day WHERE $4 AND r.child_id = $1 AND r.family_id = $2 AND r.alert_id IS NULL
             AND r.outcome <> 'cancelled' AND r.started_at > now() - interval '90 days' + interval '1 hour' AND r.started_at >= day.start AND r.started_at < day.stop) AS sos
       FROM day LEFT JOIN device_events e
         ON e.child_id = $1 AND e.family_id = $2 AND e.started_at >= day.start AND e.started_at < day.stop`,
      [child.id, own.familyId, day, offline])
    // Activité par heure du même jour (« Journal plus vivant », NAR-290) : nombre d'événements et de SOS
    // (non annulés) par heure de Madagascar, toutes pages confondues ; heures sans rien omises.
    const { rows: hours } = await db.query(
      `WITH d AS (SELECT COALESCE($3::date, (now() AT TIME ZONE 'Indian/Antananarivo')::date) AS v),
       day AS (SELECT d.v::timestamp AT TIME ZONE 'Indian/Antananarivo' AS start, (d.v + 1)::timestamp AT TIME ZONE 'Indian/Antananarivo' AS stop FROM d),
       ev AS (
         SELECT e.started_at AS at, 0 AS sos FROM device_events e, day WHERE e.child_id = $1 AND e.family_id = $2 AND e.started_at >= day.start AND e.started_at < day.stop
         UNION ALL SELECT q.created_at, 0 FROM quick_messages q, day WHERE q.child_id = $1 AND q.family_id = $2 AND q.created_at >= day.start AND q.created_at < day.stop
         UNION ALL SELECT d.unlock_started_at, 0 FROM child_devices d, day WHERE d.child_id = $1 AND d.family_id = $2 AND ${ONGOING}
                     AND d.unlock_started_at >= day.start AND d.unlock_started_at < day.stop
         UNION ALL SELECT a.started_at, 1 FROM sos_alerts a, day WHERE a.child_id = $1 AND a.family_id = $2 AND a.cancelled_at IS NULL AND a.started_at >= day.start AND a.started_at < day.stop
         UNION ALL SELECT r.started_at, 1 FROM sos_runs r, day WHERE $4 AND r.child_id = $1 AND r.family_id = $2 AND r.alert_id IS NULL AND r.outcome <> 'cancelled'
                     AND r.started_at > now() - interval '90 days' + interval '1 hour' AND r.started_at >= day.start AND r.started_at < day.stop)
       SELECT extract(hour FROM at AT TIME ZONE 'Indian/Antananarivo')::int AS h, count(*)::int AS n, sum(sos)::int AS sos FROM ev GROUP BY 1 ORDER BY 1`,
      [child.id, own.familyId, day, offline])
    return { items, next, ...dayOut, today: { calls: c.calls, blocked: c.blocked, messages: c.messages, unlocks: c.unlocks + c.ongoing, sos: c.sos }, hours }
  })
}
