"use client";

import { useState, useMemo } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Edit,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Tag,
} from "lucide-react";
import {
  EmptyState,
  PageHeader,
  StatusBadge,
  TableShell,
} from "@/components/dashboard/DashboardPrimitives";
import { useProduct } from "@/hooks/useProducts";
import { formatCurrency, formatDate, cn } from "@/lib/utils";

// Common fashion color mapping for visual swatches
const COLOR_MAP: Record<string, string> = {
  black: "#000000",
  white: "#FFFFFF",
  red: "#EF4444",
  blue: "#3B82F6",
  navy: "#1E3A8A",
  "navy blue": "#1E3A8A",
  green: "#10B981",
  "emerald green": "#059669",
  emerald: "#059669",
  olive: "#84CC16",
  yellow: "#FBBF24",
  gold: "#D97706",
  amber: "#F59E0B",
  orange: "#F97316",
  purple: "#8B5CF6",
  burgundy: "#800020",
  wine: "#722F37",
  pink: "#EC4899",
  rose: "#F43F5E",
  brown: "#78350F",
  beige: "#F5F5DC",
  nude: "#E8BEAC",
  grey: "#6B7280",
  gray: "#6B7280",
  silver: "#9CA3AF",
  teal: "#14B8A6",
  turquoise: "#06B6D4",
};

function getColorStyle(colorName?: string): string | undefined {
  if (!colorName) return undefined;
  const lower = colorName.trim().toLowerCase();
  if (lower.startsWith("#") || lower.startsWith("rgb")) return lower;
  return COLOR_MAP[lower];
}

