"use client";

import { useEffect, useState } from "react";
import type React from "react";
import Link from "next/link";
import { MessageCircle, Plus, Search, Trash2 } from "lucide-react";
import Button from "@/components/custom/Button";
import Input from "@/components/ui/Input";
import {
  EmptyState,
  FieldLabel,
  NativeSelect,
  PageHeader,
  StatCard,
  StatusBadge,
  TableShell,
  TextArea,
} from "@/components/dashboard/DashboardPrimitives";
import {
  useCreateSupplier,
  useDeleteSupplier,
  useSupplierSummary,
  useSuppliers,
  useUpdateSupplier,
} from "@/hooks/useSuppliers";
import { useDebounce } from "@/hooks/useDebounce";
import { useOfflineMutation } from "@/hooks/useOfflineMutation";
import { useSupplierOptions } from "@/hooks/useSupplierOptions";
import CreatableTagInput from "@/components/ui/CreatableTagInput";
import { generateLocalId } from "@/lib/offline/outbox";
import { buildWhatsAppLink, formatCurrency, formatDate } from "@/lib/utils";
import { SupplierCategory, SupplierStatus, type Supplier } from "@/types";
import {
  Banknote,
  Handshake,
  Star,
  WalletCards,
  Package,
  WifiOff,
} from "lucide-react";

import { PaginationControls } from "@/components/ui/PaginationControls";
import PlanGate from "@/components/dashboard/PlanGate";
import { useAuthStore } from "@/store/authStore";

