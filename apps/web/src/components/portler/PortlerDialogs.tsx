import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import { CopyIcon } from "lucide-react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { portlerEnvironment } from "../../state/portler";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { QRCodeSvg } from "../ui/qr-code";

export function PortlerLogsDialog({
  environmentId,
  dir,
  service,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly dir: string;
  readonly service: string;
  readonly onClose: () => void;
}) {
  // Refreshes itself while it is mounted.
  const logs = useEnvironmentQuery(
    portlerEnvironment.logs({ environmentId, input: { dir, service } }),
  );
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const text = logs.data?.text ?? "";
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            <T>
              <Var>{service}</Var> logs
            </T>
          </DialogTitle>
          <DialogDescription>{dir}</DialogDescription>
        </DialogHeader>
        {/* Reversed, so it stays at the newest line while more arrive. */}
        <div className="mx-6 mb-4 flex h-[55dvh] flex-col-reverse overflow-auto rounded-lg border bg-muted/40">
          <pre className="mb-auto p-3 font-mono text-xs leading-5 whitespace-pre-wrap wrap-anywhere">
            {text !== "" ? (
              <>
                {text}
                {logs.error === null ? null : (
                  <span className="mt-3 block font-sans text-destructive">{logs.error}</span>
                )}
              </>
            ) : (
              <span className="font-sans text-muted-foreground">
                {logs.error ?? (logs.isSuccess ? <T>No output yet</T> : <T>Loading logs…</T>)}
              </span>
            )}
          </pre>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={text === ""}
            onClick={() => copyToClipboard(text, undefined)}
          >
            <CopyIcon />
            {isCopied ? <T>Copied</T> : <T>Copy</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function PortlerQrDialog({
  service,
  url,
  onClose,
}: {
  readonly service: string;
  readonly url: string;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogPopup className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <T>
              Open <Var>{service}</Var> on another device
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>Scan with a phone that is signed in to your tailnet.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="mx-auto w-fit rounded-lg bg-white p-2">
            <QRCodeSvg
              value={url}
              size={208}
              level="M"
              marginSize={1}
              title={gt`${{ service }} link`}
            />
          </div>
          <p className="text-center font-mono text-xs wrap-anywhere text-muted-foreground">{url}</p>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => copyToClipboard(url, undefined)}>
            <CopyIcon />
            {isCopied ? <T>Copied</T> : <T>Copy link</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
