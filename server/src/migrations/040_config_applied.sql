-- « Arrivé sur son téléphone » (NAR-311, canvas « Encore plus loin », board B) : la version de la
-- configuration que chaque téléphone a réellement relue (GET /api/device/config, session d'appareil ou
-- jeton « signal de vie », réponse complète ou 304), et l'heure de cette lecture. Notée seulement quand
-- elle avance. NULL tant que le téléphone n'a rien relu depuis ce déploiement : l'app parent n'en
-- déduit rien (ni « à jour » ni « en attente »).
ALTER TABLE child_devices ADD COLUMN config_applied_version bigint, ADD COLUMN config_applied_at timestamptz;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (config_applied_version, config_applied_at) ON child_devices TO app_runtime;
  END IF;
END $$;
