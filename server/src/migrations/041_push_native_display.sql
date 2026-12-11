-- Notifications utiles (NAR-311) : la coque parent Android déclare qu'elle construit elle-même la
-- notification (boutons « Appeler », « J'arrive », « Marquer comme vu », version publique de
-- l'écran verrouillé). Son jeton reçoit alors des messages « data » de priorité haute (textes
-- compris) au lieu d'une notification affichée par Android. Faux par défaut : les jetons déjà
-- enregistrés (coques antérieures) gardent la notification ordinaire.
ALTER TABLE push_tokens ADD COLUMN native_display boolean NOT NULL DEFAULT false;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
    GRANT UPDATE (native_display) ON push_tokens TO app_runtime;
  END IF;
END $$;
