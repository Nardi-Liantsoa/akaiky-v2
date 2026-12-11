-- État détaillé du téléphone de l'enfant (NAR-313, « Son téléphone » enrichi).
--
--   child_devices          derniers relevés détaillés envoyés par le signal (POST /api/device/heartbeat),
--                          tous facultatifs (NULL : coque antérieure ou relevé indisponible) : source de
--                          charge, batterie pleine, qualité du Wi-Fi (jamais son nom), opérateur de la carte
--                          SIM, génération et barres du réseau mobile, mode de sonnerie, mode avion (et
--                          depuis quand, heure du serveur), stockage interne libre et total (jamais par
--                          application : aucune donnée d'usage), économie de batterie, localisation du
--                          système activée. Versions de l'app et d'Android (007) tenues à jour par le signal.
--   device_status_events   ce qui a changé sur le téléphone, déduit par le serveur en comparant le signal au
--                          précédent : branché / débranché, batterie faible, Wi-Fi perdu / revenu, carte SIM
--                          retirée / remise, mode avion, mode silencieux, trou de plus de 20 min entre deux
--                          signaux (`gap`), et un repère `seen` par jour de Madagascar (« Toujours
--                          joignable ? » : jour sans signal). Colonnes de détail typées seulement ; le seul
--                          texte venu du téléphone est le nom de l'opérateur (40 caractères au plus). Ajout
--                          seul ; purgés 30 jours après leur heure (purge_expired()).

ALTER TABLE child_devices
  ADD COLUMN charging_source     text CHECK (charging_source IN ('ac', 'usb', 'wireless')),
  ADD COLUMN battery_full        boolean,
  ADD COLUMN wifi_quality        text CHECK (wifi_quality IN ('good', 'fair', 'weak')),
  ADD COLUMN carrier             text CHECK (char_length(carrier) BETWEEN 1 AND 40),
  ADD COLUMN mobile_gen          text CHECK (mobile_gen IN ('2G', '3G', '4G', '5G')),
  ADD COLUMN signal_bars         smallint CHECK (signal_bars BETWEEN 0 AND 4),
  ADD COLUMN ringer_mode         text CHECK (ringer_mode IN ('normal', 'vibrate', 'silent')),
  ADD COLUMN airplane_mode       boolean,
  ADD COLUMN airplane_since      timestamptz,
  ADD COLUMN storage_free_bytes  bigint CHECK (storage_free_bytes >= 0),
  ADD COLUMN storage_total_bytes bigint CHECK (storage_total_bytes > 0),
  ADD COLUMN power_saver         boolean,
  ADD COLUMN location_enabled    boolean;

CREATE TABLE device_status_events (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id  uuid NOT NULL,
  child_id   uuid NOT NULL,
  device_id  uuid NOT NULL REFERENCES child_devices(id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('plugged', 'unplugged', 'battery_low', 'wifi_lost', 'wifi_back',
                                           'sim_removed', 'sim_back', 'airplane_on', 'airplane_off',
                                           'silent_on', 'silent_off', 'gap', 'seen')),
  at         timestamptz NOT NULL DEFAULT now(),
  -- Jour de Madagascar de l'événement (repère `seen` unique par téléphone et par jour).
  day        date NOT NULL DEFAULT ((now() AT TIME ZONE 'Indian/Antananarivo')::date),
  pct        smallint CHECK (pct BETWEEN 0 AND 100),
  minutes    integer CHECK (minutes >= 0),
  carrier    text CHECK (char_length(carrier) BETWEEN 1 AND 40),
  source     text CHECK (source IN ('ac', 'usb', 'wireless')),
  FOREIGN KEY (family_id, child_id) REFERENCES children(family_id, id) ON DELETE CASCADE
);
CREATE INDEX device_status_events_child ON device_status_events(child_id, at DESC);
CREATE INDEX device_status_events_device ON device_status_events(device_id, kind, at DESC);
CREATE INDEX device_status_events_at ON device_status_events(at);
CREATE UNIQUE INDEX device_status_events_seen ON device_status_events(device_id, day) WHERE kind = 'seen';

-- Purge (NAR-153) : reprise de 034, plus les événements de l'état du téléphone.
CREATE OR REPLACE FUNCTION purge_expired() RETURNS jsonb LANGUAGE plpgsql
  SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n_events int; n_messages int; n_audit int; n_audit_ip int; n_sessions int; n_tokens int;
  n_push_tokens int; n_push_outbox int; n_alerts int; n_heartbeat int; n_phone int;
  n_positions int; n_location_requests int; n_sos int; n_sos_runs int; n_status_events int;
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

  summary := jsonb_build_object('deviceEvents', n_events, 'quickMessages', n_messages, 'auditLog', n_audit,
    'auditIpCleared', n_audit_ip, 'sessions', n_sessions, 'tokens', n_tokens,
    'pushTokens', n_push_tokens, 'pushOutbox', n_push_outbox, 'deviceAlerts', n_alerts,
    'heartbeatTokens', n_heartbeat, 'phoneCodes', n_phone,
    'positions', n_positions, 'locationRequests', n_location_requests, 'sosAlerts', n_sos, 'sosRuns', n_sos_runs,
    'statusEvents', n_status_events);
  UPDATE job_runs SET finished_at = now(), result = summary WHERE job = 'retention';
  RETURN summary;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (charging_source, battery_full, wifi_quality, carrier, mobile_gen, signal_bars, ringer_mode,
                  airplane_mode, airplane_since, storage_free_bytes, storage_total_bytes, power_saver,
                  location_enabled, app_version, os_version) ON child_devices TO app_runtime;
    -- Ajout seul : un événement n'est jamais modifié ni effacé par l'application.
    GRANT SELECT, INSERT ON device_status_events TO app_runtime;
  END IF;
END $$;
