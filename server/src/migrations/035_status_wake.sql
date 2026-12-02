-- Statut du téléphone demandé par un parent (02/12/2026) : réveil silencieux `status` du
-- téléphone de l'enfant, qui envoie aussitôt son signal (batterie, réseau, carte SIM).
-- Plafond horaire à part ('device:<id>:status'), comme `locate` : les demandes d'état
-- n'épuisent jamais celui des autres réveils du téléphone.
ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_event_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_event_check
  CHECK (event IN ('message', 'test', 'config', 'battery_low', 'sim_absent', 'silent', 'locate', 'sos', 'sos_cancelled', 'status'));
ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_owner_key_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_owner_key_check
  CHECK (owner_key ~ '^(user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:sos)?|device:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:locate|:status)?)$');
