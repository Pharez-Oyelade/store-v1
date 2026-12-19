"use client";

import { useMemo, useState } from "react";
import type React from "react";
import { useRouter } from "next/navigation";
import {
  MapPin,
  Plus,
  Save,
  Trash2,
  UserPlus,
  Users,
  WifiOff,
} from "lucide-react";
import Button from "@/components/custom/Button";
import Input from "@/components/ui/Input";
import {
  FieldLabel,
  NativeSelect,
  TextArea,
} from "@/components/dashboard/DashboardPrimitives";
import { useCreateOrder } from "@/hooks/useOrders";
import { useProducts } from "@/hooks/useProducts";
import { useCustomers } from "@/hooks/useCustomers";
import { useOfflineMutation } from "@/hooks/useOfflineMutation";
import { generateLocalId } from "@/lib/offline/outbox";
import { formatCurrency } from "@/lib/utils";
import { OrderSource, ProductStatus, type Product, type Order } from "@/types";
import PostCreationInvoiceModal from "@/components/dashboard/PostCreationInvoiceModal";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";
import toast from "react-hot-toast";

interface OrderItemDraft {
  productId: string;
  productName: string;
  variantLabel: string;
  price: number | "";
  quantity: number | "";
}

const blankItem: OrderItemDraft = {
  productId: "",
  productName: "",
  variantLabel: "",
  price: "",
  quantity: 1,
};

