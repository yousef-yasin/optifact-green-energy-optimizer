import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Link, Route, Routes } from "react-router-dom";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "./index.css";
import Shell from "./app/components/Shell";
import { Button, EmptyState, PageSkeleton } from "./app/components/ui";
import { SettingsProvider, ToastProvider } from "./app/lib/settings";
import { I18nProvider, useT } from "./app/i18n/I18nProvider";

const Overview = lazy(() => import("./app/pages/Overview"));
const Optimization = lazy(() => import("./app/pages/Optimization"));
const FactoryData = lazy(() => import("./app/pages/FactoryData"));
const Assets = lazy(() => import("./app/pages/Assets"));
const Analytics = lazy(() => import("./app/pages/Analytics"));
const Reports = lazy(() => import("./app/pages/Reports"));
const Approvals = lazy(() => import("./app/pages/Approvals"));
const Settings = lazy(() => import("./app/pages/Settings"));

const NotFound = () => {
  const t = useT();
  return <EmptyState title={t("Page not found")} body={t("This address doesn’t match any OPTIFACT view.")} action={<Link to="/"><Button variant="primary">{t("Back to overview")}</Button></Link>} />;
};

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider>
    <SettingsProvider>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Shell />}>
              <Route index element={<Suspense fallback={<PageSkeleton />}><Overview /></Suspense>} />
              {([
                ["optimization", Optimization], ["data", FactoryData], ["assets", Assets], ["analytics", Analytics],
                ["reports", Reports], ["approvals", Approvals], ["settings", Settings],
              ] as const).map(([path, C]) => (
                <Route key={path} path={path} element={<Suspense fallback={<PageSkeleton />}><C /></Suspense>} />
              ))}
              <Route path="*" element={<NotFound />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </SettingsProvider>
    </I18nProvider>
  </React.StrictMode>,
);
