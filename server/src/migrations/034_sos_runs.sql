-- Déroulé d'un SOS natif (NAR-255, tranche A de NAR-181).
--
--   sos_runs   un SOS lancé par le service natif du téléphone (SosService, NAR-151), envoyé par
--              l'écran au retour du réseau, une fois fini : SMS envoyés ou en échec, contacts
--              appelés, décroché ou non, composeur des secours, issue. Identifiant = celui du SOS
--              sur le téléphone (un renvoi ne crée jamais un second déroulé). Contacts désignés par
--              leur identifiant de la liste (allowed_contacts), jamais par leur numéro ; aucune
--              position, ni en clair ni chiffrée (elle ne part que dans le SMS). Début à l'heure
--              du serveur (moins l'âge mesuré par le téléphone, jamais son heure). Rattaché à
--              l'alerte en ligne de ce téléphone quand elle existe. Purgé 90 jours après réception.

CREATE TABLE sos_runs (
  id          uuid PRIMARY KEY,
  family_id   uuid NOT NULL,
  child_id    uuid NOT NULL,
  device_id   uuid NOT NULL REFERENCES child_devices(id) ON DELETE CASCADE,
  alert_id    uuid REFERENCES sos_alerts(id) ON DELETE SET NULL,
  started_at  timestamptz NOT NULL,
  outcome     text NOT NULL CHECK (outcome IN ('answered', 'cancelled', 'emergency', 'handled', 'interrupted')),
  -- Étapes validées une à une par la route (routes/sos.js) : atS, kind, contactId, result.
  steps       jsonb NOT NULL CHECK (jsonb_typeof(steps) = 'array' AND jsonb_array_length(steps) <= 60),
  received_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (family_id, child_id) REFERENCES children(family_id, id) ON DELETE CASCADE
);
CREATE INDEX sos_runs_alert ON sos_runs(alert_id) WHERE alert_id IS NOT NULL;
CREATE INDEX sos_runs_child ON sos_runs(child_id, started_at DESC);
CREATE INDEX sos_runs_received ON sos_runs(received_at);

-- Purge (NAR-153) : reprise de 033, plus les déroulés des SOS natifs.
CREATE OR REPLACE FUNCTION purge_expired() RETURNS jsonb LANGUAGE plpgsql
  SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n_events int; n_messages int; n_audit int; n_audit_ip int; n_sessions int; n_tokens int;
  n_push_tokens int; n_push_outbox int; n_alerts int; n_heartbeat int; n_phone int;
  n_positions int; n_location_requests int; n_sos int; n_sos_runs int;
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

  summary := jsonb_build_object('deviceEvents', n_events, 'quickMessages', n_messages, 'auditLog', n_audit,
    'auditIpCleared', n_audit_ip, 'sessions', n_sessions, 'tokens', n_tokens,
    'pushTokens', n_push_tokens, 'pushOutbox', n_push_outbox, 'deviceAlerts', n_alerts,
    'heartbeatTokens', n_heartbeat, 'phoneCodes', n_phone,
    'positions', n_positions, 'locationRequests', n_location_requests, 'sosAlerts', n_sos, 'sosRuns', n_sos_runs);
  UPDATE job_runs SET finished_at = now(), result = summary WHERE job = 'retention';
  RETURN summary;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    -- Ajout seul : un déroulé reçu n'est jamais modifié ni effacé par l'application.
    GRANT SELECT, INSERT ON sos_runs TO app_runtime;
  END IF;
END $$;
