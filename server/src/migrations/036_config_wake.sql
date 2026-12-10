-- Synchro parent → enfant immédiate (NAR-218).
--
-- 1. Réveil `config` à chaque avance de children.config_version : la dernière version notifiée
--    est gardée par enfant ; le tour de jobs.js (runConfigWake) met un réveil en file pour chaque
--    téléphone actif d'un enfant dont la version a avancé, puis note la version. Initialisée à la
--    version actuelle : le déploiement ne réveille aucun téléphone.
-- 2. Envoi sans attendre le tour de 10 s : NOTIFY sur le canal `akaiky_push` à chaque ligne mise en
--    file et à chaque avance de version (à la validation de la transaction, regroupé par Postgres),
--    écouté par chaque instance de l'API (LISTEN), qui lance aussitôt un tour.
ALTER TABLE children ADD COLUMN config_notified_version bigint;
UPDATE children SET config_notified_version = config_version;
-- Enfants à réveiller, lus à chaque NOTIFY : jamais un parcours de toute la table.
CREATE INDEX children_config_dirty ON children (id) WHERE config_version IS DISTINCT FROM config_notified_version;

CREATE FUNCTION notify_push() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('akaiky_push', '');
  RETURN NULL;
END $$;

CREATE TRIGGER push_outbox_notify AFTER INSERT ON push_outbox
  FOR EACH STATEMENT EXECUTE FUNCTION notify_push();
-- Ligne par ligne, sur la valeur : la version avance aussi par un déclencheur BEFORE (code parent,
-- sirène, reverrouillage), que « UPDATE OF config_version » ne verrait pas.
CREATE TRIGGER children_config_notify AFTER UPDATE ON children
  FOR EACH ROW WHEN (OLD.config_version IS DISTINCT FROM NEW.config_version) EXECUTE FUNCTION notify_push();

-- Plafond horaire propre aux réveils `config` ('device:<id>:config'), comme `locate` et `status` :
-- une rafale de réglages n'épuise pas celui des alertes du téléphone ; et un autre pour le réveil
-- du reverrouillage à distance ('device:<id>:relock'), que des réglages n'épuisent jamais.
ALTER TABLE push_outbox DROP CONSTRAINT push_outbox_owner_key_check;
ALTER TABLE push_outbox ADD CONSTRAINT push_outbox_owner_key_check
  CHECK (owner_key ~ '^(user:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:sos)?|device:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:locate|:status|:config|:relock)?)$');

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (config_notified_version) ON children TO app_runtime;
  END IF;
END $$;
