import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/400.css";
import "./index.css";
import Layout from "./components/Layout";
import { MissionProvider } from "./lib/mission";
import Overview from "./pages/Overview";
import DigitalModel from "./pages/DigitalModel";
import Mission from "./pages/Mission";
import Agents from "./pages/Agents";
import Results from "./pages/Results";
import Approval from "./pages/Approval";
import Execution from "./pages/Execution";
import Reports from "./pages/Reports";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <MissionProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Overview />} />
            <Route path="model" element={<DigitalModel />} />
            <Route path="mission" element={<Mission />} />
            <Route path="agents" element={<Agents />} />
            <Route path="results" element={<Results />} />
            <Route path="approval" element={<Approval />} />
            <Route path="execution" element={<Execution />} />
            <Route path="reports" element={<Reports />} />
            <Route path="*" element={<Overview />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </MissionProvider>
  </React.StrictMode>,
);
