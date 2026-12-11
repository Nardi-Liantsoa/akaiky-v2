-- Icône et couleur des 4 messages rapides, choisies par un gestionnaire (NAR-291, maquette « Messages rapides —
-- éditeur fusionné »). Table à part : les textes (013) ne changent pas, la version précédente de l'API l'ignore.
-- Ligne absente ou valeur nulle = l'icône ou la couleur par défaut de l'emplacement. Listes fermées, pas de
-- donnée personnelle : en clair.
CREATE TABLE quick_message_styles (
  family_id  uuid NOT NULL,
  child_id   uuid NOT NULL,
  slot       smallint NOT NULL CHECK (slot BETWEEN 1 AND 4),
  icon       text CHECK (icon IN ('home', 'car', 'clock', 'smile', 'heart', 'phone', 'food', 'warning')),
  color      text CHECK (color IN ('mint', 'peach', 'butter', 'sky', 'lilac', 'rose')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, slot),
  FOREIGN KEY (family_id, child_id) REFERENCES children(family_id, id) ON DELETE CASCADE
);

-- Le téléphone affiche icône et couleur : toute modification fait avancer config_version (même fonction que les textes).
CREATE TRIGGER quick_message_styles_bump_version AFTER INSERT OR UPDATE OR DELETE ON quick_message_styles
  FOR EACH ROW EXECUTE FUNCTION quick_message_templates_bump_version();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT SELECT, INSERT, DELETE ON quick_message_styles TO app_runtime;
    GRANT UPDATE (icon, color, updated_at) ON quick_message_styles TO app_runtime;
  END IF;
END $$;
