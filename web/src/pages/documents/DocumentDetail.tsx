import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Download, ExternalLink, FileDown, Link2, Plus, Send, Trash2, X } from "lucide-react";
import { ShareLinkDialog, type ShareOptions } from "@/components/ShareLinkDialog";
import { api, useMe } from "@/lib/api";
import { errorMessage, useT } from "@/lib/i18n";
import { download } from "@/lib/download";
import { downloadDocUrl, previewDocUrl, useDocument, usePaperlessMeta, type PDocDetail, type PTag } from "@/lib/paperless";
import { PdfView } from "@/components/PdfView";
import { PrintButton } from "@/components/PrintButton";
import { Button, Card, Input, Modal, Notice, Segmented, Spinner, cn } from "@/components/ui";
import { TagPill } from "./DocumentsPage";

export function DocumentDetailPage() {
  const { t } = useT();
  const id = Number(useParams().id);
  const doc = useDocument(id);
  const [tab, setTab] = useState<"preview" | "details">("preview");

  if (doc.isLoading) return <Spinner />;
  if (doc.isError || !doc.data)
    return (
      <div className="space-y-4">
        <BackLink />
        <Notice tone="danger">{errorMessage(t, doc.error)}</Notice>
      </div>
    );

  return (
    <div>
      <BackLink />
      <h1 className="mt-2 mb-4 font-display text-[26px] leading-tight font-extrabold tracking-tight md:text-[32px]">{doc.data.title}</h1>
      <Segmented
        className="mb-4 w-full lg:hidden"
        value={tab}
        onChange={setTab}
        options={[
          { value: "preview", label: t("documents.preview") },
          { value: "details", label: t("documents.details") },
        ]}
      />
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-6">
        <div className={cn(tab !== "preview" && "hidden lg:block")}>
          <div className="overflow-hidden rounded-3xl border border-line bg-[#1f2330] lg:sticky lg:top-6">
            <PdfView url={previewDocUrl(id)} scrollClassName="max-h-[78vh] min-h-[50vh]" />
          </div>
        </div>
        <div className={cn("space-y-4", tab !== "details" && "hidden lg:block")}>
          <DetailsCard doc={doc.data} />
          <NotesCard doc={doc.data} />
        </div>
      </div>
    </div>
  );
}

