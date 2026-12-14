import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, Copy, Link2, Share } from "lucide-react";
import { errorMessage, useT } from "@/lib/i18n";
import { Button, Field, Input, Modal, Notice, Segmented, Toggle } from "@/components/ui";

export interface ShareOptions {
  expiresDays: number | null;
  allowDownload: boolean;
  password?: string;
}

/**
 * Creates a public link (Immich share page, Paperless share link …). The caller decides what
 * is shared; this dialog asks for expiry, download and password and shows the link.
 */
export function ShareLinkDialog({
  title,
  subject,
  create,
  onClose,
  passwordSupported = true,
  downloadOption = true,
}: {
  title: string;
  subject: string;
  create: (opts: ShareOptions) => Promise<{ url: string }>;
  onClose: () => void;
  passwordSupported?: boolean;
  downloadOption?: boolean;
}) {
  const { t } = useT();
  const [days, setDays] = useState<"0" | "1" | "7" | "30">("7");
  const [allowDownload, setAllowDownload] = useState(true);
  const [password, setPassword] = useState("");
  const [copied, setCopied] = useState(false);
  const make = useMutation({
    mutationFn: () => create({ expiresDays: days === "0" ? null : Number(days), allowDownload, password: password || undefined }),
  });
  const url = make.data?.url;

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the field is selectable as a fallback */
    }
  };

  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-4">
        <p className="truncate text-[14px] font-semibold">{subject}</p>
        {!url ? (
          <>
            <div className="space-y-1.5">
              <div className="text-[13px] font-medium text-muted">{t("share.expires")}</div>
              <Segmented
                className="w-full"
                value={days}
                onChange={setDays}
                options={[
                  { value: "1", label: t("share.day") },
                  { value: "7", label: t("share.week") },
                  { value: "30", label: t("share.month") },
                  { value: "0", label: t("share.never") },
                ]}
              />
            </div>
            {downloadOption && (
              <label className="flex items-center justify-between gap-3 text-[14px]">
                <span>{t("share.allowDownload")}</span>
                <Toggle checked={allowDownload} onChange={setAllowDownload} />
              </label>
            )}
            {passwordSupported && (
              <Field label={t("share.password")} optional={t("common.optional")}>
                {(id) => <Input id={id} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
              </Field>
            )}
            {make.error && <Notice tone="danger">{errorMessage(t, make.error)}</Notice>}
            <Button variant="primary" size="lg" className="w-full" icon={<Link2 className="size-4" />} loading={make.isPending} onClick={() => make.mutate()}>
              {t("share.create")}
            </Button>
          </>
        ) : (
          <>
            <div className="flex gap-2">
              <Input readOnly value={url} onFocus={(e) => e.target.select()} className="font-mono text-[12.5px]" />
              <Button icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => void copy()}>
                {copied ? t("common.copied") : t("common.copy")}
              </Button>
            </div>
            {typeof navigator.share === "function" && (
              <Button className="w-full" icon={<Share className="size-4" />} onClick={() => void navigator.share({ url, title: subject }).catch(() => undefined)}>
                {t("share.send")}
              </Button>
            )}
            <p className="text-[12.5px] text-subtle">{t("share.hint")}</p>
          </>
        )}
      </div>
    </Modal>
  );
}
