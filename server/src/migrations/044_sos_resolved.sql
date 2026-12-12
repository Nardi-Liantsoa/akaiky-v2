-- « Rasoa est en sécurité » (revue « SOS pris en charge », 12/12/2026) : un membre termine l'alerte.
-- resolved_at / resolved_by : qui l'a dit et quand ; état `resolved` (après `cancelled`, avant tout autre).
-- La position n'est plus acceptée ; le téléphone lit « handled » (sa cascade s'arrête) avec `resolved: true`.
-- « Un mot pour les autres » : texte facultatif de celui qui a terminé, chiffré (sos_alerts:note:<id>).
-- « Rouvrir l'alerte » : son auteur, dans les 10 minutes, efface les trois colonnes.
ALTER TABLE sos_alerts
  ADD COLUMN resolved_at timestamptz,
  ADD COLUMN resolved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN note_enc bytea;

ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_event_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_event_check
  CHECK (event IN ('message', 'test', 'config', 'battery_low', 'sim_absent', 'silent', 'locate', 'sos', 'sos_cancelled', 'status', 'back_online', 'sos_resolved'));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (resolved_at, resolved_by, note_enc) ON sos_alerts TO app_runtime;
  END IF;
END $$;