function BackLink() {
  const { t } = useT();
  const navigate = useNavigate();
  return (
    <button
      onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/documents"))}
      className="-ml-1 flex items-center gap-0.5 text-[15px] font-semibold text-accent"
    >
      <ChevronLeft className="size-5" />
      {t("nav.documents")}
    </button>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] items-center gap-3 px-4 py-2.5">
      <span className="text-[13px] text-muted">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

const selectCls =
  "h-9 w-full rounded-lg border border-line bg-surface-2 px-2 text-[14px] text-fg outline-none focus:border-accent appearance-none bg-[length:16px] bg-[right_8px_center] bg-no-repeat";

function DetailsCard({ doc }: { doc: PDocDetail }) {
  const { t, locale } = useT();
  const { services } = useMe();
  const meta = usePaperlessMeta();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState(doc.title);
  const [tagOpen, setTagOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sharing, setSharing] = useState(false);
  useEffect(() => setTitle(doc.title), [doc.title]);

  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) => api(`/paperless/documents/${doc.id}`, { method: "PATCH", body: patch }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["paperless", "document", doc.id] });
      void qc.invalidateQueries({ queryKey: ["paperless", "documents"] });
      void qc.invalidateQueries({ queryKey: ["paperless", "meta"] });
    },
  });
  const del = useMutation({
    mutationFn: () => api(`/paperless/documents/${doc.id}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["paperless"] });
      void qc.invalidateQueries({ queryKey: ["dashboard"] });
      navigate("/documents", { replace: true });
    },
  });

  const tagMap = new Map(meta.data?.tags.map((x) => [x.id, x]));

  return (
    <Card className="overflow-hidden">
      <div className="divide-y divide-line">
        <Row label={t("documents.title")}>
          <Input
            className="h-9 rounded-lg text-[14px]"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => title.trim() && title !== doc.title && save.mutate({ title: title.trim() })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        </Row>
        <Row label={t("documents.date")}>
          <Input
            type="date"
            className="h-9 rounded-lg text-[14px]"
            defaultValue={doc.created}
            key={doc.created}
            onChange={(e) => e.target.value && e.target.value !== doc.created && save.mutate({ created: e.target.value })}
          />
        </Row>
        <Row label={t("documents.correspondent")}>
          <select
            className={selectCls}
            value={doc.correspondent ?? ""}
            onChange={(e) => save.mutate({ correspondent: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">—</option>
            {meta.data?.correspondents.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t("documents.type")}>
          <select
            className={selectCls}
            value={doc.documentType ?? ""}
            onChange={(e) => save.mutate({ document_type: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">—</option>
            {meta.data?.documentTypes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Row>
        <Row label={t("documents.tags")}>
          <div className="flex flex-wrap items-center gap-1.5">
            {doc.tags.map((id) => {
              const tag = tagMap.get(id);
              return tag ? <TagPill key={id} tag={tag} /> : null;
            })}
            <button onClick={() => setTagOpen(true)} className="inline-flex items-center gap-0.5 rounded-full border border-dashed border-line-strong px-2 py-0.5 text-[11.5px] font-semibold text-muted hover:text-fg">
              <Plus className="size-3" /> {t("common.edit")}
            </button>
          </div>
        </Row>
        <Row label={t("documents.asn")}>
          <span className="text-[14px]">{doc.asn ?? "—"}</span>
        </Row>
        <Row label={t("documents.added")}>
          <span className="text-[14px]">{new Date(doc.added).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })}</span>
        </Row>
        {doc.originalName && (
          <Row label={t("documents.original")}>
            <span className="block truncate text-[14px]">{doc.originalName}</span>
          </Row>
        )}
      </div>
      {save.error && (
        <div className="px-4 pb-3">
          <Notice tone="danger">{errorMessage(t, save.error)}</Notice>
        </div>
      )}
      <div className="flex flex-wrap gap-2 border-t border-line p-4">
        <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => download({ url: downloadDocUrl(doc.id) })}>
          {t("files.download")}
        </Button>
        <PrintButton
          url={previewDocUrl(doc.id)}
          kind="pdf"
          title={doc.title}
          label
          className="h-8 rounded-lg border border-line bg-surface px-3 text-[13px] font-semibold hover:bg-surface-2 [&>svg]:size-3.5"
        />
        <Button size="sm" icon={<FileDown className="size-3.5" />} onClick={() => download({ url: downloadDocUrl(doc.id, true) })}>
          {t("documents.downloadOriginal")}
        </Button>
        <Button size="sm" icon={<Link2 className="size-3.5" />} onClick={() => setSharing(true)}>
          {t("share.link")}
        </Button>
        {sharing && (
          <ShareLinkDialog
            title={t("share.link")}
            subject={doc.title}
            passwordSupported={false}
            downloadOption={false}
            create={(opts: ShareOptions) => api<{ url: string }>(`/paperless/documents/${doc.id}/share`, { body: { expiresDays: opts.expiresDays } })}
            onClose={() => setSharing(false)}
          />
        )}
        {services.paperless.url && (
          <a href={`${services.paperless.url}/documents/${doc.id}/details`} target="_blank" rel="noreferrer">
            <Button size="sm" icon={<ExternalLink className="size-3.5" />}>
              {t("soon.openIn", { service: "Paperless" })}
            </Button>
          </a>
        )}
        <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmDelete(true)}>
          {t("common.delete")}
        </Button>
      </div>

      {tagOpen && meta.data && (
        <TagEditor tags={meta.data.tags} selected={doc.tags} onClose={() => setTagOpen(false)} onSave={(tags) => save.mutate({ tags })} />
      )}
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title={t("common.delete")}>
        <p className="mb-5 text-[14.5px] text-muted">{t("documents.deleteConfirm", { name: doc.title })}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            {t("common.cancel")}
          </Button>
          <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>
            {t("common.delete")}
          </Button>
        </div>
      </Modal>
    </Card>
  );
}

function TagEditor({ tags, selected, onClose, onSave }: { tags: PTag[]; selected: number[]; onClose: () => void; onSave: (tags: number[]) => void }) {
  const { t } = useT();
  const [sel, setSel] = useState(selected);
  const [q, setQ] = useState("");
  const shown = tags.filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal open onClose={onClose} title={t("documents.tags")}>
      <Input className="mb-3" placeholder={t("files.filter")} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="no-scrollbar flex max-h-[50vh] flex-wrap gap-2 overflow-y-auto">
        {shown.map((tag) => {
          const on = sel.includes(tag.id);
          return (
            <button
              key={tag.id}
              onClick={() => setSel(on ? sel.filter((x) => x !== tag.id) : [...sel, tag.id])}
              className={cn("rounded-full border px-3 py-1.5 text-[13.5px] font-semibold transition", on ? "border-transparent" : "border-line bg-surface-2 text-muted")}
              style={on ? { background: tag.color, color: tag.textColor } : undefined}
            >
              {tag.name}
            </button>
          );
        })}
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" onClick={() => (onSave(sel), onClose())}>
          {t("common.save")}
        </Button>
      </div>
    </Modal>
  );
}

function NotesCard({ doc }: { doc: PDocDetail }) {
  const { t, locale } = useT();
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["paperless", "document", doc.id] });
  const add = useMutation({
    mutationFn: () => api(`/paperless/documents/${doc.id}/notes`, { body: { note } }),
    onSuccess: () => (setNote(""), refresh()),
  });
  const remove = useMutation({ mutationFn: (nid: number) => api(`/paperless/documents/${doc.id}/notes/${nid}`, { method: "DELETE" }), onSuccess: refresh });

  return (
    <Card className="p-4">
      <h2 className="mb-3 font-display text-[16px] font-bold">{t("documents.notes")}</h2>
      <ul className="mb-3 space-y-2">
        {doc.notes.map((n) => (
          <li key={n.id} className="group rounded-2xl bg-surface-2 px-3 py-2.5">
            <div className="flex items-start gap-2">
              <p className="flex-1 text-[14px] whitespace-pre-wrap">{n.note}</p>
              <button onClick={() => remove.mutate(n.id)} className="rounded p-0.5 text-subtle opacity-60 hover:text-danger hover:opacity-100" aria-label={t("common.delete")}>
                <X className="size-3.5" />
              </button>
            </div>
            <div className="mt-1 text-[11.5px] text-subtle">
              {[n.user, new Date(n.created).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" })].filter(Boolean).join(" · ")}
            </div>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (note.trim()) add.mutate();
        }}
      >
        <Input className="h-10" placeholder={t("documents.addNote")} value={note} onChange={(e) => setNote(e.target.value)} />
        <Button type="submit" size="md" variant="primary" loading={add.isPending} aria-label={t("documents.addNote")}>
          <Send className="size-4" />
        </Button>
      </form>
      {doc.content && (
        <details className="mt-4">
          <summary className="cursor-pointer text-[13px] font-semibold text-muted">{t("documents.content")}</summary>
          <p className="mt-2 max-h-72 overflow-y-auto text-[13px] leading-relaxed whitespace-pre-wrap text-muted">{doc.content}</p>
        </details>
      )}
    </Card>
  );
}
