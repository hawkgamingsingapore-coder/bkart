"use client";

import React, { useState } from "react";
import { AffiliateDailyPoint } from "@/types";
import { TrendingUp, PackageCheck, Truck, Clock, RotateCcw } from "lucide-react";

interface CommissionChartProps {
  dailySeries: AffiliateDailyPoint[];
  statusBreakdown: {
    processing: number;
    inTransit: number;
    delivered: number;
    reversed: number;
  };
  todayCommission: number;
  yesterdayCommission: number;
}

export default function CommissionChart({
  dailySeries,
  statusBreakdown,
  todayCommission,
  yesterdayCommission,
}: CommissionChartProps) {
  const [metric, setMetric] = useState<"commission" | "orders">("commission");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const safeSeries =
    dailySeries.length > 0
      ? dailySeries
      : [{ date: "today", label: "Today", orders: 0, grossSales: 0, commission: 0 }];

  const total14dComm = safeSeries.reduce((s, d) => s + d.commission, 0);
  const total14dOrders = safeSeries.reduce((s, d) => s + d.orders, 0);
  const maxVal = Math.max(
    1,
    ...safeSeries.map((d) => (metric === "commission" ? d.commission : d.orders))
  );

  const activeIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < safeSeries.length
      ? hoveredIdx
      : safeSeries.length - 1;
  const activePoint = safeSeries[activeIdx];

  const totalBreakdown = Math.max(
    1,
    statusBreakdown.processing +
      statusBreakdown.inTransit +
      statusBreakdown.delivered +
      statusBreakdown.reversed
  );

  const W = 640;
  const H = 200;
  const padX = 24;
  const padTop = 20;
  const padBottom = 34;
  const plotW = W - padX * 2;
  const plotH = H - padTop - padBottom;
  const stepX = safeSeries.length > 1 ? plotW / (safeSeries.length - 1) : plotW / 2;

  const coords = safeSeries.map((d, i) => {
    const val = metric === "commission" ? d.commission : d.orders;
    const x = safeSeries.length > 1 ? padX + i * stepX : W / 2;
    const y = padTop + plotH - (val / maxVal) * plotH;
    return { x, y, val, d };
  });

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPath =
    coords.length > 1
      ? `M ${coords[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} ` +
        coords.map((c) => `L ${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ") +
        ` L ${coords[coords.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
      : "";

  const delta = todayCommission - yesterdayCommission;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
      {/* 14-Day Interactive Commission & Orders Chart */}
      <div className="xl:col-span-2 bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-[#FFDE00]/30 text-amber-800 flex items-center justify-center">
                <TrendingUp className="w-4 h-4" />
              </span>
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                14-Day Partner Performance (IST)
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Last 14 days:{" "}
              <span className="font-bold text-slate-800">
                ₹{total14dComm.toLocaleString("en-IN")}
              </span>{" "}
              commission across{" "}
              <span className="font-bold text-slate-800">{total14dOrders}</span> paid orders
              {delta !== 0 && (
                <span
                  className={`ml-2 inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                    delta > 0
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {delta > 0 ? `+₹${delta} vs yesterday` : `Today ₹${todayCommission}`}
                </span>
              )}
            </p>
          </div>

          <div className="inline-flex bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setMetric("commission")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                metric === "commission"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Commission (₹)
            </button>
            <button
              type="button"
              onClick={() => setMetric("orders")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                metric === "orders"
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Orders
            </button>
          </div>
        </div>

        {/* Highlighted Day Pill */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 bg-amber-50/60 border border-amber-200/70 rounded-xl px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            <span className="font-bold text-slate-800">{activePoint.label}</span>
            <span className="text-slate-400">•</span>
            <span className="text-slate-600">{activePoint.orders} orders</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="text-slate-500">
              Online Paid:{" "}
              <strong className="text-slate-800">
                ₹{activePoint.grossSales.toLocaleString("en-IN")}
              </strong>
            </span>
            <span className="text-emerald-700 font-bold">
              30% Earned: ₹{activePoint.commission.toLocaleString("en-IN")}
            </span>
          </div>
        </div>

        {/* Pure SVG Interactive Chart */}
        <div className="w-full">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-44 sm:h-52 select-none"
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <defs>
              <linearGradient id="partnerAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#EAB308" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#EAB308" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
              const y = padTop + plotH * (1 - t);
              return (
                <line
                  key={idx}
                  x1={padX}
                  x2={W - padX}
                  y1={y}
                  y2={y}
                  stroke="#E2E8F0"
                  strokeDasharray={t === 0 ? undefined : "3 4"}
                  strokeWidth={1}
                />
              );
            })}

            {areaPath && <path d={areaPath} fill="url(#partnerAreaGrad)" />}

            {coords.map((c, idx) => {
              const barH = Math.max(2, (c.val / maxVal) * plotH);
              const isSelected = idx === activeIdx;
              return (
                <rect
                  key={`bar-${c.d.date}`}
                  x={c.x - 10}
                  y={padTop + plotH - barH}
                  width={20}
                  height={barH}
                  rx={4}
                  fill={isSelected ? "rgba(234, 179, 8, 0.34)" : "rgba(17, 24, 39, 0.08)"}
                />
              );
            })}

            {coords.length > 1 && (
              <polyline
                fill="none"
                stroke="#D97706"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polylinePoints}
              />
            )}

            {coords.map((c, idx) => {
              const isSelected = idx === activeIdx;
              const showLabel =
                idx === 0 || idx === coords.length - 1 || idx % 3 === 0 || isSelected;
              return (
                <g
                  key={c.d.date}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onClick={() => setHoveredIdx(idx)}
                >
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isSelected ? 5.5 : 3.5}
                    fill={isSelected ? "#D97706" : "#FFFFFF"}
                    stroke="#D97706"
                    strokeWidth={2}
                  />
                  {showLabel && (
                    <text
                      x={c.x}
                      y={H - 10}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight={isSelected ? "700" : "500"}
                      fill={isSelected ? "#0F172A" : "#64748B"}
                    >
                      {c.d.label}
                    </text>
                  )}
                  <rect
                    x={c.x - stepX / 2}
                    y={0}
                    width={Math.max(stepX, 24)}
                    height={H}
                    fill="transparent"
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Order Status Breakdown Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm p-4 sm:p-5 flex flex-col justify-between">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            Order Fulfillment Mix
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Referred orders real-time status breakdown
          </p>

          <div className="space-y-3.5">
            {[
              {
                label: "Delivered",
                count: statusBreakdown.delivered,
                color: "bg-emerald-500",
                pill: "bg-emerald-50 text-emerald-700",
                icon: PackageCheck,
              },
              {
                label: "Shipped / In Transit",
                count: statusBreakdown.inTransit,
                color: "bg-amber-500",
                pill: "bg-amber-50 text-amber-800",
                icon: Truck,
              },
              {
                label: "Processing / Packed",
                count: statusBreakdown.processing,
                color: "bg-slate-700",
                pill: "bg-slate-100 text-slate-700",
                icon: Clock,
              },
              {
                label: "Cancelled / Refunded",
                count: statusBreakdown.reversed,
                color: "bg-rose-400",
                pill: "bg-rose-50 text-rose-700",
                icon: RotateCcw,
              },
            ].map((row) => {
              const Icon = row.icon;
              const pct = Math.round((row.count / totalBreakdown) * 100);
              return (
                <div key={row.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-semibold text-slate-700">
                      <Icon className="w-3.5 h-3.5 text-slate-400" />
                      {row.label}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${row.pill}`}>
                      {row.count}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${row.color}`}
                      style={{ width: `${row.count === 0 ? 0 : Math.max(6, pct)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="mt-5 pt-4 border-t border-slate-100 text-[11px] text-slate-500 leading-relaxed">
          Commission strictly <strong>online paid amount</strong> par count hota hai (COD ₹108 advance par ₹32 aur Full Online Pay par poora 30%).
        </div>
      </div>
    </div>
  );
}
