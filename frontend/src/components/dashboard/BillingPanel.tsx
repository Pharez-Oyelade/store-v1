"use client";

import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { useAuthStore } from "@/store/authStore";
import { Button } from "@/components/ui/Button";
import { CheckCircle2, CreditCard, Loader2, Calendar, Lock } from "lucide-react";
import {
  useInitializeUpgrade,
  useVerifyUpgrade,
  useCurrentSubscription,
} from "@/hooks/useSubscription";
import { usePaystackInline } from "@/hooks/usePaystackInline";
import { SubscriptionPlan, SubscriptionStatus } from "@/types";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";

const PLANS = [
  {
    id: "free",
    name: "Free",
    price: "₦0/mo",
    features: [
      "5 Active Products",
      "5 Orders & Demands / month",
      "10 Customer Measurement Cards",
      "5 Invoices / month (Watermarked)",
      "Main Dashboard Overview",
      "1 Team Seat",
    ],
  },
  {
    id: "stitch",
    name: "The Stitch",
    price: "₦4,900/mo",
    trial: "14-Day Free Trial",
    features: [
      "50 Active Products",
      "25 Orders & Demands / month",
      "100 Customer Measurement Profiles",
      "Bespoke Demand Board & Workflow",
      "Up to 3 Suppliers & Fabric Debt",
      "7-Day Sales Snapshot Analytics",
      "WhatsApp 1-Click Dispatch",
      "1 Team Seat",
    ],
  },
  {
    id: "drape",
    name: "The Drape",
    price: "₦14,900/mo",
    features: [
      "200 Active Products",
      "500 Orders & Demands / month",
      "Unlimited Customer Profiles",
      "3 Team Seats (Manager, Tailor, Sales)",
      "Unlimited Suppliers & Fabric Debt",
      "12-Month Revenue Analytics & Slow Movers",
      "Custom WhatsApp Message Templates",
      "Orders CSV Data Export",
      "Clean Branded Invoices",
    ],
  },
  {
    id: "atelier",
    name: "The Atelier",
    price: "₦34,900/mo",
    features: [
      "Unlimited Products & Orders",
      "10 Team Seats & Staff Delegation",
      "Full Atelier BI Command Center",
      "Bespoke vs RTW Revenue Split",
      "Tailor Turnaround & Productivity",
      "Gross Margin & Unit Economics",
      "Full CSV Export Suite",
      "Priority WhatsApp & Call Support",
    ],
  },
];

