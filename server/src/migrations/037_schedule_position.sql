-- Ordre des plages choisi par le parent (NAR-291), comme les contacts : position par enfant, remplie
-- dans l'ordre d'affichage actuel (heure de début, création). Nullable : la version précédente de
-- l'API l'ignore (et ses nouvelles plages, sans position, viennent en dernier).
ALTER TABLE schedules ADD COLUMN position integer;
UPDATE schedules s SET position = n.rank
  FROM (SELECT id, row_number() OVER (PARTITION BY child_id ORDER BY start_min, created_at, id) AS rank FROM schedules) n
 WHERE s.id = n.id;

-- L'ordre n'est qu'affiché : il ne change rien sur le téléphone, la configuration n'avance pas.
DROP TRIGGER schedules_bump_version ON schedules;
CREATE TRIGGER schedules_bump_version AFTER INSERT OR DELETE OR UPDATE OF label_enc, days_mask, start_min, end_min, enabled ON schedules
  FOR EACH ROW EXECUTE FUNCTION schedules_bump_version();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (position) ON schedules TO app_runtime;
  END IF;
END $$;
