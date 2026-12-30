import { useTranslation } from "react-i18next";
import { useDeleteCustomModel } from "../../../core/hooks/useDeleteCustomModel";
import { translateErrorKey } from "../../../core/i18n/errors";
import { colors, font } from "../../theme";
import { Button } from "../Button";
import { DangerConfirmDialog } from "../DangerConfirmDialog";

export function DeleteCustomModelButton({
  recipeId,
  name,
  onDeleted,
}: {
  recipeId: string;
  name: string;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const { isOpen, isPending, errorKey, actions } = useDeleteCustomModel(recipeId, onDeleted);

  return (
    <>
      <Button variant="danger" onClick={actions.openDelete}>
        {t("recipes.detail.deleteCustom")}
      </Button>
      <DangerConfirmDialog
        open={isOpen}
        eyebrow={t("recipes.deleteCustom.eyebrow")}
        title={t("recipes.deleteCustom.title", { name })}
        resourceName={name}
        nameLabel={t("recipes.deleteCustom.nameLabel", { name })}
        nameAriaLabel={t("recipes.deleteCustom.nameLabel", { name })}
        confirmLabel={t("recipes.deleteCustom.confirm")}
        cancelLabel={t("recipes.deleteCustom.cancel")}
        busyLabel={t("recipes.deleteCustom.busy")}
        busy={isPending}
        error={translateErrorKey(t, errorKey)}
        onConfirm={actions.confirmDelete}
        onCancel={actions.closeDelete}
      >
        <p style={{ margin: 0, fontSize: font.body, color: colors.textSecondary }}>
          {t("recipes.deleteCustom.body")}
        </p>
      </DangerConfirmDialog>
    </>
  );
}
