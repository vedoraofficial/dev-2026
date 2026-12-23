import axios from "axios"

import type {
  AdminWithdrawal,
  Paginated,
  TransactionsQuery,
  TriggerWithdrawalExportInput,
  TriggerWithdrawalExportResponse,
  WalletSummary,
  WalletTransaction,
  Withdrawal,
  WithdrawalExportJob,
  WithdrawalStatus,
  WithdrawInput,
} from "@/features/wallet/types"
import { api, apiErrorMessage } from "@/lib/api"
import { downloadBlob } from "@/lib/download"

/** GET /api/wallet */
export async function getWalletSummary(): Promise<WalletSummary> {
  const { data } = await api.get<WalletSummary>("/wallet")
  return data
}

/** GET /api/wallet/transactions */
export async function getWalletTransactions(
  query: TransactionsQuery = {},
): Promise<Paginated<WalletTransaction>> {
  const { data } = await api.get<Paginated<WalletTransaction>>("/wallet/transactions", {
    params: query,
  })
  return data
}

/** POST /api/wallet/withdraw */
export async function requestWithdrawal(
  input: WithdrawInput,
): Promise<{ message: string; withdrawal: Withdrawal }> {
  const { data } = await api.post<{ message: string; withdrawal: Withdrawal }>(
    "/wallet/withdraw",
    input,
  )
  return data
}

/** GET /api/wallet/withdrawals */
export async function getMyWithdrawals(): Promise<Withdrawal[]> {
  const { data } = await api.get<Withdrawal[]>("/wallet/withdrawals")
  return data
}

/** GET /api/wallet/admin/withdrawals — [Admin] */
export async function getAllWithdrawals(status?: WithdrawalStatus): Promise<AdminWithdrawal[]> {
  const { data } = await api.get<AdminWithdrawal[]>("/wallet/admin/withdrawals", {
    params: status ? { status } : undefined,
  })
  return data
}

/** PATCH /api/wallet/admin/withdrawal/:id/approve — [Admin] */
export async function approveWithdrawal({
  id,
  utr,
}: {
  id: number
  utr?: string
}): Promise<{ message: string }> {
  const { data } = await api.patch<{ message: string }>(`/wallet/admin/withdrawal/${id}/approve`, {
    utr,
  })
  return data
}

/** PATCH /api/wallet/admin/withdrawal/:id/reject — [Admin] */
export async function rejectWithdrawal({
  id,
  remarks,
}: {
  id: number
  remarks?: string
}): Promise<{ message: string }> {
  const { data } = await api.patch<{ message: string }>(`/wallet/admin/withdrawal/${id}/reject`, {
    remarks,
  })
  return data
}

/** POST /api/wallet/admin/withdrawal/:id/sync — [Admin] Sync payout status from RazorpayX */
export async function syncWithdrawalPayout(
  id: number,
): Promise<{ synced: boolean; actionTaken: string; message: string }> {
  const { data } = await api.post<{ synced: boolean; actionTaken: string; message: string }>(
    `/wallet/admin/withdrawal/${id}/sync`,
  )
  return data
}

/** POST /api/wallet/admin/withdrawals/sync — [Admin] Sync all active/approved payouts */
export async function syncAllWithdrawals(): Promise<{
  totalChecked: number
  results: any[]
}> {
  const { data } = await api.post<{ totalChecked: number; results: any[] }>(
    "/wallet/admin/withdrawals/sync",
  )
  return data
}

/** POST /api/wallet/admin/withdrawals/export — [Admin] Queue async pending withdrawals Excel */
export async function triggerWithdrawalsExport(
  input: TriggerWithdrawalExportInput = {},
): Promise<TriggerWithdrawalExportResponse> {
  const { data } = await api.post<TriggerWithdrawalExportResponse>(
    "/wallet/admin/withdrawals/export",
    input,
  )
  return data
}

/** GET /api/wallet/admin/withdrawals/exports — [Admin] List recent Excel export jobs */
export async function getWithdrawalExportJobs(): Promise<WithdrawalExportJob[]> {
  const { data } = await api.get<WithdrawalExportJob[]>("/wallet/admin/withdrawals/exports")
  return data
}

/** GET /api/wallet/admin/withdrawals/export/:jobId/download — [Admin] Stream .xlsx file */
export async function downloadWithdrawalExport(
  jobId: number,
  fallbackFileName: string,
): Promise<void> {
  try {
    const res = await api.get<Blob>(`/wallet/admin/withdrawals/export/${jobId}/download`, {
      responseType: "blob",
    })
    const disposition = String(res.headers["content-disposition"] ?? "")
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackFileName
    downloadBlob(name, res.data)
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.data instanceof Blob) {
      const body = await err.response.data.text().catch(() => "")
      const message = (() => {
        try {
          return (JSON.parse(body) as { message?: string }).message
        } catch {
          return undefined
        }
      })()
      if (message) throw new Error(message)
    }
    throw new Error(apiErrorMessage(err, "Couldn't download the Excel file. Try again."))
  }
}
