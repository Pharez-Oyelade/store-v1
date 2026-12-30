"use client";

import { Switch } from "@/components/ui/switch";
import { Title } from "@/components/ui/Title";
import { formatCurrency } from "@/lib/utils";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";

const Plans = [
  {
    tier: "01",
    name: "The Stitch",
    tagline:
      "For solo vendors and hobbyists taking their first serious step. Basic tools, zero complexity.",
    monthlyPrice: 4900,
    yearlyPrice: 3920,
    sku: 50,
  },
  {
    tier: "02",
    name: "The Drape",
    tagline:
      "For growing Instagram & WhatsApp brands handling real volume. Stop losing track of orders.",
    monthlyPrice: 14900,
    yearlyPrice: 11920,
    sku: 200,
    isPopular: true,
  },
  {
    tier: "03",
    name: "The Atelier",
    tagline:
      "For established fashion brands with a real storefront, online presence, and a team to manage.",
    monthlyPrice: 34900,
    yearlyPrice: 27920,
    sku: "unlimited",
  },
  {
    tier: "04",
    name: "The Maison",
    tagline:
      "For fashion houses, multi-brand portfolios, and serious scale. Full control, zero limits.",
  },
];

const PricingPage = () => {
  const [isAnnual, setIsAnnual] = useState(false);

  return (
    <section className="px-4 md:px-15 py-15 md:py-20">
      <div className="flex flex-col gap-5 justify-center items-center text-center">
        <Title
          as="h1"
          eyebrowTitle="Pricing plans"
          headingStart="Pick your"
          headingSpan="level."
          headingEnd="Grow your brand."
          text="From your first stock to a multi brand empire, Vendra has a plan built for every stage of the Nigerian fashion business"
        />

        <div className="flex items-center gap-4 mt-5">
          <span
            className={`text-md font-medium ${!isAnnual ? "text-accent-600" : "text-muted-foreground"}`}
          >
            Monthly
          </span>
          <Switch
            id="billing-cycle"
            checked={isAnnual}
            onCheckedChange={setIsAnnual}
            className="bg-slate-200 dark:bg-slate-700"
            size="default"
          />
          <span
            className={`text-md font-medium ${isAnnual ? "text-accent-600" : "text-muted-foreground"}`}
          >
            Annual
          </span>
        </div>
        {isAnnual && (
          <span className="ml-2 px-2 py-1 text-xs font-semibold bg-accent-500 text-white rounded">
            Save 20%
          </span>
        )}
      </div>

      {/* .................. PRICING CARDS .................. */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 mt-8">
        {Plans.map((plan) => (
          <div
            key={plan.tier}
            className={cn(
              "p-5 border border-gray-200",
              plan.isPopular ? "bg-[#00000a] text-white" : "",
              "relative",
            )}
          >
            <div className="space-y-3">
              <span className="text-xs font-bold text-accent-600 uppercase">
                Tier {plan.tier}
              </span>
              <h2 className="font-cursive text-4xl font-bold">{plan.name}</h2>
              <p
                className={cn(
                  "text-sm",
                  plan.isPopular ? "text-gray-300" : "text-gray-600",
                )}
              >
                {plan.tagline}
              </p>
            </div>

            {/* PRICING */}
            <div className="py-10">
              <div>
                {/* <span>
                  {plan.monthlyPrice
                    ? formatCurrency(plan.monthlyPrice)
                    : "Custom"}
                </span> */}
                <div className="font-bold text-4xl">
                  {plan.monthlyPrice && plan.yearlyPrice ? (
                    <span>
                      {/* <sup className="text-sm">₦</sup> */}
                      <span className="font-sans">
                        {!isAnnual
                          ? formatCurrency(plan.monthlyPrice)
                          : formatCurrency(plan.yearlyPrice)}
                        <sub className="text-sm">/mo</sub>
                      </span>
                      {isAnnual && (
                        <div
                          className={cn(
                            "text-sm mt-1 font-medium",
                            plan.isPopular ? "text-amber-300" : "text-accent-800",
                          )}
                        >
                          ≈ {formatCurrency(plan.yearlyPrice * 12)} billed
                          annually
                        </div>
                      )}
                    </span>
                  ) : (
                    "Custom"
                  )}
                </div>
              </div>
            </div>

            {/* CTA */}
            <Link
              href={plan.monthlyPrice ? "/register" : "/contact"}
              className={cn(
                "block text-center border py-3 w-full px-5 hover:bg-accent-500 hover:border-accent-500 hover:text-white font-medium transition-colors",
                plan.isPopular
                  ? "border-amber-400 text-amber-300"
                  : "border-gray-300 text-gray-900",
              )}
            >
              {plan.tier === "01"
                ? "START 14-DAY FREE TRIAL"
                : plan.monthlyPrice
                  ? "START FREE TRIAL"
                  : "CONTACT SALES"}
            </Link>

            {/* PRICING OPTION DETAILS */}
            <div className="border-t border-t-gray-400 mt-10 py-3">
              {plan.tier === "01" && (
                <div className="space-y-5 text-sm">
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>
                      <b>14-Day Free Trial</b> included
                    </span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>
                      Up to <b>50</b> products or bespoke styles
                    </span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>
                      <b>25</b> orders & bespoke demands / mo
                    </span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Bespoke Demand Board & tailoring records</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Customer measurements profile & CRM</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Debt & deposit balance tracker</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Up to <b>3</b> suppliers & fabric debt tracking</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>7-Day basic sales snapshot analytics</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>WhatsApp 1-click customer dispatch</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} /> <span>1 Team seat</span>
                  </div>
                </div>
              )}

              {/* 2 */}
              {plan.tier === "02" && (
                <div className="space-y-5 text-sm">
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>
                      Up to <b>200</b> products / styles
                    </span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>
                      <b>500</b> orders & bespoke demands / mo
                    </span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited supplier debt & fabric material tracking</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Custom WhatsApp message templates</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>12-Month revenue analytics & slow movers</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Orders CSV data export</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>3 Team seats (Role-based access)</span>
                  </div>
                </div>
              )}

              {/* 3 */}

              {plan.tier === "03" && (
                <div className="space-y-5 text-sm">
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited products & styles</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited orders & bespoke demands</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited customers & measurement history</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Full Atelier BI & workshop command center</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Bespoke vs RTW revenue split analysis</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Tailor turnaround & workshop productivity</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Gross operating margins & unit economics</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Full CSV export suite (Orders, Financials, Clients, Stock)</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Priority WhatsApp + call support</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Up to 10 staff accounts</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Multi-currency display</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Abandoned order follow-up</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Multi-location warehouses</span>
                  </div>
                </div>
              )}

              {/* 4 */}

              {plan.tier === "04" && (
                <div className="space-y-5 text-sm">
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited products across multiple brands</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>All order channels + API access</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited customers across brands</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Cross-brand performance dashboard</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Dedicated account manager</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Full CRM with segmentation</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Low stock alert + auto-reorder drafts</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Multiple storefronts per brand</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited staff accounts</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Multi-currency + diaspora pricing</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Advanced abandoned cart recovery</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Unlimited locations and warehouses</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Custom onboarding and data migration</span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <Check color="#16a34a" size={18} />{" "}
                    <span>Custom report builder</span>
                  </div>
                </div>
              )}
            </div>

            {/* popular tag */}
            {plan.isPopular && (
              <div className="absolute top-0 right-0 bg-accent-600 px-3 py-0.5 text-xs font-semibold text-white uppercase">
                Most Popular
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
};

export default PricingPage;
