-- Icône d'une plage horaire (maquette « Plages horaires », NAR-291) : liste fermée, affichage seulement ;
-- null = livre. Nullable : la version précédente de l'API l'ignore. Le déclencheur de config_version (037) ne
-- regarde pas cette colonne : le téléphone n'en a pas besoin.
ALTER TABLE schedules ADD COLUMN icon text CHECK (icon IN ('school', 'pencil', 'moon', 'food', 'ball', 'book', 'game', 'heart'));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (icon) ON schedules TO app_runtime;
  END IF;
END $$;
