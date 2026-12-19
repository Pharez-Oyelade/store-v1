"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCurrency } from "@/lib/utils";
import type { RevenueDataPoint } from "@/types";

function formatYAxisTick(raw: number) {
  const value = Number(raw) || 0;
  if (value >= 1_000_000) {
    return `₦${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1_000) {
    return `₦${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return `₦${value}`;
}

export default function RevenueChart({ data }: { data: RevenueDataPoint[] }) {
  const hasAnyRevenue =
    Array.isArray(data) && data.some((point) => Number(point.revenue) > 0);

  if (!Array.isArray(data) || data.length === 0 || !hasAnyRevenue) {
    return (
      <div className="h-72 w-full flex flex-col items-center justify-center rounded-lg border border-dashed border-gray-200 bg-gray-50/50 text-center px-4">
        <p className="text-sm font-medium text-gray-700">
          No completed revenue recorded yet
        </p>
        <p className="mt-1 text-xs text-gray-500 max-w-xs">
          Completed orders and verified invoice payments will appear here as a
          revenue trend.
        </p>
      </div>
    );
  }

  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart
          data={data}
          margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
        >
          <defs>
            <linearGradient id="revenueFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#1618a3" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#2916a3" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
          <XAxis dataKey="date" tick={{ fontSize: 12 }} stroke="#9ca3af" />
          <YAxis
            tick={{ fontSize: 12 }}
            stroke="#9ca3af"
            tickFormatter={formatYAxisTick}
          />
          <Tooltip
            formatter={(value) => [formatCurrency(Number(value)), "Revenue"]}
            labelClassName="text-gray-500"
            contentStyle={{
              borderRadius: 8,
              borderColor: "#e5e7eb",
              boxShadow: "0 4px 12px rgb(15 23 42 / 0.08)",
            }}
          />
          <Area
            type="monotone"
            dataKey="revenue"
            stroke="#2416a3"
            strokeWidth={2}
            fill="url(#revenueFill)"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
