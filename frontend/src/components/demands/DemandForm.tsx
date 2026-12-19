"use client";

import React, { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useForm, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  UploadCloud,
  X,
  Sparkles,
  User,
  Users,
  UserPlus,
  CheckCircle2,
  Scissors,
  DollarSign,
  Calendar,
  Layers,
  Ruler,
  WifiOff,
  Loader2,
  ArrowRight,
  ArrowLeft,
} from "lucide-react";
import Input from "@/components/ui/Input";
import Button from "@/components/custom/Button";
import MeasurementsEditor from "./MeasurementsEditor";
import MaterialsBuilder from "./MaterialsBuilder";
import {
  useCreateCustomRequest,
  useUpdateCustomRequest,
} from "@/hooks/useCustomRequests";
import { useCustomers } from "@/hooks/useCustomers";
import { useTeamSummary } from "@/hooks/useTeam";
import { useAuthStore } from "@/store/authStore";
import { useOfflineMutation } from "@/hooks/useOfflineMutation";
import { generateLocalId } from "@/lib/offline/outbox";
import { compressImages } from "@/lib/imageCompression";
import type { CustomRequest, CustomRequestMaterial } from "@/types";
import toast from "react-hot-toast";
import PostCreationInvoiceModal from "@/components/dashboard/PostCreationInvoiceModal";
import { useUnsavedChanges } from "@/hooks/useUnsavedChanges";

const demandSchema = z.object({
  title: z
    .string()
    .min(2, "Title is required (e.g. Agbada Set in Navy Aso-Oke)"),
  customerName: z.string().min(2, "Customer name is required"),
  customerPhone: z.string().min(7, "Customer phone is required"),
  customerEmail: z.string().email("Invalid email").optional().or(z.literal("")),
  category: z.enum([
    "clothing",
    "accessories",
    "alteration",
    "repair",
    "other",
  ]),
  description: z.string().optional(),
  estimatedPrice: z.number().min(0),
  agreedPrice: z.number().min(0),
  depositPaid: z.number().min(0),
  deadline: z.string().optional(),
  source: z.enum(["dm", "call", "walk_in", "storefront", "referral"]),
  notes: z.string().optional(),
  assignedTailor: z.string().optional(),
});

type DemandFormSchema = z.infer<typeof demandSchema>;

interface DemandFormProps {
  initialData?: CustomRequest;
}

