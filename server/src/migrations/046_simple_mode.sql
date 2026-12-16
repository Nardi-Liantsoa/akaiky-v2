-- Mode simple (NAR-316, tranche B de NAR-314) : téléphone de l'enfant protégé sans Device Owner.
--
--   child_devices.protection   'full' (Device Owner, défaut) ou 'partial' (mode simple), envoyé par le
--                              relevé complet (POST /api/device/heartbeat).
--   child_devices.presence_at  heure du serveur du dernier signe de vie : ping de 30 s (POST /api/device/ping,
--                              gardé en mémoire et écrit par lots toutes les 60 s, server/src/presence.js) ou
--                              relevé complet. Ne recule jamais (GREATEST). Lue par la veille de 2 min.
--   device_alerts 'unreachable'  téléphone 'partial' muet depuis 2 min (veille de jobs.js) ; le signe de vie
--                              suivant la ferme.
--   device_escape_events       contournements vus par le téléphone (désépinglage, menu d'arrêt, garde coupée…),
--                              heure du serveur ; ajout seul, purgés à 30 jours. `notified` : la famille a été
--                              prévenue (une notification par type et par téléphone en 5 min).

ALTER TABLE child_devices
  ADD COLUMN protection  text NOT NULL DEFAULT 'full' CHECK (protection IN ('full', 'partial')),
  ADD COLUMN presence_at timestamptz;
CREATE INDEX child_devices_presence ON child_devices(presence_at) WHERE protection = 'partial' AND revoked_at IS NULL;

ALTER TABLE device_alerts DROP CONSTRAINT device_alerts_kind_check;
ALTER TABLE device_alerts ADD CONSTRAINT device_alerts_kind_check CHECK (kind IN ('battery_low', 'sim_absent', 'silent', 'unreachable'));

CREATE TABLE device_escape_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL,
  child_id   uuid NOT NULL,
  device_id  uuid NOT NULL REFERENCES child_devices(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('unpinned', 'launcher_changed', 'guard_off', 'admin_off', 'power_menu',
                                           'safe_mode_attempt', 'shutdown', 'unseen_boot', 'permission_lost', 'role_lost')),
  at         timestamptz NOT NULL DEFAULT now(),
  day        date NOT NULL DEFAULT ((now() AT TIME ZONE 'Indian/Antananarivo')::date),
  notified   boolean NOT NULL,
  FOREIGN KEY (family_id, child_id) REFERENCES children(family_id, id) ON DELETE CASCADE
);
CREATE INDEX device_escape_events_child ON device_escape_events(child_id, day, at DESC);
CREATE INDEX device_escape_events_device ON device_escape_events(device_id, kind, at DESC);
CREATE INDEX device_escape_events_at ON device_escape_events(at);

ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_event_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_event_check
  CHECK (event IN ('message', 'test', 'config', 'battery_low', 'sim_absent', 'silent', 'locate', 'sos', 'sos_cancelled', 'status',
                   'back_online', 'sos_resolved', 'sos_released', 'unreachable', 'unreachable_battery',
                   'escape_unpinned', 'escape_launcher_changed', 'escape_guard_off', 'escape_admin_off', 'escape_power_menu',
                   'escape_safe_mode_attempt', 'escape_shutdown', 'escape_unseen_boot', 'escape_permission_lost', 'escape_role_lost'));

-- Plafond horaire à part pour les alertes du mode simple (`user:<id>:escape`), comme les SOS.
ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_owner_key_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_owner_key_check
  CHECK (owner_key ~ '^(user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:sos|:escape)?|device:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:locate|:status|:config|:relock)?)$');

