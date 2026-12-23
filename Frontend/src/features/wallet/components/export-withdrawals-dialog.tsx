import { useState, type ReactNode } from "react"
import { Download, Loader2, Mail } from "lucide-react"

import { StatusPill, type PillVariant } from "@/components/common/status-pill"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useMe } from "@/features/account/queries"
import {
  useDownloadWithdrawalExport,
  useTriggerWithdrawalExport,
  useWithdrawalExportJobs,
} from "@/features/wallet/queries"
import type { WithdrawalExportJob, WithdrawalExportStatus } from "@/features/wallet/types"
import { formatDateTime } from "@/lib/date"

const STATUS_PILL: Record<WithdrawalExportStatus, { label: string; variant: PillVariant }> = {
  QUEUED: { label: "Queued", variant: "pending" },
  PROCESSING: { label: "Processing", variant: "gold" },
  READY: { label: "Ready", variant: "success" },
  FAILED: { label: "Failed", variant: "danger" },
  EXPIRED: { label: "Expired", variant: "neutral" },
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

type Props = {
  trigger: ReactNode
  pendingCount: number
}

/**
 * [Admin] Triggers an async, low-RAM Excel export of PENDING withdrawals and lists recent
 * generated files (available for 24h) with optional email delivery on completion.
 */
export function ExportWithdrawalsDialog({ trigger, pendingCount }: Props) {
  const [open, setOpen] = useState(false)
  const [deliverByEmail, setDeliverByEmail] = useState(false)
  const [emailInput, setEmailInput] = useState("")

  const me = useMe()
  const jobsQuery = useWithdrawalExportJobs()
  const triggerExport = useTriggerWithdrawalExport()
  const downloadExport = useDownloadWithdrawalExport()

  const jobs: WithdrawalExportJob[] = jobsQuery.data ?? []
  const hasActiveJob = jobs.some((j) => j.status === "QUEUED" || j.status === "PROCESSING")
  const effectiveEmail = (emailInput.trim() || me.data?.email || "").trim()
  const emailInvalid = deliverByEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)

  const handleOpenChange = (next: boolean) => {
    setOpen(next)
    if (next && !emailInput && me.data?.email) {
      setEmailInput(me.data.email)
    }
  }

  const startExport = () => {
    triggerExport.mutate({
      status: "PENDING",
      deliverByEmail,
      ...(deliverByEmail && effectiveEmail ? { emailTo: effectiveEmail } : {}),
    })
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Export Pending Withdrawals (Excel)</DialogTitle>
          <DialogDescription>
            Builds an <code>.xlsx</code> file of {pendingCount} pending withdrawal
            {pendingCount === 1 ? "" : "s"} asynchronously in small batches so server RAM stays
            low. Files stay ready for 24 hours.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="rounded-lg border border-border/70 bg-muted/25 p-3.5 space-y-3">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <Checkbox
                checked={deliverByEmail}
                onCheckedChange={(checked) => setDeliverByEmail(Boolean(checked))}
              />
              <span>Also send the Excel file to my email when ready</span>
            </label>

            {deliverByEmail ? (
              <div className="space-y-1.5 pl-6">
                <Label htmlFor="export-email-to" className="eyebrow">
                  Recipient email
                </Label>
                <Input
                  id="export-email-to"
                  type="email"
                  placeholder="admin@vedoraofficial.com"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                />
                {emailInvalid ? (
                  <p className="text-[0.6875rem] text-danger">Enter a valid email address.</p>
                ) : null}
              </div>
            ) : null}

            <div className="flex items-center justify-between gap-2 pt-1">
              <p className="text-xs text-muted-foreground">
                Named with request date &amp; time in IST.
              </p>
              <Button
                size="sm"
                disabled={
                  pendingCount === 0 ||
                  hasActiveJob ||
                  emailInvalid ||
                  triggerExport.isPending
                }
                onClick={startExport}
              >
                {triggerExport.isPending ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    Queueing…
                  </>
                ) : hasActiveJob ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    Export in progress…
                  </>
                ) : (
                  "Start Export"
                )}
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="eyebrow">Recent Exports (Last 24h)</p>
            {jobs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border/70 px-3 py-4 text-center text-xs text-muted-foreground">
                No exports requested yet.
              </p>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {jobs.slice(0, 8).map((job) => {
                  const pill = STATUS_PILL[job.status]
                  const isBusy = job.status === "QUEUED" || job.status === "PROCESSING"
                  const isDownloading =
                    downloadExport.isPending && downloadExport.variables?.jobId === job.id

                  return (
                    <div
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-mono text-[0.75rem] font-medium">
                            {job.fileName}
                          </span>
                          <StatusPill variant={pill.variant} dot={isBusy}>
                            {job.status === "PROCESSING" && job.totalRows > 0
                              ? `${job.processedRows}/${job.totalRows}`
                              : pill.label}
                          </StatusPill>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[0.6875rem] text-muted-foreground">
                          <span>{formatDateTime(job.createdAt)}</span>
                          {job.status === "READY" ? (
                            <span>
                              · {job.totalRows} row{job.totalRows === 1 ? "" : "s"}
                              {job.fileSizeBytes ? ` · ${formatBytes(job.fileSizeBytes)}` : ""}
                            </span>
                          ) : null}
                          {job.emailedAt && job.emailTo ? (
                            <span className="inline-flex items-center gap-1 text-success">
                              · <Mail className="h-3 w-3" /> Emailed to {job.emailTo}
                            </span>
                          ) : null}
                          {job.status === "FAILED" && job.errorMessage ? (
                            <span className="text-danger">· {job.errorMessage}</span>
                          ) : null}
                        </div>
                      </div>

                      {job.status === "READY" ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isDownloading}
                          onClick={() =>
                            downloadExport.mutate({ jobId: job.id, fileName: job.fileName })
                          }
                        >
                          {isDownloading ? (
                            <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5 mr-1" />
                          )}
                          Download
                        </Button>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="quiet" onClick={() => setOpen(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
