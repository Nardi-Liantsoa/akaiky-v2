-- « Me prévenir quand il revient » (NAR-311, canvas « Encore plus loin », board A) : un membre demande
-- à être prévenu quand le téléphone de l'enfant, muet, envoie de nouveau un signal. Une ligne par
-- membre et par enfant, à usage unique : le prochain signal d'un téléphone actif de l'enfant la
-- consomme (DELETE … RETURNING) et met en file une notification `back_online` pour ce seul membre.
-- Demande de plus de 7 jours : consommée sans notification (le contexte n'est plus le même).
CREATE TABLE back_online_watches (
  family_id  uuid NOT NULL,
  child_id   uuid NOT NULL,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, user_id),
  FOREIGN KEY (family_id, child_id) REFERENCES children(family_id, id) ON DELETE CASCADE
);
CREATE INDEX back_online_watches_user ON back_online_watches(user_id);

ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_event_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_event_check
  CHECK (event IN ('message', 'test', 'config', 'battery_low', 'sim_absent', 'silent', 'locate', 'sos', 'sos_cancelled', 'status', 'back_online'));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, DELETE ON back_online_watches TO app_runtime;
    GRANT UPDATE (created_at) ON back_online_watches TO app_runtime;
  END IF;
END $$;
