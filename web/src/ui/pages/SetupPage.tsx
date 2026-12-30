import { Navigate } from "react-router-dom";
import { useSetupGate } from "../../core/hooks/useSetupGate";
import { SetupForm } from "../components/SetupForm";
import { SetupWelcome } from "../components/SetupWelcome";
import { Unreachable } from "../components/Unreachable";

export default function SetupPage() {
  const { isPending, hasError, redirectTo, step, actions } = useSetupGate();

  if (isPending) return null;
  if (hasError) return <Unreachable onRetry={actions.retry} />;
  if (redirectTo) return <Navigate to={redirectTo} replace />;
  if (step === "welcome") return <SetupWelcome onContinue={actions.continueToCreate} />;
  return <SetupForm />;
}
