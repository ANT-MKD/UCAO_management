-- Rôles de l'API (anon, authenticated) sur le schéma public : aucune table, vue ni séquence ne leur
-- laisse un droit qui n'a pas été ouvert volontairement, en particulier TRUNCATE (qui échappe à la
-- RLS). Vaut aussi pour une table créée après coup. Les droits ouverts volontairement restent, et
-- une colonne d'identité se remplit sans aucun droit sur sa séquence.
-- Tout se passe dans une transaction annulée à la fin.
\set ON_ERROR_STOP on
begin;

create temp view droits_api as
  select c.oid::regclass::text as objet, c.relkind, r.rolname, p.privilege_type
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  cross join lateral pg_catalog.aclexplode(coalesce(c.relacl,
    pg_catalog.acldefault(case when c.relkind = 'S' then 's' else 'r' end::"char", c.relowner))) p
  join pg_catalog.pg_roles r on r.oid = p.grantee
  where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    and r.rolname in ('anon', 'authenticated');

select tests.verifier(
  not exists (select 1 from droits_api where relkind <> 'S' and privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')),
  'aucune table ni vue du schéma public ne laisse TRUNCATE, REFERENCES, TRIGGER ou MAINTAIN à anon ou authenticated');
select tests.verifier(
  not exists (select 1 from droits_api where relkind = 'S'),
  'aucune séquence du schéma public n''est ouverte à anon ou authenticated');
select tests.verifier(
  not exists (select 1 from droits_api where rolname = 'anon'),
  'anon n''a aucun droit sur les tables, vues et séquences du schéma public');
select tests.verifier(
  has_table_privilege('authenticated', 'public.classes', 'select')
  and has_table_privilege('authenticated', 'public.options_niveau', 'insert'),
  'les droits ouverts volontairement restent (lecture des classes, ajout d''une option)');

-- Une table créée après coup, avec une colonne d'identité : rien n'est ouvert par défaut.
create table public.t_droits_residuels (id bigint generated always as identity primary key, x int);
select tests.verifier(
  not exists (select 1 from droits_api where objet in ('t_droits_residuels', 't_droits_residuels_id_seq')),
  'une nouvelle table et sa séquence ne sont ouvertes ni à anon ni à authenticated');

-- Ouverte volontairement en ajout, elle se remplit sans droit sur la séquence de son identité.
alter table public.t_droits_residuels enable row level security;
create policy t_droits_residuels_ajout on public.t_droits_residuels for insert to authenticated with check (true);
grant insert on public.t_droits_residuels to authenticated;
select tests.connecter('00000000-0000-4000-8000-0000000000f1');
insert into public.t_droits_residuels (x) values (1), (2);
select tests.echoue('truncate public.t_droits_residuels', 'permission denied', 'authenticated ne peut pas vider une table');
select tests.deconnecter();
select tests.verifier((select count(*) = 2 and min(id) = 1 from public.t_droits_residuels),
  'la colonne d''identité se remplit sans droit sur sa séquence');

rollback;