export default function SuppliersPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 400);
  const [selected, setSelected] = useState<Supplier | null>(null);
  const suppliers = useSuppliers({ page, limit: 10, search: debouncedSearch });
  const summary = useSupplierSummary();
  const deleteSupplier = useDeleteSupplier();
  const vendor = useAuthStore((s) => s.vendor);
  const currentPlan =
    vendor?.subscriptionPlan || vendor?.subscription?.plan || "free";

  const totalSuppliers = summary.data?.total ?? 0;
  const isStitch = currentPlan === "stitch";
  const isAtStitchLimit = isStitch && totalSuppliers >= 3;

  return (
    <PlanGate
      requiredPlan="stitch"
      featureName="Supplier & Material Management"
      description="Track fabric vendors, trim suppliers, and unpaid supplier balances. Available on The Stitch (up to 3 suppliers) and The Drape (unlimited)."
      fallbackMode="card"
    >
      <div className="mx-auto max-w-7xl">
        {isStitch && (
          <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
            <span className="text-blue-950 font-medium">
              You have recorded <strong>{totalSuppliers} of 3</strong> suppliers
              on <strong>The Stitch</strong> plan.
              {isAtStitchLimit && " Limit reached."}
            </span>
            <Link
              href="/dashboard/settings?tab=billing"
              className="font-bold text-blue-800 hover:text-blue-950 underline shrink-0"
            >
              <span className="text-blue-800 hover:text-blue-950">
                Upgrade to The Drape for Unlimited Suppliers →
              </span>
            </Link>
          </div>
        )}

        <PageHeader
          title="Suppliers"
          description="Manage the material vendors, makers, packaging partners and tool suppliers behind production."
          action={
            <Button
              type="button"
              leftIcon={<Plus className="size-4" />}
              onClick={() => {
                setSelected(null);
                document
                  .getElementById("new_supplier")
                  ?.scrollIntoView({ behavior: "smooth" });
              }}
              className="w-full"
              disabled={isAtStitchLimit}
            >
              {isAtStitchLimit
                ? "Supplier Limit Reached (3/3)"
                : "New supplier"}
            </Button>
          }
        />

        <div className="mb-6 grid gap-4 md:grid-cols-3 xl:grid-cols-5">
          <StatCard
            label="Total suppliers"
            value={String(summary.data?.total ?? 0)}
            icon={Handshake}
          />
          <StatCard
            label="Preferred"
            value={String(summary.data?.preferred ?? 0)}
            icon={Star}
            tone="amber"
          />
          <StatCard
            label="Pending deliveries"
            value={String(summary.data?.pendingDeliveries ?? 0)}
            icon={Package}
            tone="amber"
          />
          <StatCard
            label="Outstanding"
            value={formatCurrency(summary.data?.outstandingBalance ?? 0)}
            icon={WalletCards}
            tone="rose"
          />
          <StatCard
            label="Total purchases"
            value={formatCurrency(summary.data?.totalPurchaseAmount ?? 0)}
            icon={Banknote}
            tone="blue"
          />
        </div>

        <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
          <section className="min-w-0">
            <div className="mb-4">
              <Input
                placeholder="Search suppliers or materials"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                leftElement={<Search className="size-4" />}
              />
            </div>

            {suppliers.data?.suppliers.length ? (
              <TableShell>
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-4 py-3">Supplier</th>
                      <th className="px-4 py-3">Materials</th>
                      <th className="px-4 py-3">Last purchase</th>
                      <th className="px-4 py-3">Outstanding</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {suppliers.data.suppliers.map((supplier) => (
                      <tr key={supplier._id} className="hover:bg-gray-50">
                        <td className="px-4 py-3">
                          <Link
                            href={`/dashboard/suppliers/${supplier._id}`}
                            className="text-left font-medium text-gray-950 hover:underline"
                          >
                            {supplier.name}
                          </Link>
                          <p className="text-xs text-gray-500">
                            {supplier.phone}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex max-w-xs flex-wrap gap-1">
                            {supplier.materials.slice(0, 3).map((material) => (
                              <span
                                key={material}
                                className="rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-600"
                              >
                                {material}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <p>{formatCurrency(supplier.lastPurchaseAmount)}</p>
                          <p className="text-xs text-gray-500">
                            {supplier.lastPurchaseDate
                              ? formatDate(supplier.lastPurchaseDate)
                              : "No date"}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          {formatCurrency(supplier.outstandingBalance)}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge value={supplier.status} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-2">
                            <a
                              href={buildWhatsAppLink(
                                supplier.whatsapp || supplier.phone,
                              )}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex size-8 items-center justify-center rounded-md border border-gray-200 text-brand-700 hover:bg-brand-50"
                              aria-label="WhatsApp supplier"
                            >
                              <MessageCircle className="size-4" />
                            </a>
                            <button
                              onClick={() => {
                                if (confirm(`Delete ${supplier.name}?`))
                                  deleteSupplier.mutate(supplier._id);
                              }}
                              className="inline-flex size-8 items-center justify-center rounded-md border border-gray-200 text-error-600 hover:bg-error-50"
                              aria-label="Delete supplier"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {suppliers.data?.pagination && (
                  <PaginationControls
                    currentPage={suppliers.data.pagination.page}
                    totalPages={suppliers.data.pagination.totalPages}
                    hasNextPage={suppliers.data.pagination.hasNextPage}
                    hasPrevPage={suppliers.data.pagination.hasPrevPage}
                    onPageChange={(newPage) => setPage(newPage)}
                  />
                )}
              </TableShell>
            ) : (
              <EmptyState
                title="No suppliers yet"
                description="Add the fabric shops, trim vendors, packaging partners and tool suppliers you buy from."
              />
            )}
          </section>

          <div id="new_supplier">
            <SupplierForm
              supplier={selected}
              isLimitReached={isAtStitchLimit}
              onSaved={() => setSelected(null)}
            />
          </div>
        </div>
      </div>
    </PlanGate>
  );
}

function SupplierForm({
  supplier,
  isLimitReached = false,
  onSaved,
}: {
  supplier: Supplier | null;
  isLimitReached?: boolean;
  onSaved: () => void;
}) {
  const createSupplier = useCreateSupplier();
  const updateSupplier = useUpdateSupplier(supplier?._id ?? "");
  const { materials: suggestedMaterials, addMaterial } = useSupplierOptions();
  const isCreationBlocked = !supplier && isLimitReached;

  const resetEmptyForm = () =>
    setForm({
      name: "",
      category: SupplierCategory.Fabric,
      contactName: "",
      phone: "",
      email: "",
      instagram: "",
      whatsapp: "",
      location: "",
      materials: [],
      notes: "",
      status: SupplierStatus.Active,
      lastPurchaseAmount: "",
      outstandingBalance: "",
      lastPurchaseDate: "",
    });

  const [form, setForm] = useState<{
    name: string;
    category: SupplierCategory;
    contactName: string;
    phone: string;
    email: string;
    instagram: string;
    whatsapp: string;
    location: string;
    materials: string[];
    notes: string;
    status: SupplierStatus;
    lastPurchaseAmount: number | "";
    outstandingBalance: number | "";
    lastPurchaseDate: string;
  }>({
    name: "",
    category: SupplierCategory.Fabric,
    contactName: "",
    phone: "",
    email: "",
    instagram: "",
    whatsapp: "",
    location: "",
    materials: [],
    notes: "",
    status: SupplierStatus.Active,
    lastPurchaseAmount: "",
    outstandingBalance: "",
    lastPurchaseDate: "",
  });

  const { handleOfflineSave, isOnline } = useOfflineMutation({
    entityType: "supplier",
    endpoint: supplier ? `/suppliers/${supplier._id}` : "/suppliers",
    method: supplier ? "PUT" : "POST",
    description: `${supplier ? "Update" : "Create"} Supplier: ${form.name || "New Supplier"}`,
    queryKeyToUpdate: ["suppliers"],
    getOptimisticRecord: (tempId, payload) => ({
      _id: supplier?._id || tempId,
      id: supplier?._id || tempId,
      name: payload.name,
      category: payload.category,
      contactName: payload.contactName,
      phone: payload.phone,
      email: payload.email,
      whatsapp: payload.whatsapp,
      location: payload.location,
      materials:
        Array.isArray(payload.materials)
          ? payload.materials
          : typeof payload.materials === "string"
            ? payload.materials
                .split(",")
                .map((s: string) => s.trim())
                .filter(Boolean)
            : [],
      status: payload.status,
      lastPurchaseAmount: Number(payload.lastPurchaseAmount) || 0,
      outstandingBalance: Number(payload.outstandingBalance) || 0,
      lastPurchaseDate: payload.lastPurchaseDate,
      notes: payload.notes,
      purchases: supplier?.purchases || [],
      isPendingSync: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
  });

  useEffect(() => {
    if (!supplier) {
      setForm({
        name: "",
        category: SupplierCategory.Fabric,
        contactName: "",
        phone: "",
        email: "",
        instagram: "",
        whatsapp: "",
        location: "",
        materials: [],
        notes: "",
        status: SupplierStatus.Active,
        lastPurchaseAmount: "",
        outstandingBalance: "",
        lastPurchaseDate: "",
      });
      return;
    }

    setForm({
      name: supplier.name,
      category: supplier.category,
      contactName: supplier.contactName ?? "",
      phone: supplier.phone,
      email: supplier.email ?? "",
      instagram: supplier.instagram ?? "",
      whatsapp: supplier.whatsapp ?? "",
      location: supplier.location ?? "",
      materials: Array.isArray(supplier.materials) ? supplier.materials : [],
      notes: supplier.notes ?? "",
      status: supplier.status,
      lastPurchaseAmount: supplier.lastPurchaseAmount || "",
      outstandingBalance: supplier.outstandingBalance || "",
      lastPurchaseDate: supplier.lastPurchaseDate?.slice(0, 10) ?? "",
    });
  }, [supplier]);

  function update<K extends keyof typeof form>(
    key: K,
    value: (typeof form)[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isCreationBlocked) return;
    const payload = {
      ...form,
      lastPurchaseAmount: Number(form.lastPurchaseAmount) || 0,
      outstandingBalance: Number(form.outstandingBalance) || 0,
    };

    if (!navigator.onLine || !isOnline) {
      await handleOfflineSave(
        supplier?._id || generateLocalId("temp_supplier"),
        payload,
      );
      resetEmptyForm();
      onSaved();
      return;
    }

    try {
      if (supplier) await updateSupplier.mutateAsync(payload);
      else await createSupplier.mutateAsync(payload);
      resetEmptyForm();
      onSaved();
    } catch {
      if (!navigator.onLine) {
        await handleOfflineSave(
          supplier?._id || generateLocalId("temp_supplier"),
          payload,
        );
        resetEmptyForm();
        onSaved();
      }
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-4 rounded-lg border border-gray-100 bg-white p-5 shadow-card"
    >
      <div>
        <h2 className="text-base font-semibold text-gray-950">
          {supplier ? "Edit supplier" : "Add supplier"}
        </h2>
        <p className="text-sm text-gray-500">
          Track contact details, materials and balances.
        </p>
      </div>
      <Input
        label="Supplier name"
        placeholder="Ade's Fabrics"
        value={form.name}
        onChange={(event) => update("name", event.target.value)}
        required
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <FieldLabel>Category</FieldLabel>
          <NativeSelect
            value={form.category}
            onChange={(event) =>
              update("category", event.target.value as SupplierCategory)
            }
          >
            {Object.values(SupplierCategory).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <FieldLabel>Status</FieldLabel>
          <NativeSelect
            value={form.status}
            onChange={(event) =>
              update("status", event.target.value as SupplierStatus)
            }
          >
            {Object.values(SupplierStatus).map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      <Input
        label="Contact name"
        placeholder="Adeola Adebayo"
        value={form.contactName}
        onChange={(event) => update("contactName", event.target.value)}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Phone"
          placeholder="08012345678"
          value={form.phone}
          onChange={(event) => update("phone", event.target.value)}
          required
        />
        <Input
          label="WhatsApp"
          placeholder="08123456789"
          value={form.whatsapp}
          onChange={(event) => update("whatsapp", event.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Email"
          placeholder="ade@example.com"
          value={form.email}
          onChange={(event) => update("email", event.target.value)}
        />
        <Input
          label="Instagram"
          placeholder="@adesfabrics"
          value={form.instagram}
          onChange={(event) => update("instagram", event.target.value)}
        />
      </div>
      <Input
        label="Location"
        placeholder="24, Oja Oba, Ibadan"
        value={form.location}
        onChange={(event) => update("location", event.target.value)}
      />
      <CreatableTagInput
        label="Materials"
        value={form.materials}
        onChange={(val) => update("materials", val)}
        onAddOption={addMaterial}
        options={suggestedMaterials}
        placeholder="Select or type material..."
        itemLabel="material"
        suggestionHeading="Suggested Materials"
        helper="Select from suggestions or type custom materials (press Enter or comma to add)"
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Last purchase (₦)"
          type="number"
          min={0}
          placeholder="0"
          value={form.lastPurchaseAmount}
          onChange={(event) =>
            update(
              "lastPurchaseAmount",
              event.target.value === "" ? "" : Number(event.target.value),
            )
          }
        />
        <Input
          label="Outstanding balance (₦)"
          type="number"
          min={0}
          placeholder="0"
          value={form.outstandingBalance}
          onChange={(event) =>
            update(
              "outstandingBalance",
              event.target.value === "" ? "" : Number(event.target.value),
            )
          }
        />
      </div>

      <Input
        label="Last purchase date"
        type="date"
        value={form.lastPurchaseDate}
        onChange={(event) => update("lastPurchaseDate", event.target.value)}
      />
      <div className="space-y-1.5">
        <FieldLabel>Notes</FieldLabel>
        <TextArea
          value={form.notes}
          onChange={(event) => update("notes", event.target.value)}
        />
      </div>
      <Button
        type="submit"
        disabled={isCreationBlocked}
        isLoading={createSupplier.isPending || updateSupplier.isPending}
        leftIcon={!isOnline ? <WifiOff className="size-4" /> : undefined}
        className="w-full"
      >
        {isCreationBlocked
          ? "Supplier Limit Reached (3/3)"
          : !isOnline
            ? "Save Offline (Syncs Later)"
            : supplier
              ? "Save supplier"
              : "Create supplier"}
      </Button>
    </form>
  );
}