export default function DemandForm({ initialData }: DemandFormProps) {
  const router = useRouter();
  const vendor = useAuthStore((s) => s.vendor);
  const isTailor = Boolean(
    vendor?.user?.isTeamMember && vendor?.user?.role === "tailor",
  );
  const teamQuery = useTeamSummary({ enabled: !isTailor });
  const tailors = (teamQuery.data?.members || []).filter(
    (m) => m.role === "tailor" && m.isActive,
  );

  const defaultTailorId =
    typeof initialData?.assignedTailor === "object" &&
    initialData?.assignedTailor
      ? initialData.assignedTailor._id
      : (initialData?.assignedTailor as string) ||
        (isTailor ? vendor?.user?._id : "") ||
        "";

  const createMutation = useCreateCustomRequest();
  const updateMutation = useUpdateCustomRequest(initialData?._id || "");
  const customersQuery = useCustomers({ page: 1, limit: 200 });
  const customerList = customersQuery.data?.customers || [];

  const [createdDemand, setCreatedDemand] = useState<any | null>(null);

  const { handleOfflineSave, isOnline } = useOfflineMutation({
    entityType: "demand",
    endpoint: "/custom-requests",
    description: `Bespoke Demand for ${initialData?.title || "Customer"}`,
    queryKeyToUpdate: ["custom-requests"],
    getOptimisticRecord: (tempId, payload) => ({
      _id: tempId,
      id: tempId,
      title: payload.title || "Bespoke Garment",
      category: payload.category || "custom",
      description: payload.description || "",
      customerSnapshot: {
        name: payload.customerName || "Customer",
        phone: payload.customerPhone || "",
        email: payload.customerEmail || "",
      },
      status: "inquiry",
      estimatedPrice: Number(payload.estimatedPrice) || 0,
      agreedPrice: Number(payload.agreedPrice) || 0,
      depositPaid: Number(payload.depositPaid) || 0,
      balanceOwed: Math.max(
        0,
        (Number(payload.agreedPrice) || Number(payload.estimatedPrice) || 0) -
          (Number(payload.depositPaid) || 0),
      ),
      measurements: payload.measurements || {},
      materials: payload.materials || [],
      referenceImages: [],
      source: payload.source || "manual",
      notes: payload.notes || "",
      targetDate: payload.targetDate,
      isPendingSync: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
  });

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    (typeof initialData?.customer === "object"
      ? (initialData?.customer as any)?._id
      : initialData?.customer) || "",
  );
  const [autoFilledInfo, setAutoFilledInfo] = useState<{
    name: string;
    measurementsCount: number;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<
    "details" | "measurements" | "materials" | "pricing"
  >("details");

  // Controlled state for custom editors
  const [measurements, setMeasurements] = useState<Record<string, string>>(
    initialData?.measurements || {},
  );
  const [materials, setMaterials] = useState<CustomRequestMaterial[]>(
    initialData?.materials || [],
  );

  // Reference images
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const previewUrlsRef = useRef<string[]>([]);
  const [isCompressing, setIsCompressing] = useState(false);
  const [existingImages, setExistingImages] = useState(
    initialData?.referenceImages || [],
  );
  const [removeImageIds, setRemoveImageIds] = useState<string[]>([]);

  useEffect(() => {
    previewUrlsRef.current = previewUrls;
  }, [previewUrls]);

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((url) => {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      });
    };
  }, []);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors, isDirty },
  } = useForm<DemandFormSchema>({
    resolver: zodResolver(demandSchema),
    defaultValues: {
      title: initialData?.title || "",
      customerName: initialData?.customerSnapshot?.name || "",
      customerPhone: initialData?.customerSnapshot?.phone || "",
      customerEmail: initialData?.customerSnapshot?.email || "",
      category: initialData?.category || "clothing",
      description: initialData?.description || "",
      estimatedPrice: initialData?.estimatedPrice || 0,
      agreedPrice: initialData?.agreedPrice || 0,
      depositPaid: initialData?.depositPaid || 0,
      deadline: initialData?.deadline
        ? new Date(initialData.deadline).toISOString().split("T")[0]
        : "",
      source: (initialData?.source as any) || "dm",
      notes: initialData?.notes || "",
      assignedTailor: defaultTailorId,
    },
  });

  useUnsavedChanges(
    !createdDemand && (isDirty || selectedFiles.length > 0 || removeImageIds.length > 0),
  );

  const hasDetailsError = Boolean(
    errors.title ||
      errors.customerName ||
      errors.customerPhone ||
      errors.customerEmail ||
      errors.category ||
      errors.source ||
      errors.description,
  );
  const hasPricingError = Boolean(
    errors.estimatedPrice ||
      errors.agreedPrice ||
      errors.depositPaid ||
      errors.deadline ||
      errors.assignedTailor ||
      errors.notes,
  );

  const onInvalid = (formErrors: FieldErrors<DemandFormSchema>) => {
    const detailsFields: (keyof DemandFormSchema)[] = [
      "title",
      "customerName",
      "customerPhone",
      "customerEmail",
      "category",
      "source",
      "description",
    ];
    const pricingFields: (keyof DemandFormSchema)[] = [
      "estimatedPrice",
      "agreedPrice",
      "depositPaid",
      "deadline",
      "assignedTailor",
      "notes",
    ];

    if (detailsFields.some((f) => formErrors[f])) {
      setActiveTab("details");
    } else if (pricingFields.some((f) => formErrors[f])) {
      setActiveTab("pricing");
    }
    const firstMsg =
      Object.values(formErrors)[0]?.message ||
      "Please check the highlighted fields before submitting.";
    toast.error(String(firstMsg));
  };

  const handleCustomerSelect = (customerId: string) => {
    setSelectedCustomerId(customerId);
    if (customerId === "") {
      setValue("customerName", "");
      setValue("customerPhone", "");
      setValue("customerEmail", "");
      setAutoFilledInfo(null);
      return;
    }

    const found = customerList.find((c) => c._id === customerId);
    if (found) {
      setValue("customerName", found.name, { shouldValidate: true });
      setValue("customerPhone", found.phone, { shouldValidate: true });
      setValue("customerEmail", found.email || "");

      let count = 0;
      if (
        found.measurements &&
        typeof found.measurements === "object" &&
        Object.keys(found.measurements).length > 0
      ) {
        setMeasurements((prev) => ({
          ...found.measurements,
          ...prev,
        }));
        count = Object.keys(found.measurements).length;
      }

      setAutoFilledInfo({
        name: found.name,
        measurementsCount: count,
      });

      toast.success(
        `Auto-filled ${found.name}'s details${count > 0 ? ` & ${count} saved measurements` : ""}`,
      );
    }
  };

  const estimatedPriceWatch = watch("estimatedPrice");
  const agreedPriceWatch = watch("agreedPrice");
  const depositPaidWatch = watch("depositPaid");

  const calculatedBalance = Math.max(
    0,
    (Number(agreedPriceWatch) > 0
      ? Number(agreedPriceWatch)
      : Number(estimatedPriceWatch)) - (Number(depositPaidWatch) || 0),
  );

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    const files: File[] = Array.from(e.target.files);

    const oversized = files.filter((f: File) => f.size > 20 * 1024 * 1024);
    if (oversized.length > 0) {
      toast.error(
        "One or more images exceed the 20MB limit. Please choose smaller files.",
      );
      return;
    }

    const totalCount =
      existingImages.length + selectedFiles.length + files.length;
    if (totalCount > 5) {
      toast.error("Maximum 5 reference images allowed");
      return;
    }

    try {
      setIsCompressing(true);
      const optimizedFiles: File[] = await compressImages(files);
      setSelectedFiles((prev: File[]) => [...prev, ...optimizedFiles]);
      const newPreviews = optimizedFiles.map((file: File) =>
        URL.createObjectURL(file),
      );
      setPreviewUrls((prev: string[]) => [...prev, ...newPreviews]);
    } catch (err) {
      console.error("[DemandForm] Image compression failed:", err);
      setSelectedFiles((prev: File[]) => [...prev, ...files]);
      const newPreviews = files.map((file: File) => URL.createObjectURL(file));
      setPreviewUrls((prev: string[]) => [...prev, ...newPreviews]);
    } finally {
      setIsCompressing(false);
      e.target.value = "";
    }
  };

  const handleRemoveNewImage = (index: number) => {
    const url = previewUrls[index];
    if (url && url.startsWith("blob:")) {
      URL.revokeObjectURL(url);
    }
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
    setPreviewUrls((prev) => prev.filter((_, i) => i !== index));
  };

  const handleRemoveExistingImage = (publicId: string) => {
    setExistingImages((prev) =>
      prev.filter((img) => img.publicId !== publicId),
    );
    setRemoveImageIds((prev) => [...prev, publicId]);
  };

  const onSubmit = async (data: DemandFormSchema) => {
    if (isCompressing) {
      toast.error("Please wait while photos finish optimizing...");
      return;
    }

    const formData = new FormData();
    if (selectedCustomerId) {
      formData.append("customerId", selectedCustomerId);
    }
    formData.append("title", data.title);
    formData.append("customerName", data.customerName);
    formData.append("customerPhone", data.customerPhone);
    if (data.customerEmail)
      formData.append("customerEmail", data.customerEmail);
    formData.append("category", data.category);
    if (data.description) formData.append("description", data.description);
    formData.append("estimatedPrice", String(data.estimatedPrice));
    formData.append("agreedPrice", String(data.agreedPrice));
    formData.append("depositPaid", String(data.depositPaid));
    if (data.deadline) formData.append("deadline", data.deadline);
    formData.append("source", data.source);
    if (data.notes) formData.append("notes", data.notes);
    if (data.assignedTailor) {
      formData.append("assignedTailor", data.assignedTailor);
    } else if (initialData) {
      formData.append("assignedTailor", "unassigned");
    }

    // JSON encoded objects
    formData.append("measurements", JSON.stringify(measurements));
    formData.append("materials", JSON.stringify(materials));

    // Images (already compressed on selection — avoid double compression)
    selectedFiles.forEach((file) => {
      formData.append("images", file);
    });

    if (removeImageIds.length > 0) {
      formData.append("removeImageIds", JSON.stringify(removeImageIds));
    }

    if (initialData) {
      updateMutation.mutate(formData, {
        onSuccess: () => {
          router.push(`/dashboard/demands/${initialData._id}`);
        },
      });
    } else {
      const demandPayload = {
        title: data.title,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        customerEmail: data.customerEmail || "",
        category: data.category,
        description: data.description || "",
        estimatedPrice: data.estimatedPrice,
        agreedPrice: data.agreedPrice,
        depositPaid: data.depositPaid,
        deadline: data.deadline,
        source: data.source,
        notes: data.notes,
        assignedTailor: data.assignedTailor || null,
        measurements,
        materials,
      };

      const filePayloads = selectedFiles.map((file) => ({
        file,
        name: file.name,
      }));

      if (!navigator.onLine || !isOnline) {
        await handleOfflineSave(
          generateLocalId("temp_demand"),
          demandPayload,
          filePayloads.length > 0 ? filePayloads : undefined,
        );

        router.push("/dashboard/demands");
        return;
      }

      createMutation.mutate(formData, {
        onSuccess: (created: any) => {
          if (created && created._id) {
            setCreatedDemand(created);
          } else {
            router.push(`/dashboard/demands`);
          }
        },
        onError: async (err: any) => {
          if (!navigator.onLine) {
            await handleOfflineSave(
              generateLocalId("temp_demand"),
              demandPayload,
              filePayloads.length > 0 ? filePayloads : undefined,
            );
            router.push("/dashboard/demands");
          } else {
            toast.error(
              err?.message || "Failed to create demand. Please try again.",
            );
          }
        },
      });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  const isSubmitting = isPending || isCompressing;

  return (
    <form
      onSubmit={handleSubmit(onSubmit, onInvalid)}
      className="space-y-6 sm:space-y-8 max-w-5xl mx-auto pb-12"
    >
      {/* Navigation Tabs */}
      <div className="flex border-b border-gray-200 overflow-x-auto gap-1 sm:gap-2 pb-1 scroll-smooth [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={() => setActiveTab("details")}
          className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "details"
              ? "border-brand-700 text-brand-700"
              : "border-transparent text-gray-500 hover:text-gray-900"
          }`}
        >
          <Scissors size={15} />
          1. Design & Customer
          {hasDetailsError && (
            <span
              className="size-2 rounded-full bg-error-600"
              title="Has validation errors"
            />
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("measurements")}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "measurements"
              ? "border-brand-700 text-brand-700"
              : "border-transparent text-gray-500 hover:text-gray-900"
          }`}
        >
          <Ruler size={16} />
          2. Measurements ({Object.keys(measurements).length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("materials")}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "materials"
              ? "border-brand-700 text-brand-700"
              : "border-transparent text-gray-500 hover:text-gray-900"
          }`}
        >
          <Layers size={16} />
          3. Fabrics & Materials ({materials.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("pricing")}
          className={`flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap ${
            activeTab === "pricing"
              ? "border-brand-700 text-brand-700"
              : "border-transparent text-gray-500 hover:text-gray-900"
          }`}
        >
          <DollarSign size={16} />
          4. Pricing & Deadline
          {hasPricingError && (
            <span
              className="size-2 rounded-full bg-error-600"
              title="Has validation errors"
            />
          )}
        </button>
      </div>

      {/* TAB 1: DETAILS & CUSTOMER */}
      {activeTab === "details" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Customer Information Card */}
          <div className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <User size={18} className="text-brand-700" />
                Customer Information
              </h3>
              {selectedCustomerId && (
                <button
                  type="button"
                  onClick={() => handleCustomerSelect("")}
                  className="text-xs text-brand-700 hover:underline font-semibold"
                >
                  Clear / New Customer
                </button>
              )}
            </div>

            {/* Customer Dropdown Selection */}
            {!initialData && (
              <div className="space-y-1.5 p-4 rounded-xl bg-gray-50/80 border border-gray-200">
                <label className="block text-xs font-semibold uppercase tracking-wider text-gray-600">
                  Select Existing Customer or Create New
                </label>
                <div className="relative">
                  <div className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400">
                    {selectedCustomerId ? (
                      <Users className="size-4 text-brand-700" />
                    ) : (
                      <UserPlus className="size-4 text-gray-400" />
                    )}
                  </div>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => handleCustomerSelect(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 pl-10 pr-4 py-2.5 text-sm bg-white focus:border-brand-700 focus:outline-none shadow-xs"
                  >
                    <option value="">
                      ＋ Create New Customer (Enter details below)
                    </option>
                    {customerList.length > 0 && (
                      <optgroup label="Existing Customers">
                        {customerList.map((c) => {
                          const measCount =
                            c.measurements && typeof c.measurements === "object"
                              ? Object.keys(c.measurements).length
                              : 0;
                          return (
                            <option key={c._id} value={c._id}>
                              {c.name} — {c.phone}{" "}
                              {measCount > 0
                                ? `(${measCount} measurements saved)`
                                : ""}
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                  </select>
                </div>

                {autoFilledInfo && (
                  <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 px-3 py-2 rounded-lg font-medium border border-emerald-200 mt-2">
                    <CheckCircle2
                      size={15}
                      className="text-emerald-600 shrink-0"
                    />
                    <span>
                      Loaded <strong>{autoFilledInfo.name}</strong>.
                      {autoFilledInfo.measurementsCount > 0
                        ? ` Synced ${autoFilledInfo.measurementsCount} saved body measurements to Tab 2.`
                        : " Ready to record custom measurements."}
                    </span>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Customer Full Name"
                type="text"
                placeholder="e.g. Chioma Rowland"
                error={errors.customerName?.message}
                {...register("customerName")}
              />
              <Input
                label="WhatsApp / Phone Number"
                type="tel"
                placeholder="e.g. 08012345678"
                error={errors.customerPhone?.message}
                {...register("customerPhone")}
              />
              <Input
                label="Email (Optional)"
                type="email"
                placeholder="chioma@example.com"
                error={errors.customerEmail?.message}
                {...register("customerEmail")}
              />
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Demand Channel / Source
                </label>
                <select
                  {...register("source")}
                  className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm focus:border-brand-700 focus:outline-none"
                >
                  <option value="dm">Instagram / Social DM</option>
                  <option value="call">Phone Call / WhatsApp</option>
                  <option value="walk_in">Walk-in Client</option>
                  <option value="storefront">Online Storefront</option>
                  <option value="referral">Word of Mouth Referral</option>
                </select>
              </div>
            </div>
          </div>

          {/* Design Brief Card */}
          <div className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm space-y-4">
            <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
              <Scissors size={18} className="text-brand-700" />
              Design Brief & Style Details
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <Input
                  label="Outfit Title / Style Name"
                  type="text"
                  placeholder="e.g. 3-Piece Navy Senator with Gold Embroidery"
                  error={errors.title?.message}
                  {...register("title")}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Category
                </label>
                <select
                  {...register("category")}
                  className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm focus:border-brand-700 focus:outline-none"
                >
                  <option value="clothing">Clothing / Traditional</option>
                  <option value="accessories">Accessories</option>
                  <option value="alteration">Alteration / Adjustment</option>
                  <option value="repair">Repair</option>
                  <option value="other">Other Bespoke</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Detailed Design Notes & Customer Requests
              </label>
              <textarea
                rows={4}
                placeholder="Include specific instructions on collars, cuffs, embroidery patterns, lining, vents, etc."
                className="w-full rounded-xl border border-gray-200 p-4 text-sm text-gray-900 placeholder:text-gray-400 focus:border-brand-700 focus:outline-none"
                {...register("description")}
              />
            </div>

            {/* Inspiration / Reference Images */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Reference & Inspiration Photos (Max 5)
              </label>
              <div className="flex flex-wrap gap-3">
                {/* Existing Images */}
                {existingImages.map((img) => (
                  <div
                    key={img.publicId}
                    className="relative w-24 h-24 rounded-xl overflow-hidden border border-gray-200 group"
                  >
                    <img
                      src={img.url}
                      alt="Reference"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveExistingImage(img.publicId)}
                      className="absolute top-1 right-1 bg-red-600 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}

                {/* New Previews */}
                {previewUrls.map((url, i) => (
                  <div
                    key={i}
                    className="relative w-24 h-24 rounded-xl overflow-hidden border border-gray-200 group"
                  >
                    <img
                      src={url}
                      alt="Preview"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveNewImage(i)}
                      className="absolute top-1 right-1 bg-red-600 text-white p-1 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}

                {/* Compressing indicator */}
                {isCompressing && (
                  <div className="w-24 h-24 rounded-xl border border-dashed border-brand-300 bg-brand-50/70 flex flex-col items-center justify-center p-2 text-center animate-pulse">
                    <Loader2
                      size={20}
                      className="text-brand-600 animate-spin mb-1"
                    />
                    <span className="text-[10px] font-semibold text-brand-700">
                      Optimizing...
                    </span>
                  </div>
                )}

                {/* Upload Button */}
                {!isCompressing &&
                  existingImages.length + selectedFiles.length < 5 && (
                    <label className="w-24 h-24 rounded-xl border-2 border-dashed border-gray-300 hover:border-brand-700 flex flex-col items-center justify-center cursor-pointer bg-gray-50 hover:bg-brand-50/50 transition-colors">
                      <UploadCloud size={20} className="text-gray-400" />
                      <span className="text-[11px] font-medium text-gray-500 mt-1">
                        Add Photo
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={handleImageChange}
                        className="hidden"
                      />
                    </label>
                  )}
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab("measurements")}
              rightIcon={<ArrowRight size={16} className="shrink-0" />}
            >
              <span>Next: Measurements</span>
            </Button>
          </div>
        </div>
      )}

      {/* TAB 2: MEASUREMENTS */}
      {activeTab === "measurements" && (
        <div className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm space-y-6 animate-in fade-in duration-200">
          <div>
            <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
              <Ruler size={18} className="text-brand-700" />
              Tailoring Measurements Snapshot
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              These measurements are locked to this specific garment request and
              automatically saved to the customer's CRM profile.
            </p>
          </div>

          <MeasurementsEditor value={measurements} onChange={setMeasurements} />

          <div className="flex justify-between gap-2 pt-4 border-t border-gray-100">
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab("details")}
              leftIcon={<ArrowLeft size={16} className="shrink-0" />}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab("materials")}
              rightIcon={<ArrowRight size={16} className="shrink-0" />}
            >
              Next: Fabrics & Materials
            </Button>
          </div>
        </div>
      )}

      {/* TAB 3: MATERIALS */}
      {activeTab === "materials" && (
        <div className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm space-y-6 animate-in fade-in duration-200">
          <div>
            <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
              <Layers size={18} className="text-brand-700" />
              Fabrics, Trims & Sourcing Checklist
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Track fabric yardage, lining, buttons, and supplier links for this
              piece.
            </p>
          </div>

          <MaterialsBuilder materials={materials} onChange={setMaterials} />

          <div className="flex justify-between gap-2 pt-4 border-t border-gray-100">
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab("measurements")}
              leftIcon={<ArrowLeft size={16} className="shrink-0" />}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab("pricing")}
              rightIcon={<ArrowRight size={16} className="shrink-0" />}
            >
              Next: Pricing & Deadline
            </Button>
          </div>
        </div>
      )}

      {/* TAB 4: PRICING & DEADLINE */}
      {activeTab === "pricing" && (
        <div className="space-y-6 animate-in fade-in duration-200">
          <div className="bg-white p-6 rounded-2xl border border-gray-200 shadow-sm space-y-6">
            <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
              <DollarSign size={18} className="text-brand-700" />
              Pricing & Production Deadline
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Input
                label="Estimated Quote (₦)"
                type="number"
                min={0}
                placeholder="0"
                error={errors.estimatedPrice?.message}
                {...register("estimatedPrice", {
                  setValueAs: (v) =>
                    v === "" || v === null || v === undefined ? 0 : Number(v),
                })}
              />
              <Input
                label="Agreed Final Price (₦)"
                type="number"
                min={0}
                placeholder="0"
                error={errors.agreedPrice?.message}
                {...register("agreedPrice", {
                  setValueAs: (v) =>
                    v === "" || v === null || v === undefined ? 0 : Number(v),
                })}
              />
              <Input
                label="Deposit Paid (₦)"
                type="number"
                min={0}
                placeholder="0"
                error={errors.depositPaid?.message}
                {...register("depositPaid", {
                  setValueAs: (v) =>
                    v === "" || v === null || v === undefined ? 0 : Number(v),
                })}
              />
            </div>

            {/* Balance Calculation Pill */}
            <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 flex items-center justify-between">
              <div>
                <p className="text-xs text-gray-500 font-medium">
                  Outstanding Balance Owed by Customer
                </p>
                <p className="text-lg font-bold text-gray-900">
                  ₦{calculatedBalance.toLocaleString("en-NG")}
                </p>
              </div>
              <span className="text-xs px-2.5 py-1 bg-amber-100 text-amber-800 rounded-full font-semibold">
                Auto <span className="hidden sm:inline">Calculated</span>
              </span>
            </div>

            {/* Target Delivery Date & Tailor Assignment */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Expected Delivery / Fitting Date
                </label>
                <input
                  type="date"
                  {...register("deadline")}
                  className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm focus:border-brand-700 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center justify-between">
                  <span>Assigned Tailor</span>
                  <span className="text-xs text-brand-700 font-normal">
                    Turnaround Tracking
                  </span>
                </label>
                <select
                  {...register("assignedTailor")}
                  className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm focus:border-brand-700 focus:outline-none bg-white"
                >
                  <option value="">Unassigned Workshop Pool</option>
                  {tailors.map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name} (Tailor)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Internal Workshop Notes
              </label>
              <input
                type="text"
                placeholder="e.g. Needs expedited delivery for wedding on Saturday"
                {...register("notes")}
                className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm focus:border-brand-700 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-between items-center">
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveTab("materials")}
              leftIcon={<ArrowLeft size={16} className="shrink-0" />}
            >
              Back
            </Button>

            <Button
              type="submit"
              variant="primary"
              size="large"
              isLoading={isSubmitting}
              leftIcon={!isOnline ? <WifiOff className="size-4" /> : undefined}
            >
              {!isOnline
                ? "Save Offline (Syncs Later)"
                : initialData
                  ? "Save Changes"
                  : "Create Bespoke Request"}
            </Button>
          </div>
        </div>
      )}

      {createdDemand && (
        <PostCreationInvoiceModal
          isOpen={Boolean(createdDemand)}
          type="demand"
          id={createdDemand._id}
          title={createdDemand.title}
          customerName={createdDemand.customerSnapshot?.name || ""}
          totalAmount={
            createdDemand.agreedPrice || createdDemand.estimatedPrice || 0
          }
          depositPaid={createdDemand.depositPaid || 0}
          balanceDue={
            createdDemand.balanceOwed !== undefined
              ? createdDemand.balanceOwed
              : Math.max(
                  0,
                  (createdDemand.agreedPrice ||
                    createdDemand.estimatedPrice ||
                    0) - (createdDemand.depositPaid || 0),
                )
          }
          onDismiss={() =>
            router.push(`/dashboard/demands/${createdDemand._id}`)
          }
        />
      )}
    </form>
  );
}
