import { invoke } from "@tauri-apps/api/core";
import { createTauriAppEssentialsClient } from "@devcentr/app-essentials/tauri";
import { mountUpdatesDiagnosticsPanel } from "@dev-centr/configui-web/dom";

export function UpdatesDiagnosticsBox() {
  const bridge = createTauriAppEssentialsClient(invoke);
  let dispose: (() => void) | undefined;

  return (
    <div
      class="w-full"
      ref={(el: HTMLDivElement) => {
        dispose?.();
        dispose = mountUpdatesDiagnosticsPanel(el, {
          bridge,
          onOpenExternal: (url: string) => void invoke("open_url", { url }),
        });
      }}
    />
  );
}
