-- Maquette des UE et des EC au format de la maquette officielle (ex. LPIG 2021) : l'en-tête de
-- chaque semestre porte le diplôme, le domaine, la mention et la spécialité de la filière. La
-- fiche filière avait déjà la spécialité ; elle reçoit le domaine et la mention (texte libre,
-- facultatifs). Les règles d'accès de la table ne changent pas (écriture : page acad-filieres).

alter table public.filieres
  add column domaine text,
  add column mention text;

comment on column public.filieres.domaine is
  'Domaine de la formation (ex. Sciences économiques et de gestion), repris en tête de la maquette.';
comment on column public.filieres.mention is
  'Mention de la formation (ex. Gestion), reprise en tête de la maquette.';