-- Purge (NAR-153) : reprise de 043, plus les contournements.
CREATE OR REPLACE FUNCTION purge_expired() RETURNS jsonb LANGUAGE plpgsql
  SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n_events int; n_messages int; n_audit int; n_audit_ip int; n_sessions int; n_tokens int;
  n_push_tokens int; n_push_outbox int; n_alerts int; n_heartbeat int; n_phone int;
  n_positions int; n_location_requests int; n_sos int; n_sos_runs int; n_status_events int; n_escape int;
  summary jsonb;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('akaiky:retention')) THEN RETURN NULL; END IF;
  UPDATE job_runs SET started_at = now()
   WHERE job = 'retention' AND (started_at IS NULL OR started_at < now() - interval '20 hours');
  IF NOT FOUND THEN RETURN NULL; END IF;

  WITH d AS (DELETE FROM device_events WHERE created_at < now() - interval '90 days' RETURNING 1)
    SELECT count(*) INTO n_events FROM d;
  WITH d AS (DELETE FROM quick_messages WHERE created_at < now() - interval '90 days' RETURNING 1)
    SELECT count(*) INTO n_messages FROM d;
  WITH d AS (DELETE FROM audit_log WHERE at < now() - interval '1 year' RETURNING 1)
    SELECT count(*) INTO n_audit FROM d;
  WITH d AS (UPDATE audit_log SET ip = NULL WHERE ip IS NOT NULL AND at < now() - interval '90 days' RETURNING 1)
    SELECT count(*) INTO n_audit_ip FROM d;

  WITH d AS (
    DELETE FROM sessions WHERE COALESCE(refresh_expires_at, expires_at) < now() - interval '30 days' RETURNING 1
  ) SELECT count(*) INTO n_sessions FROM d;
  WITH d AS (DELETE FROM device_sessions WHERE refresh_expires_at < now() - interval '30 days' RETURNING 1)
    SELECT n_sessions + count(*) INTO n_sessions FROM d;

  WITH d AS (
    DELETE FROM user_tokens WHERE expires_at < now() - interval '1 day' RETURNING 1
  ), p AS (
    DELETE FROM pairing_tokens WHERE expires_at < now() - interval '1 day' RETURNING 1
  ), i AS (
    DELETE FROM invitations WHERE expires_at < now() - interval '1 day' RETURNING 1
  ), m AS (
    DELETE FROM mfa_challenges WHERE expires_at < now() - interval '1 day' RETURNING 1
  ), e AS (
    DELETE FROM mfa_enrollment_invites WHERE expires_at < now() - interval '1 day' RETURNING 1
  ), t AS (
    DELETE FROM trusted_devices WHERE expires_at < now() - interval '1 day' RETURNING 1
  ), q AS (
    DELETE FROM security_quotas WHERE expires_at < now() - interval '1 day' RETURNING 1
  ) SELECT (SELECT count(*) FROM d) + (SELECT count(*) FROM p) + (SELECT count(*) FROM i) + (SELECT count(*) FROM m)
         + (SELECT count(*) FROM e) + (SELECT count(*) FROM t) + (SELECT count(*) FROM q) INTO n_tokens;

  WITH d AS (DELETE FROM push_tokens WHERE last_seen_at < now() - interval '60 days' RETURNING 1)
    SELECT count(*) INTO n_push_tokens FROM d;
  WITH d AS (DELETE FROM push_outbox WHERE (status IN ('sent', 'failed') OR token_id IS NULL) AND created_at < now() - interval '7 days' RETURNING 1)
    SELECT count(*) INTO n_push_outbox FROM d;

  -- Alertes du téléphone fermées depuis 90 jours (NAR-147) ; une alerte ouverte reste.
  WITH d AS (DELETE FROM device_alerts WHERE closed_at < now() - interval '90 days' RETURNING 1)
    SELECT count(*) INTO n_alerts FROM d;

  -- Jetons « signal de vie » (NAR-180) : échus, ou d'un téléphone qui n'a plus aucune
  -- session d'appareil renouvelable (l'écran ne pourrait plus jamais en émettre un).
  WITH d AS (
    UPDATE child_devices c SET heartbeat_token_hash = NULL, heartbeat_token_expires_at = NULL
     WHERE c.heartbeat_token_hash IS NOT NULL
       AND (c.heartbeat_token_expires_at IS NULL OR c.heartbeat_token_expires_at <= now()
            OR NOT EXISTS (SELECT 1 FROM device_sessions s WHERE s.device_id = c.id AND s.refresh_expires_at > now()))
    RETURNING 1
  ) SELECT count(*) INTO n_heartbeat FROM d;

  -- Codes SMS et compteurs d'envoi par numéro (NAR-136).
  WITH c AS (DELETE FROM phone_codes WHERE expires_at < now() - interval '1 day' RETURNING 1),
       l AS (DELETE FROM phone_send_limits WHERE window_expires_at < now() - interval '1 day' RETURNING 1)
    SELECT (SELECT count(*) FROM c) + (SELECT count(*) FROM l) INTO n_phone;

  -- Positions (NAR-203, C20) : 30 jours après réception, horloge du serveur (celle du
  -- téléphone peut être fausse). Demandes de position échues depuis un jour.
  WITH d AS (DELETE FROM positions WHERE received_at < now() - interval '30 days' RETURNING 1)
    SELECT count(*) INTO n_positions FROM d;
  WITH d AS (DELETE FROM location_requests WHERE watch_until < now() - interval '1 day' RETURNING 1)
    SELECT count(*) INTO n_location_requests FROM d;

  -- Alertes SOS (NAR-248) : 90 jours après leur début, comme le journal du téléphone ; leurs
  -- événements suivent (cascade). Leurs positions sont déjà parties à 30 jours.
  WITH d AS (DELETE FROM sos_alerts WHERE started_at < now() - interval '90 days' RETURNING 1)
    SELECT count(*) INTO n_sos FROM d;
  -- Déroulés des SOS natifs (NAR-255) : 90 jours après réception (horloge du serveur).
  WITH d AS (DELETE FROM sos_runs WHERE received_at < now() - interval '90 days' RETURNING 1)
    SELECT count(*) INTO n_sos_runs FROM d;
  -- Événements de l'état du téléphone (043) : 30 jours après leur heure (horloge du serveur).
  WITH d AS (DELETE FROM device_status_events WHERE at < now() - interval '30 days' RETURNING 1)
    SELECT count(*) INTO n_status_events FROM d;
  -- Contournements vus par le téléphone en mode simple (046) : 30 jours après leur heure.
  WITH d AS (DELETE FROM device_escape_events WHERE at < now() - interval '30 days' RETURNING 1)
    SELECT count(*) INTO n_escape FROM d;

  summary := jsonb_build_object('deviceEvents', n_events, 'quickMessages', n_messages, 'auditLog', n_audit,
    'auditIpCleared', n_audit_ip, 'sessions', n_sessions, 'tokens', n_tokens,
    'pushTokens', n_push_tokens, 'pushOutbox', n_push_outbox, 'deviceAlerts', n_alerts,
    'heartbeatTokens', n_heartbeat, 'phoneCodes', n_phone,
    'positions', n_positions, 'locationRequests', n_location_requests, 'sosAlerts', n_sos, 'sosRuns', n_sos_runs,
    'statusEvents', n_status_events, 'escapeEvents', n_escape);
  UPDATE job_runs SET finished_at = now(), result = summary WHERE job = 'retention';
  RETURN summary;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (protection, presence_at) ON child_devices TO app_runtime;
    -- Ajout seul : un contournement n'est jamais modifié ni effacé par l'application.
    GRANT SELECT, INSERT ON device_escape_events TO app_runtime;
  END IF;
END $$;
