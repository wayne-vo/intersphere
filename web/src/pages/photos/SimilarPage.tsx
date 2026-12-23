import { useState } from "react";
import { useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { thumb, type Asset } from "@/lib/photos";
import { useIsDesktop } from "@/components/files/FileCollection";
import { PhotoFrame } from "@/components/photos/Frame";
import { BarPanelButton, BarSelectButton, PhotoDock, PhotoTopBar } from "@/components/photos/PhoneChrome";
import { GridSkeleton, GridZoom, PhotoGrid } from "@/components/photos/PhotoGrid";
import { PhotoViewer } from "@/components/photos/PhotoViewer";
import { PhotoSelectionProvider, WithPhotoPanel } from "@/components/photos/Selection";
import { Notice, Spinner } from "@/components/ui";
import { ComingSoonPage } from "@/pages/ComingSoon";
import { Empty, useBack, useImmichConnected } from "./PhotosPage";

/** "Ähnliche Fotos": what looks like one photo, best matches first (Immich's smart search with a picture). */
export function SimilarPage() {
  const id = useParams().id!;
  // Going on from one of the results: start afresh (viewer closed, at the top).
  return <Similar key={id} id={id} />;
}

function Similar({ id }: { id: string }) {
  const { t } = useT();
  const desktop = useIsDesktop();
  const { isLoading, connected } = useImmichConnected();
  const back = useBack("/photos");
  const res = useQuery({
    queryKey: ["photos", "similar", id],
    queryFn: () => api<{ items: Asset[]; ready: boolean }>(`/photos/find/similar/${id}`),
    enabled: connected,
    staleTime: 5 * 60_000,
  });
  const [viewer, setViewer] = useState<number | null>(null);
  if (isLoading) return <Spinner />;
  if (!connected) return <ComingSoonPage service="immich" />;
  const items = res.data?.items ?? [];
  return (
    <PhotoSelectionProvider inspector={desktop}>
      <div className="-mx-4 sm:mx-0">
        <PhotoTopBar
          back={{ label: t("common.back"), onClick: back }}
          title={
            <span className="flex min-w-0 items-center gap-2.5 md:gap-3.5">
              <img src={thumb(id)} alt="" className="size-9 shrink-0 rounded-lg object-cover md:size-12 md:rounded-xl md:shadow-card" />
              <span className="truncate">{t("find.similar")}</span>
            </span>
          }
          actions={
            <>
              {desktop && <BarPanelButton />}
              <BarSelectButton />
            </>
          }
        />
        <WithPhotoPanel>
          <PhotoFrame footer={<PhotoDock current="timeline" />}>
            {res.isLoading ? (
              <GridSkeleton count={24} />
            ) : res.isError ? (
              <Notice tone="danger">{errorMessage(t, res.error)}</Notice>
            ) : items.length ? (
              <GridZoom>
                <PhotoGrid assets={items} onOpen={setViewer} />
              </GridZoom>
            ) : (
              <Empty text={t(res.data?.ready ? "find.noSimilar" : "find.notReady")} />
            )}
          </PhotoFrame>
        </WithPhotoPanel>
      </div>
      {viewer !== null && <PhotoViewer assets={items} index={viewer} onIndex={setViewer} onClose={() => setViewer(null)} />}
    </PhotoSelectionProvider>
  );
}
