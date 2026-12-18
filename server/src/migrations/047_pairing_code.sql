-- Appairage par code saisi (mode simple) : le parent lit un code de 8 caractères que l'enfant tape sur son
-- téléphone, à la place du QR `akaiky-pair:1:<jeton>`.
--
--   pairing_tokens.code_hash  HMAC-SHA256 du code normalisé (clé dérivée de DATA_ENCRYPTION_KEY par HKDF,
--                             « akaiky:pairing-codes ») : une fuite de la base ne permet pas d'essayer les
--                             codes sans la clé. Même ligne, même durée (15 min) et même usage unique que le
--                             jeton du QR : consommer l'un consomme l'autre (used_at).
--
-- Unicité parmi les codes encore inutilisés : un code tapé désigne au plus une ligne. Les droits de table
-- d'app_runtime (SELECT, INSERT, DELETE, UPDATE (used_at), migration 007) couvrent la nouvelle colonne :
-- aucune modification du code après coup.

ALTER TABLE pairing_tokens ADD COLUMN code_hash bytea;
CREATE UNIQUE INDEX pairing_tokens_code ON pairing_tokens(code_hash) WHERE code_hash IS NOT NULL AND used_at IS NULL;

-- Quota global des codes saisis dépassé (600 essais par heure) : alerte « pair_code_quota ».
ALTER TABLE security_alerts DROP CONSTRAINT security_alerts_kind_check;
ALTER TABLE security_alerts ADD CONSTRAINT security_alerts_kind_check
  CHECK (kind IN ('login_attack', 'registrations_quota', 'auth_emails_quota', 'invitation_emails_quota', 'refresh_replay', 'device_refresh_replay', 'sms_quota', 'pair_code_quota'));
