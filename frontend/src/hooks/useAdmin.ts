import api, { apiGet, apiPut, apiPost, apiDelete } from "@/lib/api";
import type {
  PlatformKPIs,
  AdminVendor,
  AdminVendorQueryParams,
  PaginatedResponse,
  ApiResponse,
  Announcement,
  AnnouncementFormValues,
  AuditLog,
  PlatformRevenueSeries,
  VendorCohort,
  TopPerformer,
  SubscriptionTier,
  BillingHealth,
} from "@/types";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-hot-toast";

/* ─── Query Key Factory ───────────────────────────────────────── */
export const adminKeys = {
  all: ["admin"] as const,
  kpis: () => [...adminKeys.all, "kpis"] as const,
  vendorsRoot: () => [...adminKeys.all, "vendors"] as const,
  vendors: (params?: AdminVendorQueryParams) =>
    params ? ([...adminKeys.all, "vendors", params] as const) : ([...adminKeys.all, "vendors"] as const),
  vendor: (id: string) => [...adminKeys.all, "vendor", id] as const,
  vendorAuditLog: (id: string) =>
    [...adminKeys.all, "vendor", id, "audit-log"] as const,
  subscriptionTiers: () =>
    [...adminKeys.all, "subscription-tiers"] as const,
  billingHealth: () => [...adminKeys.all, "billing-health"] as const,
  revenue: (period: string, months: number) =>
    [...adminKeys.all, "revenue", period, months] as const,
  cohorts: (months: number) => [...adminKeys.all, "cohorts", months] as const,
  topPerformers: (metric: string, limit: number) =>
    [...adminKeys.all, "top-performers", metric, limit] as const,
  announcements: () => [...adminKeys.all, "announcements"] as const,
};

export function usePlatformKPIs() {
  return useQuery({
    queryKey: adminKeys.kpis(),
    queryFn: async () => {
      return apiGet<PlatformKPIs>("/admin/dashboard/kpis");
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

export function useAdminVendors(params: AdminVendorQueryParams = {}) {
  return useQuery({
    queryKey: adminKeys.vendors(params),
    queryFn: async () => {
      return apiGet<PaginatedResponse<AdminVendor> & { vendors: AdminVendor[] }>(
        "/admin/vendors",
        { params },
      );
    },
  });
}

export function useAdminVendor(id: string) {
  return useQuery({
    queryKey: adminKeys.vendor(id),
    queryFn: async () => {
      return apiGet<AdminVendor>(`/admin/vendors/${id}`);
    },
    enabled: Boolean(id),
  });
}

export function useVendorAuditLog(id: string) {
  return useQuery({
    queryKey: adminKeys.vendorAuditLog(id),
    queryFn: async () => {
      return apiGet<AuditLog[]>(`/admin/vendors/${id}/audit-log`);
    },
    enabled: Boolean(id),
  });
}

/* ─── Toggle Vendor Status ────────────────────────────────────── */
export function useToggleVendorStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      isActive,
      reason,
    }: {
      id: string;
      isActive: boolean;
      reason?: string;
    }) => {
      return apiPut<any>(`/admin/vendors/${id}/status`, {
        isActive,
        reason,
      });
    },
    onSuccess: (_, { id, isActive }) => {
      qc.invalidateQueries({ queryKey: adminKeys.vendorsRoot() });
      qc.invalidateQueries({ queryKey: adminKeys.vendor(id) });
      qc.invalidateQueries({ queryKey: adminKeys.vendorAuditLog(id) });
      qc.invalidateQueries({ queryKey: adminKeys.kpis() });
      toast.success(
        isActive ? "Vendor activated successfully" : "Vendor suspended",
      );
    },
    onError: (err: Error) => toast.error(err.message || "Failed to update vendor status"),
  });
}

/* ─── Override Vendor Subscription ───────────────────────────── */
export function useOverrideSubscription() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      plan,
      reason,
    }: {
      id: string;
      plan: string;
      reason?: string;
    }) => {
      return apiPut<any>(`/admin/vendors/${id}/subscription`, {
        plan,
        reason,
      });
    },
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: adminKeys.vendor(id) });
      qc.invalidateQueries({ queryKey: adminKeys.vendorAuditLog(id) });
      qc.invalidateQueries({ queryKey: adminKeys.vendorsRoot() });
      qc.invalidateQueries({ queryKey: adminKeys.kpis() });
      qc.invalidateQueries({ queryKey: adminKeys.billingHealth() });
      toast.success("Subscription updated");
    },
    onError: (err: Error) => toast.error(err.message || "Failed to update subscription"),
  });
}

