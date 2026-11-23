import { useCallback, useSyncExternalStore } from "react";

import { $getRoot, $isParagraphNode, CLEAR_EDITOR_COMMAND } from "lexical";

import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { useLexicalEditable } from "@lexical/react/useLexicalEditable";

import { clearFormatting } from "@/components/editor/format-state";
import { useTranslation } from "@/components/editor/plugins/i18n-plugin";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { RemoveFormatting, Trash2 } from "lucide-react";

function $isEditorEmpty() {
  const children = $getRoot().getChildren();
  if (children.length > 1) {
    return false;
  }
  const firstChild = children[0];
  if (firstChild === undefined) {
    return true;
  }
  return $isParagraphNode(firstChild) && firstChild.isEmpty();
}

export function ClearToolbarPlugin() {
  const [editor] = useLexicalComposerContext();
  const { t } = useTranslation();
  const isEditable = useLexicalEditable();
  const subscribe = useCallback(
    (notify: () => void) => editor.registerUpdateListener(notify),
    [editor],
  );
  const isEditorEmpty = useSyncExternalStore(
    subscribe,
    () => editor.getEditorState().read($isEditorEmpty),
    () => true,
  );

  return (
    <ButtonGroup>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={t.clearFormatting}
              disabled={!isEditable}
              onClick={() => {
                clearFormatting(editor);
              }}
            >
              <RemoveFormatting
              />
            </Button>
          }
        />
        <TooltipContent>{t.clearFormatting}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={t.clearEditor}
              disabled={!isEditable || isEditorEmpty}
              onClick={() => {
                editor.dispatchCommand(CLEAR_EDITOR_COMMAND, undefined);
                editor.focus();
              }}
            >
              <Trash2
              />
            </Button>
          }
        />
        <TooltipContent>{t.clearEditor}</TooltipContent>
      </Tooltip>
    </ButtonGroup>
  );
}
