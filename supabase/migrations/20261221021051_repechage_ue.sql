-- Repêchage d'UE : un seuil propre à chaque UE et un écran dédié (Bulletins → Repêchage d'UE).
--
-- 1. Seuil de repêchage d'une UE : la moyenne d'UE à partir de laquelle l'écran propose ses
--    étudiants au jury (ex. 8,50 : ceux de 8,50 à 9,99). Vide : pas de seuil propre ; l'écran
--    retient alors le seuil saisi, ou toutes les UE non acquises.
-- 2. Un repêchage s'enregistre depuis la Délibération (bul-deliberation) ou depuis le nouvel écran
--    (bul-repechage). Il déclare l'UE acquise par décision du jury : aucune note n'est modifiée,
--    la vraie moyenne reste sur le relevé. La lecture ne change pas.

alter table public.ues add column seuil_repechage numeric
  constraint ues_seuil_repechage check (seuil_repechage is null or seuil_repechage >= 0);
comment on column public.ues.seuil_repechage is
  'Moyenne d''UE à partir de laquelle le jury examine un repêchage (vide : pas de seuil propre).';

drop policy repechages_ue_creation on public.repechages_ue;
drop policy repechages_ue_modification on public.repechages_ue;
drop policy repechages_ue_suppression on public.repechages_ue;
create policy repechages_ue_creation on public.repechages_ue for insert to authenticated
  with check ((select private.a_acces_une_page(array['bul-deliberation', 'bul-repechage'])));
create policy repechages_ue_modification on public.repechages_ue for update to authenticated
  using ((select private.a_acces_une_page(array['bul-deliberation', 'bul-repechage'])))
  with check ((select private.a_acces_une_page(array['bul-deliberation', 'bul-repechage'])));
create policy repechages_ue_suppression on public.repechages_ue for delete to authenticated
  using ((select private.a_acces_une_page(array['bul-deliberation', 'bul-repechage'])));
