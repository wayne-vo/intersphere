import { useState } from "react";
import { useNavigate } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { photoUsersKey, usePhotoUsers, type AlbumMember, type PhotoUsers } from "@/lib/photos";
import { Button, Modal, Notice, Spinner, Toggle, cn } from "@/components/ui";

/**
 * Sharing inside Immich, between the people on the same server: partners (the whole library, shown in the
 * other's timeline) and albums. Everything is stored in Immich, so it applies there too.
 */

/** Switches in the timeline's "…" sheet: whose photos appear, and who sees mine. Hidden when there is nobody else. */
export function PartnerSettings() {
  const { t } = useT();
  const qc = useQueryClient();
  const people = usePhotoUsers();
  const save = useMutation({
    mutationFn: (v: { id: string; inTimeline?: boolean; allowed?: boolean }) =>
      v.inTimeline !== undefined
        ? api(`/photos/partners/${v.id}`, { method: "PUT", body: { inTimeline: v.inTimeline } })
        : api(`/photos/partners/${v.id}/access`, { method: "PUT", body: { allowed: v.allowed } }),
    onMutate: (v) =>
      qc.setQueryData<PhotoUsers>(photoUsersKey, (d) => {
        if (!d) return d;
        if (v.inTimeline !== undefined) return { ...d, from: d.from.map((p) => (p.id === v.id ? { ...p, inTimeline: v.inTimeline! } : p)) };
        const user = d.users.find((u) => u.id === v.id);
        return { ...d, to: v.allowed && user ? [...d.to, user] : d.to.filter((p) => p.id !== v.id) };
      }),
    // Other months, counts and search results: everything about photos can change.
    onSettled: () => qc.invalidateQueries({ queryKey: ["photos"] }),
  });
  const d = people.data;
  if (!d?.users.length) return null;
  const row = "flex items-center justify-between gap-3 py-1.5";
  return (
    <div className="border-t border-line py-2.5">
      <span className="block pb-1 text-[15px] font-medium">{t("photos.partners")}</span>
      <div className="max-h-52 overflow-y-auto">
        {d.from.map((p) => {
          const label = t("photos.partnerInTimeline", { name: p.name });
          return (
            <div key={p.id} className={row}>
              <span className="min-w-0 truncate text-[14px] text-muted">{label}</span>
              <Toggle label={label} checked={p.inTimeline} disabled={save.isPending} onChange={(inTimeline) => save.mutate({ id: p.id, inTimeline })} />
            </div>
          );
        })}
        {d.users.map((u) => {
          const label = t("photos.partnerAccess", { name: u.name });
          return (
            <div key={u.id} className={row}>
              <span className="min-w-0 truncate text-[14px] text-muted">{label}</span>
              <Toggle label={label} checked={d.to.some((p) => p.id === u.id)} disabled={save.isPending} onChange={(allowed) => save.mutate({ id: u.id, allowed })} />
            </div>
          );
        })}
      </div>
      {save.error && <Notice tone="danger">{errorMessage(t, save.error)}</Notice>}
      <p className="pt-1 text-[12.5px] text-subtle">{t("photos.partnerHint")}</p>
    </div>
  );
}

/** "Geteilt mit Marlies" under the album title; a tap opens the people. Nothing for an album that is not shared. */
export function AlbumPeopleLine({ id, members }: { id: string; members: AlbumMember[] }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const me = usePhotoUsers().data?.me;
  if (members.length < 2 || !me) return null;
  const owner = members.find((m) => m.role === "owner");
  const text = owner && owner.id !== me ? t("photos.from", { name: owner.name }) : t("photos.sharedWith", { names: members.filter((m) => m.id !== me).map((m) => m.name).join(", ") });
  return (
    <>
      <button onClick={() => setOpen(true)} className="-mt-1.5 mb-3 flex max-w-full min-w-0 items-center gap-1.5 px-4 text-[13px] text-subtle hover:text-fg sm:px-0">
        <Users className="size-3.5 shrink-0" />
        <span className="truncate">{text}</span>
      </button>
      {open && <AlbumPeopleDialog id={id} members={members} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Who sees the album. The owner sets it per person; everyone else sees the list and can leave. */
export function AlbumPeopleDialog({ id, members, onClose }: { id: string; members: AlbumMember[]; onClose: () => void }) {
  const { t } = useT();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const people = usePhotoUsers();
  const me = people.data?.me;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["photos", "album", id] }), qc.invalidateQueries({ queryKey: ["photos", "albums"] })]);
  const save = useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: "editor" | "viewer" | "none" }) =>
      role === "none" ? api(`/photos/albums/${id}/members/${userId}`, { method: "DELETE" }) : api(`/photos/albums/${id}/members/${userId}`, { method: "PUT", body: { role } }),
    onSuccess: refresh,
  });
  const leave = useMutation({
    mutationFn: () => api(`/photos/albums/${id}/members/me`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["photos", "albums"] });
      navigate("/photos?tab=albums", { replace: true });
    },
  });
  const owner = members.find((m) => m.role === "owner");
  const mine = !!me && owner?.id === me;
  // Members the server's user list does not name (hidden list) are still shown.
  const rows = [...members.filter((m) => m.id !== me), ...(people.data?.users ?? []).filter((u) => !members.some((m) => m.id === u.id))];
  const error = save.error ?? leave.error ?? people.error;
  const roleName = { owner: t("photos.roleOwner"), editor: t("photos.roleEditor"), viewer: t("photos.roleViewer") };
  return (
    <Modal open onClose={onClose} title={t(mine ? "photos.shareWithPeople" : "photos.sharedAlbum")}>
      {error && <Notice tone="danger">{errorMessage(t, error)}</Notice>}
      {people.isLoading ? (
        <Spinner className="mx-auto my-6" />
      ) : mine ? (
        <>
          <div className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-2xl border border-line empty:hidden">
            {rows.map((u) => {
              const role = members.find((m) => m.id === u.id)?.role ?? "none";
              return (
                <label key={u.id} className="flex h-13 items-center justify-between gap-3 px-4">
                  <span className="min-w-0 truncate text-[15px] font-medium">{u.name}</span>
                  <select
                    value={role}
                    disabled={save.isPending}
                    onChange={(e) => save.mutate({ userId: u.id, role: e.target.value as "editor" | "viewer" | "none" })}
                    className={cn("h-9 shrink-0 rounded-lg border border-line bg-surface px-2 text-[14px]", role === "none" ? "text-subtle" : "font-semibold text-accent")}
                  >
                    <option value="none">{t("photos.notShared")}</option>
                    <option value="viewer">{roleName.viewer}</option>
                    <option value="editor">{roleName.editor}</option>
                  </select>
                </label>
              );
            })}
          </div>
          <p className="pt-3 text-[13px] text-subtle">{t(rows.length ? "photos.shareWithHint" : "photos.noOtherUsers")}</p>
        </>
      ) : (
        <>
          <div className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-2xl border border-line">
            {members.map((m) => (
              <div key={m.id} className="flex h-12 items-center justify-between gap-3 px-4">
                <span className="min-w-0 truncate text-[15px] font-medium">{m.name}</span>
                <span className="shrink-0 text-[13.5px] text-subtle">{roleName[m.role]}</span>
              </div>
            ))}
          </div>
          <Button variant="danger" size="lg" className="mt-4 w-full" loading={leave.isPending} onClick={() => leave.mutate()}>
            {t("photos.leaveAlbum")}
          </Button>
        </>
      )}
    </Modal>
  );
}
