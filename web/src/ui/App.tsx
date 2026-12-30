import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./body.css";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import RequireAuth from "./components/RequireAuth";
import BenchmarksPage from "./pages/BenchmarksPage";
import DashboardPage from "./pages/DashboardPage";
import DeployPage from "./pages/DeployPage";
import DeploymentDetailPage from "./pages/DeploymentDetailPage";
import DeploymentsPage from "./pages/DeploymentsPage";
import LoginPage from "./pages/LoginPage";
import PlaygroundPage from "./pages/PlaygroundPage";
import RecipesPage from "./pages/RecipesPage";
import RegisterCustomModelPage from "./pages/RegisterCustomModelPage";
import SettingsPage from "./pages/SettingsPage";
import SetupPage from "./pages/SetupPage";

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/setup" element={<SetupPage />} />
      <Route element={<RequireAuth />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/recipes" element={<RecipesPage />} />
        <Route path="/recipes/register" element={<RegisterCustomModelPage />} />
        <Route path="/deploy" element={<DeployPage />} />
        <Route path="/deployments" element={<DeploymentsPage />} />
        <Route path="/deployments/:id" element={<DeploymentDetailPage />} />
        <Route path="/playground" element={<PlaygroundPage />} />
        <Route path="/benchmarks" element={<BenchmarksPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}
