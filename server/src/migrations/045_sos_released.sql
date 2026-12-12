-- « Je ne peux plus y aller » (revue « SOS pris en charge », 12/12/2026) : un membre qui arrivait ou avait pris
-- en charge se retire. Événement `released` (son heure la plus récente) ; « J'arrive », prise en charge et retrait
-- gardent l'heure de leur dernière fois (UPDATE (at)) : on peut revenir après s'être retiré. La famille est
-- prévenue (`sos_released`).
ALTER TABLE sos_events DROP CONSTRAINT sos_events_kind_check;
ALTER TABLE sos_events ADD CONSTRAINT sos_events_kind_check CHECK (kind IN ('seen', 'coming', 'handled', 'released'));

ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_event_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_event_check
  CHECK (event IN ('message', 'test', 'config', 'battery_low', 'sim_absent', 'silent', 'locate', 'sos', 'sos_cancelled', 'status', 'back_online', 'sos_resolved', 'sos_released'));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (at) ON sos_events TO app_runtime;
  END IF;
END $$;
