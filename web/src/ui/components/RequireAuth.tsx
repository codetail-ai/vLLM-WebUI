import { Navigate, Outlet } from "react-router-dom";
import { useAuthGate } from "../../core/hooks/useAuthGate";
import { Unreachable } from "./Unreachable";

export default function RequireAuth() {
  const { isPending, hasError, redirectTo, actions } = useAuthGate();

  if (isPending) return null;
  if (hasError) return <Unreachable onRetry={actions.retry} />;
  if (redirectTo) return <Navigate to={redirectTo} replace />;
  return <Outlet />;
}
