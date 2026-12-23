import { useState, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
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

type Props = {
  trigger: ReactNode
  /** e.g. "WD-00012" */
  what: string
  /** Amount, partner and bank */
  summary: string
  busy?: boolean
  onApprove: (utr: string) => void
}

/** Records a withdrawal Admin has already paid from the bank — approving does not send money. */
export function ApproveWithdrawalDialog({ trigger, what, summary, busy, onApprove }: Props) {
  const [open, setOpen] = useState(false)
  const [utr, setUtr] = useState("")

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark {what} as paid?</DialogTitle>
          <DialogDescription>{summary}</DialogDescription>
        </DialogHeader>
        <p className="text-xs leading-relaxed text-muted-foreground">
          This does not send money. Approve only after you have made the bank transfer.
        </p>
        <div className="space-y-2">
          <Label htmlFor="approve-utr" className="eyebrow">
            UTR / reference number (optional, shown to the partner)
          </Label>
          <Input
            id="approve-utr"
            maxLength={100}
            className="font-mono"
            value={utr}
            onChange={(e) => setUtr(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="quiet" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              onApprove(utr.trim())
              setOpen(false)
              setUtr("")
            }}
          >
            Mark as paid
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
