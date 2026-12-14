import { lazy, Suspense, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { Spinner } from "@/components/ui";

const Editor = lazy(() => import("./ImageEditor"));

/** The editor is loaded only when it is opened. */
export function ImageEditor(props: ComponentProps<typeof Editor>) {
  return (
    <Suspense
      fallback={createPortal(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black">
          <Spinner className="text-white/60" />
        </div>,
        document.body,
      )}
    >
      <Editor {...props} />
    </Suspense>
  );
}