export default function OrderForm() {
  const router = useRouter();
  const createOrder = useCreateOrder();
  const products = useProducts({
    page: 1,
    limit: 100,
    status: ProductStatus.Active,
  });
  const customers = useCustomers({ page: 1, limit: 200 });
  const [createdOrder, setCreatedOrder] = useState<Order | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [deliveryStreet, setDeliveryStreet] = useState("");
  const [deliveryCity, setDeliveryCity] = useState("");
  const [deliveryState, setDeliveryState] = useState("");
  const [deliveryFee, setDeliveryFee] = useState<number | "">("");
  const [depositPaid, setDepositPaid] = useState<number | "">("");
  const [source, setSource] = useState<OrderSource>(OrderSource.DM);
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<OrderItemDraft[]>([blankItem]);

  const productList = products.data?.products ?? [];
  const customerList = customers.data?.customers ?? [];
  const isExistingCustomer = selectedCustomerId !== "";

  const itemsSubtotal = useMemo(
    () =>
      items.reduce(
        (sum, item) =>
          sum + (Number(item.price) || 0) * (Number(item.quantity) || 0),
        0,
      ),
    [items],
  );
  const parsedDeliveryFee = Number(deliveryFee) || 0;
  const total = itemsSubtotal + parsedDeliveryFee;
  const balance = Math.max(0, total - (Number(depositPaid) || 0));

  const isDirty = Boolean(
    !createdOrder &&
      (customerName.trim() ||
        customerPhone.trim() ||
        notes.trim() ||
        items.some((i) => i.productId || i.productName.trim())),
  );
  useUnsavedChanges(isDirty);

  function getCumulativeUsedQty(
    productId: string,
    variantLabel: string,
    excludeIndex?: number,
  ) {
    if (!productId) return 0;
    return items.reduce((sum, item, idx) => {
      if (idx === excludeIndex) return sum;
      if (item.productId === productId && item.variantLabel === variantLabel) {
        return sum + (Number(item.quantity) || 0);
      }
      return sum;
    }, 0);
  }

  function handleCustomerSelect(customerId: string) {
    setSelectedCustomerId(customerId);
    if (customerId === "") {
      // "New customer" selected — clear all fields for manual entry
      setCustomerName("");
      setCustomerPhone("");
      setCustomerEmail("");
      setDeliveryStreet("");
      setDeliveryCity("");
      setDeliveryState("");
      return;
    }
    const customer = customerList.find((c) => c._id === customerId);
    if (customer) {
      setCustomerName(customer.name);
      setCustomerPhone(customer.phone);
      setCustomerEmail(customer.email ?? "");
      setDeliveryStreet(customer.deliveryAddress?.street || "");
      setDeliveryCity(customer.deliveryAddress?.city || "");
      setDeliveryState(customer.deliveryAddress?.state || "");
    }
  }

  function updateItem(index: number, next: Partial<OrderItemDraft>) {
    setItems((current) =>
      current.map((item, i) => (i === index ? { ...item, ...next } : item)),
    );
  }

  function selectProduct(index: number, productId: string) {
    const product = productList.find((item) => item._id === productId);
    if (!product) {
      updateItem(index, {
        productId: "",
        productName: "",
        variantLabel: "",
        price: "",
      });
      return;
    }
    const variant =
      product.variants.find((v) => v.quantity > 0) || product.variants[0];
    const remainingStock =
      variant?.quantity !== undefined
        ? Math.max(
            0,
            variant.quantity -
              getCumulativeUsedQty(product._id, variant.label, index),
          )
        : undefined;
    const currentQty = Number(items[index]?.quantity) || 1;
    const newQty =
      remainingStock !== undefined && remainingStock > 0
        ? Math.min(currentQty, remainingStock)
        : remainingStock === 0
          ? 0
          : currentQty;
    updateItem(index, {
      productId: product._id,
      productName: product.name,
      variantLabel: variant?.label ?? "",
      price: variant?.price ?? product.basePrice,
      quantity: newQty,
    });
  }

  function selectVariant(
    index: number,
    product: Product | undefined,
    variantLabel: string,
  ) {
    const variant = product?.variants.find(
      (item) => item.label === variantLabel,
    );
    const remainingStock =
      product && variant?.quantity !== undefined
        ? Math.max(
            0,
            variant.quantity -
              getCumulativeUsedQty(product._id, variant.label, index),
          )
        : variant?.quantity;
    const currentQty = Number(items[index]?.quantity) || 1;
    const newQty =
      remainingStock !== undefined && remainingStock > 0
        ? Math.min(currentQty, remainingStock)
        : remainingStock === 0
          ? 0
          : currentQty;
    updateItem(index, {
      variantLabel,
      price: variant?.price ?? 0,
      quantity: newQty,
    });
  }

  const { handleOfflineSave, isOnline } = useOfflineMutation({
    entityType: "order",
    endpoint: "/orders",
    description: `Order for ${customerName || "Customer"} (${items.length} items)`,
    queryKeyToUpdate: ["orders"],
    getOptimisticRecord: (tempId, payload) => ({
      _id: tempId,
      id: tempId,
      ...payload,
      customerSnapshot: {
        name: customerName,
        phone: customerPhone,
        email: customerEmail,
      },
      deliveryAddress:
        deliveryStreet.trim() || deliveryCity.trim() || deliveryState.trim()
          ? {
              street: deliveryStreet.trim(),
              city: deliveryCity.trim(),
              state: deliveryState.trim(),
            }
          : undefined,
      deliveryFee: parsedDeliveryFee,
      totalAmount: total,
      balanceOwed: balance,
      status: "pending",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      isPendingSync: true,
    }),
  });

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const parsedDeposit = Number(depositPaid) || 0;
    if (parsedDeposit > total) {
      toast.error(
        `Deposit (${formatCurrency(parsedDeposit)}) cannot exceed order total (${formatCurrency(total)})`,
      );
      return;
    }

    // Validate cumulative stock per product+variant across all rows
    const requestedTotals = new Map<
      string,
      { qty: number; available: number; label: string }
    >();
    for (const item of items) {
      const qty = Number(item.quantity) || 0;
      if (qty <= 0) {
        toast.error(
          `Quantity for "${item.productName || "item"}" must be at least 1`,
        );
        return;
      }
      if (!item.productId) continue;
      const prod = productList.find((p) => p._id === item.productId);
      const resolvedVariant =
        prod?.variants.find((v) => v.label === item.variantLabel) ||
        prod?.variants?.[0];
      if (resolvedVariant && typeof resolvedVariant.quantity === "number") {
        const key = `${item.productId}:${resolvedVariant.label}`;
        const prev = requestedTotals.get(key) || {
          qty: 0,
          available: resolvedVariant.quantity,
          label: `${prod?.name || item.productName} (${resolvedVariant.label})`,
        };
        prev.qty += qty;
        requestedTotals.set(key, prev);
      }
    }

    for (const entry of requestedTotals.values()) {
      if (entry.available <= 0) {
        toast.error(`${entry.label} is out of stock.`);
        return;
      }
      if (entry.qty > entry.available) {
        toast.error(
          `Only ${entry.available} in stock for ${entry.label} (requested ${entry.qty}).`,
        );
        return;
      }
    }

    const hasDelivery = Boolean(
      deliveryStreet.trim() || deliveryCity.trim() || deliveryState.trim(),
    );
    const orderPayload = {
      customerName,
      customerPhone,
      customerEmail,
      depositPaid: parsedDeposit,
      deliveryFee: parsedDeliveryFee,
      deliveryAddress: hasDelivery
        ? {
            street: deliveryStreet.trim(),
            city: deliveryCity.trim(),
            state: deliveryState.trim(),
          }
        : undefined,
      source,
      notes,
      items: items.map((item) => {
        const prod = productList.find((p) => p._id === item.productId);
        const resolvedVariant =
          prod?.variants.find((v) => v.label === item.variantLabel) ||
          prod?.variants?.[0];
        const resolvedVariantLabel =
          item.variantLabel || resolvedVariant?.label || "";
        return {
          ...item,
          variantLabel: resolvedVariantLabel,
          price: Number(item.price) || 0,
          quantity: Number(item.quantity) || 1,
        };
      }),
    };

    if (!navigator.onLine || !isOnline) {
      await handleOfflineSave(generateLocalId("temp_order"), orderPayload);
      router.push("/dashboard/orders");
      return;
    }

    try {
      const res = await createOrder.mutateAsync(orderPayload);
      if (res && (res as any)._id) {
        setCreatedOrder(res as any);
      } else {
        router.push("/dashboard/orders");
      }
    } catch {
      // If network failed during the request, fallback seamlessly to offline queue
      if (!navigator.onLine) {
        await handleOfflineSave(generateLocalId("temp_order"), orderPayload);
        router.push("/dashboard/orders");
      }
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="grid gap-6 xl:grid-cols-[1.5fr_1fr] items-start"
    >
      <section className="space-y-5 rounded-lg border border-gray-100 bg-white p-5 shadow-card">
        {/* ── Customer selector ──────────────────────────────────── */}
        <div className="space-y-1.5">
          <FieldLabel>Customer</FieldLabel>
          <div className="relative">
            <div className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
              {isExistingCustomer ? (
                <Users className="size-4" />
              ) : (
                <UserPlus className="size-4" />
              )}
            </div>
            <NativeSelect
              value={selectedCustomerId}
              onChange={(event) => handleCustomerSelect(event.target.value)}
              className="pl-10"
            >
              <option value="">＋ New customer</option>
              {customerList.length > 0 && (
                <optgroup label="Existing customers">
                  {customerList.map((customer) => (
                    <option key={customer._id} value={customer._id}>
                      {customer.name} - {customer.phone}
                    </option>
                  ))}
                </optgroup>
              )}
            </NativeSelect>
          </div>
          {isExistingCustomer && (
            <p className="text-xs text-brand-600">Customer details filled</p>
          )}
        </div>

        {/* ── Customer details ───────────────────────────────────── */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Customer name"
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
            required
            readOnly={isExistingCustomer}
            className={
              isExistingCustomer ? "bg-gray-50 cursor-not-allowed" : ""
            }
          />
          <Input
            label="Phone / WhatsApp"
            value={customerPhone}
            onChange={(event) => setCustomerPhone(event.target.value)}
            required
            readOnly={isExistingCustomer}
            className={
              isExistingCustomer ? "bg-gray-50 cursor-not-allowed" : ""
            }
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Email"
            type="email"
            value={customerEmail}
            onChange={(event) => setCustomerEmail(event.target.value)}
            readOnly={isExistingCustomer}
            className={
              isExistingCustomer ? "bg-gray-50 cursor-not-allowed" : ""
            }
          />
          <div className="space-y-1.5">
            <FieldLabel>Source</FieldLabel>
            <NativeSelect
              value={source}
              onChange={(event) => setSource(event.target.value as OrderSource)}
            >
              <option value={OrderSource.DM}>Instagram DM</option>
              <option value={OrderSource.Call}>Call</option>
              <option value={OrderSource.WalkIn}>Walk-in</option>
              <option value={OrderSource.Storefront}>Storefront</option>
              <option value={OrderSource.WhatsApp}>WhatsApp</option>
            </NativeSelect>
          </div>
        </div>

        {/* ── Delivery details (Optional) ────────────────────────── */}
        <div className="border-t border-gray-100 pt-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
              <MapPin className="size-4 text-brand-600" />
              <span>Delivery Information</span>
            </h3>
            <span className="text-xs text-gray-400">
              Optional for pickup / walk-in
            </span>
          </div>
          <Input
            label="Street address"
            placeholder="e.g. 14 Admiralty Way, Lekki Phase 1"
            value={deliveryStreet}
            onChange={(event) => setDeliveryStreet(event.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="City / Town"
              placeholder="e.g. Lekki"
              value={deliveryCity}
              onChange={(event) => setDeliveryCity(event.target.value)}
            />
            <Input
              label="State"
              placeholder="e.g. Lagos"
              value={deliveryState}
              onChange={(event) => setDeliveryState(event.target.value)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <FieldLabel>Notes</FieldLabel>
          <TextArea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Delivery details, measurements, fabric notes..."
          />
        </div>

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-gray-950">
                Order items
              </h2>
              <p className="text-sm text-gray-500">
                Select products so stock can deplete when confirmed.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="small"
              leftIcon={<Plus className="size-4" />}
              onClick={() =>
                setItems((current) => [...current, { ...blankItem }])
              }
            >
              Add
            </Button>
          </div>

          {items.map((item, index) => {
            const product = productList.find(
              (entry) => entry._id === item.productId,
            );
            const selectedVariant =
              product?.variants.find((v) => v.label === item.variantLabel) ||
              product?.variants?.[0];
            const rawStock = selectedVariant?.quantity;
            const usedElsewhere =
              product && selectedVariant
                ? getCumulativeUsedQty(product._id, selectedVariant.label, index)
                : 0;
            const maxStock =
              rawStock !== undefined
                ? Math.max(0, rawStock - usedElsewhere)
                : undefined;
            return (
              <div
                key={index}
                className="rounded-lg border border-gray-100 bg-gray-50 p-3"
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-medium text-gray-700">
                    Item {index + 1}
                  </span>
                  {items.length > 1 && (
                    <button
                      type="button"
                      className="text-error-600"
                      onClick={() =>
                        setItems((current) =>
                          current.filter((_, i) => i !== index),
                        )
                      }
                      aria-label="Remove item"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
                <div className="grid gap-3">
                  <div className="space-y-1.5">
                    <FieldLabel>Product</FieldLabel>
                    <NativeSelect
                      value={item.productId}
                      onChange={(event) =>
                        selectProduct(index, event.target.value)
                      }
                    >
                      <option value="">Custom item</option>
                      {productList.map((product) => (
                        <option key={product._id} value={product._id}>
                          {product.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  {!item.productId && (
                    <Input
                      label="Custom item name"
                      value={item.productName}
                      onChange={(event) =>
                        updateItem(index, { productName: event.target.value })
                      }
                      required
                    />
                  )}
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <FieldLabel>Variant</FieldLabel>
                      {product ? (
                        <NativeSelect
                          value={
                            item.variantLabel || selectedVariant?.label || ""
                          }
                          onChange={(event) =>
                            selectVariant(index, product, event.target.value)
                          }
                        >
                          {product.variants.map((variant) => (
                            <option
                              key={variant.label}
                              value={variant.label}
                              disabled={variant.quantity <= 0}
                            >
                              {variant.label} ·{" "}
                              {variant.quantity <= 0
                                ? "Out of stock"
                                : `${variant.quantity} left`}
                            </option>
                          ))}
                        </NativeSelect>
                      ) : (
                        <Input
                          value={item.variantLabel}
                          onChange={(event) =>
                            updateItem(index, {
                              variantLabel: event.target.value,
                            })
                          }
                          required
                        />
                      )}
                    </div>
                    <Input
                      label="Price"
                      type="number"
                      min={0}
                      placeholder="0"
                      value={item.price}
                      onChange={(event) =>
                        updateItem(index, {
                          price:
                            event.target.value === ""
                              ? ""
                              : Number(event.target.value),
                        })
                      }
                      required
                    />
                    <Input
                      label={
                        maxStock !== undefined ? `Qty (max ${maxStock})` : "Qty"
                      }
                      type="number"
                      min={1}
                      max={maxStock !== undefined ? maxStock : undefined}
                      disabled={maxStock === 0}
                      placeholder={maxStock === 0 ? "0" : "1"}
                      value={item.quantity}
                      onChange={(event) => {
                        const val =
                          event.target.value === ""
                            ? ""
                            : Number(event.target.value);
                        if (
                          val !== "" &&
                          maxStock !== undefined &&
                          val > maxStock
                        ) {
                          updateItem(index, { quantity: maxStock });
                        } else {
                          updateItem(index, {
                            quantity: val,
                          });
                        }
                      }}
                      required
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <aside className="space-y-4 rounded-lg border border-gray-100 bg-white p-5 shadow-card">
        <h2 className="text-base font-semibold text-gray-950">
          Payment & Pricing
        </h2>
        <Input
          label="Delivery fee (optional)"
          type="number"
          min={0}
          placeholder="0"
          value={deliveryFee}
          onChange={(event) =>
            setDeliveryFee(
              event.target.value === "" ? "" : Number(event.target.value),
            )
          }
        />
        <Input
          label="Deposit paid"
          type="number"
          min={0}
          max={total > 0 ? total : undefined}
          placeholder="0"
          value={depositPaid}
          onChange={(event) =>
            setDepositPaid(
              event.target.value === "" ? "" : Number(event.target.value),
            )
          }
          error={
            Number(depositPaid) > total
              ? `Cannot exceed total (${formatCurrency(total)})`
              : undefined
          }
        />

        <div className="space-y-2.5 rounded-lg bg-gray-50 p-4 text-sm">
          <div className="flex justify-between">
            <span className="text-gray-500">Items Subtotal</span>
            <span className="font-medium text-gray-950">
              {formatCurrency(itemsSubtotal)}
            </span>
          </div>
          {parsedDeliveryFee > 0 && (
            <div className="flex justify-between">
              <span className="text-gray-500">Delivery Fee</span>
              <span className="font-medium text-gray-950">
                +{formatCurrency(parsedDeliveryFee)}
              </span>
            </div>
          )}
          <div className="flex justify-between border-t border-gray-200/60 pt-2">
            <span className="font-medium text-gray-700">Total</span>
            <span className="font-semibold text-gray-950">
              {formatCurrency(total)}
            </span>
          </div>
          {Number(depositPaid) > 0 && (
            <div className="flex justify-between">
              <span className="text-gray-500">Deposit Paid</span>
              <span className="text-gray-950">
                {formatCurrency(Number(depositPaid))}
              </span>
            </div>
          )}
          <div className="flex justify-between border-t border-gray-200/60 pt-2">
            <span className="font-medium text-gray-700">Balance Owed</span>
            <span className="font-semibold text-accent-700">
              {formatCurrency(balance)}
            </span>
          </div>
        </div>
        <Button
          type="submit"
          isLoading={createOrder.isPending}
          leftIcon={
            !isOnline ? (
              <WifiOff className="size-4" />
            ) : (
              <Save className="size-4" />
            )
          }
          className="w-full"
        >
          {!isOnline ? "Save Offline (Syncs Later)" : "Create order"}
        </Button>
      </aside>

      {createdOrder && (
        <PostCreationInvoiceModal
          isOpen={Boolean(createdOrder)}
          type="order"
          id={createdOrder._id}
          referenceNumber={
            createdOrder.orderNumber ||
            `#ORD-${createdOrder._id.slice(-6).toUpperCase()}`
          }
          customerName={createdOrder.customerSnapshot?.name || customerName}
          totalAmount={createdOrder.totalAmount || total}
          depositPaid={createdOrder.depositPaid || Number(depositPaid) || 0}
          balanceDue={
            createdOrder.balanceOwed !== undefined
              ? createdOrder.balanceOwed
              : Math.max(
                  0,
                  (createdOrder.totalAmount || total) -
                    (createdOrder.depositPaid || Number(depositPaid) || 0),
                )
          }
          onDismiss={() => router.push("/dashboard/orders")}
        />
      )}
    </form>
  );
}