type VariantFilterType = "all" | "in_stock" | "low_stock" | "out_of_stock";

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();
  const product = useProduct(params.id);
  const [filter, setFilter] = useState<VariantFilterType>("all");

  const variants = useMemo(
    () => product.data?.variants || [],
    [product.data?.variants],
  );
  const lowStockThreshold = product.data?.lowStockThreshold ?? 5;

  const stockStats = useMemo(() => {
    let totalStock = 0;
    let totalSold = 0;
    let inStockCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    variants.forEach((v) => {
      totalStock += v.quantity || 0;
      totalSold += v.sold || 0;
      if (v.quantity <= 0) {
        outOfStockCount++;
      } else if (v.quantity <= lowStockThreshold) {
        lowStockCount++;
      } else {
        inStockCount++;
      }
    });

    return {
      totalStock,
      totalSold,
      inStockCount,
      lowStockCount,
      outOfStockCount,
      totalVariants: variants.length,
    };
  }, [variants, lowStockThreshold]);

  const filteredVariants = useMemo(() => {
    if (filter === "in_stock") {
      return variants.filter((v) => v.quantity > lowStockThreshold);
    }
    if (filter === "low_stock") {
      return variants.filter(
        (v) => v.quantity > 0 && v.quantity <= lowStockThreshold,
      );
    }
    if (filter === "out_of_stock") {
      return variants.filter((v) => v.quantity <= 0);
    }
    return variants;
  }, [variants, filter, lowStockThreshold]);

  if (product.isLoading)
    return <p className="text-sm text-gray-500">Loading product...</p>;
  if (!product.data) {
    return (
      <EmptyState
        title="Product not found"
        description="This product may have been deleted or belongs to another vendor account."
        href="/dashboard/products"
        actionLabel="Back to products"
      />
    );
  }

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-4">
        <Link
          href="/dashboard/products"
          className="inline-flex items-center text-sm font-medium text-gray-500 hover:text-gray-900"
        >
          <ArrowLeft className="mr-2 size-4" />
          Back to products
        </Link>
      </div>
      <PageHeader
        title={product.data.name}
        description={`Category: ${product.data.category || "Uncategorized"} · Last updated: ${formatDate(product.data.updatedAt)}`}
        action={
          <Link
            href={`/dashboard/products/${product.data._id}/edit`}
            className="inline-flex h-9 items-center gap-2 rounded-md bg-brand-700 px-3 text-sm font-medium text-white hover:bg-brand-800"
          >
            <Edit className="size-4 text-white" />
            <span className="text-white">Edit Product</span>
          </Link>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
        <section className="space-y-6 min-w-0">
          <div className="rounded-lg border border-gray-100 bg-white p-4 sm:p-5 shadow-card">
            {/* Header: Title, Total Stats & Health Overview */}
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-gray-950">
                    Variants
                  </h2>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                    {variants.length}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-gray-500">
                  Total inventory:{" "}
                  <span className="font-semibold text-gray-800">
                    {stockStats.totalStock} units
                  </span>
                  {stockStats.totalSold > 0 && (
                    <>
                      {" "}
                      ·{" "}
                      <span className="font-semibold text-gray-800">
                        {stockStats.totalSold} sold
                      </span>
                    </>
                  )}
                </p>
              </div>

              {/* Health Overview Badges */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {stockStats.outOfStockCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-0.5 font-medium text-red-700 border border-red-200">
                    <XCircle className="size-3 text-red-500" />
                    {stockStats.outOfStockCount} out of stock
                  </span>
                )}
                {stockStats.lowStockCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800 border border-amber-200">
                    <AlertTriangle className="size-3 text-amber-600" />
                    {stockStats.lowStockCount} low stock
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="size-3 text-emerald-600" />
                  {stockStats.inStockCount} in stock
                </span>
              </div>
            </div>

            {/* Quick Filter Toggle (Surfaced when > 4 variants) */}
            {variants.length > 4 && (
              <div className="mb-4 flex flex-wrap gap-1.5 border-b border-gray-100 pb-3">
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                    filter === "all"
                      ? "bg-gray-900 text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200 hover:text-gray-900",
                  )}
                >
                  All ({stockStats.totalVariants})
                </button>
                <button
                  type="button"
                  onClick={() => setFilter("in_stock")}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                    filter === "in_stock"
                      ? "bg-emerald-700 text-white"
                      : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100",
                  )}
                >
                  In Stock ({stockStats.inStockCount})
                </button>
                {stockStats.lowStockCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilter("low_stock")}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                      filter === "low_stock"
                        ? "bg-amber-700 text-white"
                        : "bg-amber-50 text-amber-800 hover:bg-amber-100",
                    )}
                  >
                    Low Stock ({stockStats.lowStockCount})
                  </button>
                )}
                {stockStats.outOfStockCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilter("out_of_stock")}
                    className={cn(
                      "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                      filter === "out_of_stock"
                        ? "bg-red-700 text-white"
                        : "bg-red-50 text-red-700 hover:bg-red-100",
                    )}
                  >
                    Sold Out ({stockStats.outOfStockCount})
                  </button>
                )}
              </div>
            )}

            {/* Mobile View: High-UX Inventory Cards */}
            <div className="md:hidden space-y-3">
              {filteredVariants.length === 0 ? (
                <div className="rounded-lg border border-dashed border-gray-200 p-6 text-center text-xs text-gray-500">
                  <p>No variants match the selected filter.</p>
                  <button
                    type="button"
                    onClick={() => setFilter("all")}
                    className="mt-2 font-semibold text-brand-700 hover:underline cursor-pointer"
                  >
                    Show all variants
                  </button>
                </div>
              ) : (
                filteredVariants.map((variant, index) => {
                  const isOutOfStock = variant.quantity <= 0;
                  const isLowStock =
                    !isOutOfStock && variant.quantity <= lowStockThreshold;
                  const colorHex = getColorStyle(variant.color);

                  return (
                    <div
                      key={variant._id || `${variant.label}-${index}`}
                      className={cn(
                        "rounded-xl border p-3.5 transition-shadow shadow-2xs space-y-3",
                        isOutOfStock
                          ? "border-red-200/80 bg-red-50/15"
                          : isLowStock
                            ? "border-amber-200 bg-amber-50/20"
                            : "border-gray-200/90 bg-white",
                      )}
                    >
                      {/* Top Row: Label, SKU & Stock Status Badge */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-sm text-gray-950 break-words">
                              {variant.label}
                            </span>
                            {variant.sku && (
                              <span
                                className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[10px] text-gray-600 border border-gray-200/70"
                                title={`SKU: ${variant.sku}`}
                              >
                                <Tag className="size-2.5 text-gray-400" />
                                {variant.sku}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Status Badge */}
                        <div className="shrink-0">
                          {isOutOfStock ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 border border-red-200">
                              <XCircle className="size-3 text-red-500" />
                              Sold Out
                            </span>
                          ) : isLowStock ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
                              <AlertTriangle className="size-3 text-amber-600" />
                              {variant.quantity} left
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="size-3 text-emerald-600" />
                              In Stock
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Attribute Chips (Size, Color, Length, Fit, Sleeve, Custom) */}
                      {(variant.size ||
                        variant.color ||
                        variant.length ||
                        variant.fit ||
                        variant.sleeve ||
                        variant.custom) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {variant.size && (
                            <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
                              Size: {variant.size}
                            </span>
                          )}
                          {variant.color && (
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
                              {colorHex ? (
                                <span
                                  className="size-2.5 rounded-full border border-gray-300 shadow-2xs shrink-0"
                                  style={{ backgroundColor: colorHex }}
                                />
                              ) : (
                                <span className="size-2 rounded-full bg-gray-400 shrink-0" />
                              )}
                              {variant.color}
                            </span>
                          )}
                          {variant.length && (
                            <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
                              Length: {variant.length}
                            </span>
                          )}
                          {variant.fit && (
                            <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
                              Fit: {variant.fit}
                            </span>
                          )}
                          {variant.sleeve && (
                            <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">
                              Sleeve: {variant.sleeve}
                            </span>
                          )}
                          {variant.custom && (
                            <span className="inline-flex items-center rounded-md bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
                              {variant.custom}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Bottom Metrics Bar */}
                      <div className="grid grid-cols-3 gap-2 rounded-lg bg-gray-50/80 p-2.5 border border-gray-100 text-center">
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                            Price
                          </p>
                          <p className="mt-0.5 text-sm font-bold text-gray-900">
                            {formatCurrency(variant.price)}
                          </p>
                        </div>
                        <div className="border-x border-gray-200/60">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                            Available
                          </p>
                          <p
                            className={cn(
                              "mt-0.5 text-sm font-bold",
                              isOutOfStock
                                ? "text-red-600"
                                : isLowStock
                                  ? "text-amber-700"
                                  : "text-gray-900",
                            )}
                          >
                            {variant.quantity}{" "}
                            <span className="text-[11px] font-normal text-gray-500">
                              units
                            </span>
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
                            Sold
                          </p>
                          <p className="mt-0.5 text-sm font-semibold text-gray-700">
                            {variant.sold || 0}{" "}
                            <span className="text-[11px] font-normal text-gray-500">
                              units
                            </span>
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block">
              <TableShell>
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-4 py-3">Label & SKU</th>
                      <th className="px-4 py-3">Attributes</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Price</th>
                      <th className="px-4 py-3">Stock</th>
                      <th className="px-4 py-3">Sold</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredVariants.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-4 py-8 text-center text-sm text-gray-500"
                        >
                          No variants match the selected filter.{" "}
                          <button
                            type="button"
                            onClick={() => setFilter("all")}
                            className="font-semibold text-brand-700 hover:underline cursor-pointer"
                          >
                            Show all
                          </button>
                        </td>
                      </tr>
                    ) : (
                      filteredVariants.map((variant, index) => {
                        const isOutOfStock = variant.quantity <= 0;
                        const isLowStock =
                          !isOutOfStock &&
                          variant.quantity <= lowStockThreshold;
                        const colorHex = getColorStyle(variant.color);

                        return (
                          <tr
                            key={variant._id || `${variant.label}-${index}`}
                            className={cn(
                              "hover:bg-gray-50/60 transition-colors",
                              isOutOfStock && "bg-red-50/10 text-gray-400",
                            )}
                          >
                            <td className="px-4 py-3 font-medium text-gray-950">
                              <div className="flex flex-col gap-0.5">
                                <span
                                  className={cn(
                                    isOutOfStock && "text-gray-500",
                                  )}
                                >
                                  {variant.label}
                                </span>
                                {variant.sku && (
                                  <span className="inline-flex items-center gap-1 font-mono text-[10px] text-gray-500">
                                    <Tag className="size-2.5 text-gray-400" />
                                    {variant.sku}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                {variant.size && (
                                  <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                                    {variant.size}
                                  </span>
                                )}
                                {variant.color && (
                                  <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                                    {colorHex ? (
                                      <span
                                        className="size-2 rounded-full border border-gray-300"
                                        style={{ backgroundColor: colorHex }}
                                      />
                                    ) : (
                                      <span className="size-1.5 rounded-full bg-gray-400" />
                                    )}
                                    {variant.color}
                                  </span>
                                )}
                                {variant.length && (
                                  <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                                    {variant.length}
                                  </span>
                                )}
                                {variant.fit && (
                                  <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                                    {variant.fit}
                                  </span>
                                )}
                                {variant.sleeve && (
                                  <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                                    {variant.sleeve}
                                  </span>
                                )}
                                {!variant.size &&
                                  !variant.color &&
                                  !variant.length &&
                                  !variant.fit &&
                                  !variant.sleeve && (
                                    <span className="text-gray-400">—</span>
                                  )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {isOutOfStock ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 border border-red-200">
                                  <XCircle className="size-3 text-red-500" />
                                  Sold Out
                                </span>
                              ) : isLowStock ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 border border-amber-200">
                                  <AlertTriangle className="size-3 text-amber-600" />
                                  Low Stock
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 border border-emerald-200">
                                  <CheckCircle2 className="size-3 text-emerald-600" />
                                  In Stock
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 font-medium text-gray-950">
                              {formatCurrency(variant.price)}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={cn(
                                  "font-semibold",
                                  isOutOfStock
                                    ? "text-red-600"
                                    : isLowStock
                                      ? "text-amber-700"
                                      : "text-gray-900",
                                )}
                              >
                                {variant.quantity}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-gray-500">
                              {variant.sold || 0}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </TableShell>
            </div>
          </div>

          {product.data.images.length > 0 && (
            <div className="rounded-lg border border-gray-100 bg-white p-5 shadow-card">
              <h2 className="mb-4 text-base font-semibold text-gray-950">
                Images
              </h2>
              <div className="flex flex-wrap gap-4">
                {product.data.images.map((img) => (
                  <img
                    key={img.publicId}
                    src={img.url}
                    alt={product.data.name}
                    className="h-32 w-32 rounded-md object-cover border border-gray-200"
                  />
                ))}
              </div>
            </div>
          )}
        </section>

        <aside className="space-y-6 h-fit">
          <div className="rounded-lg border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-4 text-base font-semibold text-gray-950">
              Details
            </h2>
            <div className="space-y-4">
              <Info
                label="Status"
                value={<StatusBadge value={product.data.status} />}
              />
              <Info
                label="Base Price"
                value={formatCurrency(product.data.basePrice)}
              />
              <Info
                label="Tags"
                value={
                  product.data.tags && product.data.tags.length > 0 ? (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {product.data.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-600"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  ) : (
                    "No tags"
                  )
                }
              />
              <Info
                label="Low Stock Alert"
                value={`${product.data.lowStockThreshold} units`}
              />
            </div>
          </div>

          <div className="rounded-lg border border-gray-100 bg-white p-5 shadow-card">
            <h2 className="mb-2 text-base font-semibold text-gray-950">
              Description
            </h2>
            <p className="text-sm text-gray-600 whitespace-pre-wrap">
              {product.data.description || "No description provided."}
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs uppercase text-gray-500">{label}</p>
      <div className="mt-1 text-sm font-medium text-gray-950">{value}</div>
    </div>
  );
}