export function BillingPanel() {
  const vendor = useAuthStore((state) => state.vendor);
  const setVendor = useAuthStore((state) => state.setVendor);
  const currentPlan = vendor?.subscriptionPlan || "free";
  const isOwner = !vendor?.user?.isTeamMember;
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();

  const { data: subscription } = useCurrentSubscription();
  const { resumeTransaction } = usePaystackInline();
  const initUpgradeMutation = useInitializeUpgrade();
  const verifyUpgradeMutation = useVerifyUpgrade();

  const [selectedPlan, setSelectedPlan] = useState<string | null>(null);
  const [nowMs] = useState(() => Date.now());
  const verifiedRef = useRef<string | null>(null);

  // Verify hosted Paystack redirect return (?reference=...) once
  useEffect(() => {
    const ref = searchParams?.get("reference") || searchParams?.get("trxref");
    if (!ref || verifiedRef.current === ref) return;
    verifiedRef.current = ref;
    verifyUpgradeMutation.mutate(
      { reference: ref },
      {
        onSettled: () => {
          setSelectedPlan(null);
          if (typeof window !== "undefined") {
            const url = new URL(window.location.href);
            url.searchParams.delete("reference");
            url.searchParams.delete("trxref");
            url.searchParams.delete("sub_plan");
            window.history.replaceState({}, "", url.pathname + url.search);
          }
        },
      }
    );
  }, [searchParams, verifyUpgradeMutation]);

  const handleUpgrade = async (planId: string) => {
    if (!isOwner) {
      toast.error("Only the store owner can manage subscription billing.");
      return;
    }
    if (planId === currentPlan) return;

    setSelectedPlan(planId);
    try {
      const data = (await initUpgradeMutation.mutateAsync({
        plan: planId,
      })) as {
        isFree?: boolean;
        access_code?: string;
        authorization_url?: string;
        reference?: string;
      };

      if (data.isFree) {
        toast.success(
          `Successfully changed to ${PLANS.find((p) => p.id === planId)?.name} plan`
        );
        queryClient.invalidateQueries({ queryKey: ["subscription", "current"] });
        queryClient.invalidateQueries({ queryKey: ["me"] });
        queryClient.invalidateQueries({ queryKey: ["vendor", "profile"] });
        if (vendor) {
          setVendor({
            ...vendor,
            subscriptionPlan: planId as SubscriptionPlan,
            subscriptionStatus: SubscriptionStatus.Active,
          });
        }
        setSelectedPlan(null);
        return;
      }

      await resumeTransaction({
        accessCode: data.access_code,
        authorizationUrl: data.authorization_url,
        onSuccess: (response) => {
          const ref = response.reference || data.reference;
          if (!ref) {
            setSelectedPlan(null);
            return;
          }
          verifyUpgradeMutation.mutate(
            { reference: ref },
            {
              onSettled: () => setSelectedPlan(null),
            }
          );
        },
        onClose: () => {
          toast.error("Payment window closed");
          setSelectedPlan(null);
        },
        onError: (err) => {
          toast.error(err.message || "Failed to launch Paystack checkout");
          setSelectedPlan(null);
        },
      });
    } catch {
      setSelectedPlan(null);
    }
  };

  const isProcessing =
    initUpgradeMutation.isPending || verifyUpgradeMutation.isPending;

  const subRecord = subscription as
    | { currentPeriodEnd?: string; isTrial?: boolean }
    | undefined;
  const periodEndDate = subRecord?.currentPeriodEnd
    ? new Date(subRecord.currentPeriodEnd)
    : null;
  const daysLeft = periodEndDate
    ? Math.max(0, Math.ceil((periodEndDate.getTime() - nowMs) / (1000 * 60 * 60 * 24)))
    : 0;

  return (
    <div className="space-y-6 mt-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center space-x-2">
          <CreditCard className="h-6 w-6 text-brand-600" />
          <h2 className="text-xl font-bold tracking-tight text-gray-900">
            Subscription & Billing
          </h2>
        </div>

        {periodEndDate && currentPlan !== "free" && (
          <div
            className={`flex items-center space-x-2 px-4 py-2 rounded-xl text-sm font-medium border ${
              subRecord?.isTrial
                ? "bg-amber-50 text-amber-900 border-amber-200"
                : "bg-emerald-50 text-emerald-900 border-emerald-200"
            }`}
          >
            <Calendar className="w-4 h-4" />
            <span>
              {subRecord?.isTrial ? (
                <>
                  <strong>14-Day Free Trial:</strong> {daysLeft} day
                  {daysLeft !== 1 ? "s" : ""} remaining (Ends{" "}
                  {periodEndDate.toLocaleDateString()})
                </>
              ) : (
                <>
                  Next renewal: {periodEndDate.toLocaleDateString()} ({daysLeft} day
                  {daysLeft !== 1 ? "s" : ""} left)
                </>
              )}
            </span>
          </div>
        )}
      </div>

      {!isOwner && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <Lock className="size-4 shrink-0" />
          <span>
            Subscription upgrades and downgrades are restricted to the primary store owner.
          </span>
        </div>
      )}

      {currentPlan === "maison" && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
          You are currently on <strong>The Maison</strong> enterprise plan. Contact your Vendra account manager to adjust billing.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {PLANS.map((plan) => {
          const isCurrent = currentPlan === plan.id;
          const currentPlanIndex =
            currentPlan === "maison"
              ? PLANS.length
              : PLANS.findIndex((p) => p.id === currentPlan);
          const thisPlanIndex = PLANS.findIndex((p) => p.id === plan.id);
          const isDowngrade = thisPlanIndex < currentPlanIndex;

          return (
            <div
              key={plan.id}
              className={`relative flex flex-col p-6 rounded-2xl border ${
                isCurrent
                  ? "border-brand-600 bg-brand-50/50 ring-1 ring-brand-600"
                  : "border-gray-200 bg-white"
              }`}
            >
              {isCurrent && (
                <div className="absolute -top-3 right-6">
                  <span className="bg-brand-600 text-white text-xs px-3 py-1 rounded-full font-medium shadow-sm">
                    Current Plan
                  </span>
                </div>
              )}

              <div className="mb-4">
                <h3 className="font-semibold text-lg text-gray-900">{plan.name}</h3>
                <div className="mt-2 flex items-baseline text-2xl font-bold text-brand-700">
                  {plan.price}
                </div>
              </div>

              <ul className="mb-6 space-y-3 flex-1">
                {plan.features.map((feature, idx) => (
                  <li key={idx} className="flex items-start">
                    <CheckCircle2 className="h-5 w-5 text-emerald-500 mr-2 shrink-0" />
                    <span className="text-sm text-gray-600">{feature}</span>
                  </li>
                ))}
              </ul>

              <Button
                variant={
                  isCurrent ? "outline" : isDowngrade ? "ghost" : "default"
                }
                className={`w-full ${isDowngrade ? "border border-gray-200" : ""}`}
                disabled={
                  !isOwner ||
                  isCurrent ||
                  currentPlan === "maison" ||
                  (isProcessing && selectedPlan === plan.id)
                }
                onClick={() => handleUpgrade(plan.id)}
              >
                {isProcessing && selectedPlan === plan.id ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : null}
                {isCurrent
                  ? "Active Plan"
                  : isDowngrade
                    ? "Downgrade"
                    : "Upgrade"}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
