/** Règle de l'UCAO : jamais d'arrondi. Une moyenne est coupée au centième — 9,996 s'affiche 9,99
 * et reste sous 10, exactement comme la décision prise sur la valeur exacte. Le petit epsilon
 * neutralise les erreurs de calcul en virgule flottante (12,6 × 100 = 1259,9999…). */
export function tronquer(n: number, decimales = 2): number {
  const f = 10 ** decimales;
  return Math.floor(n * f + 1e-9) / f;
}

/** Affichage d'une note ou d'une moyenne, coupée (jamais arrondie), avec la virgule décimale
 * française (12,60) ; « — » si absente. */
export function formatNote(n: number | undefined | null, decimales = 2): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return "—";
  return tronquer(n, decimales).toFixed(decimales).replace(".", ",");
}

/** Comparaison à un seuil (10, 12…) sans être piégé par la virgule flottante : une moyenne qui
 * vaut exactement 10 ne doit jamais tomber à 9,9999999 et rater sa validation. */
export function atteint(valeur: number, seuil: number): boolean {
  return valeur >= seuil - 1e-9;
}

/** Lecture d'une note saisie à la française (« 8,5 » ou « 8.5 ») ; vide ou illisible : absente. */
export function lireNoteSaisie(texte: string | undefined | null): number | undefined {
  const t = (texte ?? "").trim().replace(",", ".");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}