export function useSubscriptionTiers() {
  return useQuery({
    queryKey: adminKeys.subscriptionTiers(),
    queryFn: async () => {
      return apiGet<SubscriptionTier[]>("/admin/subscriptions/tiers");
    },
    staleTime: 5 * 60_000,
  });
}

export function useBillingHealth() {
  return useQuery({
    queryKey: adminKeys.billingHealth(),
    queryFn: async () => {
      return apiGet<BillingHealth>("/admin/subscriptions/health");
    },
    staleTime: 2 * 60_000,
  });
}

export function usePlatformRevenue(
  period: "daily" | "monthly" | "weekly" = "monthly",
  months = 6,
) {
  return useQuery({
    queryKey: adminKeys.revenue(period, months),
    queryFn: async () => {
      return apiGet<PlatformRevenueSeries[]>("/admin/analytics/revenue", {
        params: { period, months },
      });
    },
  });
}

export function useVendorCohorts(months = 6) {
  return useQuery({
    queryKey: adminKeys.cohorts(months),
    queryFn: async () => {
      return apiGet<VendorCohort[]>("/admin/analytics/cohorts", {
        params: { months },
      });
    },
  });
}

export function useTopPerformers(
  metric: "revenue" | "orders" = "revenue",
  limit = 10,
) {
  return useQuery({
    queryKey: adminKeys.topPerformers(metric, limit),
    queryFn: async () => {
      return apiGet<TopPerformer[]>("/admin/analytics/top-performers", {
        params: { metric, limit },
      });
    },
  });
}

export function useAnnouncements() {
  return useQuery({
    queryKey: adminKeys.announcements(),
    queryFn: async () => {
      return apiGet<Announcement[]>("/admin/announcements");
    },
  });
}

export function useCreateAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: AnnouncementFormValues) => {
      return apiPost<Announcement>("/admin/announcements", payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminKeys.announcements() });
      toast.success("Announcement published");
    },
    onError: () => toast.error("Failed to create announcement"),
  });
}

export function useUpdateAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      ...payload
    }: AnnouncementFormValues & { id: string }) => {
      return apiPut<Announcement>(`/admin/announcements/${id}`, payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminKeys.announcements() });
      toast.success("Announcement updated");
    },
    onError: () => toast.error("Failed to update announcement"),
  });
}

export function useDeleteAnnouncement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      return apiDelete(`/admin/announcements/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: adminKeys.announcements() });
      toast.success("Announcement deleted");
    },
    onError: () => toast.error("Failed to delete announcement"),
  });
}

/* ─── CSV Export ──────────────────────────────────────────────── */
export function useExportData() {
  return useMutation({
    mutationFn: async (type: "vendors" | "subscriptions") => {
      const response = await api.get(`/admin/analytics/export`, {
        params: { type },
        responseType: "blob",
      });

      /* Trigger browser download (interceptor unwraps Axios response, so response is the Blob directly) */
      const url = window.URL.createObjectURL(new Blob([response as unknown as BlobPart]));
      const link = document.createElement("a");
      link.href = url;
      const date = new Date().toISOString().split("T")[0];
      link.setAttribute("download", `vendra-${type}-${date}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    },
    onSuccess: () => toast.success("Export downloaded"),
    onError: () => toast.error("Export failed"),
  });
}

/* ─── Admin Email Messaging ──────────────────────────────────── */
export function useSendVendorEmail() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      subject,
      message,
    }: {
      id: string;
      subject: string;
      message: string;
    }) => {
      return apiPost<{ recipient: string }>(`/admin/vendors/${id}/email`, {
        subject,
        message,
      });
    },
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: adminKeys.vendorAuditLog(id) });
      toast.success("Email sent to vendor");
    },
    onError: (err: Error) =>
      toast.error(err.message || "Failed to send email"),
  });
}

export function useSendSegmentEmail() {
  return useMutation({
    mutationFn: async ({
      segment,
      plan,
      subject,
      message,
    }: {
      segment: "active" | "inactive" | "suspended" | "all";
      plan?: string;
      subject: string;
      message: string;
    }) => {
      return apiPost<{ recipientCount: number }>("/admin/vendors/email-segment", {
        segment,
        plan,
        subject,
        message,
      });
    },
    onSuccess: (data: any) => {
      toast.success(
        data?.message || `Email sent to ${data?.recipientCount ?? 0} vendors`,
      );
    },
    onError: (err: Error) =>
      toast.error(err.message || "Failed to send broadcast email"),
  });
}
