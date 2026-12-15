import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Languages } from "lucide-react";
import { safeStorage } from "../data/storage";
import { LANGS, applyDocument, loadLang, saveLang, setCurrentLang, translate, type Lang, type Vars } from "./core";

const store = safeStorage();
function initialLang(): Lang {
  const l = loadLang(store.kv, typeof navigator !== "undefined" && navigator.language?.startsWith("ar") ? "ar" : "en");
  setCurrentLang(l); applyDocument(l);
  return l;
}

interface Ctx { lang: Lang; setLang: (l: Lang) => void; t: (key: string, vars?: Vars) => string }
const I18nCtx = createContext<Ctx>({ lang: "en", setLang: () => {}, t: (k, v) => translate("en", k, v) });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((l: Lang) => {
    setCurrentLang(l); applyDocument(l); saveLang(store.kv, l); setLangState(l);
  }, []);
  useEffect(() => { applyDocument(lang); }, [lang]);
  const v = useMemo<Ctx>(() => ({ lang, setLang, t: (k, vars) => translate(lang, k, vars) }), [lang, setLang]);
  return <I18nCtx.Provider value={v}>{children}</I18nCtx.Provider>;
}

/** `t("English source text", { vars })` bound to the active language; re-renders on switch. */
export const useT = () => useContext(I18nCtx).t;
export const useLang = () => useContext(I18nCtx);

export function LanguageSwitcher({ className = "" }: { className?: string }) {
  const { lang, setLang, t } = useLang();
  return (
    <div role="group" aria-label={t("Language")} className={`inline-flex items-center gap-1 rounded-lg border border-line bg-base/60 p-0.5 ${className}`}>
      <Languages className="ms-1.5 h-3.5 w-3.5 text-faint" aria-hidden />
      {LANGS.map((l) => (
        <button key={l.id} type="button" lang={l.id} aria-pressed={lang === l.id} onClick={() => setLang(l.id)}
          className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${lang === l.id ? "bg-lime text-lime-ink" : "text-muted hover:text-ink"}`}>
          {l.label}
        </button>
      ))}
    </div>
  );
}
