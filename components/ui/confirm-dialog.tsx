"use client";

import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface ConfirmDialogProps {
  title: string;
  description?: string;
  /** The action, named: "Delete post", not "OK". */
  confirmLabel: string;
  /** Shown while it runs: "Deleting…". */
  pendingLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Phase C-2: the confirm step for a destructive action (DESIGN_SPEC.md
 * section 8, docs/DESIGN_BRIEF.md 7.3). An alertdialog with the action named
 * on its button and Cancel beside it.
 */
export function ConfirmDialog({ title, description, confirmLabel, pendingLabel, destructive = true, pending = false, error, onConfirm, onClose }: ConfirmDialogProps) {
  return (
    <Dialog title={title} description={description} role="alertdialog" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button variant={destructive ? "destructive" : "primary"} onClick={onConfirm} loading={pending} loadingText={pendingLabel ?? confirmLabel}>
            {confirmLabel}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
