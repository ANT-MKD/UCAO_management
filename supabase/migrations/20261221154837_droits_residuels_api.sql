-- Droits restants des rôles de l'API (anon, authenticated) sur le schéma public.
--
-- La migration « fondations » retirait les droits que Supabase accorde par défaut sur chaque
-- nouvel objet du schéma public : select, insert, update, delete sur les tables ; usage, select
-- sur les séquences. Il restait :
-- - sur les tables et vues : TRUNCATE, REFERENCES, TRIGGER, et MAINTAIN (PostgreSQL 17) ;
-- - sur les séquences : UPDATE.
-- TRUNCATE échappe aux règles d'accès (RLS). Aucun écran ni aucune fonction de l'application
-- n'utilise ces droits pour anon ou authenticated :
-- - la remise à zéro de test et la restauration des sauvegardes tournent en propriétaire ;
-- - les quatre séquences sont des colonnes d'identité, qui n'ont besoin d'aucun droit sur leur
--   séquence.
-- On retire donc ces droits sur l'existant et pour les objets à venir, afin que rien ne reste
-- ouvert par défaut. Les droits ouverts volontairement, table par table, ne changent pas.
-- service_role (clé secrète, côté serveur seulement) n'est pas concerné.

do $$
declare
  v_droits text := 'truncate, references, trigger'
    || case when current_setting('server_version_num')::int >= 170000 then ', maintain' else '' end;
begin
  execute format('revoke %s on all tables in schema public from anon, authenticated', v_droits);
  execute format('alter default privileges for role postgres in schema public revoke %s on tables from anon, authenticated', v_droits);
end
$$;

revoke update on all sequences in schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke update on sequences from anon, authenticated;
