import { useSyncExternalStore } from "react";
import { getOptionsNiveau, subscribeOptionsNiveau } from "@/data/optionNiveauStore";

export function useOptionsNiveau() {
  return useSyncExternalStore(subscribeOptionsNiveau, getOptionsNiveau, getOptionsNiveau);
}
